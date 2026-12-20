'use strict';
// UNIVERSAL-SELECTION-01: (1) srcset tokenization/descriptor validity per WHATWG "parsing a srcset attribute" in worker/page_selection.js
// parseSrcset (URL[] contract and the existing compatibility ranking kept); (2) the exact selected node inside open/closed shadow roots.
// SYNTHETIC: production modules run in a Node VM / jsdom; chrome.dom is simulated where named. No native or live-site claim.
const fs = require('fs'), path = require('path'), vm = require('vm'), assert = require('assert/strict');
const ROOT = path.resolve(__dirname, '..'), code = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
let passed = 0, failed = 0;
const test = async (name, fn) => { try { await fn(); passed++; console.log('PASS ' + name); } catch (e) { failed++; process.exitCode = 1; console.log('FAIL ' + name + ': ' + String(e && e.message || e).split('\n')[0]); } };
const box = { URL, console, TextEncoder }; vm.createContext(box); vm.runInContext(code('worker/page_selection.js'), box);
const parse = (s, base = 'https://example.test/gallery/') => Array.from(box.parseSrcset(s, base));
const { createRequire } = require('module'), { JSDOM } = createRequire(path.join(ROOT, 'ui/package.json'))('jsdom');
const { createTestEnv } = require('./test_context_target_avatar');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms)), PNG = fs.readFileSync(path.join(ROOT, 'icons/128.png'));
const MP4 = new Uint8Array([0, 0, 0, 0x1c, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d, 0, 0, 2, 0, 0x69, 0x73, 0x6f, 0x6d, 0x69, 0x73, 0x6f, 0x32, 0x6d, 0x70, 0x34, 0x31]);
const SMALL = 'https://cdn.example/small.jpg?sig=EXACT%2Bs', LARGE = 'https://cdn.example/large.jpg?sig=EXACT%2Bl';
const OG = 'https://cdn.example/og-cover.jpg', NEIGHBOUR = 'https://other.example/thumbs/small.jpg?n=1', NEIGHBOUR_HUGE = 'https://other.example/neighbour-huge.jpg';
const COMPACT = `${SMALL} 320w,${LARGE} 1600w`;
// Page shell: og:image and an unrelated neighbour whose file name matches the selected one (the old filename heuristic would take it).
const shell = (body) => `<meta property="og:image" content="${OG}"><main>${body}<img id="neighbour" src="${NEIGHBOUR}" srcset="${NEIGHBOUR_HUGE} 4000w"></main>`;

