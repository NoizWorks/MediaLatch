// Conservative progressive AVC demux and bounded sequential WebCodecs decoding.
export async function prepareGifDecoder(blob, duration, signal, dependencies = {}) {
  const Decoder = dependencies.VideoDecoder || globalThis.VideoDecoder;
  const Chunk = dependencies.EncodedVideoChunk || globalThis.EncodedVideoChunk;
  if (!Decoder || !Chunk || typeof Decoder.isConfigSupported !== 'function') return { reason: 'webcodecs_unavailable' };
  const M = dependencies.mp4box || await import('./vendor/mp4box/2.4.1/mp4box.all.mjs');
  if (signal.aborted) throw signal.reason;
  const bytes = new Uint8Array(await blob.arrayBuffer());
  if (signal.aborted) throw signal.reason;
  let file, info, parseError;
  try {
    file = M.createFile(false);
    file.onReady = value => { info = value; };
    file.onError = error => { parseError = error; };
    bytes.buffer.fileStart = 0;
    file.appendBuffer(bytes.buffer, true);
  } catch (_) { return { reason: 'container_unparseable' }; }
  if (parseError || !info || info.isFragmented || info.videoTracks?.length !== 1 || !file.moov) return { reason: 'unsupported_container' };
  const track = info.videoTracks[0];
  const trak = file.moov.traks.find(t => t.tkhd.track_id === track.id);
  const entry = trak?.mdia?.minf?.stbl?.stsd?.entries;
  const samples = trak?.samples;
  const ts = track.timescale;
  const edits = trak?.edts?.elst?.entries || [];
  const matrix = trak?.tkhd?.matrix;
  if (!/^avc1\./.test(track.codec) || entry?.length !== 1 || entry[0].type !== 'avc1' ||
      entry[0].boxes?.some(b => b.type === 'sinf') || file.moov.boxes?.some(b => b.type === 'pssh') ||
      !(ts > 0) || !samples?.length || samples.length > 10000 || !samples[0].is_sync ||
      !(track.video?.width > 0 && track.video?.height > 0) || track.video.width * track.video.height > 2048 * 2048 ||
      (matrix && Array.from(matrix).some((v, i) => v !== [65536,0,0,0,65536,0,0,0,1073741824][i]))) return { reason: 'unsupported_track' };
  if (edits.length > 1 || (edits.length && (!(edits[0].media_time >= 0) || edits[0].media_rate_integer !== 1 || edits[0].media_rate_fraction !== 0))) return { reason: 'unsupported_timeline' };
  const offset = edits.length ? edits[0].media_time : 0;
  let lastDts = -1, minCts = Infinity, endCts = -Infinity;
  for (const s of samples) {
    if (!Number.isSafeInteger(s.offset) || !Number.isSafeInteger(s.size) || s.size <= 0 || s.size > 4 * 1024 * 1024 || s.offset < 0 || s.offset + s.size > bytes.length ||
        !Number.isSafeInteger(s.dts) || s.dts <= lastDts || !Number.isSafeInteger(s.cts) || !Number.isSafeInteger(s.duration) || s.duration <= 0) return { reason: 'unsupported_samples' };
    lastDts = s.dts; minCts = Math.min(minCts, s.cts); endCts = Math.max(endCts, s.cts + s.duration);
  }
  if (minCts > offset || endCts < offset + duration * ts - ts * 0.1) return { reason: 'unsupported_timeline' };
  const avcC = entry[0].boxes?.find(b => b.type === 'avcC');
  if (!avcC || avcC.size <= 8 || avcC.start < 0 || avcC.start + avcC.size > bytes.length) return { reason: 'missing_avcc' };
  const config = { codec: track.codec, codedWidth: track.video.width, codedHeight: track.video.height,
    description: bytes.slice(avcC.start + 8, avcC.start + avcC.size), hardwareAcceleration: 'prefer-software' };
  let support;
  try { support = await Decoder.isConfigSupported(config); } catch (_) { return { reason: 'decoder_unsupported' }; }
  if (!support.supported && !signal.aborted) {
    config.hardwareAcceleration = 'no-preference';
    try { support = await Decoder.isConfigSupported(config); } catch (_) { return { reason: 'decoder_unsupported' }; }
  }
  if (signal.aborted) throw signal.reason;
  if (!support.supported) return { reason: 'decoder_unsupported' };
  return { bytes, samples, ts, offset, config, Decoder, Chunk };
}

export async function decodeGifFrames(prepared, { signal, count, duration, writeFrame }) {
  const { bytes, samples, ts, offset, config, Decoder, Chunk } = prepared;
  let decoder, failure, wake, finished = false, previous = null, nextTarget = 0, lastTimestamp = -Infinity;
  const queue = [];
  const frameWindow = 24; // Includes reorder buffers, queued frames and pending decoder input.
  const notify = () => { if (wake) { const resolve = wake; wake = null; resolve(); } };
  const fail = error => { failure ||= error; notify(); };
  const abort = () => fail(signal.reason || new Error('CONVERSION_CANCELLED'));
  signal.addEventListener('abort', abort, { once: true });
  try {
    if (signal.aborted) abort();
    decoder = new Decoder({ output(frame) {
      if (failure || queue.length >= frameWindow) { frame.close(); fail(new Error('GIF_DECODE_QUEUE_LIMIT')); return; }
      queue.push(frame); notify();
    }, error: fail });
    decoder.addEventListener('dequeue', notify);
    decoder.configure(config);
    let index = 0, consumed = 0, flushStarted = false;
    while (true) {
      if (failure) throw failure;
      while (index < samples.length && index - consumed < frameWindow && decoder.decodeQueueSize < 8 && queue.length < 8) {
        const s = samples[index++];
        decoder.decode(new Chunk({ type: s.is_sync ? 'key' : 'delta', timestamp: Math.round(s.cts * 1000000 / ts),
          duration: Math.round(s.duration * 1000000 / ts), data: bytes.subarray(s.offset, s.offset + s.size) }));
      }
      if (index === samples.length && !flushStarted) {
        flushStarted = true;
        decoder.flush().then(() => { finished = true; notify(); }, fail);
      }
      if (queue.length) {
        const frame = queue.shift();
        consumed++;
        if (frame.timestamp < lastTimestamp) { frame.close(); throw new Error('GIF_DECODE_PRESENTATION_ORDER'); }
        lastTimestamp = frame.timestamp;
        try {
          while (previous && nextTarget < count && (offset / ts + nextTarget * duration / count) * 1000000 < frame.timestamp) {
            await writeFrame(previous, nextTarget++);
            if (failure) throw failure;
          }
        } catch (error) { frame.close(); throw error; }
        previous?.close(); previous = frame;
        continue;
      }
      if (finished) break;
      await new Promise(resolve => { wake = resolve; });
    }
    if (!previous) throw new Error('GIF_DECODE_NO_FRAMES');
    while (nextTarget < count) { await writeFrame(previous, nextTarget++); if (failure) throw failure; }
  } finally {
    signal.removeEventListener('abort', abort);
    previous?.close();
    for (const frame of queue) frame.close();
    if (decoder && decoder.state !== 'closed') decoder.close();
  }
}
