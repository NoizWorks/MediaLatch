// Each converter sends one frame at a time, transferring its pixels rather than copying a frame queue.
importScripts('gifenc.js');
const encoder = gifenc.GIFEncoder();
let frames = 0, pixels = 0, profile;
self.onmessage = ({ data }) => {
  try {
    if (data.type === 'frame') {
      const { rgba, width, height, delay, repeat } = data;
      if (!frames) profile = data.profile;
      const ugoira = profile === 'ugoira', maxSide = ugoira ? 65535 : 640;
      if (profile !== data.profile || ++frames > (ugoira ? 600 : 150) ||
          !Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1 ||
          width > maxSide || height > maxSide || !ArrayBuffer.isView(rgba) || rgba.byteLength !== width * height * 4 ||
          (ugoira && (pixels += width * height) > 250_000_000)) {
        throw new Error('INVALID_FRAME');
      }
      const alpha = ugoira && data.alpha;
      const format = alpha ? 'rgba4444' : data.format === 'rgb444' ? 'rgb444' : 'rgb565';
      const palette = gifenc.quantize(rgba, 256, { format, oneBitAlpha: alpha });
      const index = gifenc.applyPalette(rgba, palette, format);
      const transparentIndex = alpha ? palette.findIndex(color => color[3] === 0) : -1;
      encoder.writeFrame(index, width, height, { palette, delay, repeat, transparent: transparentIndex >= 0, transparentIndex,
        ...(alpha ? {dispose:2} : {}) });
      const sizeBytes = encoder.bytesView().length;
      if (sizeBytes > (ugoira ? 50 : 15) * 1024 ** 2) {
        self.postMessage({ error: 'GIF_OUTPUT_LIMIT', sizeBytes });
        self.close();
        return;
      }
      self.postMessage({ success: true });
    } else if (data.type === 'finish') {
      encoder.finish();
      const bytes = encoder.bytes();
      self.postMessage({ bytes: bytes.buffer }, [bytes.buffer]);
      self.close();
    } else throw new Error('INVALID_COMMAND');
  } catch (_) {
    self.postMessage({ error: 'GIF_ENCODING_FAILED' });
    self.close();
  }
};
