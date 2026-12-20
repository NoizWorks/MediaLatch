// Selected media stays in its own isolated document; tokens never carry a URL from the caller.
(() => {
  if (globalThis.MediaLatchMediaSearch) return;
  const entries = new Map(), TTL = 5 * 60 * 1000, LIMIT = 8, MAX_DATA = 2 * 1024 * 1024;
  const uuid = () => crypto.randomUUID();
  const source = el => String(el.currentSrc || el.src || '');
  const poster = el => el.tagName === 'VIDEO' ? String(el.poster || '') : '';
  function drop(token) {
    const entry = entries.get(token);
    if (entry) { clearTimeout(entry.timer); entries.delete(token); }
  }
  function prune() {
    const now = Date.now();
    for (const [key, value] of entries) if (now - value.at >= TTL) drop(key);
    while (entries.size >= LIMIT) drop(entries.keys().next().value);
  }
  function create(el, guard, token = uuid()) {
    if (!el || !['IMG', 'VIDEO'].includes(el.tagName) || !el.isConnected || typeof guard !== 'function') return null;
    drop(token);
    prune();
    const snapshot = {el, guard, src: source(el), current: String(el.currentSrc || ''), poster: poster(el), href: location.href, at: Date.now()};
    snapshot.timer = setTimeout(() => drop(token), TTL);
    entries.set(token, snapshot);
    return token;
  }
  function held(token) {
    const entry = entries.get(token);
    if (!entry) return null;
    try {
      if (Date.now() - entry.at >= TTL || location.href !== entry.href || !entry.el.isConnected ||
          source(entry.el) !== entry.src || String(entry.el.currentSrc || '') !== entry.current || poster(entry.el) !== entry.poster || !entry.guard()) {
        drop(token); return null;
      }
      return entry;
    } catch (_) { drop(token); return null; }
  }
  function fallback(entry) {
    const raw = entry.el.tagName === 'IMG' ? entry.current : entry.poster;
    try {
      const url = new URL(raw, entry.href);
      if (!raw || !['http:', 'https:'].includes(url.protocol) || url.username || url.password) return null;
      return url.href;
    } catch (_) { return null; }
  }
  function capture(token) {
    const entry = held(token); if (!entry) return {ok:false};
    const el = entry.el, w = el.tagName === 'IMG' ? el.naturalWidth : el.videoWidth, h = el.tagName === 'IMG' ? el.naturalHeight : el.videoHeight;
    if (w > 0 && h > 0 && (el.tagName !== 'VIDEO' || el.readyState >= 2)) {
      try {
        const scale = Math.min(640 / w, 640 / h, 1), canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(w * scale)); canvas.height = Math.max(1, Math.round(h * scale));
        canvas.getContext('2d').drawImage(el, 0, 0, canvas.width, canvas.height);
        const data = canvas.toDataURL('image/webp', .75);
        if (held(token) && /^data:image\/webp;base64,[A-Za-z0-9+/]+=*$/.test(data) && data.length <= MAX_DATA) return {ok:true,data};
      } catch (_) { /* Tainted or undecodable pixels: use only this element's frozen image/poster. */ }
    }
    const url = fallback(entry);
    return held(token) && url ? {ok:true,url} : {ok:false};
  }
  async function open(element, valid, event) {
    if (!event?.isTrusted || typeof valid !== 'function') return false;
    const token = create(element, valid);
    if (!token || !held(token)) return false;
    try {
      const result = await chrome.runtime.sendMessage({action:'MEDIA_SEARCH_OPEN',token});
      if (!result?.success) drop(token);
      return Boolean(result?.success);
    } catch (_) { drop(token); return false; }
  }
  chrome.runtime.onMessage.addListener((m, sender, respond) => {
    if (sender?.id !== chrome.runtime.id || sender.tab || sender.url?.split(/[?#]/)[0] !== chrome.runtime.getURL('background.js') || !m || !['MEDIA_SEARCH_CAPTURE','MEDIA_SEARCH_VERIFY','MEDIA_SEARCH_CONTEXT_CAPTURE','MEDIA_SEARCH_RELEASE'].includes(m.action)) return false;
    if (m.action === 'MEDIA_SEARCH_CONTEXT_CAPTURE') {
      const cap = globalThis.__imageSaverContextTarget;
      if (typeof m.token !== 'string' || !/^[a-f0-9-]{36}$/.test(m.token) || !cap || cap.proof !== m.proof) { respond({ok:false}); return false; }
      const selection = cap.captureSelection?.();
      const guard = () => globalThis.__imageSaverContextTarget === cap && cap.proof === m.proof && selection?.check();
      if (!selection || !guard() || !create(selection.element, guard, m.token)) { respond({ok:false}); return false; }
      respond(capture(m.token)); return false;
    }
    if (typeof m.token !== 'string') { respond({ok:false}); return false; }
    if (m.action === 'MEDIA_SEARCH_RELEASE') { drop(m.token); respond({ok:true}); return false; }
    if (m.action === 'MEDIA_SEARCH_CAPTURE') respond(capture(m.token));
    else { const entry = held(m.token); respond(entry ? {ok:true,url:fallback(entry)} : {ok:false}); }
    return false;
  });
  globalThis.MediaLatchMediaSearch = {open};
})();
