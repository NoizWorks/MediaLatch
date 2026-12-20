'use strict';
// VK-INLINE-01: the inline Save this / Save all (N) controls on vk.ru, through the production routes: the real content script (content/inline/sites/vk.js, in a jsdom window) -> a real
// message to the real background.js (sender checks, one-shot token, same frame and document proof, frozen batch items) -> the real generic resolver and download pipeline (the one the
// context menu uses; there is no VK downloader). Everything the pages here contain is DERIVED, not live VK: the host family (*.vkuserphoto.ru), the .jpg extension, the
// /photo-OWNER_ID, /video-... and /clip-... link routes and a loaded <img> were observed or are public route shapes; the post markup, semantic ARIA attachment lists (standards-derived, not observed on VK), the attribute NAMES that carry the post
// key, the video hosts (taken from the page's own published CSP) and the query parameter names are placeholders chosen only to exercise the code (the handler reads values, never names).
// The final carousel/grid regressions reproduce sanitized live VK structure captured on 2026-10-16; other structures above remain derived. Layout is stubbed (jsdom has none). A fixture proves code, not original bytes or live-site acceptance.
const assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path'), vm = require('node:vm'), { createRequire } = require('node:module');
const ROOT = path.resolve(__dirname, '..');
const { JSDOM } = createRequire(path.join(ROOT, 'ui/package.json'))('jsdom');
const { createTestEnv } = require('./test_context_target_avatar');
const png = fs.readFileSync(path.join(ROOT, 'icons/128.png'));
const code = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, what, ms = 4000) { for (let t = 0; t < ms; t += 10) { if (await fn()) return; await sleep(10); } throw new Error('TIMEOUT ' + what); }
// a minimal complete MP4 start (ftyp isom): what the existing direct-video verification accepts
const mp4 = new Uint8Array([0x00, 0x00, 0x00, 0x1c, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d, 0x00, 0x00, 0x02, 0x00, 0x69, 0x73, 0x6f, 0x6d, 0x69, 0x73, 0x6f, 0x32, 0x6d, 0x70, 0x34, 0x31]);

const OWNER = '218466214', POST = '1601', PAGE = `https://vk.ru/wall-${OWNER}_${POST}`;
const SIG = 'S1gN4tUr3x9z', SHORT = '48151623';            // fake signature bytes that must never reach a log; a short numeric secret
const photo = (n, host = 'sun9-52.vkuserphoto.ru') => `https://${host}/impg/p${n}AbCd/photo${n}.jpg?size=849x1133&quality=95&sign=${SIG}${n}&cs=${SHORT}&type=album`;
const video = (n, host = 'vkvd1.okcdn.ru') => `https://${host}/vid${n}/video${n}.mp4?extra=${SIG}${n}&hash=${SHORT}`;
const poster = (n) => photo(500 + n);
const AVATAR = 'https://sun9-1.vkuserphoto.ru/impg/avatar.jpg?size=50x50&sign=' + SIG;
const route = { photo: (n) => `/photo-${OWNER}_45723941${n}`, video: (n) => `/video-${OWNER}_45623900${n}`, clip: (n) => `/clip-${OWNER}_45623977${n}` };

function build({ url = PAGE, html, lang = 'en', failUrls = [], batch = false, contentLog = null }) {
  const bg = createTestEnv(), s = bg.bgSandbox, calls = [], failures = [], opened = [], sent = [], asks = [], logs = [], begun = [], contentListeners = [];
  const dom = new JSDOM(html, { url, runScripts: 'outside-only', pretendToBeVisual: true }), w = dom.window;
  const rects = new WeakMap(), shadows = new WeakMap(), placed = new Set(), pinned = new Set();
  Object.defineProperty(w, 'innerWidth', { value: 1400 }); Object.defineProperty(w, 'innerHeight', { value: 2400 });
  // jsdom has no layout, hit testing, loading or trusted events: the harness supplies rectangles, a hit stack, closed-shadow access, `complete`/natural sizes and a test flag for isTrusted
  const rectOf = (el) => {
    // the control is a local absolute child of its container (or of the body): its page rectangle is the container's rectangle plus its own offset
    if (el.getAttribute && el.getAttribute('data-image-saver-inline')) { const st = el.style, base = el.parentElement && el.parentElement !== el.ownerDocument.body ? rects.get(el.parentElement) : null; return { left: (base ? base.left : 0) + parseFloat(st.left), top: (base ? base.top : 0) + parseFloat(st.top), width: parseFloat(st.width), height: parseFloat(st.height) }; }
    return rects.get(el);
  };
  w.Element.prototype.getBoundingClientRect = function () { const r = rectOf(this); return r ? { left: r.left, top: r.top, right: r.left + r.width, bottom: r.top + r.height, width: r.width, height: r.height } : { left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0 }; };
  // paint order of an element: the (z, depth) of every transformed ancestor (a stacking context) from the outside in, then its own z and depth; compared lexicographically, highest first
  const orderKey = (el, r) => {
    const ancestors = []; for (let a = el.parentElement; a; a = a.parentElement) ancestors.unshift(a);
    const key = []; for (const a of ancestors) { const tr = a.style && a.style.transform; if (tr && tr !== 'none') key.push((rects.get(a) || {}).z || 0, hitDepth(a)); }
    key.push(el.hasAttribute('data-image-saver-inline') ? 1e9 : (r.z || 0), hitDepth(el));
    return key;
  };
  const cmpKey = (a, b) => { for (let i = 0; i < Math.max(a.length, b.length); i++) { const d = (b[i] ?? -1) - (a[i] ?? -1); if (d) return d; } return 0; };
  const hitDepth = (el) => { let d = 0; for (let p = el; p; p = p.parentElement) d++; return d; };
  // like a browser, a point outside an ancestor that clips its content does not hit the content (an image that overflows its tile is only hit inside the tile)
  const clippedAt = (el, x, y) => {
    for (let a = el.parentElement; a; a = a.parentElement) {
      const cs = w.getComputedStyle(a); if (!/^(?:hidden|clip)$/.test(cs.overflow) && !/^(?:hidden|clip)$/.test(cs.overflowX) && !/^(?:hidden|clip)$/.test(cs.overflowY)) continue;
      const r = rects.get(a); if (r && !(x >= r.left && x <= r.left + r.width && y >= r.top && y <= r.top + r.height)) return true;
    }
    return false;
  };
  const stackAt = (x, y) => {
    const hits = [];
    for (const el of w.document.querySelectorAll('*')) { const r = rectOf(el); if (r && x >= r.left && x <= r.left + r.width && y >= r.top && y <= r.top + r.height && !clippedAt(el, x, y)) hits.push([orderKey(el, r), el]); }
    return hits.sort((a, b) => cmpKey(a[0], b[0])).map((h) => h[1]);
  };
  w.document.elementsFromPoint = stackAt;
  w.document.elementFromPoint = (x, y) => stackAt(x, y)[0] || null;
  const loaded = (root) => {
    for (const img of root.querySelectorAll('img')) { if (img.__vk) continue; img.__vk = true; Object.defineProperty(img, 'complete', { configurable: true, get() { return !this.hasAttribute('data-loading'); } }); Object.defineProperty(img, 'naturalWidth', { configurable: true, get() { return this.hasAttribute('data-loading') ? 0 : 849; } }); Object.defineProperty(img, 'naturalHeight', { configurable: true, get() { return this.hasAttribute('data-loading') ? 0 : 1133; } }); Object.defineProperty(img, 'currentSrc', { configurable: true, get() { return this.getAttribute('src') || ''; } }); }
    for (const v of root.querySelectorAll('video')) { if (v.__vk) continue; v.__vk = true; Object.defineProperty(v, 'currentSrc', { configurable: true, get() { return this.getAttribute('src') || ''; } }); }
  };
  loaded(w.document);
  const attach = w.Element.prototype.attachShadow;
  w.Element.prototype.attachShadow = function (init) { const root = attach.call(this, init); shadows.set(this, root); return root; };
  const wrapped = new WeakMap(), add = w.EventTarget.prototype.addEventListener, remove = w.EventTarget.prototype.removeEventListener;
  w.EventTarget.prototype.addEventListener = function (type, fn, opts) {
    if (typeof fn !== 'function') return add.call(this, type, fn, opts);
    if (!wrapped.has(fn)) wrapped.set(fn, function (ev) { return fn.call(this, new Proxy(ev, { get: (t, p) => (p === 'isTrusted' ? t.testTrusted === true : (typeof t[p] === 'function' ? t[p].bind(t) : t[p])) })); });
    return add.call(this, type, wrapped.get(fn), opts);
  };
  w.EventTarget.prototype.removeEventListener = function (type, fn, opts) { return remove.call(this, type, wrapped.get(fn) || fn, opts); };

  const page = { w, d: w.document, bg, s, calls, failures, opened, sent, asks, logs, begun, contentListeners, documentId: 'doc-1', senderOverride: null, proofHook: null, beforeAsk: null, delay: {}, cancelled: false, scrolled: 0, rects, loaded: () => loaded(w.document) };
  w.chrome = { runtime: { id: 'mock-extension-id', sendMessage: (msg) => {
    if(msg.action!=='INLINE_CLOUD_CAPABILITIES')sent.push(msg);
    const sender = Object.assign({ id: 'mock-extension-id', tab: { id: 1, active: true, url: w.location.href }, frameId: 0, documentId: page.documentId, url: w.location.href }, page.senderOverride);
    for (const cb of s.chrome.runtime.onMessage._listeners) cb(msg, sender, () => {});
    return Promise.resolve();
  }, onMessage: { addListener: (fn) => contentListeners.push(fn), removeListener: (fn) => { const i = contentListeners.indexOf(fn); if (i >= 0) contentListeners.splice(i, 1); } } },
  i18n: { getUILanguage: () => lang }, storage: { local: { get: async () => ({ uiLanguage: lang }) }, onChanged: { addListener() {} } } };
  s.chrome.tabs.get = async (id) => ({ id, url: w.location.href });
  s.chrome.tabs.sendMessage = async (tabId, msg, opts = {}) => {
    asks.push({ msg, opts });
    if (page.beforeAsk) page.beforeAsk(msg);
    const frame = page.senderOverride && 'frameId' in page.senderOverride ? page.senderOverride.frameId : 0;      // the frame that sent the message is the frame that answers
    if (opts.frameId !== frame || (opts.documentId && opts.documentId !== page.documentId)) throw new Error('Could not establish connection. Receiving end does not exist.');
    return new Promise((resolve) => {
      let answered = false;
      for (const cb of contentListeners) cb(msg, { id: 'mock-extension-id' }, (v) => { answered = true; resolve(page.proofHook ? page.proofHook(msg, v) : v); });
      setTimeout(() => { if (!answered) resolve(undefined); }, 30);
    });
  };
  s.chrome.scripting.executeScript = async (call) => {
    if (call.target.documentIds && !call.target.documentIds.includes(page.documentId)) throw new Error('No document with id');
    (page.executions ||= []).push(call);
    return [{ result: await w.eval('(' + call.func + ')')(...(call.args || [])), frameId: 0, documentId: page.documentId }];
  };
  s.TextDecoder = TextDecoder; s.URLSearchParams = URLSearchParams; s.Buffer = Buffer;
  // a stale or foreign context-menu capture must never decide an inline click: if the pipeline asked the gesture gate about this selection it would be refused
  s.resolveContextOwner = async () => 'refused';
  // everything the worker prints or journals is collected (never forwarded): a secret must not be in any of it
  const say = (...args) => { logs.push(args.map((a) => { try { return typeof a === 'string' ? a : JSON.stringify(a); } catch (_) { return String(a); } }).join(' ')); };
  s.console = { log: say, info: say, warn: say, error: say, debug: say };
  // the journal stores what its own sanitizer lets through (allowlisted keys, a host instead of an address); the same reduction is applied here to see what would be stored
  const journal = s.dbg; s.dbg = (comp, act, out, why, details, extra) => { try { logs.push('journal ' + JSON.stringify(s.ImageSaverDebug.sanitizeEvent({ t: Date.now(), lvl: 'info', comp, act, out, why: why || undefined, d: typeof details === 'function' ? details() : details }, { src: 'worker' }))); } catch (_) {} return journal(comp, act, out, why, details, extra); };
  const isMp4 = (u) => /\.mp4(\?|$)/.test(u);
  s.fetch = async (raw, options = {}) => {
    calls.push({ url: raw, method: options.method || 'GET', context: options.__document ? 'document' : 'worker' });
    if (page.delay[raw]) await sleep(page.delay[raw]);
    if (failUrls.includes(raw)) return new Response('gone', { status: 404 });
    if (/^https:\/\/(?:vk\.ru|vk\.com|vkvideo\.ru)\/al_video\.php\?act=show$/.test(raw)) {
      const form = new URLSearchParams(options.body); (page.vkRequests ||= []).push({ url: raw, options, form });
      if (page.vkWorkerRefuses && !options.__document) return Response.json({ payload: ['8', []] });
      return Response.json(page.vkMetadata?.[form.get('video')] || { payload: [0, []] });
    }
    if (page.vkFiles?.[raw]) {
      const f = page.vkFiles[raw];
      return new Response(options.method === 'HEAD' ? null : f.bytes, { headers: { 'content-type': f.mime, 'content-length': String(f.bytes.length) } });
    }
    if (isMp4(raw)) return new Response(options.method === 'HEAD' ? null : mp4, { headers: { 'content-type': 'video/mp4', 'content-length': String(mp4.length) } });
    if (/vkuserphoto\.ru|userapi\.com/.test(raw)) return new Response(options.method === 'HEAD' ? null : png, { headers: { 'content-type': 'image/png', 'content-length': String(png.length) } });
    return new Response('not found', { status: 404 });
  };
  w.fetch = (raw, options = {}) => s.fetch(new URL(raw, w.location.href).href, { ...options, __document: true });
  w.TextDecoder = TextDecoder; w.AbortController = AbortController;
  vm.runInContext('PAWCHIVE_POST_MEDIA_PACE_MS=0', s);
  // the progress record of a batch: a stand-in that records what the manager would be told (the real manager is exercised by test_download_manager / test_ux_feedback)
  s.batchOpen = async (site, count, partial) => { opened.push([site, count, partial]); return batch ? { id: 'batch-test' } : null; };
  s.batchStopped = async (ref) => Boolean(ref) && page.cancelled;
  const fail = s.fbFail; s.fbFail = async (op, failure) => { failures.push(failure); return fail(op, failure); };
  const begin = s.fbBegin; s.fbBegin = async (o, t) => { begun.push(o); return begin(o, t); };
  s.managedDownload = async (options) => { const r = await s.fetch(options.url, { method: 'GET' }); if (!r.ok) throw new Error('HTTP_ERROR'); return s.chrome.downloads.download(options); };
  w.eval(code('lib/inline_geometry.js'));
  const content = require('./helpers/inline.cjs').source('vk');
  w.eval(code('lib/i18n.js'));
  if (contentLog) w.ImageSaverDebug = { client: () => ({ log: (...args) => contentLog.push(args), cid: () => 'c0ffee00', enabled: () => true }) }; // the content script's journal client, spied
  page.inject = () => w.eval(content);
  page.inject();
  Object.assign(page, {
    place(el, left, top, width, height, z) { if (el) { rects.set(el, { left, top, width, height, z }); placed.add(el); } },
    pin(el) { pinned.add(el); },                       // a fixed element (a site header) does not move with the page
    // the page scrolls by dy: every placed element moves, a pinned one does not; scroll listeners run
    async scroll(dy) { page.scrolled += dy; for (const el of placed) { const r = rects.get(el); if (r && !pinned.has(el)) rects.set(el, { ...r, top: r.top - dy }); } w.dispatchEvent(new w.Event('scroll')); await sleep(200); },
    // where the control is: its page rectangle and the id of the node it is attached to
    box() { const h = page.host(); if (!h) return null; const r = h.getBoundingClientRect(); return { left: r.left, top: r.top, width: r.width, height: r.height, parent: h.parentElement && h.parentElement.id }; },
    // a pointer move; the kit evaluates it after its 60 ms hover timer. By default the test runs that same evaluation at once (and drops the pending timer) instead of waiting for it;
    // slow = true waits for the real timer (timers fire in order, so 72 ms always sees it), which is how the debounce itself is exercised
    async hover(x, y, slow = false) {
      w.document.dispatchEvent(new w.MouseEvent('pointermove', { clientX: x, clientY: y, bubbles: true }));
      const c = w.__medialatchInline && w.__medialatchInline.vk;
      if (slow || !c) { await sleep(72); return; }
      w.clearTimeout(c.st.timer); c.st.timer = null; c.evaluate(); await Promise.resolve();
    },
    host() { return w.document.querySelector('[data-image-saver-inline="vk"]'); },
    root() { const h = page.host(); return h && shadows.get(h); },
    buttons() { const root = page.root(); const b = root ? root.querySelectorAll('button') : []; return b.length ? { one: b[0], all: b[1], host: page.host() } : null; },
    both() { const b = page.buttons(); return Boolean(b) && !b.all.hasAttribute('hidden'); },
    click(btn, trusted = true) { const ev = new w.MouseEvent('click', { bubbles: true, cancelable: true }); ev.testTrusted = trusted; btn.dispatchEvent(ev); return ev; },
    media() { return calls.filter((c) => /vkuserphoto\.ru|userapi\.com|okcdn\.ru/.test(c.url)); },
    exported() { return bg.downloadedCalls.map((x) => x.url); },
    // waits until the pipeline has been quiet for a moment (a click's messages, proofs, requests, exports and failures have all happened), instead of a fixed worst-case sleep
    async idle(quiet = 60, max = 3000) {
      const sig = () => [sent.length, asks.length, calls.length, failures.length, begun.length, opened.length, bg.downloadedCalls.length].join();
      let last = sig(), since = Date.now(); const start = since;
      while (Date.now() - start < max) { await sleep(10); const s = sig(); if (s !== last) { last = s; since = Date.now(); } else if (Date.now() - since >= quiet) return; }
    },
    async settle(n) { if (n) await until(() => bg.downloadedCalls.length >= n, `${n} exports`); await page.idle(50); }
  });
  return page;
}

// ---- derived pages ----
// A post as VK renders it (structure captured 2026-10-16 from the live community page and feed, sanitized: collage-post.json, carousel-initial.json): the post box names itself with an intrinsic
// data-post-id, its attachments are links of the /photo-, /video-, /clip- OWNER_ID routes that wrap exactly one image, and a collage lays them out in a media-grid of media-grid-item tiles.
// Everything else here (hosts' query parameters, the +N tile, the comment markup, the video/clip tiles) is derived. attachments: [{ t: 'photo'|'video'|'clip'|'stray'|'overflow', n, src?, inner? }].
const KEY = `-${OWNER}_${POST}`;
function postHtml({ items, extra = '', boxAttr = 'data-post-id', key = KEY }) {
  const tile = (it, k) => {
    if (it.t === 'stray') return `<img id="i${k}" src="${it.src || photo(it.n)}">`; // a stray image that is not an attachment link, outside every tile
    const href = it.t === 'video' ? route.video(it.n) : it.t === 'clip' ? route.clip(it.n) : route.photo(it.n);
    const img = it.t === 'video' || it.t === 'clip' ? poster(it.n) : (it.src || photo(it.n));
    return `<div id="g${k}" data-testid="media-grid-item" style="position:relative;overflow:hidden"><a id="a${k}" href="${href}"><img id="i${k}" src="${img}">${it.inner || ''}${it.t === 'overflow' ? `<span id="o${k}">+3</span>` : ''}</a></div>`;
  };
  return `<!doctype html><body><div id="app"><div id="box" data-testid="post" ${boxAttr}="${key}" data-post-nesting-lvl="0"><a id="hdr" href="/club${OWNER}"><img id="ava" src="${AVATAR}"></a><div id="atts" data-testid="media-grid" data-sortable-root="true">${items.map(tile).join('')}</div>${extra}</div>
    <div id="reco"><a id="ra" href="/photo-111_222"><img id="ri" src="${photo(90)}"></a></div></div></body>`;
}
const photos = (n) => Array.from({ length: n }, (_, k) => ({ t: 'photo', n: k + 1 }));
function barePage(opts = {}) {                                   // the same post whose box carries no identity at all
  const b = build({ ...opts, html: postHtml({ items: photos(3) }).replace(KEY, 'nothing-here') });
  b.place(b.d.getElementById('app'), 0, 0, 1400, 2400); photos(3).forEach((_, k) => { for (const id of ['g', 'a', 'i']) b.place(b.d.getElementById(id + k), 100, 100 + k * 420, 600, 400); });
  return b;
}
function postPage(opts = {}) {
  const items = opts.items || photos(3), p = build({ ...opts, url: opts.url || PAGE, html: postHtml({ ...opts, items }) });
  p.place(p.d.getElementById('app'), 0, 0, 1400, 2400); p.place(p.d.getElementById('box'), 90, 40, 700, 2300); p.place(p.d.getElementById('atts'), 100, 100, 600, 2200);
  p.place(p.d.getElementById('hdr'), 100, 50, 48, 48); p.place(p.d.getElementById('ava'), 100, 50, 48, 48);
  items.forEach((_, k) => { const y = 100 + k * 420; p.place(p.d.getElementById('g' + k), 100, y, 600, 400); p.place(p.d.getElementById('a' + k), 100, y, 600, 400); p.place(p.d.getElementById('i' + k), 100, y, 600, 400); const o = p.d.getElementById('o' + k); if (o) p.place(o, 620, y + 20, 60, 30, 1); });
  p.place(p.d.getElementById('reco'), 900, 100, 220, 260); p.place(p.d.getElementById('ra'), 900, 100, 200, 200); p.place(p.d.getElementById('ri'), 900, 100, 200, 200);
  return p;
}
const at = (k) => [300, 300 + k * 420];                         // a point on tile k
const hover = (p, k) => p.hover(...at(k));
// a viewer-like page: one big image, no post root, the page address names a photo
function viewerPage(src = photo(7)) {
  const p = build({ url: `https://vk.ru/photo-${OWNER}_457239417`, html: `<!doctype html><body><div id="layer"><img id="big" src="${src}"></div></body>` });
  p.place(p.d.getElementById('layer'), 0, 0, 1400, 2000); p.place(p.d.getElementById('big'), 200, 100, 800, 1000);
  return p;
}
// an opened video / clip layer with one <video>
function playerPage(src, url = `https://vk.ru/video-${OWNER}_456239001`, extra = '', contentLog = null) {
  const p = build({ contentLog, url, html: `<!doctype html><body><div id="layer"><video id="v" src="${src}"></video>${extra}</div></body>` });
  p.place(p.d.getElementById('layer'), 0, 0, 1400, 2000); p.place(p.d.getElementById('v'), 200, 100, 800, 450);
  return p;
}
// ---- sanitized live structure: feed posts with a carousel or a collage (carousel-initial.json, carousel-second.json, collage-post.json of 2026-10-16) ----
// Kept from the captures: data-post-id + data-post-nesting-lvl on the post box and a second element with the same key inside it, the attachmentCarousel/gallery region, role=group slides
// labelled "k из N" with data-testid carousel-slide-k and data-index, the primary-attachment-photo frame, a zero-size photo link around an absolute image, full-height sibling arrow
// layers, the media-grid of media-grid-item tiles (two large ones and 90px thumbnails). Derived (never seen live): the carousel counter element, video/clip tiles, the +N tile,
// the comment and repost markup and every image size. A null item is a slide the page has not rendered yet.
const FEED = 'https://vk.ru/feed', FEEDKEY = '-218466214_25';
const hrefOf = (it) => (it.t === 'video' ? route.video(it.n) : it.t === 'clip' ? route.clip(it.n) : route.photo(it.n));
const srcOf = (it) => (it.t === 'video' || it.t === 'clip' ? poster(it.n) : (it.src || photo(it.n)));
function slideHtml(id, k, n, it) {
  const open = `<div id="${id}s${k}" role="group" aria-roledescription="Слайд" aria-label="${k + 1} из ${n}" data-testid="carousel-slide-${k}" data-index="${k}" style="overflow:hidden">`;
  if (!it) return open + '</div>';
  return open + `<div data-testid="carousel-slide"><div id="${id}f${k}" data-testid="primary-attachment-photo" style="position:relative;overflow:hidden"><div id="${id}c${k}" style="position:absolute"><a id="${id}a${k}" aria-label="Фотография" data-testid="primary-attachment-interactive-wrapper" href="${hrefOf(it)}"><img id="${id}i${k}" data-testid="primary-attachment-image-content" style="position:absolute" src="${srcOf(it)}">${it.inner || ''}</a></div></div></div></div>`;
}
function tileHtml(id, k, it) {
  const open = `<div id="${id}g${k}" data-testid="media-grid-item" style="position:relative">`;
  if (it.t === 'overlay') return open + `<span id="${id}o${k}">+${it.n}</span></div>`;
  const img = k < 2 ? `<div id="${id}f${k}" style="overflow:hidden"><img id="${id}i${k}" src="${srcOf(it)}"></div>` : `<img id="${id}i${k}" data-testid="media-grid-image" style="position:absolute" src="${srcOf(it)}">`;
  return open + `<div><a id="${id}a${k}" aria-label="Фотография" href="${hrefOf(it)}">${img}${it.inner || ''}</a></div></div>`;
}
function feedPost(id, post) {
  const { key = FEEDKEY, kind = 'carousel', items = photos(3), declared = items.length, nesting = '0', extra = '', counter = declared } = post;
  const head = `<div id="${id}" data-testid="post" data-post-id="${key}" data-post-nesting-lvl="${nesting}"><div id="${id}hdr"><a id="${id}ha" href="/club${OWNER}"><img id="${id}ava" src="${AVATAR}"></a></div>`;
  const foot = `<div id="${id}foot" data-post-id="${key}"></div>${extra}</div>`;
  if (kind === 'carousel') return head + `<div id="${id}car" class="attachmentCarousel" data-testid="gallery" role="region" aria-roledescription="Карусель" style="position:relative;overflow:hidden"><button id="${id}prev" data-testid="carousel-arrow-prev"></button><button id="${id}next" data-testid="carousel-arrow-next"></button>${counter ? `<span id="${id}cnt" data-testid="carousel-counter">1/${counter}</span>` : ''}<div id="${id}trk" style="display:flex;transform:translateX(0px)">${items.map((it, k) => slideHtml(id, k, declared, it)).join('')}</div></div>` + foot;
  return head + `<div id="${id}grid" data-testid="media-grid" data-sortable-root="true">${items.map((it, k) => tileHtml(id, k, it)).join('')}</div>` + foot;
}
// where everything is, for the post that starts at page height `at`; the active slide of a carousel is the visible one
function layoutPost(p, id, post, at, active) {
  const $ = (s) => p.d.getElementById(id + s), put = (s, ...a) => { if ($(s)) p.place($(s), ...a); };
  const items = post.items || photos(3), n = post.declared || items.length, top = at + 72;
  p.place($(''), 581, at, 551, 1411); put('hdr', 581, at, 551, 64); put('ha', 601, at + 4, 56, 56); put('ava', 601, at + 4, 56, 56); put('foot', 581, at + 1320, 551, 88);
  if ((post.kind || 'carousel') === 'carousel') {
    put('car', 581, top, 551, 710); put('trk', 581 - active * 551, top, n * 551, 710);
    if (active < n - 1) put('next', 1080, top, 52, 710, 2); if (active > 0) put('prev', 581, top, 52, 710, 2); put('cnt', 1090, top + 8, 40, 20, 2);
    items.forEach((it, k) => { const x = 581 + (k - active) * 551; put('s' + k, x, top, 551, 710); put('f' + k, x, top, 551, 710); put('c' + k, x, top, 551, 710); put('a' + k, x, top + 1, 0, 0); put('i' + k, x, top + 1, 551, 708, 1); });
  } else {
    put('grid', 581, top, 551, 458);
    items.forEach((it, k) => {
      if (k < 2) { const x = 581 + k * 277; put('g' + k, x, top, 275, 366); put('a' + k, x, top, 275, 366); put('f' + k, x, top, 275, 366); put('i' + k, x, top - 13, 275, 517); }
      else { const x = 581 + (k - 2) * 92, y = top + 368; put('g' + k, x, y, 90, 90); put('a' + k, x, y + 90, 0, 0); put('i' + k, x, y, 90, 90); put('o' + k, x, y, 90, 90, 1); }
    });
  }
}
function feedPage(posts, opts = {}) {
  const ids = posts.map((_, i) => 'p' + i);
  const p = build({ ...opts, url: opts.url || FEED, html: `<!doctype html><body><div id="feedroot">${posts.map((post, i) => feedPost(ids[i], post)).join('')}</div></body>` });
  p.state = { active: posts.map(() => 0), tops: posts.map((_, i) => 100 + i * 1500) }; p.ids = ids;
  p.relayout = () => { p.place(p.d.getElementById('feedroot'), 0, 0, 1400, 6000); posts.forEach((post, i) => layoutPost(p, ids[i], post, p.state.tops[i] - p.scrolled, p.state.active[i])); p.loaded(); };
  p.relayout();
  return p;
}
const centerOf = (p, id) => { const r = p.rects.get(p.d.getElementById(id)); return [r.left + r.width / 2, r.top + r.height / 2]; };
const hoverOn = (p, id) => p.hover(...centerOf(p, id));
const message = (p, which) => p.sent.filter((m) => m.action === which);
// Observed /al_video.php?act=show response shape; identities and signed file addresses below are synthetic.
const vkVideoKey = n => route.video(n).slice('/video'.length);
const vkProgressive = n => `https://vkvd712.okcdn.ru/?type=4&id=${n}&sig=${SIG}${n}&expires=2000000000`;
function vkVideoData(n, url = vkProgressive(n)) {
  const [oid, vid] = vkVideoKey(n).split('_').map(Number);
  return { payload: [0, [null, null, null, null, { mvData: { oid, vid, is_live: false }, player: { params: [{ oid, vid, url1080: url, hls: `https://vkvd712.okcdn.ru/${n}/index.m3u8?sig=${SIG}` }] } }]] };
}
function vkMetadata(p, n, data = vkVideoData(n)) {
  (p.vkMetadata ||= {})[vkVideoKey(n)] = data;
  (p.vkFiles ||= {})[vkProgressive(n)] = { bytes: mp4, mime: 'video/mp4' };
}

let passed = 0, failed = 0;
async function test(name, fn) {
  const t0 = Date.now();
  try { await fn(); passed++; console.log('  ✓ ' + name + (Date.now() - t0 > 1500 ? ` (${Date.now() - t0} ms)` : '')); } catch (e) { failed++; console.error('  ✗ ' + name); console.error(e.stack || e.message || e); }
}

