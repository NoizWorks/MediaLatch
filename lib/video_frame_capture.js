// Serialized by scripting.executeScript. All page state stays in the isolated world of its document.
async function videoFrameCapture(action, token, argument) {
  const key = '__medialatchVideoFrames';
  const frames = globalThis[key] || (globalThis[key] = new Map());
  if (action === 'release') {
    clearTimeout(frames.get(token)?.timer);
    frames.delete(token);
    return;
  }
  const ready = video => video?.tagName === 'VIDEO' && video.isConnected &&
    video.readyState >= 2 && video.videoWidth > 0 && video.videoHeight > 0 &&
    video.checkVisibility?.({checkOpacity:true, checkVisibilityCSS:true}) !== false;
  const entry = frames.get(token);
  if (action === 'chunk') {
    if (!entry?.blob || !Number.isSafeInteger(argument) || argument < 0 || argument >= entry.blob.size) return null;
    const slice = entry.blob.slice(argument, argument + 768 * 1024);
    // FileReader is also available on Chromium 120, before Uint8Array.toBase64.
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result.split(',')[1]);
      reader.onerror = () => reject(reader.error);
      reader.readAsDataURL(slice);
    });
  }
  if (action === 'encode') {
    const video = entry?.video.deref();
    if (!ready(video) || video.currentSrc !== entry.source || video.srcObject !== entry.stream) return {error:'VIDEO_FRAME_EMPTY'};
    if (video.mediaKeys != null) return {error:'VIDEO_FRAME_PROTECTED'};
    const width = video.videoWidth, height = video.videoHeight, time = video.currentTime;
    if (width > 8192 || height > 8192 || width * height > 8192 * 4320) return {error:'VIDEO_FRAME_FAILED'};
    let canvas;
    try {
      const offscreen = typeof OffscreenCanvas === 'function';
      canvas = offscreen ? new OffscreenCanvas(width, height) : Object.assign(document.createElement('canvas'), {width, height});
      canvas.getContext('2d').drawImage(video, 0, 0, width, height);
      const blob = offscreen ? await canvas.convertToBlob({type:'image/png'}) : await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
      if (!blob?.size || frames.get(token) !== entry) return {error:'VIDEO_FRAME_FAILED'};
      entry.blob = blob;
      return {width, height, time, size:blob.size};
    } catch (error) {
      return {error:error?.name === 'SecurityError' ? 'VIDEO_FRAME_PROTECTED' : 'VIDEO_FRAME_FAILED'};
    } finally {
      if (canvas) canvas.width = canvas.height = 0;
    }
  }

  const remember = (video, priority, area) => {
    if (frames.size >= 8) return null;
    frames.set(token, {video:new WeakRef(video), source:video.currentSrc, stream:video.srcObject, timer:setTimeout(() => frames.delete(token), 90000)});
    return {priority, area};
  };
  if (action === 'inline') {
    const selected = globalThis.__medialatchInlineFrame, video = selected?.ref.deref();
    return ready(video) && video.currentSrc === selected.source && video.srcObject === selected.stream ? remember(video, 4, 0) : null;
  }
  if (action === 'context') {
    const click = globalThis.__imageSaverContextTarget;
    const selected = click && Date.now() - click.at < 60000 ? click.captureSelection?.()?.element : null;
    if (ready(selected) && (!argument || selected.currentSrc === argument || selected.src === argument)) return remember(selected, 4, 0);
    if (argument) {
      // A video menu supplies the exact src even when controls hide the video in the gesture path.
      const matched = Array.from(document.querySelectorAll('video')).filter(video => ready(video) && (video.currentSrc === argument || video.src === argument));
      if (matched.length === 1) return remember(matched[0], 4, 0);
    }
    return null;
  }

  const fullscreen = document.fullscreenElement;
  const videos = [];
  const collect = scope => {
    for (const element of scope.querySelectorAll('*')) {
      if (ready(element)) videos.push(element);
      if (element.shadowRoot) collect(element.shadowRoot);
    }
  };
  collect(document);
  if (action === 'presence') return videos.some(video => {
    const rect = video.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0;
  });
  if (!videos.length) return null;
  // IntersectionObserver clips media against the top viewport and every intervening iframe, including OOPIFs.
  const intersections = await new Promise(resolve => {
    const entries = [];
    const finish = () => { clearTimeout(timer); observer.disconnect(); resolve(entries); };
    const observer = new IntersectionObserver(batch => { entries.push(...batch); if (entries.length >= videos.length) finish(); });
    const timer = setTimeout(finish, 250);
    for (const video of videos) observer.observe(video);
  });
  let best;
  for (const {target:video, intersectionRect:rect} of intersections) {
    const area = rect.width * rect.height;
    if (!ready(video) || !(area > 0)) continue;
    let node = video;
    while (node && node !== fullscreen) node = node.parentElement || node.getRootNode().host;
    const priority = fullscreen && node === fullscreen ? 3 : !video.paused && !video.ended ? 2 : 1;
    if (!best || priority > best.priority || (priority === best.priority && area > best.area)) best = {video, priority, area};
  }
  return best ? remember(best.video, best.priority, best.area) : null;
}

if (typeof module === 'object' && module.exports) module.exports = videoFrameCapture;