// jsdom page with readable shadow roots. Layout is a rect map; hit testing follows composed paint order and retargets each hit against the
// asking root (document or ShadowRoot), as Chrome does. chrome.dom.openOrClosedShadowRoot is SIMULATED ('ok' | 'none' | 'throw').
function build({ url = 'https://gallery.example/post/1', html, api = 'ok' } = {}) {
  const env = createTestEnv(), s = env.bgSandbox, dom = new JSDOM(html, { url, runScripts: 'outside-only', pretendToBeVisual: true });
  const p = { s, roots: new Map(), rects: new WeakMap(), fetched: [], exported: [], sent: [], docId: 'doc-1' };
  const setup = (w) => {
    const d = w.document, listeners = [];
    p.w = w; p.d = d; p.listeners = listeners;
    w.Element.prototype.getBoundingClientRect = function () { const b = p.rects.get(this) || { left: 0, top: 0, width: 0, height: 0 }; return { ...b, right: b.left + b.width, bottom: b.top + b.height, x: b.left, y: b.top }; };
    Object.defineProperty(w.HTMLImageElement.prototype, 'currentSrc', { configurable: true, get() { return this.getAttribute('data-current') || this.src; } });
    Object.defineProperty(w.HTMLMediaElement.prototype, 'currentSrc', { configurable: true, get() { return this.getAttribute('src') ? this.src : ''; } });
    const order = () => { const out = []; const visit = (el) => { out.push(el); const r = p.roots.get(el); if (r) for (const c of r.children) visit(c); for (const c of el.children) visit(c); }; visit(d.documentElement); return out; };
    const hits = (x, y) => order().filter((el) => { const b = el.getBoundingClientRect(); return b.width && x >= b.left && x <= b.right && y >= b.top && y <= b.bottom; }).reverse();
    const within = (r, scope) => { for (let n = scope; n; n = n.host ? n.host.getRootNode() : null) if (n === r) return true; return false; };
    const retarget = (e, scope) => { let n = e; while (!within(n.getRootNode(), scope)) n = n.getRootNode().host; return n; };
    const at = (scope, x, y) => [...new Set(hits(x, y).map((e) => retarget(e, scope)))];
    p.hits = hits;
    d.elementsFromPoint = (x, y) => at(d, x, y); d.elementFromPoint = (x, y) => at(d, x, y)[0] || null;
    w.ShadowRoot.prototype.elementsFromPoint = function (x, y) { return at(this, x, y); };
    w.ShadowRoot.prototype.elementFromPoint = function (x, y) { return at(this, x, y)[0] || null; };
    const wrappers = new WeakMap(), add = w.EventTarget.prototype.addEventListener;
    w.EventTarget.prototype.addEventListener = function (type, fn, opts) {
      if (typeof fn !== 'function') return add.call(this, type, fn, opts);
      if (!wrappers.has(fn)) wrappers.set(fn, (e) => fn(new Proxy(e, { get: (t, k) => (k === 'isTrusted' ? t.testTrusted === true : typeof t[k] === 'function' ? t[k].bind(t) : t[k]) })));
      return add.call(this, type, wrappers.get(fn), opts);
    };
    w.chrome = {
      runtime: { id: s.chrome.runtime.id, onMessage: { addListener: (fn) => listeners.push(fn), removeListener() {} }, sendMessage: async (msg) => { p.sent.push(msg); } },
      storage: { local: { get: async () => ({ uiLanguage: 'en' }) }, onChanged: { addListener() {} } }, i18n: { getUILanguage: () => 'en' }
    };
    if (api !== 'none') w.chrome.dom = { openOrClosedShadowRoot: (el) => { if (api === 'throw') throw Error('denied'); return p.roots.get(el) || null; } };
    w.eval(code('lib/debug_journal.js'));
    w.eval(code('content/content_context_target.js'));
  };
  setup(dom.window);
  p.attach = (host, mode, inner) => { const r = host.attachShadow({ mode }); r.innerHTML = inner; p.roots.set(host, r); return r; };
  p.box = (el, left, top, width, height) => { p.rects.set(el, { left, top, width, height }); return el; };
  p.q = (sel, root = p.d) => root.querySelector(sel);
  // the worker: REAL admission and resolution; executeScript runs the serialized function in the CURRENT document of the frame
  s.TextDecoder = TextDecoder; s.Buffer = Buffer;
  s.chrome.tabs.get = async (id) => ({ id, url: p.w.location.href });
  s.chrome.storage.local.get = async (k) => ({ ...(k && typeof k === 'object' && !Array.isArray(k) ? k : {}), askMp4Format:false });
  s.chrome.scripting.executeScript = async (call) => {
    if (call.target.documentIds && !call.target.documentIds.includes(p.docId)) throw Error('No document with id');
    return [{ result: p.w.eval('(' + call.func + ')')(...(call.args || [])), documentId: p.docId, frameId: 0 }];
  };
  s.chrome.tabs.sendMessage = async () => undefined;
  const served = { [SMALL]: PNG, [LARGE]: PNG, [OG]: PNG, [NEIGHBOUR]: PNG, [NEIGHBOUR_HUGE]: PNG };
  s.fetch = async (raw, o = {}) => {
    p.fetched.push(raw);
    const video = /\.mp4(\?|$)/.test(raw), bytes = video ? MP4 : served[raw] || (/^https:\/\/cdn\.example\//.test(raw) ? PNG : null);
    if (!bytes) return new Response('missing', { status: 404 });
    return new Response(o.method === 'HEAD' ? null : bytes, { headers: { 'content-type': video ? 'video/mp4' : 'image/png', 'content-length': String(bytes.length) } });
  };
  s.managedDownload = async (options) => { const r = await s.fetch(options.url, { method: 'GET' }); if (!r.ok) throw Error('HTTP_ERROR'); p.exported.push(options.url); return s.chrome.downloads.download(options); };
  // a real right-click: the browser's hit node (inside any root) receives the trusted, composed right press and contextmenu
  p.rightClick = (x, y, { trusted = true } = {}) => {
    const t = p.hits(x, y)[0];
    for (const type of ['mousedown', 'contextmenu']) {
      const e = new p.w.MouseEvent(type, { bubbles: true, cancelable: true, composed: true, button: 2, clientX: x, clientY: y });
      if (type === 'contextmenu') Object.defineProperty(e, 'pointerType', { value: 'mouse' });
      e.testTrusted = trusted; t.dispatchEvent(e);
    }
    return t;
  };
  // the keyboard menu key: contextmenu at the focused element; Chrome (observed in Helium) sends button -1 with pointerType 'mouse', the Pointer
  // Events spec pointerType ''. Its coordinates are not the user's choice.
  p.keyMenu = (focused, x, y, form = 'chrome') => {
    focused.focus();
    const e = new p.w.MouseEvent('contextmenu', { bubbles: true, cancelable: true, composed: true, clientX: x, clientY: y, button: form === 'chrome' ? -1 : 0 });
    Object.defineProperty(e, 'pointerType', { value: form === 'chrome' ? 'mouse' : '' }); e.testTrusted = true; focused.dispatchEvent(e);
  };
  p.cap = () => p.w.__imageSaverContextTarget;
  p.save = async (srcUrl, { mediaType = 'image', wait = 1500 } = {}) => {
    await s.onContextMenuClicked({ menuItemId: srcUrl ? 'save-image-item' : 'save-css-media-item', srcUrl, pageUrl: p.w.location.href, frameId: 0, mediaType }, { id: 1, url: p.w.location.href });
    for (let i = 0; i < wait / 10 && !p.exported.length; i++) await sleep(10);
  };
  // the frame navigates: a new document with its own (fresh) capture script; the old selection must not carry over
  p.navigate = () => { p.docId = 'doc-2'; setup(new JSDOM(html, { url, runScripts: 'outside-only', pretendToBeVisual: true }).window); };
  return p;
}
// one selected image inside a host (mode: 'open' | 'closed'), host at (100,100) 340x260 with 10px padding, inner image 320x240
function imageInRoot(mode, { api = 'ok', inner = `<img id="inner" src="${SMALL}" srcset="${COMPACT}">`, url } = {}) {
  const p = build({ html: shell('<section id="post-a"><x-media id="host"></x-media></section><section id="post-b"></section>'), api, url });
  const host = p.box(p.q('#host'), 100, 100, 340, 260), root = p.attach(host, mode, inner);
  for (const el of root.querySelectorAll('*')) p.box(el, 110, 110, 320, 240);
  p.box(p.q('#neighbour'), 500, 100, 200, 150);
  return { p, host, root, img: root.querySelector('img'), video: root.querySelector('video') };
}
const noFetch = (p) => { assert.deepEqual(p.exported, []); assert(!p.fetched.includes(NEIGHBOUR_HUGE) && !p.fetched.includes(OG), 'no neighbour/OG request: ' + p.fetched.join(' ')); };

(async () => {
  // ---- Task 1: srcset ----
  await test('compact separators: "a 320w,b 1600w" and "a 1x,b 2x" are two candidates each; the larger comes first', async () => {
    assert.deepEqual(parse('small.jpg 320w,large.jpg 1600w'), ['https://example.test/gallery/large.jpg', 'https://example.test/gallery/small.jpg']);
    assert.deepEqual(parse('small.jpg 1x,large.jpg 2x'), ['https://example.test/gallery/large.jpg', 'https://example.test/gallery/small.jpg']);
  });
  await test('ASCII whitespace (tab, newline, form feed) separates URL and descriptors; leading/trailing commas and spaces are skipped', async () => {
    assert.deepEqual(parse(' ,\n\tsmall.jpg\t320w ,\f large.jpg\n1600w , '), ['https://example.test/gallery/large.jpg', 'https://example.test/gallery/small.jpg']);
  });
  await test('commas inside a URL token stay in the URL: Cloudinary transforms, "a.jpg,b.jpg 2x" is ONE candidate, a data URL keeps its comma', async () => {
    assert.deepEqual(parse('https://res.cloudinary.com/demo/image/upload/w_800,c_fill/a.jpg 800w, https://res.cloudinary.com/demo/image/upload/w_1600,c_fill/a.jpg 1600w'),
      ['https://res.cloudinary.com/demo/image/upload/w_1600,c_fill/a.jpg', 'https://res.cloudinary.com/demo/image/upload/w_800,c_fill/a.jpg']);
    assert.deepEqual(parse('a.jpg,b.jpg 2x'), ['https://example.test/gallery/a.jpg,b.jpg']);
    assert.deepEqual(parse('data:image/png;base64,iVBORw0KGgo= 1x'), ['data:image/png;base64,iVBORw0KGgo=']);
  });
  await test('trailing commas of a URL token end that candidate (descriptorless), they are stripped from the URL', async () => {
    assert.deepEqual(parse('a.jpg,, b.jpg 2x'), ['https://example.test/gallery/b.jpg', 'https://example.test/gallery/a.jpg']);
  });
  await test('descriptorless single and multiple candidates are kept', async () => {
    assert.deepEqual(parse('photo.jpg'), ['https://example.test/gallery/photo.jpg']);
    assert.deepEqual(parse('one.jpg, two.jpg 2x'), ['https://example.test/gallery/two.jpg', 'https://example.test/gallery/one.jpg']);
  });
  await test('density uses floating-point syntax: .5x, 1.5x and exponent forms are valid; a negative density is dropped', async () => {
    assert.deepEqual(parse('half.jpg .5x, big.jpg 1.5e0x, one.jpg 1x'), ['https://example.test/gallery/big.jpg', 'https://example.test/gallery/one.jpg', 'https://example.test/gallery/half.jpg']);
    assert.deepEqual(parse('neg.jpg -1x, ok.jpg 1x'), ['https://example.test/gallery/ok.jpg']);
  });
  await test('invalid descriptors drop only their candidate: 1.5w, 0w, duplicate or conflicting w/x, unknown units, h without w', async () => {
    assert.deepEqual(parse('frac.jpg 1.5w, zero.jpg 0w, ok.jpg 640w'), ['https://example.test/gallery/ok.jpg']);
    assert.deepEqual(parse('dup.jpg 2x 2x, both.jpg 640w 2x, unit.jpg 3q, h.jpg 100h, ok.jpg 1x'), ['https://example.test/gallery/ok.jpg']);
    assert.deepEqual(parse('wh.jpg 640w 480h, d.jpg 2x'), ['https://example.test/gallery/d.jpg', 'https://example.test/gallery/wh.jpg']); // h beside w is valid
  });
  await test('separate candidates may use different units; the existing compatibility ranking (w as is, x ×1000, none 1) is kept', async () => {
    assert.deepEqual(parse('w.jpg 1600w, x.jpg 2x, n.jpg'), ['https://example.test/gallery/x.jpg', 'https://example.test/gallery/w.jpg', 'https://example.test/gallery/n.jpg']);
  });
  await test('parentheses in a descriptor are one token (future-compatible syntax) and do not split candidates', async () => {
    assert.deepEqual(parse('p.jpg 2x (foo, bar), ok.jpg 1x'), ['https://example.test/gallery/ok.jpg']);
  });
  await test('relative URLs resolve against the owning frame base; signed query bytes are preserved exactly', async () => {
    assert.deepEqual(parse('../img/a.jpg 1x', 'https://frame.example/sub/page.html'), ['https://frame.example/img/a.jpg']);
    const signed = 'https://cdn.example/a.jpg?X-Amz-Signature=ab%2Bcd%3D&Expires=1792400000&sig=EXACT%2B';
    assert.deepEqual(parse(`${signed} 2x, https://cdn.example/s.jpg 1x`), [signed, 'https://cdn.example/s.jpg']);
  });
  await test('overflowing density is invalid and cannot outrank a valid candidate', async () => {
    assert.deepEqual(parse('bad.jpg 1e309x, ok.jpg 2x'), ['https://example.test/gallery/ok.jpg']);
  });
  await test('empty, non-string and whitespace-only input give an empty list', async () => {
    for (const v of ['', '   ', ',,,', null, undefined, 42]) assert.deepEqual(parse(v), []);
  });

  await test('production save: a selected ordinary image with a compact srcset saves its large variant (not the small one, OG or the neighbour)', async () => {
    const p = build({ html: shell(`<img id="sel" src="${SMALL}" srcset="${COMPACT}">`) });
    p.box(p.q('#sel'), 110, 110, 320, 240); p.box(p.q('#neighbour'), 500, 100, 200, 150);
    p.rightClick(200, 200);
    await p.save(SMALL);
    assert.deepEqual(p.exported, [LARGE]);
    assert(!p.fetched.includes(NEIGHBOUR_HUGE), 'the neighbour is never requested');
  });

  // ---- Task 2: the exact selected node inside shadow roots ----
  for (const mode of ['open', 'closed']) {
    await test(`${mode} root: a trusted right-click captures the inner <img>, re-proves it and saves its large srcset variant with exact signed bytes`, async () => {
      const { p, img } = imageInRoot(mode);
      p.rightClick(200, 200);
      assert.equal(p.cap().ref.deref(), img); assert.equal(p.cap().media.url, SMALL); assert.equal(p.cap().media.check(), true);
      await p.save(SMALL);
      assert.deepEqual(p.exported, [LARGE]);
      assert(!p.fetched.includes(NEIGHBOUR_HUGE));
    });
  }
  await test('closed root: <picture> sources of the exact inner image are its metadata (document-wide selectors cannot see them)', async () => {
    const { p } = imageInRoot('closed', { inner: `<picture><source srcset="${SMALL} 1x, ${LARGE} 2x"><img id="inner" src="${SMALL}"></picture>` });
    p.rightClick(200, 200);
    await p.save(SMALL);
    assert.deepEqual(p.exported, [LARGE]);
  });
  await test('nested roots (open > closed, closed > closed): the innermost pressed image is captured and saved', async () => {
    for (const [outer, inner] of [['open', 'closed'], ['closed', 'closed']]) {
      const { p, root } = imageInRoot(outer, { inner: '<x-inner id="inner-host"></x-inner>' });
      const innerRoot = p.attach(root.querySelector('#inner-host'), inner, `<img id="deep" src="${SMALL}" srcset="${COMPACT}">`);
      p.box(innerRoot.querySelector('#deep'), 110, 110, 320, 240);
      p.rightClick(200, 200);
      assert.equal(p.cap().ref.deref(), innerRoot.querySelector('#deep'), `${outer} > ${inner}`);
      await p.save(SMALL);
      assert.deepEqual(p.exported, [LARGE], `${outer} > ${inner}`);
    }
  });
  await test('closed root: a declared progressive <video> is the selection and its exact address is saved', async () => {
    const clip = 'https://cdn.example/clip.mp4?sig=EXACT%2Bv';
    const { p, video } = imageInRoot('closed', { inner: `<video id="clip" src="${clip}"></video>` });
    p.rightClick(200, 200);
    assert.equal(p.cap().ref.deref(), video); assert.equal(p.cap().media.kind, 'video'); assert.equal(p.cap().media.url, clip);
    await p.save(clip, { mediaType: 'video' });
    assert.deepEqual(p.exported, [clip]);
  });
  await test('closed root: an overlay over its one owned player selects that player (existing overlay proof inside the root)', async () => {
    const clip = 'https://cdn.example/owned.mp4';
    const { p, root } = imageInRoot('closed', { inner: `<div id="wrap"><video id="clip" src="${clip}"></video><div id="overlay"></div></div>` });
    p.rightClick(200, 200);
    assert.equal(p.cap().ref.deref(), root.querySelector('#overlay'));
    assert.equal(p.cap().media.url, clip); assert.equal(p.cap().media.check(), true);
  });
  for (const api of ['none', 'throw']) {
    await test(`closed root with ${api === 'none' ? 'no chrome.dom API' : 'a throwing API'}: the host stays the target, nothing inside is selected, no neighbour/OG`, async () => {
      const { p, host } = imageInRoot('closed', { api });
      p.rightClick(200, 200);
      assert.equal(p.cap().ref.deref(), host); assert.equal(p.cap().media, null);
      await p.save(SMALL, { wait: 400 });
      assert(!p.fetched.includes(NEIGHBOUR_HUGE) && !p.exported.includes(NEIGHBOUR_HUGE) && !p.exported.includes(OG), p.exported.join(' '));
      assert(!p.exported.includes(LARGE), 'without the inner node its srcset is not read');
    });
  }
  await test('open root without the API keeps working through the ordinary shadowRoot', async () => {
    const { p, img } = imageInRoot('open', { api: 'none' });
    p.rightClick(200, 200);
    assert.equal(p.cap().ref.deref(), img);
  });
  await test('empty closed root and host padding: the host is the target, no media, no selection', async () => {
    const empty = imageInRoot('closed', { inner: '' });
    empty.p.rightClick(200, 200);
    assert.equal(empty.p.cap().ref.deref(), empty.host); assert.equal(empty.p.cap().media, null);
    const pad = imageInRoot('closed');
    pad.p.rightClick(104, 104); // inside the host, outside the inner image
    assert.equal(pad.p.cap().ref.deref(), pad.host); assert.equal(pad.p.cap().media, null); assert.equal(pad.p.cap().selectable, false);
  });
  await test('closed root: an overlay over two images selects nothing; an off-point image is not chosen', async () => {
    const two = imageInRoot('closed', { inner: `<div id="wrap"><img id="a" src="${SMALL}"><img id="b" src="${LARGE}"><div id="overlay"></div></div>` });
    two.p.box(two.root.querySelector('#a'), 110, 110, 160, 240); two.p.box(two.root.querySelector('#b'), 270, 110, 160, 240);
    two.p.rightClick(200, 200);
    assert.equal(two.p.cap().ref.deref(), two.root.querySelector('#overlay')); assert.equal(two.p.cap().media, null);
    const off = imageInRoot('closed', { inner: `<div id="wrap"><div id="caption"></div><img id="pic" src="${SMALL}"></div>` });
    off.p.box(off.root.querySelector('#wrap'), 110, 110, 320, 240); off.p.box(off.root.querySelector('#caption'), 110, 110, 320, 60); off.p.box(off.root.querySelector('#pic'), 110, 170, 320, 180);
    off.p.rightClick(200, 130); // on the caption above the image
    assert.equal(off.p.cap().ref.deref(), off.root.querySelector('#caption')); assert.equal(off.p.cap().media, null);
  });
  await test('closed root: an unrelated consent modal pressed over the host selects nothing; one added after the gesture refuses the save', async () => {
    const { p } = imageInRoot('closed');
    const modal = p.d.createElement('div'); modal.id = 'consent'; modal.setAttribute('role', 'dialog');
    p.d.body.append(modal); p.box(modal, 0, 0, 1024, 900);
    p.rightClick(200, 200);
    assert.equal(p.cap().ref.deref(), modal); assert.equal(p.cap().media, null);
    const late = imageInRoot('closed');
    late.p.rightClick(200, 200);
    const cover = late.p.d.createElement('div'); late.p.d.body.append(cover); late.p.box(cover, 0, 0, 1024, 900);
    await late.p.save(SMALL, { wait: 400 });
    noFetch(late.p); assert(!late.p.fetched.includes(SMALL) && !late.p.fetched.includes(LARGE));
  });
  for (const mode of ['open', 'closed']) {
    await test(`${mode} root: a cover added after capture invalidates the exact selection before any fetch`, async () => {
      const { p } = imageInRoot(mode);
      p.rightClick(200, 200);
      assert.equal(p.cap().media.check(), true);
      const cover = p.d.createElement('div'); p.d.body.append(cover); p.box(cover, 0, 0, 1024, 900);
      assert.equal(p.cap().media.check(), false);
      await p.save(SMALL, { wait: 400 });
      assert.deepEqual(p.fetched, []); assert.deepEqual(p.exported, []);
    });
    await test(`${mode} root: selected image without variants never borrows document OG when its neighbours are hidden from document selectors`, async () => {
      const { p, root } = imageInRoot(mode, { inner: `<img id="inner" src="${SMALL}"><img id="other" src="${LARGE}">` });
      p.box(root.querySelector('#other'), 270, 110, 160, 240);
      p.box(p.q('#neighbour'), 0, 0, 0, 0);
      p.rightClick(200, 200);
      await p.save(SMALL);
      assert.deepEqual(p.exported, [SMALL]); assert(!p.fetched.includes(OG));
    });
  }
  await test('closed root: a replaced source, a replaced host/root and a host reparented with the identical source all refuse the save', async () => {
    const src = imageInRoot('closed');
    src.p.rightClick(200, 200); src.img.setAttribute('src', 'https://cdn.example/replaced.jpg');
    await src.p.save(SMALL, { wait: 400 }); noFetch(src.p); assert(!src.p.fetched.length, src.p.fetched.join(' '));
    const rep = imageInRoot('closed');
    rep.p.rightClick(200, 200);
    const fresh = rep.p.d.createElement('x-media'); rep.host.replaceWith(fresh); rep.p.box(fresh, 100, 100, 340, 260);
    const freshRoot = rep.p.attach(fresh, 'closed', `<img id="inner" src="${SMALL}" srcset="${COMPACT}">`); rep.p.box(freshRoot.firstChild, 110, 110, 320, 240);
    await rep.p.save(SMALL, { wait: 400 }); noFetch(rep.p); assert(!rep.p.fetched.length, rep.p.fetched.join(' '));
    const moved = imageInRoot('closed');
    moved.p.rightClick(200, 200);
    moved.p.q('#post-b').append(moved.host); // same host, same root, same <img>, same rects: now in another post
    await moved.p.save(SMALL, { wait: 400 }); noFetch(moved.p); assert(!moved.p.fetched.length, moved.p.fetched.join(' '));
    // the same with the image deeper in its root than the ancestor depth: only the recorded shadow boundary (host and its parent) shows the move
    const deep = imageInRoot('closed', { inner: `${'<div>'.repeat(9)}<img id="inner" src="${SMALL}" srcset="${COMPACT}">${'</div>'.repeat(9)}` });
    deep.p.rightClick(200, 200); assert.equal(deep.p.cap().ref.deref(), deep.img);
    deep.p.q('#post-b').append(deep.host);
    await deep.p.save(SMALL, { wait: 400 }); noFetch(deep.p); assert(!deep.p.fetched.length, deep.p.fetched.join(' '));
  });
  await test('deep root: moving the stable host wrapper to another post invalidates capture even at the same point', async () => {
    const { p, host, img } = imageInRoot('closed', { inner: `${'<div>'.repeat(9)}<img id="inner" src="${SMALL}" srcset="${COMPACT}">${'</div>'.repeat(9)}` });
    const wrapper = p.d.createElement('div'); host.replaceWith(wrapper); wrapper.append(host);
    p.rightClick(200, 200); assert.equal(p.cap().ref.deref(), img); assert.equal(p.cap().media.check(), true);
    p.q('#post-b').append(wrapper);
    assert.equal(p.cap().media.check(), false);
    await p.save(SMALL, { wait: 400 }); assert.deepEqual(p.fetched, []);
  });
  await test('deep root: moving an internal wrapper between shadow posts invalidates the full selected ancestry', async () => {
    const { p, root, img } = imageInRoot('closed', { inner: `<article id="a">${'<div>'.repeat(9)}<img id="inner" src="${SMALL}" srcset="${COMPACT}">${'</div>'.repeat(9)}</article><article id="b"></article>` });
    p.box(root.querySelector('#b'), 500, 100, 200, 150);
    p.rightClick(200, 200); assert.equal(p.cap().ref.deref(), img); assert.equal(p.cap().media.check(), true);
    root.querySelector('#b').append(root.querySelector('#a').firstElementChild);
    assert.equal(p.cap().media.check(), false);
    await p.save(SMALL, { wait: 400 }); assert.deepEqual(p.fetched, []);
  });
  await test('host ancestry beyond the ownership bound refuses capture instead of proving a truncated chain', async () => {
    const { p, host } = imageInRoot('closed');
    let parent = p.q('#post-a');
    for (let i = 0; i < 34; i++) { const div = p.d.createElement('div'); parent.append(div); parent = div; }
    parent.append(host); p.rightClick(200, 200);
    assert.equal(p.cap(), null);
    await p.save(SMALL, { wait: 400 }); assert.deepEqual(p.fetched, []);
  });
  await test('generic closed root: a same-size consent dialog cannot own a sibling image behind it', async () => {
    const { p, root } = imageInRoot('closed', { inner: `<img id="inner" src="${SMALL}"><div id="consent" role="dialog">Consent</div>` });
    p.rightClick(200, 200); assert.equal(p.cap().ref.deref(), root.querySelector('#consent')); assert.equal(p.cap().media, null);
    await p.save(null, { wait: 400 }); assert.deepEqual(p.fetched, []); assert.deepEqual(p.exported, []);
  });
  await test('generic viewing dialog may select its own image through a closed-root overlay', async () => {
    const { p, host } = imageInRoot('closed', { inner: `<img id="inner" src="${SMALL}"><div id="overlay"></div>` });
    const dialog = p.d.createElement('div'); dialog.setAttribute('role', 'dialog'); host.replaceWith(dialog); dialog.append(host);
    p.rightClick(200, 200); assert.equal(p.cap().media.url, SMALL); assert.equal(p.cap().media.check(), true);
    await p.save(null); assert.deepEqual(p.exported, [SMALL]);
  });
  await test('a slotted overlay over a closed-root player: the menu is offered (hint) but no media is chosen from the root', async () => {
    const { p, host } = imageInRoot('closed', { inner: `<video id="clip" src="https://cdn.example/slot.mp4"></video><slot></slot>` });
    const overlay = p.d.createElement('div'); host.append(overlay); p.box(overlay, 100, 100, 340, 260);
    p.rightClick(200, 200);
    assert.equal(p.cap().ref.deref(), overlay); assert.equal(p.cap().media, null); assert.equal(p.cap().selectable, true);
  });
  await test('frame navigation after the right-click: the new document holds no selection, the save is refused', async () => {
    const { p } = imageInRoot('closed');
    p.rightClick(200, 200);
    p.navigate();
    await p.save(SMALL, { wait: 400 });
    noFetch(p); assert(!p.fetched.length, p.fetched.join(' '));
  });
  await test('synthetic (untrusted) right-click records nothing and saves nothing', async () => {
    const { p } = imageInRoot('closed');
    p.rightClick(200, 200, { trusted: false });
    assert.equal(p.cap(), null);
    await p.save(SMALL, { wait: 400 });
    noFetch(p); assert(!p.fetched.length);
  });
  await test('keyboard menu: the focused inner element is the selection, never the element under the reported coordinates', async () => {
    for (const mode of ['open', 'closed']) for (const form of ['chrome', 'spec']) {
      const { p, root } = imageInRoot(mode, { inner: `<img id="a" tabindex="0" src="${SMALL}"><img id="b" src="${LARGE}">` });
      p.box(root.querySelector('#a'), 110, 110, 160, 240); p.box(root.querySelector('#b'), 270, 110, 160, 240);
      p.keyMenu(root.querySelector('#a'), 300, 200, form); // coordinates over #b
      assert.equal(p.cap().ref.deref(), root.querySelector('#a'), form);
      assert.equal(p.cap().media.url, SMALL); assert.equal(p.cap().media.check(), true);
    }
  });
  await test('pointer hint over a closed-root image names that image (the menu label agrees with the later capture)', async () => {
    const { p } = imageInRoot('closed');
    const e = new p.w.MouseEvent('pointermove', { bubbles: true, composed: true, clientX: 200, clientY: 200 }); e.testTrusted = true;
    p.hits(200, 200)[0].dispatchEvent(e);
    await sleep(200);
    const hint = p.sent.filter((m) => m.action === 'CONTEXT_TARGET_STATE').at(-1);
    assert(hint && hint.selectable === true && hint.media && hint.media.url === SMALL, JSON.stringify(hint));
  });
  await test('a linked closed-root image: the link outside the root still proves the claimed link (composed ancestors)', async () => {
    const p = build({ html: shell(`<a id="link" href="https://gallery.example/photo/7"><x-media id="host"></x-media></a>`) });
    const host = p.box(p.q('#host'), 100, 100, 340, 260), root = p.attach(host, 'closed', `<img id="inner" src="${SMALL}" srcset="${COMPACT}">`);
    p.box(root.firstChild, 110, 110, 320, 240); p.box(p.q('#link'), 100, 100, 340, 260); p.box(p.q('#neighbour'), 500, 100, 200, 150);
    p.rightClick(200, 200);
    assert.equal(p.w.eval('(' + box.verifyContextOwner + ')')({ src: SMALL, link: 'https://gallery.example/photo/7' }), 'proven');
  });
  await test('no generic inline control is injected into the page or the root by capture, hint or save', async () => {
    const { p, root } = imageInRoot('closed');
    const before = [p.d.body.innerHTML, root.innerHTML];
    p.rightClick(200, 200); await p.save(SMALL);
    assert.deepEqual([p.d.body.innerHTML, root.innerHTML], before);
  });

  // ---- SELECTED-METADATA-21: JSON-LD gaps of the selected image. SYNTHETIC: the production extractDomImageMetadata in jsdom, then the real worker path ----
  // Limits of the harvesting path (worker/page_selection.js): 8 scripts, 128 KiB each, 256 values per script, depth 6, 8 flat addresses and, separately, 8 followed references per document (16 JSON-LD addresses at most).
  const DOC = 'https://gallery.example/post/1', ORIG = 'https://cdn.example/full/original.jpg?sig=EXACT%2Bvalue&expires=123', PLAIN = 'https://cdn.example/full/plain.jpg';
  const ld = (data) => `<script type="application/ld+json">${typeof data === 'string' ? data : JSON.stringify(data)}</script>`;
  const img = (attrs = '') => `<img id="sel" src="${SMALL}" ${attrs}>`;
  const graph = (...nodes) => ({ '@context': 'https://schema.org', '@graph': nodes });
  const imageNode = (id, url) => ({ '@type': 'ImageObject', '@id': id, contentUrl: url });
  const extract = (html, { url = DOC, src = SMALL } = {}) => {
    const w = new JSDOM(html, { url, runScripts: 'outside-only' }).window;
    w.HTMLElement.prototype.getBoundingClientRect = () => ({ width: 640, height: 480, left: 0, top: 0, right: 640, bottom: 480, x: 0, y: 0 });
    w.eval(code('worker/page_selection.js'));
    const out = JSON.parse(JSON.stringify(w.extractDomImageMetadata(src))); w.close(); return out; // plain host-realm copy for deepEqual
  };
  const metaOf = (...parts) => extract(parts.join('')).pageMeta;
  const e2e = async (html, { url = DOC, setup } = {}) => {
    const p = build({ html, url }); p.box(p.q('#sel'), 110, 110, 320, 240); if (setup) setup(p);
    p.rightClick(200, 200); await p.save(SMALL, { wait: 600 }); return p;
  };
  const onlyDeclared = (p, ...urls) => { assert.deepEqual(p.exported, urls); assert(p.fetched.every((u) => [SMALL, ...urls].includes(u)), 'unrelated request: ' + p.fetched.join(' ')); };

  await test('JSON-LD address: an image file stays eligible with a signed query, fragment and relative form; the declared string is kept byte for byte', () => {
    for (const raw of [ORIG, PLAIN, ORIG + '#top', '/full/o.JPEG?sig=a%2Fb%3D', 'full/o.webp#frag', '../x/o.gif?a=1&a=2#f', 'http://cdn.example/full/plain-http.jpg'])
      assert.deepEqual(metaOf(img(), ld({ '@type': 'ImageObject', contentUrl: raw })), [raw], raw);
    assert.deepEqual(metaOf(img(), ld({ '@type': 'Article', image: [ORIG, { '@type': 'ImageObject', contentUrl: PLAIN }] })), [ORIG, PLAIN]);
    assert.deepEqual(metaOf(img(), ld({ '@type': 'ImageObject', thumbnailUrl: PLAIN })), [PLAIN], 'the flat thumbnailUrl/image/contentUrl shapes keep working');
    assert.deepEqual(metaOf(img(), ld({ '@type': 'ImageObject', contentUrl: ` ${PLAIN}\n` })), [PLAIN], 'surrounding whitespace is not part of the address');
    assert.deepEqual(metaOf(`<meta property="og:image" content="${ORIG}">`, img(), ld({ '@type': 'ImageObject', contentUrl: ORIG })), [ORIG], 'an address already taken from og:image is not added twice');
    assert.deepEqual(metaOf(img(), ld({ '@type': 'ImageObject', contentUrl: 'https://cdn.example/' + 'a'.repeat(4100) + '.jpg' })), [], 'an address over 4096 characters is no address');
  });
  await test('JSON-LD address: only a resolved http(s) path is a file; query-only extensions, other schemes, prose and unsupported types are no image address', () => {
    for (const bad of ['https://cdn.example/page?file=original.jpg', 'https://cdn.example/a.jpg.html', 'https://cdn.example/a.jpg/', 'data:image/png;base64,AAAA.png', 'ftp://cdn.example/a.jpg',
      'javascript:alert(1)//a.jpg', 'My holiday photo.jpg', 'https://cdn.example/a b.jpg', 'https://cdn.example/a\t.jpg', 'https://cdn.example/a%2Ejpg', 'https://cdn.example/a.avif',
      'https://cdn.example/logo.png', '', 42, null, { u: 1 }])
      assert.deepEqual(metaOf(img(), ld({ '@type': 'ImageObject', contentUrl: bad })), [], String(bad));
  });
  await test('JSON-LD graph: Article/WebPage.image -> local @id -> ImageObject.contentUrl is read when the root proves it describes this document', () => {
    const page = { '@type': 'WebPage', '@id': DOC, url: DOC, image: { '@id': '#selected-image' } };
    assert.deepEqual(metaOf(img(), ld(graph(page, imageNode('#selected-image', ORIG)))), [ORIG]);
    assert.deepEqual(metaOf(img(), ld(graph(imageNode(DOC + '#hero', ORIG), { ...page, image: { '@id': DOC + '#hero' } }))), [ORIG]);
    const article = { '@type': ['Article', 'NewsArticle'], '@id': DOC + '#article', mainEntityOfPage: { '@id': DOC + '#webpage' }, image: [{ '@id': '#a' }, { '@id': '#b' }] };
    assert.deepEqual(metaOf(img(), ld(graph(article, imageNode('#a', ORIG), imageNode('#b', PLAIN)))), [ORIG, PLAIN]);
    assert.deepEqual(metaOf(img(), ld(graph({ '@type': 'schema:BlogPosting', mainEntityOfPage: DOC + '/', image: { '@id': '#a' } }, imageNode('#a', ORIG))), `<link rel="canonical" href="${DOC}/">`), [ORIG]);
    assert.deepEqual(metaOf(img(), '<base href="https://cdn.example/post/">', ld(graph({ '@type': 'WebPage', url: DOC, image: { '@id': 'img' } }, imageNode('img', ORIG)))), [ORIG], 'one id, resolved the same way on both sides');
    for (const proof of [{ url: DOC }, { '@id': DOC + '#page' }, { mainEntityOfPage: DOC }, { mainEntityOfPage: { '@id': DOC } }]) // each proof alone is enough
      assert.deepEqual(metaOf(img(), ld(graph({ '@type': 'Article', ...proof, image: { '@id': '#a' } }, imageNode('#a', ORIG)))), [ORIG], JSON.stringify(proof));
    assert.deepEqual(metaOf(img(), ld(graph({ '@type': [{ toString: 1 }, 7], '@id': '#odd' }, { '@type': 'WebPage', url: DOC, image: { '@id': '#a' } }, imageNode('#a', ORIG)))), [ORIG], 'an odd @type on another node costs nothing');
    const product = { '@type': 'Product', image: Array.from({ length: 8 }, (_, i) => `https://cdn.example/p${i}.jpg`) };
    assert.deepEqual(metaOf(img(), ld(product), ld(graph({ '@type': 'WebPage', url: DOC, image: { '@id': '#a' } }, imageNode('#a', ORIG)))).slice(-1), [ORIG], 'flat metadata cannot use up the budget of a proven reference');
  });
  await test('JSON-LD graph: nothing borrows another document, an unrelated node, a non-image node, an unresolved/duplicate id or a reference loop', () => {
    const page = { '@type': 'WebPage', url: DOC, image: { '@id': '#a' } };
    const none = (...nodes) => assert.deepEqual(metaOf(img(), ld(graph(...nodes))), []);
    none({ ...page, url: 'https://gallery.example/post/2' }, imageNode('#a', ORIG));                    // another article/card
    none({ ...page, '@type': 'Product' }, imageNode('#a', ORIG)); none({ ...page, '@type': 'Organization' }, imageNode('#a', ORIG));
    none({ '@type': 'WebPage', image: { '@id': '#a' } }, imageNode('#a', ORIG));                          // proves nothing
    none(page, { '@type': 'VideoObject', '@id': '#a', contentUrl: PLAIN, thumbnailUrl: ORIG });         // video/audio previews
    none(page, { '@type': 'AudioObject', '@id': '#a', contentUrl: PLAIN }); none(page, { '@type': ['ImageObject', 'VideoObject'], '@id': '#a', contentUrl: PLAIN });
    none(page, { '@id': '#a', contentUrl: ORIG });                                                       // not explicitly an ImageObject
    none(page, imageNode('#missing', ORIG)); none(page, imageNode('#a', ORIG), imageNode('#a', PLAIN)); none(page, imageNode('#a', ORIG), imageNode('#a', ORIG));
    none({ ...page, '@id': DOC, image: { '@id': DOC } });                                                 // the root names itself: not an ImageObject
    none(page, { '@type': 'ImageObject', '@id': '#a', image: { '@id': '#b' }, thumbnailUrl: PLAIN }, { '@type': 'ImageObject', '@id': '#b', image: { '@id': '#a' } }); // an ImageObject's own links are never followed: a loop has nothing to walk
    for (const empty of [{ url: '' }, { '@id': '' }, { mainEntityOfPage: '' }, { mainEntityOfPage: { '@id': '' } }, { url: ' ' }, { '@id': '\n' }, { mainEntityOfPage: { '@id': '  ' } }]) none({ '@type': 'WebPage', image: { '@id': '#a' }, ...empty }, imageNode('#a', ORIG)); // '' is the document only to a URL parser, not a proof
    const longId = '#' + 'a'.repeat(5000);
    none({ ...page, image: { '@id': longId } }, imageNode(longId, ORIG));                                 // an id over 4096 characters names nothing
    const roots = Array.from({ length: 8 }, (_, i) => ({ '@type': 'WebPage', url: DOC, image: { '@id': '#none' + i } }));
    none(...roots, { '@type': 'WebPage', url: DOC, image: { '@id': '#a' } }, imageNode('#a', ORIG)); // at most 8 references are followed in the whole document, not per root
    none(page, imageNode('#a', { '@id': '#b' }), imageNode('#b', ORIG));                                  // contentUrl must be an address, not a node
    none(page, imageNode('#a', 'https://cdn.example/site-logo.png'));
    none(imageNode('#a', ORIG), imageNode('#b', PLAIN), { '@type': 'Organization', logo: imageNode('#c', PLAIN) }, { '@type': 'Article', url: 'https://gallery.example/other', image: PLAIN }); // unrelated neighbours
    assert.deepEqual(metaOf(img(), ld({ '@type': 'WebPage', url: DOC, image: { '@id': '#a' } }), ld(graph(imageNode('#a', ORIG)))), [], 'ids do not cross script elements');
  });
  await test('JSON-LD bounds: scripts, text, nodes, nesting and addresses are limited; hostile metadata drops only itself, never the direct srcset/data evidence', () => {
    const own = img(`srcset="${COMPACT}" data-original="${PLAIN}"`), obj = { '@type': 'ImageObject', contentUrl: ORIG };
    const kept = (r) => { assert(r, 'result'); assert.deepEqual(r.srcsetList, [COMPACT]); assert.deepEqual(r.dataAttrs, [PLAIN]); return r.pageMeta; };
    for (const bad of ['{"image": ', '[[[', 'null', '"x.jpg"', '{', '', '{"image":' + '['.repeat(200000)]) assert.deepEqual(kept(extract(own + ld(bad))), [], bad.slice(0, 20)); // a bare string is no JSON-LD node
    assert.deepEqual(kept(extract(own + ld({ ...obj, pad: 'a'.repeat(100 * 1024) }))), [ORIG], 'text under the limit');
    assert.deepEqual(kept(extract(own + ld({ ...obj, pad: 'a'.repeat(140 * 1024) }))), [], 'text over 128 KiB');
    assert.deepEqual(kept(extract(own + ld({ ...obj, pad: 'a'.repeat(140 * 1024) }) + ld({ '@type': 'ImageObject', contentUrl: PLAIN }))), [PLAIN], 'an oversized script does not stop the next one');
    const scripts = (n) => Array.from({ length: n }, (_, i) => ld({ image: `https://cdn.example/s${i}.jpg` })).join('');
    assert.equal(kept(extract(own + scripts(8))).length, 8); assert.equal(kept(extract(own + scripts(30))).length, 8, 'at most 8 addresses');
    const blank = (n) => Array.from({ length: n }, () => ld({ note: 1 })).join(''), last = ld(obj);
    assert.deepEqual(kept(extract(own + blank(7) + last)), [ORIG]); assert.deepEqual(kept(extract(own + blank(8) + last)), [], 'only the first 8 scripts are read');
    const nest = (n, leaf) => { let v = leaf; for (let i = 0; i < n; i++) v = { image: v }; return v; };
    assert.deepEqual(kept(extract(own + ld(nest(6, ORIG)))), [ORIG], 'depth 6'); assert.deepEqual(kept(extract(own + ld(nest(7, ORIG)))), [], 'depth 7'); assert.deepEqual(kept(extract(own + ld(nest(40, ORIG)))), []);
    const sized = (n) => { const flat = JSON.stringify({ ...obj, pad: '' }); return JSON.stringify({ ...obj, pad: 'a'.repeat(n - flat.length) }); };
    assert.equal(sized(131072).length, 131072); assert.deepEqual(kept(extract(own + ld(sized(131072)))), [ORIG], 'exactly 128 KiB'); assert.deepEqual(kept(extract(own + ld(sized(131073)))), [], 'one character more');
    assert.deepEqual(kept(extract(own + ld([...Array(254).fill(1), ORIG]))), [ORIG], '256 values'); assert.deepEqual(kept(extract(own + ld([...Array(255).fill(1), ORIG]))), [], '257 values');
    assert.deepEqual(kept(extract(own + ld('['.repeat(60000) + ']'.repeat(60000)))), [], 'deeply nested arrays under the text limit');
    assert.equal(kept(extract(own + ld({ image: Array.from({ length: 2000 }, (_, i) => `https://cdn.example/m${i}.jpg`) }))).length, 8);
    assert.deepEqual(kept(extract(own + ld({ image: [...Array(300).fill(1), ORIG] }))), [], 'values beyond 256 are not inspected');
    const filler = Array.from({ length: 300 }, (_, i) => ({ '@type': 'Thing', '@id': '#t' + i })), page = { '@type': 'WebPage', url: DOC, image: { '@id': '#a' } };
    assert.deepEqual(kept(extract(own + ld(graph(page, imageNode('#a', ORIG), ...filler.slice(0, 254))))), [ORIG], 'a unique graph at the 256-node limit');
    assert.deepEqual(kept(extract(own + ld(graph(...filler, page, imageNode('#a', ORIG))))), [], 'graph nodes beyond 256 are not inspected');
    assert.deepEqual(kept(extract(own + ld(graph(imageNode('#a', ORIG), ...filler.slice(0, 254), page)))), [ORIG], 'the 256th node still counts');
    assert.deepEqual(kept(extract(own + ld(graph(imageNode('#a', ORIG), ...filler.slice(0, 255), page)))), [], 'the 257th does not');
    const many = { '@type': 'WebPage', url: DOC, image: Array.from({ length: 40 }, (_, i) => ({ '@id': '#i' + i })) };
    assert.equal(kept(extract(own + ld(graph(many, ...Array.from({ length: 40 }, (_, i) => imageNode('#i' + i, `https://cdn.example/g${i}.jpg`)))))).length, 8);
    assert.deepEqual(kept(extract(own + ld(graph({ ...many, image: [...Array.from({ length: 8 }, (_, i) => ({ '@id': '#none' + i })), { '@id': '#a' }] }, imageNode('#a', ORIG))))), [], 'only the first 8 references are followed');
    const refs = (n) => graph({ '@type': 'WebPage', url: DOC, image: Array.from({ length: n }, (_, i) => ({ '@id': '#r' + i })) }), proven = ld(graph(page, imageNode('#a', ORIG)));
    assert.deepEqual(kept(extract(own + ld(refs(8)) + proven)), [], 'references are counted across the scripts of a document');
    assert.deepEqual(kept(extract(own + ld(refs(7)) + proven)), [ORIG], 'the 8th reference of the document is still followed');
  });
  // Codex review: a bounded prefix cannot prove uniqueness, and explicit page claims cannot contradict each other.
  const FOREIGN_PAGE = 'https://gallery.example/post/2', WRONG_META = 'https://cdn.example/unrelated.jpg?sig=WRONG%2Bdata';
  const graphConflicts = () => {
    const page = { '@type': 'WebPage', url: DOC, image: { '@id': '#a' } };
    return [
      graph(page, imageNode('#a', WRONG_META), ...Array.from({ length: 254 }, (_, i) => ({ '@id': '#f' + i })), imageNode('#a', ORIG)),
      graph({ ...page, '@type': 'Article', '@id': DOC + '#related', url: FOREIGN_PAGE }, imageNode('#a', WRONG_META)),
      graph({ ...page, mainEntityOfPage: FOREIGN_PAGE }, imageNode('#a', WRONG_META)),
      graph({ ...page, url: FOREIGN_PAGE, mainEntityOfPage: { '@id': DOC } }, imageNode('#a', WRONG_META))
    ];
  };
  await test('JSON-LD graph: an oversized graph cannot hide a duplicate id outside a trusted prefix', () => {
    const data = graphConflicts()[0];
    assert.equal(data['@graph'].length, 257);
    assert.deepEqual(metaOf(img(), ld(graph(...data['@graph'].slice(0, 256)))), [WRONG_META], '256 unique nodes remain eligible');
    const out = extract(img(`srcset="${COMPACT}" data-original="${PLAIN}"`) + ld(data));
    assert.deepEqual(out.pageMeta, [], '257 nodes cannot prove reference uniqueness');
    assert.deepEqual(out.srcsetList, [COMPACT]); assert.deepEqual(out.dataAttrs, [PLAIN]);
  });
  await test('JSON-LD graph: present page identities must agree; an own fragment id cannot override a foreign page', () => {
    for (const data of graphConflicts().slice(1)) assert.deepEqual(metaOf(img(), ld(data)), []);
    for (const claims of [{ '@id': DOC + '#page' }, { url: DOC }, { url: DOC, mainEntityOfPage: { '@id': DOC } }])
      assert.deepEqual(metaOf(img(), ld(graph({ '@type': 'Article', ...claims, image: { '@id': '#a' } }, imageNode('#a', ORIG)))), [ORIG]);
  });
  await test('JSON-LD graph refusals save only the selected source and never request the conflicting image', async () => {
    for (const data of graphConflicts()) {
      const p = await e2e(img() + ld(data), { setup(p) {
        p.s.fetch = async (raw, o = {}) => {
          p.fetched.push(raw);
          return [SMALL, WRONG_META, ORIG].includes(raw)
            ? new Response(o.method === 'HEAD' ? null : PNG, { headers: { 'content-type': 'image/png', 'content-length': String(PNG.length) } })
            : new Response('missing', { status: 404 });
        };
      } });
      try { assert.deepEqual(p.exported, [SMALL]); assert(!p.fetched.includes(WRONG_META), 'conflicting metadata never authorizes a request'); }
      finally { p.w.close(); }
    }
  });

  await test('JSON-LD gates unchanged: a multi-card page, a comparable second image and a shadow-hosted target never take JSON-LD; an unlocated target keeps the earlier behavior', () => {
    const data = ld(graph({ '@type': 'WebPage', url: DOC, image: { '@id': '#a' } }, imageNode('#a', ORIG)));
    assert.deepEqual(metaOf('<div class="posts_block"></div><div class="posts_block"></div>', img(), data), []);
    assert.deepEqual(metaOf(img(), `<img id="other" src="${LARGE}">`, data), []);
    assert.deepEqual(metaOf(img(), data), [ORIG]);
    assert.deepEqual(extract(img() + data, { src: 'https://cdn.example/not-on-page.jpg' }).pageMeta, [ORIG]);
  });

  await test('production save: a signed JSON-LD original is fetched and saved exactly once, with its query unchanged and no unrelated request', async () => {
    const p = await e2e(`<main>${img()}</main>` + ld({ '@type': 'ImageObject', contentUrl: ORIG }));
    onlyDeclared(p, ORIG);
  });
  await test('production save: a referenced WebPage/Article -> ImageObject graph is saved with the exact declared address, its unrelated neighbours are never requested', async () => {
    const p = await e2e(`<main>${img()}</main>` + ld(graph({ '@type': 'WebPage', '@id': DOC, url: DOC, image: { '@id': '#selected-image' } }, imageNode('#selected-image', ORIG),
      imageNode('#logo', 'https://cdn.example/brand/mark.jpg'), { '@type': 'VideoObject', contentUrl: 'https://cdn.example/clip.mp4', thumbnailUrl: 'https://cdn.example/clip-preview.jpg' },
      { '@type': 'Article', url: DOC + '/related', image: 'https://cdn.example/related-card.jpg' })));
    onlyDeclared(p, ORIG);
  });
  await test('production save: a relative signed address resolves against the owning document base and stays exact', async () => {
    const p = await e2e(`<base href="https://cdn.example/media/"><main>${img()}</main>` + ld({ '@type': 'ImageObject', contentUrl: 'full/original.jpg?sig=EXACT%2Bvalue&expires=123' }));
    onlyDeclared(p, 'https://cdn.example/media/full/original.jpg?sig=EXACT%2Bvalue&expires=123');
  });
  await test('production save: unrelated graph neighbours authorize no replacement; the selected source is saved and nothing else is requested', async () => {
    const p = await e2e(`<main>${img()}</main>` + ld(graph(imageNode('#logo', 'https://cdn.example/brand/mark.jpg'), imageNode('#ad', 'https://cdn.example/ads/banner.jpg'),
      { '@type': 'VideoObject', contentUrl: 'https://cdn.example/clip.mp4', thumbnailUrl: 'https://cdn.example/clip-preview.jpg' },
      { '@type': 'WebPage', url: DOC, image: { '@id': '#missing' } }, { '@type': 'WebPage', url: DOC + '/other', image: { '@id': '#ad' } })));
    onlyDeclared(p, SMALL);
  });
  await test('production save: malformed, oversized or deeply nested JSON-LD neither hides the srcset original nor a later valid script', async () => {
    for (const bad of ['{"image": ', 'a'.repeat(200 * 1024), '['.repeat(60000) + ']'.repeat(60000)]) {
      const withSrcset = await e2e(`<main>${img(`srcset="${COMPACT}"`)}</main>` + ld(bad) + ld({ '@type': 'ImageObject', contentUrl: ORIG }));
      assert.deepEqual(withSrcset.exported, [LARGE]);
      const plain = await e2e(`<main>${img()}</main>` + ld(bad) + ld({ '@type': 'ImageObject', contentUrl: ORIG }));
      onlyDeclared(plain, ORIG);
    }
  });
  await test('production save: a multi-card page, a second comparable image and a shadow-hosted image never take JSON-LD; a stale selection is refused before any fetch', async () => {
    const data = ld(graph({ '@type': 'WebPage', url: DOC, image: { '@id': '#a' } }, imageNode('#a', ORIG)));
    const cards = await e2e(`<main><div class="posts_block">${img()}</div><div class="posts_block"><img id="o" src="${LARGE}"></div></main>` + data); onlyDeclared(cards, SMALL);
    const twin = await e2e(`<main>${img()}<img id="o" src="${LARGE}"></main>` + data, { setup: (p) => p.box(p.q('#o'), 500, 100, 320, 240) }); onlyDeclared(twin, SMALL);
    const sh = build({ html: '<main><x-media id="host"></x-media></main>' + data }), host = sh.box(sh.q('#host'), 100, 100, 340, 260), root = sh.attach(host, 'open', `<img id="inner" src="${SMALL}">`);
    sh.box(root.firstChild, 110, 110, 320, 240); sh.rightClick(200, 200); await sh.save(SMALL, { wait: 600 }); onlyDeclared(sh, SMALL);
    const stale = build({ html: `<main>${img()}</main>` + data }); stale.box(stale.q('#sel'), 110, 110, 320, 240);
    stale.rightClick(200, 200); stale.q('#sel').setAttribute('src', 'https://cdn.example/replaced.jpg'); await stale.save(SMALL, { wait: 400 });
    assert.deepEqual(stale.exported, []); assert.deepEqual(stale.fetched, []);
  });

  console.log(`${passed} universal selection checks passed, ${failed} failed (SYNTHETIC)`);
})().catch((e) => { console.error(e); process.exitCode = 1; });
