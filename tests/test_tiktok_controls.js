'use strict';
// TIKTOK-CONTROLS-02: separate Copy and Download controls below the selected TikTok video's native More button, the Download proof and route, and the
// Shift-scoped browser menu. SYNTHETIC: jsdom pages shaped like the TikTok structure observed live on 2026-10-17
// (local-notes/checks/tiktok-controls01/discovery/discovery.md): article > section#media-card (player, overlay) then section.SectionActionBarContainer,
// and TikTok's own menu as a body portal [data-e2e=context-menu]. Layout, fibers, trusted input, network and export are simulated; the production
// content scripts (content_copy_kit.js, content_tiktok.js, content_context_target.js) and worker (background.js + worker modules) run unchanged.
// No live-site, real-file or audio claim.
const fs = require('fs'), path = require('path'), vm = require('vm'), assert = require('assert/strict'), { createRequire } = require('module');
const ROOT = path.resolve(__dirname, '..'), { JSDOM } = createRequire(path.join(ROOT, 'ui/package.json'))('jsdom');
const { createTestEnv } = require('./test_context_target_avatar');
const code = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8'), sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let passed = 0, failed = 0;
// each case reports its own result, so a run on the starting source lists every failing case
const test = async (name, fn) => { try { await fn(); passed++; console.log('PASS ' + name); } catch (e) { failed++; process.exitCode = 1; console.log('FAIL ' + name + ': ' + String(e && e.message || e).split('\n')[0]); } };

const PAGE = 'https://www.tiktok.com/@dxtmrgpz/video/7669022120734772512';
const A = '7669022120734772512', B = '7695725156328557856';
const URL_A = 'https://v16-webapp-prime.tiktok.com/video/tos/alisg/tos-alisg-pve-0037/oAAAA/?a=1988&expire=1792400000&signature=EXACT%2BA%3D';
const URL_B = 'https://v19-webapp-prime.tiktok.com/video/tos/alisg/tos-alisg-pve-0037/oBBBB/?a=1988&expire=1792400000&signature=EXACT%2BB%3D';
const MP4 = new Uint8Array([0, 0, 0, 0x1c, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d, 0, 0, 2, 0, 0x69, 0x73, 0x6f, 0x6d, 0x69, 0x73, 0x6f, 0x32, 0x6d, 0x70, 0x34, 0x31, 0, 0, 0, 8, 0x66, 0x72, 0x65, 0x65, 0, 0, 0, 8, 0x6d, 0x64, 0x61, 0x74]);

const card = (n, id, stream) => `
  <article id="one-column-item-${n}" data-e2e="recommend-list-item-container" class="css-1-ArticleItemContainer">
    <div class="css-2-DivContentFlexLayout">
      <section id="media-card-${n}" data-e2e="feed-video" aria-label="Watch in full screen" class="css-3-SectionMediaCardContainer">
        <canvas></canvas>
        <div class="css-4-DivVideoPlayerContainer"><div class="css-5-DivContainer"><div class="css-6-DivBasicPlayerWrapper"><div id="xgwrapper-0-${id}"><div class="xg"><video data-stream="${stream}"></video></div></div></div></div>
          <div class="css-7-DivMediaCardOverlay"></div><button aria-label="Volume"></button><button data-e2e="more-menu-icon"></button></div>
      </section>
      <section class="css-8-SectionActionBarContainer">
        <div class="css-9-DivAvatarActionItemContainer"><a data-e2e="video-author-avatar" href="/@dxtmrgpz"></a><button data-e2e="feed-follow"></button></div>
        <div><div data-e2e="like-icon" aria-label="Like"><button></button></div></div>
        <div data-e2e="comment-icon"><button></button></div>
        <div><div data-e2e="favorite-icon"><button></button></div></div>
        <div><div data-e2e="share-icon" aria-label="Share video"><button></button></div></div>
        <a data-e2e="video-music" href="/music/x"></a>
      </section>
    </div>
  </article>`;
const feedHtml = ({ twoPlayers = false } = {}) => `<div id="app"><div id="main-content-video_detail"><div id="column-list-container">
  ${card(0, A, 'blob:https://www.tiktok.com/aaaa-stream')}${card(1, B, 'blob:https://www.tiktok.com/bbbb-stream')}
  <article data-e2e="recommend-list-item-container" id="placeholder"><div class="css-2-DivContentFlexLayout"></div></article>
</div></div></div>`;
const MENU = `<div><div id=":r27:" data-e2e="context-menu" role="dialog"><div class="desktop-playback">
  <div data-e2e="right-click-menu-popover_download-video">Download video</div><div data-e2e="right-click-menu-popover_share" aria-label="Share">Share</div>
  <div data-e2e="right-click-menu-popover_copy-link">Copy link</div></div></div></div>`;

