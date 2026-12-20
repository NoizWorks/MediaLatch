// Private ingress for generated media. The source and its durable download have the same job ID.
globalThis.MediaLatchFrameFiles = (() => {
  const maxBytes = 160 * 1024 * 1024;
  const chunkBytes = 768 * 1024;
  const jobId = source => {
    const match = typeof source === 'string' && /^(frame|generated-gif):([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})$/.exec(source);
    return match ? 'job-' + match[1] + '-' + match[2] : '';
  };
  const gifJob = id => id.startsWith('job-generated-gif-');
  function filename(url, title, {time, width, height}, budget = ImageSaverFolderPath.LIMITS.relativePath, provider) {
    const {fitName, LIMITS} = ImageSaverFolderPath;
    const telegram = provider === 'telegram';
    if (telegram) budget = Math.min(budget, MediaLatchCloudTelegram.MAX_FILENAME_BYTES);
    const host = new URL(url).hostname.replace(/^(?:(?:www|m)\.)+|\.$/g, '');
    const labels = host.split('.'), last = labels.at(-1), previous = labels.at(-2);
    const label = labels.length > 2 && last.length === 2 && /^(?:ac|co|com|edu|gov|net|org)$/.test(previous) ? labels.at(-3) : previous;
    const site = (label && !/^\d+$/.test(last) ? label : host).replace(/[^a-z0-9-]+/g, '-').replace(/^-|-$/g, '').slice(0, LIMITS.siteLength) || 'site';
    let clean = String(title || '').normalize('NFC').toLowerCase().trim()
      .replace(/^(?:(?:\(\d+\+?\)|\[\d+\+?\])(?:\s+|$))+/, '');
    for (let suffix; (suffix = /(?:^|\s+)[|/–—-]\s+(\S+)$/u.exec(clean)) && [site, host].includes(suffix[1]);) {
      clean = clean.slice(0, suffix.index);
    }
    const slug = (clean.slice(0, 1024).match(/[\p{Letter}\p{Number}][\p{Letter}\p{Number}\p{Mark}]*/gu) || []).join('-');
    const whole = Number.isFinite(time) ? Math.max(0, Math.floor(time)) : 0;
    const parts = [Math.floor(whole / 60) % 60, whole % 60];
    if (whole >= 3600) parts.unshift(Math.floor(whole / 3600));
    const timestamp = parts.map(value => String(value).padStart(2, '0')).join('-');
    const metadata = `_${timestamp}_${width}x${height}.png`;
    const tag = telegram ? site.slice(0, Math.max(1, budget - metadata.length)) : site;
    const fallback = tag + metadata;
    if (fallback.length > budget) throw Error('INVALID_FILENAME');
    let name = fallback;
    if (slug) {
      const tail = '_' + fallback;
      const fitted = fitName(slug, tail, Math.min(96 + tail.length, budget), telegram ? budget : LIMITS.segmentBytes);
      if (fitted && slug.startsWith(fitted.slice(0, -tail.length))) name = fitted;
    }
    return telegram ? MediaLatchCloudTelegram.telegramFilename(name) : name;
  }
  const directory = async (root, id = '') => (await root()).getDirectoryHandle(
    gifJob(id) ? 'medialatch-generated-gifs' : 'medialatch-video-frames', {create:true});
  const remove = async (dir, id) => {
    try { await dir.removeEntry(id); } catch (error) { if (error.name !== 'NotFoundError') throw error; }
  };
  function header(bytes, width, height) {
    if (bytes.length < 24) return false;
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    return view.getUint32(0) === 0x89504e47 && view.getUint32(4) === 0x0d0a1a0a &&
      view.getUint32(8) === 13 && view.getUint32(12) === 0x49484452 &&
      view.getUint32(16) === width && view.getUint32(20) === height;
  }
  async function write(root, source, info, read) {
    const id = jobId(source), {size, width, height} = info;
    if (!id || gifJob(id) || !Number.isSafeInteger(size) || size < 45 || size > maxBytes) throw Error('VIDEO_FRAME_FAILED');
    const dir = await directory(root);
    let writer;
    try {
      writer = await (await dir.getFileHandle(id, {create:true})).createWritable();
      for (let offset = 0; offset < size; offset += chunkBytes) {
        const base64 = await read(offset), expected = Math.min(chunkBytes, size - offset);
        if (typeof base64 !== 'string' || base64.length !== 4 * Math.ceil(expected / 3)) throw Error('VIDEO_FRAME_FAILED');
        const bytes = Uint8Array.fromBase64?.(base64) ?? Uint8Array.from(atob(base64), character => character.charCodeAt(0));
        if (bytes.length !== expected || (offset === 0 && !header(bytes, width, height))) throw Error('VIDEO_FRAME_FAILED');
        await writer.write(bytes);
      }
      await writer.close();
    } catch (error) {
      await writer?.abort().catch(() => {});
      await remove(dir, id);
      throw error;
    }
  }
  return {maxBytes, jobId, filename, write,
    mime: id => gifJob(id) ? 'image/gif' : 'image/png',
    async writeGif(root, source, bytes, signal) {
      const id = jobId(source);
      if (!gifJob(id)) throw Error('INVALID_SOURCE');
      const dir = await directory(root, id);
      let writer;
      try {
        signal.throwIfAborted();
        writer = await (await dir.getFileHandle(id, {create:true})).createWritable();
        await writer.write(bytes);
        signal.throwIfAborted();
        await writer.close();
        signal.throwIfAborted();
      } catch (error) {
        await writer?.abort().catch(() => {});
        await remove(dir, id);
        throw error;
      }
    },
    async read(root, source, id) {
      if (jobId(source) !== id) throw Error('INVALID_SOURCE');
      try { return await (await (await directory(root,id)).getFileHandle(id)).getFile(); }
      catch (error) { if (error.name === 'NotFoundError') throw Error('SOURCE_EXPIRED'); throw error; }
    },
    async remove(root, id) { if (id.startsWith('job-frame-') || gifJob(id)) await remove(await directory(root,id), id); },
    async prune(root, live) {
      const dir = await directory(root);
      for await (const id of dir.keys()) if (!live.has(id)) await remove(dir, id);
    }
  };
})();
