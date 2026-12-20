// One staged ZIP, one decoded frame and one outstanding encoder request.
(function (root) {
  const MAX_PIXELS = 250_000_000;
  const MAX_FRAMES = 600;
  const MAX_GIF_BYTES = 50 * 1024 ** 2;
  const TIMEOUT_MS = 120_000;
  let busy = false;

  function archiveJob({url, animation, source}) {
    const {illustId, frames, mimeType} = animation || {};
    let archive;
    try { if (typeof url === 'string' && url === url.trim()) archive = new URL(url); } catch (_) {}
    if (typeof illustId !== 'string' || !/^\d{1,12}$/.test(illustId) ||
        archive?.origin !== 'https://i.pximg.net' || archive.username || archive.password || archive.hash ||
        !archive.pathname.startsWith('/img-zip-ugoira/') ||
        !new RegExp('/' + illustId + '_ugoira\\d+x\\d+\\.zip$').test(archive.pathname) ||
        !['image/jpeg','image/png'].includes(mimeType) || !Array.isArray(frames) || !frames.length ||
        typeof source !== 'string' || source && (!source.startsWith('generated-gif:') || !root.MediaLatchFrameFiles.jobId(source))) {
      throw Error('INVALID_CONTAINER');
    }
    if (frames.length > MAX_FRAMES) throw Error('UGOIRA_PIXEL_LIMIT');
    return {id:'job-ugoira-' + crypto.randomUUID(), source:url, expectedMime:'application/zip',
      selectedPage:'https://www.pixiv.net', artifact:{kind:'zip', entries:frames.map(frame => {
        if (typeof frame?.file !== 'string' || !/^\d{1,12}\.(?:jpe?g|png)$/.test(frame.file)) throw Error('INVALID_CONTAINER');
        return frame.file;
      })}};
  }

  function gifDelays(frames) {
    let original = 0, encoded = 0;
    return frames.map(({delay}) => {
      if (!Number.isSafeInteger(delay) || delay <= 0) throw Error('INVALID_CONTAINER');
      original += delay;
      if (!Number.isSafeInteger(original)) throw Error('INVALID_CONTAINER');
      const duration = Math.max(20, Math.round(original / 10) * 10 - encoded);
      if (duration > 655350) throw Error('INVALID_CONTAINER');
      encoded += duration;
      return duration;
    });
  }

  async function frameBlob(file, entry, mime, signal) {
    const {dataOffset, compressedSize, uncompressedSize, method} = entry;
    const slice = file.slice(dataOffset, dataOffset + compressedSize, mime);
    if (method === 0) return slice;
    let bytes = 0;
    const bounded = new TransformStream({
      transform(chunk, controller) {
        bytes += chunk.byteLength;
        if (bytes > uncompressedSize) throw Error('INVALID_CONTAINER');
        controller.enqueue(chunk);
      },
      flush() { if (bytes !== uncompressedSize) throw Error('INVALID_CONTAINER'); }
    });
    try {
      const stream = slice.stream().pipeThrough(new DecompressionStream('deflate-raw'),{signal}).pipeThrough(bounded,{signal});
      return await new Response(stream,{headers:{'content-type':mime}}).blob();
    } catch (_) {
      signal.throwIfAborted();
      throw Error('INVALID_CONTAINER');
    }
  }

  function decodeFrame(blob, signal) {
    signal.throwIfAborted();
    return new Promise((resolve, reject) => {
      const abort = () => reject(signal.reason);
      const done = () => signal.removeEventListener('abort',abort);
      const decoding = createImageBitmap(blob);
      signal.addEventListener('abort',abort,{once:true});
      decoding.then(bitmap => {
        done();
        if (signal.aborted) bitmap.close();
        else resolve(bitmap);
      }, () => { done(); reject(Error('INVALID_CONTAINER')); });
    });
  }

  async function renderGif(file, entries, animation, delays, signal, d) {
    const {frames, mimeType} = animation;
    let canvas, context, encoder;
    try {
      for (let i = 0; i < frames.length; i++) {
        signal.throwIfAborted();
        const blob = await frameBlob(file,entries.get(frames[i].file),mimeType,signal);
        if (d.sniff(new Uint8Array(await blob.slice(0,32).arrayBuffer())) !== mimeType) throw Error('INVALID_CONTAINER');
        const bitmap = await decodeFrame(blob,signal);
        let encoded;
        try {
          signal.throwIfAborted();
          const {width, height} = bitmap;
          if (!canvas) {
            if (!width || !height || width > 65535 || height > 65535 || width * height * frames.length > MAX_PIXELS) throw Error('UGOIRA_PIXEL_LIMIT');
            canvas = new OffscreenCanvas(width,height);
            context = canvas.getContext('2d',{willReadFrequently:true});
            if (!context) throw Error('GIF_ENCODING_FAILED');
            encoder = d.createEncoder(signal);
          }
          if (width !== canvas.width || height !== canvas.height) throw Error('INVALID_CONTAINER');
          context.clearRect(0,0,width,height);
          context.drawImage(bitmap,0,0);
          const pixels = context.getImageData(0,0,width,height).data;
          encoded = encoder.writeFrame(pixels,width,height,{delay:delays[i],repeat:0,alpha:mimeType === 'image/png'});
        } finally { bitmap.close(); }
        await encoded;
      }
      const bytes = await encoder.finish();
      if (bytes.byteLength > MAX_GIF_BYTES) throw Error('UGOIRA_GIF_LIMIT');
      if (d.sniff(bytes) !== 'image/gif') throw Error('GIF_ENCODING_FAILED');
      return bytes;
    } finally { encoder?.close(); }
  }

  async function convert(message, d, cancellation) {
    if (busy) throw Error('UGOIRA_BUSY');
    const job = archiveJob(message), delays = gifDelays(message.animation.frames);
    const controller = new AbortController();
    const signal = cancellation ? AbortSignal.any([controller.signal,cancellation]) : controller.signal;
    const timer = setTimeout(() => controller.abort(Error('UGOIRA_TIMEOUT')),TIMEOUT_MS);
    busy = true;
    try {
      let bytes;
      try {
        const {zipEntries} = await d.staging.stage(job,undefined,{signal,zipTable:true});
        bytes = await renderGif(await d.staging.deliveryFile(job.id),zipEntries,message.animation,delays,signal,d);
      } finally { await d.staging.remove(job.id,true); }
      signal.throwIfAborted();
      const result = {size:bytes.byteLength,durationMs:delays.reduce((total,delay) => total + delay,0)};
      if (message.source) await root.MediaLatchFrameFiles.writeGif(d.directory,message.source,bytes,signal);
      else result.blobUrl = URL.createObjectURL(new Blob([bytes],{type:'image/gif'}));
      return result;
    } catch (error) {
      if (signal.aborted) throw Error(controller.signal.aborted ? 'UGOIRA_TIMEOUT' : 'CANCELLED');
      if (error.message === 'GIF_OUTPUT_LIMIT') throw Error('UGOIRA_GIF_LIMIT');
      throw error;
    } finally {
      clearTimeout(timer);
      busy = false;
    }
  }

  function errorCode(error) {
    const code = error?.message;
    return /^(?:UGOIRA_(?:PIXEL_LIMIT|GIF_LIMIT|TIMEOUT|BUSY)|INVALID_CONTAINER|INVALID_SOURCE|SIZE_EXCEEDED|AUTH_REQUIRED|RATE_LIMIT|HTTP_ERROR|NETWORK_TIMEOUT|STORAGE_QUOTA|CANCELLED)$/.test(code) ? code : 'GIF_ENCODING_FAILED';
  }
  root.MediaLatchUgoiraGif = {convert,errorCode};
})(globalThis);