function page({ url = PAGE, html = feedHtml(), docId = 'doc-1', worker = true, settings = {}, authors = ['dxtmrgpz', 'dxtmrgpz'], resize = true } = {}) {
  const env = createTestEnv(), s = env.bgSandbox, dom = new JSDOM(html, { url, runScripts: 'outside-only', pretendToBeVisual: true }), w = dom.window, d = w.document;
  Object.defineProperty(w, 'innerHeight', { configurable: true, value: 1800 }); // both cards on screen
  const rects = new WeakMap(), content = [], p = { w, d, s, rects, sent: [], exported: [], fetched: [], failures: [], scripts: [], docId, content };
  p.resizeInstances = [];
  w.ResizeObserver = resize ? class {
    constructor(cb) { this.cb = cb; this.targets = new Set(); p.resizeInstances.push(this); }
    observe(el) { this.targets.add(el); }
    unobserve(el) { this.targets.delete(el); }
    disconnect() { this.targets.clear(); }
  } : undefined;
  for (const v of d.querySelectorAll('video')) Object.defineProperty(v, 'currentSrc', { configurable: true, get() { return this.getAttribute('data-stream') || ''; } });
  // layout: card n occupies a 446x640 player at y = 80 + n*890, its rail to the right
  p.layout = () => {
    for (const art of d.querySelectorAll('article[id^="one-column-item-"]')) {
      const n = Number(art.id.split('-').pop()), top = 80 + n * 890;
      const set = (sel, b) => { for (const el of art.querySelectorAll(sel)) rects.set(el, b); };
      rects.set(art, { left: 100, top, width: 520, height: 700 });
      set('section[data-e2e="feed-video"], [class*="DivVideoPlayerContainer"], [class*="DivContainer"], [class*="DivBasicPlayerWrapper"], [id^="xgwrapper-"], .xg, video, [class*="DivMediaCardOverlay"]', { left: 100, top, width: 446, height: 640 });
      set('section[class*="SectionActionBarContainer"]', { left: 560, top: top + 200, width: 48, height: 440 });
      for (const b of art.querySelectorAll('section[class*="SectionActionBarContainer"] > *, .image-saver-tt-copy-wrap, .image-saver-tt-save-wrap')) if (!rects.has(b)) rects.set(b, { left: 564, top: top + 220, width: 40, height: 40 });
    }
    const menu = d.querySelector('[data-e2e="context-menu"]'); if (menu) for (const el of [menu, ...menu.querySelectorAll('*')]) rects.set(el, { left: 200, top: 200, width: 300, height: 400 });
  };
  p.layout();
  const anchorGeometry = new WeakMap(); p.anchorGeometry = anchorGeometry;
  const prepareAnchors = () => {
    for (const more of d.querySelectorAll('button[data-e2e="more-menu-icon"]')) {
      if (Object.hasOwn(more, 'offsetParent')) continue;
      anchorGeometry.set(more, { host: more.parentElement, left: 390, top: 8, width: 48, height: 48 });
      for (const [key, field] of [['offsetParent','host'],['offsetLeft','left'],['offsetTop','top'],['offsetWidth','width'],['offsetHeight','height']])
        Object.defineProperty(more, key, { configurable: true, get: () => anchorGeometry.get(more)[field] });
    }
  };
  prepareAnchors(); p.prepareAnchors = prepareAnchors;
  w.Element.prototype.getBoundingClientRect = function () {
    const anchor = anchorGeometry.get(this), host = anchor && rects.get(anchor.host);
    const b = host ? { left:host.left+anchor.left, top:host.top+anchor.top, width:anchor.width, height:anchor.height } : rects.get(this) || { left: 0, top: 0, width: 0, height: 0 };
    return { ...b, right: b.left + b.width, bottom: b.top + b.height, x: b.left, y: b.top };
  };
  const stack = (x, y) => [...d.querySelectorAll('*')].filter((el) => { const b = el.getBoundingClientRect(); return b.width && x >= b.left && x <= b.right && y >= b.top && y <= b.bottom; }).reverse();
  d.elementsFromPoint = stack; d.elementFromPoint = (x, y) => stack(x, y)[0] || null;
  // trusted input is simulated: an event marked testTrusted is reported trusted to the listeners
  const wrappers = new WeakMap(), add = w.EventTarget.prototype.addEventListener, remove = w.EventTarget.prototype.removeEventListener;
  w.EventTarget.prototype.addEventListener = function (type, fn, opts) {
    if (typeof fn !== 'function') return add.call(this, type, fn, opts);
    if (!wrappers.has(fn)) wrappers.set(fn, (e) => fn(new Proxy(e, { get: (t, k) => (k === 'isTrusted' ? t.testTrusted === true : typeof t[k] === 'function' ? t[k].bind(t) : t[k]) })));
    return add.call(this, type, wrappers.get(fn), opts);
  };
  w.EventTarget.prototype.removeEventListener = function (type, fn, opts) { return remove.call(this, type, wrappers.get(fn) || fn, opts); };
  // the page world's React fibers (observed shape): the player wrapper's component props name its item
  for (const [id, url] of [[A, URL_A], [B, URL_B]]) {
    const host = d.querySelector(`#xgwrapper-0-${id}`)?.parentElement; if (!host) continue;
    let f = null; for (const props of [...[{ item: { id, author: authors[id === A ? 0 : 1], video: { playAddr: url } } }, ...Array.from({ length: 24 }, () => ({ className: 'layer' }))]].reverse()) f = { memoizedProps: props, return: f };
    host['__reactFiber$test'] = f; // walking .return from the host reaches the item 24 levels up
  }
  w.chrome = {
    runtime: { id: s.chrome.runtime.id, onMessage: { addListener: (fn) => content.push(fn), removeListener: (fn) => { const i = content.indexOf(fn); if (i >= 0) content.splice(i, 1); } },
      sendMessage: async (msg) => { if (!['CONTEXT_TARGET_STATE','INLINE_CLOUD_CAPABILITIES'].includes(msg.action)) p.sent.push(msg); /* menu hints are not saves */ if (!worker) return; const sender = { id: s.chrome.runtime.id, tab: { id: 1, active: true, url: w.location.href }, frameId: 0, documentId: p.docId, url: w.location.href, ...p.sender }; for (const fn of s.chrome.runtime.onMessage._listeners) fn(msg, sender, () => {}); } },
    storage: { local: { get: (k, cb) => { const r = { ...(k && typeof k === 'object' ? k : {}), ...settings }; if (cb) cb(r); return Promise.resolve(r); } }, onChanged: { addListener: fn => (p.storageListeners ??= []).push(fn) } }, i18n: { getUILanguage: () => 'en' }
  };
  // the worker: REAL admission, resolution, probe; the network and the export are stand-ins
  s.TextDecoder = TextDecoder; s.Buffer = Buffer;
  s.chrome.storage.local.get = async (k) => ({ ...(k && typeof k === 'object' ? k : {}), askMp4Format:false, ...settings });
  p.options = []; p.records = () => vm.runInContext('feedbackTracker.list()', env.bgContext);
  s.chrome.tabs.get = async (id) => ({ id, url: w.location.href });
  s.chrome.scripting.executeScript = async (call) => {
    p.scripts.push({ name: call.func && call.func.name, world: call.world || 'ISOLATED', target: call.target });
    if (call.target.documentIds && !call.target.documentIds.includes(p.docId)) throw Error('No document with id');
    return [{ result: w.eval('(' + call.func + ')')(...(call.args || [])), documentId: p.docId, frameId: 0 }];
  };
  s.chrome.tabs.sendMessage = async (id, msg, opts) => {
    if (opts && opts.documentId && opts.documentId !== p.docId) throw Error('No document with id');
    p.asked = (p.asked || 0) + 1; if (p.hook) p.hook(msg);
    return new Promise((resolve) => { let answered = false; for (const fn of [...content]) fn(msg, { id: s.chrome.runtime.id }, (v) => { answered = true; resolve(v); }); if (!answered) resolve(undefined); });
  };
  s.fetch = async (raw, o = {}) => { p.fetched.push(raw); if ([URL_A, URL_B].includes(raw)) return new Response(o.method === 'HEAD' ? null : MP4, { status: 200, headers: { 'content-type': 'video/mp4', 'content-length': String(MP4.length) } }); return new Response('missing', { status: 404 }); };
  s.managedDownload = async (options) => { await sleep(p.slow || 0); const r = await s.fetch(options.url, { method: 'GET' }); if (!r.ok) throw Error('HTTP_ERROR'); p.options.push(options); p.exported.push(options.url); return s.chrome.downloads.download(options); };
  const fail = s.fbFail; s.fbFail = async (op, info) => { if (info && info.code) p.failures.push(info.code); return fail(op, info); };
  w.eval(code('lib/debug_journal.js')); w.eval(code('lib/i18n.js'));
  p.inject = () => { for(const file of JSON.parse(code('manifest.json')).content_scripts.find(entry=>entry.js.includes('content/content_tiktok.js')).js)w.eval(code(file)); };
  w.eval(code('content/content_context_target.js'));
  w.eval(code('content/content_context_social.js'));
  p.inject();
  p.scan = async () => { prepareAnchors(); w.__scanAndInjectTikTokCopyButtons(d); p.layout(); await sleep(5); };
  p.rail = (n) => d.querySelector(`#one-column-item-${n} section[class*="SectionActionBarContainer"]`);
  p.ours = (root = d) => [...root.querySelectorAll('.image-saver-tt-copy-wrap, .image-saver-tt-save-wrap')];
  p.save = (n) => d.querySelector(`#one-column-item-${n} .image-saver-tt-save-wrap`);
  p.press = (el, { trusted = true, key = '' } = {}) => {
    const e = key ? new w.KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }) : new w.MouseEvent('click', { bubbles: true, cancelable: true, clientX: 584, clientY: 300 });
    e.testTrusted = trusted; el.dispatchEvent(e);
  };
  p.close = () => w.close();
  return p;
}
const until = async (fn, ms = 3000) => { for (let i = 0; i < ms / 10 && !fn(); i++) await sleep(10); };
const rightClick = (p, el, shift) => {
  const b = el.getBoundingClientRect(), x = b.left + b.width / 2, y = b.top + b.height / 2;
  for (const type of ['mousedown', 'contextmenu']) { const e = new p.w.MouseEvent(type, { bubbles: true, cancelable: true, button: 2, clientX: x, clientY: y, shiftKey: shift }); e.testTrusted = true; el.dispatchEvent(e); if (type === 'contextmenu') return e; }
};

