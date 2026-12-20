// Persist capabilities for worker restarts without retaining source URLs or image data.
(function (root) {
  function create({chrome, admitContext, allowsSource, fetch: fetchInput, now = Date.now}) {
    const sessions = new Map(), pending = new Set(), used = new Map(), TTL = 5 * 60 * 1000, LIMIT = 8, MAX_BYTES = 8 * 1024 * 1024, MAX_DATA = 2 * 1024 * 1024;
    const request = fetchInput || ((...args) => fetch(...args));
    const idOk = id => typeof id === 'string' && /^[a-f0-9-]{36}$/.test(id);
    const urlOrigin = value => { try { const u = new URL(value); return ['http:', 'https:'].includes(u.protocol) ? u.origin : ''; } catch (_) { return ''; } };
    const key = 'medialatchMediaSearch', expiryAlarm = 'medialatch-media-search-expiry', store = chrome.storage?.session;
    let writes = Promise.resolve();
    function persist() {
      const rows = [...sessions.values()].map(({token,tab,frame,document,origin,at,consumer}) => ({token,tab,frame,document,origin,at,consumer}));
      writes = writes.then(async () => {
        await store?.set({[key]:rows});
        if (rows.length) await chrome.alarms?.create?.(expiryAlarm,{when:Math.min(...rows.map(s=>s.at))+TTL});
        else await chrome.alarms?.clear?.(expiryAlarm);
      }).catch(() => {});
      return writes;
    }
    const ask = (s, action, extra = {}) => chrome.tabs.sendMessage(s.tab, {action, token:s.token, ...extra}, {frameId:s.frame, documentId:s.document});
    const host = (s, action, extra = {}) => chrome.tabs.sendMessage(s.tab, {action, token:s.token, ...extra}, {frameId:0});
    function drop(s) {
      sessions.delete(s.token);
      s.controller?.abort();
      void ask(s,'MEDIA_SEARCH_RELEASE').catch(() => {});
    }
    const fresh = s => now() - s.at < TTL;
    const current = s => sessions.get(s.token) === s && fresh(s);
    function prune() {
      for (const s of sessions.values()) if (!fresh(s)) drop(s);
      for (const [token, at] of used) if (now() - at >= TTL) used.delete(token);
      while (used.size > 64) used.delete(used.keys().next().value);
    }
    const ready = store?.get(key).then(result => {
      const rows = Array.isArray(result?.[key]) ? result[key] : [];
      for (const row of rows.slice(-LIMIT)) {
        if (!row || !idOk(row.token) || !Number.isSafeInteger(row.tab) || !Number.isInteger(row.frame) || row.frame < 0 ||
            typeof row.document !== 'string' || !row.document || !row.origin || urlOrigin(row.origin) !== row.origin ||
            !Number.isFinite(row.at) || row.at > now() || !fresh(row) || !(row.consumer === null || typeof row.consumer === 'string')) continue;
        const {token,tab,frame,document,origin,at,consumer} = row;
        sessions.set(token,{token,tab,frame,document,origin,at,consumer});
      }
      if (rows.length) return persist();
    }).catch(() => {}) || Promise.resolve();
    chrome.alarms?.onAlarm?.addListener(({name}) => {
      if (name === expiryAlarm) void ready.then(() => { prune(); return persist(); });
    });
    async function sameTab(s) { try { return urlOrigin((await chrome.tabs.get(s.tab)).url) === s.origin; } catch (_) { return false; } }
    async function verify(s, expectedUrl) {
      if (!current(s) || !(await sameTab(s))) return false;
      try {
        const answer = await ask(s, 'MEDIA_SEARCH_VERIFY');
        return current(s) && answer?.ok === true && (expectedUrl === undefined || answer.url === expectedUrl);
      } catch (_) { return false; }
    }
    const validData = data => typeof data === 'string' && data.length <= MAX_DATA && /^data:image\/webp;base64,[A-Za-z0-9+/]+=*$/.test(data);
    async function thumbnail(url, controller) {
      const u = new URL(url);
      if (!['http:', 'https:'].includes(u.protocol) || u.username || u.password) throw Error('URL');
      const timer = setTimeout(() => controller.abort(), 10000);
      try {
        const response = await request(u.href, {credentials:'include', redirect:'error', signal:controller.signal});
        if (!response.ok || response.redirected || !/^image\/(?:jpeg|png|webp|gif|avif)(?:\s*;|$)/i.test(response.headers.get('content-type') || '')) throw Error('TYPE');
        const length = Number(response.headers.get('content-length'));
        if (length > MAX_BYTES) throw Error('SIZE');
        if (!response.body?.getReader) throw Error('STREAM');
        const reader = response.body.getReader(), parts = []; let size = 0;
        try {
          for (;;) { const {done,value} = await reader.read(); if (done) break; size += value.byteLength; if (size > MAX_BYTES) { controller.abort(); throw Error('SIZE'); } parts.push(value); }
        } finally { reader.releaseLock(); }
        if (!size || controller.signal.aborted) throw Error('EMPTY');
        const bitmap = await createImageBitmap(new Blob(parts, {type:response.headers.get('content-type').split(';')[0]}));
        try {
          if (!bitmap.width || !bitmap.height || bitmap.width * bitmap.height > 100000000) throw Error('DIMENSIONS');
          const scale = Math.min(640 / bitmap.width, 640 / bitmap.height, 1), canvas = new OffscreenCanvas(Math.max(1,Math.round(bitmap.width*scale)),Math.max(1,Math.round(bitmap.height*scale)));
          canvas.getContext('2d').drawImage(bitmap,0,0,canvas.width,canvas.height);
          const blob = await canvas.convertToBlob({type:'image/webp',quality:.75});
          if (blob.type !== 'image/webp' || !blob.size || blob.size > MAX_DATA * .75) throw Error('ENCODE');
          const bytes = new Uint8Array(await blob.arrayBuffer()); let binary = '';
          for (let i=0;i<bytes.length;i+=0x8000) binary += String.fromCharCode(...bytes.subarray(i,i+0x8000));
          return 'data:image/webp;base64,' + btoa(binary);
        } finally { bitmap.close(); }
      } finally { clearTimeout(timer); }
    }
    async function getPreview(s) {
      if (!(await verify(s))) throw Error('STALE');
      const result = await ask(s,'MEDIA_SEARCH_CAPTURE');
      if (!result?.ok) throw Error('UNAVAILABLE');
      if (validData(result.data)) { if (!(await verify(s))) throw Error('STALE'); return result.data; }
      if (typeof result.url !== 'string' || result.url.length > 32768 || !allowsSource(result.url,s.origin) || !(await verify(s,result.url))) throw Error('STALE');
      const controller = new AbortController(); s.controller = controller;
      try {
        const data = await thumbnail(result.url,controller);
        if (controller.signal.aborted || !(await verify(s,result.url)) || !validData(data)) throw Error('STALE');
        return data;
      } finally { if (s.controller === controller) s.controller = null; }
    }
    async function show(s) {
      const {uiMotion}=await chrome.storage?.local?.get('uiMotion')?.catch(()=>({})) || {};
      const extra={uiMotion:uiMotion==='full'||uiMotion==='reduced'?uiMotion:undefined};
      try { return await host(s,'MEDIALATCH_SEARCH_SHOW',extra); }
      catch (_) {
        await chrome.scripting.executeScript({target:{tabId:s.tab,frameIds:[0]},files:['content/content_viewer.js']});
        return host(s,'MEDIALATCH_SEARCH_SHOW',extra);
      }
    }
    async function start(s) {
      await ready;
      prune();
      if (used.has(s.token) || pending.has(s.token) || sessions.has(s.token)) return false;
      pending.add(s.token); used.set(s.token,now());
      try {
        if (!s.origin || !(await sameTab(s))) return false;
        while (sessions.size >= LIMIT) drop(sessions.values().next().value);
        sessions.set(s.token,s);
        if (!(await verify(s))) throw Error('STALE');
        await persist();
        if (!current(s)) return false;
        const result = await show(s);
        if (!result?.success || !(await sameTab(s)) || !current(s)) throw Error('STALE');
        return true;
      } catch (_) {
        if (sessions.get(s.token) === s) { drop(s); await persist(); }
        return false;
      }
      finally { pending.delete(s.token); }
    }
    async function openContext(info,tab) {
      if (!Number.isSafeInteger(tab?.id) || !Number.isInteger(info?.frameId) || info.frameId < 0) return false;
      const token = crypto.randomUUID(), claim = {src:info.srcUrl || '',link:info.linkUrl || '',proof:crypto.randomUUID()};
      if (await admitContext(tab.id,info.frameId,claim) !== 'proven' || !claim.documentId) return false;
      const current = await chrome.tabs.get(tab.id), s = {token,tab:tab.id,frame:info.frameId,document:claim.documentId,origin:urlOrigin(current.url),at:now(),consumer:null,controller:null};
      try {
        await chrome.scripting.executeScript({target:{tabId:s.tab,documentIds:[s.document]},files:['content/content_media_search.js']});
        await ask(s,'MEDIA_SEARCH_CONTEXT_CAPTURE',{proof:claim.proof});
        return await start(s);
      } catch (_) { return false; }
    }
    chrome.runtime.onMessage.addListener((m,sender,respond) => {
      if (!m || !['MEDIA_SEARCH_OPEN','MEDIA_SEARCH_GET','MEDIA_SEARCH_CLOSE'].includes(m.action)) return false;
      (async () => {
        if (sender?.id !== chrome.runtime.id || !idOk(m.token) || !Number.isSafeInteger(sender.tab?.id) || !Number.isInteger(sender.frameId) || sender.frameId < 0 || typeof sender.documentId !== 'string' || !sender.documentId) return {success:false,error:'PREVIEW_UNAVAILABLE'};
        if (m.action === 'MEDIA_SEARCH_OPEN') {
          if (!urlOrigin(sender.url) || !urlOrigin(sender.tab.url)) return {success:false,error:'PREVIEW_UNAVAILABLE'};
          const s = {token:m.token,tab:sender.tab.id,frame:sender.frameId,document:sender.documentId,origin:urlOrigin(sender.tab.url),at:now(),consumer:null,controller:null};
          return {success:await start(s)};
        }
        await ready;
        const s = sessions.get(m.token), page = sender.url?.split(/[?#]/)[0];
        if (!s || !fresh(s) || sender.tab.id !== s.tab || sender.frameId <= 0 || page !== chrome.runtime.getURL('')+'popup/preview.html' || (s.consumer && s.consumer !== sender.documentId) || !(await sameTab(s))) return {success:false,error:'PREVIEW_UNAVAILABLE'};
        if (m.action !== 'MEDIA_SEARCH_CLOSE' || !s.consumer) {
          const proof = await host(s,'MEDIALATCH_SEARCH_VERIFY').catch(() => null);
          if (!proof?.success || !(await sameTab(s))) return {success:false,error:'PREVIEW_UNAVAILABLE'};
        }
        if (!current(s) || (s.consumer && s.consumer !== sender.documentId)) return {success:false,error:'PREVIEW_UNAVAILABLE'};
        if (m.action === 'MEDIA_SEARCH_CLOSE') { drop(s); await persist(); await host(s,'MEDIALATCH_SEARCH_HIDE').catch(() => {}); return {success:true}; }
        if (s.busy) return {success:false,error:'PREVIEW_UNAVAILABLE'};
        s.busy = true;
        try {
          if (!s.consumer) { s.consumer = sender.documentId; await persist(); }
          if (!current(s)) throw Error('STALE');
          await host(s,'MEDIALATCH_SEARCH_READY');
          return {success:true,data:await getPreview(s)};
        }
        finally { s.busy = false; }
      })().then(respond,() => respond({success:false,error:'PREVIEW_UNAVAILABLE'}));
      return true;
    });
    async function forget(tab) {
      await ready;
      const revoked = [...sessions.values()].filter(s => s.tab === tab);
      for (const s of revoked) drop(s);
      if (revoked.length) await persist();
    }
    chrome.tabs.onRemoved?.addListener(tab => { void forget(tab); });
    chrome.tabs.onUpdated?.addListener((tab,change) => { if (change.status === 'loading' || change.url) void forget(tab); });
    return {openContext};
  }
  root.MediaLatchMediaSearch = {create};
})(globalThis);