(async () => {
  console.log('\n--- VK-INLINE-01: registration ---');
  await test('manifest: VK is served by the one inline content script (top frame, no new permission)', async () => {
    const m = JSON.parse(code('manifest.json')), entries = m.content_scripts.filter((c) => c.js.includes('content/inline/sites/vk.js'));
    assert.equal(entries.length, 1); assert(entries[0].matches.includes('https://vk.ru/*') && entries[0].matches.includes('https://vk.com/*')); assert(!entries[0].all_frames, 'the top frame only');
    assert.deepEqual(entries[0].js, ['lib/i18n_inline.js', 'lib/share_links.js', 'lib/sites.js', ...require('./helpers/inline.cjs').files('vk')]);
    assert.deepEqual(m.permissions, ['contextMenus', 'downloads', 'storage', 'scripting', 'declarativeNetRequest', 'offscreen', 'alarms', 'identity']); assert.deepEqual(m.host_permissions, ['http://*/*', 'https://*/*']);
    assert(code('tools/verify.mjs').includes("'test_vk_inline.js'"), 'the suite runs in tools/verify.mjs');
  });

  await test('registries: vk is appended after every existing site, a VK batch has labels in both languages and no author is invented', async () => {
    const root = { structuredClone, console }; vm.createContext(root);
    for (const f of ['lib/feedback.js', 'lib/sites.js', 'lib/i18n.js']) vm.runInContext(code(f), root);
    const SITES = root.MediaLatchSites.SITES, ids = SITES.map((s) => s.id), vk = SITES.find(s=>s.id==='vk');
    assert.equal(vk.id, 'vk'); assert.equal(ids.filter((id) => id === 'vk').length, 1); assert.equal(ids[ids.indexOf('vk')-1], 'wikimedia', 'nothing was reordered');
    assert.deepEqual([...vk.domains], ['vk.com', 'vk.ru', 'vkvideo.ru', 'vkuserphoto.ru', 'userapi.com']);
    for (const lang of ['en', 'ru']) for (const key of ['statistics.site.vk', 'downloads.batch.site.vk']) assert(root.ImageSaverI18n.t(lang, key) && root.ImageSaverI18n.t(lang, key) !== key, lang + ' ' + key);
    const FB = root.ImageSaverFeedback;
    assert.equal(FB.safeAuthor('vk', { site: 'vk', id: '218466214', name: 'Posting account' }).id, '218466214', 'shape validation accepts explicit metadata; wall IDs alone never supply it');
    assert.deepEqual(JSON.parse(JSON.stringify(FB.safeAuthor('pixiv', { site: 'pixiv', id: '12', name: 'n' }))), { site: 'pixiv', id: '12', name: 'n', userId:'12' }, 'existing author labels and numeric account identity are retained');
    assert.equal(FB.authorLabel('x', { site: 'x', id: 'abc', name: 'abc' }), '@abc');
  });

  await test('privacy: a VK signature, a hash or a short numeric secret never survives log redaction', async () => {
    const guard = require(path.join(ROOT, 'lib/media_guard.js'));
    for (const url of [photo(1), video(1), `https://vkvd1.okcdn.ru/?expires=1&sig=${SIG}&hash=${SHORT}`]) {
      const shown = guard.sanitizeUrlForLog(url);
      assert(!shown.includes(SIG) && !shown.includes(SHORT), shown);
    }
    assert(guard.sanitizeUrlForLog(photo(1)).includes('size=849x1133'), 'harmless parameters stay readable');
  });

  console.log('\n--- VK-INLINE-01: Save this on a photo ---');
  await test('hover shows the control on a photo of the post and does no network work; lookalike hosts get no handler', async () => {
    const p = postPage();
    await p.hover(...at(0), true);
    assert(p.both(), 'a post with three attachments offers both actions');
    assert.equal(p.calls.length, 0, 'hover requests nothing'); assert.equal(p.sent.length, 0);
    for (const url of ['https://vk.ru.evil.example/wall-1_2', 'https://notvk.ru/wall-1_2', 'https://example.com/wall-1_2']) {
      const q = build({ url, html: postHtml({ items: photos(3) }) });
      await q.hover(300, 300); assert.equal(q.host(), null, 'no handler on ' + url);
    }
  });

  await test('Save this saves exactly the selected photo: its exact signed address, one request, one export, site vk, and the message carries only a token', async () => {
    const p = postPage();
    await hover(p, 1);
    p.click(p.buttons().one); await p.settle(1);
    assert.deepEqual(p.exported(), [photo(2)], 'neither a neighbour nor a rewritten address');
    assert.deepEqual(p.media().map((c) => c.url).filter((u, i, a) => a.indexOf(u) === i), [photo(2)], 'no other VK address was requested');
    const m = message(p, 'VK_INLINE_SAVE'); assert.equal(m.length, 1);
    assert.deepEqual(Object.keys(m[0]).filter((k) => !['dbg'].includes(k)).sort(), ['action', 'saveTarget', 'token']); assert(/^[a-f0-9]{32}$/.test(m[0].token));
    assert.equal(p.begun.length, 1); assert.equal(p.begun[0].site, 'vk'); assert.equal((await p.s.feedbackTracker.list())[0].postUrl, PAGE, 'selected post identity survives into the saved record'); assert.deepEqual(p.failures, []);
  });

  await test('every neighbour is its own target: Save this on the first and on the last photo saves that photo only', async () => {
    for (const k of [0, 2]) {
      const p = postPage(); await hover(p, k); p.click(p.buttons().one); await p.settle(1);
      assert.deepEqual(p.exported(), [photo(k + 1)]);
    }
  });

  await test('unsupported targets get no control: an avatar, a loading image, a foreign host, a clip poster; a video poster is its video (VK-VIDEO-02); nothing is requested', async () => {
    const p = postPage({ items: [{ t: 'photo', n: 1 }, { t: 'photo', n: 2, src: 'https://img.example.net/a.jpg' }, { t: 'video', n: 1 }, { t: 'clip', n: 1 }, { t: 'photo', n: 5 }] });
    await p.hover(120, 70); assert.equal(p.host(), null, 'the avatar-sized image under the profile link');
    await hover(p, 1); assert.equal(p.host(), null, 'a foreign host');
    await hover(p, 2); assert(p.buttons() && !p.both(), 'the poster of a linked video offers Save this for that video');
    await hover(p, 3); assert.equal(p.host(), null, 'the poster of a clip is not a photo');
    p.d.getElementById('i4').setAttribute('data-loading', ''); await hover(p, 4); assert.equal(p.host(), null, 'an image that has not loaded');
    assert.equal(p.calls.length, 0); assert.equal(p.sent.length, 0);
  });

  await test('a photo outside the post (a recommendation) is its own media: Save this only, never Save all of the post', async () => {
    const p = postPage();
    await p.hover(1000, 200); assert(p.buttons(), 'the selected recommended photo can be saved'); assert(!p.both(), 'but it is not part of the post list');
    p.click(p.buttons().one); await p.settle(1); assert.deepEqual(p.exported(), [photo(90)]);
    assert.notEqual((await p.s.feedbackTracker.list())[0].postUrl, PAGE, 'a recommendation cannot borrow the opened wall post');
  });

  await test('a viewer (one big photo, no post root) offers Save this for exactly that photo and never Save all', async () => {
    const p = viewerPage(); await p.hover(500, 500);
    assert(p.buttons() && !p.both());
    p.click(p.buttons().one); await p.settle(1); assert.deepEqual(p.exported(), [photo(7)]);
  });

  await test('an untrusted (script) click sends nothing; a trusted click sends only a random one-shot token', async () => {
    const p = postPage(); await hover(p, 0);
    p.click(p.buttons().one, false); await sleep(80); assert.equal(p.sent.length, 0); assert.equal(p.calls.length, 0);
    p.click(p.buttons().one, true); await p.settle(1); assert.equal(p.sent.length, 1);
  });

  await test('forged, replayed, swapped-action and unknown tokens save nothing and are refused visibly', async () => {
    const p = postPage(); await hover(p, 0);
    p.click(p.buttons().one); await p.settle(1);
    const token = p.sent[0].token, before = p.exported().length;
    for (const forged of [{ action: 'VK_INLINE_SAVE', token }, { action: 'VK_INLINE_SAVE', token: 'a'.repeat(32) }, { action: 'VK_INLINE_SAVE_ALL', token }, { action: 'VK_INLINE_SAVE', token: 'zz' }, { action: 'VK_INLINE_SAVE' }]) {
      p.w.chrome.runtime.sendMessage(forged); await sleep(120);
    }
    assert.equal(p.exported().length, before, 'a replay or a forged token exports nothing');
    assert(p.failures.length >= 1, 'a refused token is a visible failure, not silence');
  });

  await test('wrong sender, frame, tab, origin or document: the message is ignored or the proof is not given; no media request', async () => {
    for (const override of [{ url: 'https://example.com/wall-1_2' }, { url: 'https://vk.ru.evil.example/' }, { frameId: 5 }, { tab: { id: 1, active: false, url: PAGE } }, { id: 'other-extension' }, { tab: undefined }, { documentId: 'doc-2' }, { documentId: '' }, { documentId: undefined }]) {
      const p = postPage(); await hover(p, 0); p.senderOverride = override;
      p.click(p.buttons().one); await p.idle();
      assert.equal(p.exported().length, 0, JSON.stringify(override)); assert.equal(p.media().length, 0, JSON.stringify(override));
    }
  });

  await test('forged answers from the proof are refused by the worker: another host, a lookalike host, plain http, credentials, a port, a kind that does not fit its host, a manifest', async () => {
    const forged = [
      { kind: 'photo', url: 'https://evil.example/a.jpg' }, { kind: 'photo', url: 'https://vkuserphoto.ru.evil.example/a.jpg' }, { kind: 'photo', url: 'https://evilvkuserphoto.ru/a.jpg' },
      { kind: 'photo', url: photo(1).replace('https:', 'http:') }, { kind: 'photo', url: 'https://user:pw@sun9-52.vkuserphoto.ru/a.jpg' }, { kind: 'photo', url: 'https://sun9-52.vkuserphoto.ru:8443/a.jpg' },
      { kind: 'video', url: photo(1) }, { kind: 'video', url: 'https://vkvd1.okcdn.ru/hls/index.m3u8?x=1' }, { kind: 'video', url: 'https://evil.example/v.mp4' }, { kind: 'audio', url: photo(1) }, { kind: 'photo', url: 42 }, { kind: 'photo' },
      { kind: 'video-page', url: 'https://evil.example' + route.video(1), id: route.video(1).slice(1) },
      { kind: 'video-page', url: 'https://vk.ru' + route.video(1), id: route.video(2).slice(1) },
      { kind: 'video-page', url: 'https://vk.ru' + route.photo(1), id: route.photo(1).slice(1) },
      { kind: 'video-page', url: 'https://vk.ru/al_video.php', id: route.video(1).slice(1) },
      { kind: 'video-page', url: 'https://vk.ru' + route.video(1) },
      { kind: 'photo', url: photo(1), postUrl: 'https://evil.example/wall-1_2' },
      { kind: 'photo', url: photo(1), postUrl: 'https://vk.ru/video-1_2' },
      { kind: 'video', url: video(1), postUrl: PAGE },
    ];
    for (const media of forged) {
      const p = postPage(); await hover(p, 0);
      p.proofHook = (msg, v) => (msg.action === 'VK_INLINE_OWNER' ? { ok: true, media } : v);
      p.click(p.buttons().one); await p.idle();
      assert.equal(p.calls.length, 0, 'no request for ' + JSON.stringify(media)); assert.deepEqual(p.exported(), []); assert(p.failures.length >= 1, 'refused visibly');
    }
    // a batch item bound to another post, count, index or structure signature, or without its attachment id, is refused item by item
    for (const bind of [{ ownerId: '1_2' }, { count: 9 }, { index: 7 }, { sig: 'deadbeef' }, { id: '' }, { ownerId: undefined }]) {
      const p = postPage(); await hover(p, 0);
      p.proofHook = (msg, v) => (msg.action === 'VK_INLINE_OWNER_ITEM' && v && v.ok ? { ok: true, media: { ...v.media, ...bind } } : v);
      p.click(p.buttons().all); await p.idle();
      assert.equal(p.media().length, 0, 'no request for a forged binding ' + JSON.stringify(bind)); assert.deepEqual(p.exported(), []);
    }
  });

  await test('the selected photo is replaced, removed or moved before the click or before the proof: refused, no media request', async () => {
    let p = postPage(); await hover(p, 0);
    p.d.getElementById('i0').setAttribute('src', photo(9)); p.click(p.buttons().one); await p.idle();
    assert.equal(p.sent.length, 0, 'a replaced source never reaches the worker'); assert.equal(p.media().length, 0);
    p = postPage(); await hover(p, 0);
    p.beforeAsk = () => p.d.getElementById('i0').setAttribute('src', photo(9));
    p.click(p.buttons().one); await p.idle(); assert.equal(p.media().length, 0, 'replaced between the click and the proof'); assert(p.failures.length >= 1);
    p = postPage(); await hover(p, 0);
    p.beforeAsk = () => p.d.getElementById('a0').remove();
    p.click(p.buttons().one); await p.idle(); assert.equal(p.media().length, 0, 'removed between the click and the proof');
    p = postPage(); await hover(p, 0);
    p.beforeAsk = () => { const old = p.d.getElementById('i0'), twin = old.cloneNode(); old.replaceWith(twin); p.loaded(); p.place(twin, 100, 100, 600, 400); }; // a virtualized feed recycles the node: the same address in a new element
    p.click(p.buttons().one); await p.idle(); assert.equal(p.media().length, 0, 'recycled between the click and the proof');
    p = postPage(); await hover(p, 0);
    p.beforeAsk = () => p.place(p.d.getElementById('i0'), 100, 900, 600, 400);
    p.click(p.buttons().one); await p.idle(); assert.equal(p.media().length, 0, 'moved between the click and the proof');
  });

  await test('viewer reopen and clip auto-advance: the next media under the same element is never saved for the earlier click', async () => {
    let p = viewerPage(); await p.hover(500, 500);
    p.beforeAsk = () => { p.w.history.pushState({}, '', `/photo-${OWNER}_457239418`); p.d.getElementById('big').setAttribute('src', photo(8)); };
    p.click(p.buttons().one); await p.idle();
    assert.equal(p.media().length, 0); assert.deepEqual(p.exported(), []);
    p = playerPage(video(1)); await p.hover(500, 300);
    p.beforeAsk = () => { p.w.history.pushState({}, '', `/clip-${OWNER}_456239778`); p.d.getElementById('v').setAttribute('src', video(2)); };
    p.click(p.buttons().one); await p.idle();
    assert.equal(p.media().length, 0); assert.deepEqual(p.exported(), []);
  });

  await test('SPA navigation: a control shown on the earlier address saves nothing on the new one; the next hover proves the new page from scratch', async () => {
    const p = postPage(); await hover(p, 0); const old = p.buttons().one;
    p.w.history.pushState({}, '', '/feed');
    p.click(old); await p.idle();
    assert.equal(p.sent.length, 0, 'the earlier address owns nothing now'); assert.equal(p.exported().length, 0);
    await hover(p, 0); assert(p.buttons(), 'the new address is judged on its own, from the post the page declares, not from the old address');
  });

  await test('a double click and a second click while running start one save; a later explicit save works', async () => {
    const p = postPage(); p.delay[photo(1)] = 120; await hover(p, 0);
    p.click(p.buttons().one); p.click(p.buttons().one); await p.settle(1);
    assert.equal(p.exported().length, 1);
    await sleep(1600); await hover(p, 0); p.click(p.buttons().one); await p.settle(2);
    assert.equal(p.exported().length, 2);
  });

  await test('keyboard: focusing the photo link shows the control; Tab reaches Save this and Save all; Escape dismisses', async () => {
    const p = postPage(); const a = p.d.getElementById('a1'); a.focus(); a.dispatchEvent(new p.w.FocusEvent('focusin', { bubbles: true })); await sleep(60);
    const b = p.buttons(); assert(b && p.both(), 'focus shows both actions');
    b.one.dispatchEvent(new p.w.KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true }));
    assert.equal(p.root().activeElement, b.all, 'Tab moves to Save all');
    b.all.dispatchEvent(new p.w.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })); await sleep(40);
    assert.equal(p.host(), null, 'Escape dismisses');
  });

  await test('Russian labels and a re-injection that leaves one control and one message per click', async () => {
    const p = postPage({ lang: 'ru' }); await hover(p, 0);
    assert(/Сохранить/.test(p.buttons().one.getAttribute('aria-label')) && /3/.test(p.root().textContent), p.root().textContent);
    p.inject(); p.inject(); await hover(p, 0);
    assert.equal(p.contentListeners.length, 1, 'one proof handler');
    p.click(p.buttons().one); await p.settle(1); assert.equal(p.sent.length, 1); assert.equal(p.exported().length, 1);
  });


  await test('VK12: admitted photo batches survive rapid scroll and owner removal with one HTTP probe per exact source', async () => {
    for (const kind of ['collage', 'carousel']) {
      const p = feedPage([{ kind, items: photos(5) }]), head = new Map(), fetch = p.s.fetch;
      p.s.fetch = async (url, opts = {}) => {
        if (opts.method === 'HEAD' && /vkuserphoto\.ru/.test(url)) {
          head.set(url, (head.get(url) || 0) + 1);
          if (head.get(url) > 1) return new Response('gone', { status: 404 });
        }
        return fetch(url, opts);
      };
      p.beforeAsk = m => {
        if (m.action === 'VK_INLINE_OWNER_ITEM' && m.index === 0) {
          // Admission has frozen every descriptor; a recycled feed may now remove the post.
          p.d.getElementById('p0').remove(); p.w.dispatchEvent(new p.w.Event('scroll'));
        }
      };
      await hoverOn(p, kind === 'collage' ? 'p0g0' : 'p0s0'); assert(p.both());
      p.click(p.buttons().all); await p.idle();
      assert.equal(p.exported().length, 5, 'all admitted slots survive the removed post and a failing duplicate HEAD');
      assert.deepEqual(p.exported(), photos(5).map(it => photo(it.n)));
      assert.deepEqual([...head.values()], [1, 1, 1, 1, 1]); assert.deepEqual(p.failures, []);
      assert(!p.logs.join('\n').includes(SIG));
    }
  });
  await test('VK12: a VK photo HEAD404 is checked with one bounded GET at the identical signed URL', async () => {
    const p = postPage(), fetch = p.s.fetch, requests = [];
    p.s.fetch = async (url, opts = {}) => {
      requests.push({ url, method: opts.method || 'GET', range: opts.headers?.Range, redirect: opts.redirect, signal: opts.signal, cache: opts.cache });
      if (opts.method === 'HEAD') return new Response('HEAD unavailable', { status: 404 });
      return fetch(url, opts);
    };
    await hover(p, 0); p.click(p.buttons().one); await p.idle();
    assert.deepEqual(p.exported(), [photo(1)]);
    assert.deepEqual(requests.map(r => r.method), ['HEAD', 'GET', 'GET']);
    assert(requests.every(r => r.url === photo(1)), 'query, signature and address are preserved');
    assert.equal(requests[1].range, 'bytes=0-0'); assert.equal(requests[1].redirect, 'error');
    assert(requests[1].signal.aborted, 'the probe stops the body even if the server ignores Range');
    // The probe must not write the HTTP cache: Chrome would resume that one-byte entry for the full GET (tools/native/extension_http.mjs reproduces it).
    assert.equal(requests[1].cache, 'no-store', 'a Range probe never leaves a partial cache entry'); assert.equal(requests[2].cache, undefined, 'the real transfer stays an ordinary request');
    assert.deepEqual(p.failures, []);
  });
  await test('VK12: actual GET404, nonimage bodies and foreign-host HEAD404 do not acquire HTTP image proof', async () => {
    for (const [url, status, mime] of [[photo(1), 404, 'text/plain'], [photo(2), 200, 'text/html'], ['https://example.com/missing.jpg', 200, 'image/png']]) {
      const p = postPage(), requests = [];
      p.s.fetch = async (u, opts = {}) => {
        requests.push({ url: u, method: opts.method || 'GET' });
        return new Response(opts.method === 'HEAD' ? null : 'not an image', { status: opts.method === 'HEAD' ? 404 : status, headers: { 'content-type': mime } });
      };
      const candidate = { url, selectedPage: PAGE, source: 'initial_src', baseScore: 0, finalScore: 0 };
      assert.equal(await p.s.probeCandidate(candidate), false);
      assert.equal(candidate.verified, false);
      assert.equal(requests.length, url.startsWith('https://example.com') ? 1 : 2);
    }
    const p = postPage(), fetch = p.s.fetch;
    p.s.fetch = (url, opts = {}) => opts.method === 'HEAD' ? fetch(url, opts) : Promise.resolve(new Response('gone', { status: 404 }));
    await hover(p, 0); p.click(p.buttons().one); await p.idle();
    assert.deepEqual(p.exported(), [], 'a successful HEAD cannot conceal a failing actual transfer'); assert(p.failures.length);
  });
  await test('VK12: reused HTTP image evidence stays bound to the exact address and URL hints still need probing', async () => {
    const p = postPage(), original = photo(1), other = photo(2);
    const plan = await p.s.resolveOriginalMediaPlan({ srcUrl: original, pageUrl: PAGE });
    assert.equal(plan.metadata.verified, true); assert.equal(plan.metadata.mimeEvidence, 'http_response');
    assert.equal(plan.metadata.verifiedUrl, original);
    const requests = []; p.s.fetch = async (url, opts = {}) => { requests.push(url); return new Response(null, { status: 404 }); };
    assert.equal(await p.s.verifyFinalMediaMime(original, plan, false, PAGE), 'image/png'); assert.deepEqual(requests, []);
    assert.equal(await p.s.verifyFinalMediaMime(other, plan, false, PAGE), null); assert(requests.includes(other));
    const hint = p.s.adaptCandidateToGroup({ url: original, contentType: 'image/png', source: 'initial_src' });
    requests.length = 0;
    assert.equal(await p.s.verifyFinalMediaMime(original, hint, false, PAGE), null); assert(requests.includes(original));
  });

  console.log('\n--- VK-INLINE-01: Save all (N) ---');
  await test('a post with three photo attachments offers Save all (3): every attachment once, in order, as one VK batch', async () => {
    const p = postPage(); await hover(p, 1);
    assert(p.both()); assert(/Save all 3 media/.test(p.buttons().all.getAttribute('aria-label')), p.root().textContent);
    p.click(p.buttons().all); await p.settle(3);
    assert.deepEqual(p.exported(), [photo(1), photo(2), photo(3)]);
    assert.deepEqual(p.opened.map((o) => o.slice(0, 2)), [['vk', 3]]); assert.deepEqual(p.failures, []);
    assert.equal(message(p, 'VK_INLINE_SAVE_ALL').length, 1);
  });

  await test('a mixed post: every attachment is accounted for; videos and clips without a declared file fail visibly, none disappears and none counts as saved', async () => {
    const p = postPage({ items: [{ t: 'photo', n: 1 }, { t: 'video', n: 1 }, { t: 'clip', n: 1 }, { t: 'photo', n: 2 }] });
    await hover(p, 0); assert(/Save all 4 media/.test(p.buttons().all.getAttribute('aria-label')), p.root().textContent);
    p.click(p.buttons().all); await p.settle(2);
    assert.deepEqual(p.exported(), [photo(1), photo(2)], 'the posters are not saved as videos');
    assert.deepEqual(p.opened.map((o) => o.slice(0, 2)), [['vk', 4]]);
    assert.equal(p.failures.filter((f) => f.code === 'UNSUPPORTED_SOURCE').length, 2, 'the video and the clip are failed items: ' + JSON.stringify(p.failures));
    assert(p.failures.every((f) => f.code === 'UNSUPPORTED_SOURCE' || f.code === ''), 'no other failure was recorded');
    assert.equal(p.begun.length, 4, 'every attachment has an operation of its own: two saved, two failed');
    assert.equal(p.media().filter((c) => /okcdn/.test(c.url)).length, 0, 'no request guessed a video address');
  });

  await test('a direct video file declared by an attachment is saved through the video path with its exact address', async () => {
    const inner = `<video id="pv" src="${video(1)}"></video>`;
    const p = postPage({ items: [{ t: 'photo', n: 1 }, { t: 'video', n: 1, inner }] });
    p.place(p.d.getElementById('pv'), 100, 520, 600, 400); p.loaded();
    await hover(p, 0); p.click(p.buttons().all); await p.settle(2);
    assert.deepEqual(p.exported().slice().sort(), [photo(1), video(1)].sort());
    assert(p.calls.some((c) => c.url === video(1)), 'the declared file itself was requested'); assert.deepEqual(p.failures, []);
  });

  await test('unproven lists offer only Save this: a stray image, an overflow tile, a duplicate attachment, one attachment, more than 100', async () => {
    const cases = {
      stray: [{ t: 'photo', n: 1 }, { t: 'photo', n: 2 }, { t: 'stray', n: 3 }],
      overflow: [{ t: 'photo', n: 1 }, { t: 'overflow', n: 2 }],
      duplicate: [{ t: 'photo', n: 1 }, { t: 'photo', n: 1 }],
      single: [{ t: 'photo', n: 1 }]
    };
    for (const [name, items] of Object.entries(cases)) {
      const p = postPage({ items }); await hover(p, 0); assert(p.buttons(), name + ': Save this stays'); assert(!p.both(), name + ': no Save all');
    }
    const many = postPage({ items: Array.from({ length: 101 }, (_, k) => ({ t: 'photo', n: 100 + k })) });
    await hover(many, 0); assert(many.buttons(), 'Save this stays'); assert(!many.both(), 'a list over the cap is never truncated into a Save all');
  });

  await test('why a post list is not proven goes to the journal (a code and a count, never an address), so the missing DOM detail is visible without another capture', async () => {
    const cases = [['UNCLAIMED_MEDIA', [{ t: 'photo', n: 1 }, { t: 'photo', n: 2 }, { t: 'stray', n: 3 }]], ['OVERFLOW_TILE', [{ t: 'photo', n: 1 }, { t: 'overflow', n: 2 }]], ['DUPLICATE', [{ t: 'photo', n: 1 }, { t: 'photo', n: 1 }]]];
    for (const [code, items] of cases) {
      const log = [], p = postPage({ items, contentLog: log }); await hover(p, 0);
      const refused = log.filter((a) => a[0] === 'vk.inline' && a[1] === 'list'); assert.equal(refused.length, 1, code); assert.equal(refused[0][3], code); assert.deepEqual(Object.keys(refused[0][4]), ['count']);
      await hover(p, 0); assert.equal(log.filter((a) => a[1] === 'list').length, 1, 'once per element');
    }
    const log = [], bare = barePage({ contentLog: log });
    await bare.hover(300, 300); assert.equal(log.filter((a) => a[1] === 'list' && a[3] === 'NO_ROOT').length, 1, 'no wrapper names the post');
  });

  await test('a reposted/nested post is not part of this post: its media is neither counted nor saved and has no Save all', async () => {
    const extra = `<div id="rp" data-post-id="-555555555_77" data-post-nesting-lvl="1"><a id="rpa" href="/photo-555555555_88"><img id="rpi" src="${photo(77)}"></a></div>`;
    const stage = () => { const p = postPage({ items: photos(2), extra }); p.place(p.d.getElementById('rp'), 100, 1000, 600, 400); p.place(p.d.getElementById('rpa'), 100, 1000, 600, 400); p.place(p.d.getElementById('rpi'), 100, 1000, 600, 400); return p; };
    const p = stage();
    await hover(p, 0); assert(/Save all 2 media/.test(p.buttons().all.getAttribute('aria-label')), 'the repost is not counted');
    p.click(p.buttons().all); await p.settle(2); assert.deepEqual(p.exported(), [photo(1), photo(2)]);
    const q = stage(); await q.hover(300, 1200); assert(q.buttons() && !q.both(), 'the repost photo is its own media: Save this only');
  });

  await test('a comment of the post and a page that never names the post key: the comment photo is its own media, and without a wrapper that names the post there is no Save all', async () => {
    const extra = `<div id="cm" data-c="post${KEY}_9999"><a id="cma" href="/photo-${OWNER}_777"><img id="cmi" src="${photo(88)}"></a></div>`;
    const p = postPage({ items: photos(2), extra }); p.place(p.d.getElementById('cm'), 100, 1000, 600, 400); p.place(p.d.getElementById('cma'), 100, 1000, 600, 400); p.place(p.d.getElementById('cmi'), 100, 1000, 600, 400);
    await hover(p, 0); assert(/Save all 2 media/.test(p.buttons().all.getAttribute('aria-label')), 'the comment photo is not counted');
    p.click(p.buttons().all); await p.settle(2); assert.deepEqual(p.exported(), [photo(1), photo(2)]);
    const q = postPage({ items: photos(2), extra }); q.place(q.d.getElementById('cm'), 100, 1000, 600, 400); q.place(q.d.getElementById('cma'), 100, 1000, 600, 400); q.place(q.d.getElementById('cmi'), 100, 1000, 600, 400);
    await q.hover(300, 1200); assert(q.buttons() && !q.both(), 'a comment photo: Save this only');
    const bare = barePage();
    await bare.hover(300, 300); assert(bare.buttons() && !bare.both(), 'no wrapper names the post: the photo can be saved, the list is not proven');
  });

  await test('the list changed after the hover (an attachment added or removed): Save all is refused with no request', async () => {
    let p = postPage(); await hover(p, 0);
    p.d.getElementById('a2').remove(); p.click(p.buttons().all); await p.idle();
    assert.equal(p.media().length, 0); assert.equal(p.sent.length, 0);
    p = postPage(); await hover(p, 0);
    p.d.getElementById('atts').insertAdjacentHTML('beforeend', `<a id="a9" href="${route.photo(4)}"><img id="i9" src="${photo(4)}"></a>`); p.loaded(); p.place(p.d.getElementById('i9'), 100, 1360, 600, 400);
    p.click(p.buttons().all); await p.idle(); assert.equal(p.media().length, 0);
  });

  await test('the admitted list is saved as it was: a navigation or a removed tile after admission redirects, drops or adds nothing', async () => {
    const p = postPage(); p.delay[photo(1)] = 60; await hover(p, 0);
    let n = 0; p.beforeAsk = (msg) => { if (msg.action === 'VK_INLINE_OWNER_ITEM' && ++n === 2) { p.w.history.pushState({}, '', '/feed'); p.d.getElementById('a2').remove(); } };
    p.click(p.buttons().all); await p.idle(220);
    const saved = p.exported(); assert(saved.length <= 3 && saved.every((u) => [photo(1), photo(2), photo(3)].includes(u)), 'nothing outside the admitted list: ' + saved.join(' '));
    assert(!p.media().some((c) => c.url === photo(90)), 'no other post was requested');
  });

  await test('Save this and Save all of the same photo: the photo is saved once and the batch skips it as a duplicate', async () => {
    const p = postPage(); p.delay[photo(2)] = 250; await hover(p, 1);
    p.click(p.buttons().one); await sleep(60); p.click(p.buttons().all); await p.idle(320);
    const saved = p.exported(); assert.equal(saved.filter((u) => u === photo(2)).length, 1, 'photo 2 once: ' + saved.join(' ')); assert(saved.includes(photo(1)) && saved.includes(photo(3)));
  });

  await test('Cancel remaining: a cancelled batch starts no further item and records no refusal for the unstarted ones', async () => {
    let p = postPage({ batch: true }); p.cancelled = true; await hover(p, 0);
    p.click(p.buttons().all); await p.idle(); assert.equal(p.media().length, 0); assert.deepEqual(p.exported(), []); assert.deepEqual(p.failures, []);
    p = postPage({ batch: true, items: photos(4) }); p.delay[photo(1)] = 120; p.delay[photo(2)] = 120; await hover(p, 0);
    p.beforeAsk = (msg) => { if (msg.action === 'VK_INLINE_OWNER_ITEM' && msg.index === 1) p.cancelled = true; };
    p.click(p.buttons().all); await p.idle(220);
    assert(!p.exported().includes(photo(3)) && !p.exported().includes(photo(4)), 'items after the cancellation never start: ' + p.exported().join(' '));
  });

  await test('a failed original is that item\'s visible failure; the others in the batch are saved (partial, never silent)', async () => {
    const p = postPage({ failUrls: [photo(2)] }); await hover(p, 0);
    p.click(p.buttons().all); await p.settle(2);
    assert.deepEqual(p.exported(), [photo(1), photo(3)]); assert(p.failures.some((f) => f.code === 'MIME_NOT_VERIFIED'), JSON.stringify(p.failures)); assert.equal(p.begun.length, 3, 'one operation per attachment');
  });

  console.log('\n--- VK-INLINE-01: video and clip ---');
  await test('an opened video with a direct file: Save this saves exactly that file; the control sits away from the player bar', async () => {
    const p = playerPage(video(1)); await p.hover(500, 300);
    const b = p.buttons(); assert(b && !p.both(), 'the player offers Save this');
    const top = p.box().top; assert(top < 100 + 450 / 2, 'in the upper half: ' + top);
    p.click(b.one); await p.settle(1);
    assert.deepEqual(p.exported(), [video(1)]); assert(p.calls.some((c) => c.url === video(1)));
  });

  await test('blob/MSE, manifest and foreign-host videos with no proven video identity, and a poster over a player, get no control and save nothing', async () => {
    for (const src of ['blob:https://vk.ru/00000000-0000-0000-0000-000000000000', 'https://vkvd1.okcdn.ru/hls/index.m3u8?extra=' + SIG, 'https://vkvd1.okcdn.ru/dash/manifest.mpd?hash=' + SHORT, 'https://evil.example/video.mp4', '']) {
      const p = playerPage(src, FEED); await p.hover(500, 300); assert.equal(p.host(), null, 'no control for ' + (src.slice(0, 30) || '(no source)'));
      assert.equal(p.calls.length, 0);
    }
    const p = playerPage('blob:https://vk.ru/0', FEED, `<img id="po" src="${poster(1)}">`); p.place(p.d.getElementById('po'), 200, 100, 800, 450); p.loaded();
    await p.hover(500, 300); assert.equal(p.host(), null, 'a poster is not the video'); assert.equal(p.sent.length, 0);
  });

  await test('an opened video that cannot be saved says why in the journal (transport and host only), so a real transport gap is visible without a new capture', async () => {
    for (const [src, transport, host] of [['blob:https://vk.ru/0000', 'blob', 'blob:https://vk.ru/0000'], [`https://vkvd1.okcdn.ru/hls/index.m3u8?extra=${SIG}`, 'manifest', 'https://vkvd1.okcdn.ru/hls/index.m3u8?extra=' + SIG], ['https://evil.example/video.mp4', 'host', 'https://evil.example/video.mp4'], ['https://vk51-2.vkuser.net/player/selected', 'unclassified', 'https://vk51-2.vkuser.net/player/selected'], ['', 'missing', '']]) {
      const log = [], p = playerPage(src, FEED, '', log); await p.hover(500, 300);
      const refused = log.filter((a) => a[0] === 'vk.inline' && a[1] === 'candidate' && a[3] === 'VIDEO_TRANSPORT');
      assert.equal(refused.length, 1, transport); assert.equal(refused[0][4].transport, transport); assert.deepEqual(Object.keys(refused[0][4]).sort(), ['host', 'kind', 'transport']);
      const identities = log.filter(a => a[0] === 'vk.inline' && a[1] === 'identity');
      assert.equal(identities.length, 1); assert.equal(identities[0][3], 'NO_DECLARATION');
      assert.deepEqual(Object.keys(identities[0][4]).sort(), ['count', 'depth', 'items', 'linked']);
      // what the journal would keep: a code and a host, never the address
      const root = { console }; vm.createContext(root); vm.runInContext(code('lib/debug_journal.js'), root);
      const kept = root.ImageSaverDebug.sanitizeDetails(refused[0][4]); assert.equal(JSON.stringify(kept).includes(SIG), false); assert(kept.transport === transport);
      await p.hover(520, 320); assert.equal(log.filter((a) => a[3] === 'VIDEO_TRANSPORT').length, 1, 'once per element, not per pointer move');
    }
  });

  console.log('\n--- VK-INLINE-01: privacy ---');
  await test('no console, journal or notification text of a photo/video save carries a signature, a hash or a short numeric secret', async () => {
    const p = postPage({ items: [{ t: 'photo', n: 1 }, { t: 'photo', n: 2 }, { t: 'video', n: 1, inner: `<video id="pv" src="${video(1)}"></video>` }], failUrls: [photo(2)] });
    p.place(p.d.getElementById('pv'), 100, 940, 600, 400); p.loaded();
    await hover(p, 0); p.click(p.buttons().all); await p.idle(150);
    assert(p.exported().length >= 1 && p.failures.length >= 1, 'a successful and a failed item both logged');
    const all = p.logs.join('\n');
    for (const secret of [SIG, SHORT]) assert(!all.includes(secret), 'a secret reached the output: ' + all.split('\n').find((l) => l.includes(secret)));
    assert(p.logs.length > 3, 'something was logged');
  });


  console.log('\n--- VK review regressions ---');
  await test('an outer app reference cannot broaden a post batch into recommendations',async()=>{
    const p=postPage();p.d.getElementById('app').setAttribute('data-url',PAGE);await hover(p,0);
    assert(/Save all 3 media/.test(p.buttons().all.getAttribute('aria-label')),'only post attachments');p.click(p.buttons().all);await p.settle(3);assert.deepEqual(p.exported(),[photo(1),photo(2),photo(3)]);
  });
  await test('only an exact post identity names an owner: a bare owner id, a conflicting pair or a lookalike attribute opens no batch',async()=>{
    for(const mutate of [b=>b.setAttribute('data-post-id',OWNER),b=>b.setAttribute('data-post-id','wall'+OWNER),b=>b.setAttribute('id','post'+OWNER+'_'+(POST+1)),b=>{b.removeAttribute('data-post-id');b.setAttribute('data-post','x'+KEY);}]){
      const p=postPage();mutate(p.d.getElementById('box'));await hover(p,0);assert(p.buttons()&&!p.both(),'no owner, no batch');
    }
  });
  await test('incidental URL text is not an intrinsic post boundary',async()=>{
    const p=postPage({boxAttr:'data-url'});await hover(p,0);assert(p.buttons()&&!p.both(),'only intrinsic post attributes establish owner');
  });
  await test('a large profile avatar is excluded regardless of rendered size',async()=>{
    const p=postPage();p.place(p.d.getElementById('hdr'),800,1800,200,200);p.place(p.d.getElementById('ava'),800,1800,200,200);await p.hover(900,1900);assert.equal(p.host(),null);assert.equal(p.calls.length,0);
  });
  await test('a grid that is incomplete, inconsistent or not the only group never claims whole-post completion',async()=>{
    const mutations={
      'a tile without its attachment link':p=>p.d.getElementById('a2').remove(),
      'the grid is no longer declared':p=>p.d.getElementById('atts').removeAttribute('data-testid'),
      'a tile outside the grid':p=>p.d.getElementById('box').append(p.d.getElementById('g2')),
      'no group declared at all (loose attachments)':p=>p.d.querySelectorAll('[data-testid="media-grid-item"]').forEach((tile)=>tile.removeAttribute('data-testid')),
      'two attachments in one tile':p=>p.d.getElementById('g1').append(p.d.getElementById('a2')),
      'a second independent grid':p=>{const second=p.d.createElement('div');second.setAttribute('data-testid','media-grid');p.d.getElementById('box').append(second);second.append(p.d.getElementById('g2'));}
    };
    for(const [name,mutate] of Object.entries(mutations)){const p=postPage();mutate(p);await hover(p,0);assert(p.buttons()&&!p.both(),name+': the unproven list stays single');}
  });
  await test('short access_key in a successful save stays out of all output',async()=>{
    const secret='8675309',src=photo(1)+'&access_key='+secret,p=postPage({items:[{t:'photo',n:1,src}]});await hover(p,0);p.click(p.buttons().one);await p.settle(1);assert.deepEqual(p.exported(),[src]);assert(!p.logs.join('\n').includes(secret),'access_key leaked');
  });
  await test('shared pipeline duplicate logging hides the signed address',async()=>{
    const p=postPage();vm.runInContext('inFlightRequests.add('+JSON.stringify(photo(1))+')',p.s);await hover(p,0);p.click(p.buttons().one);await sleep(220);assert.deepEqual(p.exported(),[]);assert(!p.logs.join('\n').includes(SIG),'duplicate URL leaked');
  });


  await test('a replaced document cannot contribute metadata after the inline owner proof',async()=>{
    const p=postPage();const original=p.s.chrome.scripting.executeScript;
    p.s.chrome.scripting.executeScript=async call=>{if(call.func.name==='extractDomImageMetadata'){p.documentId='doc-2';p.d.getElementById('i0').setAttribute('data-original',photo(9));}return original(call);};
    await hover(p,0);p.click(p.buttons().one);await sleep(380);assert(!p.calls.some(c=>c.url===photo(9)),'replacement document original was requested');assert(!p.exported().includes(photo(9)));assert.deepEqual(p.exported(),[photo(1)]);
  });


  await test('a recycled node cannot replace the frozen source during late generic metadata discovery',async()=>{
    const p=postPage();const original=p.s.chrome.scripting.executeScript;let discovered=false;
    p.s.chrome.scripting.executeScript=async call=>{if(call.func.name==='extractDomImageMetadata'){discovered=true;const old=p.d.getElementById('i0'),replacement=p.d.createElement('img');replacement.src=photo(1);replacement.setAttribute('data-original',photo(9));old.replaceWith(replacement);p.loaded();}return original(call);};
    await hover(p,0);p.click(p.buttons().one);await p.settle(1);assert.deepEqual(p.exported(),[photo(1)]);assert.equal(discovered,false,'no unbound rediscovery after admission');
  });
  await test('an image overlay never selects a different video underneath',async()=>{
    const extra='<a id="profile" href="/club123"><img id="overlay" src="'+AVATAR+'"></a>',p=playerPage(video(1),undefined,extra);
    p.place(p.d.getElementById('profile'),400,200,200,200,1);p.place(p.d.getElementById('overlay'),400,200,200,200,1);p.loaded();await p.hover(500,300);assert.equal(p.host(),null,'unrelated overlay is not the selected video');assert.deepEqual(p.exported(),[]);
  });


  console.log('\n--- VK placement regressions ---');
  await test('photo and video controls start at the upper-right inset', async () => {
    for (const p of [viewerPage(), playerPage(video(1))]) {
      await p.hover(500, 300);
      assert(p.host()); assert.equal(p.box().left, 960); assert.equal(p.box().top, 108);
    }
  });
  await test('scroll: the control keeps its constant upper-right offset on the photo, moves with it, hides when that corner leaves the viewport or goes under a fixed header, and never slides down the picture', async () => {
    const p = viewerPage(), img = p.d.getElementById('big');
    const header = p.d.createElement('header'); header.style.position = 'fixed'; p.d.body.append(header);
    p.place(header, 0, 0, 1400, 56, 10); p.pin(header);
    p.place(img, 200, 100, 800, 3000); await p.hover(500, 500);
    const host = p.host(); assert(host); const first = p.box(); assert.equal(first.left, 960); assert.equal(first.top, 108);
    await p.scroll(40);
    assert.equal(p.host(), host, 'the shown control is kept, without pointer rediscovery');
    assert.deepEqual([p.box().left, p.box().top], [960, 68], 'moved with the photo by exactly the scrolled distance, offset unchanged');
    await p.scroll(30);
    assert.equal(p.host(), null, 'the corner is under the fixed header: hidden, never shifted below it');
    await p.scroll(-70);
    assert(p.host(), 'it returns with the corner'); assert.deepEqual([p.box().left, p.box().top], [960, 108], 'same offset again');
    await p.scroll(400);
    assert.equal(p.host(), null, 'the upper-right corner is above the viewport: nothing floats down the photo'); assert.equal(p.sent.length, 0);
    await p.scroll(-400);
    assert(p.host()); p.click(p.buttons().one); await p.settle(1); assert.deepEqual(p.exported(), [photo(7)]);
  });
  await test('nested scrolling: keyboard-selected media keeps its corner offset and hides, not clamps, once the corner is scrolled out', async () => {
    const p = viewerPage(), img = p.d.getElementById('big');
    img.setAttribute('tabindex', '0'); img.focus(); await sleep(30); assert(p.host());
    p.place(img, 200, 40, 800, 1000); img.parentElement.dispatchEvent(new p.w.Event('scroll')); await sleep(260);
    assert(p.host(), 'keyboard target does not depend on stale pointer coordinates'); assert.equal(p.box().top, 48);
    p.place(img, 200, -300, 800, 1000); p.w.dispatchEvent(new p.w.Event('scroll')); await sleep(260);
    assert.equal(p.host(), null, 'the corner is offscreen: no control floats over the photo'); assert.equal(p.sent.length, 0);
  });
  await test('scroll never moves a control onto a changed source or through a dialog', async () => {
    const p = viewerPage(), img = p.d.getElementById('big'); await p.hover(500, 500);
    img.src = photo(8); p.w.dispatchEvent(new p.w.Event('scroll')); await sleep(75); assert.equal(p.host(), null);
    await p.hover(500, 500); assert(p.host());
    const dialog = p.d.createElement('div'); dialog.style.position = 'fixed'; p.d.body.append(dialog);
    p.place(dialog, 0, 0, 1400, 2400, 20); p.w.dispatchEvent(new p.w.Event('scroll')); await sleep(75);
    assert.equal(p.host(), null); assert.equal(p.sent.length, 0);
  });


  console.log('\n--- VK carousel regressions ---');
  function carouselPage() {
    const p = build({ url: 'https://vk.ru/feed', html: '<div data-post-id="-1_2"><div id="viewport" tabindex="0" style="overflow:hidden"><div id="track"><img id="c1" style="pointer-events:none" src="'+photo(1)+'"><img id="c2" style="pointer-events:none" src="'+photo(2)+'"></div><div id="cover"></div></div></div>' });
    const view=p.d.getElementById('viewport'), track=p.d.getElementById('track'), a=p.d.getElementById('c1'), b=p.d.getElementById('c2');
    p.place(view,100,100,600,500);p.place(track,100,100,1200,500);p.place(a,100,100,600,500);p.place(b,700,100,600,500);
    const original=p.d.elementsFromPoint;
    p.d.elementsFromPoint=(x,y)=>original(x,y).filter(el=>{
      if(p.w.getComputedStyle(el).pointerEvents==='none')return false;
      for(let n=el.parentElement;n;n=n.parentElement)if(n.style.overflow==='hidden'){const r=n.getBoundingClientRect();if(x<r.left||x>r.right||y<r.top||y>r.bottom)return false;}
      return true;
    });
    p.d.elementFromPoint=(x,y)=>p.d.elementsFromPoint(x,y)[0]||null;
    return Object.assign(p,{view,track,a,b});
  }
  await test('a carousel image absent from the hit stack offers Save this without inventing a whole-post count', async()=>{
    const p=carouselPage();await p.hover(300,300);assert(p.buttons()&&!p.both());assert.equal(p.box().left,660);assert.equal(p.box().top,108);
    p.click(p.buttons().one);await p.settle(1);assert.deepEqual(p.exported(),[photo(1)]);
  });
  await test('a carousel cover inside its own post finds only the visible photo', async()=>{
    const p=carouselPage();p.place(p.d.getElementById('cover'),100,100,600,500,1);await p.hover(300,300);assert(p.buttons());p.click(p.buttons().one);await p.settle(1);assert.deepEqual(p.exported(),[photo(1)]);
  });
  await test('clipped carousel photos place the control inside the visible slide',async()=>{
    const p=carouselPage();p.a.style.pointerEvents='auto';p.place(p.a,-100,100,800,500);await p.hover(300,300);assert(p.buttons());assert.equal(p.box().left,660);
  });
  await test('a focused carousel exposes its one visible photo and switching slides changes the selected file',async()=>{
    const p=carouselPage();p.view.focus();await sleep(35);assert(p.buttons());
    p.place(p.a,-500,100,600,500);p.place(p.b,100,100,600,500);p.place(p.track,-500,100,1200,500);p.track.style.transform='translateX(-600px)';
    await p.hover(300,300);assert(p.buttons());p.click(p.buttons().one);await p.settle(1);assert.deepEqual(p.exported(),[photo(2)]);
  });
  await test('a crossfade with two overlapping visible photos stays ambiguous',async()=>{
    const p=carouselPage();p.place(p.b,100,100,600,500);await p.hover(300,300);assert.equal(p.host(),null);assert.equal(p.sent.length,0);
  });
  await test('carousel recovery never crosses a dialog or activates beneath a navigation button',async()=>{
    const p=carouselPage(),button=p.d.createElement('button');p.view.append(button);p.place(button,600,250,60,60,2);await p.hover(620,270);assert.equal(p.host(),null);
    const dialog=p.d.createElement('div');p.d.body.append(dialog);p.place(dialog,200,200,200,200,10);await p.hover(300,300);assert.equal(p.host(),null);assert.equal(p.sent.length,0);
  });


  await test('a modal inside the post blocks recovery and hides an existing carousel control',async()=>{
    for(const opened of [false,true]){
      const p=carouselPage();if(opened){await p.hover(300,300);assert(p.host());}
      const dialog=p.d.createElement('div');dialog.setAttribute('role','dialog');dialog.setAttribute('aria-modal','true');p.view.append(dialog);p.place(dialog,100,100,600,500,20);
      if(opened)await sleep(200);else await p.hover(300,300);
      assert.equal(p.host(),null);assert.equal(p.sent.length,0);
    }
  });
  await test('a photo inside its own dialog remains an eligible selected media',async()=>{
    const p=carouselPage();p.view.setAttribute('role','dialog');p.view.setAttribute('aria-modal','true');await p.hover(300,300);assert(p.host());p.click(p.buttons().one);await p.settle(1);assert.deepEqual(p.exported(),[photo(1)]);
  });


  await test('a fixed photo viewer with its own cover is not mistaken for a site header',async()=>{
    const p=carouselPage();p.view.setAttribute('role','dialog');p.view.style.position='fixed';const cover=p.d.getElementById('cover');p.place(cover,100,100,600,500,1);
    await p.hover(300,300);assert(p.host());assert.equal(p.box().top,108);
  });


  // Observed live VK DOM: zero-size inline links contain absolute photos; full-height carousel arrows are sibling layers.
  function liveCarouselPage() {
    const p=build({url:'https://vk.ru/millenniumtl',html:'<div data-post-id="-218466214_25"><div class="attachmentCarousel" data-testid="gallery" role="region"><button id="prev" data-testid="carousel-arrow-prev"></button><button id="next" data-testid="carousel-arrow-next"></button><div id="slides">'+[1,2].map(n=>'<div id="slide'+n+'" data-testid="carousel-slide-'+(n-1)+'" role="group" aria-label="'+n+' из 2"><div data-testid="carousel-slide"><div id="frame'+n+'" data-testid="primary-attachment-photo" style="overflow:hidden;position:relative"><div><a id="link'+n+'" href="'+route.photo(n)+'"><img id="live'+n+'" data-testid="primary-attachment-image-content" style="position:absolute" src="'+photo(n)+'"></a></div></div></div></div>').join('')+'</div></div></div>'});
    const gallery=p.d.querySelector('.attachmentCarousel'),prev=p.d.getElementById('prev'),next=p.d.getElementById('next');gallery.style.overflow='hidden';
    p.place(gallery,100,100,551,710);p.place(next,599,100,52,710,2);
    const show=index=>{for(let n=1;n<=2;n++){const x=100+(n-index)*551;p.place(p.d.getElementById('slide'+n),x,100,551,710);p.place(p.d.getElementById('frame'+n),x,100,551,710);p.place(p.d.getElementById('link'+n),x,101,0,0);p.place(p.d.getElementById('live'+n),x,101,551,708);}if(index===2)p.place(prev,100,100,52,710,2);};show(1);
    return Object.assign(p,{gallery,prev,next,show});
  }
  await test('live VK first slide is not hidden by its full-height next-arrow hit area',async()=>{
    const p=liveCarouselPage();await p.hover(350,300);assert(p.host());assert.equal(p.box().left,108);assert.equal(p.box().top,109);p.click(p.buttons().one);await p.settle(1);assert.deepEqual(p.exported(),[photo(1)]);
  });
  await test('live VK second slide keeps the toolbar in a corner clear of the arrow icon',async()=>{
    const p=liveCarouselPage();p.show(2);await p.hover(350,300);assert(p.host());assert.equal(p.box().left,108);assert.equal(p.box().top,109);p.click(p.buttons().one);await p.settle(1);assert.deepEqual(p.exported(),[photo(2)]);
  });
  await test('live VK carousel layers cannot permit a foreign dialog over the media',async()=>{
    const p=liveCarouselPage(),dialog=p.d.createElement('div');dialog.setAttribute('role','dialog');p.gallery.append(dialog);p.place(dialog,100,100,551,710,5);await p.hover(350,300);assert.equal(p.host(),null);assert.equal(p.sent.length,0);
  });


  // Live collage: 275px main photos and a row of 90px thumbnails in declared media-grid items.
  function liveGridPage() {
    const p=build({url:'https://vk.ru/feed',html:'<div data-post-id="-1_2"><div data-testid="media-grid">'+[1,2].map(n=>'<div id="tile'+n+'" data-testid="media-grid-item" style="overflow:hidden"><a id="gridLink'+n+'" href="'+route.photo(n)+'"><img id="gridPhoto'+n+'" data-testid="media-grid-image" src="'+photo(n)+'"></a></div>').join('')+'</div></div>'});
    for(let n=1;n<=2;n++){const x=100+(n-1)*92;p.place(p.d.getElementById('tile'+n),x,100,90,90);p.place(p.d.getElementById('gridLink'+n),x,190,0,0);p.place(p.d.getElementById('gridPhoto'+n),x,100,90,90);}
    return p;
  }
  await test('live 90px collage thumbnails expose their own Save this action without a guessed whole-post count',async()=>{
    const p=liveGridPage();await p.hover(135,135);assert(p.host()&&p.both(),'the two proven tiles are a list');assert.equal(p.box().left,118,'compact cells fit with the ordinary inset');p.click(p.buttons().one);await p.settle(1);assert.deepEqual(p.exported(),[photo(1)]);
  });
  await test('moving to the next small collage tile changes the selected source and button corner',async()=>{
    const p=liveGridPage();await p.hover(135,135);assert(p.host());await p.hover(225,135);assert.equal(p.box().left,210);p.click(p.buttons().one);await p.settle(1);assert.deepEqual(p.exported(),[photo(2)]);
  });
  await test('UX158: connecting Cloud keeps all four compact actions inside a90px collage tile',async()=>{
    const p=liveGridPage();try{
      const send=p.w.chrome.runtime.sendMessage;p.w.chrome.runtime.sendMessage=m=>m.action==='INLINE_CLOUD_CAPABILITIES'?Promise.resolve({success:true,providers:['google_drive'],revision:1,epoch:'ux158'}):send(m);
      p.w.eval(code('content/content_copy_kit.js'));p.w.eval(require('./helpers/inline.cjs').source('vk'));
      await p.hover(135,135);await sleep(120);const box=p.box();
      assert(p.both());assert.equal(box.width,64);assert.equal(box.height,48);assert(box.left>=100 && box.top>=100 && box.left+box.width<=190 && box.top+box.height<=190);
      const cells=p.root().querySelectorAll('button');assert.equal(cells.length,5);assert(cells[4].hidden,'Posting is hidden without Telegram');assert.equal([...cells].filter(b=>!b.hidden).length,4);
    }finally{p.w.__medialatchInline.teardown();p.w.close();}
  });
  await test('a 90px image outside a proven photo grid remains below the media threshold',async()=>{
    const p=liveGridPage();p.d.getElementById('tile1').removeAttribute('data-testid');await p.hover(135,135);assert.equal(p.host(),null);assert.equal(p.sent.length,0);
  });


  console.log('\n--- VK-INLINE-POST-ACTIONS-03: feed carousels and collages (sanitized live structure) ---');
  const orderOf = (n, from = 1) => Array.from({ length: n }, (_, k) => photo(from + k));
  const savedAll = async (p, n) => { p.click(p.buttons().all); await p.settle(n); };
  await test('VK gallery actions use the opposite corner when the counter occupies the upper right', async () => {
    const p = feedPage([{ items: photos(4) }]);
    await hoverOn(p, 'p0s0');
    const b = p.box(), badge = p.d.getElementById('p0cnt').getBoundingClientRect();
    assert(p.both()); assert.equal(b.left,589,'left inset of its own photo');
    assert(b.left + b.width + 8 <= badge.left, 'both actions leave a gap before the native counter');
    assert.equal(b.top, 181, 'top inset is stable');
    p.click(p.buttons().one); await p.settle(1); assert.deepEqual(p.exported(), [photo(1)]);
  });
  await test('VK gallery reserves a wider unmarked count badge and native corner button without covering either', async () => {
    const p = feedPage([{ items: photos(4) }]), badge = p.d.getElementById('p0cnt');
    badge.removeAttribute('data-testid'); badge.textContent = '100/100';
    p.place(badge, 1040, 180, 84, 28, 3);
    const action = p.d.createElement('button'); p.d.getElementById('p0car').append(action); p.place(action, 1000, 180, 32, 28, 3);
    await hoverOn(p, 'p0s0'); const b = p.box();
    assert(p.both()); assert.equal(b.left,589,'left inset of its own photo'); assert(b.left + b.width + 8 <= 1000, 'native corner controls remain clear');
    assert.equal(b.top, 181);
    p.click(p.buttons().all); await p.settle(4); assert.deepEqual(p.exported(), orderOf(4));
  });
  await test('a three-slide carousel in the feed (no wall URL): Save this + Save all (3) on the visible slide, attached to the carousel\'s positioned root at that slide\'s corner; Save all saves every slide once, in order', async () => {
    const p = feedPage([{ items: photos(3) }]);
    await hoverOn(p, 'p0s0');
    assert(p.both(), 'both actions'); assert(/Save all 3 media/.test(p.buttons().all.getAttribute('aria-label')), p.root().textContent);
    assert.deepEqual(p.box(), { left: 589, top: 181, width: 104, height: 32, parent: 'p0car' }, 'the wide PC dock stays at the upper-left of the slide, inside the carousel\'s own positioned root');
    assert.equal(p.root().querySelector('.dock').getAttribute('data-layout'), 'wide'); assert.equal(p.buttons().all.textContent, '3'); assert(p.buttons().all.querySelector('svg'), 'the all-media segment has a layers glyph');
    await savedAll(p, 3);
    assert.deepEqual(p.exported(), orderOf(3), 'every slide once, in slide order, exact declared addresses'); assert.deepEqual(p.opened.map((o) => o.slice(0, 2)), [['vk', 3]]); assert.deepEqual(p.failures, []);
    assert.equal(message(p, 'VK_INLINE_SAVE_ALL').length, 1); assert.equal(p.begun.length, 3); assert(p.begun.every((o) => o.site === 'vk'));
  });
  await test('a five-slide carousel: Save this saves the visible slide only; Save all (5) saves all five including the offscreen ones, in order', async () => {
    let p = feedPage([{ items: photos(5) }]); p.state.active[0] = 2; p.relayout();
    await hoverOn(p, 'p0s2'); assert(p.both() && /Save all 5 media/.test(p.buttons().all.getAttribute('aria-label')), p.root().textContent); assert.equal(p.box().parent, 'p0car');
    p.click(p.buttons().one); await p.settle(1); assert.deepEqual(p.exported(), [photo(3)], 'the selected slide, not its neighbours');
    p = feedPage([{ items: photos(5) }]); p.state.active[0] = 4; p.relayout();
    await hoverOn(p, 'p0s4'); await savedAll(p, 5); assert.deepEqual(p.exported(), orderOf(5)); assert.deepEqual(p.opened.map((o) => o.slice(0, 2)), [['vk', 5]]);
  });
  await test('a carousel whose slides are not all rendered (lazy), whose count evidence disagrees or whose slides are out of order offers Save this only and journals the specific missing declaration', async () => {
    const loose = '<a id="lz" href="/photo-' + OWNER + '_999"><img id="lzi" src="' + photo(99) + '"></a>';
    const cases = { LOOSE_ATTACHMENT: { items: photos(3), extra: loose }, LAZY_SLIDE: { items: [...photos(3), null, null], declared: 5 }, LAZY_SLIDES: { items: photos(3), declared: 5 }, COUNT_MISMATCH: { items: photos(3), counter: 5 }, SLIDE_ORDER: { items: photos(3) } };
    for (const [code, post] of Object.entries(cases)) {
      const log = [], p = feedPage([post], { contentLog: log });
      if (code === 'SLIDE_ORDER') { p.d.getElementById('p0trk').append(p.d.getElementById('p0s0')); p.relayout(); }
      if (code === 'LOOSE_ATTACHMENT') { p.place(p.d.getElementById('lz'), 581, 1100, 300, 200); p.place(p.d.getElementById('lzi'), 581, 1100, 300, 200); }
      await hoverOn(p, 'p0s0'); assert(p.buttons() && !p.both(), code + ': Save this only');
      const refused = log.filter((a) => a[0] === 'vk.inline' && a[1] === 'list'); assert.equal(refused.length, 1, code); assert.equal(refused[0][3], code); assert.deepEqual(Object.keys(refused[0][4]), ['count']);
      p.click(p.buttons().one); await p.settle(1); assert.deepEqual(p.exported(), [photo(1)], code + ': Save this still works');
    }
  });
  await test('slides that arrive later complete the list: the shown control updates to Save all (N) by itself, and N is the number of rendered sources', async () => {
    const p = feedPage([{ items: [...photos(2), null], declared: 3 }]);
    await hoverOn(p, 'p0s0'); assert(p.buttons() && !p.both(), 'one slide is not rendered yet');
    p.d.getElementById('p0s2').outerHTML = slideHtml('p0', 2, 3, { t: 'photo', n: 3 }); p.relayout(); await sleep(500);
    assert(p.both() && /Save all 3 media/.test(p.buttons().all.getAttribute('aria-label')), 'complete now: ' + p.root().textContent);
    await savedAll(p, 3); assert.deepEqual(p.exported(), orderOf(3));
  });
  await test('a collage of eight (two large tiles, six 90px thumbnails): every tile offers both actions inside its own tile; Save all (8) saves them in grid order', async () => {
    const p = feedPage([{ kind: 'collage', items: photos(8) }]);
    await hoverOn(p, 'p0g0'); assert(p.both() && /Save all 8 media/.test(p.buttons().all.getAttribute('aria-label')), p.root().textContent); assert.equal(p.box().parent, 'p0g0'); assert.deepEqual([p.box().left, p.box().top], [744, 180]);
    const thumb = p.rects.get(p.d.getElementById('p0g5')); await hoverOn(p, 'p0g5');
    const b = p.box(); assert(p.both(), 'a 90px thumbnail keeps both actions'); assert.equal(b.parent, 'p0g5');
    assert(b.left >= thumb.left && b.top >= thumb.top && b.left + b.width <= thumb.left + thumb.width && b.top + b.height <= thumb.top + thumb.height, 'inside the thumbnail: ' + JSON.stringify(b));
    assert(/Save all 8/.test(p.buttons().all.getAttribute('aria-label')), p.buttons().all.getAttribute('aria-label'));
    p.click(p.buttons().one); await p.settle(1); assert.deepEqual(p.exported(), [photo(6)], 'Save this on a thumbnail saves that thumbnail\'s photo only');
    const q = feedPage([{ kind: 'collage', items: photos(8) }]); await hoverOn(q, 'p0g5'); await savedAll(q, 8);
    assert.deepEqual(q.exported(), orderOf(8)); assert.deepEqual(q.opened.map((o) => o.slice(0, 2)), [['vk', 8]]);
  });
  await test('a collage with a "+N" overflow tile stays single-only; a declared lazy photo does not hide the full batch', async () => {
    const log = [], p = feedPage([{ kind: 'collage', items: [...photos(7), { t: 'overlay', n: 3 }] }], { contentLog: log });
    await hoverOn(p, 'p0g0'); assert(p.buttons() && !p.both());
    assert(log.some((a) => a[1] === 'list' && a[3] === 'OVERFLOW_TILE'), JSON.stringify(log.filter((a) => a[1] === 'list')));
    await hoverOn(p, 'p0g4'); assert(p.buttons() && !p.both(), 'a thumbnail of that post is no better');
    const q = feedPage([{ kind: 'collage', items: photos(8) }]); q.d.getElementById('p0i6').setAttribute('data-loading', ''); await hoverOn(q, 'p0g0'); assert(q.buttons() && q.both(), 'the exact linked source is declared even before the browser decodes the image');
  });
  await test('feed ownership: neighbouring posts own their own lists, the page address names nothing, and a second element carrying the post key does not narrow the post', async () => {
    const two = () => feedPage([{ key: '-1_10', items: photos(3) }, { key: '-1_11', kind: 'collage', items: [{ t: 'photo', n: 11 }, { t: 'photo', n: 12 }] }]);
    const p = two(); await hoverOn(p, 'p1g1'); assert(p.both() && /Save all 2 media/.test(p.buttons().all.getAttribute('aria-label')), p.root().textContent);
    await savedAll(p, 2); assert.deepEqual(p.exported(), [photo(11), photo(12)], 'the second post only'); assert(!p.media().some((c) => c.url === photo(1)), 'the neighbour was never requested');
    const q = two(); await hoverOn(q, 'p0s0'); assert(/Save all 3 media/.test(q.buttons().all.getAttribute('aria-label'))); await savedAll(q, 3); assert.deepEqual(q.exported(), orderOf(3), 'the first post only');
    const r = feedPage([{ items: photos(3) }]); const inner = r.d.createElement('div'); inner.setAttribute('data-post-id', FEEDKEY); const trk = r.d.getElementById('p0trk'); trk.parentElement.insertBefore(inner, trk); inner.append(trk);
    await hoverOn(r, 'p0s0'); assert(r.both() && /Save all 3 media/.test(r.buttons().all.getAttribute('aria-label')), 'an inner wrapper with the same key is the same post');
  });
  await test('a post nested in the post (a repost, nesting level 1) and a comment of the post are not part of its list; their own photos are single-save only', async () => {
    const repost = '<div id="rp" data-post-id="-555555555_77" data-post-nesting-lvl="1"><a id="rpa" href="/photo-555555555_88"><img id="rpi" src="' + photo(77) + '"></a></div>';
    const comment = '<div id="cm" data-c="post' + FEEDKEY + '_9999"><a id="cma" href="/photo-' + OWNER + '_777"><img id="cmi" src="' + photo(88) + '"></a></div>';
    const nested = '<div id="rq" data-post-id="-555555555_78" data-post-nesting-lvl="1"><div id="rqg" data-testid="media-grid">' + [0, 1].map((k) => '<div id="rqg' + k + '" data-testid="media-grid-item" style="position:relative"><a id="rqa' + k + '" href="/photo-555555555_9' + k + '"><img id="rqi' + k + '" src="' + photo(70 + k) + '"></a></div>').join('') + '</div></div>';
    const stage = () => {
      const p = feedPage([{ items: photos(3), extra: repost + comment + nested }]);
      for (const [id, y] of [['rp', 1100], ['cm', 1520]]) { p.place(p.d.getElementById(id), 581, y, 400, 300); p.place(p.d.getElementById(id + 'a'), 581, y, 400, 300); p.place(p.d.getElementById(id + 'i'), 581, y, 400, 300); }
      p.place(p.d.getElementById('rq'), 581, 1900, 400, 300); p.place(p.d.getElementById('rqg'), 581, 1900, 400, 300);
      for (const k of [0, 1]) for (const id of ['rqg', 'rqa', 'rqi']) p.place(p.d.getElementById(id + k), 581 + k * 200, 1900, 200, 300);
      return p;
    };
    const p = stage(); await hoverOn(p, 'p0s0'); assert(/Save all 3 media/.test(p.buttons().all.getAttribute('aria-label')), 'neither the repost nor the comment is counted'); await savedAll(p, 3); assert.deepEqual(p.exported(), orderOf(3));
    for (const id of ['rpi', 'cmi', 'rqi0']) { const q = stage(); await hoverOn(q, id); assert(q.buttons() && !q.both(), id + ': Save this only (a nested post\'s own two-tile grid is not a list either)'); }
  });
  await test('stable local anchor: scrolling moves the control with its slide at an unchanged offset; it is never in the zero-size link, never fixed to the viewport and never slides down the picture', async () => {
    const p = feedPage([{ items: photos(3) }]); const header = p.d.createElement('header'); p.d.body.append(header); p.place(header, 0, 0, 1400, 56, 10); p.pin(header);
    await hoverOn(p, 'p0s0'); const host = p.host(), first = p.box(), local = [host.style.left, host.style.top];
    assert.equal(first.parent, 'p0car'); assert.equal(host.closest('a'), null, 'not inside the zero-size photo link'); assert.equal(host.style.position, 'absolute', 'a local child, not fixed to the viewport');
    for (const dy of [30, 25]) {
      await p.scroll(dy);
      assert.equal(p.host(), host, 'the same control'); assert.equal(host.parentElement.id, 'p0car'); assert.deepEqual([host.style.left, host.style.top], local, 'the offset inside its container never changes');
    }
    assert.deepEqual([p.box().left, p.box().top], [first.left, first.top - 55], 'moved with the slide by exactly the scrolled distance');
    await p.scroll(70); assert.equal(p.host(), null, 'under the fixed header: hidden, not shifted below it');
    await p.scroll(-70); assert(p.host() && p.box().top === 126, 'back at the same corner offset'); assert.equal(p.host().style.left, local[0]);
    await p.scroll(-55); assert(p.host() && p.box().top === 181);
    await p.scroll(300); assert.equal(p.host(), null, 'the corner left the viewport: nothing floats over the middle of the picture'); assert.equal(p.sent.length, 0);
    await p.scroll(-300); assert(p.host()); p.click(p.buttons().one); await p.settle(1); assert.deepEqual(p.exported(), [photo(1)]);
  });
  await test('a positioned, sized link around the photo is never the container: the control stays outside the link', async () => {
    const p = feedPage([{ items: photos(3) }]); p.d.getElementById('p0car').style.position = 'static'; const a = p.d.getElementById('p0a0'); a.style.position = 'relative'; a.style.display = 'block'; p.place(a, 581, 173, 551, 708);
    await hoverOn(p, 'p0s0'); assert(p.host() && p.both()); assert.equal(p.box().parent, 'p0c0'); assert.equal(p.host().closest('a'), null);
  });
  await test('a scroller between the photo and the page leaves no container that would move with the photo: no control (the page itself is not a safe place)', async () => {
    const p = feedPage([{ items: photos(3) }]); for (const id of ['p0c0', 'p0f0']) p.d.getElementById(id).style.position = 'static';
    const s = p.d.getElementById('p0car'); s.style.position = 'static'; p.d.getElementById('p0').style.overflow = 'auto';
    await hoverOn(p, 'p0s0'); assert.equal(p.host(), null, 'an inner scroller cannot be followed from the page'); assert.equal(p.sent.length, 0);
  });
  await test('the media is moved into another container (same place, same offset) between the click and the proof: refused', async () => {
    const p = feedPage([{ items: photos(3) }]); p.d.getElementById('p0car').style.position = 'static'; await hoverOn(p, 'p0s0'); assert(p.host()); assert.equal(p.box().parent, 'p0c0');
    p.beforeAsk = () => { const other = p.d.createElement('div'); other.id = 'alt'; other.style.position = 'absolute'; p.d.getElementById('p0f0').append(other); other.append(p.d.getElementById('p0a0')); p.place(other, 581, 172, 551, 710); };
    p.click(p.buttons().one); await p.idle(); assert.equal(p.media().length, 0, 'the place is the same, the container is not: not the place the control was shown for'); assert(p.failures.length >= 1);
  });
  await test('a full-height arrow layer above the sliding track: the control sits in the carousel\'s own context, above the layer, and the pointer reaches it (not the arrow)', async () => {
    const p = feedPage([{ items: photos(3) }]); p.state.active[0] = 1; p.relayout(); await hoverOn(p, 'p0s1'); await sleep(350);
    assert(p.host() && p.both()); const b = p.box(); assert.equal(b.parent, 'p0car');
    assert.equal(p.d.elementFromPoint(b.left + 20, b.top + 14), p.host(), 'the pointer reaches the control, not the previous-arrow layer');
    p.click(p.buttons().one); await p.settle(1); assert.deepEqual(p.exported(), [photo(2)]);
  });
  await test('a control found under another layer of the post is moved out of that container to the next one that works', async () => {
    // no positioned carousel root: the nearest container is inside the sliding track, below the arrow layer, so the first container is given up for the next one that works (here the post box)
    const p = feedPage([{ items: photos(3) }]); p.d.getElementById('p0car').style.position = 'static'; p.d.getElementById('p0').style.position = 'relative'; p.state.active[0] = 1; p.relayout();
    const layer = p.d.createElement('div'); p.d.getElementById('p0car').append(layer); p.place(layer, 589, 181, 104, 60, 3);
    await hoverOn(p, 'p0s1'); await sleep(1000);
    const b = p.box(); assert(p.host(), 'still offered'); assert.notEqual(b.parent, 'p0c1', 'not in the container that is below the layer'); assert.equal(p.d.elementFromPoint(b.left + 20, b.top + 14), p.host());
  });
  await test('hover-to-button travel: moving the pointer from the slide onto the control keeps the same control and its actions work', async () => {
    const p = feedPage([{ items: photos(3) }]); await hoverOn(p, 'p0s0'); const host = p.host(), b = p.box();
    await p.hover(b.left + 10, b.top + 10); await p.hover(b.left + 14, b.top + 40);
    assert.equal(p.host(), host); assert(p.both()); p.click(p.buttons().all); await p.settle(3); assert.deepEqual(p.exported(), orderOf(3));
  });
  await test('slide change: the control follows to the newly visible slide and Save this saves that slide', async () => {
    const p = feedPage([{ items: photos(3) }]); await hoverOn(p, 'p0s0'); assert.equal(p.box().parent, 'p0car'); assert.equal(p.box().left, 589);
    p.state.active[0] = 1; p.relayout(); p.d.getElementById('p0trk').style.transform = 'translateX(-551px)'; await sleep(450);
    assert(p.host(), 'it re-arms from the pointer onto the new slide'); assert.equal(p.box().parent, 'p0car'); assert.equal(p.box().left, 589, 'at the corner of the slide that is now shown'); assert(p.both());
    p.click(p.buttons().one); await p.settle(1); assert.deepEqual(p.exported(), [photo(2)]);
  });
  await test('keyboard: focusing the photo link shows the control; Tab reaches Save this and Save all; Escape dismisses', async () => {
    const p = feedPage([{ items: photos(3) }]); const a = p.d.getElementById('p0a0'); a.focus(); a.dispatchEvent(new p.w.FocusEvent('focusin', { bubbles: true })); await sleep(60);
    const b = p.buttons(); assert(b && p.both()); b.one.dispatchEvent(new p.w.KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true })); assert.equal(p.root().activeElement, b.all);
    b.all.dispatchEvent(new p.w.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })); await sleep(40); assert.equal(p.host(), null);
  });
  await test('overlays: a foreign dialog or a foreign element over the corner hides the control, the carousel\'s own arrow layer does not, and the control never covers the arrow icon', async () => {
    let p = feedPage([{ items: photos(3) }]); p.state.active[0] = 1; p.relayout(); await hoverOn(p, 'p0s1');
    assert(p.host() && p.both(), 'the full-height previous-arrow layer is the carousel\'s own'); const prev = p.rects.get(p.d.getElementById('p0prev')); assert(p.box().top + p.box().height < prev.top + prev.height / 2 - 14, 'clear of the arrow icon in the middle of the layer');
    p.click(p.buttons().one); await p.settle(1); assert.deepEqual(p.exported(), [photo(2)]);
    for (const make of [(d) => { const e = d.createElement('div'); e.setAttribute('role', 'dialog'); e.setAttribute('aria-modal', 'true'); return e; }, (d) => { const e = d.createElement('div'); e.style.position = 'fixed'; return e; }]) {
      p = feedPage([{ items: photos(3) }]); await hoverOn(p, 'p0s0'); assert(p.host());
      const over = make(p.d); p.d.body.append(over); p.place(over, 560, 150, 700, 400, 20); await hoverOn(p, 'p0s0'); await sleep(200);
      assert.equal(p.host(), null, 'covered by a foreign layer'); assert.equal(p.sent.length, 0);
    }
  });
  await test('mixed carousel: every slot is accounted for; a video or clip with no declared direct file is a failed item, a poster is never saved as a video', async () => {
    const p = feedPage([{ items: [{ t: 'photo', n: 1 }, { t: 'video', n: 1 }, { t: 'clip', n: 1 }, { t: 'photo', n: 2 }] }]);
    await hoverOn(p, 'p0s0'); assert(/Save all 4 media/.test(p.buttons().all.getAttribute('aria-label')), p.root().textContent); await savedAll(p, 2);
    assert.deepEqual(p.exported(), [photo(1), photo(2)]); assert.deepEqual(p.opened.map((o) => o.slice(0, 2)), [['vk', 4]]);
    assert.equal(p.failures.filter((f) => f.code === 'UNSUPPORTED_SOURCE').length, 2, JSON.stringify(p.failures)); assert.equal(p.begun.length, 4); assert.equal(p.media().filter((c) => /okcdn/.test(c.url)).length, 0);
    const q = feedPage([{ items: [{ t: 'photo', n: 1 }, { t: 'video', n: 1, inner: '<video id="pv" src="' + video(1) + '"></video>' }] }]); q.place(q.d.getElementById('pv'), 1132, 173, 551, 708); q.loaded();
    await hoverOn(q, 'p0s0'); await savedAll(q, 2); assert.deepEqual(q.exported().slice().sort(), [photo(1), video(1)].sort()); assert.deepEqual(q.failures, []);
  });
  await test('overlapping Save this and Save all of a carousel slide: the slide is saved once, the rest of the post is saved', async () => {
    const p = feedPage([{ items: photos(3) }]); p.delay[photo(2)] = 250; p.state.active[0] = 1; p.relayout(); await hoverOn(p, 'p0s1');
    p.click(p.buttons().one); await sleep(60); p.click(p.buttons().all); await p.idle(320);
    const saved = p.exported(); assert.equal(saved.filter((u) => u === photo(2)).length, 1, saved.join(' ')); assert(saved.includes(photo(1)) && saved.includes(photo(3)));
  });
  await test('stale owner or list: an identity that changes, a slide that arrives, a slide whose source changes or a recycled post saves nothing and requests nothing', async () => {
    let p = feedPage([{ items: photos(3) }]); await hoverOn(p, 'p0s0'); assert(p.both(), 'the batch was offered before the change'); p.d.getElementById('p0').setAttribute('data-post-id', '-9_9'); p.click(p.buttons().all); await p.idle();
    assert.equal(p.media().length, 0, 'the post is another post now'); assert.equal(p.exported().length, 0);
    p = feedPage([{ items: photos(3) }]); await hoverOn(p, 'p0s0'); assert(p.both(), 'the batch was offered before the change'); p.d.getElementById('p0trk').insertAdjacentHTML('beforeend', slideHtml('p0', 3, 3, { t: 'photo', n: 4 })); p.loaded();
    p.click(p.buttons().all); await p.idle(); assert.equal(p.media().length, 0, 'a slide arrived after the hover: the list changed'); assert.equal(p.sent.length, 0);
    p = feedPage([{ items: photos(3) }]); await hoverOn(p, 'p0s0'); assert(p.both(), 'the batch was offered before the change'); p.beforeAsk = (msg) => { if (msg.action === 'VK_INLINE_BATCH') p.d.getElementById('p0i1').setAttribute('src', photo(9)); };
    p.click(p.buttons().all); await p.idle(); assert.equal(p.media().length, 0, 'a slide changed source between the click and the admission: nothing is saved'); assert(!p.exported().includes(photo(9)));
    p = feedPage([{ items: photos(3) }]); await hoverOn(p, 'p0s0'); assert(p.both(), 'the batch was offered before the change'); p.beforeAsk = (msg) => { if (msg.action === 'VK_INLINE_BATCH') p.d.getElementById('p0').setAttribute('data-post-id', '-9_9'); };
    p.click(p.buttons().all); await p.idle(); assert.equal(p.media().length, 0, 'the post named another post when the batch was admitted'); assert.equal(p.exported().length, 0);
    p = feedPage([{ items: photos(3) }]); await hoverOn(p, 'p0s0'); assert(p.both(), 'the batch was offered before the change'); p.beforeAsk = (msg) => { if (msg.action === 'VK_INLINE_OWNER') p.d.getElementById('p0').remove(); };
    p.click(p.buttons().one); await p.idle(); assert.equal(p.media().length, 0, 'the post was recycled between the click and the proof');
  });
  await test('teardown and re-injection leave one control and no stray host inside the page\'s containers', async () => {
    const p = feedPage([{ items: photos(3) }]); await hoverOn(p, 'p0s0'); assert.equal(p.d.querySelectorAll('[data-image-saver-inline]').length, 1);
    p.inject(); assert.equal(p.d.querySelectorAll('[data-image-saver-inline]').length, 0, 'the first instance removed its control from the page\'s container');
    await hoverOn(p, 'p0s0'); assert.equal(p.d.querySelectorAll('[data-image-saver-inline]').length, 1); assert.equal(p.contentListeners.length, 1);
  });


  await test('a sibling +N overlay on a linked collage tile refuses a visible-subset batch', async () => {
    const p = feedPage([{ kind: 'collage', items: photos(8) }]);
    p.d.getElementById('p0g7').insertAdjacentHTML('beforeend', '<span>+12</span>');
    await hoverOn(p, 'p0g0');
    assert(p.buttons() && !p.both(), 'the linked tile still declares an unknown remainder outside its photo link');
    p.click(p.buttons().one); await p.settle(1); assert.deepEqual(p.exported(), [photo(1)], 'single selected photo remains available');
  });
  await test('a repeated-key inner wrapper never hides the outer repost nesting boundary', async () => {
    const p = feedPage([{ items: photos(3) }]), root = p.d.getElementById('p0'), track = p.d.getElementById('p0car'), inner = p.d.createElement('div');
    root.setAttribute('data-post-nesting-lvl', '1'); inner.setAttribute('data-post-id', FEEDKEY);
    track.parentElement.insertBefore(inner, track); inner.append(track);
    await hoverOn(p, 'p0s0'); assert(p.buttons() && !p.both(), 'nested repost photos stay single-save even through repeated identity wrappers');
    p.click(p.buttons().one); await p.settle(1); assert.deepEqual(p.exported(), [photo(1)]);
  });


  await test('live four-slide carousel declares its lazy fourth source before decoding: Save all saves all four without slide switching', async () => {
    const p = feedPage([{ items: photos(4) }]);
    p.d.getElementById('p0i3').setAttribute('data-loading', '');
    assert.equal(p.d.getElementById('p0i3').naturalWidth, 0, 'the browser has not decoded the last slide');
    await hoverOn(p, 'p0s0'); assert(p.both(), 'all four exact sources already belong to the labelled post');
    assert(/Save all 4 media/.test(p.buttons().all.getAttribute('aria-label'))); await savedAll(p, 4);
    assert.deepEqual(p.exported(), orderOf(4)); assert.deepEqual(p.failures, []);
  });
  await test('a lazy slide with no source refuses the batch, while a declared source that fails is counted as a failed slot', async () => {
    const p = feedPage([{ items: photos(4) }]);
    p.d.getElementById('p0i3').removeAttribute('src'); p.d.getElementById('p0i3').setAttribute('data-loading', '');
    await hoverOn(p, 'p0s0'); assert(p.buttons() && !p.both(), 'a slide label alone cannot invent a missing source');
    const q = feedPage([{ items: photos(4) }], { failUrls: [photo(4)] });
    q.d.getElementById('p0i3').setAttribute('data-loading', ''); await hoverOn(q, 'p0s0'); assert(q.both());
    await savedAll(q, 3); assert.deepEqual(q.exported(), orderOf(3)); assert.equal(q.begun.length, 4); const records = await q.s.feedbackTracker.list(); assert.equal(records.filter(r => r.state === 'failed').length, 1, 'one failed operation, regardless of repeated internal failure callbacks');
  });

  await test('live mixed collage: five photos and two linked video posters save seven owned files via identity-bound progressive metadata', async () => {
    const items = [...photos(3), { t: 'video', n: 1 }, { t: 'video', n: 2 }, { t: 'photo', n: 4 }, { t: 'photo', n: 5 }];
    const p = feedPage([{ kind: 'collage', items }]); vkMetadata(p, 1); vkMetadata(p, 2);
    await hoverOn(p, 'p0g0'); assert(p.both()); p.click(p.buttons().all); await p.settle(7);
    assert.deepEqual(p.exported(), [photo(1), photo(2), photo(3), vkProgressive(1), vkProgressive(2), photo(4), photo(5)]);
    assert.equal(p.failures.length, 0);
    assert.deepEqual(p.vkRequests.map(r => r.form.get('video')).sort(), [vkVideoKey(1), vkVideoKey(2)]);
    assert(p.vkRequests.every(r => r.options.credentials === 'include' && r.options.redirect === 'error' && r.form.get('autoplay') === '0'));
    assert.equal(p.calls.filter(c => /m3u8|poster/.test(c.url)).length, 0);
    assert(!p.logs.join('\n').includes(SIG), 'metadata and signed sources never enter logs');
  });
  await test('video metadata refuses another identity, duplicate players, live/DRM streams, manifests and foreign destinations without losing the photo slot', async () => {
    const cases = [
      d => { d.payload[1][4].mvData.vid++; },
      d => { d.payload[1][4].player.params[0].oid++; },
      d => { d.payload[1][4].player.params.push({ ...d.payload[1][4].player.params[0] }); },
      d => { d.payload[1][4].mvData.is_live = true; },
      d => { d.payload[1][4].player.params[0].drm = true; },
      d => { delete d.payload[1][4].player.params[0].url1080; },
      ...['https://evil.example/video.mp4', 'http://vkvd712.okcdn.ru/v.mp4', 'https://a:b@vkvd712.okcdn.ru/v.mp4', 'https://vkvd712.okcdn.ru:8443/v.mp4', 'https://okcdn.ru.evil.example/v.mp4', 'https://vkvd712.okcdn.ru/hls/index.m3u8', 'https://vkvd712.okcdn.ru/dash/index.mpd'].map(url => d => { d.payload[1][4].player.params[0].url1080 = url; }),
    ];
    for (const change of cases) {
      const p = feedPage([{ kind: 'collage', items: [{ t: 'photo', n: 1 }, { t: 'video', n: 1 }] }]); const data = vkVideoData(1); change(data); vkMetadata(p, 1, data);
      await hoverOn(p, 'p0g0'); p.click(p.buttons().all); await p.settle(1);
      assert.equal(p.vkRequests?.length, 1, 'the video must reach its bounded metadata resolver');
      assert.deepEqual(p.exported(), [photo(1)]); assert.equal(p.calls.filter(c => c.url === vkProgressive(1)).length, 0);
      assert.equal((await p.s.feedbackTracker.list()).filter(r => r.state === 'failed').length, 1);
    }
  });
  await test('a declared video-quality URL with image bytes is refused as invalid media, not exported as a poster', async () => {
    const p = feedPage([{ kind: 'collage', items: [{ t: 'photo', n: 1 }, { t: 'video', n: 1 }] }]); vkMetadata(p, 1); p.vkFiles[vkProgressive(1)] = { bytes: png, mime: 'image/png' };
    await hoverOn(p, 'p0g0'); p.click(p.buttons().all); await p.settle(1);
    assert.equal(p.vkRequests?.length, 1); assert(p.calls.some(c => c.url === vkProgressive(1)));
    assert.deepEqual(p.exported(), [photo(1)]); assert(p.failures.some(f => f.code === 'INVALID_MEDIA'));
  });
  await test('cancelling the admitted batch during video metadata or its probe prevents the next media request', async () => {
    for (const delayed of ['https://vk.ru/al_video.php?act=show', vkProgressive(1)]) {
      const p = feedPage([{ kind: 'collage', items: [{ t: 'photo', n: 1 }, { t: 'video', n: 1 }] }], { batch: true }); vkMetadata(p, 1);
      p.delay[delayed] = 160;
      await hoverOn(p, 'p0g0'); p.click(p.buttons().all); await until(() => p.calls.some(c => c.url === delayed), 'video request begins'); p.cancelled = true; await p.idle(240);
      assert.deepEqual(p.exported(), [photo(1)]); assert.equal(p.calls.filter(c => c.url === vkProgressive(1)).length, delayed === vkProgressive(1) ? 1 : 0);
    }
  });
  await test('batch cancellation during the item proof starts no video metadata request', async () => {
    const p = feedPage([{ kind: 'collage', items: [{ t: 'photo', n: 1 }, { t: 'video', n: 1 }] }], { batch: true }); vkMetadata(p, 1);
    p.beforeAsk = msg => { if (msg.action === 'VK_INLINE_OWNER_ITEM' && msg.index === 1) p.cancelled = true; };
    await hoverOn(p, 'p0g0'); p.click(p.buttons().all); await p.idle(150);
    assert(p.asks.some(q => q.msg.action === 'VK_INLINE_OWNER_ITEM' && q.msg.index === 1));
    assert.equal(p.vkRequests?.length || 0, 0); assert.equal(p.calls.filter(c => c.url === vkProgressive(1)).length, 0);
  });

  // ---- VK-VIDEO-02: the selected feed/opened video through the inline Download and the browser menu ----
  // Shapes: the post box, its header link, and the linked poster (a[href=/video16000455_456253484?list=...][data-video] around one <img>) were observed anonymously on the user's sample
  // (local-notes/checks/vk-video02/isolated-live.json). The playing player (a container naming data-video around a blob <video> and a control layer) is DERIVED: the signed-in DOM was
  // not available. Metadata follows the observed /al_video.php?act=show shape; every identity other than the sample's, and every signed address, is synthetic.
  console.log('\n--- VK-VIDEO-02: selected feed video ---');
  const WALL = '74438291', VID = '16000455_456253484', VID2 = '16000455_456253999', SAMPLE = `https://vk.ru/wall-${WALL}_1725574`;
  const prog = (id, q = 720) => `https://vkvd571.okcdn.ru/?expires=2000000000&srcIp=0.0.0.0&type=${q}&id=${id.split('_')[1]}&sig=${SIG}`;
  const meta = (id, change) => { const [oid, vid] = id.split('_').map(Number), d = { payload: [0, [null, null, null, null, { mvData: { oid, vid, is_live: false }, player: { params: [{ oid, vid, url360: prog(id, 360), url720: prog(id), hls: `https://vkvd571.okcdn.ru/${vid}/index.m3u8?sig=${SIG}` }] } }]] }; if (change) change(d); return d; };
  const vkPost = (n, id, { playing = false, declare = true, extra = '' } = {}) => `<div id="p${n}" data-testid="post" data-post-id="-${WALL}_${1725574 + n}" data-post-nesting-lvl="0"><div id="p${n}h" data-testid="post-header"><a id="p${n}ha" href="/club${WALL}">Подслушано</a></div>` +
    (playing ? `<div id="p${n}pl" class="VideoPlayer"${declare ? ` data-video="${id}"` : ''} style="position:relative"><video id="p${n}v" src="blob:https://vk.ru/${n}aaaa-bbbb"></video><div id="p${n}ov" class="controls"></div></div>`
      : `<a id="p${n}a" href="/video${id}?list=11068936cd7f75cb32" data-video="${id}" class="page_video_autoplayable"><img id="p${n}i" src="${poster(n)}"></a>`) + `<div id="p${n}t">text</div>${extra}</div>`;
  function vkFeed(posts, { url = SAMPLE, folders = false } = {}) {
    const p = build({ url, html: `<!doctype html><body><div id="feedroot">${posts.map((o, n) => vkPost(n, o.id, o)).join('')}</div></body>` });
    p.place(p.d.getElementById('feedroot'), 0, 0, 1400, 6000);
    posts.forEach((o, n) => {
      const top = 40 + n * 1300, put = (s, ...a) => { const el = p.d.getElementById(`p${n}${s}`); if (el) p.place(el, ...a); };
      put('', 90, top, 700, 1200); put('h', 100, top + 4, 600, 50); put('ha', 100, top + 4, 200, 40);
      for (const s of ['a', 'i', 'pl', 'v']) put(s, 100, top + 60, 600, 400); put('ov', 100, top + 60, 600, 400, 2); put('t', 100, top + 470, 600, 40);
      p.vkMetadata = { ...p.vkMetadata, [o.id]: o.meta || meta(o.id) };
      p.vkFiles = { ...p.vkFiles, [prog(o.id)]: { bytes: mp4, mime: 'video/mp4' }, [prog(o.id, 360)]: { bytes: mp4, mime: 'video/mp4' } };
    });
    p.loaded();
    if (folders) p.s.chrome.storage.local.get = async (k) => ({ ...(k && typeof k === 'object' && !Array.isArray(k) ? k : {}), askMp4Format:false, vkAuthorFolders: true, folderOrganizationMode: 'by_site_and_type' });
    p.$ = (id) => p.d.getElementById(id);
    // a real right-click (or the keyboard menu key): the trusted contextmenu event at the pressed node, then the menu item as Chrome reports it (PROGRAMMATIC dispatch of the worker's handler)
    // Real capture script supplies the worker's document/gesture identity; layout and trusted input remain synthetic.
    p.w.eval(code('content/content_context_target.js'));
    let pressAt = 100;
    p.press = (el, trusted = true, options = {}) => {
      const r = el.getBoundingClientRect(), x = options.x ?? r.left + r.width / 2, y = options.y ?? r.top + r.height / 2;
      const target = options.keyboard ? el : (p.d.elementFromPoint(x, y) || el);
      if (options.keyboard) { target.tabIndex = 0; target.focus(); }
      for (const type of [options.keyboard ? 'keydown' : 'mousedown', 'contextmenu']) {
        const e = type === 'keydown' ? new p.w.KeyboardEvent(type, { key: 'ContextMenu', bubbles: true }) : new p.w.MouseEvent(type, { bubbles: true, cancelable: true, composed: true, button: options.keyboard ? -1 : 2, clientX: x, clientY: y });
        Object.defineProperty(e, 'timeStamp', { value: ++pressAt });
        if (type === 'contextmenu') Object.defineProperty(e, 'pointerType', { value: 'mouse' });
        e.testTrusted = trusted; target.dispatchEvent(e);
      }
    };
    p.menu = (info) => p.s.onContextMenuClicked({ menuItemId: 'save-image-item', frameId: 0, pageUrl: p.w.location.href, ...info }, { id: 1, url: p.w.location.href });
    p.asked = () => p.asks.filter((q) => q.msg.action === 'VK_MENU_VIDEO').length;
    p.requested = () => (p.vkRequests || []).map((r) => r.form.get('video'));
    return p;
  }
  const centre = (p, id) => { const r = p.rects.get(p.$(id)); return [r.left + r.width / 2, r.top + r.height / 2]; };

  await test('sample shape before playback: Save this on the linked poster saves that video\'s own declared file (highest quality, exact signed bytes), never the poster; the folder is the posting account', async () => {
    const p = vkFeed([{ id: VID }], { folders: true });
    await p.hover(...centre(p, 'p0i')); assert(p.buttons() && !p.both(), 'one Save this for the selected video');
    p.click(p.buttons().one); await p.settle(1);
    assert.deepEqual(p.exported(), [prog(VID)]); assert.deepEqual(p.requested(), [VID]);
    assert(!p.calls.some((c) => c.url === poster(0) || /m3u8/.test(c.url)), 'neither the poster nor the stream is fetched');
    const name = p.bg.downloadedCalls[0].filename;
    assert(/-74438291|Подслушано/.test(name) && !name.includes('16000455'), 'the posting account, not the video owner: ' + name);
  });
  await test('after playback: the blob player in its data-video container gets Save this and saves the same declared file; the blob is never fetched', async () => {
    const p = vkFeed([{ id: VID, playing: true }]);
    await p.hover(...centre(p, 'p0v')); assert(p.buttons(), 'the control over the playing video');
    p.click(p.buttons().one); await p.settle(1);
    assert.deepEqual(p.exported(), [prog(VID)]); assert(!p.calls.some((c) => c.url.startsWith('blob:')));
  });
  await test('browser menu: the blob player, its control layer and the linked poster each resolve the same item through the same route as the inline Download', async () => {
    for (const [playing, target, info] of [[true, 'p0v', { srcUrl: 'blob:https://vk.ru/0aaaa-bbbb', mediaType: 'video' }], [true, 'p0ov', {}], [false, 'p0i', { srcUrl: poster(0), linkUrl: `https://vk.ru/video${VID}?list=11068936cd7f75cb32`, mediaType: 'image' }]]) {
      const p = vkFeed([{ id: VID, playing }]);
      p.press(p.$(target)); await p.menu(info); await p.settle(1);
      assert.deepEqual(p.exported(), [prog(VID)], target); assert.deepEqual(p.requested(), [VID], target); assert.equal(p.asked(), 1);
    }
  });
  await test('the next feed item: menu and inline on the second post save only the second video', async () => {
    const p = vkFeed([{ id: VID, playing: true }, { id: VID2, playing: true }]);
    p.press(p.$('p1v')); await p.menu({ srcUrl: 'blob:https://vk.ru/1aaaa-bbbb', mediaType: 'video' }); await p.settle(1);
    await p.hover(...centre(p, 'p1v')); p.click(p.buttons().one); await p.idle(150);
    assert.deepEqual(p.requested(), [VID2, VID2]); assert(p.exported().every((u) => u === prog(VID2)) && p.exported().length >= 1);
    assert(!p.calls.some((c) => c.url === prog(VID)), 'the first post is never asked for');
  });
  await test('a player whose container names nothing uses its post\'s one declared video; two identities or a repost give no control and the menu refuses', async () => {
    const one = vkFeed([{ id: VID, playing: true, declare: false, extra: `<a id="p0lnk" href="/video${VID}">link</a>` }]);
    await one.hover(...centre(one, 'p0v')); assert(one.buttons()); one.click(one.buttons().one); await one.settle(1); assert.deepEqual(one.exported(), [prog(VID)]);
    const two = vkFeed([{ id: VID, playing: true, declare: false, extra: `<a href="/video${VID}">a</a><a href="/video${VID2}">b</a>` }]);
    await two.hover(...centre(two, 'p0v')); assert.equal(two.host(), null);
    two.press(two.$('p0v')); await two.menu({ srcUrl: 'blob:https://vk.ru/0aaaa-bbbb', mediaType: 'video' }); await two.idle(100);
    assert.deepEqual(two.exported(), []); assert.equal(two.requested().length, 0); assert(two.failures.length >= 1, 'refused visibly');
    const rep = vkFeed([{ id: VID, playing: true, declare: false, extra: `<a href="/video${VID}">a</a>` }]); rep.$('p0').setAttribute('data-post-nesting-lvl', '1');
    await rep.hover(...centre(rep, 'p0v')); assert.equal(rep.host(), null, 'a reposted post lends no identity to an undeclared player');
  });
  await test('an opened video (/videoOID_VID or a ?z= layer) with one player saves the video its address names; two players save nothing', async () => {
    for (const url of [`https://vk.ru/video${VID}`, `https://vk.ru/feed?z=video${VID}%2F11068936cd7f75cb32`]) {
      const p = playerPage('blob:https://vk.ru/opened', url); p.vkMetadata = { [VID]: meta(VID) }; p.vkFiles = { [prog(VID)]: { bytes: mp4, mime: 'video/mp4' } };
      await p.hover(500, 300); assert(p.buttons(), url); p.click(p.buttons().one); await p.settle(1); assert.deepEqual(p.exported(), [prog(VID)], url);
    }
    const two = playerPage('blob:https://vk.ru/opened', `https://vk.ru/video${VID}`, '<video id="v2" src="blob:https://vk.ru/other"></video>'); two.place(two.d.getElementById('v2'), 200, 600, 800, 450);
    await two.hover(500, 300); assert.equal(two.host(), null);
  });
  await test('stale menu selection: another identity, a new stream, a removed player or a navigation after the right-click is refused before any request', async () => {
    const cases = { identity: (p) => p.$('p0pl').setAttribute('data-video', VID2), stream: (p) => p.$('p0v').setAttribute('src', 'blob:https://vk.ru/recycled'), removed: (p) => p.$('p0pl').remove(), navigated: (p) => p.w.history.pushState({}, '', '/feed') };
    for (const [name, change] of Object.entries(cases)) {
      const p = vkFeed([{ id: VID, playing: true }]);
      p.press(p.$('p0v')); change(p); await p.menu({ srcUrl: 'blob:https://vk.ru/0aaaa-bbbb', mediaType: 'video' }); await p.idle(100);
      assert.equal(p.requested().length, 0, name); assert.deepEqual(p.exported(), [], name); assert(p.failures.length >= 1, name + ' is refused visibly');
    }
  });
  await test('an untrusted contextmenu, a second menu without a new gesture and an inline double press never add a job', async () => {
    const p = vkFeed([{ id: VID, playing: true }]);
    p.press(p.$('p0v'), false); await p.menu({ srcUrl: 'blob:https://vk.ru/0aaaa-bbbb', mediaType: 'video' }); await p.idle(80);
    assert.equal(p.requested().length, 0); assert.deepEqual(p.exported(), []);
    p.press(p.$('p0v')); await p.menu({ srcUrl: 'blob:https://vk.ru/0aaaa-bbbb', mediaType: 'video' }); await p.settle(1);
    await p.menu({ srcUrl: 'blob:https://vk.ru/0aaaa-bbbb', mediaType: 'video' }); await p.idle(80);
    assert.deepEqual(p.exported(), [prog(VID)], 'the menu answers once per gesture');
    const q = vkFeed([{ id: VID, playing: true }]);
    await q.hover(...centre(q, 'p0v')); const b = q.buttons().one; q.click(b); q.click(b); await q.settle(1); await q.idle(150);
    assert.deepEqual(q.exported(), [prog(VID)]); assert.deepEqual(q.requested(), [VID]);
  });
  await test('menu reproof: late cover, removed surface and moved surface refuse before metadata or bytes', async () => {
    for (const change of [
      p => { const d = p.d.createElement('div'); d.setAttribute('role', 'dialog'); p.d.body.append(d); p.place(d, 0, 0, 1400, 2400, 50); },
      p => p.$('p0ov').remove(),
      p => { const wrap = p.d.createElement('div'); p.$('p0').append(wrap); wrap.append(p.$('p0ov')); }
    ]) {
      const p = vkFeed([{ id: VID, playing: true }]); p.press(p.$('p0ov')); change(p);
      await p.menu({}); await p.idle(150);
      assert.deepEqual(p.requested(), []); assert.deepEqual(p.exported(), []);
    }
  });
  await test('menu late nested consent: a dialog added inside the pressed overlay refuses sibling media behind it', async () => {
    const p = vkFeed([{ id: VID, playing: true }]); p.press(p.$('p0ov'));
    const d = p.d.createElement('div'); d.setAttribute('role', 'dialog'); d.textContent = 'consent'; p.$('p0ov').append(d); p.place(d, 100, 100, 600, 400, 50);
    await p.menu({}); await p.idle(150);
    assert.deepEqual(p.requested(), []); assert.deepEqual(p.exported(), []);
  });
  await test('menu initial consent: a same-size dialog inside the player cannot own sibling media behind it', async () => {
    const p = vkFeed([{ id: VID, playing: true }]); p.$('p0ov').setAttribute('role', 'dialog');
    p.press(p.$('p0ov')); await p.menu({}); await p.idle(150);
    assert.deepEqual(p.requested(), []); assert.deepEqual(p.exported(), []);
  });
  await test('menu off-point caption: a slightly larger wrapper does not make its caption select the player', async () => {
    const p = vkFeed([{ id: VID, playing: true }]), caption = p.d.createElement('div'); p.$('p0pl').append(caption);
    p.place(p.$('p0pl'), 100, 100, 600, 450); p.place(caption, 100, 500, 600, 50, 3);
    p.press(caption); await p.menu({}); await p.idle(150);
    assert.deepEqual(p.requested(), []); assert.deepEqual(p.exported(), []);
  });
  await test('menu claims: another blob source or video-link callback cannot consume the selected item', async () => {
    for (const playing of [true, false]) {
      const p = vkFeed([{ id: VID, playing }, { id: VID2, playing }]);
      p.press(p.$(playing ? 'p1v' : 'p1i'));
      await p.menu(playing ? { srcUrl: 'blob:https://vk.ru/0aaaa-bbbb', mediaType: 'video' } : { srcUrl: poster(0), linkUrl: `https://vk.ru/video${VID}?list=11068936cd7f75cb32`, mediaType: 'image' });
      await p.idle(150); assert.deepEqual(p.requested(), []); assert.deepEqual(p.exported(), []);
    }
  });
  await test('menu document pin: navigation before proof delivery cannot use the replacement document', async () => {
    const p = vkFeed([{ id: VID, playing: true }]); p.press(p.$('p0v'));
    p.beforeAsk = m => { if (m.action === 'VK_MENU_VIDEO') p.documentId = 'doc-2'; };
    await p.menu({ srcUrl: 'blob:https://vk.ru/0aaaa-bbbb', mediaType: 'video' }); await p.idle(150);
    assert.deepEqual(p.requested(), []); assert.deepEqual(p.exported(), []);
  });
  await test('menu gesture pin: another gesture with the same stream cannot satisfy the in-flight callback', async () => {
    const p = vkFeed([{ id: VID, playing: true }, { id: VID2, playing: true }]); p.$('p1v').src = p.$('p0v').src;
    p.press(p.$('p0v')); p.beforeAsk = m => { if (m.action === 'VK_MENU_VIDEO') p.press(p.$('p1v')); };
    await p.menu({ srcUrl: 'blob:https://vk.ru/0aaaa-bbbb', mediaType: 'video' }); await p.idle(150);
    assert.deepEqual(p.requested(), []); assert.deepEqual(p.exported(), []);
  });
  await test('menu keyboard: focused player remains the target with coordinates over the other post', async () => {
    const p = vkFeed([{ id: VID, playing: true }, { id: VID2, playing: true }]);
    p.press(p.$('p0v'), true, { keyboard: true, x: 400, y: 1600 });
    await p.menu({ srcUrl: 'blob:https://vk.ru/0aaaa-bbbb', mediaType: 'video' }); await p.settle(1);
    assert.deepEqual(p.exported(), [prog(VID)]);
  });
  await test('metadata refusals on the selected video are visible failures with nothing exported: another identity, no player (payload code 8), stream-only, live, DRM, image bytes, HTTP 403', async () => {
    const cases = [
      ['wrong id', meta(VID, (d) => { d.payload[1][4].mvData.vid++; }), 'NO_MEDIA'],
      ['payload 8', { payload: ['8', ['']] }, 'UNSUPPORTED_SOURCE'],
      ['stream only', meta(VID, (d) => { const x = d.payload[1][4].player.params[0]; delete x.url360; delete x.url720; }), 'UNSUPPORTED_SOURCE'],
      ['live', meta(VID, (d) => { d.payload[1][4].mvData.is_live = true; }), 'UNSUPPORTED_SOURCE'],
      ['drm', meta(VID, (d) => { d.payload[1][4].player.params[0].drm = true; }), 'UNSUPPORTED_SOURCE']
    ];
    for (const [name, data, code] of cases) {
      const p = vkFeed([{ id: VID, playing: true, meta: data }]);
      p.press(p.$('p0v')); await p.menu({ srcUrl: 'blob:https://vk.ru/0aaaa-bbbb', mediaType: 'video' }); await p.idle(100);
      assert.deepEqual(p.exported(), [], name); assert(p.failures.some((f) => f.code === code), name + ': ' + JSON.stringify(p.failures));
      assert(!p.calls.some((c) => /m3u8/.test(c.url)), name + ': a stream is never fetched');
    }
    const img = vkFeed([{ id: VID, playing: true }]); img.vkFiles[prog(VID)] = { bytes: png, mime: 'image/png' };
    img.press(img.$('p0v')); await img.menu({ srcUrl: 'blob:https://vk.ru/0aaaa-bbbb', mediaType: 'video' }); await img.idle(100);
    assert.deepEqual(img.exported(), []); assert(img.failures.some((f) => f.code === 'INVALID_MEDIA'));
    const denied = vkFeed([{ id: VID, playing: true }]); delete denied.vkFiles[prog(VID)];
    denied.s.fetch = ((orig) => async (u, o) => (u === prog(VID) ? (denied.calls.push({ url: u }), new Response('denied', { status: 403 })) : orig(u, o)))(denied.s.fetch);
    denied.press(denied.$('p0v')); await denied.menu({ srcUrl: 'blob:https://vk.ru/0aaaa-bbbb', mediaType: 'video' }); await denied.idle(100);
    assert.deepEqual(denied.exported(), []); assert(denied.failures.some((f) => f.code === 'NETWORK_ERROR'), JSON.stringify(denied.failures));
  });
  await test('a photo, a direct-file video, a covering dialog and a non-top frame keep the ordinary menu path; the VK video route is not used', async () => {
    const p = postPage(); p.press = (el) => { const e = new p.w.MouseEvent('contextmenu', { bubbles: true, button: 2 }); e.testTrusted = true; el.dispatchEvent(e); };
    p.press(p.d.getElementById('i0'));
    await p.s.onContextMenuClicked({ menuItemId: 'save-image-item', frameId: 0, srcUrl: photo(1), linkUrl: 'https://vk.ru' + route.photo(1), mediaType: 'image', pageUrl: PAGE }, { id: 1, url: PAGE }); await p.idle(80);
    assert.equal(p.asks.filter((q) => q.msg.action === 'VK_MENU_VIDEO').length, 0, 'a photo is not asked for');
    const d = playerPage(video(1), FEED); d.press = p.press; d.press(d.d.getElementById('v'));
    await d.s.onContextMenuClicked({ menuItemId: 'save-image-item', frameId: 0, srcUrl: video(1), mediaType: 'video', pageUrl: FEED }, { id: 1, url: FEED }); await d.idle(80);
    assert.equal((d.vkRequests || []).length, 0, 'a direct file is not resolved through metadata');
    const c = vkFeed([{ id: VID, playing: true }], { url: FEED }); const dlg = c.d.createElement('div'); dlg.setAttribute('role', 'dialog'); dlg.id = 'consent'; c.d.body.append(dlg); c.place(dlg, 0, 0, 1400, 2400, 9);
    await c.hover(...centre(c, 'p0v')); assert.equal(c.host(), null, 'no control under a covering dialog');
    c.press(dlg); await c.menu({}); await c.idle(80); assert.equal(c.requested().length, 0, 'the dialog is not the video');
    const f = vkFeed([{ id: VID, playing: true }]); f.press(f.$('p0v'));
    await f.s.onContextMenuClicked({ menuItemId: 'save-image-item', frameId: 3, srcUrl: 'blob:https://vk.ru/0aaaa-bbbb', mediaType: 'video', pageUrl: SAMPLE }, { id: 1, url: SAMPLE }); await f.idle(80);
    assert.equal(f.asked(), 0); assert.equal(f.requested().length, 0);
  });

  // ---- VK-VIDEO-04: the selected link's access value and the playing player in its open shadow root ----
  // Shape captured anonymously on 2026-10-18 from https://vk.ru/wall-67991642_12166090 after autoplay (local-notes/checks/vk-video04/investigation-cloude.md): inside
  // [data-testid=primary-attachment-video] a hidden a[data-video] (primary-attachment-interactive-wrapper, href keeps ?list=) beside .inline_video_wrap >
  // #video_box_wrap-<id without the owner's minus sign> > .uv_player_wrapper > vk-video-player > div.root-container > div.shadow-root-container {open root} > ... > video.player-media (blob).
  // The access refusal (payload code 8 without list) was observed for wall-74438291_1725574's video; the access value, signed URLs and layout here are synthetic.
  console.log('\n--- VK-VIDEO-04: access value and playing player ---');
  const LIST = '5a1f00c0ffee2b7d9e', GROUP = '-67991642_456310972';
  const capturedPost = (n, o) => {
    const id = o.id || VID, link = o.link !== undefined ? o.link : `/video${id}?list=${LIST}`, playing = o.playing !== false, players = o.players || 1, box = (o.boxId || id).replace(/^-/, '');
    const declare = o.noLink || o.wrap ? '' : `<a id="c${n}a" data-testid="primary-attachment-interactive-wrapper" href="${link}" data-video="${id}" style="display:${playing ? 'none' : 'block'}"><img id="c${n}i" src="${poster(n)}"></a>`;
    const player = (k) => `<div data-testid="inline_video_wrap" id="c${n}iw${k}"><div id="video_box_wrap-${box}" class="video_box_wrap"><div class="uv_player_wrapper videoplayer"><vk-video-player id="c${n}vkp${k}"><div class="root-container"><div id="c${n}host${k}" class="shadow-root-container"></div></div></vk-video-player></div></div></div>`;
    const players0 = playing ? Array.from({ length: players }, (_, k) => player(k)).join('') : '';
    return `<div id="c${n}" data-testid="post" data-post-id="-74438291_${1725574 + n}" data-post-nesting-lvl="${o.nesting || '0'}"><div data-testid="post-header"><a href="/club74438291">Podslushano</a></div>` + // o.wrap: the declaring link itself wraps the player
      `<div id="c${n}att" data-testid="primary-attachment-video" style="position:relative"><div id="c${n}wrap" style="position:absolute">${declare}${o.extra || ''}${o.wrap ? `<a id="c${n}a" href="${link}">${players0}</a>` : players0}</div></div><div id="c${n}t">text</div></div>`;
  };
  function vkCaptured(posts, { capture = true, url = SAMPLE } = {}) {
    const p = build({ url, html: `<!doctype html><body><div id="feedroot">${posts.map((o, n) => capturedPost(n, o)).join('')}</div></body>` });
    p.$ = (id) => p.d.getElementById(id);
    p.place(p.$('feedroot'), 0, 0, 1400, 6000);
    // jsdom has no shadow hit testing: a root hits its own placed, displayed nodes, later ones on top
    p.w.ShadowRoot.prototype.elementsFromPoint = function (x, y) { return [...this.querySelectorAll('*')].filter((el) => { const r = p.rects.get(el); return r && x >= r.left && x <= r.left + r.width && y >= r.top && y <= r.top + r.height && p.w.getComputedStyle(el).display !== 'none'; }).reverse(); };
    p.w.ShadowRoot.prototype.elementFromPoint = function (x, y) { return this.elementsFromPoint(x, y)[0] || null; };
    // the extension API reads open and closed roots (the control's own root is closed), as in Chrome
    const roots = new WeakMap(), attach0 = p.w.Element.prototype.attachShadow;
    p.w.Element.prototype.attachShadow = function (init) { const r = attach0.call(this, init); roots.set(this, r); return r; };
    p.w.chrome.dom = { openOrClosedShadowRoot: (el) => roots.get(el) || null };
    p.lists = {}; p.vkMetadata = {}; p.vkFiles = {};
    posts.forEach((o, n) => {
      const top = 40 + n * 1300, id = o.id || VID, playing = o.playing !== false, players = o.players || 1, put = (el, ...a) => { if (el) p.place(el, ...a); };
      put(p.$(`c${n}`), 90, top, 700, 1200); put(p.$(`c${n}t`), 100, top + 420, 600, 40);
      for (const el of [p.$(`c${n}att`), p.$(`c${n}wrap`), o.wrap && p.$(`c${n}a`)]) put(el, 100, top + 60, 600, 340);
      if (!playing) for (const el of [p.$(`c${n}a`), p.$(`c${n}i`)]) put(el, 100, top + 60, 600, 340); // a hidden poster is not hit
      for (let k = 0; k < (playing ? players : 0); k++) {
        const left = 100 + k * 300, w = players > 1 ? 300 : 600;
        for (const el of p.$(`c${n}iw${k}`).querySelectorAll('*')) put(el, left, top + 60, w, 340); put(p.$(`c${n}iw${k}`), left, top + 60, w, 340);
        const root = p.$(`c${n}host${k}`).attachShadow({ mode: 'open' });
        root.innerHTML = `<div class="video-container"><video class="player-media" src="blob:https://vk.ru/${n}${k}aaaa-bbbb"></video></div><div class="keyboard-controls"></div>`;
        for (const el of root.querySelectorAll('*')) put(el, left, top + 60, w, 340);
        const v = root.querySelector('video'); Object.defineProperty(v, 'currentSrc', { configurable: true, get() { return this.getAttribute('src') || ''; } });
      }
      p.vkMetadata[id] = meta(id); p.vkFiles[prog(id)] = { bytes: mp4, mime: 'video/mp4' };
      if (o.requireList) p.lists[id] = o.requireList;
    });
    p.loaded();
    // the metadata endpoint as observed: a restricted video without its own access value answers payload code 8
    const fetch0 = p.s.fetch;
    p.s.fetch = async (raw, options = {}) => {
      if (!/^https:\/\/(?:vk\.ru|vk\.com|vkvideo\.ru)\/al_video\.php\?act=show$/.test(raw)) return fetch0(raw, options);
      const form = new URLSearchParams(options.body); p.calls.push({ url: raw, method: 'POST', context: options.__document ? 'document' : 'worker' }); (p.vkRequests ||= []).push({ url: raw, options, form });
      if (p.vkWorkerRefuses && !options.__document) return Response.json({ payload: ['8', []] });
      const want = p.lists[form.get('video')];
      if (want !== undefined && form.get('list') !== want) return Response.json({ payload: ['8', ['"restricted"', 'false', '""']] });
      return Response.json(p.vkMetadata[form.get('video')] || { payload: [0, []] });
    };
    if (capture) p.w.eval(code('content/content_context_target.js'));
    let pressAt = 500;
    // a real right-click: the browser's hit node inside the root (composed events), then the menu item as Chrome reports it (PROGRAMMATIC dispatch of the worker's handler)
    p.press = (x, y, trusted = true, { phases = ['mousedown', 'contextmenu'] } = {}) => {
      let target = p.d.elementFromPoint(x, y);
      for (let i = 0; i < 4 && target && target.shadowRoot; i++) { const inner = target.shadowRoot.elementFromPoint(x, y); if (!inner) break; target = inner; }
      for (const type of phases) {
        const e = new p.w.MouseEvent(type, { bubbles: true, cancelable: true, composed: true, button: 2, clientX: x, clientY: y });
        Object.defineProperty(e, 'timeStamp', { value: ++pressAt }); if (type === 'contextmenu') Object.defineProperty(e, 'pointerType', { value: 'mouse' });
        e.testTrusted = trusted; target.dispatchEvent(e);
      }
      return target;
    };
    p.menu = (info = {}) => p.s.onContextMenuClicked({ menuItemId: 'save-image-item', frameId: 0, pageUrl: p.w.location.href, srcUrl: 'blob:https://vk.ru/00aaaa-bbbb', mediaType: 'video', ...info }, { id: 1, url: p.w.location.href });
    p.at = (n = 0) => { const r = p.rects.get(p.$(`c${n}host0`) || p.$(`c${n}i`)); return [r.left + r.width / 2, r.top + r.height / 2]; };
    p.forms = () => (p.vkRequests || []).map((r) => [r.form.get('video'), r.form.get('list')]);
    p.refusedQuietly = async () => { await p.idle(120); assert.deepEqual(p.exported(), []); assert.equal((p.vkRequests || []).length, 0, 'no metadata request'); assert.equal(p.bg.downloadedCalls.length, 0, 'no queued download'); };
    return p;
  }

  await test('captured shape after Play: Download appears over the open-shadow player and saves that video with the selected link\'s exact access value', async () => {
    const p = vkCaptured([{ requireList: LIST }]);
    await p.hover(...p.at()); assert(p.buttons(), 'the control over the playing player');
    assert(!p.host().getRootNode().host, 'the control lives in the document tree, not inside the player root');
    const b = p.box(); await p.hover(b.left + b.width / 2, b.top + b.height / 2); assert(p.buttons(), 'the control stays while the pointer moves onto it');
    p.click(p.buttons().one); await p.settle(1);
    assert.deepEqual(p.exported(), [prog(VID)]); assert.deepEqual(p.forms(), [[VID, LIST]]);
    assert(!p.calls.some((c) => c.url.startsWith('blob:') || /m3u8/.test(c.url)));
  });
  await test('captured shape before Play (visible poster) sends the same video and access value', async () => {
    const p = vkCaptured([{ playing: false, requireList: LIST }]);
    await p.hover(...p.at()); p.click(p.buttons().one); await p.settle(1);
    assert.deepEqual(p.exported(), [prog(VID)]); assert.deepEqual(p.forms(), [[VID, LIST]]);
  });
  await test('browser menu after Play on the player\'s control layer resolves the same video and access value as the inline Download', async () => {
    const p = vkCaptured([{ requireList: LIST }]);
    const pressed = p.press(...p.at()); assert.equal(pressed.className, 'keyboard-controls', 'the real hit node inside the root');
    await p.menu(); await p.settle(1);
    await p.hover(...p.at()); p.click(p.buttons().one); await p.idle(150);
    assert.deepEqual(p.forms(), [[VID, LIST], [VID, LIST]], 'menu and inline: identical video and access value');
    assert(p.exported().length >= 1 && p.exported().every((u) => u === prog(VID)));
  });
  await test('metadata: refused (code 8) without the access value, saved with it; a link without one still saves a video that needs none', async () => {
    const without = vkCaptured([{ link: `/video${VID}`, requireList: LIST }]);
    await without.hover(...without.at()); without.click(without.buttons().one); await without.idle(150);
    assert.deepEqual(without.forms(), [[VID, null]]); assert.deepEqual(without.exported(), []); assert(without.failures.some((f) => f.code === 'UNSUPPORTED_SOURCE'));
    const group = vkCaptured([{ id: GROUP, link: `/video${GROUP}` }]);
    await group.hover(...group.at()); group.click(group.buttons().one); await group.settle(1);
    assert.deepEqual(group.forms(), [[GROUP, null]]); assert.deepEqual(group.exported(), [prog(GROUP)]);
  });
  await test('malformed, oversized, duplicate and conflicting access values are refused before any metadata request', async () => {
    for (const link of [`/video${VID}?list=${LIST.slice(0, -1)}!`, `/video${VID}?list=${'a'.repeat(33)}`, `/video${VID}?list=abc`, `/video${VID}?list=${LIST}&list=${LIST}`, `/video${VID}?list=${LIST}&list=aaaaaaaa11`]) {
      const p = vkCaptured([{ link }]);
      await p.hover(...p.at()); if (p.buttons()) p.click(p.buttons().one);
      await p.refusedQuietly();
    }
    // two declaring links of the same video that disagree on the access value: no identity
    const two = vkCaptured([{ extra: `<a href="/video${VID}?list=aaaaaaaa11" style="display:none">x</a>` }]);
    await two.hover(...two.at()); assert.equal(two.host(), null);
    two.press(...two.at()); await two.menu(); await two.refusedQuietly();
  });
  await test('a declaring link changed after the gesture (or after the control was shown) is refused with no request', async () => {
    const m = vkCaptured([{ requireList: LIST }]);
    m.press(...m.at()); m.$('c0a').setAttribute('href', `/video${VID}?list=aaaaaaaa11`); await m.menu(); await m.refusedQuietly();
    const i = vkCaptured([{ requireList: LIST }]);
    await i.hover(...i.at()); const b = i.buttons().one; i.$('c0a').setAttribute('href', `/video${VID}?list=aaaaaaaa11`); i.click(b); await i.refusedQuietly();
  });
  await test('minus-sign ownership: the identity comes from the declaring link, never from #video_box_wrap-*', async () => {
    const p = vkCaptured([{ id: GROUP, link: `/video${GROUP}` }]);
    assert.equal(p.d.querySelector('.video_box_wrap').id, 'video_box_wrap-67991642_456310972', 'the captured id loses the minus sign');
    p.press(...p.at()); await p.menu(); await p.settle(1);
    assert.deepEqual(p.forms(), [[GROUP, null]]);
    const bare = vkCaptured([{ id: GROUP, noLink: true }]);
    await bare.hover(...bare.at()); assert.equal(bare.host(), null, 'a player whose only id is the box id gets no control');
    bare.press(...bare.at()); await bare.menu(); await bare.refusedQuietly();
  });
  await test('ambiguity: two video identities, two players in one attachment, a repost or a comment player give no control and the menu refuses', async () => {
    const cases = {
      identities: { extra: `<div data-video="${VID2}"></div>` },
      players: { players: 2 },
      repost: { nesting: '1' },
      nested: { nestedPost: true },
      comment: { extra: '<div data-post-id="-74438291_1725574_99"></div>', comment: true }
    };
    for (const [name, o] of Object.entries(cases)) {
      const p = vkCaptured([o]);
      // markers on the player's own wrapper (not around the declaring link): the player itself sits in a reply / in a post nested in this one
      if (o.comment) p.$('c0iw0').setAttribute('data-reply', '-74438291_1725574_7');
      if (o.nestedPost) p.$('c0iw0').setAttribute('data-copy', 'wall-111_222');
      await p.hover(...p.at()); assert.equal(p.host(), null, name);
      p.press(...p.at()); await p.menu(); await p.refusedQuietly();
    }
  });
  await test('a player host moved into another wrapper after the control was shown is refused on click (the frozen composed chain)', async () => {
    const p = vkCaptured([{}]);
    await p.hover(...p.at()); const b = p.buttons().one;
    const w = p.d.createElement('div'); p.$('c0iw0').firstElementChild.before(w); w.append(p.$('c0iw0').querySelector('.video_box_wrap'));
    p.click(b); await p.refusedQuietly(); // refused at the content gate (TARGET_CHANGED): no worker message at all
  });
  await test('cover, host relocation, source change and a recycled player refuse the menu with nothing queued', async () => {
    const cover = vkCaptured([{}]); const dlg = cover.d.createElement('div'); dlg.setAttribute('role', 'dialog'); cover.d.body.append(dlg); cover.place(dlg, 0, 0, 1400, 2400, 9);
    await cover.hover(...cover.at()); assert.equal(cover.host(), null, 'no control under a covering dialog');
    cover.press(...cover.at()); await cover.menu(); await cover.refusedQuietly();
    const changes = {
      relocated: (p) => p.$('c0t').append(p.$('c0vkp0')),
      wrapper: (p) => { const w = p.d.createElement('div'); p.$('c0iw0').firstElementChild.before(w); w.append(p.$('c0iw0').querySelector('.video_box_wrap')); },
      source: (p) => p.$('c0host0').shadowRoot.querySelector('video').setAttribute('src', 'blob:https://vk.ru/recycled'),
      recycled: (p) => { const r = p.$('c0host0').shadowRoot, v = r.querySelector('video'), n = v.cloneNode(); Object.defineProperty(n, 'currentSrc', { get() { return this.getAttribute('src') || ''; } }); v.replaceWith(n); }
    };
    for (const [name, change] of Object.entries(changes)) {
      const p = vkCaptured([{}]);
      p.press(...p.at()); change(p); await p.menu(); await p.refusedQuietly();
      assert(p.failures.length >= 1, name + ' is refused visibly');
    }
  });

  // ---- VK-VIDEO-04-R1: review findings (synthetic shapes derived from source review, not observed on VK) ----
  await test('R1: a declaring link that wraps the player itself sends its exact access value; malformed and duplicate values refuse before any request; a bare link is unchanged', async () => {
    const i = vkCaptured([{ wrap: true, requireList: LIST }]);
    await i.hover(...i.at()); i.click(i.buttons().one); await i.settle(1);
    assert.deepEqual(i.forms(), [[VID, LIST]]); assert.deepEqual(i.exported(), [prog(VID)]);
    const m = vkCaptured([{ wrap: true, requireList: LIST }]);
    m.press(...m.at()); await m.menu(); await m.settle(1);
    assert.deepEqual(m.forms(), [[VID, LIST]]); assert.deepEqual(m.exported(), [prog(VID)]);
    for (const link of [`/video${VID}?list=abc`, `/video${VID}?list=${LIST}&list=${LIST}`]) {
      const p = vkCaptured([{ wrap: true, link }]);
      await p.hover(...p.at()); assert(p.buttons(), link); p.click(p.buttons().one); await p.refusedQuietly();
      const q = vkCaptured([{ wrap: true, link }]); q.press(...q.at()); await q.menu(); await q.refusedQuietly();
    }
    const bare = vkCaptured([{ wrap: true, id: GROUP, link: `/video${GROUP}` }]);
    await bare.hover(...bare.at()); bare.click(bare.buttons().one); await bare.settle(1);
    assert.deepEqual(bare.forms(), [[GROUP, null]]); assert.deepEqual(bare.exported(), [prog(GROUP)]);
  });
  await test('R1: a dialog above the video in the player root, pressed inside the dialog\'s own root, refuses inline and menu; the player inside its own dialog still saves', async () => {
    const cover = (p) => {
      const d = p.d.createElement('div'), box = p.rects.get(p.$('c0host0')); d.setAttribute('role', 'dialog'); p.$('c0host0').shadowRoot.append(d);
      d.attachShadow({ mode: 'open' }).innerHTML = '<div class="consent-layer"></div>';
      for (const el of [d, d.shadowRoot.firstElementChild]) p.place(el, box.left, box.top, box.width, box.height);
    };
    const i = vkCaptured([{ requireList: LIST }]); cover(i);
    await i.hover(...i.at()); assert.equal(i.host(), null, 'no control over the covered video');
    const m = vkCaptured([{ requireList: LIST }]); cover(m);
    assert.equal(m.press(...m.at()).className, 'consent-layer', 'the pressed node is inside the dialog\'s own root'); await m.menu(); await m.refusedQuietly();
    const own = vkCaptured([{ requireList: LIST }]); own.$('c0vkp0').setAttribute('role', 'dialog');
    own.press(...own.at()); await own.menu(); await own.settle(1);
    await own.hover(...own.at()); own.click(own.buttons().one); await own.idle(150);
    assert.deepEqual(own.forms(), [[VID, LIST], [VID, LIST]], 'menu and inline inside the player\'s own dialog');
  });


  // VK-VIDEO-05: source-derived regressions; real post playback acceptance is separate.
  await test('VK05: a nearer player data-video declaration retains its own sibling link access context before and after Play', async () => {
    for (const playing of [false, true]) {
      const p = vkCaptured([{ playing, requireList: LIST }]);
      if (playing) p.$('c0iw0').setAttribute('data-video', VID);
      await p.hover(...p.at()); assert(p.buttons(), 'selected control'); p.click(p.buttons().one);
      await p.idle(120);
      assert.deepEqual(p.forms(), [[VID, LIST]], 'the nearer identity must not discard the selected access-bearing link');
      await p.settle(1); assert.deepEqual(p.exported(), [prog(VID)]);
    }
    const invalid = vkCaptured([{ link: `/video${VID}?list=abc` }]); invalid.$('c0iw0').setAttribute('data-video', VID);
    await invalid.hover(...invalid.at()); assert(invalid.buttons()); invalid.click(invalid.buttons().one); await invalid.refusedQuietly();
    const conflicting = vkCaptured([{ extra: `<a href="/video${VID}?list=aaaaaaaa11" style="display:none">x</a>` }]); conflicting.$('c0iw0').setAttribute('data-video', VID);
    await conflicting.hover(...conflicting.at()); assert.equal(conflicting.host(), null, 'conflicting access contexts do not fall back to a bare route');
    for (const extra of [`<a href="/video${VID2}" style="display:none">other</a>`, '']) {
      const ambiguous = vkCaptured([{ players: extra ? 1 : 2, extra }]); ambiguous.$('c0iw0').setAttribute('data-video', VID);
      await ambiguous.hover(...ambiguous.at()); assert.equal(ambiguous.host(), null, 'a wider ambiguous access-bearing attachment cannot be discarded in favor of a bare route');
      ambiguous.press(...ambiguous.at()); await ambiguous.menu(); await ambiguous.refusedQuietly();
    }
  });
  await test('VK05: an identity-bearing shadow host proves its own playing video, using declared progressive metadata rather than the player manifest', async () => {
    const p = vkCaptured([{ requireList: LIST }]); p.$('c0host0').setAttribute('data-video', VID);
    p.$('c0host0').shadowRoot.querySelector('video').setAttribute('src', `https://vk51-2.vkuser.net/player/selected.m3u8?token=${SIG}`);
    await p.hover(...p.at()); assert(p.buttons(), 'host-owned root must count its own video'); p.click(p.buttons().one);
    await p.settle(1); assert.deepEqual(p.forms(), [[VID, LIST]]); assert.deepEqual(p.exported(), [prog(VID)]);
    assert(!p.calls.some(c => c.url.includes('/player/selected.m3u8')), 'no manifest download or reconstruction');
  });
  await test('VK05: browser linkUrl on a shadow player must match its actual composed ancestor link, not a stale or foreign link', async () => {
    const good = vkCaptured([{ wrap: true, requireList: LIST }]);
    good.press(...good.at()); await good.menu({ linkUrl: good.$('c0a').href }); await good.idle(120);
    assert.deepEqual(good.forms(), [[VID, LIST]], 'the browser-reported enclosing link is retained across its shadow boundary'); await good.settle(1);
    assert.deepEqual(good.exported(), [prog(VID)]);
    const foreign = vkCaptured([{ wrap: true, requireList: LIST }]); foreign.press(...foreign.at()); await foreign.menu({ linkUrl: `https://vk.ru/video${VID2}?list=${LIST}` }); await foreign.refusedQuietly();
  });


  // VK06: actual native comparison: extension-origin receives payload['8']; same-page ISOLATED fetch receives the matching player.
  await test('VK06: selected metadata uses the pinned document origin when the extension-origin request is refused', async () => {
    for (const link of [`/video${VID}?list=${LIST}`, `https://vk.com/video${VID}?list=${LIST}`]) {
      const p = vkCaptured([{ playing: false, link }]); p.vkWorkerRefuses = true;
      await p.hover(...p.at()); p.click(p.buttons().one); await p.settle(1);
      assert.deepEqual(p.exported(), [prog(VID)]);
      const metadata = p.calls.filter(c => /al_video\.php/.test(c.url));
      assert(metadata.length === 1 && metadata[0].context === 'document', 'no extension-origin fallback request');
      assert.equal(metadata[0].url, 'https://vk.ru/al_video.php?act=show', 'the current page origin, even for an alternate VK declaring link');
      const call = p.executions.find(c => c.func.name === 'fetchVkVideoMetadataInDocument');
      assert(call && call.world === 'ISOLATED' && call.target.documentIds.join() === 'doc-1' && !call.target.allFrames, 'only the proven document in the isolated world');
    }
  });
  await test('VK06: document replacement or same-document navigation cannot turn the metadata request into a different page request', async () => {
    for (const change of ['document', 'navigation']) {
      const p = vkCaptured([{ playing: false }]), original = p.s.chrome.scripting.executeScript;
      p.s.chrome.scripting.executeScript = async call => {
        if (call.func.name === 'fetchVkVideoMetadataInDocument') {
          if (change === 'document') p.documentId = 'replacement';
          else p.w.history.pushState({}, '', '/wall-1_2');
        }
        return original(call);
      };
      await p.hover(...p.at()); p.click(p.buttons().one); await p.idle(150);
      assert.equal((p.vkRequests || []).length, 0, change); assert.deepEqual(p.exported(), []); assert(p.failures.length);
    }
  });


  await test('VK06: document metadata cancels oversized bodies, rejects non-readable responses and never follows a changed page', async () => {
    const p = vkCaptured([{ playing: false }]), run = () => p.w.eval('(' + p.s.fetchVkVideoMetadataInDocument + ')')(p.w.location.href, VID, LIST);
    let cancelled = 0, reads = 0;
    p.w.fetch = async () => ({ ok: true, headers: new Headers({ 'content-length': String(2 * 1024 * 1024 + 1) }), body: { getReader() { throw new Error('oversized header must not be read'); }, async cancel() { cancelled++; } } });
    assert.equal((await run()).error, 'NETWORK_ERROR'); assert.equal(cancelled, 1);
    p.w.fetch = async () => ({ ok: true, headers: new Headers(), body: { getReader: () => ({ async read() { reads++; return { done: false, value: new Uint8Array(65536) }; }, async cancel() { cancelled++; } }) } });
    assert.equal((await run()).error, 'NETWORK_ERROR'); assert.equal(reads, 33); assert.equal(cancelled, 2, 'bounded stream is cancelled, not drained');
    p.w.fetch = async () => ({ ok: true, headers: new Headers(), body: null, arrayBuffer() { throw new Error('no unbounded fallback'); } });
    assert.equal((await run()).error, 'NETWORK_ERROR');
    p.w.fetch = async () => { p.w.history.pushState({}, '', '/wall-1_2'); return Response.json(meta(VID)); };
    const href = p.w.location.href;
    assert.equal((await p.w.eval('(' + p.s.fetchVkVideoMetadataInDocument + ')')(href, VID, LIST)).error, 'NO_MEDIA');
  });
  await test('VK06: VK string denial codes remain visible and malformed JSON payload codes fail without exposing access context', async () => {
    for (const payloadCode of ['8', { toString: null }]) {
      const p = vkCaptured([{ playing: false }]); p.vkMetadata[VID] = { payload: [payloadCode, []] };
      await p.hover(...p.at()); p.click(p.buttons().one); await p.idle(150);
      assert.deepEqual(p.exported(), []); assert(p.failures.some(f => f.code === 'UNSUPPORTED_SOURCE'));
      const line = p.logs.find(line => line.includes('PLAYER_PARAMS'));
      assert(line && line.includes(typeof payloadCode === 'string' ? '"count":8' : '"count":-1'));
      assert(!line.includes(LIST) && !line.includes(SIG));
    }
  });


  await test('VK06: the native opened shadow player retains its exact page access context and refuses a second light-DOM player', async () => {
    const make = () => { const p = vkCaptured([{ noLink: true, requireList: LIST }]); p.$('c0').removeAttribute('data-post-id'); p.w.history.replaceState({}, '', `/video${VID}?list=${LIST}`); return p; };
    const p = make(); await p.hover(...p.at()); assert(p.buttons(), 'one real-shaped shadow player on its own video page');
    p.click(p.buttons().one); await p.settle(1); assert.deepEqual(p.forms(), [[VID, LIST]]); assert.deepEqual(p.exported(), [prog(VID)]);
    const two = make(), extra = two.d.createElement('video'); extra.src = 'blob:https://vk.ru/other'; two.d.body.append(extra); two.place(extra, 900, 500, 200, 200);
    await two.hover(...two.at()); assert.equal(two.host(), null, 'light-DOM count must not hide the selected shadow video and admit ambiguity');
    two.press(...two.at()); await two.menu(); await two.refusedQuietly();
    for (const mode of ['repost', 'ambiguous']) {
      const rejected = vkCaptured([{ id: VID2, nesting: mode === 'repost' ? '1' : '0' }]);
      if (mode === 'ambiguous') rejected.$('c0').setAttribute('data-post', '-1_2');
      rejected.w.history.replaceState({}, '', `/video${VID}?list=${LIST}`);
      await rejected.hover(...rejected.at()); assert.equal(rejected.host(), null, 'a rejected owner is not an ownerless page player: ' + mode);
      rejected.press(...rejected.at()); await rejected.menu(); await rejected.refusedQuietly();
    }
  });


  // VK07: sanitized signed-in discovery (Desktop/cloude.md); dimensions/hit testing remain synthetic.
  function emptyAd(p) {
    const ad = p.d.createElement('div'); ad.className = 'ads-container hidden';
    ad.innerHTML = '<div data-testid="ad-container"><video></video></div>';
    p.$('c0host0').shadowRoot.querySelector('.keyboard-controls').append(ad);
    return ad.querySelector('video'); // hidden ad markup participates in identity, not the hit stack
  }
  await test('VK07: an empty ad video does not hide the selected playing video or change its saved identity', async () => {
    const p = vkCaptured([{ id: GROUP, link: `/video${GROUP}` }]); emptyAd(p);
    await p.hover(...p.at()); assert(p.buttons(), 'the real playing video remains selectable beside an empty ad');
    p.click(p.buttons().one); await p.settle(1);
    assert.deepEqual(p.forms(), [[GROUP, null]]); assert.deepEqual(p.exported(), [prog(GROUP)]);
  });
  await test('VK07: ad videos with any declared or current source still refuse ambiguous inline and menu selections', async () => {
    for (const source of ['src', 'currentSrc', 'source', 'srcObject']) {
      const p = vkCaptured([{}]), ad = emptyAd(p);
      if (source === 'src') ad.src = 'blob:https://vk.ru/ad';
      if (source === 'currentSrc') Object.defineProperty(ad, 'currentSrc', { get: () => 'blob:https://vk.ru/ad' });
      if (source === 'source') ad.innerHTML = '<source src="https://vkvd1.okcdn.ru/ad.mp4">';
      if (source === 'srcObject') ad.srcObject = {};
      await p.hover(...p.at()); assert.equal(p.host(), null, 'a source-bearing second player remains ambiguous: ' + source);
      p.press(...p.at()); await p.menu(); await p.refusedQuietly();
    }
  });
  await test('VK07: a sourced ad cannot inherit the attachment identity while the main video is empty', async () => {
    const p = vkCaptured([{}]), shadow = p.$('c0host0').shadowRoot, main = shadow.querySelector('.player-media'), ad = emptyAd(p);
    main.removeAttribute('src'); ad.src = 'blob:https://vk.ru/ad';
    ad.parentElement.parentElement.classList.remove('hidden');
    for (let el = ad; el && el !== shadow; el = el.parentNode) if (el.nodeType === 1) p.place(el, 100, 100, 600, 340);
    await p.hover(...p.at()); assert.equal(p.host(), null, 'the uninitialized main player still blocks the ad from borrowing its identity');
    p.press(...p.at()); await p.menu({ srcUrl: ad.src }); await p.refusedQuietly();
  });
  await test('VK07: an uninitialized non-ad video still blocks selection of a sourced player', async () => {
    const p = vkCaptured([{}]), extra = p.d.createElement('video');
    p.$('c0host0').shadowRoot.querySelector('.video-container').append(extra);
    await p.hover(...p.at()); assert.equal(p.host(), null, 'source absence alone must not bypass the unique-player guard');
    p.press(...p.at()); await p.menu(); await p.refusedQuietly();
  });
  await test('VK07: an empty ad acquiring a source invalidates an already shown download button', async () => {
    const p = vkCaptured([{}]); await p.hover(...p.at()); const button = p.buttons().one;
    const ad = emptyAd(p); ad.src = 'blob:https://vk.ru/ad';
    p.click(button); await p.refusedQuietly();
  });
  await test('VK07: the same attachment returns after poster-to-shadow-player replacement without another pointer move', async () => {
    const p = vkCaptured([{ playing: false }]); await p.hover(...p.at()); assert(p.buttons());
    const next = p.d.createElement('div'); next.innerHTML = capturedPost(0, {});
    const player = next.querySelector('[data-testid="inline_video_wrap"]');
    p.$('c0a').style.display = 'none';
    for (const id of ['c0a', 'c0i']) p.place(p.$(id), 0, 0, 0, 0);
    p.$('c0wrap').append(player);
    for (const el of [player, ...player.querySelectorAll('*')]) p.place(el, 100, 100, 600, 340);
    const shadow = p.$('c0host0').attachShadow({ mode: 'open' });
    shadow.innerHTML = '<div class="video-container"><video class="player-media" src="blob:https://vk.ru/00aaaa-bbbb"></video></div><div class="keyboard-controls"></div>';
    for (const el of shadow.querySelectorAll('*')) p.place(el, 100, 100, 600, 340);
    await sleep(650);
    assert(p.buttons(), 'replacement player restores its button at the resting pointer');
    p.click(p.buttons().one); await p.settle(1); assert.deepEqual(p.exported(), [prog(VID)]);
  });


  const cursorHint = (p, frameId = 0) => {
    const previous = p.senderOverride;
    p.senderOverride = frameId ? { frameId, documentId: 'hint-frame' } : null;
    p.w.chrome.runtime.sendMessage({ action: 'CONTEXT_TARGET_STATE', source: 'pointer', phase: 'rest', selectable: false, linkHref: null, media: null });
    p.senderOverride = previous;
  };
  await test('VK11: cursor resets and child-frame hints cannot discard a proven VK menu selection', async () => {
    for (const playing of [false, true]) for (const frame of [0, 1520]) {
      const p = vkCaptured([{ playing }]); p.press(...p.at(), true, { phases: ['mousedown'] });
      assert.equal((p.vkRequests || []).length, 0, 'arming a menu never resolves or downloads');
      p.s.resetContextTargetHint(); cursorHint(p, frame);
      assert(vm.runInContext('menuClick.ended', p.s), 'reproduce the generic ENDED state from the user journal');
      await p.menu(playing ? {} : { srcUrl: poster(0), mediaType: 'image', linkUrl: `https://vk.ru/video${VID}?list=${LIST}` });
      await p.settle(1); assert.deepEqual(p.exported(), [prog(VID)]);
      await p.menu(); await p.idle(); assert.equal(p.exported().length, 1, 'one selection remains one-shot');
    }
  });
  await test('VK11: a cursor update while owner proof is delivered does not cancel the selected download', async () => {
    const p = vkCaptured([{}]); p.press(...p.at());
    p.beforeAsk = m => { if (m.action === 'VK_MENU_VIDEO') cursorHint(p, 1520); };
    await p.menu(); await p.settle(1); assert.deepEqual(p.exported(), [prog(VID)]);
  });
  await test('VK11: inline and native menu resolve the same file and access context after generic hint reset', async () => {
    const p = vkCaptured([{ requireList: LIST }]); p.press(...p.at()); p.s.resetContextTargetHint(); cursorHint(p, 1520);
    await p.menu(); await p.settle(1); await p.hover(...p.at()); p.click(p.buttons().one); await p.settle(2);
    assert.deepEqual(p.forms(), [[VID, LIST], [VID, LIST]]); assert.deepEqual(p.exported(), [prog(VID), prog(VID)]);
  });
  await test('VK11: malformed or foreign menu captures cannot replace a valid selected gesture', async () => {
    const p = vkCaptured([{}]); p.press(...p.at());
    for (const [msg, sender] of [
      [{ selected: true }, null], [{ selected: 'yes', gestureAt: 999 }, null],
      [{ selected: true, gestureAt: 999 }, { frameId: 2 }],
      [{ selected: true, gestureAt: 999 }, { id: 'other-extension' }],
      [{ selected: true, gestureAt: 999 }, { tab: { id: 1, active: false } }]
    ]) { p.senderOverride = sender; p.w.chrome.runtime.sendMessage({ action: 'VK_MENU_CAPTURE', ...msg }); }
    p.senderOverride = null; cursorHint(p, 1520); await p.menu(); await p.settle(1);
    assert.deepEqual(p.exported(), [prog(VID)]);
  });

  await test('VK10: a trusted right-press saves before and after Play when no contextmenu reaches VK, with or without generic capture', async () => {
    for (const capture of [false, true]) for (const playing of [false, true]) {
      const p = vkCaptured([{ playing }], { capture });
      const info = playing ? {} : { srcUrl: poster(0), mediaType: 'image', linkUrl: `https://vk.ru/video${VID}?list=${LIST}` };
      for (let i = 1; i <= 2; i++) {
        p.press(...p.at(), true, { phases: ['mousedown'] });
        await sleep(200); await p.menu(info); await p.settle(i);
      }
      assert.deepEqual(p.exported(), [prog(VID), prog(VID)]);
    }
  });
  await test('VK10: a pending rest hint cannot end a real menu gesture whose generic shadow owner exceeds its capture bound', async () => {
    const p = vkCaptured([{}]); let node = p.$('c0');
    for (let i = 0; i < 30; i++) {
      const outer = p.d.createElement('div'); node.parentNode.insertBefore(outer, node); outer.append(node); p.place(outer, 0, 0, 1400, 2400); node = outer;
    }
    const [x, y] = p.at(), move = new p.w.MouseEvent('pointermove', { bubbles: true, clientX: x, clientY: y }); move.testTrusted = true; p.d.dispatchEvent(move);
    await sleep(20); p.press(x, y, true, { phases: ['mousedown'] });
    assert.equal(p.w.__imageSaverContextTarget, null, 'generic bounded shadow capture cannot represent this owner');
    assert(p.sent.some(m => m.action === 'VK_MENU_CAPTURE' && m.selected === true), 'VK captured and reported its proven right-press');
    await sleep(350); assert.equal(vm.runInContext('menuClick?.ended === true', p.s), false, 'pending generic rest must not end the native gesture');
    await p.menu(); await p.settle(1); assert.deepEqual(p.exported(), [prog(VID)]);
  });
  await test('VK10: right-press capture still refuses synthetic input and a changed selected owner', async () => {
    for (const changed of [false, true]) {
      const p = vkCaptured([{}], { capture: false }); p.press(...p.at(), changed, { phases: ['mousedown'] });
      if (changed) p.$('c0').setAttribute('data-post-id', '-999_999');
      await p.menu(); await p.refusedQuietly();
    }
  });
  await test('VK10: contextmenu after a right-press cannot replace that gesture with a neighboring post', async () => {
    const p = vkCaptured([{}, { id: GROUP, link: `/video${GROUP}` }]);
    p.press(...p.at(0), true, { phases: ['mousedown'] });
    p.press(...p.at(1), true, { phases: ['contextmenu'] });
    await p.menu({ srcUrl: 'blob:https://vk.ru/10aaaa-bbbb' }); await p.refusedQuietly();
  });

  await test('VK09: two fresh provider-only right-clicks establish distinct usable gestures', async () => {
    const p = vkCaptured([{}], { capture: false });
    for (let i = 1; i <= 2; i++) {
      p.press(...p.at()); await p.menu(); await p.settle(i);
    }
    assert.deepEqual(p.exported(), [prog(VID), prog(VID)]);
  });
  await test('VK09: hovering the owned button keeps the proven player when native layers omit its media from hit testing', async () => {
    const p = vkCaptured([{}]); await p.hover(...p.at());
    const host = p.host(), b = p.box(), stack = p.d.elementsFromPoint;
    p.d.elementsFromPoint = (x, y) => [host, ...stack(x, y).filter(el => el !== host && el !== p.$('c0host0'))];
    await p.hover(b.left + b.width / 2, b.top + b.height / 2);
    assert.equal(p.host(), host, 'the same button remains under the pointer');
    p.click(p.buttons().one); await p.settle(1); assert.deepEqual(p.exported(), [prog(VID)]);
  });
  await test('VK09: own-button hover never retains a recycled player or reaches through a foreign overlay', async () => {
    for (const changed of [true, false]) {
      const p = vkCaptured([{}]); await p.hover(...p.at()); const host = p.host(), b = p.box();
      if (changed) p.$('c0').setAttribute('data-post-id', '-999_999');
      const overlay = p.d.createElement('div'); overlay.setAttribute('role', 'dialog'); p.d.body.append(overlay);
      p.d.elementsFromPoint = () => changed ? [host] : [overlay, host];
      await p.hover(b.left + b.width / 2, b.top + b.height / 2); assert.equal(p.host(), null);
      await p.refusedQuietly();
    }
  });
  await test('VK09: provider-owned trusted menu works without generic capture before and after Play and coalesces duplicate notifications', async () => {
    for (const capture of [false, true]) for (const playing of [false, true]) {
      const p = vkCaptured([{ playing }], { capture }); p.press(...p.at());
      await p.menu(playing ? {} : { srcUrl: poster(0), mediaType: 'image', linkUrl: `https://vk.ru/video${VID}?list=${LIST}` });
      await p.settle(1); assert.deepEqual(p.exported(), [prog(VID)]);
      await p.menu(); await p.idle(); assert.equal(p.exported().length, 1, 'one answer per gesture');
    }
  });
  await test('VK09: provider-only menu refuses synthetic gestures, changed owner and a later nonvideo gesture', async () => {
    for (const mode of ['synthetic', 'changed', 'later']) {
      const p = vkCaptured([{}], { capture: false }); p.press(...p.at(), mode !== 'synthetic');
      if (mode === 'changed') p.$('c0').setAttribute('data-post-id', '-999_999');
      if (mode === 'later') p.press(5, 5);
      await p.menu(); await p.refusedQuietly();
    }
  });

  // VK08: a hit-testable empty ad is a model of the journal's missing-video candidate, not captured Flowers Media CSS.
  function hitAd(p) {
    const ad = emptyAd(p), box = p.rects.get(p.$('c0host0'));
    for (let el = ad; el && el !== p.$('c0host0').shadowRoot; el = el.parentNode) {
      if (el.nodeType === 1) p.place(el, box.left, box.top, box.width, box.height);
    }
    return ad;
  }
  await test('VK08: the inert empty ad hit surface does not hide its uniquely proven main player', async () => {
    const p = vkCaptured([{ id: GROUP, link: `/video${GROUP}` }]); hitAd(p);
    await p.hover(...p.at()); assert(p.buttons(), 'a hit on the inert ad must still select the proven main player');
    p.click(p.buttons().one); await p.settle(1);
    assert.deepEqual(p.forms(), [[GROUP, null]]); assert.deepEqual(p.exported(), [prog(GROUP)]);
  });
  await test('VK08: native menu on the same inert ad surface proves and saves the main attachment', async () => {
    const p = vkCaptured([{}]), ad = hitAd(p);
    assert.equal(p.press(...p.at()), ad, 'the true right-click target is the empty ad video');
    await p.menu({ srcUrl: '', mediaType: 'video' }); await p.settle(1);
    assert.deepEqual(p.forms(), [[VID, LIST]]); assert.deepEqual(p.exported(), [prog(VID)]);
  });
  await test('VK08: an inert ad inside a foreign dialog cannot select the player outside that dialog', async () => {
    const p = vkCaptured([{}]), ad = hitAd(p), dialog = p.d.createElement('div');
    dialog.setAttribute('role', 'dialog'); ad.parentElement.append(dialog); dialog.append(ad);
    p.place(dialog, 100, 100, 600, 340);
    await p.hover(...p.at()); assert.equal(p.host(), null);
    p.press(...p.at()); await p.menu({ srcUrl: '', mediaType: 'video' }); await p.refusedQuietly();
  });
  await test('VK08: an ad gaining a source after the menu gesture refuses without borrowing the main identity', async () => {
    const p = vkCaptured([{}]), ad = hitAd(p);
    p.press(...p.at()); ad.src = 'blob:https://vk.ru/ad';
    await p.menu({ srcUrl: '', mediaType: 'video' }); await p.refusedQuietly();
  });
  await test('VK08: a source-bearing ad or an empty ordinary overlay video still blocks main-player selection', async () => {
    for (const kind of ['sourced', 'ordinary', 'twoPlayers']) {
      const p = vkCaptured([{ players: kind === 'twoPlayers' ? 2 : 1 }]), ad = hitAd(p);
      if (kind === 'sourced') ad.src = 'blob:https://vk.ru/ad';
      if (kind === 'ordinary') ad.parentElement.removeAttribute('data-testid');
      await p.hover(...p.at()); assert.equal(p.host(), null, kind);
      p.press(...p.at()); await p.menu({ srcUrl: '', mediaType: 'video' }); await p.refusedQuietly();
    }
  });

  // ---- VKVIDEO-CONTEXT-01: the standalone VK Video page (vkvideo.ru/video-OID_VID), browser menu only ----
  // Signed-in discovery 2026-10-18 (local-notes/checks/vkvideo-context01): no post identity, no data-video and no /video link for the selected video; the right-press hits
  // video.player-media inside .keyboard-controls in vk-video-player's open root, beside an empty ad <video> in .ads-container.hidden; the page's own
  // /al_video.php?act=show answers payload 0 with matching oid/vid and url144..url1080. Layout, identities and signed addresses here are synthetic.
  const STANDALONE = `https://vkvideo.ru/video${GROUP}`;
  function standalone() {
    const p = vkCaptured([{ id: GROUP, noLink: true }], { url: STANDALONE }), root = p.$('c0host0').shadowRoot, box = p.rects.get(p.$('c0host0'));
    p.$('c0').removeAttribute('data-post-id');
    root.innerHTML = '<div class="keyboard-controls"><div class="video-wrapper"><div class="video-container"><video class="player-media" src="blob:https://vk.ru/00aaaa-bbbb"></video></div></div></div>';
    for (const el of root.querySelectorAll('*')) p.place(el, box.left, box.top, box.width, box.height);
    Object.defineProperty(root.querySelector('video'), 'currentSrc', { configurable: true, get() { return this.getAttribute('src') || ''; } });
    emptyAd(p);
    return p;
  }
  await test('VKVIDEO-CONTEXT-01: the browser menu on the standalone player saves the video its page names, before and after Play, from that document', async () => {
    for (const playing of [true, false]) {
      const p = standalone();
      if (!playing) p.$('c0host0').shadowRoot.querySelector('video').removeAttribute('src');
      assert.equal(p.press(...p.at()).className, 'player-media', 'the observed hit node');
      await p.menu(playing ? {} : { srcUrl: '' }); await p.settle(1);
      assert.deepEqual(p.forms(), [[GROUP, null]], 'the id of the page address, no access value');
      assert(p.vkRequests.every((r) => r.url === 'https://vkvideo.ru/al_video.php?act=show' && r.options.__document), 'metadata from the proven standalone document');
      assert.deepEqual(p.exported(), [prog(GROUP)], playing ? 'after Play' : 'before Play');
    }
  });
  await test('VKVIDEO-CONTEXT-01: a recommendation thumbnail, a blank area, a sourced ad video and a page change after the gesture never save the standalone video', async () => {
    const t = standalone(), a = t.d.createElement('a');
    a.href = '/video-1_2'; a.innerHTML = `<img id="rec" src="${poster(9)}">`; t.d.body.append(a); t.place(a, 900, 900, 200, 120); t.place(t.$('rec'), 900, 900, 200, 120);
    t.press(1000, 960); await t.menu({ srcUrl: poster(9), linkUrl: 'https://vkvideo.ru/video-1_2', mediaType: 'image' }); await t.idle(120);
    assert.equal((t.vkRequests || []).length, 0, 'a thumbnail is not the page video'); assert(!t.exported().includes(prog(GROUP)));
    const b = standalone();
    b.press(...b.at().map((n, i) => i ? n + 400 : n)); await b.menu({ srcUrl: undefined, mediaType: undefined }); await b.idle(120);
    assert.equal((b.vkRequests || []).length, 0, 'a blank area'); assert(!b.exported().includes(prog(GROUP)));
    const ad = standalone(); ad.$('c0host0').shadowRoot.querySelector('.ads-container video').src = 'blob:https://vkvideo.ru/ad';
    ad.press(...ad.at()); await ad.menu(); await ad.refusedQuietly();
    const moved = standalone();
    moved.press(...moved.at()); moved.w.history.pushState({}, '', '/video-1_2'); await moved.menu(); await moved.refusedQuietly();
  });

  // ---- VK Clips on vkvideo.ru (signed-in discovery 2026-10-19). The direct parent data-snap-key identifies the clip; the address can lag the centered item and pooled videos can move to
  // another wrapper. Neighbours preload blobs; VK's clipcontainer-center overlay sits above the video and is what a right-press hits; the native menu is not cancelled. The clip's file is
  // what the page's own shortVideo.getDownloadUrl answers (the synthetic address and real MP4 fixture bytes below). Layout, identities and signed addresses here are synthetic.
  const CLIPS = ['-207655188_456257594', '-228078986_456239350'], AUTHORS = ['my_ugolok1', 'hotel_water_life'];
  const clipFile = (id) => `https://vre.okcdn.ru/recoding/${id.replace('-', 'n')}.syn.mp4`, clipBytes = fs.readFileSync(path.join(ROOT, 'tests/fixtures/generic-media/video-a.mp4'));
  function clipFeed({ at = 0, names = AUTHORS, ids = CLIPS } = {}) {
    const items = ids.map((id, k) => `<div data-snap-key="${id}" id="snap${k}"><div data-testid="clips-carousel-vertical-item" id="it${k}"><div data-testid="clips-feed-item"><div id="lay${k}" style="position:relative">` +
      `<div data-testid="clipcard-cover"><img id="cov${k}" src="${poster(k)}"></div><div data-testid="clipcontainer-video"><div><video id="v${k}" src="blob:https://vkvideo.ru/clip${k}"></video></div></div>` +
      `<div data-testid="clipcontainer-center" id="ctr${k}"><span id="ov${k}"></span></div><div><div data-testid="clipcontainer-content" id="cc${k}"><a id="au${k}" href="/@${names[k]}">${names[k]}</a>` +
      // the description's own links, as captured: the community wall and a widget page whose path looks like a screen name
      `<div data-testid="showmoretext"><div data-testid="showmoretext-in"><a href="/wall-67991642">@${AUTHORS[k]}</a><a href="/widget_community.php?act=a_subscribe">Subscribe</a></div></div></div></div></div></div></div></div>`).join('');
    const p = build({ url: `https://vkvideo.ru/clip${ids[at]}`, html: `<!doctype html><body><div data-testid="clips_feed">${items}</div></body>` });
    p.$ = (id) => p.d.getElementById(id);
    // the item `active` covers the viewport's middle (1200); `shift` moves the whole feed (a transition)
    p.layout = (active, shift = 0) => ids.forEach((_, k) => {
      const top = 800 + (k - active) * 816 + shift;
      for (const id of ['snap', 'it', 'lay', 'cov', 'v']) p.place(p.$(id + k), 500, top, 450, 800);
      for (const id of ['ctr', 'ov']) p.place(p.$(id + k), 500, top, 450, 800, 2);
      p.place(p.$('cc' + k), 500, top + 730, 450, 50, 3); p.place(p.$('au' + k), 520, top + 740, 120, 20, 4);
    });
    p.layout(at);
    p.vkFiles = Object.fromEntries(ids.map((id) => [clipFile(id), { bytes: clipBytes, mime: 'video/mp4' }]));
    // the page's initialized client: shortVideo.getDownloadUrl resolves the flattened { download_url } (public vkvideo-web chunks; signed-in check 2026-10-19)
    p.apiCalls = []; p.apiAnswer = null;
    p.w.vkApi = { api: async (method, params, opts, fetchOpts) => { p.apiCalls.push({ method, params, opts, signal: Boolean(fetchOpts && fetchOpts.signal && typeof fetchOpts.signal.aborted === 'boolean' && typeof fetchOpts.signal.addEventListener === 'function') });
      return p.apiAnswer ? p.apiAnswer(method, params, fetchOpts) : { download_url: clipFile(`${params.owner_id}_${params.video_id}`), is_muted: false }; } };
    p.copied = []; Object.defineProperty(p.w.navigator, 'clipboard', { configurable: true, value: { writeText: async (t) => { p.copied.push(t); } } });
    p.w.eval(code('content/content_context_target.js'));
    const motionListeners=[];
    p.w.chrome.storage.onChanged.addListener=fn=>motionListeners.push(fn);
    p.motion=value=>motionListeners.forEach(fn=>fn({uiMotion:{newValue:value}},'local'));
    p.w.eval(code('content/content_copy_kit.js'));
    p.sync = async () => { p.w.dispatchEvent(new p.w.Event('scroll')); await new Promise(p.w.requestAnimationFrame.bind(p.w)); };
    p.rail = () => p.d.querySelectorAll('.ml-vkclip-rail');
    p.next = async (k) => { p.w.history.pushState({}, '', `/clip${ids[k]}`); p.layout(k); await p.sync(); };
    let stamp = 900;
    p.press = (el) => { for (const type of ['mousedown', 'contextmenu']) { const e = new p.w.MouseEvent(type, { bubbles: true, cancelable: true, composed: true, button: 2, clientX: 600, clientY: 1000 }); Object.defineProperty(e, 'timeStamp', { value: ++stamp }); e.testTrusted = true; el.dispatchEvent(e); } };
    p.menu = (info = {}) => p.s.onContextMenuClicked({ menuItemId: 'save-image-item', frameId: 0, pageUrl: p.w.location.href, ...info }, { id: 1, url: p.w.location.href });
    p.forms = () => p.apiCalls.map((c) => `${c.params.owner_id}_${c.params.video_id}`);
    p.none = async () => { await p.idle(150); assert.deepEqual(p.exported(), []); assert.equal((p.vkRequests || []).length + p.apiCalls.length, 0, 'no metadata or download request'); };
    return p;
  }
  await test('audit92: clip attribution excludes nested Subscribe controls without changing the channel link', async () => {
    const p = clipFeed();
    p.$('au0').innerHTML = '<span>Channel name</span><button><span>Подписаться</span></button><span role="button">Follow</span>';
    await p.sync();
    p.click(p.rail()[0].querySelectorAll('button')[1]); await p.settle(1);
    const request = p.asks.find(m => m.msg.action === 'VK_INLINE_OWNER');
    assert(request, 'the worker asks for the selected clip');
    const entry = (await p.s.feedbackTracker.list()).find(r => r.author);
    assert(entry, 'the admitted operation retains author metadata');
    assert.equal(entry.author.name, 'Channel name');
    assert.equal(p.$('au0').querySelector('button').textContent, 'Подписаться', 'native DOM is untouched');
  });
  await test('VK Clips: Copy above Download on the active clip only; Download saves that clip through the VK route, and both follow next/previous', async () => {
    const p = clipFeed(); await p.sync();
    assert.equal(p.rail().length, 1, 'one rail'); assert(p.$('lay0').contains(p.rail()[0]), 'on the clip the address names, not a preloaded neighbour');
    const [copy, save] = p.rail()[0].querySelectorAll('button');
    assert.equal(copy.getAttribute('aria-label'), 'Copy video link'); assert.equal(save.getAttribute('aria-label'), 'MediaLatch: Save this clip to this PC');
    const railCss = [...p.d.querySelectorAll('style')].map((s) => s.textContent).join('');
    assert(save.querySelector('svg') && !save.querySelector('.ml-arrow') && !/ml-arrow|translate|scale\(/.test(railCss), 'INLINE159: the clip rail icon never moves on hover or focus');
    assert.match(p.w.getComputedStyle(save).transition,/background-color/);
    p.motion('reduced');
    assert.equal(p.rail()[0].getAttribute('data-motion'),'reduced');
    assert.equal(p.w.getComputedStyle(save).transition,'');
    p.motion('full');
    assert.match(p.w.getComputedStyle(save).transition,/background-color/);
    p.click(copy); await sleep(20); assert.deepEqual(p.copied, [`https://vkvideo.ru/clip${CLIPS[0]}`]);
    const copyText = p.w.MediaLatchCopyKit.copyText;
    p.w.MediaLatchCopyKit.copyText = async () => ({ copied: false, unconfirmed: true });
    p.click(copy); await sleep(20); assert.equal(copy.getAttribute('data-diagnostic-clipboard'), 'unconfirmed'); assert.match(copy.getAttribute('data-tip'), /confirm|подтверд/i);
    p.w.MediaLatchCopyKit.copyText = copyText;
    p.click(save); p.click(save); await p.settle(1);
    assert.equal(p.sent.filter((m) => m.action === 'VK_INLINE_SAVE').length, 1, 'a repeated click inside the click gap sends nothing new');
    assert.deepEqual(p.forms(), [CLIPS[0]], 'one save for a repeated click'); assert.equal((p.vkRequests || []).length, 0, 'a clip never reads the playback metadata');
    assert.deepEqual(p.exported(), [clipFile(CLIPS[0])]);
    await p.next(1);
    assert.equal(p.rail().length, 1); assert(p.$('lay1').contains(p.rail()[0]), 'the rail moves with the feed');
    p.click(p.rail()[0].querySelectorAll('button')[0]); await sleep(20); assert.equal(p.copied.at(-1), `https://vkvideo.ru/clip${CLIPS[1]}`);
    await p.next(0); assert(p.$('lay0').contains(p.rail()[0]), 'previous');
    const q = clipFeed(); await q.sync(); await q.next(1); // Download after next (a fresh page: the first click's busy gap is not waited out)
    q.click(q.rail()[0].querySelectorAll('button')[1]); await q.settle(1);
    assert.deepEqual(q.forms(), [CLIPS[1]]); assert.deepEqual(q.exported(), [clipFile(CLIPS[1])]);
  });
  await test('VK Clips: the browser menu on a clip (the press hits VK\'s overlay) saves the active clip before and after Play and after next', async () => {
    for (const playing of [true, false]) {
      const p = clipFeed(); if (!playing) p.$('v0').removeAttribute('src');
      p.press(p.$('ov0')); await p.menu(); await p.settle(1);
      assert.deepEqual(p.forms(), [CLIPS[0]]); assert.deepEqual(p.exported(), [clipFile(CLIPS[0])], playing ? 'after Play' : 'before Play');
    }
    // accounts without a screen name, as captured: /@clubN in the item link (and /@idN)
    for (const names of [['club207655188', 'id228078986']]) for (const k of [0, 1]) {
      const c = clipFeed({ at: k, names }); c.press(c.$('ov' + k)); await c.menu(); await c.settle(1); assert.deepEqual(c.exported(), [clipFile(CLIPS[k])], names[k]);
    }
    const n = clipFeed(); await n.next(1);
    n.press(n.$('ov1')); await n.menu(); await n.settle(1);
    assert.deepEqual(n.forms(), [CLIPS[1]]); assert.deepEqual(n.exported(), [clipFile(CLIPS[1])]);
  });
  await test('VK Clips: the item key survives an address lag; ambiguous transitions, account links and covering dialogs refuse', async () => {
    // The next wrapper names the selected clip even while the address still names the previous one.
    const lag = clipFeed(); lag.layout(1); await lag.sync();
    lag.click(lag.rail()[0].querySelectorAll('button')[1]); await lag.settle(1); assert.deepEqual(lag.exported(), [clipFile(CLIPS[1])]);
    const lagMenu = clipFeed(); lagMenu.layout(1); lagMenu.press(lagMenu.$('ov1')); await lagMenu.menu(); await lagMenu.settle(1); assert.deepEqual(lagMenu.exported(), [clipFile(CLIPS[1])]);
    const between = clipFeed(); between.layout(0, -408); await between.sync(); assert.equal(between.rail().length, 0, 'no item covers the middle');
    between.press(between.$('ov0')); await between.menu(); await between.none();
    const author = clipFeed(); author.press(author.$('au0')); await author.menu({ linkUrl: `https://vkvideo.ru/@${AUTHORS[0]}` }); await author.none();
    const dialog = clipFeed(), d = dialog.d.createElement('div'); d.setAttribute('role', 'dialog'); dialog.d.body.append(d); dialog.place(d, 0, 0, 1400, 2400, 9);
    await dialog.sync(); assert.equal(dialog.rail().length, 0, 'no rail under a dialog');
    const inner = clipFeed(); await inner.sync(); assert.equal(inner.rail().length, 1);
    const menu = inner.d.createElement('div'); menu.setAttribute('role', 'dialog'); inner.$('ctr0').append(menu); inner.place(menu, 500, 800, 450, 800, 5);
    await inner.sync(); assert.equal(inner.rail().length, 0, 'no rail while a dialog inside the clip covers it');
  });
  await test('VK Clips: reinjection replaces the rail; teardown stops it; BFCache restores one usable rail', async () => {
    const p = clipFeed(); await p.sync(); p.inject(); await p.sync(); assert.equal(p.rail().length, 1);
    p.w.__medialatchInline.teardown(); await sleep(280); await p.sync(); assert.equal(p.rail().length, 0, 'no retained rail or poll');
    const q = clipFeed(); await q.sync();
    q.w.dispatchEvent(new q.w.PageTransitionEvent('pagehide', { persisted: true })); await q.sync(); assert.equal(q.rail().length, 0);
    q.w.dispatchEvent(new q.w.PageTransitionEvent('pageshow', { persisted: true })); await q.sync(); assert.equal(q.rail().length, 1);
    q.click(q.rail()[0].querySelectorAll('button')[1]); await q.settle(1); assert.deepEqual(q.exported(), [clipFile(CLIPS[0])]);
  });
  await test('VK Clips: a new cover blocks retained-focus activation and delayed owner proof before the next poll', async () => {
    const cover = (p) => { const d = p.d.createElement('div'); d.setAttribute('role', 'dialog'); p.d.body.append(d); p.place(d, 0, 0, 1400, 2400, 9); };
    const p = clipFeed(); await p.sync(); const [copy, save] = p.rail()[0].querySelectorAll('button');
    save.focus(); cover(p); assert.equal(p.d.activeElement, save, 'a custom cover can retain the old keyboard focus');
    p.click(save); p.click(copy); await p.idle(120); assert.deepEqual(p.exported(), []); assert.deepEqual(p.copied, []);
    const q = clipFeed(); await q.sync();
    q.beforeAsk = (m) => { if (m.action === 'VK_INLINE_OWNER') cover(q); };
    q.click(q.rail()[0].querySelectorAll('button')[1]); await q.idle(120); assert.deepEqual(q.exported(), [], 'a cover appearing after activation refuses owner proof');
  });
  await test('VK Clips identity: same-account clips use the visible wrapper key for Copy, inline and menu despite a stale address', async () => {
    const ids = [CLIPS[0], '-207655188_456239350'], names = [AUTHORS[0], AUTHORS[0]];
    const p = clipFeed({ ids, names }); p.layout(1); await p.sync();
    p.click(p.rail()[0].querySelectorAll('button')[0]); await sleep(20); assert.deepEqual(p.copied, [`https://vkvideo.ru/clip${ids[1]}`]);
    p.click(p.rail()[0].querySelectorAll('button')[1]); await p.settle(1); assert.deepEqual(p.forms(), [ids[1]]); assert.deepEqual(p.exported(), [clipFile(ids[1])]);
    const q = clipFeed({ ids, names }); q.layout(1); q.press(q.$('ov1')); await q.menu(); await q.settle(1);
    assert.deepEqual(q.forms(), [ids[1]]); assert.deepEqual(q.exported(), [clipFile(ids[1])]);
  });
  await test('VK Clips identity: person-owned clips and unknown accounts still save the exact clip', async () => {
    const id = '125933543_456242181', p = clipFeed({ ids: [id, CLIPS[1]], names: ['id125933543', AUTHORS[1]] });
    p.press(p.$('ov0')); await p.menu(); await p.settle(1); assert.deepEqual(p.exported(), [clipFile(id)]);
    const q = clipFeed(); q.$('au0').remove(); await q.sync(); q.click(q.rail()[0].querySelectorAll('button')[1]); await q.settle(1);
    assert.deepEqual(q.exported(), [clipFile(CLIPS[0])], 'an unknown optional account does not prevent an exact clip save');
  });
  await test('VK Clips identity: absent, malformed or duplicated wrapper keys refuse without a request or export', async () => {
    for (const key of [null, 'video-207655188_456257594', '../456257594', '-207655188_456257594?x=1']) {
      const p = clipFeed(); if (key === null) p.$('snap0').removeAttribute('data-snap-key'); else p.$('snap0').setAttribute('data-snap-key', key);
      await p.sync(); assert.equal(p.rail().length, 0); p.press(p.$('ov0')); await p.menu(); await p.none();
    }
    const q = clipFeed(); q.$('snap1').setAttribute('data-snap-key', CLIPS[0]); await q.sync(); assert.equal(q.rail().length, 0);
    q.press(q.$('ov0')); await q.menu(); await q.none();
  });
  await test('VK Clips identity: wrapper replacement, key/source changes and pooled-player movement invalidate a pending proof', async () => {
    for (const change of ['wrapper', 'key', 'source', 'video']) {
      const p = clipFeed();
      if (change === 'wrapper') { const feed = p.$('snap0').parentElement, post = p.d.createElement('div'); post.setAttribute('data-post-id', '-777_1'); feed.replaceWith(post); post.append(feed); }
      await p.sync();
      p.beforeAsk = (m) => {
        if (m.action !== 'VK_INLINE_OWNER') return;
        if (change === 'wrapper') {
          const old = p.$('snap0'), item = p.$('it0'), next = old.cloneNode(false); old.replaceWith(next); next.append(item); p.place(next, 500, 800, 450, 800);
        } else if (change === 'key') p.$('snap0').setAttribute('data-snap-key', '-207655188_456239999');
        else if (change === 'source') p.$('v0').setAttribute('src', 'blob:https://vkvideo.ru/replaced');
        else { const a = p.$('v0'), b = p.$('v1'), pa = a.parentElement, pb = b.parentElement; pa.append(b); pb.append(a); }
      };
      p.click(p.rail()[0].querySelectorAll('button')[1]); await p.idle(120); assert.deepEqual(p.exported(), [], change); assert.equal(p.apiCalls.length, 0, change);
    }
    const q = clipFeed(), pooled = q.$('v0'); q.$('v1').replaceWith(pooled); q.layout(1); q.place(pooled, 500, 800, 450, 800); await q.sync();
    q.click(q.rail()[0].querySelectorAll('button')[1]); await q.settle(1); assert.deepEqual(q.forms(), [CLIPS[1]], 'a fresh selection rereads the pooled video\'s new wrapper');
  });

  // ---- vkvideo.ru video cards (home, Continue watching): signed-in and guest DOM check 2026-10-19. A card layout holds one thumbnail link (data-testid video_card_thumb, its own image, a
  // duration badge; hovering adds a vk-video-player preview child with its <video> in a closed shadow root) and a title link to the same video; the channel avatar has its own link. Synthetic text and addresses.
  const CARDS = ['-56338600_456247308', '211229778_456240687'];
  function cardsPage({ ids = CARDS, extra = '', url = 'https://vkvideo.ru/', hrefs = null } = {}) {
    const cards = ids.map((id, k) => `<div data-testid="video_card_layout" role="presentation" id="card${k}"><div><div><a data-testid="video_card_thumb" data-video-thumb="true" tabindex="0" id="th${k}" href="${hrefs ? hrefs[k] : '/video' + id}">` +
      `<div role="button" tabindex="0" id="btn${k}"><div><img id="img${k}" src="${poster(k)}" alt="title ${k}"></div><div></div><span data-testid="video_card_duration">1:32</span></div><span aria-hidden="true" id="st${k}"></span></a></div></div>` +
      `<div data-testid="video_card_info_layout_container"><a data-testid="video_card_author" href="/@channel${k}" id="au${k}"><div><img id="av${k}" src="${AVATAR}"></div></a>` +
      `<div><div data-testid="video_card_title"><a href="/video${id}" id="ti${k}" tabindex="0"><div>Title ${k}</div></a></div></div></div>${extra}</div>`).join('');
    const p = build({ url, html: `<!doctype html><body><div id="grid">${cards}</div></body>` });
    p.$ = (id) => p.d.getElementById(id);
    ids.forEach((_, k) => {
      const left = 300 + k * 270, top = 200;
      for (const id of ['card', 'th', 'btn', 'img', 'st']) p.place(p.$(id + k), left, top, 251, id === 'card' ? 224 : 141);
      p.place(p.$('au' + k), left, top + 150, 36, 36); p.place(p.$('av' + k), left, top + 150, 36, 36); p.place(p.$('ti' + k), left + 44, top + 150, 200, 40);
      for (const el of [p.$('th' + k), p.$('img' + k)]) Object.defineProperty(el, 'complete', { configurable: true, value: true });
    });
    p.vkMetadata = Object.fromEntries(ids.map((id) => [id, meta(id)]));
    p.vkFiles = Object.fromEntries(ids.map((id) => [prog(id), { bytes: mp4, mime: 'video/mp4' }]));
    p.copied = []; Object.defineProperty(p.w.navigator, 'clipboard', { configurable: true, value: { writeText: async (t) => { p.copied.push(t); } } });
    p.w.eval(code('content/content_context_target.js')); p.w.eval(code('content/content_copy_kit.js'));
    p.rail = () => p.d.querySelectorAll('.ml-vkcard-rail');
    p.forms = () => (p.vkRequests || []).map((r) => r.form.get('video'));
    // the pointer enters a node (a card's link or anything inside it) and the next poll shows its rail; the preview player is a child of the link, as observed
    p.over = async (el, from = null) => { el.dispatchEvent(new p.w.MouseEvent('pointerover', { bubbles: true, composed: true, relatedTarget: from })); await sleep(30); };
    p.out = async (el, to = null) => { el.dispatchEvent(new p.w.MouseEvent('pointerout', { bubbles: true, composed: true, relatedTarget: to })); await sleep(30); };
    // the hover preview as observed: the <video> lives in a closed shadow root of the vk-video-player child; the extension API (and so the hit test) reads it, the page does not
    p.w.ShadowRoot.prototype.elementsFromPoint = function (x, y) { return [...this.querySelectorAll('*')].filter((el) => { const r = p.rects.get(el); return r && x >= r.left && x <= r.left + r.width && y >= r.top && y <= r.top + r.height; }).reverse(); };
    const roots = new WeakMap(), attach0 = p.w.Element.prototype.attachShadow;
    p.w.Element.prototype.attachShadow = function (init) { const r = attach0.call(this, init); roots.set(this, r); return r; };
    p.w.chrome.dom = { openOrClosedShadowRoot: (el) => roots.get(el) || null };
    p.shadowPreview = (k) => {
      const host = p.d.createElement('vk-video-player'); p.$('th' + k).append(host); p.place(host, 300 + k * 270, 200, 251, 141, 6);
      const root = host.attachShadow({ mode: 'closed' }); root.innerHTML = '<div><video src="blob:https://vkvideo.ru/0a298ce5-0bfc-4ee4-9a3e-66ce7afae46f"></video></div>';
      for (const el of root.querySelectorAll('*')) p.place(el, 300 + k * 270, 200, 251, 141, 6);
      const v = root.querySelector('video'); Object.defineProperty(v, 'currentSrc', { configurable: true, get() { return this.getAttribute('src') || ''; } }); return v;
    };
    p.preview = (k) => { const host = p.d.createElement('vk-video-player'), overlay = p.d.createElement('div'); overlay.id = 'ov' + k; host.append(overlay); p.$('th' + k).append(host); p.place(host, 300 + k * 270, 200, 251, 141, 6); p.place(overlay, 300 + k * 270, 200, 251, 141, 6); return overlay; };
    let stamp = 1500;
    p.press = (el, x = 350, y = 250) => { for (const type of ['mousedown', 'contextmenu']) { const e = new p.w.MouseEvent(type, { bubbles: true, cancelable: true, composed: true, button: 2, clientX: x, clientY: y }); Object.defineProperty(e, 'timeStamp', { value: ++stamp }); e.testTrusted = true; el.dispatchEvent(e); } };
    p.menu = (info = {}) => p.s.onContextMenuClicked({ menuItemId: 'save-image-item', frameId: 0, pageUrl: p.w.location.href, ...info }, { id: 1, url: p.w.location.href });
    p.none = async () => { await p.idle(150); assert.deepEqual(p.exported(), []); assert.equal((p.vkRequests || []).length, 0, 'no metadata request'); };
    return p;
  }
  await test('VK cards: hover or focus on one card shows Copy above Download on that card only; Download resolves that card\'s video without navigating or saving the thumbnail', async () => {
    const p = cardsPage(); await p.over(p.$('img0'));
    assert.equal(p.rail().length, 1); assert(p.$('th0').contains(p.rail()[0]), 'the rail is inside the hovered card\'s link'); assert(!p.$('th1').contains(p.rail()[0]));
    const [copy, save] = p.rail()[0].querySelectorAll('button');
    assert.equal(copy.getAttribute('aria-label'), 'Copy video link'); assert.equal(save.getAttribute('aria-label'), 'MediaLatch: Save selected media to this PC');
    p.click(copy); await sleep(20); assert.deepEqual(p.copied, [`https://vkvideo.ru/video${CARDS[0]}`]);
    const before = p.w.location.href; p.click(save); p.click(save); await p.settle(1);
    assert.equal(p.sent.filter((m) => m.action === 'VK_INLINE_SAVE').length, 1, 'a repeated click inside the click gap sends nothing new');
    assert.deepEqual(p.forms(), [CARDS[0]], 'the card\'s own video is resolved, once'); assert(p.vkRequests.every((r) => r.options.__document));
    assert.deepEqual(p.exported(), [prog(CARDS[0])]); assert(!p.exported().includes(poster(0)), 'the thumbnail is never saved'); assert.equal(p.w.location.href, before, 'no navigation');
    // the neighbour: the pointer leaves the first link for the second and the rail follows it, one at a time
    await p.out(p.$('img0'), p.$('img1')); await p.over(p.$('img1'), p.$('img0'));
    assert.equal(p.rail().length, 1); assert(p.$('th1').contains(p.rail()[0]));
    await sleep(1700); p.click(p.rail()[0].querySelectorAll('button')[1]); await p.settle(2);
    assert.deepEqual(p.forms(), [CARDS[0], CARDS[1]]); assert.deepEqual(p.exported(), [prog(CARDS[0]), prog(CARDS[1])]);
    await p.out(p.$('img1'), p.d.body); assert.equal(p.rail().length, 0, 'leaving the card removes the rail');
  });
  await test('VK cards: a hover preview whose <video> sits in a closed shadow root keeps the rail, and a press on that video saves the video of its card', async () => {
    const p = cardsPage(); const video = p.shadowPreview(0); await p.over(video);
    assert.equal(p.rail().length, 1, 'the hit on the preview video is inside the card link'); assert(p.$('th0').contains(p.rail()[0]));
    p.click(p.rail()[0].querySelectorAll('button')[1]); await p.settle(1); assert.deepEqual(p.forms(), [CARDS[0]]); assert.deepEqual(p.exported(), [prog(CARDS[0])]);
    const q = cardsPage(), qv = q.shadowPreview(0); q.press(qv, 350, 250); await q.menu({ srcUrl: qv.getAttribute('src'), linkUrl: `https://vkvideo.ru/video${CARDS[0]}`, mediaType: 'video' }); await q.settle(1);
    assert.deepEqual(q.forms(), [CARDS[0]]); assert.deepEqual(q.exported(), [prog(CARDS[0])]);
  });
  await test('VK cards: keyboard focus on the link shows the rail, keeps it while the focus is inside, and Download works from it', async () => {
    const p = cardsPage(), a = p.$('th0'); a.focus(); a.dispatchEvent(new p.w.FocusEvent('focusin', { bubbles: true, composed: true })); await sleep(30);
    assert.equal(p.rail().length, 1); const [copy, save] = p.rail()[0].querySelectorAll('button');
    save.focus(); save.dispatchEvent(new p.w.FocusEvent('focusin', { bubbles: true, composed: true })); await p.out(a, p.d.body); assert.equal(p.rail().length, 1, 'focus inside the card keeps the rail');
    p.click(save); await p.settle(1); assert.deepEqual(p.forms(), [CARDS[0]]); assert.deepEqual(p.exported(), [prog(CARDS[0])]);
    const matches = a.matches.bind(a); a.matches = (q) => (q === ':hover' ? false : matches(q)); // jsdom has no pointer: the pointer is elsewhere
    p.d.activeElement.blur(); save.dispatchEvent(new p.w.FocusEvent('focusout', { bubbles: true, composed: true, relatedTarget: p.d.body })); await sleep(30); assert.equal(p.rail().length, 0, 'focus leaving the card removes it');
  });
  await test('VK cards: the browser menu on the thumbnail, the hover preview and its overlay saves that card\'s video; nothing else does', async () => {
    const press = async (k, hit, info) => { const p = cardsPage(); const el = hit(p); p.press(el, 350 + k * 270, 250); await p.menu(info(p)); await p.settle(1); return p; };
    for (const [name, hit, info] of [
      ['thumbnail', (p) => p.$('img0'), (p) => ({ srcUrl: poster(0), linkUrl: `https://vkvideo.ru/video${CARDS[0]}`, mediaType: 'image' })],
      ['preview overlay', (p) => p.preview(0), (p) => ({ linkUrl: `https://vkvideo.ru/video${CARDS[0]}` })],
      ['preview video blob', (p) => p.preview(0), (p) => ({ srcUrl: 'blob:https://vkvideo.ru/0a298ce5-0bfc-4ee4-9a3e-66ce7afae46f', linkUrl: `https://vkvideo.ru/video${CARDS[0]}`, mediaType: 'video' })]
    ]) { const p = await press(0, hit, info); assert.deepEqual(p.forms(), [CARDS[0]], name); assert.deepEqual(p.exported(), [prog(CARDS[0])], name); }
    const second = await press(1, (p) => p.$('img1'), () => ({ srcUrl: poster(1), linkUrl: `https://vkvideo.ru/video${CARDS[1]}`, mediaType: 'image' }));
    assert.deepEqual(second.forms(), [CARDS[1]], 'the second of two adjacent cards saves its own video');
    // negative targets: the channel avatar and the title are not the card's video; a mismatched browser claim and a changed link after the press refuse
    const avatar = cardsPage(); avatar.press(avatar.$('av0'), 310, 360); await avatar.menu({ srcUrl: AVATAR, linkUrl: 'https://vkvideo.ru/@channel0', mediaType: 'image' }); await avatar.none();
    const title = cardsPage(); title.press(title.$('ti0'), 350, 360); await title.menu({ linkUrl: `https://vkvideo.ru/video${CARDS[0]}` }); await title.none();
    const claim = cardsPage(); claim.press(claim.$('img0')); await claim.menu({ srcUrl: poster(1), linkUrl: `https://vkvideo.ru/video${CARDS[0]}`, mediaType: 'image' }); await claim.none();
    const other = cardsPage(); other.press(other.$('img0')); await other.menu({ srcUrl: poster(0), linkUrl: `https://vkvideo.ru/video${CARDS[1]}`, mediaType: 'image' }); await other.none();
    const changed = cardsPage(); changed.press(changed.$('img0')); changed.$('th0').setAttribute('href', `/video${CARDS[1]}`); await changed.menu({ srcUrl: poster(0), linkUrl: `https://vkvideo.ru/video${CARDS[0]}`, mediaType: 'image' }); await changed.none();
  });
  await test('VK cards: only the observed card shape is a target; live, mixed, foreign, query and dialog cards and covered or recycled cards get no rail and no request', async () => {
    const shapes = {
      live: (p) => { const b = p.d.createElement('div'); b.setAttribute('data-testid', 'icon_live_badge'); p.$('btn0').append(b); },
      mixedIds: (p) => p.$('ti0').setAttribute('href', `/video${CARDS[1]}`),
      foreignHost: (p) => p.$('th0').setAttribute('href', `https://evil.example/video${CARDS[0]}`),
      foreignQuery: (p) => p.$('th0').setAttribute('href', `/video${CARDS[0]}?t=5`),
      badAccess: (p) => p.$('th0').setAttribute('href', `/video${CARDS[0]}?list=notHex`),
      twoImages: (p) => { const i = p.d.createElement('img'); i.src = poster(7); p.$('btn0').append(i); },
      noImage: (p) => p.$('img0').remove(),
      playlist: (p) => p.$('th0').setAttribute('href', '/playlist/-1_2'),
      twoThumbs: (p) => { const a = p.$('th0').cloneNode(true); a.removeAttribute('id'); p.$('card0').append(a); },
      dialog: (p) => { const d = p.d.createElement('div'); d.setAttribute('role', 'dialog'); p.$('card0').parentElement.append(d); d.append(p.$('card0')); }
    };
    for (const [name, arrange] of Object.entries(shapes)) {
      const p = cardsPage(); arrange(p); await p.over(p.$('th0')); assert.equal(p.rail().length, 0, name + ': no rail');
      p.press(p.$('th0'), 350, 250); await p.menu({ linkUrl: `https://vkvideo.ru/video${CARDS[0]}` }); await p.none();
    }
    const covered = cardsPage(), cover = covered.d.createElement('div'); cover.setAttribute('role', 'dialog'); covered.d.body.append(cover); covered.place(cover, 0, 0, 1400, 2400, 9);
    await covered.over(covered.$('img0')); assert.equal(covered.rail().length, 0, 'a dialog over the card');
    const accessed = cardsPage({ hrefs: [`/video${CARDS[0]}?list=0123456789abcdef`, `/video${CARDS[1]}`] }); await accessed.over(accessed.$('img0'));
    accessed.click(accessed.rail()[0].querySelectorAll('button')[0]); await sleep(20);
    assert.deepEqual(accessed.copied, [`https://vkvideo.ru/video${CARDS[0]}?list=0123456789abcdef`], 'Copy preserves the admitted card access value');
    accessed.click(accessed.rail()[0].querySelectorAll('button')[1]); await accessed.settle(1);
    assert.deepEqual(accessed.vkRequests.map((r) => [r.form.get('video'), r.form.get('list')]), [[CARDS[0], '0123456789abcdef']], 'the card link\'s own access value travels with its video');
    // a recycled card: the link under the rail names another video after the rail was shown; the stale click does nothing and the new card gets its own rail
    const recycled = cardsPage(); await recycled.over(recycled.$('img0'));
    recycled.beforeAsk = (m) => { if (m.action === 'VK_INLINE_OWNER') recycled.$('th0').setAttribute('href', `/video${CARDS[1]}`); };
    recycled.click(recycled.rail()[0].querySelectorAll('button')[1]); await recycled.idle(150); assert.deepEqual(recycled.exported(), [], 'a link changed after the click refuses the proof'); assert.equal(recycled.forms().length, 0);
    const gone = cardsPage(); await gone.over(gone.$('img0')); const stale = gone.rail()[0]; gone.$('card0').remove(); await sleep(300);
    assert.equal(gone.rail().length, 0, 'a removed card takes its rail with it'); gone.click(stale.querySelectorAll('button')[1]); await gone.idle(120); assert.deepEqual(gone.exported(), []);
    // the standalone page and the clips feed keep their own behaviour: no card rail without a card
    const clips = clipFeed(); await clips.sync(); assert.equal(clips.d.querySelectorAll('.ml-vkcard-rail').length, 0);
  });

  // ---- the clip's own native download through the shared staged transfer, and the opened video page's inline Download ----
  // The real staging code (offscreen/staging.js) stands in for the manager's transfer: it fetches once, then must find complete MP4 bytes.
  require(path.join(ROOT, 'lib/media_sources.js')); require(path.join(ROOT, 'offscreen/staging.js'));
  const { sniffMediaMagicBytes, isMalformedMediaContainer } = require(path.join(ROOT, 'offscreen.js'));
  function staged(p) {
    const files = new Map(), dir = { getDirectoryHandle: async () => dir, removeEntry: async (id) => files.delete(id),
      getFileHandle: async (id) => ({ createWritable: async () => { const chunks = []; return { write: async (x) => chunks.push(x), close: async () => files.set(id, new Blob(chunks)), abort: async () => {} }; }, getFile: async () => files.get(id) }) };
    const staging = globalThis.MediaLatchStaging.createStaging({ directory: async () => dir, estimate: async () => ({ quota: 1e9, usage: 0 }), origin: 'chrome-extension://test',
      sniff: sniffMediaMagicBytes, malformed: isMalformedMediaContainer, url: () => 'blob:chrome-extension://test/x', revoke: () => {}, fetch: (url, opts) => p.s.fetch(url, opts) });
    p.staged = [];
    p.s.managedDownload = async (options, op, expectedMime) => {
      const out = await staging.stage({ id: 'job-' + (p.staged.length + 1), source: options.url, expectedMime, selectedPage: p.w.location.href }, async () => {}).then((r) => r, (e) => ({ error: e.message }));
      p.staged.push({ expectedMime, ...out });
      if (out.error) throw new Error(out.error);
      return p.s.chrome.downloads.download(options);
    };
    return p;
  }
  const requestsTo = (p, url) => p.calls.filter((c) => c.url === url);
  await test('VK Clips: a save calls the page\'s own shortVideo.getDownloadUrl once in its MAIN world and transfers that exact file once, staged as a complete MP4', async () => {
    for (const via of ['inline', 'menu']) {
      const p = staged(clipFeed()); await p.sync();
      if (via === 'inline') p.click(p.rail()[0].querySelectorAll('button')[1]); else { p.press(p.$('ov0')); await p.menu(); }
      await p.settle(1);
      const [owner, video] = CLIPS[0].split('_');
      assert.deepEqual(JSON.parse(JSON.stringify(p.apiCalls)), [{ method: 'shortVideo.getDownloadUrl', params: { owner_id: Number(owner), video_id: Number(video), quality: '1080p' }, opts: { grouping: false }, signal: true }], via);
      const run = (p.executions || []).filter((e) => String(e.func).includes('shortVideo.getDownloadUrl'));
      assert.equal(run.length, 1, via); assert.equal(run[0].world, 'MAIN'); assert.equal(JSON.stringify(run[0].target.documentIds), JSON.stringify([p.documentId])); assert.equal(JSON.stringify(run[0].args), JSON.stringify([owner, video]));
      assert.equal((p.vkRequests || []).length, 0, 'no playback metadata and no al_video fallback');
      assert.deepEqual(requestsTo(p, clipFile(CLIPS[0])).map((c) => c.method), ['GET'], 'one complete transfer: no HEAD and no range probe before it');
      assert.deepEqual(p.staged.map((x) => [x.expectedMime, x.mime, x.size]), [['video/mp4', 'video/mp4', clipBytes.length]], 'the staged bytes are a complete MP4');
      assert.deepEqual(p.exported(), [clipFile(CLIPS[0])]);
      assert(p.bg.downloadedCalls[0].filename.split('/').pop() === `clip${CLIPS[0]}.mp4`, 'named by the clip, never by the download address path');
    }
  });
  await test('VK Clips: after in-feed navigation an inline save still works while the message sender keeps the document\'s first address', async () => {
    // observed live: inline after next failed with NO_MEDIA while the browser menu (Chrome's current pageUrl) saved the same clips
    const p = staged(clipFeed()); await p.sync(); const first = p.w.location.href; await p.next(1);
    p.senderOverride = { url: first, tab: { id: 1, active: true, url: first } };
    p.click(p.rail()[0].querySelectorAll('button')[1]); await p.settle(1);
    assert.deepEqual(p.forms(), [CLIPS[1]]); assert.deepEqual(p.exported(), [clipFile(CLIPS[1])]);
    assert.equal(p.bg.downloadedCalls[0].filename.split('/').pop(), `clip${CLIPS[1]}.mp4`);
  });
  for (const via of ['inline', 'menu']) {
    await test('VK Clips: ' + via + ' after Next uses the native file when the clip has a direct playback src', async () => {
      const p = staged(clipFeed()); await p.next(1);
      const playback = video(99); p.$('v1').setAttribute('src', playback); p.vkFiles[playback] = { bytes: clipBytes, mime: 'video/mp4' }; await p.sync();
      if (via === 'inline') p.click(p.rail()[0].querySelectorAll('button')[1]); else { p.press(p.$('ov1')); await p.menu({ srcUrl: playback, mediaType: 'video' }); }
      await p.idle(150);
      assert.deepEqual(p.forms(), [CLIPS[1]], via + ': the exact clip is resolved through the native Download API');
      assert.deepEqual(p.exported(), [clipFile(CLIPS[1])], via + ': no playback file fallback');
      assert.equal(requestsTo(p, playback).length, 0, via + ': playback src is not fetched by the save');
    });
    await test('VK Clips: ' + via + ' cannot bypass native clip refusal using a direct playback src', async () => {
      const p = staged(clipFeed()); await p.next(1);
      const playback = video(99); p.$('v1').setAttribute('src', playback); p.vkFiles[playback] = { bytes: clipBytes, mime: 'video/mp4' }; await p.sync();
      p.apiAnswer = async () => { throw { type: 'api_error', error: { error_code: 15 } }; };
      if (via === 'inline') p.click(p.rail()[0].querySelectorAll('button')[1]); else { p.press(p.$('ov1')); await p.menu({ srcUrl: playback, mediaType: 'video' }); }
      await p.idle(150);
      assert.deepEqual(p.forms(), [CLIPS[1]], via + ': native refusal is consulted');
      assert.deepEqual(p.exported(), [], via + ': no file after native refusal');
      assert.equal(requestsTo(p, playback).length, 0, via + ': playback is not a fallback');
      assert(p.failures.length, via + ': refusal is visible');
    });
  }
  await test('VK Clips: a missing client, VK\'s refusal, a timeout or a navigation refuses without any transfer or playback-file fallback', async () => {
    const cases = {
      client: (p) => { delete p.w.vkApi; },
      refused: (p) => { p.apiAnswer = async () => { throw { type: 'api_error', error: { error_code: 15, error_msg: 'Access denied', request_params: [{ key: 'access_token', value: 'secret-token' }] } }; }; },
      network: (p) => { p.apiAnswer = async () => { throw { type: 'network_error', error: new Error('offline') }; }; },
      timeout: (p) => { const st = p.w.setTimeout.bind(p.w); p.w.setTimeout = (fn, ms, ...a) => st(fn, ms === 8000 ? 20 : ms, ...a);
        p.apiAnswer = (m, params, fetchOpts) => new Promise((_, reject) => fetchOpts.signal.addEventListener('abort', () => reject({ type: 'network_error', error: new Error('aborted') }))); },
      navigation: (p) => { p.apiAnswer = async () => { p.w.history.pushState({}, '', '/clip-1_2'); return { download_url: clipFile(CLIPS[0]) }; }; },
      nested: (p) => { p.apiAnswer = async () => ({ response: { download_url: clipFile(CLIPS[0]) } }); }
    };
    for (const [name, arrange] of Object.entries(cases)) {
      const p = staged(clipFeed()); await p.sync(); arrange(p);
      p.click(p.rail()[0].querySelectorAll('button')[1]); await p.idle(150);
      assert.deepEqual(p.exported(), [], name); assert.equal(requestsTo(p, clipFile(CLIPS[0])).length, 0, name); assert.equal((p.vkRequests || []).length, 0, name + ': no al_video fallback');
      assert(p.failures.length >= 1, name + ' is reported');
      assert(!p.logs.some((l) => l.includes('secret-token') || l.includes('Access denied')), name + ': no error body in logs');
      if (name === 'refused') assert(p.logs.some((l) => /"apiCode":15/.test(l)), "VK's own numeric code is journaled");
    }
  });
  await test('VK Clips: an unsafe destination is never requested, and a destination that is not a complete MP4 is refused by the staged transfer', async () => {
    for (const url of ['https://evil.example/recoding/a.mp4', 'http://vre.okcdn.ru/recoding/a.mp4', 'https://vre.okcdn.ru/hls/a.m3u8', 'https://user:pw@vre.okcdn.ru/a.mp4', 'blob:https://vkvideo.ru/x']) {
      const p = staged(clipFeed()); await p.sync(); p.apiAnswer = async () => ({ download_url: url });
      p.click(p.rail()[0].querySelectorAll('button')[1]); await p.idle(150);
      assert.deepEqual(p.exported(), [], url); assert.equal(requestsTo(p, url).length, 0, url);
    }
    for (const [name, bytes] of [['html', Buffer.from('<!doctype html><title>503</title>')], ['truncated', clipBytes.subarray(0, 24)]]) {
      const p = staged(clipFeed()); await p.sync(); p.vkFiles[clipFile(CLIPS[0])] = { bytes, mime: 'video/mp4' };
      p.click(p.rail()[0].querySelectorAll('button')[1]); await p.idle(200);
      assert.deepEqual(p.exported(), [], name); assert.deepEqual(p.staged.map((x) => x.error), ['INVALID_MEDIA'], name);
    }
  });
  await test('VK Video page: an opened vkvideo.ru video page gets one inline Download on its player, saved through the ordinary video route; cards, photos and clips get none', async () => {
    const p = standalone(); await p.hover(...p.at()); assert(p.buttons(), 'Download on the selected player');
    p.click(p.buttons().one); await p.settle(1);
    assert.deepEqual(p.forms(), [[GROUP, null]]); assert.deepEqual(p.exported(), [prog(GROUP)]);
    // live player (signed-in check 2026-10-19): its rounded top-right corner shows the page behind it, so the frame-corner hit is an ancestor, not a cover
    const rounded = (p, behind) => { const r = p.rects.get(p.$('c0host0')), hit = p.d.elementFromPoint.bind(p.d); p.d.elementFromPoint = (x, y) => (x > r.left + r.width - 5 && y < r.top + 5 ? behind(p) : hit(x, y)); return p; };
    const round = rounded(standalone(), (p) => p.$('feedroot')); await round.hover(...round.at()); assert(round.buttons(), 'a rounded player corner is not a cover');
    const header = rounded(standalone(), (p) => { const h = p.d.getElementById('hdr') || Object.assign(p.d.body.appendChild(p.d.createElement('header')), { id: 'hdr' }); return h; });
    await header.hover(...header.at()); assert.equal(header.host(), null, 'a foreign layer at that corner still hides the control');
    const card = standalone(), a = card.d.createElement('a'); a.href = '/video-1_2'; a.innerHTML = '<img id="rec" src="' + poster(9) + '">'; card.d.body.append(a);
    card.place(a, 900, 900, 300, 200); card.place(card.$('rec'), 900, 900, 300, 200);
    await card.hover(1000, 1000); assert.equal(card.host(), null, 'no control on a card thumbnail');
    const pic = card.d.createElement('img'); pic.id = 'pic'; pic.src = photo(5); card.d.body.append(pic); card.place(pic, 900, 1300, 300, 200);
    for (const [k, v] of [['complete', true], ['naturalWidth', 300]]) Object.defineProperty(pic, k, { value: v });
    await card.hover(1000, 1400); assert.equal(card.host(), null, 'no photo control on vkvideo.ru');
    const home = standalone(); home.w.history.replaceState({}, '', '/'); await home.hover(...home.at()); assert.equal(home.host(), null, 'only an opened video page');
    const clips = clipFeed(); await clips.sync(); await clips.hover(700, 1200); assert.equal(clips.host(), null, 'clips keep their own rail only');
  });

  // The opened page's player can leave its blob/unresolved source for a direct progressive file while playing. The page-player proof, not the source, owns the video; the browser menu keeps reading
  // that file as a direct video (NOT_VIDEO). A direct file elsewhere on the page, a second player, a covered player and a changed source never get the action.
  const DIRECT = 'https://vkuser.net/c1/player/selected.mp4', DIRECT2 = 'https://vkuser.net/c1/player/other.mp4';
  const playerOf = (p) => p.$('c0host0').shadowRoot.querySelector('video');
  await test('HOTFIX112: fullscreen entry removes the VK player control and blocks hover, focus and a retained click until exit', async () => {
    const p = standalone(); let fullscreen = null;
    Object.defineProperty(p.d, 'fullscreenElement', { get: () => fullscreen });
    await p.hover(...p.at()); const old = p.buttons(); assert(old);
    fullscreen = p.$('c0host0'); p.d.dispatchEvent(new p.w.Event('fullscreenchange', { bubbles: true }));
    assert.equal(p.host(), null, 'the control is removed on entry without another mouse move');
    await p.hover(...p.at()); assert.equal(p.host(), null, 'hover cannot show it during fullscreen');
    p.$('c0host0').dispatchEvent(new p.w.FocusEvent('focusin', { bubbles: true, composed: true }));
    assert.equal(p.host(), null, 'keyboard focus cannot show it during fullscreen');
    p.click(old.one); await p.idle(50); assert.equal(message(p, 'VK_INLINE_SAVE').length, 0);
    fullscreen = null; p.d.dispatchEvent(new p.w.Event('fullscreenchange', { bubbles: true }));
    await p.hover(...p.at()); assert(p.buttons(), 'the proven player is reachable after exit');
    p.click(p.buttons().one); await p.settle(1); assert.deepEqual(p.exported(), [prog(GROUP)]);
  });
  await test('HOTFIX112: fullscreen suppresses VK clip/card rails and reinjection does not revive them', async () => {
    for (const make of [clipFeed, cardsPage]) {
      const p = make(); if (make === cardsPage) p.$('th0').dispatchEvent(new p.w.MouseEvent('pointerover', { bubbles: true }));
      const sync = () => p.sync ? p.sync() : sleep(280);
      await sync(); assert(p.rail().length, 'initial rail');
      let fullscreen = p.d.body; Object.defineProperty(p.d, 'fullscreenElement', { get: () => fullscreen });
      p.d.dispatchEvent(new p.w.Event('fullscreenchange', { bubbles: true }));
      assert.equal(p.rail().length, 0, 'rails disappear immediately');
      await sync(); assert.equal(p.rail().length, 0, 'poll cannot restore them');
      p.inject(); await sync(); assert.equal(p.rail().length, 0, 'reinjection respects fullscreen');
      fullscreen = null; p.d.dispatchEvent(new p.w.Event('fullscreenchange', { bubbles: true }));
      if (make === cardsPage) p.$('th0').dispatchEvent(new p.w.MouseEvent('pointerover', { bubbles: true }));
      await sync(); assert(p.rail().length, 'rail returns after exit');
    }
  });
  await test('VK Video page: the opened player keeps its inline Download when its source is a direct progressive file (fresh hover and keyboard focus), saved by the page identity', async () => {
    const p = standalone(); playerOf(p).setAttribute('src', DIRECT);
    await p.hover(...p.at()); assert(p.buttons(), 'Download on the direct-source player');
    p.click(p.buttons().one); await p.settle(1);
    assert.deepEqual(p.forms(), [[GROUP, null]], 'the page identity, no access value'); assert.deepEqual(p.exported(), [prog(GROUP)], 'the same file as the unresolved player');
    assert(!p.calls.some((c) => c.url === DIRECT), 'the playback file itself is not fetched');
    const k = standalone(); playerOf(k).setAttribute('src', DIRECT);
    k.$('c0host0').dispatchEvent(new k.w.FocusEvent('focusin', { bubbles: true, composed: true })); await sleep(30);
    assert(k.buttons(), 'keyboard focus on the opened player shows the control');
  });
  await test('VK Video page: a source change after the control was shown never saves under the old proof, and the next hover proves the player in its new state', async () => {
    for (const [from, to] of [['blob:https://vk.ru/00aaaa-bbbb', DIRECT], [DIRECT, 'blob:https://vkvideo.ru/again'], [DIRECT, ''], ['', DIRECT]]) {
      const p = standalone(), v = playerOf(p); if (from) v.setAttribute('src', from); else v.removeAttribute('src');
      await p.hover(...p.at()); const shown = p.buttons(); assert(shown, 'shown for ' + (from || '(none)'));
      if (to) v.setAttribute('src', to); else v.removeAttribute('src');
      p.click(shown.one); await p.idle(150);
      assert.deepEqual(p.exported(), [], 'the earlier control saves nothing: ' + (from || '(none)') + ' -> ' + (to || '(none)')); assert.equal((p.vkRequests || []).length, 0);
      assert.equal(p.host(), null, 'the earlier control is withdrawn');
      await p.hover(...p.at()); assert(p.buttons(), 'the next hover shows it again');
      p.click(p.buttons().one); await p.settle(1); assert.deepEqual(p.exported(), [prog(GROUP)]);
    }
  });
  await test('VK Video page: a direct-source player beside a second player, in a covered page or off the opened page, and a direct file that is not the page player get no control', async () => {
    const two = standalone(); playerOf(two).setAttribute('src', DIRECT);
    const other = two.d.createElement('video'); other.id = 'rec'; other.setAttribute('src', DIRECT2); Object.defineProperty(other, 'currentSrc', { get() { return this.getAttribute('src'); } });
    two.d.body.append(other); two.place(other, 900, 900, 300, 200);
    await two.hover(...two.at()); assert.equal(two.host(), null, 'two players: the page proof names none');
    await two.hover(1000, 1000); assert.equal(two.host(), null, 'the neighbour is not the page player either');
    const adSrc = standalone(); playerOf(adSrc).setAttribute('src', DIRECT); adSrc.$('c0host0').shadowRoot.querySelector('.ads-container video').setAttribute('src', 'blob:https://vkvideo.ru/ad');
    await adSrc.hover(...adSrc.at()); assert.equal(adSrc.host(), null, 'a sourced ad video is a second player');
    const covered = standalone(); playerOf(covered).setAttribute('src', DIRECT);
    const dlg = covered.d.createElement('div'); dlg.setAttribute('role', 'dialog'); covered.d.body.append(dlg); covered.place(dlg, 0, 0, 1400, 2400, 9);
    await covered.hover(...covered.at()); assert.equal(covered.host(), null, 'a dialog over the page covers the player');
    const home = standalone(); playerOf(home).setAttribute('src', DIRECT); home.w.history.replaceState({}, '', '/'); await home.hover(...home.at()); assert.equal(home.host(), null, 'only an opened video page');
    const inPost = standalone(); playerOf(inPost).setAttribute('src', DIRECT); inPost.$('c0').setAttribute('data-post-id', `-1_2`);
    await inPost.hover(...inPost.at()); assert.equal(inPost.host(), null, 'a post-owned player without a declaration is not the opened page player');
    for (const p of [two, adSrc, covered, home, inPost]) assert.deepEqual(p.exported(), []);
  });
  await test('VK Video page: the browser menu still reads the direct file as a direct video, not as the page player', async () => {
    const p = standalone(); playerOf(p).setAttribute('src', DIRECT);
    p.press(...p.at()); await p.menu({ srcUrl: DIRECT, mediaType: 'video' }); await p.idle(150);
    assert.equal((p.vkRequests || []).length, 0, 'no page-identity resolution from the menu for a direct file');
  });

  await test('VK Video page: a lone unrelated direct video cannot borrow the opened page identity while the main player is absent', async () => {
    const p = standalone(); playerOf(p).remove();
    const other = p.d.createElement('video'); other.className = 'player-media'; other.setAttribute('src', DIRECT2);
    Object.defineProperty(other, 'currentSrc', { get() { return this.getAttribute('src') || ''; } });
    p.d.body.append(other); p.place(other, 900, 900, 300, 200);
    await p.hover(1000, 1000);
    const shown = p.buttons(); if (shown) { p.click(shown.one); await p.settle(1); }
    assert.deepEqual(p.exported(), [], 'the hovered neighbour must not download the opened page video');
    assert.equal(p.host(), null, 'one remaining video is not proof of page ownership');
    assert.equal((p.vkRequests || []).length, 0, 'no page metadata request for an unrelated video');
  });

  await test('VK Video page: card and advertisement ancestry cannot pose as the main player even when their video uses its classes', async () => {
    for (const kind of ['card', 'ad']) {
      const p = standalone(), host = p.$('c0vkp0'), v = playerOf(p); v.setAttribute('src', DIRECT2);
      const wrapper = p.d.createElement('div');
      if (kind === 'card') {
        wrapper.setAttribute('data-testid', 'video_card_layout');
        const link = p.d.createElement('a'); link.setAttribute('data-testid', 'video_card_thumb'); link.href = '/video' + CARDS[0];
        wrapper.append(link); link.append(host); p.place(link, 200, 100, 800, 450);
      } else { wrapper.className = 'ads-container'; wrapper.setAttribute('data-testid', 'ad-container'); wrapper.append(host); }
      p.d.body.append(wrapper); p.place(wrapper, 200, 100, 800, 450);
      await p.hover(...p.at());
      assert.equal(p.host(), null, kind + ' must not get the shared opened-player control');
      host.dispatchEvent(new p.w.FocusEvent('focusin', { bubbles: true, composed: true })); await sleep(30);
      assert.equal(p.host(), null, kind + ' focus must not borrow the page-player identity');
      assert.deepEqual(p.exported(), []); assert.equal((p.vkRequests || []).length, 0);
    }
  });

  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
})();