module.exports={page,feedHtml};
if(require.main===module)(async () => {
  await test('local reduced motion applies to injected Copy and Save and follows live storage', async () => {
    const p=page({worker:false,settings:{uiMotion:'reduced'}});
    try {
      await p.scan();
      const actions=p.ours().slice(0,2);
      assert(actions.length===2 && actions.every(Boolean));
      for(const action of actions){
        action.classList.add('is-error');
        assert.equal(action.getAttribute('data-motion'),'reduced');
        assert.equal(p.w.getComputedStyle(action).animation,'');
        assert.equal(p.w.getComputedStyle(action).transition,'');
      }
      for(const fn of p.storageListeners)fn({uiMotion:{newValue:'full'}},'local');
      for(const action of actions){
        assert.equal(action.getAttribute('data-motion'),'full');
        assert.match(p.w.getComputedStyle(action).animation,/Shake/);
        assert.match(p.w.getComputedStyle(action).transition,/transform/);
      }
    } finally { p.close(); }
  });
  await test('FIX141: profile browse player without More keeps Copy/Save bound outside the buffered neighbour', async () => {
    const p = page();
    try {
      p.copied = [];
      Object.defineProperty(p.w.navigator, 'clipboard', {value:{writeText:async text=>p.copied.push(text)}});
      const browse = p.d.querySelector('#xgwrapper-0-' + A).parentElement;
      browse.setAttribute('data-e2e', 'browse-video'); browse.style.position = 'relative';
      const dialog = p.d.createElement('div'); dialog.setAttribute('role', 'dialog');
      const area = p.d.createElement('div'), overlay = p.d.createElement('div');
      area.append(browse, overlay); dialog.append(area);
      const buffered = p.d.querySelector('#xgwrapper-0-' + B).parentElement; dialog.append(buffered);
      p.d.body.append(dialog); p.d.querySelectorAll('article').forEach(e => e.remove());
      for (const e of [area, browse, overlay, ...browse.querySelectorAll('*')]) p.rects.set(e, {left:100,top:80,width:446,height:640});
      await p.scan();
      const copy = browse.querySelector('.image-saver-tt-copy-wrap'), save = browse.querySelector('.image-saver-tt-save-wrap');
      assert(copy && save); assert.equal(dialog.querySelectorAll('.image-saver-tt-copy-wrap').length, 1);
      p.press(copy); await until(() => p.copied.length); assert.deepEqual(p.copied, ['https://tnktok.com/@dxtmrgpz/video/' + A]);
      p.press(save); await until(() => p.exported.length); assert.deepEqual(p.exported, [URL_A]);
      p.w.history.replaceState(null, '', '/@dxtmrgpz/video/' + B); await p.scan();
      assert.equal(browse.querySelector('.image-saver-tt-save-wrap'), null, 'stale opened route cannot borrow this player');
      p.w.history.replaceState(null, '', '/@dxtmrgpz/video/' + A);
      area.append(buffered); await p.scan();
      assert.equal(browse.querySelector('.image-saver-tt-save-wrap'), null, 'two players in the same hover area are ambiguous');
      assert.deepEqual(p.exported, [URL_A], 'ambiguity starts no additional save');
    } finally { p.close(); }
  });
  await test('HOTFIX112: fullscreen blocks direct Enter/Space Save without losing the owner binding', async () => {
    const p=page({worker:false});try{await p.scan();let fullscreen=p.d.body;Object.defineProperty(p.d,'fullscreenElement',{get:()=>fullscreen});
      const save=p.save(0);for(const key of ['Enter',' '])p.press(save,{key});await sleep(30);assert.deepEqual(p.sent,[],'fullscreen keyboard input sends no save');
      assert(p.w.MediaLatchCopyKit.isBoundControl(save));fullscreen=null;p.d.dispatchEvent(new p.w.Event('fullscreenchange',{bubbles:true}));await p.scan();
      p.press(p.save(0),{key:'Enter'});await until(()=>p.sent.some(m=>m.action==='TIKTOK_INLINE_SAVE'));assert(p.sent.some(m=>m.action==='TIKTOK_INLINE_SAVE'),'Save recovers after exit');
    }finally{p.close()}
  });
  await test('copy reports an unconfirmed native fallback without claiming success', async () => {
    const p = page();
    try {
      await p.scan(); const copy = p.d.querySelector('.image-saver-tt-copy-wrap');
      p.w.MediaLatchCopyKit.copyText = async () => ({ copied: false, unconfirmed: true, method: 'execCommand_unconfirmed' });
      copy.click(); await sleep(20);
      assert.equal(copy.getAttribute('data-diagnostic-clipboard'), 'unconfirmed');
      assert.equal(copy.getAttribute('data-diagnostic-result'), 'clipboard_unconfirmed');
      assert(!copy.classList.contains('is-success')); assert.match(copy.title, /confirm|подтверд/i);
      let resolveCopy;
      p.w.MediaLatchCopyKit.copyText = () => new Promise(resolve => { resolveCopy = resolve; });
      copy.click(); await until(() => resolveCopy);
      p.w.MediaLatchCopyKit.copyText = async () => ({ copied: true, method: 'clipboard' });
      copy.click(); await until(() => copy.classList.contains('is-success'));
      resolveCopy({ copied: false, method: 'none' }); await sleep(20);
      assert.equal(copy.getAttribute('data-diagnostic-clipboard'), 'success', 'a late reply cannot replace the latest copy confirmation');
      assert(!copy.classList.contains('is-error'));
    } finally { p.close(); }
  });
  await test('binding91: TikTok DOM clones never replace the working Copy/Save pair', async () => {
    const p = page();
    try {
      await p.scan(); const save = p.save(0), copy = save.previousElementSibling, host = save.parentElement;
      host.prepend(copy.cloneNode(true), save.cloneNode(true));
      await p.scan(); assert.equal(p.save(0), save); assert.equal(save.previousElementSibling, copy);
      assert.equal(host.querySelectorAll('.image-saver-tt-copy-wrap').length, 1);
      assert.equal(host.querySelectorAll('.image-saver-tt-save-wrap').length, 1);
    } finally { p.close(); }
  });
  // ---- placement mutations: only native card/anchor changes rescan; card cleanup survives lost identity ----
  const countScans = (p) => { const m = { scans: 0 }, query = p.d.querySelectorAll.bind(p.d); p.d.querySelectorAll = selector => { if (selector.startsWith('article[data-e2e="recommend-list-item-container"]')) m.scans++; return query(selector); }; return m; };
  await test('unrelated subtree bursts outside cards never rescan the document', async () => {
    const p=page({worker:false});
    try{
      await p.scan();await sleep(100);const aside=p.d.createElement('aside');p.d.body.append(aside);await sleep(70);const m=countScans(p);
      for(let frame=0;frame<3;frame++){for(let n=0;n<40;n++)aside.append(p.d.createElement('span'));aside.replaceChildren();await sleep(35);}
      assert.equal(m.scans,0,'unrelated counters must not scan every feed card');assert.equal(p.ours().length,4);
    }finally{p.close();}
  });
  await test('own Copy and Download icon feedback never rescans the document', async () => {
    const p=page({worker:false});
    try{
      await p.scan();await sleep(100);const m=countScans(p),buttons=p.ours(p.d.getElementById('one-column-item-0')).map(c=>c.querySelector('.image-saver-tt-copy-btn'));assert.equal(buttons.length,2);
      for(let frame=0;frame<3;frame++){for(const button of buttons)button.innerHTML='<svg><path d="M0 0"></path></svg>';await sleep(35);}
      assert.equal(m.scans,0,'our own visual feedback is not a changed TikTok card');assert.equal(p.ours().length,4);
    }finally{p.close();}
  });
  await test('a card added inside an unrelated subtree is discovered and removed anchors are released', async () => {
    const p=page({worker:false});
    try{
      await p.scan();await sleep(80);const aside=p.d.createElement('aside');p.d.body.append(aside);await sleep(60);
      const wrapper=p.d.createElement('div');wrapper.innerHTML=card(2,A,'blob:https://www.tiktok.com/new-card');aside.append(wrapper);p.prepareAnchors();p.layout();
      await sleep(100);const art=p.d.getElementById('one-column-item-2');assert.equal(p.ours(art).length,2,'new card inside a wrapper still receives controls');
      const more=art.querySelector('button[data-e2e="more-menu-icon"]'),observer=p.resizeInstances.find(r=>r.targets.has(more));assert(observer,'new card anchor is observed');
      wrapper.remove();await sleep(80);assert(!observer.targets.has(more),'removal releases detached anchors');assert.equal(p.ours().length,4);
      p.d.getElementById('app').append(wrapper);p.prepareAnchors();p.layout();await sleep(80);assert.equal(p.ours(art).length,2,'reused card retains exactly one pair');assert(observer.targets.has(more));
    }finally{p.close();}
  });
  await test('native card mutation bursts stay batched and cleanup ignores later unrelated changes', async () => {
    const p=page({worker:false});
    try{
      await p.scan();await sleep(100);const m=countScans(p);
      const art=p.d.getElementById('one-column-item-0');for(let n=0;n<100;n++){const span=p.d.createElement('span');art.append(span);span.remove();}
      await sleep(80);assert.equal(m.scans,1,'one frame batches a burst of native card changes');
      p.w.__mediaLatchTikTokPlacementCleanup();const before=m.scans;p.w.dispatchEvent(new p.w.Event('resize'));art.append(p.d.createElement('span'));await sleep(80);assert.equal(m.scans,before);assert(p.resizeInstances.every(r=>r.targets.size===0));
    }finally{p.close();}
  });
  // Geometry is unchanged and, without ResizeObserver, no resize callback exists: only the mutation filter can clean the old card.
  for(const resize of [true,false])for(const action of ['caption','remove-more','remove-card'])await test('formerly owned generic card cleanup survives lost identity'+(resize?'':' without ResizeObserver')+': '+action, async()=>{
    const p=page({worker:false,resize});
    try{
      await p.scan();await sleep(100);const old=p.d.getElementById('one-column-item-0'),div=p.d.createElement('div');div.id=old.id;div.setAttribute('data-e2e','feed-item');
      while(old.firstChild)div.append(old.firstChild);old.replaceWith(div);
      for(const el of div.querySelectorAll('[class]'))if(/DivVideo|VideoDetail|VideoPlayer/.test(el.className))el.className='fixture-native';
      const caption=p.d.createElement('span');caption.textContent='a';div.append(caption);await sleep(100);assert.equal(p.ours(div).length,2);
      const more=div.querySelector('button[data-e2e="more-menu-icon"]'),observer=p.resizeInstances.find(r=>r.targets.has(more));assert.equal(Boolean(observer),resize);
      div.removeAttribute('data-e2e');if(action==='caption')caption.textContent='b';else if(action==='remove-more')more.remove();else div.remove();
      await sleep(100);if(action!=='remove-card')assert.equal(p.ours(div).length,0,'declassified card must lose controls without a manual scan or resize');
      if(observer)assert(!observer.targets.has(more),'old card anchors must be released');assert.equal(p.ours().length,2,'neighbour remains unchanged');
    }finally{p.close();}
  });
  // ---- placement: use the free corner of the owning video ----
  await test('each loaded card gets one Copy and one Download clear of its native More button', async () => {
    const p = page();
    try {
      await p.scan();
      for (const n of [0, 1]) {
        const card = p.d.getElementById('one-column-item-' + n), more = card.querySelector('button[data-e2e="more-menu-icon"]');
        const mine = p.ours(card);
        assert.equal(mine.length, 2); assert(mine.every(e => e.parentElement === more.offsetParent));
        assert.equal(p.ours(p.rail(n)).length, 0, 'native action rail is untouched');
        assert(mine.every(e => p.w.getComputedStyle(e).width === '32px' && p.w.getComputedStyle(e).height === '32px'), 'compact controls');
        assert.equal(p.w.getComputedStyle(mine[0]).position, 'absolute');
        assert.equal(mine[0].style.left, '8px'); assert.equal(mine[0].style.top, '8px');
        assert.equal(mine[1].style.left, '44px'); assert.equal(mine[1].style.top, '8px');
        assert.equal(mine[1].getAttribute('role'), 'button'); assert.equal(mine[1].getAttribute('tabindex'), '0');
        assert.match(mine[1].getAttribute('aria-label'), /MediaLatch/);
      }
      assert.equal(p.ours(p.d.getElementById('placeholder')).length, 0);
    } finally { p.close(); }
  });
  await test('hover areas contain the video and both controls but exclude neighboring actions; stale areas are cleaned', async () => {
    const p = page();
    try {
      await p.scan();
      for (const n of [0, 1]) {
        const card = p.d.getElementById('one-column-item-' + n), controls = p.ours(card);
        const area = controls[0].closest('.image-saver-tt-hover-area');
        assert(area && area !== card && area.contains(card.querySelector('video')), 'one media-local hover area');
        assert(controls.every(c => area.contains(c)), 'pointer can move from video to either control');
        assert(!area.contains(p.rail(n)), 'hovering the avatar/action rail does not reveal media controls');
      }
      const oldArea = p.save(0).closest('.image-saver-tt-hover-area');
      p.d.querySelector('#one-column-item-0 button[data-e2e="more-menu-icon"]').remove();
      await p.scan();
      assert(!oldArea.classList.contains('image-saver-tt-hover-area'), 'an area without controls leaves no stale marker');
    } finally { p.close(); }
  });
  await test('hovered Copy and Download glyphs retain contrast over a white video frame', async () => {
    const p = page();
    try {
      await p.scan();
      const rules = [...p.d.styleSheets].flatMap(sheet => [...sheet.cssRules]);
      const rgb = value => {
        const channels = value.match(/[\d.]+/g)?.map(Number);
        assert(channels && channels.length >= 3, 'expected an actual RGB colour');
        return channels;
      };
      const luminance = channels => channels.slice(0, 3).map(c => c / 255).map(c => c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4).reduce((sum, c, i) => sum + c * [0.2126, 0.7152, 0.0722][i], 0);
      for (const control of p.ours(p.d.getElementById('one-column-item-0'))) {
        const selector = '.' + control.classList[0] + ':hover';
        const rule = rules.find(rule => rule.selectorText?.split(',').map(s => s.trim()).includes(selector));
        assert(rule, 'production hover rule exists for ' + selector);
        const bg = rgb(rule.style.getPropertyValue('background-color')), fg = rgb(p.w.getComputedStyle(control).color);
        const alpha = bg[3] ?? 1, overWhite = bg.slice(0, 3).map(c => c * alpha + 255 * (1 - alpha));
        const light = Math.max(luminance(fg), luminance(overWhite)), dark = Math.min(luminance(fg), luminance(overWhite));
        const contrast = (light + 0.05) / (dark + 0.05);
        assert(contrast >= 3, selector + ' contrast over white is ' + contrast.toFixed(2) + ':1; expected at least 3:1');
      }
    } finally { p.close(); }
  });
  await test('native More removal, replacement, ambiguity and resize never leave detached or duplicate controls', async () => {
    const p = page();
    try {
      await p.scan(); const art = p.d.getElementById('one-column-item-0');
      const old = art.querySelector('button[data-e2e="more-menu-icon"]'), host = old.parentElement;
      old.remove(); await sleep(80);
      assert.equal(p.ours(art).length, 0, 'More-only removal triggers cleanup without an explicit scan');
      const fresh = old.cloneNode(); host.append(fresh); p.prepareAnchors(); await sleep(80);
      assert.equal(p.ours(art).length, 2);
      p.anchorGeometry.get(fresh).left = 250; p.anchorGeometry.get(fresh).top = 14;
      p.w.dispatchEvent(new p.w.Event('resize')); await sleep(80);
      assert.equal(p.ours(art)[0].style.left, '8px'); assert.equal(p.ours(art)[0].style.top, '8px');
      const duplicate = fresh.cloneNode(); host.append(duplicate); p.prepareAnchors(); await sleep(80);
      assert.equal(p.ours(art).length, 0, 'two native More anchors are ambiguous');
      duplicate.remove(); await sleep(80); assert.equal(p.ours(art).length, 2);
    } finally { p.close(); }
  });
  await test('repeated scans, a second injection of the scripts and the observer never duplicate a control', async () => {
    const p = page(); await p.scan(); await p.scan(); p.inject(); await sleep(80); await p.scan();
    p.w.dispatchEvent(new p.w.PopStateEvent('popstate')); await sleep(80);
    assert.equal(p.resizeInstances.filter(r => r.targets.size > 0).length, 1, 'old reinjected callbacks cannot restart disconnected observers');
    for (const n of [0, 1]) assert.equal(p.ours(p.d.getElementById(`one-column-item-${n}`)).length, 2);
    p.close();
  });
  await test('TikTok\'s own right-click menu (a body portal with Share and Copy link) never receives a control, and one placed there earlier is removed', async () => {
    const p = page(); await p.scan();
    p.d.body.insertAdjacentHTML('beforeend', MENU); p.layout();
    const stale = p.d.createElement('div'); stale.className = 'image-saver-tt-copy-wrap'; p.d.querySelector('[data-e2e="context-menu"] .desktop-playback').append(stale);
    await p.scan(); await sleep(60);
    assert.equal(p.ours(p.d.querySelector('[data-e2e="context-menu"]')).length, 0);
    p.d.querySelector('[data-e2e="context-menu"]').parentElement.remove(); await p.scan();
    for (const n of [0, 1]) assert.equal(p.ours(p.d.getElementById(`one-column-item-${n}`)).length, 2, 'menu open/close leaves the rails as they were');
    p.close();
  });
  await test('old action-rail controls move below More; replacing its host restores exactly one pair', async () => {
    const p = page();
    try {
      p.rail(0).insertAdjacentHTML('beforeend', '<div class="image-saver-tt-copy-wrap"></div><div class="image-saver-tt-save-wrap"></div>');
      await p.scan();
      assert.equal(p.ours(p.rail(0)).length, 0);
      const old = p.d.querySelector('#media-card-0 [class*="DivVideoPlayerContainer"]'), fresh = old.cloneNode(true);
      for (const e of p.ours(fresh)) e.remove(); old.replaceWith(fresh); p.layout(); await p.scan(); await p.scan();
      assert.equal(p.ours(p.d.getElementById('one-column-item-0')).length, 2);
      assert(p.ours(p.d.getElementById('one-column-item-0')).every(e => e.parentElement === fresh));
    } finally { p.close(); }
  });
  await test('a card with two players is ambiguous: Copy may stay, no Download', async () => {
    const p = page(); const extra = p.d.createElement('video'); p.d.querySelector('#media-card-0 .xg').append(extra);
    await p.scan();
    assert.equal(p.d.querySelectorAll('#one-column-item-0 .image-saver-tt-save-wrap').length, 0); assert.equal(p.d.querySelectorAll('#one-column-item-1 .image-saver-tt-save-wrap').length, 1);
    p.close();
  });
  await test('route-matched recommendation without More gets compact controls; other items and covers fail closed', async () => {
    const p = page();
    try {
      const card = p.d.getElementById('one-column-item-0'); card.style.position = 'relative';
      card.querySelector('button[data-e2e="more-menu-icon"]').remove();
      card.querySelector('section[data-e2e="feed-video"]').removeAttribute('data-e2e');
      await p.scan(); assert.equal(p.ours(card).length, 2);
      assert(p.ours(card).every(e => e.parentElement === card));
      const [copy, save] = p.ours(card);
      assert.equal(copy.style.top, save.style.top, 'the new player shows Save and Copy on one row');
      assert.equal(parseInt(save.style.left) - parseInt(copy.style.left), 36);
      p.copied = []; Object.defineProperty(p.w.navigator, 'clipboard', { value: { writeText: async text => p.copied.push(text) } });
      p.press(p.ours(card)[0]); await until(() => p.copied.length);
      assert.deepEqual(p.copied, ['https://tnktok.com/@dxtmrgpz/video/' + A]);
      const hit = p.d.elementFromPoint; p.d.elementFromPoint = () => p.d.body;
      p.press(p.save(0)); await sleep(60); assert.deepEqual(p.exported, [], 'body-only hit cannot prove a save');
      card.querySelector('video').style.pointerEvents = 'none';
      p.press(p.save(0)); await until(() => p.exported.length);
      assert.deepEqual(p.exported, [URL_A], 'trusted Save uses the one route-matched pointer-transparent player');
      p.d.elementFromPoint = hit;
      p.w.history.replaceState({}, '', '/@other/video/' + B); await p.scan(); assert.equal(p.ours(card).length, 0, 'route mismatch');
      p.w.history.replaceState({}, '', '/@dxtmrgpz/video/' + A);
      const cover = p.d.createElement('div'); p.d.body.append(cover);
      p.rects.set(cover, { left: 100, top: 80, width: 446, height: 640 });
      await p.scan(); assert.equal(p.ours(card).length, 0, 'foreign hit');
    } finally { p.close(); }
  });
  await test('For You recommendation without More uses the link and player from its own card', async () => {
    const p = page();
    try {
      const card = p.d.getElementById('one-column-item-0');
      card.style.position = 'relative';
      card.querySelector('button[data-e2e="more-menu-icon"]').remove();
      card.querySelector('section[data-e2e="feed-video"]').removeAttribute('data-e2e');
      const link = p.d.createElement('a');
      link.href = '/@dxtmrgpz/video/' + B;
      card.append(link);
      p.w.history.replaceState({}, '', '/foryou');
      await p.scan(); assert.equal(p.ours(card).length, 0, 'the other item cannot supply a link');
      link.href = '/@dxtmrgpz/video/' + A;
      await p.scan(); assert.equal(p.ours(card).length, 2);
      p.press(p.save(0)); await until(() => p.exported.length);
      assert.deepEqual(p.exported, [URL_A]);
    } finally { p.close(); }
  });
  await test('review regression: unknown containers cannot replace a missing More anchor', async () => {
    for (const shape of ['DivContentContainer', 'RightContainer', 'ActionItemContainer', '']) {
      const p = page();
      try {
        p.d.querySelector('#one-column-item-0 button[data-e2e="more-menu-icon"]').remove();
        p.d.querySelector('#media-card-0').removeAttribute('data-e2e'); // an unpositioned card cannot host controls
        if (shape) p.d.querySelector('#one-column-item-0').insertAdjacentHTML('beforeend', '<div class="css-unknown-' + shape + '">Caption only</div>');
        p.d.querySelector('#media-card-0').insertAdjacentHTML('beforeend', '<div class="image-saver-tt-copy-wrap"></div><div class="image-saver-tt-save-wrap"></div>');
        await p.scan();
        assert.equal(p.ours(p.d.querySelector('#one-column-item-0')).length, 0, shape || 'no rail');
        assert.equal(p.ours(p.d.querySelector('#one-column-item-1')).length, 2, 'the adjacent valid card is preserved');
      } finally { p.close(); }
    }
  });
  await test('review regression: covers inside the card refuse; a viewing dialog containing the actual video remains usable', async () => {
    for (const attr of ['role="dialog"', 'aria-modal="true"', 'class="ShareModal"', 'role="menu"', 'data-e2e="context-menu"']) {
      const p = page();
      try {
        await p.scan();
        p.d.querySelector('#one-column-item-0').insertAdjacentHTML('beforeend', '<div id="local-cover" ' + attr + '>Login or share sheet</div>');
        p.rects.set(p.d.getElementById('local-cover'), { left: 100, top: 80, width: 446, height: 640 });
        p.press(p.save(0)); await sleep(60);
        assert.deepEqual(p.sent, [], attr); assert.deepEqual(p.exported, [], attr);
        assert(p.save(0).classList.contains('is-error'), 'refusal stays visible');
      } finally { p.close(); }
    }
    const p = page();
    try {
      const art = p.d.querySelector('#one-column-item-0'), dialog = p.d.createElement('dialog');
      art.before(dialog); dialog.append(art); await p.scan();
      p.press(p.save(0)); await until(() => p.exported.length);
      assert.deepEqual(p.exported, [URL_A], 'the dialog owns the selected player');
    } finally { p.close(); }
  });
  await test('review regression: invisible players refuse; a card becoming ambiguous loses its controls', async () => {
    let p = page();
    try {
      await p.scan();
      p.rects.set(p.d.querySelector('#media-card-0 video'), { left: 100, top: 80, width: 0, height: 0 });
      p.press(p.save(0)); await sleep(60); assert.deepEqual(p.sent, []); assert.deepEqual(p.exported, []);
    } finally { p.close(); }
    p = page();
    try {
      await p.scan();
      p.d.querySelector('#one-column-item-0').insertAdjacentHTML('beforeend', '<div id="xgwrapper-0-7669022120734772999"><video></video></div>');
      await p.scan();
      assert.equal(p.ours(p.d.querySelector('#one-column-item-0')).length, 0);
      assert.equal(p.ours(p.d.querySelector('#one-column-item-1')).length, 2);
    } finally { p.close(); }
  });
  await test('review regression: local and transport refusals have a non-color error glyph and localized label', async () => {
    for (const mode of ['covered', 'throw', 'reject']) {
      const p = page();
      try {
        await p.scan(); const button = p.save(0), normal = button.innerHTML;
        if (mode === 'covered') {
          p.d.querySelector('#one-column-item-0').insertAdjacentHTML('beforeend', '<div role="dialog" id="transport-cover"></div>');
          p.rects.set(p.d.getElementById('transport-cover'), { left: 100, top: 80, width: 446, height: 640 });
        } else {
          const real = p.w.chrome.runtime.sendMessage;
          p.w.chrome.runtime.sendMessage = (m) => {
            if (m.action !== 'TIKTOK_INLINE_SAVE') return real(m);
            if (mode === 'throw') throw Error('Extension context invalidated');
            return Promise.reject(Error('Receiving end does not exist'));
          };
        }
        p.press(button); await sleep(60);
        assert(button.classList.contains('is-error'), mode); assert.notEqual(button.innerHTML, normal, 'error is not color alone');
        assert.equal(button.getAttribute('aria-label'), 'The action could not be completed.');
        assert.equal(button.getAttribute('title'), 'The action could not be completed.');
        assert.deepEqual(p.exported, []);
      } finally { p.close(); }
    }
  });
  await test('copykit60: TikTok glyphs come from the shared CopyKit helpers (class, decorative semantics, error state)', async () => {
    const p = page();
    try {
      await p.scan(); const kit = p.w.MediaLatchCopyKit, button = p.save(0);
      assert(typeof kit.checkIcon === 'function' && typeof kit.saveIcon === 'function' && typeof kit.errorIcon === 'function', 'the shared helpers exist after the manifest-ordered kit');
      const html = (s) => { const d = p.d.createElement('div'); d.innerHTML = s; return d.innerHTML; };
      assert.equal(button.querySelector('svg').outerHTML, html(kit.saveIcon('image-saver-tt-icon')), 'the save button shows the shared download glyph');
      const holder = p.d.createElement('div'); holder.innerHTML = kit.saveIcon('image-saver-tt-icon') + kit.checkIcon('image-saver-tt-icon') + kit.errorIcon('image-saver-tt-icon');
      for (const svg of holder.querySelectorAll('svg')) assert(svg.getAttribute('class') === 'image-saver-tt-icon' && svg.getAttribute('aria-hidden') === 'true' && svg.getAttribute('focusable') === 'false' && svg.getAttribute('width') === '20', svg.outerHTML.slice(0, 80));
      assert.deepEqual([...holder.querySelectorAll('svg')].map((s) => s.getAttribute('viewBox')), ['0 0 24 24', '2 2 20 20', '0 0 20 20'], 'each glyph keeps its own viewBox');
      const yt = p.d.createElement('div'); yt.innerHTML = kit.checkIcon('image-saver-yt-icon', '0 0 24 24') + kit.checkIcon('x', '"><img>');
      assert.deepEqual([...yt.querySelectorAll('svg')].map((s) => s.getAttribute('viewBox')), ['0 0 24 24', '2 2 20 20'], 'YouTube keeps its 24-unit check box; any other box falls back');
      const hostile = p.d.createElement('div'); hostile.innerHTML = kit.checkIcon('"><img src=x onerror=alert(1)>');
      assert(!hostile.querySelector('img') && hostile.querySelector('svg').getAttribute('class') === '', 'a non-class value is dropped, never interpolated into markup');
      const real = p.w.chrome.runtime.sendMessage;
      p.w.chrome.runtime.sendMessage = (m) => (m.action === 'TIKTOK_INLINE_SAVE' ? Promise.reject(Error('Receiving end does not exist')) : real(m));
      p.press(button); await sleep(60);
      assert(button.classList.contains('is-error') && button.querySelector('svg').outerHTML === html(kit.errorIcon('image-saver-tt-icon')), 'a refused save shows the shared non-color error glyph');
    } finally { p.close(); }
  });
  await test('author folders: TikTok item username string/object, preference off and both layouts stay with the selected video', async () => {
    for (const [mode, enabled, author, expected] of [['by_site_and_type',true,{uniqueId:'Selected.Creator',nickname:'Wrong Display'},'tiktok/selected.creator/Videos/'],['single',true,'Selected.Creator','selected.creator/'],['by_site_and_type',false,'Selected.Creator','tiktok/Videos/']]) {
      const p=page({settings:{folderOrganizationMode:mode,tiktokAuthorFolders:enabled},authors:['neighbour.creator',author]});
      try {await p.scan();p.press(p.save(1));await until(()=>p.exported.length);assert.deepEqual(p.exported,[URL_B]);assert(p.options[0].filename.startsWith('SavedImages/'+expected),p.options[0].filename);const records=await p.records();assert.equal(records[0].author?.id,'selected.creator');}finally{p.close();}
    }
  });
  await test('author folders: absent/malformed TikTok author never becomes the avatar, nickname or neighbouring author', async () => {
    for (const author of [null,{}, {nickname:'NotAUsername'}, '../escape', '...', {uniqueId:42}]) {
      const p=page({settings:{folderOrganizationMode:'by_site_and_type',tiktokAuthorFolders:true},authors:['neighbour.creator',author]});
      try {await p.scan();p.press(p.save(1));await until(()=>p.exported.length);assert.deepEqual(p.exported,[URL_B]);assert(p.options[0].filename.startsWith('SavedImages/tiktok/Videos/'),p.options[0].filename);assert.equal(p.options[0].filename.split('/').pop(),B+'.mp4','item naming does not require a known author');const records=await p.records();assert.equal(records[0].author,undefined);}finally{p.close();}
    }
  });
  // ---- Download: the trusted press freezes the card's own player; the worker resolves exactly that item ----
  await test('Download on card B saves B\'s own exact signed file through the real worker path; A is never asked or fetched; the right-click capture is not read', async () => {
    const p = page(); await p.scan();
    rightClick(p, p.d.querySelector('#media-card-0 [class*="DivMediaCardOverlay"]'), false); // an earlier right-click on A
    p.press(p.save(1)); await until(() => p.exported.length);
    assert.deepEqual(p.exported, [URL_B]); assert(!p.fetched.includes(URL_A));
    assert.equal(p.options[0].filename.split('/').pop(), B + '.mp4', 'the verified item ID names the file, never an image timestamp');
    assert.deepEqual(p.sent.map((m) => [m.action, m.item]), [['TIKTOK_INLINE_SAVE', B]], 'only a token and the item id travel');
    assert(/^[a-f0-9]{32}$/.test(p.sent[0].token));
    assert(!p.scripts.some((c) => c.name === 'selectSocialPlayer' || c.name === 'readContextMediaTarget' || c.name === 'verifyContextOwner'), 'no right-click capture involved');
    assert.deepEqual(p.scripts.filter((c) => c.world === 'MAIN').map((c) => [c.name, JSON.stringify(c.target)]), [['readSocialPlayerItem', JSON.stringify({ tabId: 1, documentIds: ['doc-1'] })]]);
    p.close();
  });
  await test('keyboard (Enter/Space) presses work; an untrusted click does nothing; a rapid second press makes no second job; a later explicit press saves again', async () => {
    let p = page(); await p.scan();
    p.press(p.save(0), { key: 'Enter' }); await until(() => p.exported.length); assert.deepEqual(p.exported, [URL_A]); p.close();
    p = page(); await p.scan(); p.press(p.save(0), { trusted: false }); await sleep(150); assert.deepEqual(p.sent, []); assert.deepEqual(p.exported, []); p.close();
    p = page(); await p.scan(); p.slow = 120;
    p.press(p.save(1)); p.press(p.save(1)); await sleep(400);
    assert.equal(p.exported.length, 1, 'one job for a double click'); assert.equal(p.sent.length, 1, 'the second press is ignored while busy');
    await sleep(1600); p.press(p.save(1), { key: ' ' }); await until(() => p.exported.length === 2);
    assert.deepEqual(p.exported, [URL_B, URL_B], 'an explicit later save is honoured'); p.close();
  });
  await test('a player covered by a dialog/menu, offscreen, recycled to another stream or reparented before the proof saves nothing and requests nothing', async () => {
    let p = page(); await p.scan(); p.d.body.insertAdjacentHTML('beforeend', '<div role="dialog" id="cover"></div>'); p.rects.set(p.d.getElementById('cover'), { left: 0, top: 0, width: 1024, height: 768 });
    p.press(p.save(0)); await sleep(150); assert.deepEqual(p.sent, [], 'covered: nothing sent'); assert(p.save(0).classList.contains('is-error'), 'a visible refusal'); p.close();
    p = page(); await p.scan(); for (const sel of ['#one-column-item-0', '#one-column-item-0 *']) for (const el of p.d.querySelectorAll(sel)) { const b = p.rects.get(el); if (b) p.rects.set(el, { ...b, top: b.top - 5000 }); }
    p.press(p.save(0)); await sleep(150); assert.deepEqual(p.sent, [], 'offscreen: nothing sent'); p.close();
    p = page(); await p.scan(); p.hook = (m) => { if (m.action === 'TIKTOK_INLINE_PROOF') p.d.querySelector('#media-card-1 video').setAttribute('data-stream', 'blob:https://www.tiktok.com/recycled'); };
    p.press(p.save(1)); await sleep(300); assert.deepEqual(p.exported, []); assert.deepEqual(p.fetched, []); assert.deepEqual(p.failures, ['NO_MEDIA']); p.close();
    p = page(); await p.scan(); p.hook = (m) => { if (m.action === 'TIKTOK_INLINE_PROOF') p.d.querySelector('#one-column-item-0 .xg').append(p.d.querySelector('#media-card-1 video')); };
    p.press(p.save(1)); await sleep(300); assert.deepEqual(p.exported, []); assert.deepEqual(p.fetched, []); p.close();
  });
  await test('the worker refuses forged senders and items, replays, a replaced document and an item the page props do not confirm', async () => {
    for (const sender of [{ url: 'https://www.tiktok.com.evil.example/@a/video/1' }, { frameId: 3 }, { documentId: '' }, { tab: { id: 1, active: false, url: PAGE } }, { url: 'http://www.tiktok.com/@a/video/1' }]) {
      const p = page(); await p.scan(); p.sender = sender; p.press(p.save(0)); await sleep(200);
      assert.deepEqual(p.exported, [], JSON.stringify(sender)); assert.equal(p.asked || 0, 0, 'no proof is asked of a forged sender'); p.close();
    }
    let p = page(); await p.scan(); p.press(p.save(0)); await until(() => p.exported.length);
    p.w.chrome.runtime.sendMessage({ action: 'TIKTOK_INLINE_SAVE', token: p.sent[0].token, item: A }); await sleep(250);
    assert.equal(p.exported.length, 1, 'a replayed token saves nothing more'); p.close();
    p = page(); await p.scan(); const real = p.w.chrome.runtime.sendMessage; p.w.chrome.runtime.sendMessage = (m) => real({ ...m, item: B }); p.press(p.save(0)); await sleep(250);
    assert.deepEqual(p.exported, [], 'the item named by the message must be the one the document proves'); p.close();
    // the document is replaced right after it proved the player: the pinned page-world read must fail
    p = page(); await p.scan(); const ask = p.s.chrome.tabs.sendMessage; p.s.chrome.tabs.sendMessage = async (id, m, o) => { const r = await ask(id, m, o); if (m.action === 'TIKTOK_INLINE_PROOF') p.docId = 'doc-2'; return r; };
    p.press(p.save(0)); await sleep(300); assert.deepEqual(p.exported, []); assert.deepEqual(p.fetched, []); assert.deepEqual(p.failures, ['UNRESOLVED_BLOB_MEDIA']); p.close();
    // the player moves into another card's wrapper after its document proved it: the page props then name that other item, which is refused
    p = page(); await p.scan(); const ask2 = p.s.chrome.tabs.sendMessage; p.s.chrome.tabs.sendMessage = async (id, m, o) => { const r = await ask2(id, m, o); if (m.action === 'TIKTOK_INLINE_PROOF') p.d.querySelector('#xgwrapper-0-' + A + ' .xg').append(p.d.querySelector('#media-card-1 video')); return r; };
    p.press(p.save(1)); await sleep(300); assert.deepEqual(p.exported, [], 'a player that changed wrapper after the proof is not saved as the other item'); assert(!p.fetched.includes(URL_A)); assert.deepEqual(p.failures, ['UNRESOLVED_BLOB_MEDIA']); p.close();
    p = page(); await p.scan(); p.d.querySelector('#xgwrapper-0-' + B).parentElement['__reactFiber$test'] = { memoizedProps: { item: { id: A, video: { playAddr: URL_A } } }, return: null };
    p.press(p.save(1)); await sleep(300); assert.deepEqual(p.exported, [], 'props naming another item are refused'); assert(!p.fetched.includes(URL_A)); p.close();
  });
  // ---- right-click: TikTok keeps its own menu; Shift+right-click on a player card opens the browser menu ----
  await test('right-click over the route-matched feed-video overlay proves its sole player', async () => {
    const p = page();
    try {
      const scope = p.d.getElementById('media-card-0'), overlay = scope.querySelector('[class*="DivMediaCardOverlay"]');
      const video = scope.querySelector('video');
      p.d.elementsFromPoint = () => [overlay, scope, p.d.body];
      rightClick(p, overlay, true);
      assert.equal(p.w.__imageSaverContextTarget?.media?.ref.deref(), video);
      p.w.history.replaceState({}, '', '/@other/video/' + B);
      rightClick(p, overlay, true);
      assert(!p.w.__imageSaverContextTarget?.media, 'the overlay cannot borrow a different item’s player');
    } finally { p.close(); }
  });
  await test('right-click: plain keeps TikTok\'s own menu; Shift on the player card (overlay or player) keeps the browser menu and is captured as the player; Shift on the rail or elsewhere is TikTok\'s', async () => {
    const p = page({ worker: false }); await p.scan();
    let tiktokMenu = 0; p.d.addEventListener('contextmenu', (e) => { tiktokMenu++; e.preventDefault(); e.stopPropagation(); }); // TikTok's own listener (above the card, observed)
    const overlay = p.d.querySelector('#media-card-0 [class*="DivMediaCardOverlay"]');
    assert.equal(rightClick(p, overlay, false).defaultPrevented, true); assert.equal(tiktokMenu, 1, 'plain right-click: TikTok opens its menu');
    assert.equal(rightClick(p, overlay, true).defaultPrevented, false); assert.equal(tiktokMenu, 1, 'Shift right-click on the overlay: the page handler is not reached, nothing is prevented');
    assert.equal(p.w.__imageSaverContextTarget.media && p.w.__imageSaverContextTarget.media.kind, 'player', 'the capture names the card\'s player for "Save media"');
    assert.equal(rightClick(p, p.d.querySelector('#media-card-0 video'), true).defaultPrevented, false, 'Shift on the player itself as well');
    assert.equal(rightClick(p, p.d.querySelector('#one-column-item-0 [data-e2e="like-icon"]'), true).defaultPrevented, true, 'the rail is not a player card');
    assert.equal(tiktokMenu, 2);
    p.close();
    const q = page({ url: 'https://www.instagram.com/reels/DefTURuSN2j/', worker: false }); let igMenu = 0; q.d.addEventListener('contextmenu', (e) => { igMenu++; e.preventDefault(); });
    rightClick(q, q.d.querySelector('#media-card-0 [class*="DivMediaCardOverlay"]'), true); assert.equal(igMenu, 1, 'other sites keep their own handlers'); q.close();
  });
  console.log(`${passed} TikTok control checks passed, ${failed} failed (SYNTHETIC: simulated pages, layout, fibers, input, network and export)`);
})().catch((e) => { console.error(e); process.exitCode = 1; });
