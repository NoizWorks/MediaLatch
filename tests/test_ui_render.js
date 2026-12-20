// Rendering tests of the real extension pages (React, shadcn/ui and Radix UI).
// bundled from ui/src and run in a jsdom window with the real lib/feedback.js and lib/folder_path.js and a mocked Chrome.
// Needs the UI dev dependencies:  npm ci --prefix ui   (jsdom, vite, react). Exit code 3 means they are missing.
// Evidence boundary: jsdom - roles, names, states, events and text are checked; there is no layout, no real focus ring or
// contrast rendering, no real clipboard, tabs, popup or Chromium. It is NOT an extension-popup test.
const REPO_ROOT = require('node:path').resolve(__dirname, '..');
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const { createRequire } = require('module');
const { pathToFileURL } = require('url');

const ROOT = REPO_ROOT;
const UI = path.resolve(ROOT, 'ui');
const read = (p) => fs.readFileSync(path.resolve(ROOT, p), 'utf8');
const currentVersion = JSON.parse(read('manifest.json')).version;
const messageCount=(p,text)=>text?p.doc.body.textContent.split(text).length-1:0;

if (!fs.existsSync(path.join(UI, 'node_modules', 'jsdom')) || !fs.existsSync(path.join(UI, 'node_modules', 'vite'))) {
  console.error('test_ui_render.js: UI dev dependencies are missing. Run: npm ci --prefix ui');
  process.exit(3);
}
const { JSDOM } = createRequire(path.join(UI, 'package.json'))('jsdom');

let passed = 0;
let failed = 0;
function assert(cond, name) {
  if (cond) { passed++; console.log(`[PASS] ${name}`); } else { failed++; console.error(`[FAIL] ${name}`); }
}
const sleep = (ms = 0) => new Promise((r) => setTimeout(r, ms));

// ---------------------------------------------------------------------------------------------------
// Test bundle (real components, development React)
// ---------------------------------------------------------------------------------------------------
const outDir = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'medialatch-render-'));
let bundle;
try {
  const build = spawnSync(process.execPath, [path.join(UI, 'node_modules', 'vite', 'bin', 'vite.js'), 'build', '-c', 'vite.test.config.ts', '--outDir', outDir], { cwd: UI, encoding: 'utf8', timeout: 120000 });
  if (build.status !== 0) throw new Error('test bundle build failed:\n' + (build.error?.message || (build.stdout + build.stderr).slice(-1500)));
  bundle = fs.readFileSync(path.join(outDir, 'render-bundle.js'), 'utf8');
} finally {
  fs.rmSync(outDir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
}
const libFeedback = read('lib/feedback.js');
const libFolder = read('lib/folder_path.js');

// ---------------------------------------------------------------------------------------------------
// Records and a message-answering Chrome mock
// ---------------------------------------------------------------------------------------------------
const FB = (() => { const sb = { URL }; require('vm').createContext(sb); require('vm').runInContext(libFeedback, sb); return sb.ImageSaverFeedback; })();
// The worker's own site buckets (worker/statistics.js) answer the statistics requests of the mocked Chrome.
const ST = (() => { const sb = { URL, structuredClone }; require('vm').createContext(sb); require('vm').runInContext(libFeedback, sb); require('vm').runInContext(read('lib/sites.js'), sb); require('vm').runInContext(read('worker/statistics.js'), sb); return sb.MediaLatchStatistics; })();
const siteBuckets = (records) => Object.fromEntries(ST.SITES.map((id) => [id, FB.computeStats(records.filter((r) => ST.siteOf(r) === id))]));
function activityOf(records) {
  const activity={daily:{},hourly:{}};
  for(const r of records){
    if(r.state!=='complete')continue;
    const t=new Date(r.updatedAt),day=t.getFullYear()*10000+(t.getMonth()+1)*100+t.getDate(),hour=Math.floor(+t/3600000)*3600000;
    const measured=r.output.sizeKind==='measured' && Number.isFinite(r.output.sizeBytes),site=ST.siteOf(r);
    for(const [period,key] of [['daily',day],['hourly',hour]]){
      const sites=activity[period][key]??={},row=sites[site]??={count:0,knownBytes:0,measuredCount:0,videoBytes:0};
      row.count++;
      if(measured){row.measuredCount++;row.knownBytes+=r.output.sizeBytes;if(['video','gif'].includes(r.output.type))row.videoBytes+=r.output.sizeBytes;}
    }
  }
  return activity;
}
let seq = 0;
const T0 = Date.now() - 3600 * 1000;
function rec(over = {}) {
  seq++;
  return FB.sanitizeRecord({
    id: `op-ui-${String(seq).padStart(4, '0')}`,
    createdAt: T0 + seq * 1000,
    updatedAt: T0 + seq * 1000 + 500,
    state: 'complete',
    site: 'example.com',
    sourceHost: 'cdn.example.com',
    filename: `picture-${seq}.jpg`,
    filenameKind: 'actual',
    output: { type: 'pic', ext: '.jpg', evidence: 'verified_mime', mime: 'image/jpeg', sizeBytes: 1000, sizeKind: 'measured' },
    ...over,
  });
}
const failure = (stage, category, extra = {}) => ({ stage, category, code: '', status: null, downloadError: '', ...extra });
const unnamedFailure = () => rec({ state: 'failed', filename: '', filenameKind: '', output: {}, failure: failure('resolve', 'unresolved', { code: 'NO_MEDIA' }) });

function makeChrome(state) {
  const calls = { tabsCreate: [], localSets: [], messages: [], releaseRequests: [], folderSearches: [], folderShows: [] };
  const chrome = {
    runtime: {
      id: 'testid',
      getManifest: () => ({ version: state.version || '2.0.0', update_url: state.updateUrl }),
      ...state.browserUpdate ? {id:'cimghidldpjhhhngdhigddjfpcofhbmh',requestUpdateCheck:state.browserUpdate} : {},
      getURL: (p) => `chrome-extension://testid/${p}`,
      sendMessage: async (msg) => {
        calls.messages.push(msg.action);
        if (msg.action === 'DOWNLOADS_LIST' && state.downloadGates?.length && (await state.downloadGates.shift()) === 'fail') throw new Error('MESSAGING_DOWN');
        if (state.failMessages) throw new Error('MESSAGING_DOWN');
        if(msg.action==='PREVIEW_CACHE_INFO' || msg.action==='PREVIEW_CACHE_CLEAR' || msg.action==='PREVIEW_CACHE_LIMIT'){
          if(state.failPreviewCache)return {success:false,error:'PREVIEW_STORAGE'};
          if(msg.action==='PREVIEW_CACHE_LIMIT')state.local.previewCacheLimitMiB=msg.limit;
          if(msg.action==='PREVIEW_CACHE_CLEAR')state.previewCache={count:0,bytes:0};
          return {success:true,limit:state.local.previewCacheLimitMiB===undefined?512:state.local.previewCacheLimitMiB,...(state.previewCache || {count:2,bytes:4096})};
        }
        // Pages that do not exercise cloud storage see a healthy worker with nothing connected (this PC), exactly like a fresh install.
        if(msg.action.startsWith('VK_'))return state.vkRoute?state.vkRoute(msg):{success:true,vk:{state:'disconnected',channels:[]}};
        if(msg.action.startsWith('POSTS_'))return state.postsRoute?state.postsRoute(msg):{success:false,error:'FORBIDDEN'};
        if (msg.action.startsWith('CLOUD_')) return state.cloudRoute ? state.cloudRoute(msg) : msg.action === 'CLOUD_STATUS' ? { success: true, backend: 'local', providers: [] } : { success: false, error: 'FORBIDDEN' };
        if(msg.action === 'DOWNLOADS_LIST' || msg.action === 'DOWNLOADS_COMMAND') {
          if(msg.command==='pause'){state.paused=!state.paused;(state.queueCommands=state.queueCommands||[]).push('pause');}
          if(msg.action === 'DOWNLOADS_COMMAND')(state.downloadCommands=state.downloadCommands||[]).push({command:msg.command,id:msg.id});
          if(msg.command==='remove'){if(state.failRemoval || state.failRemovalIds?.includes(msg.id))return {success:false};const op=state.jobs?.find(j=>j.id===msg.id)?.op || msg.id;if(state.jobs)state.jobs=state.jobs.filter(j=>j.id!==msg.id);state.session=state.session.filter(r=>r.id!==op);}
          if(msg.command==='cancelBatch'){(state.batchCommands=state.batchCommands||[]).push({id:msg.id});if(state.batchGate)await state.batchGate;if(state.failBatch){if(state.failStores)state.batches=(state.batches||[]).map(b=>b.id===msg.id?{...b,cancelRequested:true,cancelling:true}:b);return {success:false,error:'STORAGE_FAILED'};}state.batches=(state.batches||[]).map(b=>b.id===msg.id?{...b,cancelRequested:true,cancelling:true}:b);}
          return {success:true,jobs:state.jobs || state.session.map(r=>({id:r.id,op:r.id,managed:false,filename:r.filename || 'media',state:r.state==='saving'?'receiving':r.state==='interrupted'?'failed':r.state,received:1024,total:r.state==='saving'?null:2048,speed:0,error:'',ready:false})).reverse(),paused:state.paused===true,...(state.batches?{batches:state.batches}:{})};
        }
        if (msg.action === 'SOURCE_LINK_GET') {
          if(state.sourceRoute)return state.sourceRoute(msg);
          const rec=state.session.find(r=>r.id===msg.op),job=state.jobs?.find(j=>j.op===msg.op);
          const url=FB.sharePostUrl(rec?.postUrl || job?.postUrl,state.local);
          return url?{success:true,url}:{success:false};
        }
        if (msg.action === 'THUMBNAIL_GET') {(state.thumbnailRequests ||= []).push({id:msg.id,op:msg.op,large:msg.large===true});const data=(msg.large===true?state.galleryThumbnails?.[msg.id]:null)||state.thumbnails?.[msg.id]||null;if(state.thumbnailGates?.length)await state.thumbnailGates.shift();return {success:true,data};}
        if (msg.action === 'FEEDBACK_LIST') {
          const snapshot = state.session.slice().reverse();
          const gate = state.listGates && state.listGates.shift();
          if (gate) await gate;
          return { success: true, records: snapshot };
        }
        if (msg.action === 'FEEDBACK_MARK_SEEN' || msg.action === 'FEEDBACK_CLEAR') return { success: true, records: state.session.slice().reverse() };
        if (msg.action === 'DEBUG_LIST' || msg.action === 'DEBUG_CLEAR') {
          // DEBUG-MENU-01: the worker's private journal answer (the page re-sanitizes every event)
          if (state.failDebug) return { success: false, error: 'DEBUG_UNAVAILABLE' };
          const d = state.debug || (state.debug = { events: [] });
          if (msg.action === 'DEBUG_CLEAR') { if (state.failDebugClear) return { success: false, error: 'DEBUG_CLEAR_FAILED' }; d.events = []; d.dropped = 0; d.expired = 0; }
          return { success: true, events: d.events, retained: d.events.length, persisted: d.persisted ?? d.events.length, dropped: d.dropped || 0, expired: d.expired || 0, storageError: d.storageError || '' };
        }
        if (msg.action.startsWith('DATA_') && state.dataRoute) return state.dataRoute(msg);
        if (msg.action === 'STATISTICS_LIST' || msg.action === 'STATISTICS_CLEAR') {
          if (msg.action === 'STATISTICS_CLEAR') { if (state.failClear) return { success: false }; state.history = []; state.activityRecords = []; }
          if (msg.action === 'STATISTICS_LIST' && state.failStats) return { success: false };
          if (state.statsOverride) return { success: true, stats: state.statsOverride, imported: 0, sites: { x: state.statsOverride } };
          return { success: true, stats: FB.computeStats(state.history), activity:activityOf(state.activityRecords ?? state.history), imported: 0, ...(state.noSites ? {} : { sites: siteBuckets(state.history) }) };
        }
        return undefined;
      },
      onMessage: {
        addListener: (cb) => { (state.msgListeners = state.msgListeners || []).push(cb); },
        removeListener: (cb) => { state.msgListeners = (state.msgListeners || []).filter((x) => x !== cb); },
      },
    },
    downloads: {
      search:async query=>{calls.folderSearches.push(query);return state.nativeItems || [];},
      show:id=>{if(state.failFolderShow)throw Error('MISSING');calls.folderShows.push(id);},
    },
    storage: {
      local: {
        get: async (defaults) => {
          // Existing-profile fixtures opt out of promotions; dedicated cases exercise cadence and presentation.
          if (!state.supportScenario && defaults && 'projectSupportV1' in defaults) return {projectSupportV1:{disabled:true}};
          // Ordinary fixtures represent an existing profile; dedicated scenarios exercise unseen releases.
          if (!state.whatsNewScenario && defaults && 'whatsNewSeenVersion' in defaults) return {whatsNewSeenVersion:currentVersion};
          if (state.failGet) throw new Error('UNREADABLE');
          if(defaults && 'subfolder' in defaults && 'notifySuccess' in defaults){if(state.savedPrefsGate)await state.savedPrefsGate;if(state.failSavedPrefs)throw new Error('SAVED_PREFS_UNREADABLE');}
          if (state.guideGate && defaults && 'firstRunGuideDismissed' in defaults) await state.guideGate;
          const captured = { ...(defaults || {}), ...state.local };
          if (state.getGate) await state.getGate;
          return captured;
        },
        set: async (v) => {
          if (state.setGate) await state.setGate;
          if (state.failSet) throw new Error('QUOTA');
          calls.localSets.push(JSON.parse(JSON.stringify(v)));
          const changes = {};
          for (const k of Object.keys(v)) changes[k] = { oldValue: state.local[k], newValue: v[k] };
          Object.assign(state.local, v);
          for (const cb of state.changeListeners || []) cb(changes, 'local');
        },
      },
      onChanged: {
        addListener: (cb) => { (state.changeListeners = state.changeListeners || []).push(cb); },
        removeListener: (cb) => { state.changeListeners = (state.changeListeners || []).filter((x) => x !== cb); },
      },
    },
    tabs: { create: async (o) => { if (state.failTabs) throw new Error('TABS'); calls.tabsCreate.push(o.url); return { id: 1 }; } },
    // the browser UI language (UI-LOCALIZATION-01): Russian unless a test sets state.uiLanguage; a saved uiLanguage wins over it
    i18n: { getUILanguage: () => (state.uiLanguage === undefined ? 'ru' : state.uiLanguage) },
  };
  return { chrome, calls };
}

// ---------------------------------------------------------------------------------------------------
// jsdom page: the real bundle on a window that has the shared libraries and the mocked chrome
// ---------------------------------------------------------------------------------------------------
async function page(kind, state, { search = '', hash = '', clipboard, directory, prepareWindow } = {}) {
  // The full suite creates hundreds of isolated VM bundles; collect closed fixtures periodically between scenarios.
  if ((page.count = (page.count || 0) + 1) % 16 === 0) global.gc?.();
  const { chrome, calls } = makeChrome(state);
  const url = `chrome-extension://testid/popup/${kind === 'quick' ? 'quick' : 'popup'}.html${search}${hash}`;
  const dom = new JSDOM('<!doctype html><html lang="ru" class="dark"><body><div id="root"></div></body></html>', { url, runScripts: 'outside-only', pretendToBeVisual: true });
  const win = dom.window;
  if(kind==='quick'&&!win.HTMLElement.prototype.showPopover){
    const togglePopover=function(newState){
      const event=new win.Event('beforetoggle');
      Object.defineProperty(event,'newState',{value:newState});
      this.dispatchEvent(event);
    };
    win.HTMLElement.prototype.showPopover=function(){togglePopover.call(this,'open')};
    win.HTMLElement.prototype.hidePopover=function(){togglePopover.call(this,'closed')};
  }
  win.structuredClone = structuredClone;
  win.eval(libFeedback);
  win.eval(libFolder);
  const closed = [];
  const scrolled = [];
  const consoleErrors = [];
  const logError = win.console.error.bind(win.console);
  const closeWindow = win.close.bind(win);
  win.console.error = (...args) => { consoleErrors.push(args.join(' ')); logError(...args); };
  win.close = () => { closed.push(1); };
  win.chrome = chrome;
  win.fetch = async (url, init) => {
    calls.releaseRequests.push({ url, init });
    return state.fetchRelease ? state.fetchRelease(url, init) : { ok: true, json: async () => [] };
  };
  win.navigator.clipboard = clipboard || { writeText: async () => {} };
  Object.defineProperty(win.navigator, 'userAgentData', { value: { brands: [{ brand: 'Chromium', version: '126' }] }, configurable: true });
  win.HTMLElement.prototype.scrollIntoView = function () { scrolled.push(this.getAttribute('data-slot')); };
  win.HTMLElement.prototype.hasPointerCapture = () => false;
  win.HTMLElement.prototype.setPointerCapture = () => {};
  win.HTMLElement.prototype.releasePointerCapture = () => {};
  // jsdom has no geometry; real scrollbar resizing and dragging are checked in the headless layout fixture.
  win.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} };
  win.matchMedia = query => ({matches:query==='(min-width: 768px)',addEventListener(){},removeEventListener(){}});
  const channels = [], closedPorts = new WeakSet();
  win.MessageChannel = class extends MessageChannel { constructor() { super(); channels.push(this); for(const port of [this.port1,this.port2])port.once('close',()=>closedPorts.add(port)); } }; // React scheduler ports belong to this fixture.
  prepareWindow?.(win);
  win.eval(bundle);
  win.IS_REACT_ACT_ENVIRONMENT = true;
  const U = win.__ui;
  const doc = win.document;
  const root = U.createRoot(doc.getElementById('root'));
  const p = { win, doc, U, state, calls, closed, scrolled, consoleErrors, chrome, root };
  p.settle = async (n = 6) => { for (let i = 0; i < n; i++) await U.act(async () => { await sleep(0); }); };
  p.q = (sel, from = doc) => from.querySelector(sel);
  p.qa = (sel, from = doc) => Array.from(from.querySelectorAll(sel));
  p.byText = (sel, re, from = doc) => Array.from(from.querySelectorAll(sel)).find((n) => re.test(n.textContent || ''));
  p.byLabel = (sel, re, from = doc) => Array.from(from.querySelectorAll(sel)).find((n) => re.test(n.getAttribute('aria-label') || ''));
  p.text = () => doc.body.textContent;
  // UI-VIOLET-PRO-34: a file's identity, outcome, failure detail and report action open from its info control (Radix popover, portalled).
  p.info = async (card) => { await p.click(card.querySelector('[data-file-info-trigger]')); return p.q('[data-slot="job-info-content"]'); };
  p.report = async (card) => { const info = await p.info(card); await p.click(info.querySelector('[data-slot="file-info-report-trigger"]')); return p.q('[data-slot="file-info-report"]'); };
  p.closeInfo = async () => { const report = p.q('[data-slot="file-info-report"]'); if (report) await p.key(report, 'Escape'); const open = p.q('[data-slot="job-info-content"]'); if (open) await p.key(open, 'Escape'); };
  p.click = async (el) => { await U.act(async () => { el.dispatchEvent(new win.MouseEvent('click', { bubbles: true, cancelable: true })); await sleep(0); }); await p.settle(3); };
  p.mousedown = async (el) => { await U.act(async () => { el.dispatchEvent(new win.MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0 })); if(el.dataset.slot==='settings-view-choice')el.dispatchEvent(new win.MouseEvent('click',{bubbles:true,cancelable:true})); await sleep(0); }); await p.settle(3); };
  p.key = async (el, key) => { await U.act(async () => { el.dispatchEvent(new win.KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })); await sleep(5); }); await p.settle(3); };
  p.type = async (el, value) => {
    const proto = el.tagName === 'TEXTAREA' ? win.HTMLTextAreaElement.prototype : win.HTMLInputElement.prototype;
    const setter = Object.getOwnPropertyDescriptor(proto, 'value').set;
    await U.act(async () => { setter.call(el, value); el.dispatchEvent(new win.Event('input', { bubbles: true })); await sleep(0); });
    await p.settle(2);
  };
  // the pages render inside the language provider, as quick-main.tsx and full-main.tsx do
  p.language = U.createLanguage({ chrome, navigator: win.navigator });
  const provide = (el, titleKey) => U.React.createElement(U.I18nProvider, { language: p.language, titleKey }, el);
  if (kind === 'quick') {
    p.quick = U.createQuick({ chrome, window: win });
    await U.act(async () => { root.render(provide(U.React.createElement(U.QuickApp, { quick: p.quick }))); });
    await U.act(async () => { await p.quick.ready; });
  } else if (kind === 'postModal') {
    await U.act(async () => { root.render(provide(U.React.createElement(U.InPagePostModal, { token: 'fixture-token' }))); });
  } else {
    p.settings = U.createSettings({ chrome, FolderPath: win.ImageSaverFolderPath, directory, now:()=>Date.UTC(2026,9,22,9,5,3) });
    await U.act(async () => { root.render(provide(U.React.createElement(U.FullApp, { settings: p.settings }), 'app.title')); });
    await U.act(async () => { await p.settings.load(); });
  }
  await U.act(async () => { await p.language.ready; });
  await p.settle(8);
  p.rows = () => p.qa('[data-slot="result-item"]');
  p.tabs = () => p.qa('[role="tab"]');
  p.changeHash = async hash => {
    await U.act(async () => { win.location.hash = hash; await sleep(0); });
    await p.settle(4);
  };
  p.unmount = async (afterUnmount) => {
    try { await U.act(async () => { root.unmount(); p.settings?.dispose(); }); await afterUnmount?.(); }
    finally {
      let timerRan = false;
      win.setTimeout(() => { timerRan = true; }, 0);
      closeWindow();
      // Closing an already-closed Node MessagePort emits no second close event.
      await Promise.all(channels.flatMap(c => [c.port1, c.port2]).filter(port=>!closedPorts.has(port)).map(port => new Promise(resolve => { port.once('close', resolve); port.close(); })));
      await sleep(0);
      if (timerRan || channels.some(c => [c.port1,c.port2].some(port=>!closedPorts.has(port)||port.hasRef()))) throw Error('UI fixture retained its timers or scheduler ports');
    }
  };
  return p;
}

// PERF138: the once-a-second stale-speed timer exists only for a receiving list that is shown in a visible document. The live
// one-second intervals of the page are the observable scheduled work; a hidden or inactive panel stays mounted but schedules none.
async function animation191Checks(){
  for(const lang of ['en','ru']){
    const p=await page('full',{session:[],history:[],local:{uiLanguage:lang}},{hash:'#saving'});
    const check=()=>p.q('#askMp4Format'),state=()=>p.settings.store.getState();
    assert(check()?.getAttribute('role')==='checkbox' && check().getAttribute('aria-checked')==='true' && p.q('label[for="askMp4Format"]').textContent.includes(lang==='ru'?'MP4':'MP4'),'animation191 '+lang+': labelled format checkbox starts enabled');
    assert(check().parentElement.className==='flex h-9 items-center gap-2.5' && p.q('label[for="askMp4Format"]').className.includes('text-[13px]'),'animation191 '+lang+': checkbox row uses the same alignment and text size as Debug grouping');
    assert(p.q('#mp4FormatHint')?.textContent.includes(lang==='ru'?'GIF':'GIF') && check().getAttribute('aria-describedby')==='mp4FormatHint','animation191 '+lang+': the hint explains the disabled behavior');
    await p.click(check());assert(state().askMp4Format===false && state().dirty && p.state.local.askMp4Format===undefined,'animation191 '+lang+': click changes the unsaved draft');
    await p.U.act(async()=>p.settings.discard());await p.settle();
    assert(check().getAttribute('aria-checked')==='true' && !state().dirty,'animation191 '+lang+': Discard restores the checkbox');
    await p.click(check());await p.U.act(async()=>p.settings.save());await p.settle();
    assert(p.state.local.askMp4Format===false && !state().dirty && check().getAttribute('aria-checked')==='false','animation191 '+lang+': Save persists the disabled choice');
    await p.unmount();
  }
}

async function blur84Checks(){
  const css=read('ui/src/index.css'), source=read('ui/src/components/ui/collapsible.tsx');
  const scroll=/\[data-popup="quick"\] #quickMain \{([^}]+)\}/.exec(css)[1];
  assert(!/mask-image|translateZ|will-change|backface-visibility/.test(scroll),'blur84: scroll text is neither masked nor forced onto a transformed bitmap layer');
  assert(!/footer::before/.test(css),'popup92: no opaque footer fade cuts through the stationary popup backdrop');
  assert(!/data-popup-motion|collapsible-window/.test(css+source) && !/getBoundingClientRect|\.animate\(/.test(source),'blur84: preserved disclosures use one interruptible CSS path without paired text translations or click-time measurement');
  assert(/--motion-disclosure-open: 200ms/.test(css)&&/--motion-disclosure-close: 200ms/.test(css)&&/--motion-disclosure-ease: cubic-bezier\(0.22, 1, 0.36, 1\)/.test(css),'blur84: both disclosure directions retain the requested 200ms curve');
  assert(/\[data-slot="collapsible-body"\] \{[^}]*min-height: 0[^}]*overflow: hidden[^}]*transform: none[^}]*filter: none[^}]*will-change: auto/.test(css)&&!/collapsible-body[^\n]*transform: translate/.test(css),'blur84: the body clips at zero height and never scales, translates or fades its text');
  assert(!/@keyframes medialatch-(?:menu-enter|menu-exit|pop-in|pop-out)[^\n]*scale/.test(css),'blur84: floating text surfaces retain fade animation without scale');
  assert(/\[data-popup="quick"\] \.ambient-ribbon \{[^}]*position:absolute[^}]*width:424px[^}]*height:560px/.test(css)&&/\[data-popup="quick"\]::before \{[^}]*position:absolute[^}]*height:560px/.test(css),'blur84: popup wave and radial glow use an absolute canvas independent of disclosure height');
  assert(/linear-gradient\(180deg,var\(--pq-site-head\) 0px,var\(--pq-site\) 160px\)/.test(css),'blur84: expandable card shading has a fixed160px gradient');
  assert(!/medialatch-popup-(?:in|edge)/.test(css) && !/:active[^\n]*button-label[^\n]*translate/.test(css),'blur84: popup chrome and pressed action labels keep their positions');
  await preserved74Checks();
}
async function preserved74Checks(){
  const p=await page('quick',{session:[],history:[],local:{uiLanguage:'en'},jobs:[]}),{React:R,Collapsible,CollapsibleTrigger,CollapsibleContent}=p.U,e=R.createElement;
  let measurements=0,changes=0,panelRef=null;
  const rect=p.win.HTMLElement.prototype.getBoundingClientRect;
  p.win.HTMLElement.prototype.getBoundingClientRect=function(){if(this.hasAttribute('data-preserve-content'))measurements++;return rect.call(this)};
  function Preserved({nested=false}){
    const [open,setOpen]=R.useState(false);
    return e(Collapsible,{open,onOpenChange:next=>{changes++;setOpen(next)}},
      e(CollapsibleTrigger,{asChild:true},e('button',{'data-probe':nested?'inner':'outer'},'Toggle')),
      e(CollapsibleContent,{forceMount:true,hidden:!open,role:'region','aria-label':nested?'Inner':'Outer',ref:node=>{if(!nested)panelRef=node},className:'preserved-probe'},
        e('input',{'aria-label':nested?'Inner value':'Outer value',defaultValue:'kept'}),nested?null:e(Preserved,{nested:true})));
  }
  await p.U.act(async()=>p.root.render(e(Preserved)));await p.settle();
  const trigger=p.q('[data-probe="outer"]'),panel=p.q('[aria-label="Outer"]'),inner=p.q('[aria-label="Inner"]');
  assert(panelRef===panel && panel.classList.contains('preserved-probe') && panel.getAttribute('role')==='region','preserved74: native preserved panel forwards ref, class and role');
  assert(panel.id && inner.id && panel.id!==inner.id && panel.hasAttribute('inert') && panel.getAttribute('aria-hidden')==='true','preserved74: nested closed panels retain unique identities and inert state');
  await p.click(trigger);
  assert(trigger.tagName==='BUTTON' && trigger.getAttribute('aria-controls')===panel.id && p.doc.getElementById(trigger.getAttribute('aria-controls'))===panel,'preserved74: asChild trigger points to its preserved panel');
  assert(panel.getAttribute('data-state')==='open' && !panel.hasAttribute('inert') && panel.getAttribute('aria-hidden')==='false','preserved74: opening reveals the mounted region');
  const input=p.q('input[aria-label="Outer value"]');await p.type(input,'edited');
  await p.click(p.q('[data-probe="inner"]'));
  assert(p.q('[data-probe="inner"]').getAttribute('aria-controls')===inner.id && inner.getAttribute('data-state')==='open','preserved74: nested trigger controls only its own panel');
  await p.click(trigger);await p.click(trigger);
  assert(p.q('input[aria-label="Outer value"]')===input && input.value==='edited' && inner.getAttribute('data-state')==='open','preserved74: outer reversal retains fields and nested choice');
  assert(measurements===0 && changes===4,'preserved74: preserved toggles cause no panel measurement and one callback per change');
  await p.U.act(async()=>p.root.render(e(Collapsible,{defaultOpen:true},e(CollapsibleTrigger,null,'Ordinary'),e(CollapsibleContent,null,'Ordinary content'))));await p.settle();
  const ordinary=p.q('[data-slot="collapsible-trigger"]');
  assert(ordinary.getAttribute('aria-expanded')==='true' && p.doc.getElementById(ordinary.getAttribute('aria-controls'))?.textContent==='Ordinary content','preserved74: uncontrolled ordinary content retains connected initial state');
  await p.click(ordinary);assert(ordinary.getAttribute('aria-expanded')==='false','preserved74: uncontrolled trigger closes normally');
  await p.U.act(async()=>p.root.render(e(Collapsible,{disabled:true,open:false},e(CollapsibleTrigger,null,'Disabled'),e(CollapsibleContent,{forceMount:true,hidden:true},'Disabled content'))));await p.settle();
  assert(p.q('[data-slot="collapsible-trigger"]').disabled && p.q('[data-preserve-content]').hasAttribute('data-disabled'),'preserved74: disabled state reaches trigger and native panel');
  await p.unmount();
}
async function thumbnail71Checks(){
  const id='job-synchronous-preview',op='synchronous-preview';
  const thumb=suffix=>'data:image/webp;base64,'+Buffer.from('RIFF1234WEBP'+suffix).toString('base64');
  const state={session:[],history:[],local:{uiLanguage:'en'},jobs:[{id,op,filename:'cached.webp',state:'complete',createdAt:1}],thumbnails:{[id]:thumb('first')}};
  const p=await page('quick',state),firstPaint=[],setAttribute=p.win.Element.prototype.setAttribute;
  p.win.Element.prototype.setAttribute=function(name,value){if(name==='data-slot' && value==='media-thumbnail')firstPaint.push(this.querySelector('img')?.getAttribute('src') || '');return setAttribute.call(this,name,value)};
  const jobs=state.jobs;
  const replace=async next=>{
    state.jobs=next;
    await p.U.act(async()=>{for(const listener of [...state.msgListeners])listener({action:'DOWNLOADS_CHANGED'})});
    await p.settle();
  };
  const remount=async()=>{await replace([]);await replace(jobs)};
  await remount();
  assert(firstPaint.length===1 && firstPaint[0]===thumb('first'),'preview71: a remounted thumbnail contains its resolved image in its initial render');
  await p.U.act(async()=>p.q('[data-slot="media-thumbnail"] img').dispatchEvent(new p.win.Event('load')));
  assert(!p.q('[data-slot="media-thumbnail"] img').hasAttribute('data-ready'),'preview71: a cached remount does not restart its first-load fade');
  assert(p.calls.messages.filter(x=>x==='THUMBNAIL_GET').length===1,'preview71: a cached remount shares the original read');
  state.thumbnails[id]=thumb('updated');
  await p.U.act(async()=>{for(const listener of [...state.msgListeners])listener({action:'THUMBNAIL_CHANGED',id,op})});await p.settle();
  assert(p.q('[data-slot="media-thumbnail"] img').getAttribute('src')===thumb('updated'),'preview71: targeted invalidation refreshes an already mounted preview');
  firstPaint.length=0;await remount();
  assert(firstPaint.length===1 && firstPaint[0]===thumb('updated') && p.calls.messages.filter(x=>x==='THUMBNAIL_GET').length===2,'preview71: invalidation preserves the fresh resolved read for the next initial render');
  await p.unmount();
}
async function popupMount74Checks(){
  const id='job-shared-thumbnail',op='shared-thumbnail';
  const preview=value=>'data:image/webp;base64,'+Buffer.from('RIFF1234WEBP'+value).toString('base64');
  const state={session:[],history:[],local:{uiLanguage:'en'},jobs:[],thumbnails:{[id]:preview('old')}};
  const p=await page('quick',state),{React, useThumbnail}=p.U;
  await p.U.act(async()=>p.root.render(null));await p.settle();
  assert(state.msgListeners.length===0,'popup74: removing the page releases its runtime subscriptions');
  function Preview({index}){
    const src=useThumbnail(id,op,'complete');
    return React.createElement('output',{'data-preview':index},src);
  }
  await p.U.act(async()=>p.root.render([0,1].map(index=>React.createElement(Preview,{index,key:index}))));
  await p.settle();
  assert(state.msgListeners.length===1 && p.calls.messages.filter(x=>x==='THUMBNAIL_GET').length===1,'popup74: standalone thumbnails share one listener and one original read');
  state.thumbnails[id]=preview('new');
  await p.U.act(async()=>state.msgListeners[0]({action:'THUMBNAIL_CHANGED',id,op}));await p.settle();
  assert(p.qa('[data-preview]').length===2 && p.qa('[data-preview]').every(n=>n.textContent===preview('new')) && p.calls.messages.filter(x=>x==='THUMBNAIL_GET').length===2,'popup74: one fresh read updates both subscribers');
  await p.unmount();
  assert(state.msgListeners.length===0,'popup74: the final standalone subscriber detaches the runtime listener');
}
async function overviewPulseChecks(){
  for(const lang of ['en','ru','ja','zh-CN','ko','es','pt-BR']){
    const now=Date.now(),saved=rec({createdAt:now-1000,updatedAt:now-500}),unknown=rec({createdAt:now-1000,updatedAt:now-500,output:{type:'pic',mime:'image/jpeg',evidence:'verified_mime',sizeKind:'unknown'}});
    const jobs=[{id:'job-chart-a',op:saved.id,state:'complete',filename:'sample.jpg',received:1000,total:1000,createdAt:now-1000,verifiedMime:'image/jpeg'},{id:'job-chart-b',op:unknown.id,state:'complete',filename:'unknown.jpg',received:0,total:null,createdAt:now-1000}];
    const p=await page('full',{jobs,session:[saved,unknown],history:[saved,unknown],local:{uiLanguage:lang,historyEnabled:true}},{hash:'#history'});
    await p.settle(6);
    const chart=p.q('[data-slot="activity-panel"]'),points=p.qa('[data-slot="activity-point"]',chart);
    assert(points.length===7 && points.filter(n=>n.tabIndex===0).length===1 && p.q('[data-slot="activity-readout"]',chart)?.getAttribute('aria-label').includes('2') && !chart.textContent.includes('activity.'),'overview-pulse '+lang+': real history buckets, one keyboard entry and localized partial-volume copy');
    const period=p.qa('button[aria-pressed]',chart);await p.click(period[0]);
    assert(p.qa('[data-slot="activity-point"]',chart).length===24,'overview-pulse '+lang+': period selection changes only the graph');
    const before=p.q('[data-slot="activity-readout"]').getAttribute('aria-label');
    await p.click(p.q('[data-slot="overview-queue"] [data-slot="queue-clear-finished"]'));
    assert(p.state.jobs.length===2,'overview-pulse '+lang+': first Clear finished only opens confirmation');
    await p.click(p.q('[data-slot="queue-clear-confirm"]'));
    assert(p.state.jobs.length===0 && p.q('[data-slot="activity-readout"]').getAttribute('aria-label')===before,'overview-pulse '+lang+': removing the finished queue keeps the chart');
    await p.click(p.q('#statisticsEnabled'));await p.settle();
    assert(!p.q('svg.ml-activity-chart',chart) && chart.textContent.length>0,'overview-pulse '+lang+': paused recording uses a sentence');
    await p.unmount();
  }
}

async function overviewCompactChecks(){
  for(const lang of ['en','ru','ja','zh-CN','ko','es','pt-BR']){
    const history=[rec({site:'x'}),rec({site:'vk'})],jobs=[{id:'job-compact-a',state:'complete',filename:'fixture.jpg',site:'x',createdAt:Date.now(),received:1234,total:1234}];
    const p=await page('full',{history,session:[],jobs,local:{uiLanguage:lang,historyEnabled:true}},{hash:'#history'});await p.settle(4);
    const combined=p.q('[data-slot="overview-activity-card"]'),right=p.q('[data-slot="overview-downloads-column"]');
    assert(combined?.contains(p.q('[data-slot="activity-panel"]')) && combined.contains(p.q('[data-slot="top-sites"]')) && !p.q('[data-slot="top-sites"]').classList.contains('ml-surface'),'overview-compact '+lang+': chart and ranking share one surface');
    assert(right?.contains(p.q('[data-slot="overview-queue-card"]')) && !p.q('[data-slot="statistics"] [data-slot="local-data"]'),'overview-compact '+lang+': recent queue occupies the right column');
    const viewport=p.q('[data-slot="overview-downloads-viewport"]'),before=p.qa('[data-slot="overview-queue"] [data-job]').map(n=>n.dataset.job).join(',');
    const svg=p.q('svg.ml-activity-chart'),height=Number(svg.getAttribute('viewBox').split(' ')[3]);
    assert(viewport.classList.contains('max-h-80') && height===160 && p.qa('[data-slot="activity-point"]',svg).every(n=>Number(n.querySelector('rect').getAttribute('height'))===height && Number(n.querySelector('circle').getAttribute('cy'))<height),'overview-compact '+lang+': taller responsive chart retains full-height point targets and an independently bounded queue');
    await p.click(p.q('[data-slot="platform-details-toggle"]'));assert(before===p.qa('[data-slot="overview-queue"] [data-job]').map(n=>n.dataset.job).join(','),'overview-compact '+lang+': platform details never changes the queue records');
    await p.mousedown(p.q('[data-section="saving"]'));await p.click(p.q('[data-slot="settings-view-choice"][data-section="storage"]'));await p.settle();
    assert(p.q('[data-slot="storage"] [data-slot="local-data"]')?.open && p.q('[data-slot="storage"] [data-slot="preview-cache"]'),'overview-compact '+lang+': Local data opens with Preview cache visible in Storage');
    const cache=p.q('[data-slot="preview-cache"]'),trigger=p.q('[data-slot="local-data-help-trigger"]');
    await p.U.act(async()=>trigger.focus());
    const help=p.q('[data-slot="local-data-help"]');
    assert((help?.matches('[role="tooltip"]') || help?.querySelector('[role="tooltip"]')) && help.textContent.includes(p.q('#previewCacheSafety').textContent) && !help.textContent.includes('data.cache') && p.q('#previewCacheSafety').classList.contains('sr-only') && !cache.querySelector('[role="meter"]'),'overview-compact '+lang+': localized policy stays in help and the final cache strip has no usage meter');
    await p.key(help,'Escape');await p.settle();assert(!p.q('[data-slot="local-data-help"]') && p.doc.activeElement===trigger,'overview-compact '+lang+': Escape closes help and restores its trigger focus');
    await p.unmount();
  }
}

async function chooseCacheLimit(p,index){
  await p.key(p.q('#previewCacheLimit'),'Enter');
  const option=p.q('[role="option"][data-cache-limit="'+index+'"]');
  if(!option)throw new Error('Cache limit option is unavailable: '+index);
  await p.key(option,'Enter');await p.settle();
}
async function overviewPrecisionChecks(){
  const {formatBytes}=await import(pathToFileURL(path.join(UI,'src/core/present.js')).href);
  for(const lang of ['en','ru','ja','zh-CN','ko','es','pt-BR']){
    const time=new Date();time.setDate(time.getDate()-1);
    const jobs=[{id:'job-precision',state:'complete',filename:'sample.mp4',site:'x',createdAt:time.getTime(),received:1048576,total:1048576,verifiedMime:'video/mp4'}];
    const p=await page('full',{session:[],history:[rec()],activityRecords:[rec({createdAt:+time,updatedAt:+time,site:'x',output:{type:'video',sizeKind:'measured',sizeBytes:1048576}})],jobs,local:{uiLanguage:lang,historyEnabled:true},previewCache:{count:4,bytes:6*1048576,originalBytes:1048576,thumbnailBytes:5*1048576}},{hash:'#history'});await p.settle(3);
    const chart=p.q('[data-slot="activity-panel"]'),points=p.qa('[data-slot="activity-point"]',chart);
    assert(points.findIndex(n=>n.tabIndex===0)===5 && p.q('[data-slot="activity-peak"]',chart) && p.q('[data-slot="activity-axis"]',chart).children.length===3,'overview-precision '+lang+': default focus is latest active day and peak is in the header, not the time axis');
    assert(p.qa('path[data-series]',chart).every(n=>n.getAttribute('d').includes(' C')&&!n.getAttribute('d').includes(' L')) && p.q('i[data-series="video"]',chart),'overview-precision '+lang+': both measured series use bounded cubic segments and a dedicated video color');
    await p.U.act(async()=>points[0].dispatchEvent(new p.win.MouseEvent('mouseover',{bubbles:true,relatedTarget:p.doc.body})));await p.settle();
    await p.U.act(async()=>p.q('svg',chart).dispatchEvent(new p.win.MouseEvent('mouseout',{bubbles:true,relatedTarget:p.doc.body})));await p.settle();
    assert(points[5].tabIndex===0,'overview-precision '+lang+': leaving a hover returns to the latest active day');
    assert(p.qa('[data-slot="outcome-rail"]').length===5 && !p.q('.ml-evidence-row .ml-metric-pill') && !p.q('[data-slot="platform-files"]').classList.contains('ml-metric-pill'),'overview-precision '+lang+': every outcome has a rail and evidence/platform counts have no nested oval borders');
    await p.mousedown(p.q('[data-section="saving"]'));await p.click(p.q('[data-slot="settings-view-choice"][data-section="storage"]'));await p.settle();
    const trigger=p.q('#previewCacheLimit'),cache=p.q('[data-slot="preview-cache"]');
    assert(p.qa('[data-slot="backup-cards"] > .ml-backup-card:not(.ml-sub)').length===3 && p.q('[data-slot="backup-cards"] > .ml-cache-panel:not(.ml-sub)') && p.q('[data-slot="backup-cards"]').children.length===4 && p.qa('.ml-backup-description').every(n=>n.classList.contains('sr-only')&&n.textContent) && p.q('.ml-backup-intro').classList.contains('sr-only') && !p.q('[data-slot="cache-status"]').classList.contains('sr-only') && !p.q('.ml-cache-heading [data-slot="cache-usage"]') && p.q('.ml-cache-controls #previewCacheLimit'),'local-data-rows '+lang+': four rows retain accessible descriptions, visible cache usage and the quota control');
    assert(!cache.querySelector('.ml-cache-age') && cache.querySelector('[data-slot="cache-status"]').textContent.includes(p.win.ImageSaverI18n.t(lang,'data.cacheAgeShort')),'local-data-rows '+lang+': retention policy remains accessible without an extra visible chip');
    await p.key(trigger,'Enter');assert(trigger.getAttribute('role')==='combobox' && p.qa('[role="option"][data-cache-limit]').length===6 && p.q('[role="option"][data-state="checked"]'),'local-data-rows '+lang+': one labelled combobox exposes all six options and the persistent current choice');await p.key(p.q('[role="listbox"]'),'Escape');
    const disclosure=p.q('[data-slot="local-data"]'),helpButton=p.q('[data-slot="local-data-help-trigger"]');
    await p.click(helpButton);const help=p.q('[data-slot="local-data-help"]'),translate=key=>p.win.ImageSaverI18n.t(lang,key);
    assert(disclosure.open && !disclosure.querySelector('[data-slot="backup-cards"] .ml-help-trigger') && ['data.hint','data.statisticsSummary','data.historySummary','settings.transferHint','settings.importDrop','data.cachePolicy'].every(key=>help.textContent.includes(translate(key))), 'local-data-help '+lang+': the only help button explains all four rows and leaves the disclosure open');
    assert(!cache.querySelector('[role="meter"], [data-slot="cache-usage-track"]') && help.querySelector('.ml-cache-readout strong')?.textContent===formatBytes(1048576,lang) && help.querySelector('.ml-cache-age'),'local-data-help '+lang+': measured original bytes and retention are inside help, without a fabricated meter');
    await p.key(helpButton,'Escape');
    trigger.focus();const before=p.calls.messages.filter(m=>m==='PREVIEW_CACHE_LIMIT').length;await chooseCacheLimit(p,3);await p.U.act(async()=>trigger.dispatchEvent(new p.win.FocusEvent('focusout',{bubbles:true})));await p.settle();
    assert(p.state.local.previewCacheLimitMiB===5120 && p.calls.messages.filter(m=>m==='PREVIEW_CACHE_LIMIT').length===before+1,'local-data-rows '+lang+': selecting a limit plus closing and blurring commits exactly once');
    await chooseCacheLimit(p,5);assert(p.state.local.previewCacheLimitMiB===null&&!cache.querySelector('[role="meter"]')&&trigger.textContent.includes('∞'),'local-data-rows '+lang+': unlimited retains its persisted null and compact readable value');
    const send=p.chrome.runtime.sendMessage;let release;const gate=new Promise(resolve=>release=resolve),seen=[];p.chrome.runtime.sendMessage=async m=>{if(m.action==='PREVIEW_CACHE_LIMIT'){seen.push(m.limit);await gate}return send(m)};
    await chooseCacheLimit(p,4);await p.key(trigger,'Enter');assert(!p.q('[role="listbox"]')&&trigger.getAttribute('aria-disabled')==='true'&&p.doc.activeElement===trigger,'local-data-rows '+lang+': a pending request prevents reopening without losing trigger focus');await p.U.act(async()=>release());await p.settle();
    assert(seen.length===1&&p.state.local.previewCacheLimitMiB===10240&&trigger.textContent.includes('10'),'local-data-rows '+lang+': pending interaction does not replace or duplicate its request');
    p.chrome.runtime.sendMessage=async m=>m.action==='PREVIEW_CACHE_LIMIT'?{success:false,error:'PREVIEW_STORAGE'}:send(m);await chooseCacheLimit(p,1);
    assert(p.state.local.previewCacheLimitMiB===10240&&trigger.textContent.includes('10')&&cache.querySelector('[role="alert"]'),'local-data-rows '+lang+': failed selection restores the committed value and reports its failure');
    p.chrome.runtime.sendMessage=send;const limits=[512,1024,2048,5120,10240,null],committed=[];
    for(let i=0;i<limits.length;i++){await chooseCacheLimit(p,i);committed.push(p.state.local.previewCacheLimitMiB===limits[i])}
    assert(committed.every(Boolean),'local-data-rows '+lang+': all six menu choices persist the existing cap values');
    await p.unmount();
  }
}

async function improve174Checks(){
  for(const lang of ['en','ru']){
    const p=await page('full',{session:[],history:[],local:{uiLanguage:lang}},{hash:'#saving'});
    const presets=p.q('[data-slot="saving-presets"]');assert(presets && !presets.open,'improve174 '+lang+': preset library is compact by default');presets.open=true;
    await p.type(p.q('#subfolderInput'),'Art');await p.type(p.q('#savingPresetName'),'My art');
    let releasePreset;p.state.setGate=new Promise(resolve=>releasePreset=resolve);const savePreset=p.q('form button',presets);savePreset.focus();await p.click(savePreset);
    assert(!savePreset.disabled && savePreset.getAttribute('aria-disabled')==='true' && p.q('#savingPresetName').readOnly && p.doc.activeElement===savePreset,'audit190 '+lang+': saving a preset keeps the active control focused and locks its draft without disabling the input');
    await p.click(savePreset);await p.U.act(async()=>releasePreset());await p.settle();delete p.state.setGate;
    assert(p.doc.activeElement===p.q('#savingPresetName') && p.calls.localSets.filter(v=>'namedSavingPresetsV1' in v).length===1,'audit190 '+lang+': preset acknowledgement returns focus to the name and prevents duplicate writes');
    assert(p.state.local.namedSavingPresetsV1?.[0]?.name==='My art' && p.state.local.subfolder===undefined,'improve174 '+lang+': storing a preset keeps the actual settings draft unsaved');
    await p.type(p.q('#subfolderInput'),'Other');await p.click(p.byText('button',lang==='en'?/^Apply here$/:/^Применить здесь$/,presets));
    assert(p.q('#subfolderInput').value==='Art' && p.settings.store.getState().dirty,'improve174 '+lang+': applying restores the draft and preserves explicit Save');
    await p.type(p.q('#subfolderInput'),'x'.repeat(300));await p.type(p.q('#savingPresetName'),'Invalid root');await p.click(p.q('form button',presets));
    assert(p.q('[role="alert"]',presets)?.textContent.includes(lang==='en'?'too long':'Слишком') && !presets.textContent.includes('[object Object]') && p.state.local.namedSavingPresetsV1.length===1,'improve174 '+lang+': invalid preset path has a localized refusal and preserves the library');
    const removePreset=p.byText('button',lang==='en'?/^Remove preset$/:/^Удалить пресет$/,presets);removePreset.focus();
    await p.click(removePreset);assert(p.state.local.namedSavingPresetsV1.length===0,'improve174 '+lang+': remove updates the library');
    assert(p.doc.activeElement===p.q('#savingPresetName'),'audit190 '+lang+': removing the selected last preset returns focus to its name input');await p.unmount();
    const atLimit=await page('full',{session:[],history:[],local:{uiLanguage:lang,namedSavingPresetsV1:Array.from({length:12},(_,n)=>({name:'Preset '+n,policy:{subfolder:'Art'}}))}},{hash:'#saving'});
    const library=atLimit.q('[data-slot="saving-presets"]');library.open=true;
    assert(atLimit.q('[data-slot="saving-preset-count"]',library)?.textContent.includes('12/12'),'audit180 '+lang+': preset count and limit are visible');
    await atLimit.type(atLimit.q('#savingPresetName'),'New preset');
    assert(atLimit.q('form button',library).disabled && atLimit.q('#savingPresetLimit')?.textContent.includes('12') && atLimit.q('#savingPresetName').getAttribute('aria-describedby')==='savingPresetLimit','audit180 '+lang+': a full library explains its disabled new-name action');
    await atLimit.type(atLimit.q('#savingPresetName'),' PRESET 0 ');
    assert(!atLimit.q('form button',library).disabled && !atLimit.q('#savingPresetLimit'),'audit180 '+lang+': normalized same-name replacement remains available at capacity');
    await atLimit.click(atLimit.q('form button',library));assert(atLimit.state.local.namedSavingPresetsV1.length===12 && atLimit.state.local.namedSavingPresetsV1.some(p=>p.name==='PRESET 0'),'audit180 '+lang+': same-name replacement persists without growing the library');await atLimit.unmount();
    const h=await page('full',{session:[],history:[],local:{uiLanguage:lang}},{hash:'#storage'}),cache=h.q('[data-slot="preview-cache"]');
    h.q('[data-slot="local-data"]').open=true;
    await h.settle();
    assert(h.calls.messages.includes('PREVIEW_CACHE_INFO') && cache.textContent.includes(lang==='en'?'4.1':'4,1'),'overview-pulse '+lang+': opening Local data reads cache usage automatically');
    const trigger=h.q('#previewCacheLimit',cache);
    await chooseCacheLimit(h,4);
    assert(h.state.local.previewCacheLimitMiB===10240 && trigger.getAttribute('aria-label').includes('10'),'overview-pulse '+lang+': selecting 10 GiB saves its existing limit and exposes its readable value');
    await chooseCacheLimit(h,5);
    assert(h.state.local.previewCacheLimitMiB===null && !cache.querySelector('[role="meter"]'),'overview-pulse '+lang+': unlimited persists without an invented percentage');
    await h.click(h.byLabel('button',lang==='en'?/^Check preview cache$/:/^Проверить кэш$/,cache));assert(cache.textContent.includes(lang==='en'?'4.1':'4,1') && !cache.textContent.includes('data.cacheSize'),'improve174 '+lang+': measured cache bytes are localized');
    const clearCache=h.byLabel('button',lang==='en'?/^Clear previews$/:/^Очистить превью$/,cache),send=h.chrome.runtime.sendMessage;
    let releaseCache;const clearing=new Promise(resolve=>releaseCache=resolve);
    h.chrome.runtime.sendMessage=async m=>{if(m.action==='PREVIEW_CACHE_CLEAR')await clearing;return send(m)};
    clearCache.focus();await h.click(clearCache);
    assert(!clearCache.disabled && clearCache.getAttribute('aria-disabled')==='true' && h.doc.activeElement===clearCache,'audit190 '+lang+': cache clear remains focusable while its request is pending');
    await h.U.act(async()=>releaseCache());await h.settle();
    assert(h.state.previewCache.count===0 && !h.calls.messages.includes('DATA_RESTORE') && !h.calls.messages.includes('STATISTICS_CLEAR'),'improve174 '+lang+': preview clear has a separate command scope');
    assert(h.doc.activeElement===clearCache && clearCache.getAttribute('aria-disabled')==='true','audit190 '+lang+': an empty cache retains focus and exposes its unavailable clear action');
    const clears=h.calls.messages.filter(x=>x==='PREVIEW_CACHE_CLEAR').length;await h.click(clearCache);
    assert(h.calls.messages.filter(x=>x==='PREVIEW_CACHE_CLEAR').length===clears,'audit190 '+lang+': an unavailable clear does not send another request');
    h.state.failPreviewCache=true;await h.click(h.byLabel('button',lang==='en'?/^Check preview cache$/:/^Проверить кэш$/,cache));assert(cache.textContent.includes(lang==='en'?'Could not read':'Не удалось'),'improve174 '+lang+': cache refusal remains visible');await h.unmount();
    const q=await page('quick',{session:[],history:[],local:{uiLanguage:lang},jobs:[{id:'job-before',op:'before',filename:'image.png',createdAt:2,previousSavedAt:1,state:'complete',received:10,total:10}]});
    assert(q.q('[data-slot="previous-save"]')?.textContent===(lang==='en'?'Saved before':'Уже сохраняли'),'improve174 '+lang+': prior save uses a compact advisory in the popup');await q.unmount();
    const record=rec({id:'op-before',site:'x'}),full=await page('full',{session:[record],history:[],local:{uiLanguage:lang},jobs:[{id:'job-before',op:record.id,filename:record.filename,createdAt:2,previousSavedAt:1,state:'complete',received:10,total:10}]},{hash:'#downloads'});
    assert(full.q('[data-slot="result-item"] [data-slot="previous-save"]')?.textContent.includes(lang==='en'?'Previously saved':'Уже сохраняли'),'improve174 '+lang+': normal feedback-backed manager rows show the prior-save date');await full.unmount();
  }
  for(const pending of [false,true]){
    let release;const gate=new Promise(r=>release=r),id='job-cache-reset',thumb='data:image/webp;base64,'+Buffer.from('RIFF1234WEBPsample').toString('base64');
    const state={session:[],history:[],local:{uiLanguage:'en'},jobs:[{id,op:'cache-reset',filename:'cache.png',state:'complete',createdAt:1}],thumbnails:{[id]:thumb},thumbnailGates:pending?[gate]:[]};
    const p=await page('quick',state);if(!pending)assert(p.qa('[data-slot="media-thumbnail"] img').length>0,'improve174 cache reset: fixture first displays its cached preview');
    const row=p.q('[data-job]');
    await p.type(p.q('#quickSearch'),'nothing-matches');assert(row.isConnected&&row.closest('[data-filtered][aria-hidden="true"]'),'improve174 cache reset: filters hide the mounted thumbnail row');
    state.thumbnails={};await p.U.act(async()=>{for(const listener of [...state.msgListeners])listener({action:'THUMBNAIL_CHANGED',reset:true});release();});await p.settle();
    await p.type(p.q('#quickSearch'),'');assert(p.q('[data-job]')===row&&!row.closest('[data-filtered]')&&!p.q('[data-slot="media-thumbnail"] img'),'improve174 cache reset: cleared '+(pending?'pending':'fulfilled')+' previews stay cleared when the same row returns');await p.unmount();
  }
  for(const pending of [false,true]){
    let release;const gate=new Promise(r=>release=r),thumb='data:image/webp;base64,'+Buffer.from('RIFF1234WEBPsample').toString('base64');
    const jobs=['changed','kept'].map(id=>({id:'job-cache-'+id,op:'cache-'+id,filename:id+'.png',state:'complete',createdAt:1}));
    const state={session:[],history:[],local:{uiLanguage:'en'},jobs,thumbnails:Object.fromEntries(jobs.map(j=>[j.id,thumb])),thumbnailGates:pending?[gate]:[]};
    const p=await page('quick',state);await p.type(p.q('#quickSearch'),'nothing-matches');
    delete state.thumbnails[jobs[0].id];await p.U.act(async()=>{for(const listener of [...state.msgListeners])listener({action:'THUMBNAIL_CHANGED',id:jobs[0].id,op:jobs[0].op});release()});await p.settle();
    await p.type(p.q('#quickSearch'),'');
    assert(!p.q('[data-job="job-cache-changed"] [data-slot="media-thumbnail"] img') && p.q('[data-job="job-cache-kept"] [data-slot="media-thumbnail"] img'),'audit190: targeted invalidation discards a hidden '+(pending?'pending':'fulfilled')+' preview and keeps the other job');
    assert(p.calls.messages.filter(x=>x==='THUMBNAIL_GET').length===3,'audit190: targeted invalidation rereads only the changed job');await p.unmount();
  }
  for(const provider of ['google_drive','yandex_disk']){
    const record=rec({id:'op-cloud-preview-'+provider.replaceAll('_','-'),filename:'cloud.png'}),id='job-cloud-preview-'+provider;
    const p=await page('full',{session:[record],history:[],local:{uiLanguage:'en'},jobs:[{id,op:record.id,filename:record.filename,state:'complete',createdAt:1,location:'cloud',cloud:provider}],thumbnails:{[id]:'data:image/webp;base64,'+Buffer.from('RIFF1234WEBPsample').toString('base64')}},{hash:'#downloads'});
    const preview=p.q('[data-job="'+id+'"] button[aria-label="Preview cloud.png"]');
    assert(preview && !preview.hasAttribute('title'),'audit190 '+provider+': a feedback-backed cloud row offers only its cached hover preview');
    if(preview)await p.click(preview);
    assert(!p.q('[data-slot="image-preview"]') && !p.calls.messages.includes('IMAGE_PREVIEW_CHECK'),'audit190 '+provider+': cloud thumbnail never opens a missing local original');await p.unmount();
  }
}

async function transferFreshnessChecks() {
  for (const kind of ['quick', 'full']) {
    // Page setup/GC must not age a deliberately fresh sample before the first assertion.
    const now=Date.now(),state = { session: [], history: [], local: { uiLanguage: 'en' }, jobs: [{ id: 'job-stall', filename: 'stall.png', state: 'receiving', received: 1024, total: 4096, speed: 512, speedAt: now }] };
    let clock=now,expireSpeed;
    const p = await page(kind,state,{...(kind==='full'?{hash:'#downloads'}:{}),prepareWindow:win=>{
      win.Date.now=()=>clock;
      const setTimeout=win.setTimeout.bind(win);
      win.setTimeout=(callback,delay,...args)=>{
        if(delay===2000){expireSpeed=()=>callback(...args);return -1;}
        return setTimeout(callback,delay,...args);
      };
    }});
    const text = () => p.q('[data-job="job-stall"]').textContent;
    const changed = async () => { for (const cb of state.msgListeners || []) cb({ action: 'DOWNLOADS_CHANGED' }); await p.settle(6); };
    assert(text().includes('/s') && text().includes('remaining'), `a40-stall1 ${kind}: arriving bytes show the speed and the estimate`);
    clock+=2000;
    if(expireSpeed)await p.U.act(async()=>expireSpeed());
    assert(expireSpeed && !text().includes('/s') && !text().includes('remaining') && text().includes('4.1') && p.q('progress[value="1024"]'), `a40-stall2 ${kind}: the speed deadline clears the stale estimate without a new progress event`);
    state.jobs[0].received=2048;state.jobs[0].speedAt=clock;
    await changed();
    assert(text().includes('/s') && text().includes('remaining'), `a40-stall3 ${kind}: new bytes bring the estimate back`);
    await p.unmount();
    // CLAUDE-COMBINED-48: a view opened after the producer's last sample shows bytes but no speed or estimate; so does an older snapshot without a sample time
    for (const speedAt of [Date.now() - 3000, undefined]) {
      const reopened = await page(kind, { session: [], history: [], local: { uiLanguage: 'en' }, jobs: [{ id: 'job-stall', filename: 'stall.png', state: 'receiving', received: 1024, total: 4096, speed: 512, ...(speedAt ? { speedAt } : {}) }] }, kind === 'full' ? { hash: '#downloads' } : {});
      const t = reopened.q('[data-job="job-stall"]').textContent;
      assert(!t.includes('/s') && !t.includes('remaining') && t.includes('4.1') && reopened.q('progress[value="1024"]'), `rate48-view ${kind} ${speedAt ? 'stale' : 'no-sample'}: the first render of a reopened view hides a stale speed and estimate`);
      await reopened.unmount();
    }
  }
}

async function resourceVisibilityCase() {
  const live = new Set(),sampleTime=Date.now();
  const prepareWindow = (w) => {
    w.Date.now=()=>sampleTime;
    const set=w.setTimeout,clear=w.clearTimeout;
    w.setTimeout=(fn,ms,...args)=>{const id=set.call(w,()=>{live.delete(id);fn(...args)},ms);if(ms===2000)live.add(id);return id;};
    w.clearTimeout=id=>{live.delete(id);return clear.call(w,id);};
  };
  const job = () => ({ id: 'job-rv', filename: 'rv.png', state: 'receiving', received: 1024, total: 4096, speed: 512, speedAt: sampleTime });
  const full = await page('full', { session: [], history: [], local: { uiLanguage: 'en' }, jobs: [job()] }, { hash: '#saving', prepareWindow });
  const text = () => full.q('[data-job="job-rv"]').textContent;
  assert(!full.q('[data-job="job-rv"]') && live.size === 0, 'perf138 full: another settings tab is active and Downloads was never opened - its list is not mounted and schedules no one-second interval');
  await full.U.act(async () => { full.win.location.hash = '#downloads'; }); await full.settle();
  assert(live.size === 1 && text().includes('/s') && text().includes('remaining'), 'perf138 full: the active transfer schedules its own expiry and shows speed and estimate');
  let hidden = false;
  Object.defineProperty(full.doc, 'hidden', { configurable: true, get: () => hidden });
  const toggle = async (value) => { hidden = value; await full.U.act(async () => { full.doc.dispatchEvent(new full.win.Event('visibilitychange')); await sleep(0); }); await full.settle(3); };
  const real = full.win.Date.now;
  try {
    await toggle(true);
    assert(live.size === 0, 'perf138 full: a hidden document stops the interval');
    full.win.Date.now = () => real() + 6000;
    await toggle(false);
    assert(live.size === 0 && !text().includes('/s') && !text().includes('remaining') && text().includes('4.1') && full.q('progress[value="1024"]'), 'perf138 full: becoming visible again drops expired speed immediately and keeps bytes and progress');
  } finally { full.win.Date.now = real; }
  await full.U.act(async () => { full.win.location.hash = '#saving'; }); await full.settle();
  assert(live.size === 0 && full.q('[data-job="job-rv"]'), 'perf138 full: leaving Downloads stops the interval again; the visited list stays mounted');
  await full.U.act(async () => { full.win.location.hash = '#downloads'; }); await full.settle();
  assert(live.size === 1, 'perf138 full: returning to Downloads restarts it');
  await full.unmount(() => assert(live.size === 0, 'perf138 full: unmounting clears the interval'));
  // The toolbar popup has no inactive sections: its list is visible by default.
  const quick = await page('quick', { session: [], history: [], local: { uiLanguage: 'en' }, jobs: [job()] }, { prepareWindow });
  assert(live.size === 1, 'perf138 quick: the popup list runs its interval by default');
  await quick.unmount(() => assert(live.size === 0, 'perf138 quick: unmounting clears the interval'));
}

async function localData89Checks(){
  for(const lang of ['en','ru']){
    let fail=true,restored=0;
    const state={session:[],history:[],local:{uiLanguage:lang},jobs:Array.from({length:300},(_,n)=>({id:'job-history-'+n,op:'archive-history-'+n,archived:true,filename:'history-'+n+'.jpg',state:'complete',createdAt:n+1,received:2,total:2,speed:0,error:''})),dataRoute:async m=>m.action==='DATA_VALIDATE'?{success:true,count:2}:m.action==='DATA_RESTORE'?(fail?{success:false,error:'BACKUP_STORAGE'}:(restored++,{success:true})):{success:false}};
    const p=await page('full',state,{hash:'#downloads'});
    assert(p.qa('[data-job]').length===100 && p.q('[data-slot="history-window"]'),`storage89 ${lang}: long history starts with the first portion`);
    await p.click(p.q('[data-slot="history-window"] button'));
    assert(p.qa('[data-job]').length===200,`storage89 ${lang}: load more appends one portion`);
    assert(!p.q('[data-job][data-entering="true"]'),`audit190 ${lang}: loading an existing historical window does not replay arrival animation`);
    await p.type(p.q('#globalSearch'),'history-0.jpg');
    assert(p.qa('[data-job]').length===1 && p.q('[data-job="job-history-0"]'),`storage89 ${lang}: search reaches hidden oldest records`);
    await p.U.act(async()=>{p.win.location.hash='#storage'});await p.settle();
    const panel=p.q('[data-slot="storage"] [data-slot="local-data"]');assert(panel?.open,`storage89 ${lang}: backups are expanded in Storage`);
    const file=p.q('input[type="file"]',panel);
    assert(file.getAttribute('aria-label').includes(lang==='en'?'Statistics':'Статистика'),`storage89 ${lang}: file chooser names its section`);
    await p.U.act(async()=>{Object.defineProperty(file,'files',{configurable:true,value:[{size:10,text:async()=>'{"test":1}'}]});file.dispatchEvent(new p.win.Event('change',{bubbles:true}))});await p.settle();
    assert(p.q('[data-slot="data-confirm"]') && restored===0,`storage89 ${lang}: choosing a copy does not replace counters`);
    await p.click(p.q('[data-slot="data-confirm"] button'));
    assert(p.q('[data-slot="local-data"] [role="alert"]') && p.q('[data-slot="data-confirm"]'),`storage89 ${lang}: failed write keeps confirmation and recovery`);
    fail=false;await p.click(p.q('[data-slot="data-confirm"] button'));
    assert(restored===1 && !p.q('[data-slot="data-confirm"]') && p.doc.activeElement===file,`storage89 ${lang}: successful restore returns focus to chooser`);
    await p.unmount();
  }
}

async function typeFolderNames97Checks(){
  for(const lang of ['en','ru']){
    const state={session:[],history:[],local:{uiLanguage:lang,subfolder:'Media',folderOrganizationMode:'by_site_and_type',xAuthorFolders:true}};
    const p=await page('full',state,{hash:'#saving'}),box=p.q('[data-slot="type-folder-names"]');
    const input=type=>p.q(`#typeFolder-${type}`),label=type=>p.q(`label[for="typeFolder-${type}"]`)?.textContent;
    const names=lang==='en'?{pic:'Images',video:'Videos',gif:'GIF'}:{pic:'Изображения',video:'Видео',gif:'GIF'},defaults={pic:'Image',video:'Videos',gif:'GIF'};
    assert(box && p.q('[data-slot="folder-name-toggle"]').getAttribute('aria-expanded')==='false' && ['pic','video','gif'].every(type=>input(type) && label(type)===names[type] && input(type).placeholder===defaults[type] && input(type).value===''),`type99 ${lang}: shared names panel starts collapsed; localized labels and defaults match the resolver`);
    await p.click(p.q('[data-slot="folder-name-toggle"]'));
    await p.type(input('video'),'Clips');
    assert(JSON.stringify(p.settings.store.getState().typeSubfolderOverrides)==='{"video":"Clips"}' && p.settings.store.getState().dirty && p.calls.localSets.length===0,`type97 ${lang}: typing a name is an unsaved draft`);
    assert(p.settings.preview(lang,p.settings.store.getState(),'','video').text.includes('/Media/x/username/Clips/photo.mp4') && p.q('#folderPreviewPath').textContent.endsWith('/Media/x/username/Image/photo.jpg') && !p.q('[data-slot="type-folder-example"]'),`type97 ${lang}: shared resolver uses the renamed video type without duplicating full paths in the editor`);
    await p.type(input('pic'),'../x');
    assert(input('pic').getAttribute('aria-invalid')==='true' && input('pic').getAttribute('aria-describedby')==='typeFolderError-pic' && p.q('#typeFolderError-pic')?.getAttribute('role')==='alert' && p.q('#typeFolderError-pic').textContent===(lang==='en'?'Use one folder name of at most 50 characters: no slashes, no dot-only or reserved names, no spaces or dots at the ends.':'Одно имя папки не длиннее 50 символов: без косых черт, имён из одних точек и зарезервированных имён, без пробелов и точек по краям.') && !input('video').hasAttribute('aria-invalid') && p.q('#folderPreviewPath').getAttribute('data-error')==='true',`type97 ${lang}: an unsafe name is flagged on its own field and in the shared preview`);
    await p.click(p.q('#saveButton'));
    assert(p.calls.localSets.length===0 && p.q('#statusMessage').getAttribute('data-type')==='error' && p.settings.store.getState().dirty,`type97 ${lang}: Save refuses the unsafe name and keeps the draft`);
    input('pic').focus();
    await p.type(input('pic'),'Pictures');
    assert(p.q('[data-slot="folder-name-toggle"]').getAttribute('aria-expanded')==='true' && p.doc.activeElement===input('pic'),`type97 ${lang}: correcting a name retains the common names panel and field focus`);
    assert(!input('pic').hasAttribute('aria-invalid') && !p.q('#typeFolderError-pic') && p.q('#folderPreviewPath').getAttribute('data-error')==='false',`type97 ${lang}: the feedback clears once the name is valid`);
    await p.click(p.q('#saveButton'));
    assert(JSON.stringify(state.local.typeSubfolderOverrides)==='{"pic":"Pictures","video":"Clips"}' && !p.settings.store.getState().dirty,`type97 ${lang}: explicit Save stores only the valid names`);
    await p.click(p.byText('button',lang==='en'?/^Reset all names$/:/^Сбросить все имена$/,box));
    assert(Object.keys(p.settings.store.getState().typeSubfolderOverrides).length===0 && !input('video').value && JSON.stringify(state.local.typeSubfolderOverrides)==='{"pic":"Pictures","video":"Clips"}',`type97 ${lang}: Reset clears the draft without touching stored names`);
    await p.click(p.q('#discardSettingsButton'));
    assert(input('video').value==='Clips' && input('pic').value==='Pictures' && !p.settings.store.getState().dirty,`type97 ${lang}: Discard restores the saved names`);
    await p.U.act(async()=>{await p.settings.prepareImport(JSON.stringify({kind:'MediaLatch settings',version:1,settings:{typeSubfolderOverrides:{gif:'Loops'}}}))});await p.settle();
    await p.U.act(async()=>{p.win.location.hash='#storage'});await p.settle();
    assert(p.q('[data-slot="settings-import-preview"]').textContent.includes(lang==='en'?'Media type folder names':'Названия папок по типу медиа') && p.q('[data-slot="settings-import-preview"]').textContent.includes('{"gif":"Loops"}'),`type97 ${lang}: import preview names the setting and shows the incoming labels`);
    await p.unmount();
    const bad={session:[],history:[],local:{uiLanguage:lang,subfolder:'Media',folderOrganizationMode:'by_site_and_type',xAuthorFolders:true,typeSubfolderOverrides:{pic:'../x'}}};
    const stale=await page('full',bad,{hash:'#saving'});
    assert(Object.keys(stale.settings.store.getState().typeSubfolderOverrides).length===0 && stale.settings.store.getState().subfolder==='Media' && !stale.settings.store.getState().dirty && stale.calls.localSets.length===0,`type97 ${lang}: corrupt stored names open as the defaults without a write`);
    await stale.unmount();
  }
}


async function folderTemplate81Checks(){
  for(const lang of ['en','ru']){
    const state={session:[],history:[],local:{uiLanguage:lang,subfolder:'Media',folderOrganizationMode:'custom',customFolderTemplate:'{site}',xAuthorFolders:true}};
    const p=await page('full',state,{hash:'#saving'}),tokens=p.q('[data-slot="folder-template"]');
    const token=name=>p.q(`[data-slot="folder-token"][data-token="${name}"]`,tokens);
    assert(p.q('#folderPreset')?.getAttribute('role')==='combobox' && !p.q('[data-slot="choice-card"]') && p.q('[data-slot="folder-name-toggle"]').getAttribute('aria-expanded')==='false',`folder83 ${lang}: one preset and a single collapsed names/template panel replace the large radio cards`);
    const orders=()=>[...tokens.querySelectorAll('[data-slot="token-order"]')].map(node=>node.textContent).join();
    assert(orders()==='1',`saving133 ${lang}: even a single selected level shows its first step badge`);
    await p.click(token('author'));assert(orders()==='1,2',`folder131 ${lang}: two selected levels show 1 and 2`);
    await p.click(token('author'));assert(orders()==='1',`saving133 ${lang}: returning to one level retains step one`);
    await p.click(token('author'));await p.click(token('type'));
    assert(p.settings.store.getState().customFolderTemplate==='{site}/{author}/{type}' && p.calls.localSets.length===0,`folder81 ${lang}: token selection preserves click order as a draft`);
    assert(token('author').getAttribute('aria-pressed')==='true' && p.q('[data-slot="token-order"]',token('author')).textContent==='2' && token('author').getAttribute('aria-label')===(lang==='en'?'Author, level 2':'Автор, уровень 2'),`folder83 ${lang}: simple selected levels expose pressed state and localized order`);
    const levelButtons=[...p.qa('[data-slot="folder-simple-levels"] button',tokens)];
    assert(levelButtons.length>=2 && p.qa('[data-slot="folder-token"]',tokens).every(n=>n.querySelector(n.getAttribute('aria-pressed')==='true'?'[data-slot="token-order"]':'[data-slot="choice-mark"][aria-hidden="true"] [data-slot="selection-check"]') && n.classList.contains('gap-0')) && levelButtons.some(n=>n.getAttribute('aria-pressed')==='false'),`saving133 ${lang}: active levels have numbers; inactive ghost checks collapse without a reserved gap`);
    const beforeClear=p.q('#folderPreviewPath').textContent;
    await p.click(p.q('[data-slot="subfolder-clear"]'));
    assert(p.q('#subfolderInput').value==='' && p.doc.activeElement===p.q('#subfolderInput') && state.local.subfolder==='Media' && !p.q('[data-slot="subfolder-clear"]'),`saving133 ${lang}: clear edits only the subfolder draft, removes itself and returns input focus`);
    await p.type(p.q('#subfolderInput'),'Media');
    assert(p.q('#folderPreviewPath').textContent===beforeClear && p.qa('[data-slot="filename-facts"] li').length===4,`saving133 ${lang}: restored input updates the same output; four naming facts replace the helper wall`);
    const panel=n=>n.closest('[data-slot="saving-hierarchy"]');
    assert(panel(p.q('#destinationLabel')) && panel(p.q('#destinationLabel'))===panel(p.q('#subfolderInput')) && panel(tokens)===panel(p.q('[data-slot="author-folders"]')) && panel(tokens)===panel(p.q('#subfolderInput')) && p.q('label[for="subfolderInput"]') && p.q('[data-slot="saving-destination"] #folderPreviewHint'),`folder202 ${lang}: root, layout and author controls share their work area; the independent context strip keeps the live path and labels`);
    await p.click(token('author'));await p.click(token('author'));
    assert(p.q('#folderPreviewPath').textContent.endsWith('/Media/x/Image/username/photo.jpg'),`folder81 ${lang}: removing/readding a token changes its exact level in the shared preview`);
    await p.click(p.q('[data-slot="folder-name-toggle"]'));
    await p.type(p.q('#customFolderTemplate'),'Art/{year}/{site}/{ext}');
    assert(p.q('#folderPreviewPath').textContent.endsWith('/Media/Art/2026/x/jpg/photo.jpg'),`folder81 ${lang}: static and date/ext levels preview correctly`);
    await p.click(p.q('#saveButton'));assert(state.local.customFolderTemplate==='Art/{year}/{site}/{ext}',`folder81 ${lang}: explicit Save persists template`);
    await p.type(p.q('#customFolderTemplate'),'../{unknown}');await p.click(p.q('#saveButton'));
    assert(p.q('#folderPreviewPath').getAttribute('data-error')==='true' && p.calls.localSets.length===1 && p.q('#statusMessage').getAttribute('data-type')==='error',`folder81 ${lang}: unsafe template refuses save without replacing stored settings`);
    await p.click(p.q('#discardSettingsButton'));
    assert(!p.q('[data-slot="native-setup"]') && p.q('#customFolderTemplate') && p.q('[data-slot="folder-template"] [role="group"]')?.getAttribute('aria-label'),`folder81 ${lang}: labelled constructor remains and withdrawn Explorer setup is absent`);
    await p.U.act(async()=>{p.settings.setField('siteSubfolderOverrides',{danbooru:'LegacyDanbooru',e621:'LegacyE621',x:'TwitterArt'})});await p.settle();
    const overrides=p.q('[data-slot="site-folder-overrides"]');
    if(p.q('[data-slot="folder-name-toggle"]').getAttribute('aria-expanded')==='false')await p.click(p.q('[data-slot="folder-name-toggle"]'));await p.click(p.q('[role="combobox"]',overrides));
    const choices=p.qa('[role="option"]').map(n=>n.textContent.trim());
    assert(choices.filter(n=>n==='Booru').length===1 && !choices.includes('danbooru') && !choices.includes('e621') && !choices.includes('konachan') && choices.includes('x') && choices.includes('reddit'),`folder81 ${lang}: one canonical Booru family replaces individual board choices`);
    await p.key(p.qa('[role="option"]').find(n=>n.textContent.trim()==='Booru'),'Enter');await p.settle();
    assert(p.q('#booruOverrideHint')?.textContent.includes(lang==='en'?'different':'разные') && p.q('[data-slot="site-folder-example"]').textContent==='danbooru → LegacyDanbooru',`folder81 ${lang}: legacy mixed replacements and representative name remain visible without a duplicate path`);
    const replacement=p.q('input',overrides);
    await p.type(replacement,'Artwork');
    assert(JSON.stringify(p.settings.store.getState().siteSubfolderOverrides)==='{"x":"TwitterArt","booru":"Artwork"}' && !state.local.siteSubfolderOverrides && p.q('[data-slot="site-folder-example"]').textContent==='danbooru → Artwork' && !p.q('#booruOverrideHint'),`folder81 ${lang}: editing group replaces hidden exact overrides in draft only`);
    await p.click(p.byText('button',lang==='en'?/^Reset name$/:/^Сбросить имя$/,overrides));
    assert(!p.settings.store.getState().siteSubfolderOverrides.booru && p.settings.store.getState().siteSubfolderOverrides.x==='TwitterArt' && p.q('[data-slot="site-folder-example"]').textContent==='danbooru → danbooru',`folder81 ${lang}: resetting group restores canonical boards and preserves other sites`);
    await p.U.act(async()=>{p.settings.setField('siteSubfolderOverrides',{danbooru:'HiddenLegacy',x:'TwitterArt'})});await p.settle();
    await p.click(p.byText('button',lang==='en'?/^Reset name$/:/^Сбросить имя$/,overrides));
    assert(JSON.stringify(p.settings.store.getState().siteSubfolderOverrides)==='{"x":"TwitterArt"}',`folder81 ${lang}: reset also clears imported exact overrides when family input is empty`);
    await p.type(replacement,'Artwork');await p.click(p.q('#saveButton'));
    assert(state.local.siteSubfolderOverrides.booru==='Artwork' && !state.local.siteSubfolderOverrides.danbooru,`folder81 ${lang}: group choice persists on explicit Save`);
    await p.U.act(async()=>{p.settings.setField('filenameTemplate','author-original');p.settings.setField('customFolderTemplate','{site}/{author}')});await p.settle();
    await p.click(p.q('[data-service="booruAuthorFolders"]'));
    assert(p.settings.preview(lang,p.settings.store.getState(),'danbooru').text.endsWith('/Artwork/uploader/uploader.jpg'),`folder81 ${lang}: Booru folder and filename use the same admitted example author`);
    await p.click(p.q('[data-service="booruAuthorFolders"]'));
    assert(p.settings.preview(lang,p.settings.store.getState(),'danbooru').text.endsWith('/Artwork/uploader.jpg'),`folder81 ${lang}: disabling folder author keeps independent filename author`);
    await p.click(p.q('#discardSettingsButton'));
    await p.U.act(async()=>{await p.settings.prepareImport(JSON.stringify({kind:'MediaLatch settings',version:1,settings:{siteSubfolderOverrides:{x:'TwitterArt'}}}))});await p.settle();
    await p.U.act(async()=>{p.win.location.hash='#storage'});await p.settle();
    assert(p.q('[data-slot="settings-import-preview"]').textContent.includes('{"x":"TwitterArt"}'),`folder81 ${lang}: import preview displays actual object settings for review`);
    await p.unmount();
    const saved={session:[],history:[],local:{uiLanguage:lang,subfolder:'Media',folderOrganizationMode:'custom',customFolderTemplate:'Art-{site}/{year}-{month}/{site}',xAuthorFolders:true}};
    const custom=await page('full',saved,{hash:'#saving'});
    assert(custom.settings.store.getState().customFolderTemplate==='Art-{site}/{year}-{month}/{site}' && !custom.settings.store.getState().dirty && custom.calls.localSets.length===0 && custom.q('[data-slot="folder-template"]').textContent.includes(lang==='en'?'combined levels':'составные уровни'),`folder83 ${lang}: reopening preserves and identifies static and mixed custom levels without a write`);
    await custom.click(custom.q('[data-token="ext"][data-slot="folder-token"]'));
    assert(custom.settings.store.getState().customFolderTemplate==='Art-{site}/{year}-{month}/{site}/{ext}',`folder83 ${lang}: adding a level preserves existing static and mixed segments`);
    await custom.click(custom.q('#folderPreset'));await custom.key(custom.qa('[role="option"]').find(n=>n.getAttribute('data-state')==='checked'),'Home');await custom.key(custom.qa('[role="option"]')[0],'Enter');
    assert(custom.settings.store.getState().folderOrganizationMode==='single' && custom.q('#folderPreviewPath').textContent.endsWith('/Media/username/photo.jpg') && custom.settings.store.getState().customFolderTemplate==='Art-{site}/{year}-{month}/{site}/{ext}',`folder83 ${lang}: legacy One folder keeps author semantics and the separate custom draft`);
    await custom.click(custom.q('#folderPreset'));await custom.key(custom.qa('[role="option"]').at(-1),'Enter');
    assert(custom.q('#customFolderTemplate').value==='Art-{site}/{year}-{month}/{site}/{ext}',`folder83 ${lang}: selecting Custom restores the untouched custom draft`);
    await custom.click(custom.q('#clearFolderLevels'));
    assert(custom.settings.store.getState().folderOrganizationMode==='custom' && custom.settings.store.getState().customFolderTemplate==='' && custom.settings.store.getState().xAuthorFolders===true && custom.qa('[data-slot="folder-token"]').every(n=>n.getAttribute('aria-pressed')==='false') && custom.q('#folderPreviewPath').textContent.endsWith('/Media/photo.jpg'),`folder83 ${lang}: Clear removes all levels without changing author opt-ins`);
    await custom.click(custom.q('[data-slot="folder-token"][data-token="year"]'));await custom.click(custom.q('[data-slot="folder-token"][data-token="site"]'));
    saved.failSet=true;await custom.click(custom.q('#saveButton'));
    assert(custom.settings.store.getState().dirty && custom.q('#statusMessage').getAttribute('data-type')==='error' && saved.local.customFolderTemplate==='Art-{site}/{year}-{month}/{site}' && custom.q('#customFolderTemplate').value==='{year}/{site}',`folder83 ${lang}: failed Save retains ordered draft and original persisted custom template`);
    saved.failSet=false;await custom.click(custom.q('#saveButton'));await custom.unmount();
    const reopened=await page('full',saved,{hash:'#saving'});
    assert(reopened.settings.store.getState().customFolderTemplate==='{year}/{site}' && reopened.q('#folderPreviewPath').textContent.endsWith('/Media/2026/x/photo.jpg') && reopened.q('[data-service="xAuthorFolders"]').getAttribute('aria-pressed')==='true',`folder83 ${lang}: explicit Save and reopen retain order and independent author choice`);
    assert(reopened.q('[data-service="booruAuthorFolders"]').getAttribute('aria-describedby')==='booruAuthorsHint' && reopened.q('#booruAuthorsHint').textContent.includes(lang==='en'?'Artist tags':'Теги художников'),`folder83 ${lang}: Booru opt-in has exact uploader limits in accessible help`);
    await reopened.unmount();
  }
}

async function svg101Checks(){
  for(const lang of ['en','ru']){
    const state={session:[],history:[],local:{uiLanguage:lang,subfolder:'SavedImages',folderOrganizationMode:'custom',customFolderTemplate:'Art/{site}/{author}/{type}/Art'}};
    let failCopy=false;const copied=[];
    const p=await page('full',state,{hash:'#saving',clipboard:{writeText:async text=>{if(failCopy)throw Error('DENIED');copied.push(text)}}});
    await p.click(p.q('[data-slot="folder-view"] [data-view="advanced"]'));
    const active=()=>p.qa('[data-slot="folder-active-levels"] [data-level-index]');
    const template=()=>p.settings.store.getState().customFolderTemplate;
    const drag=async(type,node)=>{const e=new p.win.Event(type,{bubbles:true,cancelable:true});Object.defineProperty(e,'dataTransfer',{value:{setData(){},effectAllowed:'',dropEffect:''}});await p.U.act(async()=>{node.dispatchEvent(e)});await p.settle()};
    assert(active().length===5 && active().map(n=>n.dataset.levelIndex).join()==='0,1,2,3,4' && p.q('[data-slot="missing-author-hint"]') && p.q('[data-slot="live-output"]').contains(p.q('#folderPreviewPath')) && !p.q('[data-slot="path-preview"]') && p.q('#folderPreviewPath').textContent.includes('/SavedImages/Art/x/Image/Art/'),`saving133 ${lang}: ordered literal/token editor retains one unified resolved output; skipped author is explained`);
    await p.click(p.q('[data-slot="missing-author-hint"]'));
    assert(p.q('#authorFoldersLabel').closest('details').open&&p.doc.activeElement===p.q('#authorFoldersLabel'),`saving ${lang}: skipped author hint opens and focuses Author folders`);
    active()[0].focus();await p.U.act(async()=>{active()[0].dispatchEvent(new p.win.KeyboardEvent('keydown',{key:'ArrowRight',altKey:true,bubbles:true,cancelable:true}));await sleep(50)});await p.settle();
    assert(template()==='{site}/Art/{author}/{type}/Art' && p.doc.activeElement===active()[1] && state.local.customFolderTemplate==='Art/{site}/{author}/{type}/Art',`svg101 ${lang}: keyboard reorder preserves literal duplicates, focus and persisted input`);
    await drag('dragstart',active()[0]);await drag('drop',active()[4]);
    assert(template()==='Art/{author}/{type}/Art/{site}',`svg101 ${lang}: internal drag moves the exact level without dropping literals`);
    await drag('drop',active()[0]);assert(template()==='Art/{author}/{type}/Art/{site}',`svg101 ${lang}: foreign drop cannot mutate template`);
    await drag('dragstart',active()[0]);await p.U.act(async()=>p.settings.setField('customFolderTemplate','{site}/{type}'));await p.settle();await drag('drop',active()[1]);
    assert(template()==='{site}/{type}',`svg101 ${lang}: stale drag from another template is ignored`);
    await p.click(p.q('[data-slot="authors-all"]'));
    assert(p.qa('[data-slot="author-chip"][aria-pressed="true"]').length===8 && /8/.test(p.q('[data-slot="author-count"]').textContent) && !p.q('[data-slot="missing-author-hint"]') && !state.local.xAuthorFolders,`svg101 ${lang}: select-all includes Booru, stays a draft and clears the omission hint`);
    await p.click(p.q('[data-slot="authors-clear"]'));
    assert(p.qa('[data-slot="author-chip"][aria-pressed="true"]').length===0 && p.qa('[data-slot="author-chip"] [data-slot="author-indicator"][data-on="false"]').length===8 && p.calls.localSets.length===0,`saving133 ${lang}: clear selection exposes eight hollow off indicators without a write`);
    await p.U.act(async()=>p.settings.setField('filenameTemplate','date-time-site-author'));await p.settle();
    assert(p.q('[data-output-kind="file"]').textContent===p.q('#folderPreviewPath').textContent.split('/').at(-1) && !p.q('[data-slot="filename-preview"]') && p.qa('[data-slot="live-output"]').length===1 && p.qa('#folderPreviewPath').length===1 && p.qa('#saveButton').length===1 && p.q('[data-slot="saving-actions"]').classList.contains('sticky'),`saving133 ${lang}: one resolved output replaces both duplicate previews and one dirty Save remains sticky`);
    state.failSet=true;await p.click(p.q('#saveButton'));assert(p.settings.store.getState().dirty && p.q('#statusMessage').dataset.type==='error',`svg101 ${lang}: failed Save keeps draft and visible error`);
    state.failSet=false;await p.click(p.q('#discardSettingsButton'));
    assert(template()==='Art/{site}/{author}/{type}/Art' && !p.settings.store.getState().dirty && !p.q('[data-slot="saving-actions"]').classList.contains('sticky'),`svg101 ${lang}: discard restores exact source and unsticks idle action`);
    await p.mousedown(p.q('[role="tab"][value="embed"]') || p.tabs().find(n=>n.id.endsWith('trigger-embed')));
    assert(p.qa('[data-slot="embed-card"]').length===12 && p.q('#youtubeShareHostSelect').closest('[data-slot="embed-group"]')===p.q('#youtubeWatchShareHostSelect').closest('[data-slot="embed-group"]'),`svg101 ${lang}: compact media group retains two independent YouTube settings`);
    await p.key(p.q('#youtubeWatchShareHostSelect'),'Enter');await p.key(p.qa('[role="option"]').find(n=>n.dataset.state!=='checked' && n.textContent.includes('youtube.com')),'Enter');
    assert(p.q('[data-slot="link-example-before"]').placeholder.includes('/watch?') && p.q('[data-slot="link-example-after"]').textContent.includes('youtube.com/watch?') && p.q('#youtubeShareHostSelect').textContent==='koutube.com' && p.calls.localSets.length===0,`svg101 ${lang}: example follows selected Watch draft without changing Shorts or saving`);
    await p.click(p.q('[data-slot="copy-link-example"]'));
    assert(copied.length===1 && copied[0]===p.q('[data-slot="link-example-after"]').textContent && p.q('[data-slot="action-notice"]').textContent===(lang==='en'?'Post link copied.':'Ссылка на пост скопирована.'),`svg101 ${lang}: example copy reports confirmed success`);
    failCopy=true;await p.click(p.q('[data-slot="copy-link-example"]'));
    assert(copied.length===1 && p.q('[data-slot="action-notice"]').dataset.tone==='error',`svg101 ${lang}: denied clipboard reports failure without a success claim`);
    await p.click(p.q('#saveButton'));await p.unmount();
    const reopened=await page('full',state,{hash:'#embed'});assert(reopened.q('#youtubeWatchShareHostSelect').textContent==='youtube.com' && !reopened.settings.store.getState().dirty,`svg101 ${lang}: explicit Save and reopen retain both independent YouTube choices`);await reopened.unmount();
  }
}

async function layout102Checks(){
  for(const lang of ['en','ru']){
    const state={session:[],history:[],local:{uiLanguage:lang,noticeDurationMs:8000},version:currentVersion};
    const p=await page('full',state,{hash:'#updates'}),filters=()=>p.q('[data-slot="changelog-filters"]'),notes=()=>p.qa('[data-slot="changelog-note"]'),pick=key=>p.q(`[data-category="${key}"]`,filters());
    const {CHANGELOG}=await import(require('node:url').pathToFileURL(path.join(UI,'src/core/changelog.js')).href),entry=CHANGELOG[0];
    await p.mousedown(p.q('[data-section="saving"]'));
    const before=p.settings.store.getState().customFolderTemplate,sets=p.calls.localSets.length,simple=p.q('[data-slot="folder-simple-levels"]');
    const stable=p.qa('[data-slot="folder-token"]',simple);await p.click(stable[2]);const draft=p.settings.store.getState().customFolderTemplate;
    assert(stable.filter(node=>node!==stable[2]).every(node=>p.q('[data-token="'+node.dataset.token+'"]',simple)===node) && p.qa('[data-slot="folder-token"][aria-pressed="true"]',simple).map(n=>'{'+n.dataset.token+'}').join('/')===draft,'saving133 '+lang+': unaffected simple controls retain identity and selected sequence follows actual folder order');
    await p.click(p.q('[data-view="advanced"]'));
    assert(!p.q('[data-slot="folder-simple-levels"]') && p.q('[data-slot="folder-active-levels"]') && p.settings.store.getState().customFolderTemplate===draft && p.calls.localSets.length===sets,'layout102 '+lang+': advanced view preserves exact draft without persistence');
    const typeSegment=p.q('[data-slot="folder-active-levels"] [data-token="type"]');await p.click(typeSegment);await p.U.act(async()=>sleep(40));
    assert(p.q('[data-slot="folder-name-toggle"]').getAttribute('aria-expanded')==='true' && p.doc.activeElement===p.q('#typeFolder-pic') && p.qa('[data-slot="folder-template"] details').length===0,'layout102 '+lang+': interactive Type segment opens one names/template panel and focuses its field');
    await p.click(p.q('[data-view="simple"]'));assert(p.settings.store.getState().customFolderTemplate===draft,'layout102 '+lang+': switching back loses no levels');
    await p.click(p.q('#discardSettingsButton'));assert(p.settings.store.getState().customFolderTemplate===before,'layout102 '+lang+': shared discard restores input across views');
    await p.mousedown(p.q('[data-section="embed"]'));assert(p.qa('[data-slot="embed-card"]').length===12 && p.qa('[data-slot="embed-group"]').length===2 && !p.q('[data-slot="embed-platform-hint"]') && p.q('[data-slot="embed-group"]').parentElement.className.includes('items-start'),'layout102 '+lang+': twelve compact provider rows share two independently sized groups; long notes are not repeated in each row');
    await p.mousedown(p.q('[data-section="updates"]'));
    assert(p.q('[data-slot="changelog-header"]').contains(filters()) && p.qa('[data-slot="changelog-group"]').length===new Set(entry.categories).size && notes().every(note=>entry.categories[entry.notes[lang].indexOf(note.lastElementChild.textContent)]===note.closest('[data-slot="changelog-group"]').dataset.category),'anim103 '+lang+': labelled category panels group every exact note under the right heading; filters share the header');
    assert(!p.q('[data-slot="changelog-pagination"]').contains(p.q('[data-slot="changelog-controls"] [role="combobox"]')) && p.qa('[data-slot="changelog-arrows"] > button').length===2,'layout102 '+lang+': version select is separate from adjacent arrows');
    await p.click(pick('new'));assert(JSON.stringify(notes().map(n=>n.lastElementChild.textContent))===JSON.stringify(entry.notes[lang].filter((_,index)=>entry.categories[index]==='new')),'layout102 '+lang+': New category uses exact bundled category metadata and note text');
    await p.click(pick('fix'));assert(notes().length===entry.categories.filter(c=>c==='fix').length && pick('fix').getAttribute('aria-pressed')==='true','layout102 '+lang+': Fixes shows exactly the fixes');
    await p.click(p.q('[data-slot="changelog-arrows"] button:last-child'));assert(pick('all').getAttribute('aria-pressed')==='true' && p.q('[data-slot="changelog-page"]').dataset.version===CHANGELOG[1].version,'layout102 '+lang+': version navigation resets filter to All');
    await p.mousedown(p.q('[data-section="notifications"]'));
    const duration=()=>p.qa('[data-slot="notice-duration"] button');assert(duration()[2].getAttribute('aria-pressed')==='true','layout102 '+lang+': saved duration is selected');
    await p.click(duration()[0]);assert(state.local.noticeDurationMs===2000 && !p.settings.store.getState().dirty,'layout102 '+lang+': duration applies immediately without Saving draft');
    state.failSet=true;await p.click(duration()[1]);assert(duration()[0].getAttribute('aria-pressed')==='true' && p.q('[data-slot="notifications"] [role="alert"]'),'layout102 '+lang+': failed duration choice rolls back and reports');state.failSet=false;
    await p.click(duration()[3]);const payloads=[],real=p.win.MediaLatchNoticeTest;p.win.MediaLatchNoticeTest=options=>{payloads.push(options);return real(options)};
    await p.click(p.q('[data-slot="test-notice"]'));assert(payloads.length===1 && payloads[0].durationMs===0 && p.q('[data-slot="notifications"]').textContent.includes(lang==='en'?'Test notification shown':'Тестовое уведомление показано') && !p.calls.messages.includes('DOWNLOADS_COMMAND'),'layout102 '+lang+': button renders an explicit local test with chosen duration and no download command');
    await p.unmount();
    const jobs=[{id:'native-row',site:'x',filename:'native.png',state:'complete',downloadId:0,location:'browser'},{id:'directory-row',site:'x',filename:'chosen.jpg',state:'complete',downloadId:null,location:'directory'},{id:'archive-row',site:'x',filename:'archive.jpg',state:'complete',archived:true}];
    const saved={session:[],history:[],local:{uiLanguage:lang,saveDirectoryId:'a-different-folder'},jobs,nativeItems:[{id:0,state:'complete',exists:true,byExtensionId:'testid'}]},d=await page('full',saved,{hash:'#downloads'});
    await d.click(d.q('[data-job="directory-row"] [data-slot="folder-limited"]'));assert(d.q('[data-slot="folder-limit-info"]').textContent.includes('File System Access API') && !d.calls.folderSearches.length && !d.q('[data-job="archive-row"] [data-slot^="folder-"]'),'layout102 '+lang+': custom-folder explanation opens without filesystem calls; archives have no folder authority');
    await d.key(d.q('[data-slot="folder-limit-info"]'),'Escape');await d.click(d.q('[data-job="native-row"] [data-slot="folder-show"]'));assert(d.calls.folderShows.join()==='0' && !d.q('[data-slot="folder-show-error"]'),'layout102 '+lang+': current custom preference does not block actual native result');
    saved.failFolderShow=true;await d.click(d.q('[data-job="native-row"] [data-slot="folder-show"]'));assert(d.q('[data-job="native-row"] [data-slot="folder-show-error"]') && d.qa('[data-job]').length===3,'layout102 '+lang+': show refusal preserves row and visible recovery');await d.unmount();
  }
}

async function folderAccess84Checks(){
  for(const lang of ['en','ru']){
    for(const permission of ['granted','prompt','denied','missing','read-failure']){
      let requests=0;const handle={name:'Content',queryPermission:async()=>permission,requestPermission:()=>{requests++;return Promise.resolve('granted')}};
      const state={session:[],history:[],local:{uiLanguage:lang,saveDirectoryId:'directory-content'}};
      const p=await page('full',state,{hash:'#saving',directory:{get:async()=>{if(permission==='read-failure')throw Error('IDB');return permission==='missing'?null:handle;}}});
      const notice=p.q('[data-slot="directory-permission"]'),button=p.q('#restoreDirectoryAccess');
      assert(requests===0 && state.local.saveDirectoryId==='directory-content' && p.calls.localSets.length===0,`access84-ui ${lang}/${permission}: opening the page never prompts or rewrites the stored destination`);
      assert(permission==='granted'?!notice:['prompt','denied'].includes(permission)?button?.tagName==='BUTTON' && button.textContent.includes(lang==='en'?'Restore folder access':'Восстановить доступ к папке') && notice.getAttribute('role')===(permission==='prompt'?'status':'alert'):notice?.getAttribute('role')==='alert' && !button,`access84-ui ${lang}/${permission}: neutral prompt, denied grant and unavailable handle have the correct recovery control`);
      await p.unmount();
    }
    let release,outcome='wait',requests=0;const gate=new Promise(r=>{release=r;}),handle={name:'Content',queryPermission:async()=> 'prompt',requestPermission:()=>{requests++;if(outcome==='throw')throw Error('BROWSER');return outcome==='wait'?gate:Promise.resolve('granted');}};
    const record=rec({state:'failed'}),state={session:[record],history:[record],local:{uiLanguage:lang,saveDirectoryId:'directory-content'}};
    const p=await page('full',state,{hash:'#saving',directory:{get:async()=>handle}});await p.type(p.q('#subfolderInput'),'Draft');const retained=JSON.stringify([state.session,state.history]);
    const button=p.q('#restoreDirectoryAccess');button.focus();await p.click(button);
    assert(requests===1 && p.q('#restoreDirectoryAccess').disabled && p.q('#restoreDirectoryAccess').getAttribute('aria-busy')==='true' && p.q('#saveButton').disabled && p.q('#directoryPermissionHint').textContent.includes(lang==='en'?'Waiting':'Ожидаем'),`access84-ui ${lang}: explicit restore exposes a labelled busy state and prevents overlapping Save`);
    await p.U.act(async()=>{release('denied');await sleep(0);});await p.settle();
    assert(!p.q('#restoreDirectoryAccess').disabled && p.q('[data-slot="directory-permission"]').getAttribute('role')==='alert' && p.q('#subfolderInput').value==='Draft' && state.local.saveDirectoryId==='directory-content',`access84-ui ${lang}: denial keeps the draft and destination with a retryable message`);
    outcome='throw';await p.click(p.q('#restoreDirectoryAccess'));assert(p.q('#directoryPermissionHint').textContent.includes(lang==='en'?'Could not request':'Не удалось запросить'),`access84-ui ${lang}: browser failure stays visible and retry remains available`);
    outcome='granted';p.q('#restoreDirectoryAccess').focus();await p.click(p.q('#restoreDirectoryAccess'));
    assert(!p.q('#restoreDirectoryAccess') && !p.q('[data-slot="directory-permission"]') && p.doc.activeElement===p.q('[aria-labelledby="destinationLabel"]') && p.q('#subfolderInput').value==='Draft' && !p.q('#saveButton').disabled && p.settings.store.getState().dirty && p.calls.localSets.length===0,`access84-ui ${lang}: confirmed grant restores access and focus while preserving unsaved fields`);
    assert(JSON.stringify([state.session,state.history])===retained && !p.calls.messages.includes('DOWNLOADS_COMMAND') && state.local.saveDirectoryId==='directory-content',`access84-ui ${lang}: restoring access starts no export/retry and preserves retained failures and destination`);
    await p.unmount();
  }
}

// Confirmed account links use IDs, never display names or post-preview domains.
async function profile37Checks() {
  const examples=[
    ['x','Owner_1','https://x.com/owner_1'],['reddit','Some_User','https://www.reddit.com/user/some_user'],
    ['pixiv','12345','https://www.pixiv.net/users/12345'],['vk','12345','https://vk.com/id12345'],
    ['vk','-12345','https://vk.com/club12345'],['vk','Artist.Club','https://vk.com/artist.club'],
    ['redgifs','Owner_1','https://www.redgifs.com/users/owner_1'],['instagram','Owner.Name','https://www.instagram.com/owner.name/'],
    ['tiktok','Owner.Name','https://www.tiktok.com/@owner.name'],
    ['x','Renamed','https://x.com/i/user/1122334455667788990','1122334455667788990'],
    ['vk','Renamed','https://vk.com/club12345','-12345']
  ];
  for(const lang of ['en','ru'])for(const surface of ['quick','downloads','history']) {
    const records=examples.map(([site,id,,userId],i)=>rec({id:'profile-'+i,site,author:{site,id,userId,name:'Display https://evil.test/ Name'},filename:'profile-'+i+'.jpg'}));
    records.push(rec({id:'profile-missing',site:'x',filename:'missing.jpg'}));
    const jobs=records.map(r=>({id:'job-'+r.id,op:r.id,site:r.site,author:r.author,filename:r.filename,state:'complete',received:1000,total:1000,speed:0,createdAt:r.createdAt}));
    const state={session:records,history:[],jobs,local:{uiLanguage:lang,xShareHost:'cunnyx.com'}};
    const p=await page(surface==='quick'?'quick':'full',state,{hash:surface==='quick'?'':'#'+surface});
    const recentSearch=surface==='history'?p.q('#globalSearch'):null;
    for(let i=0;i<examples.length;i++) {
      if(recentSearch)await p.type(recentSearch,records[i].filename);
      const a=p.q('[data-job="job-profile-'+i+'"] [data-slot="author-link"]');
      assert(a?.getAttribute('href')===examples[i][2] && a.getAttribute('target')==='_blank' && /noopener/.test(a.getAttribute('rel')) && /noreferrer/.test(a.getAttribute('rel')),'profile37 '+lang+' '+surface+' '+examples[i][0]+' '+i+': canonical ID profile opens separately');
    }
    if(recentSearch)await p.type(recentSearch,'missing.jpg');
    assert(p.q('[data-job="job-profile-missing"]')&&!p.q('[data-job="job-profile-missing"] [data-slot="author-link"]'),'profile37 '+lang+' '+surface+': an old record without author has no speculative link');
    if(recentSearch)await p.type(recentSearch,records[0].filename);
    const a=p.q('[data-job="job-profile-0"] [data-slot="author-link"]');
    const linkText=lang==='en'?'Open author profile':'Открыть профиль автора';
    assert(a?.getAttribute('aria-label').startsWith(linkText+': @owner_1 — ') && a?.textContent==='@owner_1' && !a?.querySelector('svg') && a?.getAttribute('data-profile-stable')==='false','profile37 '+lang+' '+surface+': localized purpose and username remain accessible without a list warning glyph');
    if(a){const before=p.calls.localSets.length;await p.click(a);assert(p.calls.localSets.length===before && !p.calls.messages.includes('DOWNLOADS_COMMAND'),'profile37 '+lang+' '+surface+': following a profile neither saves preferences nor changes queue');}
    await p.unmount();
  }
  for(const lang of ['en','ru']) {
    const r=rec({site:'x',author:{site:'x',id:'Retry_User'},state:'failed',filename:'',filenameKind:'',output:{}});
    const state={session:[r],history:[],jobs:[{id:'job-legacy-profile',op:r.id,site:'x',author:r.author,filename:'',state:'failed',received:0,total:null,error:'NETWORK_FAILED'}],local:{uiLanguage:lang}};
    const full=await page('full',state,{hash:'#downloads'});
    const legacy=full.q('[data-job="job-legacy-profile"]');
    assert(legacy?.querySelector('[data-slot="author-link"]')?.getAttribute('href')==='https://x.com/retry_user' && full.q('[data-slot="results-section"] [data-slot="site-title"]')?.textContent==='x.com' && !!legacy.querySelector('[data-slot="job-error-summary"]'),'profile37 '+lang+': an unnamed failure retains its platform, status and profile action');await full.unmount();
    state.jobs[0].filename='receiving.mp4';state.jobs[0].state='receiving';state.jobs[0].total=10000;state.jobs[0].received=500;
    const active=await page('quick',state);assert(active.q('[data-slot="author-link"]')?.getAttribute('href')==='https://x.com/retry_user','profile37 '+lang+': an active save also exposes its confirmed author');
    await active.unmount();const reopened=await page('quick',state);assert(reopened.q('[data-slot="author-link"]')?.getAttribute('href')==='https://x.com/retry_user','profile37 '+lang+': reopening derives the same profile without a new preference');await reopened.unmount();
  }
  for(const author of [{site:'reddit',id:'neighbor'}, {site:'x',id:'../evil'}, {site:'x',id:'https://evil.test'}, {site:'x',id:'i'}]) {
    const r=rec({site:'x'}),state={session:[r],history:[],jobs:[{id:'unsafe',op:r.id,site:'x',author,filename:'unsafe.jpg',state:'complete',received:1,total:1}],local:{uiLanguage:'en'}};
    const p=await page('quick',state);assert(!p.q('[data-slot="author-link"]'),'profile37: mismatched/malformed author never creates a URL '+author.id);await p.unmount();
  }
}

async function reference35Checks() {
  console.log('--- UI reference35: complete overview and popup behavior ---');
  for(const lang of ['en','ru']) {
    const author={site:'x',id:'alice',name:'alice'};
    const records=[rec({site:'x',filename:'cat.jpg',author,postUrl:'https://x.com/alice/status/1'}),rec({site:'x',filename:'loop.gif',author,postUrl:'https://x.com/alice/status/2',output:{type:'gif',ext:'.gif',evidence:'filename_hint',sizeBytes:1000,sizeKind:'measured'}}),rec({site:'reddit',filename:'dog.mp4',output:{type:'video',ext:'.mp4',evidence:'filename_hint',sizeBytes:1000,sizeKind:'measured'}})];
    const jobs=records.map((r,i)=>({id:'job-ref-'+i,op:r.id,site:r.site,filename:r.filename,state:'complete',author:r.author,postUrl:r.postUrl,createdAt:r.createdAt,received:1000,total:1000,downloadId:i+1}));
    const state={session:records,history:records.concat([rec({site:'pixiv',filename:'older.jpg'})]),jobs,local:{uiLanguage:lang,historyEnabled:true,subfolder:'Saved',xAuthorFolders:true,xShareHost:'cunnyx.com'}};
    const quick=await page('quick',state);
    const matches=()=>quick.qa('[data-job]').filter(row=>!row.closest('[data-filtered]'));
    const count=quick.q('[data-slot="quick-count"]').textContent;
    assert(quick.q('#quickSearch') && quick.qa('[data-slot="queue-type-filter"] button').length===3 && quick.q('[data-slot="quick-theme"]'),'ui35-popup '+lang+': search, media filters and theme control are present');
    await quick.type(quick.q('#quickSearch'),'@ALICE');assert(matches().length===2,'ui35-popup '+lang+': author search is case-insensitive');
    const video=quick.qa('[data-slot="queue-type-filter"] button')[2];await quick.click(video);assert(quick.q('[data-slot="downloads-no-match"]') && quick.q('[data-slot="quick-count"]').textContent===count,'ui35-popup '+lang+': combined filters show an honest empty result while global count/volume stay unchanged');
    await quick.click(quick.byLabel('button',lang==='en'?/^Clear search$/:/^Очистить поиск$/));assert(matches().length===1 && matches()[0].textContent.includes('dog.mp4'),'ui35-popup '+lang+': clearing text keeps the selected video filter');
    await quick.click(quick.qa('[data-slot="queue-type-filter"] button')[1]);assert(matches().length===2 && matches().some(r=>r.textContent.includes('loop.gif')),'ui35-popup '+lang+': Images includes GIF');
    assert(!quick.q('[data-slot="source-host"]'),'identity39 '+lang+': ambiguous site-header copy shortcut is absent');
    const copied=[];quick.win.navigator.clipboard.writeText=async text=>copied.push(text);
    for(const [index,post] of [[0,'1'],[1,'2']]) {
      await quick.key(quick.q('[data-job="job-ref-'+index+'"] [data-slot="source-menu"]'),'Enter');
      const item=quick.qa('[role="menuitem"]').find(n=>n.textContent.trim()===(lang==='en'?'Copy source link':'Копировать ссылку на источник'));
      await quick.key(item,'Enter');await quick.settle();
      assert(copied.at(-1)==='https://cunnyx.com/alice/status/'+post,'identity39 '+lang+': individual source menu copies its own post '+post+' with saved Link previews');
    }
    assert(!/Copy media link|Скопировать ссылку на медиа/.test(quick.text()),'ui35-source '+lang+': unusable media-link action stays absent');await quick.unmount();
    const filtered=await page('quick',{session:[],history:[],local:{uiLanguage:lang},jobs:[
      {id:'newest',site:'x',filename:'new.jpg',state:'complete',createdAt:T0+40},
      {id:'recent-match',site:'reddit',filename:'shared.jpg',state:'complete',createdAt:T0+30},
      {id:'older-video',site:'vk',filename:'clip.mp4',state:'complete',createdAt:T0+20},
      {id:'older-match',site:'x',filename:'shared.jpg',state:'complete',createdAt:T0+10},
    ]});
    try{
      const types=filtered.qa('[data-slot="queue-type-filter"] > button');
      const vk=filtered.q('[data-slot="site-group"][data-site="vk"]');
      const disclosure=vk.querySelector('[data-slot="site-toggle"]');
      const videoRow=vk.querySelector('[data-job="older-video"]');
      await filtered.click(types[1]);
      assert(vk.hasAttribute('data-filtered')&&disclosure.getAttribute('aria-expanded')==='false','Popup filter '+lang+': Images hides the folded video group');
      await filtered.click(types[2]);
      assert(!vk.hasAttribute('data-filtered')&&disclosure.getAttribute('aria-expanded')==='true'&&vk.querySelector('[data-job="older-video"]')===videoRow,'Popup filter '+lang+': Videos reopens the sole matching group with the same row');
      await filtered.click(types[0]);
      await filtered.type(filtered.q('#quickSearch'),'shared');
      assert(filtered.qa('[data-slot="site-group"]:not([data-filtered])').map(group=>group.dataset.site).join()==='reddit,x','Popup filter '+lang+': matched sites are ordered by the newest matching file');
    }finally{await filtered.unmount();}
    const full=await page('full',state,{hash:'#history'}),stats=full.q('[data-slot="statistics"]');
    assert(full.qa('[data-slot="stat-highlights"] > li',stats).length===4 && full.q('[data-measure="video"]',stats) && full.q('[data-measure="gif"]',stats) && full.q('[data-slot="overview-queue"]') && full.q('[data-slot="routing-summary"]') && full.q('[data-slot="local-volume"]'),'ui35-overview '+lang+': entire overview includes all five measures, ranking, routing, recent queue and measured volume');
    assert(full.q('[data-slot="kpi-volume"]') && full.qa('[data-slot="platform-volume"]').length>0,'ui199 '+lang+': saved KPI and platform rows show the existing measured-byte coverage');
    assert(full.q('[data-slot="stats-details"]').closest('[data-slot="top-sites"]'),'publication57-layout: Details belongs to the summary column instead of waiting under the queue');
    const options=full.q('[data-slot="routing-options"]');
    assert(options?.tagName==='DETAILS' && !options.open && options.querySelector('summary') && options.querySelectorAll('[data-slot="overview-preview-hosts"] button').length===12,'publication57-layout: routing options have a compact keyboard-accessible disclosure with all 12 preview hosts');
    const saved=full.q('[data-highlight="saved"]',stats).textContent;await full.type(full.q('#globalSearch'),'dog');assert(full.qa('[data-slot="overview-queue"] [data-job]').length===1 && full.q('[data-highlight="saved"]',stats).textContent===saved,'ui35-overview '+lang+': header search controls the same queue without changing all-time statistics');
    await full.mousedown(full.tabs().find(t=>t.getAttribute('data-section')==='saving'));await full.type(full.q('#subfolderInput'),'NotSaved');await full.mousedown(full.tabs().find(t=>t.getAttribute('data-section')==='history'));
    assert(full.q('[data-slot="overview-path"]').textContent.includes('Saved') && !full.q('[data-slot="overview-path"]').textContent.includes('NotSaved') && full.q('[data-slot="overview-draft"]') && state.local.subfolder==='Saved','ui35-overview '+lang+': routing shows saved choices and identifies a pending draft without applying it');
    assert(!full.q('[data-slot="overview-queue"]').closest('[aria-live="polite"]') && full.q('[data-slot="stat-highlights"]').getAttribute('aria-live')==='polite','ui35-review '+lang+': aggregate announcements exclude live queue progress');
    await full.type(full.q('#globalSearch'),'cat');await full.mousedown(full.tabs().find(t=>t.getAttribute('data-section')==='downloads'));
    await full.click(full.q('[data-slot="downloads-failed-filter"]'));
    await full.mousedown(full.tabs().find(t=>t.getAttribute('data-section')==='history'));
    await full.type(full.q('#globalSearch'),'');
    assert(full.q('[data-slot="queue-status-reset"]') && full.q('[data-slot="overview-queue"] [data-slot="downloads-no-match"]'),'ui35-review '+lang+': inherited status filter is visible in Overview');
    await full.click(full.q('[data-slot="queue-status-reset"]'));assert(full.qa('[data-slot="overview-queue"] [data-job]').length===3,'ui35-review '+lang+': clearing inherited status restores the full retained queue');
    await full.click(full.qa('[data-slot="overview-queue"] [data-slot="queue-type-filter"] button')[2]);await full.mousedown(full.tabs().find(t=>t.getAttribute('data-section')==='downloads'));
    assert(full.qa('[data-slot="results-section"] [data-slot="queue-type-filter"] button')[2].getAttribute('aria-pressed')==='true' && full.qa('[data-slot="results-section"] [data-job]').length===1,'ui35-review '+lang+': inherited media selection stays visible and editable in Downloads');
    await full.click(full.qa('[data-slot="results-section"] [data-slot="queue-type-filter"] button')[0]);await full.mousedown(full.tabs().find(t=>t.getAttribute('data-section')==='history'));
    assert(full.q('[data-slot="type-evidence"]') && full.q('[data-slot="size-text"]') && full.q('[data-slot="scope-note"]'),'ui35-overview '+lang+': original type evidence, size coverage and scope remain reachable');await full.unmount();
  }
  {
    const pending=unnamedFailure(),state={session:[pending],history:[],jobs:[{id:pending.id,op:pending.id,filename:'failed.jpg',state:'failed',site:'x',error:'NETWORK_FAILED',createdAt:T0,received:0,total:null}],local:{uiLanguage:'en'}};
    const p=await page('full',state,{hash:'#history'}),seen=()=>p.calls.messages.filter(m=>m==='FEEDBACK_MARK_SEEN').length;
    assert(seen()===0,'ui35-review: opening Overview leaves full-manager failure acknowledgments untouched');
    await p.mousedown(p.tabs().find(t=>t.getAttribute('data-section')==='downloads'));await p.settle(8);
    assert(seen()===1 && p.q('[data-slot="results-section"] [data-state-kind="failed"]'),'ui35-review: actual visible Downloads acknowledges the rendered failure once');await p.unmount();
  }
  {
    let release;const savedPrefsGate=new Promise(r=>release=r);
    const state={session:[],history:[],jobs:[],local:{uiLanguage:'en',subfolder:'Loaded'},savedPrefsGate};
    const full=await page('full',state,{hash:'#history'});
    assert(full.q('[data-slot="saved-settings-loading"]') && !full.q('[data-slot="saved-settings-error"]'),'ui35-review: a pending saved-preference read shows loading, never a false failure');
    release();await full.settle(8);assert(full.q('[data-slot="overview-path"]').textContent.includes('Loaded') && !full.q('[data-slot="saved-settings-loading"]'),'ui35-review: resolved saved preferences replace loading with the actual path');await full.unmount();
    const failed=await page('full',{session:[],history:[],jobs:[],local:{uiLanguage:'en'},failSavedPrefs:true},{hash:'#history'});
    assert(failed.q('[data-slot="saved-settings-error"]') && !failed.q('[data-slot="saved-settings-loading"]'),'ui35-review: only a rejected saved-preference read shows a failure');await failed.unmount();
  }

}

async function controls41Checks(){
  for(const lang of ['en','ru']){
    const state={session:[],history:[],jobs:[],local:{uiLanguage:lang,uiTheme:'violet'}};
    const p=await page('quick',state),logo=p.q('button[data-slot="quick-theme"]');
    assert(logo?.querySelector('svg[viewBox="6 6 116 116"]') && p.q('[data-slot="quick-settings"]'),'controls41 '+lang+': brand logo changes theme and Settings has its own header gear');
    if(!logo?.querySelector('svg[viewBox="6 6 116 116"]')){await p.unmount();continue;}
    for(const expected of ['sakura','dark','light','obsidian']){
      await p.click(logo);
      assert(p.doc.documentElement.dataset.theme===expected && state.local.uiTheme===expected && p.closed.length===0,'controls41 '+lang+': logo cycles and persists '+expected+' without closing');
    }
    assert(p.calls.localSets.length===4 && p.calls.localSets.every(v=>Object.keys(v).join()==='uiTheme'),'controls41 '+lang+': logo only writes the theme preference');
    state.failSet=true;await p.click(logo);
    assert(p.doc.documentElement.dataset.theme==='obsidian' && state.local.uiTheme==='obsidian' && p.q('[data-slot="quick-theme-error"]')?.textContent,'controls41 '+lang+': rejected theme write retains the confirmed preference');
    state.failSet=false;await p.click(logo);
    assert(state.local.uiTheme==='sakura' && !p.q('[data-slot="quick-theme-error"]'),'controls41 '+lang+': a later logo click advances from Obsidian to Sakura');
    await p.unmount();const reopened=await page('quick',state);
    assert(reopened.doc.documentElement.dataset.theme==='sakura','controls41 '+lang+': reopened popup uses the committed colour');await reopened.unmount();
    for(const recording of [true,false]){
      const full=await page('full',{session:[],history:[],jobs:[],local:{uiLanguage:lang,historyEnabled:recording}},{hash:'#history'});
      const text=full.q('[data-slot="local-volume"]').textContent;
      const caption=lang==='en'?(recording?'No saved files yet':'Recording is off'):(recording?'Сохранений пока нет':'Учёт выключен');
      assert(text.includes(caption) && (recording?/0\s*[BБ]/u.test(text):text.includes(lang==='en'?'unknown':'неизвестен')),'controls41 '+lang+' '+recording+': saved volume names the empty/disabled state without claiming disk usage or measured files');
      await full.unmount();
    }
  }
}

async function viewer52CompletionChecks() {
  const jobs = ['one', 'two', 'three'].map((name, i) => ({ id: 'job-' + name, op: 'op-' + name, filename: name + '.png', state: 'complete', site: 'x', received: 4, total: 4, createdAt: T0 + i }));
  const p = await page('full', { session: [], history: [], local: { uiLanguage: 'en' }, jobs }, { hash: '#downloads' });
  try {
    const send = p.chrome.runtime.sendMessage;
    let releaseSecond;
    const lateSecond = new Promise(resolve => { releaseSecond = resolve; });
    let deferSecond = false;
    p.chrome.runtime.sendMessage = async msg => {
      if (msg.action !== 'IMAGE_PREVIEW_CHECK') return send(msg);
      if (msg.id === 'job-two' && deferSecond) await lateSecond;
      return { success: true, ...jobs.find(j => j.id === msg.id), gallery: jobs };
    };
    p.win.indexedDB = {};
    p.win.MediaLatchThumbnails.originals = () => ({ get: async id => new p.win.Blob([id], { type: 'image/png' }) });
    const revoked = [], paused = [], transitions = [];
    let url = 0;
    p.win.URL.createObjectURL = () => 'blob:chrome-extension://testid/carousel-' + (++url);
    p.win.URL.revokeObjectURL = value => revoked.push(value);
    let resolveDecode, decodeCalls = 0;
    const pendingDecode = new Promise(resolve => { resolveDecode = resolve; });
    p.win.HTMLImageElement.prototype.decode = async function () {
      decodeCalls++;
      await pendingDecode;
      Object.defineProperties(this, { naturalWidth: { value: 360 }, naturalHeight: { value: 650 } });
    };
    p.win.HTMLMediaElement.prototype.pause = function () { paused.push(this); };
    p.win.HTMLMediaElement.prototype.load = function () {};
    p.doc.startViewTransition = update => {
      const finished = Promise.resolve().then(update);
      const transition = { finished, ready: finished, updateCallbackDone: finished, skipTransition() {} };
      transitions.push(transition); return transition;
    };
    await p.click(p.q('button[aria-label="Preview one.png"]'));
    const first = p.q('[data-slot="image-preview-original"]');
    assert(first, 'viewer52-carousel: the first retained original opens');
    const frame = () => p.q('[data-slot="image-preview"]').getAttribute('style');
    const defaultFrame = frame();
    Object.defineProperties(first, { naturalWidth: { value: 800 }, naturalHeight: { value: 500 } });
    await p.U.act(async () => first.dispatchEvent(new p.win.Event('load')));
    const firstFrame = frame();
    deferSecond = true;
    await p.click(p.q('button[aria-label="Next file"]'));
    assert(p.q('[data-slot="image-preview-original"]'), 'viewer52-carousel: pending next file retains the current media instead of flashing empty');
    await p.click(p.q('button[aria-label="Next file"]'));
    assert(p.q('[data-slot="image-preview"] h2')?.textContent === 'three.png', 'viewer52-carousel: rapid next advances the requested selection while the previous read is pending');
    assert(firstFrame !== defaultFrame && frame() === firstFrame && transitions.length === 0 && decodeCalls === 1, 'viewer52-carousel: pending decode keeps the outgoing frame until the incoming dimensions are ready');
    resolveDecode();
    await p.settle();
    assert(transitions.length === 1 && frame() !== firstFrame && p.q('[data-slot="image-preview"]').textContent.includes('360 × 650'), 'viewer52-carousel: the incoming dimensions are committed with the new frame');
    deferSecond = false;
    await p.U.act(async () => releaseSecond(new p.win.Blob(['late-two'], { type: 'image/png' }))); await p.settle();
    assert(p.q('[data-slot="image-preview"] h2')?.textContent === 'three.png', 'viewer52-carousel: late previous read never replaces the selected file');
    assert(p.q('[data-slot="viewer-position"]')?.textContent === '3 / 3' && p.q('[data-slot="viewer-next"]')?.disabled, 'viewer52-carousel: visible position and end control match the selection');
    const viewport = p.q('[data-slot="image-preview-viewport"]');
    const pointer = async (type, x) => {
      const event = new p.win.MouseEvent(type, { bubbles: true, cancelable: true, button: 0, clientX: x, clientY: 100 });
      Object.defineProperty(event, 'pointerId', { value: 1 });
      await p.U.act(async () => viewport.dispatchEvent(event)); await p.settle();
    };
    await pointer('pointerdown', 100); await pointer('pointermove', 230); await pointer('pointerup', 230);
    assert(p.q('[data-slot="image-preview"] h2')?.textContent === 'two.png' && transitions.length === 2, 'viewer52-carousel: a horizontal Fit swipe selects the previous file with a media transition');
    await p.click(p.q('[data-slot="image-preview"] button[aria-label="100%"]'));
    await pointer('pointerdown', 100); await pointer('pointermove', -30); await pointer('pointerup', -30);
    assert(p.q('[data-slot="image-preview"] h2')?.textContent === 'two.png', 'viewer52-carousel: actual-size drag keeps pan instead of changing files');
    const input = p.q('[data-slot="image-preview"] input[type="file"]');
    const sameFile=new p.win.File(['image'],'local.png',{type:'image/png'});let selectedPath='C:\\fakepath\\local.png';
    Object.defineProperty(input,'value',{configurable:true,get:()=>selectedPath,set:value=>{selectedPath=value}});
    Object.defineProperty(input,'files',{configurable:true,value:[sameFile]});
    await p.U.act(async()=>input.dispatchEvent(new p.win.Event('change',{bubbles:true})));await p.settle();
    assert(selectedPath==='','audit190 viewer: choosing a file clears the native selection so the same file can be chosen again');
    const broken=p.q('[data-slot="image-preview-original"]'),brokenUrl=broken.getAttribute('src');
    await p.U.act(async()=>broken.dispatchEvent(new p.win.Event('error')));await p.settle();
    assert(revoked.includes(brokenUrl) && !p.q('[data-slot="image-preview-original"]'),'audit190 viewer: a failed image releases its original object URL immediately');
    selectedPath='C:\\fakepath\\local.png';await p.U.act(async()=>input.dispatchEvent(new p.win.Event('change',{bubbles:true})));await p.settle();
    assert(selectedPath==='' && p.q('[data-slot="image-preview-original"]')?.getAttribute('src')!==brokenUrl,'audit190 viewer: selecting the same file recovers from image decode failure');
    Object.defineProperty(input, 'files', { configurable: true, value: [new p.win.File(['mp4'], 'local.mp4', { type: 'video/mp4' })] });
    await p.U.act(async () => input.dispatchEvent(new p.win.Event('change', { bubbles: true }))); await p.settle();
    const video = p.q('[data-slot="media-preview-video"]'); paused.length = 0;
    const lastUrl = video?.getAttribute('src');
    await p.unmount();
    assert(video && paused.includes(video) && !video.hasAttribute('src') && revoked.includes(lastUrl), 'viewer52-unmount: direct parent removal pauses and detaches the actual video before revoking its URL');
  } finally { if (p.doc.getElementById('root')?.hasChildNodes()) await p.unmount(); }
}

async function save106Checks() {
  for (const lang of ['en', 'ru']) {
    const state = {session:[], history:[], local:{uiLanguage:lang, subfolder:'Stored'}};
    const p = await page('full', state, {hash:'#saving'});
    const actions = () => p.q('[data-slot="save-action"]');
    const panel = () => p.q('[role="tabpanel"][data-state="active"]');
    assert(!p.q('#saveButton') && !p.q('#discardSettingsButton') && actions().classList.contains('sr-only') && p.q('[data-slot="saving-actions"]').classList.contains('contents'), `save106 ${lang}: clean Saving has no actions or footer box`);
    await p.mousedown(p.q('[data-section="embed"]'));
    assert(!p.q('#saveButton') && p.q('[data-slot="embed-actions"]').classList.contains('contents') && p.calls.localSets.length===0, `save106 ${lang}: clean Embed has no idle Save or automatic write`);
    await p.mousedown(p.q('[data-section="saving"]'));
    await p.type(p.q('#subfolderInput'), 'Draft');
    await p.mousedown(p.q('[data-section="embed"]'));
    assert(p.qa('#saveButton').length===1 && p.qa('#discardSettingsButton').length===1 && !actions().classList.contains('sr-only') && p.q('[data-slot="embed-actions"]').classList.contains('sticky') && p.calls.localSets.length===0, `save106 ${lang}: one contextual bar follows the unsaved draft across sections`);
    const discard=p.q('#discardSettingsButton');discard.focus();await p.click(discard);
    assert(!p.q('#saveButton') && !p.q('#discardSettingsButton') && p.q('#subfolderInput').value==='Stored' && p.doc.activeElement===panel() && p.calls.localSets.length===0, `save106 ${lang}: Discard restores fields, removes actions and focuses the panel without writing`);
    await p.mousedown(p.q('[data-section="saving"]'));
    await p.type(p.q('#subfolderInput'), 'Saved');
    state.failSet=true;const failed=p.q('#saveButton');failed.focus();await p.click(failed);
    assert(p.q('#statusMessage').dataset.type==='error' && !failed.disabled && p.doc.activeElement===failed && state.local.subfolder==='Stored', `save106 ${lang}: failed Save retains visible actions, error, draft and focus`);
    assert(messageCount(p,p.q('#statusMessage').textContent)===1&&p.q('#statusMessage').getAttribute('aria-live')==='polite',`save106 ${lang}: one announced save failure in the contextual bar`);
    state.failSet=false;await p.click(failed);
    assert(!p.q('#saveButton') && state.local.subfolder==='Saved' && p.q('#statusMessage').dataset.type==='success' && p.q('#statusMessage').getAttribute('aria-live')==='off' && p.q('[data-slot="action-announcer"]').textContent===p.q('#statusMessage').textContent && p.doc.activeElement===panel(), `save106 ${lang}: successful Save removes actions, announces once in the notification and restores panel focus`);
    await p.type(p.q('#subfolderInput'), 'First');
    let release;state.setGate=new Promise(resolve=>{release=resolve;});
    const pending=p.q('#saveButton');pending.focus();await p.click(pending);
    assert(pending.disabled && p.q('#discardSettingsButton').disabled && p.q('#statusMessage').dataset.type==='saving', `save106 ${lang}: pending Save retains the contextual busy status and locks both actions`);
    await p.U.act(async()=>{p.settings.setField('subfolder','Newer');release();await sleep(0);});await p.settle(4);delete state.setGate;
    assert(p.q('#saveButton')===pending && !pending.disabled && p.settings.store.getState().dirty && p.q('#subfolderInput').value==='Newer' && state.local.subfolder==='First' && p.doc.activeElement===pending, `save106 ${lang}: edits during the write keep their action and focus after the older save finishes`);
    await p.unmount();
  }
}

async function embed107Checks() {
  for(const lang of ['en','ru']){
    const state={session:[],history:[],local:{uiLanguage:lang,subfolder:'Keep'}},copied=[];let deny=false;
    const p=await page('full',state,{hash:'#embed',clipboard:{writeText:async value=>{if(deny)throw Error('DENIED');copied.push(value);}}});
    const input=p.q('#embedSourceInput'),copy=()=>p.q('[data-slot="copy-link-example"]'),after=()=>p.q('[data-slot="link-example-after"]').textContent;
    await p.key(p.q('#xShareHostSelect'),'Enter');
    const choices=p.qa('[role="option"]');
    assert(choices.length===10 && choices[0].textContent.includes('fixupx.com') && choices[1].textContent.includes('x.com') && choices[2].textContent.includes('cunnyx.com') && choices.slice(4).every(option=>/^[dgm]\.(?:fixupx|fxtwitter)\.com/.test(option.textContent)), 'link48 '+lang+': ten exact X mirror/mode options preserve the original first three');
    await p.key(choices[0],'Escape');
    const keys=['reddit','pixiv','bluesky','threads','twitch','tumblr','bilibili'].map(name=>name+'ShareHost');
    assert(p.qa('[data-slot="embed-group"]').length===2 && p.qa('[data-slot="embed-card"]').length===12 && !p.q('[data-slot="embed-platform-hint"]') && keys.every(key=>p.q('#'+key+'Select')?.getAttribute('aria-labelledby')===key+'Select-label '+key+'Select-value'),`embed107 ${lang}: seven new labelled controls fit two compact groups with the original five choices`);
    assert(!p.q('#saveButton') && p.calls.localSets.length===0 && input.value==='' && /fixupx\.com/.test(after()),`embed107 ${lang}: empty local converter shows a labelled example without saving or an idle Save`);
    for(const [source,host] of [
      ['https://www.reddit.com/r/test/comments/abc123/title/','vxreddit.com'],
      ['https://www.pixiv.net/artworks/12345','phixiv.net'],
      ['https://bsky.app/profile/example.bsky.social/post/3lxyz123456ab','fxbsky.app'],
      ['https://www.threads.net/@example/post/AbCd','fzthreads.com'],
      ['https://clips.twitch.tv/ExampleClip','fxtwitch.seria.moe'],
      ['https://example.tumblr.com/post/12345/title','tpmblr.com'],
      ['https://b23.tv/AbCd12','vxb23.tv'],
    ]){
      await p.type(input,source);await p.click(copy());
      assert(new URL(after()).hostname===host && copied.at(-1)===after() && !copy().disabled && !p.q('#embedSourceError') && p.calls.releaseRequests.length===0 && p.calls.localSets.length===0,`embed107 ${lang}: real ${host} link converts and copies without fetch, persistence or a draft`);
    }
    const before=copied.length;
    await p.type(input,'https://bsky.app.evil.test/profile/example.com/post/123');
    assert(input.getAttribute('aria-invalid')==='true' && p.q('#embedSourceError') && copy().disabled && after()==='' && copied.length===before,`embed107 ${lang}: invalid input has a linked localized error and cannot copy an illustrative fallback`);
    await p.type(input,'https://www.twitch.tv/videos/123456789');
    assert(after()==='https://www.twitch.tv/videos/123456789' && /VOD/.test(p.q('[data-slot="link-example"]').textContent),`embed107 ${lang}: VOD remains original with visible clip-only explanation`);
    await p.type(input,'https://www.reddit.com/comments/abc123');
    deny=true;await p.click(copy());
    assert(copied.length===before && /Could not copy|Не удалось скопировать/.test(p.q('[data-slot="action-notice"]').textContent),`embed107 ${lang}: clipboard refusal reports failure instead of success`);deny=false;
    await p.key(p.q('#redditShareHostSelect'),'Enter');await p.key(p.qa('[role="option"]').find(option=>option.textContent.includes('rxddit.com')),'Enter');
    assert(after()==='https://rxddit.com/comments/abc123' && !state.local.redditShareHost && p.qa('#saveButton').length===1 && p.q('#discardSettingsButton'),`embed107 ${lang}: host choice changes the real-link draft with one shared Save/Discard`);
    await p.U.act(async()=>{await p.language.setLanguage(lang==='en'?'ru':'en');});await p.settle();
    assert(p.q('#embedSourceInput')===input && input.value==='https://www.reddit.com/comments/abc123' && after()==='https://rxddit.com/comments/abc123' && p.settings.store.getState().dirty,`embed107 ${lang}: locale change preserves converter input and unsaved provider`);
    state.failSet=true;await p.click(p.q('#saveButton'));
    assert(p.q('#statusMessage').dataset.type==='error' && !state.local.redditShareHost && p.q('#redditShareHostSelect').textContent==='rxddit.com',`embed107 ${lang}: refused preference Save preserves the draft and converter`);
    state.failSet=false;await p.click(p.q('#saveButton'));
    assert(state.local.redditShareHost==='rxddit.com' && !p.q('#saveButton') && !JSON.stringify(p.calls.localSets).includes('comments/abc123'),`embed107 ${lang}: explicit Save persists only configuration, never the pasted source`);
    for(const key of keys)await p.U.act(async()=>p.settings.setField(key,'invalid.test'));
    await p.click(p.q('#discardSettingsButton'));
    assert(!p.q('#saveButton') && input.value==='https://www.reddit.com/comments/abc123' && p.q('#redditShareHostSelect').textContent==='rxddit.com',`embed107 ${lang}: shared Discard restores saved hosts without destroying local converter input`);
    await p.unmount();const reopened=await page('full',state,{hash:'#embed'});
    assert(reopened.q('#embedSourceInput').value==='' && reopened.q('#redditShareHostSelect').textContent==='rxddit.com' && !reopened.q('#saveButton'),`embed107 ${lang}: reopening restores provider preference but not the private input`);await reopened.unmount();
  }
}

async function disclosure110Checks() {
  for(const lang of ['en','ru']){
    const p=await page('full',{session:[rec({filename:'photo.jpg'})],history:[rec({filename:'photo.jpg'})],local:{uiLanguage:lang,uiTheme:'red',historyEnabled:true}},{hash:'#updates'});
    const card=p.q('[data-slot="update-card"]'),toggle=p.q('[data-slot="update-instructions-toggle"]'),content=p.q('[data-slot="update-instructions"] [data-slot="collapsible-content"]');
    assert(card?.contains(toggle) && card.contains(content) && toggle.tagName==='BUTTON' && toggle.getAttribute('aria-expanded')==='false' && content.getAttribute('aria-hidden')==='true',`disclosure110 ${lang}: update help is an integrated card-footer button with a preserved closed body`);
    const calls=p.calls.releaseRequests.length,writes=p.calls.localSets.length;toggle.focus();await p.click(toggle);
    assert(toggle.getAttribute('aria-expanded')==='true' && content.getAttribute('aria-hidden')==='false' && p.qa('[data-slot="update-steps"] li').length===3 && p.doc.activeElement===toggle,`disclosure110 ${lang}: opening instructions retains focus and all three manual steps`);
    await p.click(toggle);assert(toggle.getAttribute('aria-expanded')==='false' && p.calls.releaseRequests.length===calls && p.calls.localSets.length===writes,`disclosure110 ${lang}: closing help makes no update request or preference write`);
    await p.U.act(async()=>{p.win.location.hash='#storage'});await p.settle();
    const transfer=p.q('[data-slot="settings-transfer"]');
    assert(transfer.tagName==='SECTION' && !transfer.querySelector('summary,[data-slot="disclosure-chevron"]') && [...transfer.querySelectorAll('button')].some(b=>b.getAttribute('aria-label')?.includes('JSON')&&/^(Export|Экспорт)$/.test(b.textContent.trim())) && transfer.querySelector('label #settingsImport'),`saving133 ${lang}: settings transfer exposes Export JSON and its labelled native import directly`);
    assert(!p.settings.store.getState().dirty && p.calls.releaseRequests.length===calls && p.calls.localSets.length===writes,`saving133 ${lang}: exposing transfer actions makes no request or preference write`);
    await p.mousedown(p.q('[data-section="history"]'));
    for(const slot of ['local-data','stats-method','routing-options']){const details=p.q(`[data-slot="${slot}"]`);assert(details?.querySelector(':scope > summary[data-slot="disclosure-summary"]'),`disclosure110 ${lang}: ${slot} shares the coherent disclosure header`);}
    assert(p.q('[data-slot="top-sites"] [data-slot="stat-tiles"]') && p.q('[data-slot="platform-details-toggle"]').getAttribute('aria-expanded')==='false',`disclosure110 ${lang}: populated statistics retain their real outcome/type/volume frame`);
    await p.unmount();
    const empty=await page('full',{session:[],history:[],local:{uiLanguage:lang,historyEnabled:true}},{hash:'#history'});
    const frame=empty.q('[data-slot="stats-details-frame"]');
    assert(frame && !frame.classList.contains('ml-surface') && !empty.q('[data-slot="stats-details"]').classList.contains('flex-1') && !empty.q('[data-slot="stat-tiles"]') && frame.querySelector('[data-slot="stats-method"]'),`disclosure110 ${lang}: notes-only empty statistics have no growing or padded outer frame`);
    await empty.unmount();
  }
}

async function selection110Checks() {
  for(const lang of ['en','ru']){
    const state={session:[],history:[],local:{uiLanguage:lang,uiTheme:'red',noticeDurationMs:4000}};
    const p=await page('full',state,{hash:'#notifications'}),buttons=()=>p.qa('[data-slot="notice-duration"] button'),selected=()=>buttons().filter(n=>n.getAttribute('aria-pressed')==='true');
    assert(buttons().length===4 && selected().length===1 && selected()[0]===buttons()[1] && buttons().every(n=>n.querySelector('[data-slot="choice-mark"][aria-hidden="true"] [data-slot="selection-check"]') && n.classList.contains('gap-0')),`selection134 ${lang}: four duration choices expose one saved selection; decorative marks collapse without a reserved gap`);
    const nav=p.q('[role="tablist"]'),tab=p.q('[role="tab"][data-state="active"]');
    await p.key(tab,'Tab');buttons()[0].focus();
    assert(nav.dataset.navigationInput==='keyboard' && p.q('[data-popup="full"]').dataset.tablistInput==='keyboard',`motion132 ${lang}: keyboard suppression persists after focus leaves the tab list`);
    await p.U.act(async()=>{tab.dispatchEvent(new p.win.Event('pointerdown',{bubbles:true}));});
    assert(nav.dataset.navigationInput==='pointer' && p.q('[data-popup="full"]').dataset.tablistInput==='pointer',`motion132 ${lang}: the next pointer press re-enables navigation motion`);
    buttons()[2].focus();await p.click(buttons()[2]);
    assert(selected().length===1 && selected()[0]===buttons()[2] && !selected()[0].querySelector('[data-slot="selection-check"]').classList.contains('opacity-0') && p.doc.activeElement===buttons()[2] && state.local.noticeDurationMs===8000 && !p.settings.store.getState().dirty,`selection110 ${lang}: choosing eight seconds keeps focus, moves the explicit selection and persists immediately`);
    state.failSet=true;await p.click(buttons()[0]);
    assert(selected().length===1 && selected()[0]===buttons()[2] && state.local.noticeDurationMs===8000 && p.settings.store.getState().duration.error,`selection110 ${lang}: failed write restores the last saved selected button and reports failure`);
    await p.U.act(async()=>p.settings.setNoticeCorner('bottom-left'));
    assert(messageCount(p,p.q('[data-slot="corner-error"]')?.textContent)===1,`selection110 ${lang}: a shared preference write error appears once`);
    state.failSet=false;await p.click(buttons()[3]);
    assert(selected().length===1 && selected()[0]===buttons()[3] && state.local.noticeDurationMs===0 && !p.settings.store.getState().duration.error,`selection110 ${lang}: retry selects until-dismissed without treating zero as missing`);
    await p.unmount();const reopened=await page('full',state,{hash:'#notifications'});
    assert(reopened.qa('[data-slot="notice-duration"] button[aria-pressed="true"]').length===1 && reopened.q('[data-slot="notice-duration"] button[aria-pressed="true"]')===reopened.qa('[data-slot="notice-duration"] button')[3],`selection110 ${lang}: reopened notifications retain the saved selected choice`);await reopened.unmount();
  }
}

async function red110Checks() {
  for(const lang of ['en','ru']){
    const state={session:[],history:[],local:{uiLanguage:lang,uiTheme:'red',subfolder:'Stored'}};
    const p=await page('full',state,{hash:'#embed'}),ribbon=()=>p.q('[data-slot="ambient-ribbon"]');
    assert(p.doc.documentElement.dataset.theme==='sakura' && p.q('#themeSelect').textContent===(lang==='en'?'Sakura':'Сакура'),`red110 ${lang}: a saved legacy Red preference renders localized Sakura`);
    assert(ribbon()?.getAttribute('aria-hidden')==='true' && ribbon().querySelectorAll('path').length===56 && !ribbon().querySelector('button,a,input,[tabindex]'),`red110 ${lang}: settings have one bounded, noninteractive decorative mesh`);
    let hidden=false;Object.defineProperty(p.doc,'hidden',{configurable:true,get:()=>hidden});
    hidden=true;p.doc.dispatchEvent(new p.win.Event('visibilitychange'));assert(ribbon().dataset.paused==='true',`red110 ${lang}: hidden document pauses the background`);
    hidden=false;p.doc.dispatchEvent(new p.win.Event('visibilitychange'));assert(ribbon().dataset.paused==='false',`red110 ${lang}: returning resumes the same mesh`);
    const tab=name=>p.q(`[data-section="${name}"]`),originalRibbon=ribbon();
    for(const name of ['saving','notifications','embed','updates','debug','downloads','history']){await p.mousedown(tab(name));assert(p.qa('[data-slot="ambient-ribbon"]').length===1 && ribbon()===originalRibbon,`red110 ${lang}: ${name} retains the same single backdrop`);}
    let removed=0;const originalRemove=p.doc.removeEventListener.bind(p.doc);p.doc.removeEventListener=(type,...args)=>{if(type==='visibilitychange')removed++;return originalRemove(type,...args)};
    await p.mousedown(tab('saving'));await p.type(p.q('#subfolderInput'),'Unsaved');
    await p.key(p.q('#themeSelect'),'Enter');assert(p.qa('[role="option"]').length===4 && p.qa('[role="option"] [data-slot="theme-swatch"] svg').length===4,`red110 ${lang}: four choices have their own vector icons`);
    await p.key(p.qa('[role="option"]').find(n=>n.getAttribute('aria-label')===(lang==='en'?'Obsidian':'Обсидиан')),'Enter');
    assert(p.doc.documentElement.dataset.theme==='obsidian' && p.q('#subfolderInput').value==='Unsaved' && state.local.subfolder==='Stored',`red110 ${lang}: changing color preserves an unsaved settings draft`);
    state.failSet=true;await p.key(p.q('#themeSelect'),'Enter');await p.key(p.qa('[role="option"]').find(n=>n.getAttribute('aria-label')===(lang==='en'?'Sakura':'Сакура')),'Enter');
    assert(p.doc.documentElement.dataset.theme==='obsidian' && state.local.uiTheme==='obsidian' && p.q('#subfolderInput').value==='Unsaved',`red110 ${lang}: a refused theme write retains the saved palette and draft`);
    await p.unmount(()=>assert(removed>0,`red110 ${lang}: unmounting the full page removes the visibility listener`));
    const quick=await page('quick',{session:[],history:[],local:{uiLanguage:lang,uiTheme:'red'}}),quickRibbon=()=>quick.q('[data-slot="ambient-ribbon"]');
    assert(quick.doc.documentElement.dataset.theme==='sakura' && quick.qa('[data-slot="ambient-ribbon"]').length===1 && quickRibbon().parentElement===quick.q('[data-popup="quick"]') && quickRibbon().getAttribute('aria-hidden')==='true' && quickRibbon().querySelectorAll('path').length===56 && !quickRibbon().querySelector('button,a,input,[tabindex]'),`red110 ${lang}: compact popup uses Sakura with one bounded, noninteractive mesh in its own root`);
    let quickHidden=false;Object.defineProperty(quick.doc,'hidden',{configurable:true,get:()=>quickHidden});
    quickHidden=true;quick.doc.dispatchEvent(new quick.win.Event('visibilitychange'));assert(quickRibbon().dataset.paused==='true',`red110 ${lang}: hidden document pauses the popup background`);
    quickHidden=false;quick.doc.dispatchEvent(new quick.win.Event('visibilitychange'));assert(quickRibbon().dataset.paused==='false',`red110 ${lang}: returning resumes the popup background`);
    let quickRemoved=0;const quickRemove=quick.doc.removeEventListener.bind(quick.doc);quick.doc.removeEventListener=(type,...args)=>{if(type==='visibilitychange')quickRemoved++;return quickRemove(type,...args)};
    await quick.unmount(()=>assert(quickRemoved>0,`red110 ${lang}: unmounting the popup removes the visibility listener`));
    const welcome=await page('full',{session:[],history:[],local:{uiLanguage:lang,uiTheme:'red'}},{search:'?welcome=1'});assert(welcome.q('section#onboarding') && !welcome.q('[data-slot="ambient-ribbon"]'),`red110 ${lang}: onboarding stays free of background motion`);await welcome.unmount();
  }
}

async function clean109Checks() {
  for(const lang of ['en','ru']){
    const originals={xShareHost:'x.com',igShareHost:'instagram.com',ttShareHost:'tiktok.com',youtubeWatchShareHost:'youtube.com',youtubeShareHost:'youtube.com',redditShareHost:'reddit.com',pixivShareHost:'pixiv.net',blueskyShareHost:'bsky.app',threadsShareHost:'threads.com',twitchShareHost:'twitch.tv',tumblrShareHost:'tumblr.com',bilibiliShareHost:'bilibili.com'};
    const state={session:[],history:[],local:{uiLanguage:lang,subfolder:'Keep',...originals}},copied=[];
    const p=await page('full',state,{hash:'#embed',clipboard:{writeText:async value=>{copied.push(value);}}});
    const groups=p.qa('[data-slot="embed-group"]'),input=p.q('#embedSourceInput'),reset=p.q('[data-slot="reset-preview-services"]'),copy=p.q('[data-slot="copy-link-example"]');
    assert(groups.length===2 && groups.every(group=>p.qa('[data-slot="embed-card"]',group).length===6) && !groups[0].contains(p.q('#ttShareHostSelect')) && groups[1].contains(p.q('#ttShareHostSelect')),`clean109 ${lang}: balanced groups place TikTok beside media platforms`);
    assert(p.q('[data-slot="embed"] [data-slot="section-header"]').contains(reset) && !p.q('[data-slot="link-example"]').contains(reset),`clean109 ${lang}: Reset belongs to the page header, outside the local tester`);
    assert(p.qa('[data-slot="link-example-before"]').length===1 && p.q('[data-slot="link-example-before"]')===input && input.placeholder.includes('x.com/example/status/') && p.q('[data-slot="link-result-field"]').contains(copy) && copy.getAttribute('aria-label')===(lang==='en'?'Copy example':'Скопировать пример'),`clean109 ${lang}: one placeholder/source input and one result with an embedded, named Copy action`);
    const domain=id=>p.q('#'+id).closest('[data-slot="embed-card"]').querySelector('[data-slot="embed-source-domain"]').textContent;
    assert(p.qa('[data-slot="embed-source-domain"]').length===12 && domain('blueskyShareHostSelect')==='bsky.app' && domain('twitchShareHostSelect')==='clips.twitch.tv' && domain('pixivShareHostSelect')==='pixiv.net',`clean109 ${lang}: source domains identify the transformations without replacing platform labels`);
    await p.type(input,'https://www.reddit.com/comments/abc123');
    const clear=p.q('[data-slot="clear-preview-source"]');clear.focus();await p.click(clear);
    assert(input.value==='' && p.doc.activeElement===input && !p.q('[data-slot="clear-preview-source"]') && !p.settings.store.getState().dirty && p.calls.localSets.length===0 && p.q('#redditShareHostSelect').textContent==='reddit.com',`clean109 ${lang}: Clear removes only the pasted URL and returns focus without touching settings`);
    await p.type(input,'https://www.reddit.com/comments/abc123');await p.click(copy);
    assert(copied.at(-1)==='https://reddit.com/comments/abc123' && copy.getAttribute('aria-label')===(lang==='en'?'Copy link':'Скопировать ссылку') && copy.querySelector('svg.lucide-check'),`clean109 ${lang}: inline Copy uses the exact current result and exposes confirmation`);
    await p.click(reset);
    assert(input.value==='https://www.reddit.com/comments/abc123' && p.settings.store.getState().dirty && p.calls.localSets.length===0 && Object.keys(originals).every(key=>p.settings.store.getState()[key]!==originals[key]) && p.settings.store.getState().subfolder==='Keep',`clean109 ${lang}: page Reset drafts all twelve provider defaults, preserving the pasted source and destination`);
    assert(p.q('[data-slot="link-example-after"]').textContent==='https://vxreddit.com/comments/abc123' && !copy.querySelector('svg.lucide-check'),`clean109 ${lang}: a changed result clears stale copy confirmation`);
    state.failSet=true;await p.click(p.q('#saveButton'));assert(p.q('#statusMessage').dataset.type==='error' && state.local.redditShareHost==='reddit.com',`clean109 ${lang}: reset Save refusal preserves the original storage and offers retry`);
    state.failSet=false;await p.click(p.q('#saveButton'));
    assert(p.calls.localSets.length===1 && Object.keys(p.calls.localSets[0]).length===12 && !JSON.stringify(p.calls.localSets).includes('/comments/') && !p.q('#saveButton') && input.value==='https://www.reddit.com/comments/abc123' && p.calls.releaseRequests.length===0,`clean109 ${lang}: explicit retry saves twelve settings, never the URL, with no fetch or permanent Save footer`);
    await p.unmount();
  }
}

async function reflink210Checks(){
  for(const lang of ['en','ru']){
    const originals={xShareHost:'x.com',igShareHost:'instagram.com',ttShareHost:'tiktok.com',youtubeWatchShareHost:'youtube.com',youtubeShareHost:'youtube.com',redditShareHost:'reddit.com',pixivShareHost:'pixiv.net',blueskyShareHost:'bsky.app',threadsShareHost:'threads.com',twitchShareHost:'twitch.tv',tumblrShareHost:'tumblr.com',bilibiliShareHost:'bilibili.com'};
    const copied=[],p=await page('full',{session:[],history:[],local:{uiLanguage:lang,...originals}},{hash:'#embed',clipboard:{writeText:async value=>copied.push(value)}});
    const input=p.q('#embedSourceInput'),result=()=>p.q('[data-slot="link-example-after"]'),counts=()=>p.qa('[data-slot="embed-fixer-count"]').map(e=>e.textContent),row=key=>p.q('#'+key+'Select').closest('[data-slot="embed-card"]');
    assert(counts().every(s=>s.startsWith('0/6'))&&p.qa('[data-slot="embed-role-legend"] [data-slot="embed-role-dot"]').length===3,`reflink210 ${lang}: originals count as zero mirrors with a three-role text legend`);
    for(const key of Object.keys(originals)){
      await p.click(row(key).querySelector('[data-slot="embed-label"]'));
      const source=row(key).querySelector('[data-slot="embed-source-domain"]').textContent;
      assert(input.value===''&&input.placeholder.includes(source)&&p.qa('[data-slot="embed-card"][data-previewing="true"]').length===1&&row(key).dataset.previewing==='true',`reflink210 ${lang}: ${key} row selects only its local example`);
    }
    await p.U.act(async()=>p.q('#xShareHostSelect').focus());await p.settle(3);
    assert(row('xShareHost').dataset.previewing==='true'&&!row('xShareHost').hasAttribute('tabindex')&&!p.settings.store.getState().dirty&&p.calls.localSets.length===0,`reflink210 ${lang}: existing keyboard focus selects an example without extra tab stops or preference writes`);
    const select=async(value)=>{await p.key(p.q('#redditShareHostSelect'),'Enter');const option=p.qa('[role="option"]').find(o=>o.getAttribute('data-state')!=='checked'&&o.textContent.split(' ')[0]===value);assert(option,`reflink210 ${lang}: requested option exists`);await p.key(option,'Enter')};
    await select('rxddit.com');
    assert(counts()[0].startsWith('1/6')&&counts()[1].startsWith('0/6')&&row('redditShareHost').querySelector('[data-slot="embed-role-dot"]').dataset.role==='backup',`reflink210 ${lang}: a backup counts as a mirror and has its own role`);
    assert(result().querySelector('[data-slot="embed-swapped-host"]')?.textContent==='rxddit.com'&&result().textContent.startsWith('https://rxddit.com/'),`reflink210 ${lang}: only the replacement host is highlighted, retaining the full result text`);
    await p.click(p.q('[data-slot="copy-link-example"]'));assert(copied.at(-1)===result().textContent,`reflink210 ${lang}: copying uses the exact URL, not decorated markup`);
    await select('reddit.com');assert(counts()[0].startsWith('0/6')&&!result().querySelector('[data-slot="embed-swapped-host"]'),`reflink210 ${lang}: original selection restores the count and removes swapped-host emphasis`);
    const pasted='https://www.reddit.com/comments/abc123';await p.type(input,pasted);await p.U.act(async()=>p.q('#pixivShareHostSelect').focus());await p.settle(3);
    assert(input.value===pasted&&result().textContent==='https://reddit.com/comments/abc123'&&!p.q('[data-previewing="true"]'),`reflink210 ${lang}: row focus never replaces a pasted URL or marks its unrelated sample selected`);
    await p.type(input,'not a URL');await p.click(row('xShareHost').querySelector('[data-slot="embed-label"]'));
    assert(input.value==='not a URL'&&input.getAttribute('aria-invalid')==='true'&&result().textContent===''&&p.q('[data-slot="copy-link-example"]').disabled,`reflink210 ${lang}: invalid input remains editable and disables Copy across row changes`);
    await p.click(p.q('[data-slot="reset-preview-services"]'));
    assert(counts().every(s=>s.startsWith('6/6'))&&p.calls.localSets.length===0,`reflink210 ${lang}: Reset updates draft counts without silently persisting any choice`);
    await p.unmount();
  }
}

async function links211Checks(){
  for(const lang of ['en','ru']){
    const p=await page('full',{session:[],history:[],local:{uiLanguage:lang}},{hash:'#embed'});
    const input=p.q('#embedSourceInput'),preview=()=>p.q('[data-slot="embed-messenger-preview"]'),buttons=()=>p.qa('[data-slot="embed-example-button"]'),result=()=>p.q('[data-slot="link-example-after"]');
    assert(buttons().length===12&&p.qa('[data-slot="embed-description"]').length===12,`links211 ${lang}: twelve platform examples and localized media descriptions`);
    for(const b of buttons()){
      const key=b.dataset.platform,select=p.q('#'+key+'Select');await p.click(b);
      assert(preview().dataset.platform===key&&b.getAttribute('aria-pressed')==='true'&&buttons().filter(b=>b.getAttribute('aria-pressed')==='true').length===1&&input.value==='',`links211 ${lang}: ${key} selects only its local example`);
      assert(select.getAttribute('aria-labelledby')===`${key}Select-label ${key}Select-value`&&select.getAttribute('aria-describedby')===`${key}Select-desc`&&p.q('#'+key+'Select-desc').textContent&&!p.q('#'+key+'Select-desc').textContent.startsWith('embed.'),`links211 ${lang}: ${key} retains its name and gains a translated description`);
    }
    assert(!p.settings.store.getState().dirty&&p.calls.localSets.length===0&&preview().getAttribute('aria-hidden')==='true'&&!preview().querySelector('button,a,video,[tabindex]')&&p.q('[data-slot="embed-preview-disclaimer"]').textContent.length>30,`links211 ${lang}: examples do not persist preferences; the illustration has no hidden focus targets and has a visible disclaimer`);
    const cases=[
      ['https://old.reddit.com/r/example/comments/abc123/title/','redditShareHost','vxreddit.com'],
      ['https://www.youtube.com/watch?v=ABCDEFGHIJK','youtubeWatchShareHost','yfxtube.com'],
      ['https://www.youtube.com/shorts/ABCDEFGHIJK','youtubeShareHost','koutube.com'],
      ['https://clips.twitch.tv/ExampleClip','twitchShareHost','fxtwitch.seria.moe'],
      ['https://www.twitch.tv/example/clip/ExampleClip','twitchShareHost','fxtwitch.seria.moe'],
      ['https://www.twitch.tv/videos/123456','twitchShareHost','www.twitch.tv'],
      ['https://b23.tv/Example','bilibiliShareHost','vxb23.tv'],
      ['https://example.tumblr.com/post/123456','tumblrShareHost','tpmblr.com'],
      ['https://www.pixiv.net/en/artworks/123456789','pixivShareHost','phixiv.net'],
    ];
    for(const [source,key,host] of cases){
      await p.type(input,source);await p.U.act(async()=>p.q('#xShareHostSelect').focus());await p.settle(3);
      assert(input.value===source&&preview().dataset.platform===key&&p.q('[data-slot="embed-preview-host"]').textContent.includes(host)&&buttons().every(b=>b.disabled&&b.getAttribute('aria-pressed')==='false'),`links211 ${lang}: pasted ${key} owns the illustration despite unrelated row focus`);
      if(source.includes('/videos/'))assert(preview().textContent.includes(lang==='en'?'Twitch VOD':'Запись Twitch')&&!preview().textContent.includes(lang==='en'?'Twitch clips':'Клипы Twitch')&&!result().querySelector('[data-slot="embed-swapped-host"]')&&p.q('[data-slot="embed-preview-host"]').textContent==(host+(lang==='en'?' · original domain':' · исходный домен')),`links211 ${lang}: VOD original is honest even with a clip mirror selected`);
    }
    for(const source of ['not a URL','https://example.com/post/123','https://www.pinterest.com/pin/907475393683754727/']){
      await p.type(input,source);
      assert(!preview().dataset.platform&&!preview().querySelector('svg,[data-slot="embed-preview-host"]')&&preview().textContent===(lang==='en'?'No example for this link. Paste a supported platform URL or clear the input to choose an example.':'Для этой ссылки нет примера. Вставьте ссылку поддерживаемой платформы или очистите поле для выбора примера.')&&buttons().every(b=>b.disabled),`links211 ${lang}: malformed, unknown or unillustrated URLs never retain stale platform/media claims`);
    }
    await p.click(p.q('[data-slot="clear-preview-source"]'));
    assert(input.value===''&&buttons().every(b=>!b.disabled)&&preview().dataset.platform==='xShareHost'&&p.calls.localSets.length===0&&!p.settings.store.getState().dirty,`links211 ${lang}: Clear restores the latest fallback without preference writes`);
    await p.key(p.q('#xShareHostSelect'),'Enter');await p.key(p.qa('[role="option"]').find(o=>o.textContent.split(' ')[0]==='x.com'),'Enter');
    assert(p.q('[data-slot="embed-preview-host"]').textContent===(lang==='en'?'x.com · original domain':'x.com · исходный домен'),`links211 ${lang}: original selection removes the via-mirror label`);
    await p.unmount();
  }
}

async function preview213Checks(){
  const small='data:image/webp;base64,'+Buffer.from('RIFF1234WEBPsample').toString('base64'),large=small.slice(0,-1)+'A'.repeat(30000)+'=';
  for(const lang of ['en','ru']){
    const id='job-gallery213-'+lang,op='gallery213-'+lang,state={session:[],history:[],local:{uiLanguage:lang},jobs:[{id,op,filename:'gallery.png',state:'complete',site:'x',createdAt:1}],thumbnails:{[id]:small},galleryThumbnails:{[id]:large}};
    const p=await page('full',state,{hash:'#downloads'}),image=()=>p.q('[data-job="'+id+'"] [data-slot="media-thumbnail"] img');
    assert(image()?.getAttribute('src')===small&&state.thumbnailRequests.every(r=>!r.large),`preview213 ${lang}: List uses only compact previews`);
    await p.click(p.qa('[data-slot="downloads-view"] button')[1]);
    assert(image()?.getAttribute('src')===large&&state.thumbnailRequests.some(r=>r.id===id&&r.op===op&&r.large),`preview213 ${lang}: Gallery asks for the exact job's separate high-quality rendition`);
    assert(image()?.getAttribute('loading')==='lazy'&&image()?.getAttribute('decoding')==='async',`preview213 ${lang}: gallery images decode asynchronously and load lazily`);
    await p.click(p.qa('[data-slot="downloads-view"] button')[0]);assert(image()?.getAttribute('src')===small,`preview213 ${lang}: returning to List never uses the large payload`);
    delete state.galleryThumbnails[id];await p.click(p.qa('[data-slot="downloads-view"] button')[1]);
    await p.U.act(async()=>{for(const listener of [...state.msgListeners])listener({action:'THUMBNAIL_CHANGED',id,op})});await p.settle();
    assert(image()?.getAttribute('src')===small,`preview213 ${lang}: a legacy/evicted large rendition falls back to the compact preview`);
    await p.U.act(async()=>{for(const listener of [...state.msgListeners])listener({action:'THUMBNAIL_CHANGED',reset:true})});await p.settle();
    assert(!image(),`preview213 ${lang}: clear invalidates the mounted gallery rendition`);
    state.thumbnails={};await p.click(p.qa('[data-slot="downloads-view"] button')[0]);assert(!image(),`preview213 ${lang}: clear also invalidates the unmounted compact rendition`);
    await p.unmount();
  }
  {
    const id='job-gallery213-race',op='gallery213-race',state={session:[],history:[],local:{uiLanguage:'en'},jobs:[{id,op,filename:'race.png',state:'complete',createdAt:1}],thumbnails:{[id]:small},galleryThumbnails:{[id]:large}};
    const p=await page('full',state,{hash:'#downloads'});let release;state.thumbnailGates=[new Promise(r=>release=r)];
    await p.click(p.qa('[data-slot="downloads-view"] button')[1]);
    await p.U.act(async()=>{for(const listener of [...state.msgListeners])listener({action:'THUMBNAIL_CHANGED',reset:true});release()});await p.settle();
    assert(!p.q('[data-slot="media-thumbnail"] img'),'preview213: clearing during a pending large read prevents stale gallery resurrection');await p.unmount();
  }
}

async function refs212DownloadsChecks(){
  for(const lang of ['en','ru']){
    const a=rec({id:'op-refs212-a',site:'x',postUrl:'https://x.com/example/status/123',filename:'older.jpg',state:'complete'}),b=rec({id:'op-refs212-b',site:'reddit',postUrl:'https://www.reddit.com/comments/abc123',filename:'newer.jpg',state:'complete'}),copied=[];
    const jobs=[{id:'job-refs212-a',op:a.id,filename:a.filename,site:'x',state:'complete',postUrl:a.postUrl,createdAt:1,received:8,total:8,location:'browser',downloadId:1},{id:'job-refs212-b',op:b.id,filename:b.filename,site:'reddit',state:'complete',postUrl:b.postUrl,createdAt:2,received:8,total:8,location:'browser',downloadId:2}];
    const draft={id:'post-00000000-0000-4000-8000-000000000212',state:'draft',text:'',source:a.postUrl,author:'example',includeSource:true,creditMode:'linked_author',channel:'',delivery:'media',collecting:false,revision:1,items:[],createdAt:1,error:''};let failClipboard=false;const requests=[];
    const state={session:[a,b],history:[],jobs,local:{uiLanguage:lang,xShareHost:'cunnyx.com'},postsRoute:async m=>{requests.push(m);return m.action==='POSTS_FROM_SAVE'?{success:true,draft,file:null}:{success:false}}};
    const p=await page('full',state,{hash:'#downloads',clipboard:{writeText:async text=>{if(failClipboard)throw Error('DENIED');copied.push(text)}}});
    assert(p.q('[data-slot="downloads-filters"]')&&p.qa('[data-slot="downloads-grouping"] button').length===2&&p.qa('[data-slot="downloads-view"] button').length===2,`refs212 ${lang}: two downloads retain search, grouping and layout controls`);
    assert(!p.q('[data-slot="results-section"] [data-radix-scroll-area-viewport]'),`downloads254 ${lang}: the full manager scrolls with the document`);
    await p.click(p.qa('[data-slot="downloads-grouping"] button')[1]);
    assert(p.q('[data-slot="results-section"]').dataset.grouping==='timeline'&&!p.q('[data-slot="site-group"]')&&p.qa('[data-job]').map(e=>e.dataset.job).join()==='job-refs212-b,job-refs212-a',`refs212 ${lang}: Timeline lists the visible jobs newest first across sites`);
    await p.click(p.qa('[data-slot="downloads-view"] button')[1]);
    assert(p.q('[data-slot="results-section"]').dataset.layout==='gallery'&&p.qa('[data-slot="media-thumbnail"]').every(e=>e.classList.contains('aspect-[16/10]'))&&p.qa('[data-slot="gallery-file-footer"] [data-slot="job-create-draft"]').length===2&&p.qa('[data-slot="gallery-file-footer"] [data-slot="job-remove"]').length===2&&!p.q('[data-slot="gallery-hover-actions"]'),`refs212 ${lang}: Gallery keeps draft and remove actions in the footer without covering media`);
    assert(!p.q('[data-slot="results-section"] [data-slot="site-group"]')&&p.qa('.ml-gallery-grid>[data-job]').length===2&&p.qa('[data-slot="gallery-site"]').length===2,`refs214 ${lang}: one flat Gallery grid with site badges, no empty site wrapper`);
    assert(p.qa('.ml-gallery-grid>[data-job]').every(card=>card.querySelector('[data-slot="gallery-file-title"] [data-slot="file-name"] + [data-file-info-trigger]')&&card.querySelector('[data-slot="gallery-file-footer"] [data-slot="row-actions"]')&&card.querySelectorAll('[data-file-info-trigger]').length===1&&card.querySelector('[data-slot="type-badge"]').textContent.startsWith('JPG')),`downloads254 ${lang}: the single info button sits beside the filename above the footer`);
    await p.click(p.q('[data-slot="gallery-file-footer"] [data-slot="job-create-draft"]'));
    assert(requests.length===1&&requests[0].action==='POSTS_FROM_SAVE'&&Object.keys(requests[0]).sort().join()==='action,id,op'&&p.calls.tabsCreate.at(-1).includes('#posting')&&!requests.some(m=>m.action==='POSTS_PUBLISH'),`refs212 ${lang}: direct action asks the worker for the exact saved job and never publishes`);
    await p.click(p.q('[data-slot="copy-visible-links"]'));
    assert(copied.at(-1)==='https://www.vxreddit.com/comments/abc123\nhttps://cunnyx.com/example/status/123'||copied.at(-1)==='https://vxreddit.com/comments/abc123\nhttps://cunnyx.com/example/status/123',`refs212 ${lang}: copied links follow the displayed order and saved mirror preferences`);
    failClipboard=true;await p.click(p.q('[data-slot="copy-visible-links"]'));
    assert(p.q('[data-slot="action-notice"]').dataset.tone==='error',`refs212 ${lang}: refused clipboard reports failure`);
    failClipboard=false;state.session[1].postUrl='';state.jobs[1].postUrl='';await p.click(p.q('[data-slot="copy-visible-links"]'));
    assert(copied.at(-1)==='https://cunnyx.com/example/status/123'&&p.q('[data-slot="action-notice"]').textContent.includes(lang==='en'?'Some sources':'Часть источников'),`refs212 ${lang}: one stale source copies only proven links with partial feedback`);
    await p.type(p.q('#globalSearch'),'missing item');
    assert(p.q('[data-slot="downloads-filters"]')&&p.q('[data-slot="downloads-no-match"]')&&!p.q('[data-slot="copy-visible-links"]'),`refs212 ${lang}: zero matches retain filters without offering an empty bulk copy`);
    await p.unmount();
    const one=await page('full',{session:[a],history:[],jobs:[jobs[0]],local:{uiLanguage:lang}},{hash:'#downloads'});assert(one.q('[data-slot="downloads-filters"]'),`refs212 ${lang}: a single download has filters`);await one.unmount();
    const batch={id:'batch-gallery',site:'x',count:2,saved:2,failed:0,cancelled:0,skipped:0,remaining:0,createdAt:5};
    const album=await page('full',{session:[],history:[],batches:[batch],jobs:[
      {...jobs[0],id:'job-part1',op:'op-part1',filename:'part1.jpg',batch:batch.id,batchIndex:0},
      {...jobs[0],id:'job-part2',op:'op-part2',filename:'part2.jpg',batch:batch.id,batchIndex:1},jobs[1]
    ],local:{uiLanguage:lang}},{hash:'#downloads'});
    const header=album.q('[data-slot="saved-count"]');
    assert(header.textContent===(lang==='en'?'2 items · 3 files':'2 элемента · 3 файла')&&album.q('.ml-list-post-stack [data-slot="stack-count"]')?.textContent==='2'&&album.q('.ml-list-post-children'),`downloads254 ${lang}: a post counts once and keeps a left stack plus its child list`);
    await album.click(album.q('[data-slot="downloads-select-mode"]'));
    const group=album.q('[data-slot="download-select-batch"]');
    assert(group&&group.getAttribute('aria-checked')==='false'&&!album.q('.ml-list-post-stack [data-slot="stack-thumb"]'),'ui258 '+lang+': Select mode gives the layers/count post header its own unchecked checkbox');
    await album.click(album.q('[data-job="job-part1"] [data-slot="download-select-item"]'));
    assert(group.getAttribute('aria-checked')==='mixed','ui258 '+lang+': choosing one post child exposes the group mixed state');
    await album.click(group);
    assert(group.getAttribute('aria-checked')==='true'&&album.qa('[data-job][data-selected="true"]').length===2&&album.q('[data-slot="batch-group"]').dataset.selected==='true','ui258 '+lang+': post checkbox selects its matching files once and highlights the post');
    await album.click(group);
    assert(group.getAttribute('aria-checked')==='false'&&!album.q('[data-job][data-selected="true"]'),'ui258 '+lang+': post checkbox deselects its children without affecting another post');
    const help=album.q('[data-slot="selection-draft-help"]');
    assert(album.q('#selection-draft-hint').classList.contains('sr-only')&&help,'ui258 '+lang+': detailed draft limits leave page flow but remain described and discoverable');
    help.focus();await album.click(help);const pop=album.q('[data-slot="popover-content"]');assert(pop?.textContent.includes('50') && Boolean(pop?.getAttribute('aria-label')?.trim() || pop?.getAttribute('aria-labelledby')),'ui258 '+lang+': limits help opens the current factual limits with a non-empty dialog name');
    await album.key(album.doc.activeElement,'Escape');await album.settle(3);
    await album.click(album.qa('[data-slot="downloads-view"] button')[1]);
    await album.type(album.q('#globalSearch'),'part2.jpg');
    assert(album.q('[data-slot="gallery-batch-position"] [aria-hidden="true"]')?.textContent==='2/2'&&album.q('[data-slot="gallery-file-title"] [data-slot="file-name"]').title==='part2.jpg',`downloads254 ${lang}: filtering keeps the producer ordinal and the full filename`);
    await album.unmount();
    const quick=await page('quick',{session:[],history:[],local:{uiLanguage:lang}});assert(quick.q('[data-slot="quick-posts"]')&&!quick.q('[data-slot="downloads-grouping"]'),`refs212 ${lang}: zero drafts keep the popup Posts shortcut without full-manager layout controls`);await quick.unmount();
  }
}

async function mass217BulkCopyChecks(){
  const session=Array.from({length:14},(_,n)=>rec({id:'op-mass217-'+n,site:'x',postUrl:'https://x.com/artist/status/'+(1000+n)}));
  const jobs=session.map((r,n)=>({id:'job-mass217-'+n,op:r.id,site:'x',postUrl:r.postUrl,filename:'photo-'+n+'.jpg',state:'complete',createdAt:n+1})),pending=[],started=[],copied=[];
  let active=0,peak=0;
  const url=op=>'https://x.com/artist/status/'+(Number(op.split('-').at(-1))<2?'1000':1000+Number(op.split('-').at(-1)));
  const state={session,history:[],jobs,local:{uiLanguage:'en'},sourceRoute:m=>{started.push(m.op);active++;peak=Math.max(peak,active);return new Promise((resolve,reject)=>pending.push(()=>{active--;if(m.op==='op-mass217-2')reject(Error('MISSING'));else resolve({success:true,url:url(m.op)});}));}};
  const p=await page('full',state,{hash:'#downloads',clipboard:{writeText:async text=>copied.push(text)}});
  try{
    await p.click(p.q('[data-slot="copy-visible-links"]'));
    assert(started.length===6&&active===6&&copied.length===0&&p.q('[data-slot="copy-visible-links"]').disabled,'mass217 bulk: six requests start together; copy stays busy without premature clipboard writes');
    while(pending.length){const batch=pending.splice(0);await p.U.act(async()=>{for(const release of batch.reverse())release()});await p.settle(4);}
    const expected=[...new Set(started.filter(op=>op!=='op-mass217-2').map(url))].join('\n');
    assert(started.length===14&&peak===6&&active===0,'mass217 bulk: all visible operations resolve with at most six IPC requests in flight');
    assert(copied.length===1&&copied[0]===expected&&expected.split('\n').length===12,'mass217 bulk: completion order cannot reorder copied links; duplicate URLs and one rejected source are handled');
    assert(p.q('[data-slot="action-notice"]').textContent.includes('Some sources')&&!p.q('[data-slot="copy-visible-links"]').disabled,'mass217 bulk: partial success is visible and the action unlocks');
    state.sourceRoute=async()=>{throw Error('MISSING')};await p.click(p.q('[data-slot="copy-visible-links"]'));
    assert(copied.length===1&&p.q('[data-slot="action-notice"]').dataset.tone==='error','mass217 bulk: all rejected sources report failure without overwriting the clipboard');
  }finally{await p.unmount();}
}

// NAME151: Universal setup, naming scope and date source in the real Saving page (EN and RU).
async function name151Checks(){
  const T={
    en:{setup:'Universal setup for all destinations',draft:'Universal setup is in all destination forms. Save to keep it.',active:'Universal setup is active for all destinations.',scope:'Names apply to',all:'All services',none:'No services: original names',some:n=>`${n} of 16 services`,dates:'Date source',download:'Download start date',publication:'Publication date (when available)',other:'Other sites',selectAll:'Select all',clear:'Clear selection'},
    ru:{setup:'Универсальная настройка для всех хранилищ',draft:'Универсальная настройка в формах всех хранилищ. Сохраните, чтобы применить.',active:'Универсальная настройка включена для всех хранилищ.',scope:'Имена применяются к',all:'Все сервисы',none:'Нет сервисов: исходные имена',some:n=>`Сервисов: ${n} из 16`,dates:'Источник даты',download:'Дата начала скачивания',publication:'Дата публикации (если известна)',other:'Другие сайты',selectAll:'Выбрать все',clear:'Снять выбор'},
  };
  for(const lang of ['en','ru']){
    const L=T[lang],state={session:[],history:[],local:{uiLanguage:lang,subfolder:'Mine',siteSubfolderOverrides:{x:'Twitter'},typeSubfolderOverrides:{pic:'Pictures'}}};
    const p=await page('full',state,{hash:'#saving'}),S=()=>p.settings.store.getState(),F=p.win.ImageSaverFolderPath;
    const row=()=>p.q('[data-slot="universal-setup"]'),button=()=>p.q('[data-applied]',row()),status=()=>p.q('[data-slot="universal-status"]',row());
    // preset button: native, labelled, compact, no inactive check slot
    assert(row() && button().tagName==='BUTTON' && button().type==='button' && button().textContent.trim()===L.setup && !button().disabled && button().getAttribute('data-applied')==='false' && button().querySelectorAll('svg').length===1 && Boolean(button().querySelector('svg.lucide-sparkles')) && !button().querySelector('svg.lucide-check'),`name151 ${lang}: Universal setup is one native labelled button with no inactive check slot`);
    assert(status().getAttribute('role')==='status' && status().textContent==='' && /flex-wrap/.test(row().className) && !button().classList.contains('w-full') && Boolean(p.q('[data-slot="embed-help"]',row())) && p.q('[data-slot="embed-help"]',row()).getAttribute('aria-label').length>0,`name151 ${lang}: compact wrapping row, polite empty status, labelled help`);
    assert(!p.q('[data-slot="filename-scope"]') && S().filenameTemplate==='original','name151 '+lang+': scope and date controls appear only while a name field is selected');
    await p.click(button());
    const after=S();
    assert(after.folderOrganizationMode==='by_site_and_type' && after.filenameTemplate==='date+time+site+author' && after.filenameDateSource==='download' && after.filenameServices==='all' && after.booruAuthorFolders===true && F && ['x','reddit','pixiv','vk','redgifs','instagram','tiktok'].every(id=>after[id+'AuthorFolders']===true) && after.subfolder==='Mine' && after.siteSubfolderOverrides.x==='Twitter' && after.typeSubfolderOverrides.pic==='Pictures' && after.dirty && p.calls.localSets.length===0,`name151 ${lang}: the click fills the draft only and keeps destination, root and labels`);
    assert(button().getAttribute('data-applied')==='true' && Boolean(button().querySelector('svg.lucide-check')) && !button().querySelector('svg.lucide-sparkles') && status().textContent===L.draft && Boolean(p.q('#saveButton')),`name151 ${lang}: applied state, draft message and Save are visible`);
    const path=p.q('#folderPreviewPath').textContent;
    assert(path.endsWith('/Mine/Twitter/username/Pictures/2026-10-22_09-05-03_x_username.jpg'),`name151 ${lang}: Live output describes the resulting path`);
    const snapshot=JSON.stringify(S());await p.click(button());
    assert(JSON.stringify(S())===snapshot && p.calls.localSets.length===0,`name151 ${lang}: a repeated click changes nothing`);
    // date source
    const dates=p.q('[data-slot="date-source"]'),dateButtons=p.qa('button',dates);
    assert(dates.getAttribute('role')==='group' && dates.getAttribute('aria-label')===L.dates && dateButtons.map(b=>b.textContent.trim()).join('|')===L.download+'|'+L.publication && dateButtons.map(b=>b.getAttribute('aria-pressed')).join()==='true,false' && dateButtons.every(b=>b.tagName==='BUTTON' && b.type==='button' && b.getAttribute('tabindex')!=='-1'),`name151 ${lang}: date source is a labelled pressed-state group`);
    await p.click(dateButtons[1]);
    assert(S().filenameDateSource==='publication' && p.q('#folderPreviewPath').textContent.endsWith('/2026-10-21_09-05-03_x_username.jpg') && p.qa('button',p.q('[data-slot="date-source"]')).map(b=>b.getAttribute('aria-pressed')).join()==='false,true',`name151 ${lang}: the preview follows the date source`);
    await p.click(p.qa('button',p.q('[data-slot="date-source"]'))[0]);
    // service scope: collapsed, summarized, keyboard-reachable native controls
    const toggle=()=>p.q('[data-slot="name-services-toggle"]'),panel=()=>p.q('[data-slot="name-services"]'),chips=()=>p.qa('[data-slot="service-chip"]');
    assert(toggle().tagName==='BUTTON' && toggle().getAttribute('aria-expanded')==='false' && toggle().textContent.trim()===`${L.scope}: ${L.all}` && panel().closest('[inert]') && panel().closest('[aria-hidden="true"]'),`name151 ${lang}: scope starts collapsed with an All services summary`);
    await p.click(toggle());
    assert(toggle().getAttribute('aria-expanded')==='true' && !panel().closest('[inert]') && chips().length===F.nameServiceList().length && chips().every(c=>c.tagName==='BUTTON' && c.getAttribute('aria-pressed')==='true' && c.textContent.trim().length>0) && p.q('#'+p.q('[role="group"][aria-labelledby="nameServicesLabel"]').getAttribute('aria-labelledby')).textContent===L.scope,`name151 ${lang}: every service is a labelled pressed button in a named group`);
    const chip=key=>p.q(`[data-slot="service-chip"][data-service="${key}"]`);
    assert(chips().map(c=>c.dataset.service).join()===F.nameServiceList().join() && chip('other').textContent.trim()===L.other && chip('booru').textContent.trim()==='Booru' && chips().every(c=>c.querySelector('[data-slot="service-indicator"]') && !c.querySelector('[data-slot="choice-mark"]')),`name151 ${lang}: Booru is one choice, other sites are included, no inactive icon slot`);
    await p.click(chip('pixiv'));
    assert(Array.isArray(S().filenameServices) && S().filenameServices.length===15 && !S().filenameServices.includes('pixiv') && chip('pixiv').getAttribute('aria-pressed')==='false' && toggle().textContent.trim()===`${L.scope}: ${L.some(15)}` && p.calls.localSets.length===0,`name151 ${lang}: toggling one service is a draft subset`);
    await p.click(p.q('[data-slot="services-clear"]'));
    assert(JSON.stringify(S().filenameServices)==='[]' && toggle().textContent.trim()===`${L.scope}: ${L.none}` && p.q('#folderPreviewPath').textContent.endsWith('/photo.jpg') && p.q('[data-slot="services-clear"]').disabled,`name151 ${lang}: an empty selection means naming off and the preview shows the original name`);
    await p.click(chip('x'));
    assert(JSON.stringify(S().filenameServices)==='["x"]' && p.q('#folderPreviewPath').textContent.endsWith('/2026-10-22_09-05-03_x_username.jpg'),`name151 ${lang}: a one-service selection names that service`);
    assert(button().getAttribute('data-applied')==='false' && status().textContent==='',`name151 ${lang}: a changed scope no longer claims the preset is in the form`);
    await p.click(p.q('[data-slot="services-all"]'));
    assert(S().filenameServices==='all' && toggle().textContent.trim()===`${L.scope}: ${L.all}` && p.q('[data-slot="services-all"]').disabled && button().getAttribute('data-applied')==='true',`name151 ${lang}: Select all returns to the all-services default`);
    // Discard restores every field
    await p.click(p.q('#discardSettingsButton'));
    assert(S().filenameTemplate==='original' && S().filenameDateSource==='publication' && S().filenameServices==='all' && S().folderOrganizationMode==='single' && !S().dirty && !p.q('[data-slot="filename-scope"]') && button().getAttribute('data-applied')==='false',`name151 ${lang}: Discard restores the preset fields and hides the scope controls`);
    // Save persists; reopen shows it as active
    await p.click(button());await p.click(p.q('#saveButton'));
    assert(state.local.filenameDateSource==='download' && (state.local.filenameServices ?? 'all')==='all' && state.local.filenameTemplate==='date+time+site+author' && state.local.folderOrganizationMode==='by_site_and_type' && state.local.subfolder==='Mine' && !('saveDirectoryId' in p.calls.localSets.at(-1)) && !S().dirty && status().textContent===L.active,`name151 ${lang}: Save stores the preset; status says it is active`);
    await p.unmount();
    const reopened=await page('full',state,{hash:'#saving'});
    assert(reopened.settings.store.getState().filenameDateSource==='download' && reopened.q('[data-slot="universal-status"]').textContent===L.active && reopened.q('[data-slot="name-services-toggle"]').textContent.trim()===`${L.scope}: ${L.all}`,`name151 ${lang}: reopening keeps the scope and the download date`);
    await reopened.unmount();
    // backup preview names both preferences
    const imp=await page('full',{session:[],history:[],local:{uiLanguage:lang}},{hash:'#saving'});
    await imp.U.act(async()=>{await imp.settings.prepareImport(JSON.stringify({kind:'MediaLatch settings',version:1,settings:{filenameServices:['x','other'],filenameDateSource:'download'}}))});await imp.settle();
    await imp.U.act(async()=>{imp.win.location.hash='#storage'});await imp.settle();
    const preview=imp.q('[data-slot="settings-import-preview"]');
    assert(preview && preview.textContent.includes(L.scope) && preview.textContent.includes(L.dates) && preview.textContent.includes(L.download) && preview.textContent.includes(L.other) && preview.textContent.includes('x.com'),`name151 ${lang}: the import preview shows both new choices in words`);
    await imp.unmount();
  }
}

// CLOUD153: the Storage section, both connection methods, the destination choosers and the cloud job stages.
// A small stand-in for the worker answers the CLOUD_* messages; the controller and components are the real ones.
function cloudWorld(over = {}) {
  const world = { backend: 'local', log: [], gate: null, fail: '', providers: {
    google_drive: { oauth: false, state: 'not_configured', method: '', label: '' },
    yandex_disk: { oauth: true, state: 'disconnected', method: '', label: '' } }, ...over };
  world.providers.mega ??= {oauth:false,state:'disconnected',method:'',label:''};
  world.providers.telegram ??= {oauth:false,state:'disconnected',method:'',label:''};
  const snapshot = () => ({ success: true, backend: world.backend, providers: Object.entries(world.providers).map(([id, p]) => ({ id, ...p })) });
  world.route = async (msg) => {
    world.log.push({ ...msg });
    if (msg.action === 'CLOUD_STATUS') return snapshot();
    if (msg.action === 'CLOUD_CANCEL') return snapshot();
    // CLOUD165: an advisory capacity read answers with the cache-only status; `capacityGate` holds it, `capacityNext` is what the provider reports.
    if (msg.action === 'CLOUD_CAPACITY_REFRESH') {
      if (world.capacityGate) await world.capacityGate;
      if (world.capacityFail) return { success: false, error: 'CLOUD_UNAVAILABLE' };
      const next = world.capacityNext?.[msg.provider];
      if (next) world.providers[msg.provider].capacity = { ...next, at: Date.now() };
      return snapshot();
    }
    if (world.gate) await world.gate;
    if (world.fail && msg.action !== 'CLOUD_SELECT') return { success: false, error: world.fail };
    const p = world.providers[msg.provider];
    if (msg.action === 'CLOUD_SELECT') {
      if (msg.backend !== 'local' && world.providers[msg.backend]?.state !== 'connected') return { success: false, error: 'CLOUD_NOT_CONNECTED' };
      world.backend = msg.backend;
    } else if (msg.action === 'CLOUD_CONNECT') { Object.assign(p, { state: 'connected', method: 'oauth', label: 'owner@example.test' }); delete p.capacity; }
    else if (msg.action === 'CLOUD_CONNECT_TOKEN') Object.assign(p, { state: 'connected', method: 'token', label: 'owner' });
    else if (msg.action === 'CLOUD_CONNECT_MEGA') Object.assign(world.providers.mega,{state:'connected',method:'session',label:msg.credentials.email});
    else if (msg.action === 'CLOUD_CONNECT_TELEGRAM') Object.assign(world.providers.telegram,{state:'connected',method:'token',label:'@testbot',channels:[{id:'-1001234567890',label:'My channel'},{id:'-1001234567899',label:'Other channel'}],channel:'-1001234567890'});
    else if (msg.action === 'CLOUD_TELEGRAM_CHANNEL') world.providers.telegram.channel=msg.channel;
    else if (msg.action === 'CLOUD_TELEGRAM_DELIVERY') world.providers.telegram.delivery=msg.delivery;
    else if (msg.action === 'CLOUD_DISCONNECT') Object.assign(p, { state: p.oauth ? 'disconnected' : 'not_configured', method: '', label: '' });
    return snapshot();
  };
  return world;
}
async function cloud193Checks() {
  await cloud195Checks();
  for(const lang of ['en','ru']){
    const world=cloudWorld(),p=await page('full',{session:[],history:[],local:{uiLanguage:lang},cloudRoute:world.route},{hash:'#storage'});
    const card=id=>p.q(`[data-slot="cloud-card"][data-provider="${id}"]`),toggle=id=>card(id).querySelector('button[aria-controls="cloudConnection-'+id+'"]');
    await p.click(toggle('mega'));
    const email=p.q('#cloudCredential-megaEmail'),password=p.q('#cloudCredential-megaSecret'),code=p.q('#cloudCredential-megaCode');
    assert(email && password.type==='password' && code.maxLength===6 && password.autocomplete==='off' && p.doc.activeElement===email,`cloud193 ${lang}: MEGA credentials are labelled, bounded and focused`);
    await p.type(email,'owner@example.test');await p.type(password,'not-persisted-password');await p.type(code,'123456');
    let release;world.gate=new Promise(r=>release=r);
    await p.U.act(async()=>{p.q('#cloudCredential-mega').dispatchEvent(new p.win.Event('submit',{bubbles:true,cancelable:true}));await sleep(0);});
    assert(password.value==='' && code.value==='' && p.calls.localSets.every(v=>!JSON.stringify(v).includes('password')),`cloud193 ${lang}: submitting clears secrets while the account reply is pending`);
    await p.U.act(async()=>release());await p.settle(8);world.gate=null;
    assert(!p.q('#cloudCredential-mega') && card('mega').dataset.state==='connected',`cloud193 ${lang}: a successful session closes its form`);
    await p.click(toggle('telegram'));await p.type(p.q('#cloudCredential-telegramSecret'),'123456789:'+ 'a'.repeat(35));await p.type(p.q('#cloudCredential-telegramChannel'),'@mychannel');
    await p.U.act(async()=>{p.q('#cloudCredential-telegram').dispatchEvent(new p.win.Event('submit',{bubbles:true,cancelable:true}));await sleep(0);});await p.settle(8);
    assert(card('telegram').dataset.state==='connected' && card('telegram').querySelector('[data-slot="telegram-channel"]') && !p.q('#cloudCredential-telegram'),`cloud193 ${lang}: connecting a bot presents only verified channel choices`);
    assert(p.q('#telegramDelivery')?.textContent.includes(lang==='en'?'Document':'Документ'),`cloud197 ${lang}: connected Telegram defaults to original documents`);
    await p.click([...p.q('#telegramDelivery').querySelectorAll('button')].find(b=>b.textContent.includes('GIF')));await p.settle(4);
    assert(world.providers.telegram.delivery==='media' && world.log.filter(m=>m.action==='CLOUD_TELEGRAM_DELIVERY' && m.delivery==='media').length===1 && p.q('#telegramDelivery').textContent.includes('GIF') && p.text().includes(lang==='en'?'Telegram may change media quality':'Telegram может изменить качество') && p.calls.localSets.length===0,`cloud197 ${lang}: media choice applies once through the worker with an explicit quality/fallback notice`);
    await p.click(p.q('[data-provider="telegram"] [data-slot="storage-inspect"]'));
    await p.click(card('telegram').querySelector('[data-slot="telegram-open-posting"]'));await p.settle(3);
    assert(p.win.location.hash==='#posting'&&world.backend==='local'&&!world.log.some(m=>m.action==='CLOUD_SELECT'),`cloud193 ${lang}: Telegram opens Posts & Drafts without changing the route`);
    await p.mousedown(p.q('[role="tab"][data-section="saving"]'));await p.settle(8);
    assert(world.backend==='local' && p.q('#subfolderInput') && p.q('[data-slot="destination-mode"]') && p.q('[data-slot="filename-tokens"]'),`cloud193 ${lang}: This PC keeps its standard folder controls`);
    await p.click(p.q('[data-slot="settings-view-choice"][data-section="storage"]'));await p.settle(4);assert(p.q('#telegramDelivery')?.textContent.includes('GIF'),`cloud197 ${lang}: switching sections retains the confirmed delivery choice`);
    await p.unmount();
  }
}
async function cloud195Checks() {
  for (const lang of ['en', 'ru']) {
    const world = cloudWorld(), p = await page('full', {session:[], history:[], local:{uiLanguage:lang}, cloudRoute:world.route}, {hash:'#storage'});
    await p.U.act(async()=>{p.win.location.hash='#saving'});await p.settle();
    await p.U.act(async()=>{p.win.location.hash='#storage'});await p.settle();
    for (const id of ['mega', 'telegram', 'google_drive', 'yandex_disk']) {
      const trigger = p.q(`button[aria-controls="cloudConnection-${id}"]`), prefix = `cloudCredential-${id}`, where = `cloud195 ${lang} ${id}`;
      const dialog = () => p.q('[data-slot="connection-dialog"]');
      const field = () => p.q(`#${id === 'mega' || id === 'telegram' ? prefix+'Secret' : 'cloudToken-'+id}`);
      await p.click(trigger);
      assert(dialog()?.getAttribute('role') === 'dialog' && dialog().getAttribute('aria-modal') === 'true' && p.doc.getElementById(dialog().getAttribute('aria-labelledby'))?.textContent && p.doc.getElementById(dialog().getAttribute('aria-describedby'))?.textContent && !p.q('[data-slot="cloud-card"]').contains(dialog()), `${where}: a named modal is portalled over the extension, not expanded inside a provider row`);
      assert(dialog().contains(p.doc.activeElement) && p.doc.activeElement.tagName === 'INPUT', `${where}: opening focuses the first field`);
      await p.type(field(), 'private-dialog-probe');
      const eye=dialog().querySelector('[data-slot="secret-visibility"]');await p.click(eye);
      assert(field().type==='text' && field().value==='private-dialog-probe' && eye.getAttribute('aria-pressed')==='true' && eye.getAttribute('aria-controls')===field().id && !eye.getAttribute('aria-label').includes('private-dialog-probe'),`${where}: the labelled eye reveals only its own secret without submitting`);
      await p.click(eye);assert(field().type==='password' && field().value==='private-dialog-probe' && eye.getAttribute('aria-pressed')==='false',`${where}: the eye hides the unchanged value again`);
      await p.click(eye);
      await p.key(field(), 'Escape');
      assert(!field() && p.doc.activeElement === trigger && !p.doc.documentElement.innerHTML.includes('private-dialog-probe'), `${where}: Escape removes the secret and returns focus`);
      await p.click(trigger);
      assert(field().value === '' && field().type==='password' && dialog().querySelector('[data-slot="secret-visibility"]').getAttribute('aria-pressed')==='false', `${where}: reopening starts with an empty hidden secret`);
      if (id === 'mega') await p.type(p.q('#'+prefix+'Email'), 'owner@example.test');
      if (id === 'telegram') await p.type(p.q('#'+prefix+'Channel'), '@mychannel');
      await p.type(field(), 'private-dialog-probe');
      let release; world.gate = new Promise(r => release = r); world.fail = 'CLOUD_AUTH_FAILED';
      await p.U.act(async () => { dialog().querySelector('form').dispatchEvent(new p.win.Event('submit', {bubbles:true,cancelable:true})); await sleep(0); });
      await p.key(dialog(), 'Escape');
      assert(field() && dialog().getAttribute('aria-busy') === 'true' && dialog().querySelector('header button').disabled && dialog().querySelector('[data-slot="secret-visibility"]').disabled && p.byText('button', /Cancel connection|Отменить подключение/, dialog()), `${where}: a pending connection blocks accidental dismissal and offers explicit cancellation inside the modal`);
      await p.U.act(async () => release()); await p.settle(8); world.gate = null;
      assert(dialog().querySelector('[data-slot="cloud-error"][role="alert"]')?.textContent && !field().disabled, `${where}: a failed connection remains editable with an error inside the modal`);
      assert(p.qa('[data-slot="cloud-error"]').length===1,`${where}: the modal owns the only connection error`);
      assert(messageCount(p,dialog().querySelector('[data-slot="cloud-error"] span[id]')?.textContent)===1,`${where}: the previously visited Saving panel does not duplicate the dialog error`);
      await p.type(field(), 'private-dialog-probe');
      world.gate = new Promise(r => release = r);
      await p.U.act(async () => { dialog().querySelector('form').dispatchEvent(new p.win.Event('submit', {bubbles:true,cancelable:true})); await sleep(0); });
      await p.click(p.byText('button', /Cancel connection|Отменить подключение/, dialog()));
      assert(dialog().getAttribute('aria-busy') === 'false' && world.log.some(m => m.action === 'CLOUD_CANCEL' && m.provider === id) && !field().disabled, `${where}: explicit cancel reaches the controller and releases the form`);
      await p.U.act(async () => release()); await p.settle(3); world.gate = null;
      await p.click(dialog().querySelector('header button'));
      assert(!field() && p.doc.activeElement === trigger && !p.doc.documentElement.innerHTML.includes('private-dialog-probe'), `${where}: closing clears secrets after a cancelled or failed operation`);
      world.fail = '';
    }
    await p.unmount();
  }
}
async function releasePanelChecks() {
  console.log('\n--- R12. Release checks: real panel, controls, errors and manual installation ---');
  {
    let fail = false;
    const state = { session: [], history: [], local: {}, fetchRelease: async () => fail
      ? { ok: false, status: 429 }
      : { ok: true, json: async () => [{ tag_name: 'v2.0.0.21', draft: false, prerelease: false, html_url: 'https://evil.test', body: '<script>evil()</script>' }] } };
    const p = await page('full', state, { hash: '#saving' });
    assert(p.calls.releaseRequests.length === 0, 'R12a: hidden Updates panel makes no network request');
    await p.mousedown(p.tabs().find(t=>t.dataset.section==='updates'));
    assert(p.win.location.hash === '#updates' && !p.q('#settingsSaveBar'), 'R12b: Updates deep link and tab do not use the unrelated save bar');
    assert(p.calls.releaseRequests.length === 1 && /GitHub опубликована версия 2.0.0.21/.test(p.q('[data-slot="update-status"]').textContent), 'R12c: entering Updates identifies the source of the available version');
    const link = p.q('[data-slot="updates"] a');
    assert(link.href === 'https://github.com/NoizWorks/MediaLatch/releases/tag/v2.0.0.21' && link.rel === 'noopener noreferrer' && !p.text().includes('evil'), 'R12d: release link stays in the fixed repository; remote HTML is not rendered');
    assert(p.q('#releaseChannelSelect').getAttribute('role') === 'combobox' && p.q('label[for="releaseChannelSelect"]'), 'R12e: release channel has an accessible label');
    const install = p.q('[data-slot="update-steps"]');
    assert(install.querySelector('a')?.href === 'https://chromewebstore.google.com/detail/medialatch/cimghidldpjhhhngdhigddjfpcofhbmh' && /Chrome устанавливает новые версии из магазина/.test(install.textContent) && !/ZIP/.test(install.textContent), 'R12f: installation help points to the Store for installation and updates');
    await p.mousedown(p.tabs().find(t=>t.dataset.section==='downloads')); await p.mousedown(p.tabs().find(t=>t.dataset.section==='updates'));
    assert(p.calls.releaseRequests.length === 1, 'R12g: revisiting Updates uses the daily cache');
    await p.click(p.q('#checkUpdatesButton'));
    assert(p.calls.releaseRequests.length === 2, 'R12h: manual button bypasses the cache');
    fail = true; await p.click(p.q('#checkUpdatesButton'));
    const status = (q) => q.q('[data-slot="update-status"]').textContent;
    assert(/ограничил запросы/.test(status(p)) && /Следующая проверка будет доступна после/.test(status(p)) && /Последняя успешная проверка/.test(p.text()) && p.q('#checkUpdatesButton').disabled && p.q('#checkUpdatesButton').getAttribute('aria-describedby') === 'updateStatus' && p.q('[data-slot="update-badge"]').dataset.tone === 'warn', 'R12i: rate limit shows a localized next-check time with the check disabled; previous success stays dated');
    assert(p.q('[data-slot="updates"] a').href === 'https://github.com/NoizWorks/MediaLatch/releases/tag/v2.0.0.21' && !status(p).includes('2.0.0.21'), 'R12i2: the retained release link stays available during the wait');
    await p.click(p.q('#checkUpdatesButton')); await p.mousedown(p.tabs().find(t=>t.dataset.section==='downloads')); await p.mousedown(p.tabs().find(t=>t.dataset.section==='updates'));
    assert(p.calls.releaseRequests.length === 3 && p.q('#checkUpdatesButton').disabled, 'R12i3: clicking, leaving and re-entering Updates during the wait sends no request');
    assert(p.calls.messages.every((m) => m!=='DOWNLOADS_COMMAND' && !/SAVE_MEDIA/.test(m)), 'R12j: update flow never sends a media-download command');
    await p.unmount();
    const waiting = await page('full', state, { hash: '#updates' });
    assert(waiting.calls.releaseRequests.length === 0 && waiting.q('#checkUpdatesButton').disabled && /Следующая проверка будет доступна после/.test(status(waiting)), 'R12i4: a recreated page keeps the persisted wait and makes no request');
    await waiting.unmount();
    const soon = Date.now() + 3000;
    const brief = await page('full', { session: [], history: [], local: { uiLanguage: 'en', imageSaverReleaseCooldownV1: { setAt: Date.now() - 1000, until: soon } }, fetchRelease: async () => ({ ok: true, json: async () => [] }) }, { hash: '#updates' });
    assert(/GitHub limited update checks\. The next check is available after/.test(status(brief)) && brief.q('#checkUpdatesButton').disabled && brief.calls.releaseRequests.length === 0, 'R12i5: English interface names the next permitted check and does not request');
    await brief.U.act(async()=>{await sleep(Math.max(0, soon - Date.now()) + 200);}); await brief.settle(6);
    assert(!brief.q('#checkUpdatesButton').disabled && brief.calls.releaseRequests.length === 0 && /Not checked yet/.test(status(brief)), 'R12i6: the deadline re-enables Check now without any automatic request or invented failure');
    await brief.unmount();
    const empty = await page('full', { session: [], history: [], local: {} }, { hash: '#updates' });
    assert(/пока нет/.test(empty.q('[data-slot="update-status"]').textContent) && empty.calls.releaseRequests.length === 1, 'R12k: Updates deep link handles an empty published-release list');
    await empty.unmount();
    const releaseVersion = JSON.parse(read('manifest.json')).version;
    const { CHANGELOG } = await import(require('node:url').pathToFileURL(path.join(UI, 'src/core/changelog.js')).href);
    const releaseNotes = CHANGELOG[0];
    const offlineState = { version: releaseVersion, session: [], history: [], local: { uiLanguage: 'en' }, fetchRelease: async () => { throw Error('offline'); } };
    const offline = await page('full', offlineState, { hash: '#updates' });
    const log = () => offline.q('[data-slot="changelog"]');
    const latest = () => offline.q('[data-slot="changelog-page"]', log());
    assert(/Could not reach GitHub/.test(offline.q('[data-slot="update-status"]').textContent) && /Changelog/.test(log().textContent) && latest().textContent.includes(releaseNotes.notes.en[0]), 'R12l: latest bundled notes remain readable when GitHub is offline');
    assert(latest().dataset.version === releaseVersion && /Installed/.test(latest().textContent) && offline.qa('[data-slot="changelog-page"]').length === 1, 'R12m: only the newest release is shown with the correct installed label');
    const older=()=>offline.q('[data-slot="changelog-pagination"] button:last-child'),newer=()=>offline.q('[data-slot="changelog-pagination"] button:first-child');
    assert(newer().disabled && !older().disabled && offline.q('[role="status"]',log()).textContent===`1 / ${CHANGELOG.length}`, 'R12n: offline history starts on the newest release with bounded pagination');
    for(let i=1;i<CHANGELOG.length;i++){
      await offline.click(older());
      assert(latest().dataset.version===CHANGELOG[i].version && latest().textContent.includes(CHANGELOG[i].notes.en[0]), 'R12n-history '+i+': previous bundled release has its own version and English notes');
    }
    assert(older().disabled && !newer().disabled,'R12n-end: oldest release disables further paging');
    for(let i=CHANGELOG.length-1;i>1;i--)await offline.click(newer());
    await offline.U.act(async () => { await offline.language.setLanguage('ru'); }); await offline.settle();
    assert(/Что нового/.test(log().textContent) && latest().textContent.includes(CHANGELOG[1].notes.ru[0]) && offline.win.getComputedStyle(latest().querySelector('[data-slot="changelog-installed"]')).visibility==='hidden' && older().getAttribute('aria-label')==='Предыдущая версия', 'R12o: language change translates the selected historical release and controls without an installed label');
    await offline.mousedown(offline.tabs().find(t=>t.dataset.section==='downloads')); await offline.mousedown(offline.tabs().find(t=>t.dataset.section==='updates'));
    assert(latest().dataset.version === CHANGELOG[1].version && offline.calls.releaseRequests.length === 1 && offline.calls.localSets.every(v => !Object.keys(v).some(k => /changelog/i.test(k))), 'R12p: tab return keeps selected history without extra requests or preferences');
    await offline.click(newer());assert(latest().dataset.version===releaseVersion && /Установлена/.test(latest().textContent),'R12p-latest: returning to the current release restores its installed label');
    await offline.unmount();
    const reopened = await page('full', offlineState, { hash: '#updates' });
    assert(/Что нового/.test(reopened.q('[data-slot="changelog"]').textContent) && reopened.q('[data-slot="changelog-page"]').dataset.version === releaseVersion, 'R12q: reopening offline shows latest notes in the saved language');
    await reopened.unmount();
    const olderInstall = await page('full', { ...offlineState, version: '2.5.0' }, { hash: '#updates' });
    assert(olderInstall.q('[data-slot="changelog-page"]').dataset.version === releaseVersion && olderInstall.win.getComputedStyle(olderInstall.q('[data-slot="changelog-installed"]')).visibility==='hidden', 'R12r: latest notes do not mislabel an older runtime as installed');
    await olderInstall.unmount();
    const matchedInstall = await page('full', { ...offlineState, version: CHANGELOG[1].version }, { hash: '#updates' });
    assert(matchedInstall.q('[data-slot="changelog-page"]').dataset.version === CHANGELOG[1].version && matchedInstall.win.getComputedStyle(matchedInstall.q('[data-slot="changelog-installed"]')).visibility==='visible', 'R12r2: changelog defaults to the installed bundled version');
    await matchedInstall.click(matchedInstall.q('[data-slot="changelog-arrows"] button:first-child'));
    assert(matchedInstall.q('[data-slot="changelog-page"]').dataset.version === releaseVersion && matchedInstall.win.getComputedStyle(matchedInstall.q('[data-slot="changelog-installed"]')).visibility==='hidden', 'R12r3: paging to a newer entry hides installed label');
    await matchedInstall.click(matchedInstall.q('[data-slot="whats-new-trigger"]'));
    assert(matchedInstall.q('[data-slot="changelog-page"]').dataset.version === CHANGELOG[1].version && matchedInstall.q('[data-slot="changelog-filters"] [data-category="all"]').getAttribute('aria-pressed') === 'true', 'R12r4: What’s new returns the changelog selector to the installed version');
    await matchedInstall.unmount();
  }

}

async function supportUiChecks() {
  const invite='[data-slot="review-invitation"]';
  for(const count of [14,15]){
    const state={session:[],history:[],local:{uiLanguage:'en'},jobs:Array.from({length:16},(_,i)=>({id:'job-review-'+i,filename:'art.png',state:i<count?'complete':'failed',received:0,total:null}))};
    const p=await page('full',state,{hash:'#history'});
    assert(!!p.q(invite)===(count===15),'review: only completed saves count at '+count);
    if(count===15){
      assert(p.q(invite+' a')?.href==='https://chromewebstore.google.com/detail/medialatch/cimghidldpjhhhngdhigddjfpcofhbmh/reviews','review: points to the existing Store reviews');
      await p.click(p.q(invite+' button'));
      assert(state.local.storeReviewDismissed&&!p.q(invite),'review: permanent opt-out writes local preference');
      const next=await page('full',state,{hash:'#history'});
      assert(!next.q(invite),'review: dismissal survives reopening');await next.unmount();
    }
    await p.unmount();
  }
  for(const count of [2,3]){
    const drafts=Array.from({length:4},(_,i)=>({id:'post-00000000-0000-4000-8000-00000000021'+i,state:i===3?'scheduled':'published',manualPublishedAt:i===count?123:undefined,includeSource:false,text:'Caption',channel:'-1001234567890',delivery:'media',revision:1,items:[]}));
    const p=await page('full',{session:[],history:[],local:{uiLanguage:'ru'},postsRoute:async m=>m.action==='POSTS_LIST'?{success:true,drafts}:{success:false}},{hash:'#posting'});
    assert(!p.q('[data-slot=post-load-error]')&&!!p.q(invite)===(count===3),'review: exclude manual and scheduled rows at '+count+' confirmed posts');
    await p.unmount();
  }
  const yesterday=new Date(Date.now()-86400000).toISOString().slice(0,10);
  const stateFor=lang=>({supportScenario:true,session:[],history:[],local:{uiLanguage:lang,projectSupportV1:{days:6,day:yesterday,lastShown:0,disabled:false}}});
  for(const lang of ['en','ru']){
    const state=stateFor(lang),p=await page('quick',state),card=()=>p.q('[data-slot="project-support"]');
    assert(card() && state.local.projectSupportV1.days===7 && state.local.projectSupportV1.lastShown>0,`support UI ${lang}: eligible idle Popup shows one recorded notice`);
    await p.key(p.q('[data-slot="project-support-open"]'),'Enter');
    const links=p.qa('[data-slot="project-support-menu"] a');
    assert(links.map(a=>a.href).join('|')==='https://boosty.to/fs0x1337|https://dalink.to/fs0x1337|https://pay.cloudtips.ru/p/da0d3dbe' && links.every(a=>a.target==='_blank'&&a.rel==='noopener noreferrer') && p.calls.tabsCreate.length===0,`support UI ${lang}: providers appear on demand without opening tabs`);
    await p.key(p.q('[data-slot="project-support-menu"]'),'Escape');
    await p.click(p.q('[data-slot="project-support-later"]'));
    assert(!card()&&!state.local.projectSupportV1.disabled,`support UI ${lang}: Later quietly hides the notice`);await p.unmount();
    const overview=await page('full',state,{hash:'#history'});
    assert(!overview.q('[data-slot="project-support"]'),`support UI ${lang}: Popup's cooldown applies to Overview`);await overview.unmount();
    const opt=stateFor(lang),full=await page('full',opt,{hash:'#history'});
    assert(!!full.q('[data-slot="statistics"] [data-slot="project-support"]'),`support UI ${lang}: eligible Overview contains a non-modal invitation`);
    await full.click(full.q('[data-slot="project-support-never"]'));
    assert(!full.q('[data-slot="project-support"]')&&opt.local.projectSupportV1.disabled,`support UI ${lang}: opt-out is persistent`);await full.unmount();
    const reopening=await page('quick',opt);assert(!reopening.q('[data-slot="project-support"]'),`support UI ${lang}: opt-out suppresses later Popup sessions`);await reopening.unmount();
    const busy=stateFor(lang);busy.jobs=[{id:'busy-support',state:'receiving',filename:'transfer.jpg',received:10,total:100}];
    const active=await page('quick',busy);assert(!active.q('[data-slot="project-support"]')&&!busy.local.projectSupportV1.lastShown,`support UI ${lang}: an active transfer defers the invitation`);await active.unmount();
    const install=stateFor(lang),welcome=await page('full',install,{search:'?welcome=1',hash:'#history'});
    assert(welcome.q('#onboarding')&&!welcome.q('[data-slot="project-support"]')&&install.local.projectSupportV1.days===6,`support UI ${lang}: welcome neither counts use nor asks for support`);await welcome.unmount();
    const updateState=stateFor(lang);updateState.whatsNewScenario=true;
    const update=await page('full',updateState,{hash:'#history'});
    assert(update.q('[data-slot="whats-new-dialog"]')&&!update.q('[data-slot="project-support"]'),`support UI ${lang}: release introduction has priority`);
    await update.click(update.q('[data-slot="whats-new-got-it"]'));
    assert(!update.q('[data-slot="project-support"]')&&!updateState.local.projectSupportV1.lastShown,`support UI ${lang}: no second invitation after release notes in the same page`);await update.unmount();
  }
}

async function aboutToolsChecks() {
  for (const lang of ['en','ru']) {
    const p=await page('full',{session:[],history:[],local:{uiLanguage:lang}},{hash:'#about'});
    const original=p.q('[data-slot="about-routing"]'),tools=p.q('[data-slot="about-tools"]');
    assert(original.children.length===3 && tools && original.compareDocumentPosition(tools)&p.win.Node.DOCUMENT_POSITION_FOLLOWING,`about tools ${lang}: tools follow the original three delivery routes`);
    assert(p.qa('[data-slot="about-tool-card"]',tools).map(b=>b.dataset.route).join()==='history,embed',`about tools ${lang}: two separate workspace destinations`);
    assert(p.qa('[data-slot="about-tool-platforms"] [data-slot="embed-icon"]').map(n=>n.dataset.site).join()==='x,instagram,reddit,youtube,tiktok,pixiv,bluesky,twitch',`about tools ${lang}: all eight bundled platform marks appear`);
    assert(p.q('[data-slot="about-tool-card"][data-route="history"]').textContent.includes(lang==='ru'?'4 показателя':'4 KPIs') && p.q('[data-slot="about-tool-card"][data-route="embed"]').textContent.includes(lang==='ru'?'12 платформ':'12 platforms'),`about tools ${lang}: capability badges are localized`);
    for (const route of ['history','embed']) {
      await p.click(p.q('[data-slot="about-tool-card"][data-route="'+route+'"]'));
      assert(p.win.location.hash==='#'+route && p.q('[role="tabpanel"][data-state="active"]').contains(p.q(route==='history'?'[data-slot="statistics"]':'[data-slot="embed"]')),`about tools ${lang}: ${route} opens the existing section`);
      await p.click(p.q('[data-slot="about-header-trigger"]'));
    }
    assert(p.q('[data-slot="about-routing"]')===original && p.calls.localSets.length===0,`about tools ${lang}: navigation preserves routing markup without preference writes`);
    await p.unmount();
  }
}

async function whatsNewChecks() {
  const { CHANGELOG: [current, previous] } = await import(pathToFileURL(path.join(UI, 'src/core/changelog.js')));
  for (const lang of ['en','ru']) {
    const state={session:[],history:[],local:{uiLanguage:lang},whatsNewScenario:true};
    const p=await page('full',state,{hash:'#updates'}),dialog=()=>p.q('[data-slot="whats-new-dialog"]');
    assert(dialog() && dialog().textContent.includes(currentVersion) && p.qa('[data-slot="whats-new-group"]').length===new Set(current.categories).size,`whats-new ${lang}: a missing marker opens grouped current notes`);
    assert(p.qa('[data-slot="whats-new-note"]').length===current.notes[lang].length && p.qa('[data-slot="changelog-note"]').some(n=>n.firstElementChild.textContent==='✓'),`whats-new ${lang}: both views retain all notes with semantic markers`);
    await p.click(p.q('[data-slot="whats-new-got-it"]'));
    assert(!dialog() && state.local.whatsNewSeenVersion===currentVersion,`whats-new ${lang}: Got it persists the current release`);
    await p.click(p.q('[data-slot="whats-new-trigger"]'));
    await p.key(dialog(),'Escape');
    assert(!dialog() && p.calls.localSets.filter(v=>v.whatsNewSeenVersion).length===2,`whats-new ${lang}: manual reopen and Escape acknowledge again`);
    await p.click(p.q('[data-slot="about-header-trigger"]'));
    await p.click(p.q('[data-slot="about-version"]'));
    assert(!!dialog(),`whats-new ${lang}: About opens the same release`);
    await p.click(p.q('[data-slot="whats-new-all"]'));
    assert(!dialog() && p.win.location.hash==='#updates',`whats-new ${lang}: All releases navigates and dismisses`);
    assert(p.q('[data-slot="changelog-installed"]')?.parentElement===p.q('[data-slot="changelog-controls"]'),`whats-new ${lang}: installed status belongs to version controls`);
    await p.unmount();
    const seen=await page('full',state,{hash:'#about'});
    assert(!seen.q('[data-slot="whats-new-dialog"]'),`whats-new ${lang}: acknowledged release stays closed on the next page`);
    await seen.unmount();
    const old={session:[],history:[],local:{uiLanguage:lang,whatsNewSeenVersion:previous.version},whatsNewScenario:true};
    const update=await page('full',old);
    assert(!!update.q('[data-slot="whats-new-dialog"]'),`whats-new ${lang}: an older marker opens the new release`);
    old.failSet=true;
    await update.click(update.q('[data-slot="whats-new-close"]'));
    assert(update.q('[data-slot="whats-new-dialog"] [role="alert"]') && old.local.whatsNewSeenVersion===previous.version,`whats-new ${lang}: failed marker write stays visible and retryable`);
    old.failSet=false;
    await update.click(update.q('[data-slot="whats-new-close"]'));
    assert(!update.q('[data-slot="whats-new-dialog"]') && old.local.whatsNewSeenVersion===currentVersion,`whats-new ${lang}: close retries the write`);
    await update.unmount();
    let releaseGuide;const guideGate=new Promise(resolve=>{releaseGuide=resolve});
    const fresh={session:[],history:[],local:{uiLanguage:lang},whatsNewScenario:true,guideGate};
    const first=await page('full',fresh,{search:'?welcome=1'});
    assert(!first.q('[data-slot="whats-new-dialog"]'),`whats-new ${lang}: waits for onboarding read`);
    await first.U.act(async()=>{releaseGuide();await sleep(0)});await first.settle();
    assert(first.q('#onboarding') && !first.q('[data-slot="whats-new-dialog"]'),`whats-new ${lang}: install welcome has priority`);
    await first.click(first.q('#onboarding [data-slot="welcome-open"]'));
    assert(!first.q('#onboarding') && !first.q('[data-slot="whats-new-dialog"]') && fresh.local.whatsNewSeenVersion===currentVersion,`whats-new ${lang}: completing welcome acknowledges without flashing a dialog`);
    await first.unmount();
  }
}

async function surfacePackChecks() {
  for(const lang of ['en','ru']){
    const world=cloudWorld({providers:{google_drive:{state:'connected',method:'oauth'},yandex_disk:{state:'connected',method:'oauth'}}});
    const quick=await page('quick',{session:[],history:[],local:{uiLanguage:lang},cloudRoute:world.route});
    try{
      const now=Date.now(),gib=1024**3;
      world.providers.google_drive.capacity={state:'ok',at:now,used:17*gib,total:5*1024**4};
      world.providers.yandex_disk.capacity={state:'ok',at:now,used:0,total:5*gib};
      await quick.key(quick.q('[data-slot="destination-select"]'),'Enter');await quick.settle(6);
      const labels=quick.qa('[data-slot="cloud-menu-quota"]');
      assert(labels.length===2&&labels.every(e=>e.dataset.capacity==='ok')&&labels[0].textContent.includes(lang==='ru'?'4,98':'4.98')&&labels[1].textContent.includes('5'),'Surface pack '+lang+': opening Cloud synchronizes both cached quotas without selecting a provider');
      assert(world.backend==='local'&&!world.log.some(m=>m.action==='CLOUD_SELECT'||m.action==='CLOUD_CAPACITY_REFRESH'),'Surface pack '+lang+': fresh menu cache requires no quota refresh and never changes the active route');
      await quick.key(quick.doc.activeElement,'Escape');
    }finally{await quick.unmount()}
    const state={session:[],history:[],local:{uiLanguage:lang},debug:{events:[{seq:1,t:T0,lvl:'info',src:'worker',comp:'menu',act:'click',out:'ok'}]}};
    const debug=await page('full',state,{hash:'#debug'});
    try{
      await debug.click(debug.byLabel('button',lang==='ru'?/Очистить журнал/:/Clear.*journal/));await debug.settle(4);
      const notice=debug.q('[data-slot="debug-notice"]');
      assert(debug.q('[data-slot="debug-empty"]')&&notice.classList.contains('sr-only')&&notice.getAttribute('role')==='status'&&notice.textContent,'Surface pack '+lang+': an empty cleared journal announces success without duplicating its visible empty state');
    }finally{await debug.unmount()}
  }
}

async function cloud153Checks() {
  for (const lang of ['en', 'ru']) {
    const L = lang === 'en'
      ? { notConfigured: 'Not configured', connected: 'Connected', tokenBtn: 'Connect with token', saved: 'Saved to Google Drive', uploading: 'Uploading to Google Drive', where: 'Saved to', pc: 'Use this PC', use: /Use for new saves/, off: /Disconnect/ }
      : { notConfigured: 'Не настроено', connected: 'Подключено', tokenBtn: 'Подключить по токену', saved: 'Сохранено в «Google Drive»', uploading: 'Загрузка в «Google Drive»', where: 'Куда сохранено', pc: 'Сохранять на этот компьютер', use: /Сохранять сюда/, off: /Отключить/ };
    const world = cloudWorld();
    const state = { session: [], history: [], local: { uiLanguage: lang }, cloudRoute: world.route };
    const full = await page('full', state, { hash: '#storage' });
    const tab = full.q('[data-section="storage"]');
    assert(tab && tab.getAttribute('aria-selected') === 'true', `cloud153 ${lang}: Storage is its own full-page section and the deep link opens it`);
    const cards = full.qa('[data-slot="cloud-card"]');
    { const ids = full.qa('[id]').map((e) => e.id); assert(new Set(ids).size === ids.length && full.qa('[data-slot="storage-inspect"][aria-controls][aria-expanded]').length===6 && !full.q('[data-slot="storage-workspace"] [role="radio"]') && full.q('[data-slot="saving-profiles"] [role="group"][aria-label]') && full.qa('[data-slot="saving-profile-choice"]').length===4, `cloud153 ${lang}: Storage inspection and Saving profiles have distinct labelled controls`); }
    assert(full.q('[data-slot="cloud-pc"]') && cards.length === 4 && full.qa('[data-slot="cloud-card"] h3').every((h) => h.textContent), `cloud153 ${lang}: this PC and every cloud/channel provider are listed`);
    const google = full.q('[data-slot="cloud-card"][data-provider="google_drive"]'), yandex = full.q('[data-slot="cloud-card"][data-provider="yandex_disk"]');
    assert(google.querySelector('[data-slot="cloud-state"]')?.textContent === L.notConfigured, `cloud153 ${lang}: an unconfigured OAuth build says so in words`);
    const oauthButton = (card) => full.qa('button', card).find((b) => /Google|Yandex|Яндекс/.test(b.textContent) && !/token|токен/i.test(b.textContent) && !b.closest('details'));
    assert(!oauthButton(google) && !google.querySelector('[data-slot="storage-activate"]') && google.querySelector('a[href*="CLOUD.md"]')?.getAttribute('rel').includes('noopener'), `cloud153 ${lang}: unconfigured accounts show the setup guide and token path`);
    // the access-token path never depends on the OAuth configuration
    await full.click(google.querySelector('button[aria-controls="cloudConnection-google_drive"]')); await full.settle(3);
    let form = full.q('[data-slot="cloud-token"]');
    const input = () => full.q('#cloudToken-google_drive');
    assert(form && form.tagName === 'FORM' && input() && input().autocomplete === 'off' && input().maxLength === 4096 && !input().disabled && form.querySelector(`label[for="${input().id}"]`)?.textContent, `cloud153 ${lang}: advanced token form is a labelled, bounded, non-autofilled password field`);
    assert(form.closest('[role="dialog"]')?.getAttribute('aria-modal') === 'true' && google.querySelector('button[aria-controls]').getAttribute('aria-expanded')==='true', `cloud153 ${lang}: token action opens its own modal dialog inside the extension`);
    assert(cards.every(c=>c.querySelector('[data-slot="storage-mark"]')) && full.qa('[data-slot="storage-inspect"]').every(b=>b.querySelector('.ml-storage-option-mark > svg,.ml-storage-option-mark > img')), `cloud153 ${lang}: provider details and inspection buttons have local marks`);
    const connect = () => full.qa('button', form).find((b) => b.textContent === L.tokenBtn);
    assert(connect().disabled === true, `cloud153 ${lang}: Connect needs a value`);
    // WEB162: each provider's form links to its official token page and explains the steps in a popover; neither action touches the token, the worker or the destination
    {
      const T = lang === 'en'
        ? { get: 'Get token', clear: 'Clear and close', name: { google_drive: 'Google Drive', yandex_disk: 'Yandex Disk' }, head: { google_drive: 'Google access token', yandex_disk: 'Yandex OAuth token' } }
        : { get: 'Получить токен', clear: 'Очистить и закрыть', name: { google_drive: 'Google Drive', yandex_disk: 'Яндекс Диск' }, head: { google_drive: 'Токен доступа Google', yandex_disk: 'OAuth-токен Яндекса' } };
      const OFFICIAL = { google_drive: 'https://developers.google.com/oauthplayground/', yandex_disk: 'https://yandex.ru/dev/id/doc/ru/tokens/debug-token' };
      const calls = () => world.log.filter((m) => m.action === 'CLOUD_CONNECT_TOKEN' || m.action === 'CLOUD_SELECT');
      const HELP_SECRET = 'ya29.help-probe-token-9876543210';
      for (const [id, card] of [['google_drive', google], ['yandex_disk', yandex]]) {
        if (id === 'yandex_disk') await full.click(yandex.querySelector('button[aria-controls="cloudConnection-yandex_disk"]'));
        const f = full.q('[data-slot="cloud-token"]'), field = f.querySelector('input[type="password"]');
        const link = f.querySelector('a[data-slot="token-get"]'), how = f.querySelector('button[data-slot="token-how"]');
        const where = `cloud162 ${lang} ${id}`;
        assert(f.isConnected && link && how && link.textContent === T.get && link.getAttribute('href') === OFFICIAL[id] && link.target === '_blank' && link.rel === 'noopener noreferrer' && link.getAttribute('aria-label').includes(T.name[id]) && link.getAttribute('aria-label').startsWith(T.get), `${where}: Get token is a labelled external link to the fixed official page`);
        assert(link.previousElementSibling === f.querySelector(`label[for="${field.id}"]`) && link.nextElementSibling === how && how.tagName === 'BUTTON' && how.getAttribute('aria-label').includes(T.name[id]) && how.getAttribute('aria-expanded') === 'false', `${where}: the link and the help trigger sit next to the field label, the trigger names the provider`);
        await full.type(field, HELP_SECRET);
        link.addEventListener('click', (event) => event.preventDefault());
        await full.click(link);
        assert(field.value === HELP_SECRET && calls().length === 0 && !link.href.includes('help-probe') && !link.href.includes('?') && link.getAttribute('href') === OFFICIAL[id], `${where}: following the link neither submits nor changes the destination and the typed value stays out of the URL`);
        how.focus(); await full.click(how);
        const help = full.q('[data-slot="token-how-content"]');
        const other = id === 'google_drive' ? /oauth\.yandex\.ru|app_folder/ : /drive\.file|oauthplayground/i;
        const mine = id === 'google_drive' ? /https:\/\/www\.googleapis\.com\/auth\/drive\.file/ : /https:\/\/oauth\.yandex\.ru\/verification_code[\s\S]*cloud_api:disk\.app_folder|cloud_api:disk\.app_folder[\s\S]*https:\/\/oauth\.yandex\.ru\/verification_code/;
        assert(help && how.getAttribute('aria-expanded') === 'true' && help.getAttribute('role') === 'dialog' && help.textContent.includes(T.head[id]) && help.querySelectorAll('ol > li').length === 3 && mine.test(help.textContent) && !other.test(help.textContent), `${where}: the help popover opens with that provider's steps and none of the other's`);
        assert(!help.textContent.includes(HELP_SECRET) && !help.querySelector('a[href]') && field.value === HELP_SECRET && calls().length === 0 && f.isConnected, `${where}: the popover never contains the typed value and opening it does not connect`);
        await full.key(help, 'Escape');
        assert(!full.q('[data-slot="token-how-content"]') && how.getAttribute('aria-expanded') === 'false' && full.doc.activeElement === how && f.isConnected && field.value === HELP_SECRET && calls().length === 0, `${where}: Escape closes only the popover, returns focus to its trigger and keeps the form and value`);
        await full.click(full.qa('button', f).find((b) => b.textContent === T.clear));
        assert(!f.isConnected && calls().length === 0 && !full.doc.documentElement.innerHTML.includes(HELP_SECRET), `${where}: closing the dialog removes the field and nothing was sent`);
      }
    }
    await full.click(google.querySelector('button[aria-controls="cloudConnection-google_drive"]')); await full.settle(3);
    form = full.q('[data-slot="cloud-token"]');
    const SECRET = 'ya29.typed-secret-token-0123456789';
    await full.type(input(), 'AIza' + 'x'.repeat(35)); world.fail = 'CLOUD_TOKEN_API_KEY';
    await full.click(connect());
    const alert = full.q('[data-slot="cloud-error"]');
    assert(alert && alert.getAttribute('role') === 'alert' && alert.textContent.length > 20 && input().value.startsWith('AIza'), `cloud153 ${lang}: a rejected value shows a catalogue message and stays editable`);
    await full.type(input(), SECRET); world.fail = '';
    assert(!JSON.stringify(full.calls.messages).includes(SECRET) && !full.text().includes(SECRET), `cloud153 ${lang}: typing a token puts it in no state or text`);
    await full.click(connect());
    assert(world.log.filter((m) => m.token === SECRET).length === 1, `cloud153 ${lang}: the token was sent once to the worker`);
    assert(google.getAttribute('data-state') === 'connected' && google.textContent.includes(L.connected) && !input()?.value && !form.isConnected, `cloud153 ${lang}: success shows the account, clears the field and closes the form`);
    assert(!full.text().includes(SECRET) && !JSON.stringify(full.calls.localSets).includes(SECRET) && !full.doc.documentElement.innerHTML.includes(SECRET), `cloud153 ${lang}: the token appears nowhere on the page or in saved settings`);
    // using it for new saves is immediate and does not touch the Saving draft
    await full.click(full.q('[data-provider="google_drive"] [data-slot="storage-inspect"]'));
    await full.click(google.querySelector('[data-slot="storage-activate"]'));
    assert(world.backend === 'google_drive' && google.querySelector('[data-slot="cloud-in-use"]') && full.calls.localSets.length === 0, `cloud153 ${lang}: choosing the destination applies at once and writes no settings`);
    // disconnect keeps the preference but makes it unusable, with an explicit way back; nothing silently switches
    await full.click(full.qa('button', google).find((b) => L.off.test(b.textContent)));
    assert(world.backend === 'google_drive' && google.getAttribute('data-state') === 'not_configured', `cloud153 ${lang}: disconnect never changes the destination for the user`);
    const unusable = full.q('[data-slot="destination-unusable"]');
    assert(unusable && unusable.getAttribute('role') === 'status' && full.byText('button', new RegExp(L.pc), unusable), `cloud153 ${lang}: an unusable destination offers an explicit return to this PC`);
    await full.click(full.byText('button', new RegExp(L.pc), unusable));
    assert(world.backend === 'local' && !full.q('[data-slot="destination-unusable"]'), `cloud153 ${lang}: returning to this PC is explicit`);
    // OAuth sign-in on a configured provider and its busy state
    let release; world.gate = new Promise((r) => { release = r; });
    const yButton = oauthButton(yandex);
    assert(yButton && !yButton.disabled, `cloud153 ${lang}: a configured provider has an enabled sign-in button`);
    await full.click(yButton);
    assert(yButton.getAttribute('aria-busy') === 'true' && full.qa('input[type="password"]').every((i) => i.disabled), `cloud153 ${lang}: a running connection is announced as busy and the other fields wait`);
    const cancel=full.qa('button',yandex).find(b=>/Cancel connection|Отменить подключение/.test(b.textContent));
    assert(cancel && !cancel.disabled, `cloud155 ${lang}: a stalled connection offers a usable Cancel button`);
    await full.click(cancel);await full.settle(3);
    assert(world.log.some(m=>m.action==='CLOUD_CANCEL'&&m.provider==='yandex_disk')&&!cancel.isConnected, `cloud155 ${lang}: cancel sends the full-page action and releases local busy`);
    await full.U.act(async () => { release(); }); await full.settle(4);
    assert(yandex.getAttribute('data-state')==='disconnected', `cloud155 ${lang}: a cancelled late answer never changes the displayed account`);
    world.gate=null;await full.click(oauthButton(yandex));await full.settle(4);
    assert(yandex.getAttribute('data-state') === 'connected', `cloud153 ${lang}: sign-in completed`);
    await full.unmount();

    // Saving: the compact chooser, the scope note, the live example and the untouched draft
    const w2 = cloudWorld({ backend: 'yandex_disk', providers: { google_drive: { oauth: false, state: 'not_configured', method: '', label: '' }, yandex_disk: { oauth: true, state: 'connected', method: 'oauth', label: 'owner' } } });
    const s2 = { session: [], history: [], local: { uiLanguage: lang }, cloudRoute: w2.route };
    const saving = await page('full', s2, { hash: '#saving' });
    await saving.click(saving.q('[data-slot="saving-destination"] [data-slot="embed-help"]'));
    assert(saving.qa('[data-slot="saving-profile-choice"]').length===4 && saving.q('[data-slot="destination-scope"]')?.textContent.length > 30, `cloud153 ${lang}: Saving has the compact destination chooser and says what applies where`);
    await saving.key(saving.q('[data-slot="saving-destination"] [data-slot="embed-help"]'),'Escape');
    {
      const card = saving.q('[data-slot="saving-hierarchy"]'), mode = saving.q('[data-slot="destination-mode"]'), sub = saving.q('[data-slot="subfolder-row"]');
      assert(saving.qa('[data-slot="saving-destination"]').length === 1 && card.contains(mode) && card.contains(sub) && card.querySelector('#destinationLabel') && mode.getAttribute('data-pc-only') === 'true' && !sub.closest('[data-pc-only]') && !saving.q('#subfolderInput').disabled && [...mode.querySelectorAll('button')].every((b) => b.getAttribute('aria-pressed') !== null) && card.querySelector('[data-slot="destination-current"]').textContent.includes(lang === 'en' ? 'used when saving to this PC' : 'используется при сохранении на компьютер'), `reference202 ${lang}: base folder and editable subfolder stay in the hierarchy work area; only the PC folder choice is subordinate in a cloud profile`);
    }
    assert(saving.q('[data-slot="live-output"]')?.textContent.includes(lang === 'en' ? 'Yandex Disk' : 'Яндекс Диск') || saving.q('#folderPreviewPath')?.textContent.includes(lang === 'en' ? 'Yandex Disk' : 'Яндекс Диск') || saving.text().includes(lang === 'en' ? 'Yandex Disk · app folder' : 'Яндекс Диск · папка приложения'), `cloud153 ${lang}: the unified live example names the chosen root, not Downloads`);
    await saving.type(saving.q('#subfolderInput'), 'DraftFolder');
    const wasDirty = saving.settings.store.getState().dirty;
    w2.backend = 'local'; for (const l of s2.changeListeners || []) l({ saveBackend: { newValue: 'local' } }, 'local'); await saving.settle(6);
    // UX158: the destination choice selects the profile being edited. The Yandex draft is not the PC profile: the PC form shows the PC subfolder, the draft stays unsaved, and nothing is written
    assert(wasDirty && saving.q('#subfolderInput').value === 'SavedImages' && saving.settings.store.getState().dirty && saving.settings.store.getState().dirtyProfiles.join() === 'yandex_disk' && saving.q('[data-slot="saving-profile"]')?.textContent.includes(lang === 'en' ? 'This PC' : 'Этот компьютер') && saving.calls.localSets.length === 0, `cloud153 ${lang}: changing the destination shows that profile, keeps the other profile's unsaved draft and writes nothing`);
    assert(!saving.q('[data-slot="destination-mode"]').hasAttribute('data-pc-only') && !saving.q('[data-slot="saving-destination"] [data-slot="destination-mode"][data-pc-only]'), `ux158 ${lang}: choosing this PC makes its folder controls prominent again`);
    w2.backend = 'yandex_disk'; for (const l of s2.changeListeners || []) l({ saveBackend: { newValue: 'yandex_disk' } }, 'local'); await saving.settle(6);
    assert(saving.q('#subfolderInput').value === 'DraftFolder' && saving.settings.store.getState().profile === 'yandex_disk' && saving.settings.store.getState().dirty && saving.calls.localSets.length === 0, `ux158 ${lang}: returning to the destination restores its unsaved draft`);
    await saving.unmount();

    // Toolbar popup: compact immediate chooser; an unusable choice is explained there too
    const w3 = cloudWorld({ backend: 'google_drive', providers: { google_drive: { oauth: true, state: 'reconnect', method: 'oauth', label: 'x' }, yandex_disk: { oauth: true, state: 'disconnected', method: '', label: '' } } });
    const quick = await page('quick', { session: [], history: [], local: { uiLanguage: lang }, cloudRoute: w3.route });
    assert(quick.q('[data-slot="quick-destination"] #quickDestination') && quick.q('label[for="quickDestination"]')?.textContent, `cloud153 ${lang}: the toolbar popup has a labelled quick destination chooser`);
    const warn = quick.q('[data-slot="destination-unusable"]');
    assert(warn && quick.byText('button', new RegExp(L.pc), warn), `cloud153 ${lang}: the popup explains an unusable destination and offers a way back`);
    await quick.click(quick.qa('button', warn).find((b) => !new RegExp(L.pc).test(b.textContent)));
    assert(quick.calls.tabsCreate.at(-1)?.endsWith('popup/popup.html#storage'), `cloud153 ${lang}: Manage storage opens the Storage section`);
    await quick.unmount();

    // CLOUD166: persistent account capacity. One compact block under the section navigation on EVERY section (outside the tab content), 1024-based units pinned as literals,
    // Storage without any quota copy, an explicit click-only Yandex consent, and the popup's single cached line.
    {
      const GIB = 1024 ** 3, TIB = 1024 ** 4;
      const unit = lang === 'ru' ? 'ГБ' : 'GB';
      const flat = (s) => s.replace(/[  ]/g, ' ').replace(/\s+/g, ' ').trim();
      const free = lang === 'ru' ? `Свободно 12 ${unit} из 16 ${unit}` : `Free 12 ${unit} of 16 ${unit}`;
      const words = lang === 'ru'
        ? { missing: 'Свободное место ещё не проверялось', denied: 'Этот доступ не позволяет узнать свободное место', unavailable: 'Свободное место временно недоступно', unknown: 'Не удалось прочитать свободное место', unlimited: 'Лимит хранилища не указан', stale: 'Данные могли устареть', refresh: 'Обновить свободное место: Google Drive', hint: 'Объём всего аккаунта', units: 'шагами по 1024', title: 'Место в облаке', allow: 'Разрешить сведения о хранилище', again: 'Узнать свободное место по-прежнему нельзя', about: 'О месте в облаке и единицах', exact: 'Свободно 12 884 901 888 Б из 17 179 869 184 Б', reconnect: 'Нужно подключить заново' }
        : { missing: 'Free space not checked yet', denied: 'This access does not allow reading free space', unavailable: 'Free space is temporarily unavailable', unknown: 'Free space could not be read', unlimited: 'No storage limit reported', stale: 'May be out of date', refresh: 'Refresh free space of Google Drive', hint: 'Account-wide storage', units: 'steps of 1024', title: 'Cloud space', allow: 'Allow storage information', again: 'Still not allowed to read free space', about: 'About cloud space and its units', exact: 'Free 12,884,901,888 B of 17,179,869,184 B', reconnect: 'Reconnect needed' };
      const now = Date.now(), old = now - 301000;
      const fullPage = async (world, hash) => { const p = await page('full', { session: [], history: [], local: { uiLanguage: lang }, cloudRoute: world.route }, { hash }); await p.settle(6); const toggle=p.q('[data-slot="capacity-toggle"]'); if(toggle)await p.click(toggle); return p; };
      const reads = (w) => w.log.filter((m) => m.action === 'CLOUD_CAPACITY_REFRESH');
      const summaries = (p) => p.qa('[data-slot="cloud-capacity-summary"]');
      const row = (p, id) => p.q(`[data-slot="cloud-capacity"][data-provider="${id}"]`);
      const world = (g1, y1, over = {}) => cloudWorld({ backend: 'google_drive', capacityNext: {}, providers: { google_drive: { oauth: true, state: 'connected', method: 'oauth', label: 'owner@example.test', ...(g1 ? { capacity: g1 } : {}) }, yandex_disk: { oauth: true, state: 'connected', method: 'token', label: 'owner', ...(y1 ? { capacity: y1 } : {}) } }, ...over });
      const w4 = world({ state: 'ok', at: now, used: 4 * GIB, total: 16 * GIB }, undefined, { capacityNext: { yandex_disk: { state: 'denied' } } });
      const st = await fullPage(w4, '#storage');
      const sum = summaries(st)[0], side = st.q('[data-slot="app-sidebar"]'), host = st.q('[data-slot="sidebar-volume"]');
      assert(summaries(st).length === 1 && side.contains(sum) && !sum.closest('[role="tabpanel"]') && sum.previousElementSibling === host && host.parentElement.previousElementSibling === st.q('[data-slot="app-nav"]') && st.q('#cloudCapacityPanelTitle')?.textContent === words.title, `cloud166 ${lang}: exactly one capacity block sits in the sidebar below the navigation and the saved volume, outside every tab panel`);
      const storage = st.q('[data-slot="storage"]');
      assert(storage.querySelectorAll('[data-slot="cloud-card"]').length === 4 && storage.querySelector('[data-slot="storage-quotas"] [role="meter"]') && !storage.querySelector('[data-slot="cloud-card"] [role="meter"]'), `cloud166 ${lang}: Storage places account meters in the quota panel, separate from the destination inspector`);
      { const ids = st.qa('[id]').map((e) => e.id); assert(new Set(ids).size === ids.length && st.qa('#cloudCapacity-google_drive').length === 1 && st.qa('#cloudCapacityTitle').length === 1, `cloud166 ${lang}: ids stay unique with the summary on the page`); }
      const g = row(st, 'google_drive'), y = row(st, 'yandex_disk');
      assert(flat(g.textContent).includes(free) && g.getAttribute('data-state') === 'ok' && g.querySelector('[data-slot="storage-mark"][data-provider="google_drive"]') && y.querySelector('[data-slot="storage-mark"][data-provider="yandex_disk"]') && st.q('[data-slot="capacity-panel"]').querySelectorAll('[data-slot="cloud-capacity"]').length === 2, `cloud166 ${lang}: two compact rows with the existing provider marks; Google reads "${free}" (4 of 16 GiB)`);
      const line = g.querySelector('[role="status"]');
      assert(flat(line.title).includes(words.exact) && flat(line.title).includes(words.units) && line.className.includes('tabular-nums'), `cloud166 ${lang}: the figures carry a tooltip with the exact byte counts and the 1024 convention, in tabular numerals`);
      const meter = g.querySelector('[role="meter"]');
      assert(meter && meter.getAttribute('aria-valuemin') === '0' && meter.getAttribute('aria-valuemax') === '100' && meter.getAttribute('aria-valuenow') === '25' && flat(meter.getAttribute('aria-valuetext')).includes(`4 ${unit}`) && flat(meter.getAttribute('aria-valuetext')).includes(`16 ${unit}`) && meter.className.includes('h-1.5') && g.querySelector('#' + meter.getAttribute('aria-labelledby'))?.textContent.includes(free.slice(0, 6)), `cloud166 ${lang}: the used-space meter is thin, named and numeric (25%, 4 of 16)`);
      assert(meter.firstElementChild.style.width === '25%' && !/transition|animate/.test(meter.firstElementChild.className), `cloud166 ${lang}: the fill shows the used share without motion`);
      const refresh = g.querySelector('button[data-slot="capacity-refresh"]');
      assert(refresh && refresh.type === 'button' && refresh.getAttribute('aria-label') === words.refresh && refresh.title === words.refresh && !refresh.disabled && refresh.querySelector('svg[aria-hidden="true"]') && !refresh.textContent.trim(), `cloud166 ${lang}: the small refresh is a labelled icon button`);
      assert(reads(w4).length === 1 && reads(w4)[0].provider === 'yandex_disk' && reads(w4)[0].force === false, `cloud166 ${lang}: entering the page reads only the missing number, unforced; the fresh one is left alone`);
      assert(y.getAttribute('data-state') === 'denied' && y.textContent.includes(words.denied) && !y.querySelector('[role="meter"]') && st.q('[data-slot="cloud-card"][data-provider="yandex_disk"]').getAttribute('data-state') === 'connected', `cloud166 ${lang}: a denied read is stated in words with no meter and the account stays connected`);
      // the about popover: unit convention, the account-wide hint and exact amounts for every figure shown
      await st.click(st.q('button[data-slot="capacity-about"]'));
      const about = st.q('[data-slot="capacity-about-content"]');
      assert(about && st.q('button[data-slot="capacity-about"]').getAttribute('aria-label') === words.about && flat(about.textContent).includes(words.units) && flat(about.textContent).includes(words.hint) && flat(about.querySelector('[data-slot="capacity-exact"]')?.textContent || '').includes(words.exact), `cloud166 ${lang}: the explanation names the 1024 steps, the account-wide scope and the exact byte counts`);
      await st.key(about, 'Escape');
      // no request and no remount per section: the same node survives a tour of every tab, and the volume card stays visible on all of them
      const before = reads(w4).length;
      let stable = true, volumeShown = true;
      for (const name of ['history', 'downloads', 'saving', 'notifications', 'embed', 'updates', 'debug', 'storage']) {
        if(name==='storage'){
          await st.mousedown(st.q('[role="tab"][data-section="saving"]'));
          await st.click(st.q('[data-slot="settings-view-choice"][data-section="storage"]'));
        }else await st.mousedown(st.q(`[role="tab"][data-section="${name}"]`));
        await st.settle(3);
        stable = stable && summaries(st).length === 1 && summaries(st)[0] === sum && row(st, 'google_drive') === g;
        volumeShown = volumeShown && host.hidden === false && host.childElementCount > 0;
      }
      assert(stable && reads(w4).length === before, `cloud166 ${lang}: switching through all eight sections keeps the very same block and sends no request`);
      assert(volumeShown, `cloud166 ${lang}: the saved-volume card is drawn on every section`);
      // manual refresh: forced, its own busy flag; destinations, Disconnect and the other row stay usable; the answer replaces the number
      let open; w4.capacityGate = new Promise((r) => { open = r; });
      w4.capacityNext = { google_drive: { state: 'ok', used: 6 * GIB, total: 16 * GIB } };
      await st.click(g.querySelector('button[data-slot="capacity-refresh"]'));
      const busy = g.querySelector('button[data-slot="capacity-refresh"]');
      assert(reads(w4).length === before + 1 && reads(w4).at(-1).force === true && reads(w4).at(-1).provider === 'google_drive' && busy.disabled && busy.getAttribute('aria-busy') === 'true' && !y.querySelector('button[data-slot="capacity-refresh"]').disabled, `cloud166 ${lang}: refresh forces one read and shows only its own busy state`);
      assert(st.q('#storageDetail-yandex_disk [data-slot="storage-activate"]')?.disabled===false && st.q('#storageDetail-local [data-slot="storage-activate"]')?.disabled===false && ![...st.qa('[data-slot="cloud-card"] button')].some((b) => b.disabled && /Disconnect|Отключить/.test(b.textContent)), `cloud166 ${lang}: destinations and Disconnect are not disabled while capacity is read`);
      open(); await st.settle(6);
      assert(flat(row(st, 'google_drive').textContent).includes(`${lang === 'ru' ? 'Свободно' : 'Free'} 10 ${unit}`) && !row(st, 'google_drive').querySelector('button[data-slot="capacity-refresh"]').disabled, `cloud166 ${lang}: the new number lands (16 - 6 = 10 GB) and the button is released`);
      // the explicit Yandex consent: nothing before the click, then one CONNECT with the narrow flag, one automatic read, the rights still denied are said so
      const allow = row(st, 'yandex_disk').querySelector('button[data-slot="capacity-allow"]');
      assert(allow && allow.type === 'button' && flat(allow.textContent) === (lang==='ru'?'Разрешить':'Allow') && allow.getAttribute('aria-label') === words.allow && !allow.disabled && !w4.log.some((m) => m.action === 'CLOUD_CONNECT'), `cloud166 ${lang}: the denied Yandex row offers "${words.allow}" and has opened nothing`);
      await st.click(row(st, 'yandex_disk').querySelector('button[data-slot="capacity-allow-how"]'));
      const help = st.q('[data-slot="capacity-allow-content"]');
      assert(help && help.querySelectorAll('ol li').length === 3 && /cloud_api:disk\.info/.test(help.textContent) && /cloud_api:disk\.app_folder/.test(help.textContent) && help.querySelector('a[data-slot="capacity-info-settings"]')?.getAttribute('href') === 'https://oauth.yandex.ru/' && help.querySelector('a[data-slot="capacity-info-docs"]')?.getAttribute('href') === 'https://yandex.com/dev/disk-api/doc/en/concepts/quickstart' && [...help.querySelectorAll('a')].every((a) => a.target === '_blank' && a.rel.includes('noopener')) && w4.log.filter((m) => m.action === 'CLOUD_CONNECT').length === 0, `cloud166 ${lang}: the setup help gives the three steps and the official settings and documentation links; reading it connects nothing`);
      await st.key(help, 'Escape');
      const readsBeforeAllow = reads(w4).length;
      w4.capacityNext = { yandex_disk: { state: 'denied' } };
      await st.click(row(st, 'yandex_disk').querySelector('button[data-slot="capacity-allow"]')); await st.settle(8);
      const connects = w4.log.filter((m) => m.action === 'CLOUD_CONNECT');
      assert(connects.length === 1 && connects[0].provider === 'yandex_disk' && connects[0].info === true && Object.keys(connects[0]).sort().join() === 'action,info,provider', `cloud166 ${lang}: the click sends exactly one CLOUD_CONNECT with only the narrow info flag`);
      assert(reads(w4).length === readsBeforeAllow + 1 && reads(w4).at(-1).provider === 'yandex_disk' && reads(w4).at(-1).force === false, `cloud166 ${lang}: after the consent the number is read once without another click`);
      assert(flat(row(st, 'yandex_disk').textContent).includes(words.again) && st.q('[data-slot="cloud-card"][data-provider="yandex_disk"]').getAttribute('data-state') === 'connected' && w4.backend === 'google_drive', `cloud166 ${lang}: rights still denied are said so; the account, the other cloud and the destination are untouched`);
      assert(!JSON.stringify(st.calls.localSets).includes('capacity') && !JSON.stringify(st.calls.localSets).includes('disk.info') && !st.text().includes('LEAK') && !st.doc.documentElement.innerHTML.includes('"used"'), `cloud166 ${lang}: no capacity or consent text in storage writes or markup data`);
      await st.unmount();

      // direct links: every section shows the same single block and the volume card; the other sections do not read more than once on entry
      if (lang === 'en') {
        for (const name of ['history', 'downloads', 'storage', 'saving', 'notifications', 'embed', 'updates', 'debug']) {
          const wd = world({ state: 'ok', at: now, used: 4 * GIB, total: 16 * GIB }, { state: 'ok', at: now, used: 1 * GIB, total: 10 * GIB });
          const p = await fullPage(wd, '#' + name);
          const hostD = p.q('[data-slot="sidebar-volume"]');
          assert(summaries(p).length === 1 && p.q('[data-slot="app-sidebar"]').contains(summaries(p)[0]) && !summaries(p)[0].closest('[role="tabpanel"]') && p.qa('[data-slot="cloud-capacity"]').length === 2 && hostD.hidden === false && hostD.childElementCount > 0 && p.q('[data-section="' + name + '"]').getAttribute('aria-selected') === 'true' && reads(wd).length === 0, `cloud166 en: the direct link #${name} shows the one capacity block and the saved volume, and fresh numbers cost no read`);
          await p.unmount();
        }
      }

      // UI204: one shared card, compact disclosure, no second vertical sidebar scroller.
      {
        const wr = world({ state: 'ok', at: now, used: 4 * GIB, total: 16 * GIB }, { state: 'ok', at: now, used: 1 * GIB, total: 10 * GIB });
        const p = await fullPage(wr, '#debug');
        const block=summaries(p)[0],card=p.q('[data-slot="sidebar-summary"]'),sidebar=p.q('[data-slot="app-sidebar"]'),toggle=p.q('[data-slot="capacity-toggle"]');
        assert(card.contains(block) && card.contains(p.q('[data-slot="sidebar-volume"]')) && card.className.includes('ml-surface') && !p.q('[data-slot="sidebar-volume"] [data-slot="local-volume"]').className.includes('ml-surface') && !block.className.includes('ml-surface') && !/overflow-y|max-h/.test(sidebar.className), 'ui204 '+lang+': saved volume and clouds share one surface; sidebar has no nested vertical scroller');
        assert(toggle.textContent.includes(words.title) && toggle.querySelectorAll('[data-slot="storage-mark"]').length===2 && toggle.getAttribute('aria-expanded')==='true', 'ui204 '+lang+': the compact trigger names Cloud space and shows the connected provider marks');
        await p.key(p.q('[data-slot="capacity-panel"]'),'Escape');
        assert(!p.q('[data-slot="capacity-panel"]') && !row(p,'google_drive') && p.doc.activeElement===toggle && !reads(wr).length, 'ui204 '+lang+': Escape hides detailed quotas, returns focus, and makes no request');
        await p.click(toggle);
        assert(p.qa('[data-slot="cloud-capacity"]').length===2 && !reads(wr).length && !wr.log.some(m=>['CLOUD_CONNECT','CLOUD_SELECT'].includes(m.action)), 'ui204 '+lang+': reopening preserves cached quotas and never connects or changes destination');
        assert(card.previousElementSibling===p.q('[data-slot="app-nav"]') && sidebar.contains(card), 'ui204 '+lang+': the one summary stays directly below navigation');
        await p.unmount();
      }

      // states: over limit clamps to 0 and a full meter; stale / unlimited / unknown / unavailable are words, never a number; a reconnect-needed or disconnected account shows no number
      const w5 = world({ state: 'ok', at: old, used: 20 * GIB, total: 16 * GIB, failed: 'unavailable' }, { state: 'unlimited', at: now });
      const s5 = await fullPage(w5, '#storage');
      const a5 = row(s5, 'google_drive');
      assert(a5.getAttribute('data-state') === 'stale' && flat(a5.textContent).includes(lang === 'ru' ? 'Свободно 0 Б из 16 ГБ' : 'Free 0 B of 16 GB') && !/-/.test(a5.querySelector('[role="status"]').textContent) && a5.querySelector('[role="meter"]').firstElementChild.style.width === '100%' && a5.querySelector('[role="meter"]').firstElementChild.className.includes('bg-danger') && a5.querySelector('[role="meter"]').getAttribute('aria-valuenow') === '100', `cloud166 ${lang}: over the limit shows 0 free and a full meter, never negative`);
      assert(a5.textContent.includes(lang === 'ru' ? 'Последняя проверка не удалась' : 'Last check failed') && reads(w5).some((m) => m.provider === 'google_drive' && m.force === false), `cloud166 ${lang}: a stale number is re-read on entry and a failed re-check is stated`);
      const u5 = row(s5, 'yandex_disk');
      assert(u5.getAttribute('data-state') === 'unlimited' && u5.textContent.includes(words.unlimited) && !u5.querySelector('[role="meter"]') && !/\d\s?(GB|ГБ)/.test(u5.textContent) && !u5.querySelector('[data-slot="capacity-allow"]'), `cloud166 ${lang}: no limit reported is its own state, not zero and not a meter`);
      await s5.unmount();
      for (const [cap, key] of [[{ state: 'unknown', at: now }, 'unknown'], [{ state: 'unavailable', at: now }, 'unavailable']]) {
        const w6 = world(cap, undefined), s6 = await fullPage(w6, '#updates');
        const a6 = row(s6, 'google_drive');
        assert(a6.getAttribute('data-state') === key && a6.textContent.includes(words[key]) && !a6.querySelector('[role="meter"]') && !/\d\s?(GB|ГБ)/.test(a6.textContent), `cloud166 ${lang}: ${key} says so and shows no number`);
        assert(row(s6, 'yandex_disk')?.textContent.includes(words.missing) || w6.log.some((m) => m.provider === 'yandex_disk' && m.action === 'CLOUD_CAPACITY_REFRESH'), `cloud166 ${lang}: a missing number is "not checked yet" while it is being read`);
        await s6.unmount();
      }
      {
        const w0 = world({ state: 'ok', at: now, used: 0, total: 0 }, undefined);
        const s0 = await fullPage(w0, '#saving');
        const m0 = s0.q('[data-provider="google_drive"] [role="meter"]');
        assert(m0 && Number(m0.getAttribute('aria-valuemax')) > Number(m0.getAttribute('aria-valuemin')) && m0.getAttribute('aria-valuenow') === '0' && m0.firstElementChild.style.width === '0%', `cloud166 ${lang}: zero reported usage and limit leave the meter empty within a valid accessible range`);
        await s0.unmount();
      }
      {
        // 5 TiB Google plan: the owner's literal case ("5 TB", not 5.5 TB), and 17.37 GiB less reads ~4.98 TB
        const total = 5497558138880, used = Math.round(17.37 * GIB), tb = lang === 'ru' ? 'ТБ' : 'TB', dec = lang === 'ru' ? ',' : '.';
        const wt = world({ state: 'ok', at: now, used, total }, { state: 'ok', at: now, used: 0, total });
        const sT = await fullPage(wt, '#history');
        const gT = flat(row(sT, 'google_drive').querySelector('[role="status"]').textContent), yT = flat(row(sT, 'yandex_disk').querySelector('[role="status"]').textContent);
        assert(gT === (lang === 'ru' ? `Свободно 4${dec}98 ${tb} из 5 ${tb}` : `Free 4${dec}98 ${tb} of 5 ${tb}`) && yT === (lang === 'ru' ? `Свободно 5 ${tb} из 5 ${tb}` : `Free 5 ${tb} of 5 ${tb}`) && !/5[.,]5/.test(gT + yT), `cloud166 ${lang}: 5497558138880 bytes reads 5 ${tb} and the owner's account reads 4${dec}98 ${tb} free of 5 ${tb} (not 5${dec}5)`);
        assert(row(sT, 'google_drive').querySelector('[role="meter"]').getAttribute('aria-valuenow') === '0' && flat(row(sT, 'google_drive').querySelector('[role="meter"]').getAttribute('aria-valuetext')) === (lang === 'ru' ? `Занято 17${dec}37 ГБ из 5 ТБ` : `Used 17${dec}37 GB of 5 TB`), `cloud166 ${lang}: used 17.37 GB is shown as such, distinct from free`);
        const tiny=row(sT,'google_drive').querySelector('[role="meter"]');
        assert(tiny.className.includes('ml-track') && parseFloat(tiny.firstElementChild.style.width)>0 && parseFloat(tiny.firstElementChild.style.width)<1 && tiny.firstElementChild.style.minWidth==='2px', 'ui204 '+lang+': a nonzero sub-percent usage keeps a visible mark and the theme track, without rounding its fill to zero');
        await sT.unmount();
      }
      {
        // accounts that are not connected show no number; a disconnect that arrives later removes the row (no stale number survives)
        const none = world(undefined, undefined, { providers: { google_drive: { oauth: true, state: 'disconnected', method: '', label: '' }, yandex_disk: { oauth: true, state: 'reconnect', method: 'token', label: 'p', capacity: { state: 'ok', at: now, used: 1, total: 2 } } } });
        const s7 = await fullPage(none, '#embed');
        assert(row(s7, 'yandex_disk')?.getAttribute('data-state') === 'reconnect' && flat(row(s7, 'yandex_disk').textContent).includes(words.reconnect) && !row(s7, 'google_drive') && !s7.q('[role="meter"]') && !s7.q('button[data-slot="capacity-refresh"]') && !reads(none).length, `cloud166 ${lang}: a reconnect-needed account shows its state, never a number; a disconnected one is not listed; no read happens`);
        await s7.unmount();
        const nothing = cloudWorld({ providers: { google_drive: { oauth: true, state: 'disconnected', method: '', label: '' }, yandex_disk: { oauth: true, state: 'disconnected', method: '', label: '' } } });
        const s8 = await fullPage(nothing, '#debug');
        assert(!summaries(s8).length && !nothing.log.some((m) => m.action === 'CLOUD_CAPACITY_REFRESH'), `cloud166 ${lang}: with no connected cloud the block is absent and nothing is read`);
        await s8.unmount();
        const live = world({ state: 'ok', at: now, used: 4 * GIB, total: 16 * GIB }, { state: 'ok', at: now, used: 1 * GIB, total: 10 * GIB });
        const s9 = await fullPage(live, '#saving');
        assert(flat(row(s9, 'google_drive').textContent).includes(free), `cloud166 ${lang}: (setup) the number is shown while the account is connected`);
        Object.assign(live.providers.google_drive, { state: 'disconnected', method: '', label: '' }); delete live.providers.google_drive.capacity;
        await emitPostChange(s9,{action:'CLOUD_CHANGED'}); await s9.settle(8);
        assert(!row(s9, 'google_drive') && !s9.text().includes('16 ' + unit) && !!row(s9, 'yandex_disk'), `cloud166 ${lang}: disconnecting removes that row and its number at once; the other account stays`);
        await s9.unmount();
      }

      {
        const noEmail=cloudWorld({providers:{yandex_disk:{oauth:true,state:'connected',method:'oauth',label:''}}});
        const pEmail=await page('full',{session:[],history:[],local:{uiLanguage:lang},cloudRoute:noEmail.route},{hash:'#storage'});await pEmail.settle(6);
        const yEmail=pEmail.q('[data-slot="cloud-card"][data-provider="yandex_disk"]');
        assert(yEmail && yEmail.textContent.includes(lang==='ru'?'Email недоступен':'Email unavailable') && yEmail.getAttribute('data-state')==='connected','cloud166 '+lang+': missing email is stated without inventing an address or disconnecting the account');
        await pEmail.unmount();
      }
      // Popup shows fresh cache immediately; only the selected disk is checked when it has no fresh result.
      const popup = async (backend, g1, y1, capacity = {}) => {
        const w = cloudWorld({ backend, providers: { google_drive: { oauth: true, state: 'connected', method: 'oauth', label: 'o', ...(g1 ? { capacity: g1 } : {}) }, yandex_disk: { oauth: true, state: 'connected', method: 'token', label: 'p', ...(y1 ? { capacity: y1 } : {}) } }, ...capacity });
        const p = await page('quick', { session: [], history: [], local: { uiLanguage: lang }, cloudRoute: w.route }); await p.settle(6);
        return { p, w, line: p.q('[data-slot="destination-capacity"]') };
      };
      let q = await popup('google_drive', { state: 'ok', at: now, used: 4 * GIB, total: 16 * GIB }, { state: 'ok', at: now, used: 1 * GIB, total: 10 * GIB });
      assert(flat(q.line?.textContent || '') === free && q.line.querySelector('strong') && q.p.q('[role="meter"]')?.getAttribute('aria-valuenow')==='25' && q.p.q('[data-slot="quick-quota"]')?.dataset.tone==='ok' && !q.p.q('[data-slot="cloud-capacity"]') && !q.p.q('[data-slot="cloud-capacity-summary"]') && !q.p.q('[data-slot="capacity-refresh"]') && q.p.qa('[data-slot="destination-capacity"]').length === 1 && !q.w.log.some((m) => m.action === 'CLOUD_CAPACITY_REFRESH'), `popup92 ${lang}: selected cached quota preserves "${free}" with two-tone text and an accurate meter, without another provider or read`);
      {
      const status=q.p.q('[data-slot="quick-route-status"]'),meter=status.querySelector('[role="meter"]');
      assert(meter&&status.querySelector('[data-slot="quick-quota-used"]').textContent===(lang==='ru'?'Занято 4\u00a0ГБ':'Used 4\u00a0GB'),'Popup labels the used volume');
      assert(!q.p.q('[data-slot="quick-route"] > [data-slot="segmented-indicator"], [data-slot="queue-type-filter"] > [data-slot="segmented-indicator"]') && q.p.q('[data-slot="destination-select"][data-active="true"]'),`popup94 ${lang}: route and media controls highlight selected buttons without waiting for a geometry measurement`);
      let finishRoute;q.w.gate=new Promise(resolve=>{finishRoute=resolve});
      await q.p.click(q.p.q('[data-slot="route-local"]'));
      assert(q.w.backend==='google_drive' && q.p.q('[data-slot="route-busy"]')?.parentElement===q.p.q('[data-slot="quick-route"]') && q.p.q('[data-slot="destination-select"]').getAttribute('aria-busy')==='true' && q.p.qa('[data-slot="quick-route"] > button').every(button=>button.disabled) && status.querySelector('[role="meter"]')===meter,`popup94 ${lang}: a pending route keeps the confirmed destination/quota, exposes its busy glyph and blocks duplicate selection`);
      await q.p.U.act(async()=>finishRoute());q.w.gate=null;await q.p.settle(8);
      assert(q.w.backend==='local' && q.w.log.filter(m=>m.action==='CLOUD_SELECT').length===1 && status.children.length===1 && status.firstElementChild.dataset.slot==='quick-local-route' && !meter.isConnected,`popup94 ${lang}: selecting PC replaces the quota in the same slot without leaving an exiting panel`);
      Object.assign(q.w.providers.google_drive.capacity,{used:8*GIB});q.w.backend='google_drive';
      await emitPostChange(q.p,{action:'CLOUD_CHANGED'});await q.p.settle(8);
      assert(status.children.length===1 && status.querySelector('[role="meter"]')?.getAttribute('aria-valuenow')==='50' && !q.w.log.some(m=>m.action==='CLOUD_CAPACITY_REFRESH'),`popup94 ${lang}: returning to the quota slot presents current cache data without a provider request`);
      q.p.state.jobs=[{id:'job-filter-feedback',op:'op-filter-feedback',filename:'saved.jpg',site:'x',state:'complete',received:1024,total:1024,createdAt:now}];
      await q.p.U.act(async()=>{for(const listener of q.p.state.msgListeners)listener({action:'DOWNLOADS_CHANGED'})});await q.p.settle(4);
      let queueAnimations=0;
      const filterButtons=q.p.qa('[data-slot="queue-type-filter"] > button');
      const row=q.p.q('[data-job="job-filter-feedback"]');
      q.p.q('#quickMain').animate=()=>{queueAnimations++;return {cancel(){}}};
      const pointerFilter=async index=>{await q.p.U.act(async()=>filterButtons[index].dispatchEvent(new q.p.win.MouseEvent('click',{bubbles:true,detail:1})));await q.p.settle(2)};
      await pointerFilter(1);await pointerFilter(2);
      assert(filterButtons[2].getAttribute('aria-pressed')==='true' && row.closest('[data-filtered][aria-hidden="true"]') && queueAnimations===0,`popup94 ${lang}: rapid pointer choices hide nonmatching rows without animating the scrollport`);
      await q.p.click(filterButtons[0]);
      assert(filterButtons[0].getAttribute('aria-pressed')==='true' && q.p.q('[data-job="job-filter-feedback"]')===row && !row.closest('[data-filtered]') && queueAnimations===0,`popup94 ${lang}: keyboard-style activation restores the same row without animating the scrollport`);
      }
      await q.p.unmount();
      q = await popup('yandex_disk', { state: 'ok', at: now, used: 4 * GIB, total: 16 * GIB }, { state: 'ok', at: now, used: 1 * GIB, total: 10 * GIB });
      assert(flat(q.line?.textContent || '') === (lang === 'ru' ? `Свободно 9 ${unit} из 10 ${unit}` : `Free 9 ${unit} of 10 ${unit}`), `cloud166 ${lang}: switching the destination switches the number (9 of 10 GB)`); await q.p.unmount();
      q = await popup('google_drive', { state: 'ok', at: now, used: 17 * GIB, total: 5 * TIB }, undefined);
      assert(flat(q.line?.textContent || '') === (lang === 'ru' ? 'Свободно 4,98 ТБ из 5 ТБ' : 'Free 4.98 TB of 5 TB'), `cloud166 ${lang}: the popup uses the same 1024 units: 4.98 TB of 5 TB`); await q.p.unmount();
      for (const [used,total,tone] of [[0,100,'ok'],[.4,100,'ok'],[80,100,'warning'],[94,100,'warning'],[95,100,'critical'],[100,100,'critical']]) {
        q=await popup('google_drive',{state:'ok',at:now,used:Math.round(used*10),total:total*10},undefined);
        const meter=q.p.q('[data-slot="quick-quota-meter"]'),fill=meter?.firstElementChild;
        assert(q.p.q('[data-slot="quick-quota"]')?.dataset.tone===tone && Number(meter?.getAttribute('aria-valuenow'))===used && fill?.style.transform===(used>0?'scaleX(max('+used/100+', var(--quota-min-scale)))':'scaleX(0)') && !q.w.log.some(m=>m.action==='CLOUD_CAPACITY_REFRESH'),`popup92 ${lang}: ${used}% has ${tone} status and exact accessible proportion; the tiny nonzero marker never invents usage at zero`);
        await q.p.unmount();
      }
      for (const [backend, g1, y1, why] of [['google_drive', { state: 'ok', at: old, used: 4 * GIB, total: 16 * GIB }, undefined, 'a stale number'], ['google_drive', undefined, { state: 'ok', at: now, used: 1, total: 2 }, 'a missing number'], ['google_drive', { state: 'unlimited', at: now }, undefined, 'unlimited'], ['google_drive', { state: 'denied', at: now }, undefined, 'denied'], ['google_drive', { state: 'unavailable', at: now }, undefined, 'a failure'], ['local', { state: 'ok', at: now, used: 4 * GIB, total: 16 * GIB }, { state: 'ok', at: now, used: 1 * GIB, total: 10 * GIB }, 'this PC']]) {
        q = await popup(backend, g1, y1);
        const checked=q.w.log.filter(m=>m.action==='CLOUD_CAPACITY_REFRESH');
        const stale=backend==='google_drive' && g1?.at===old;
        assert(!!q.line===stale && !!q.p.q('[role="meter"]')===stale && !!q.p.q('[data-slot="destination-capacity-status"]')===(backend!=='local'&&!stale) && checked.length===(!g1 || stale?1:0) && checked.every(m=>m.provider==='google_drive' && m.force===false), `cloud166 ${lang}: ${why} keeps only real figures and never refreshes an unrelated disk`);
        if(stale) assert(flat(q.line.textContent)===free && q.p.q('[data-slot="quick-quota-warning"]'), `popup quota ${lang}: show the shared last known number with a stale warning`);
        await q.p.unmount();
      }
      let releaseQuota;
      q=await popup('google_drive', undefined, undefined, {capacityGate:new Promise(resolve=>{releaseQuota=resolve}),capacityNext:{google_drive:{state:'ok',used:4*GIB,total:16*GIB}}});
      assert(q.p.q('[data-slot="destination-capacity-status"]')?.textContent===(lang==='ru'?'Проверка свободного места…':'Checking free space…') && !q.p.q('[data-slot="route-local"]').disabled, `popup quota ${lang}: checking starts without blocking destination changes`);
      await q.p.U.act(async()=>releaseQuota());await q.p.settle(8);
      assert(flat(q.p.q('[data-slot="destination-capacity"]')?.textContent||'')===free && q.w.log.filter(m=>m.action==='CLOUD_CAPACITY_REFRESH').length===1, `popup quota ${lang}: the result replaces the status without polling`);
      {
      const refresh=q.p.q('[data-slot="quick-quota-refresh"]');
      assert(refresh.getAttribute('aria-label').includes('Google Drive'), `popup quota ${lang}: refresh names the selected disk`);
      q.w.capacityGate=new Promise(resolve=>{releaseQuota=resolve});
      q.w.capacityNext.google_drive.used=8*GIB;
      await q.p.click(refresh);
      await q.p.click(refresh);
      const reads=q.w.log.filter(m=>m.action==='CLOUD_CAPACITY_REFRESH');
      assert(reads.length===2 && reads[1].force===true && reads[1].provider==='google_drive' && refresh.getAttribute('aria-busy')==='true' && q.p.q('[role="meter"]').getAttribute('aria-valuenow')==='25', `popup quota ${lang}: one explicit refresh bypasses the cache and keeps the last value while pending`);
      await q.p.U.act(async()=>releaseQuota());await q.p.settle(8);
      assert(q.p.q('[role="meter"]').getAttribute('aria-valuenow')==='50' && refresh.getAttribute('aria-busy')==='false', `popup quota ${lang}: the refresh replaces the number and re-enables the button`);
      q.w.capacityFail=true;
      await q.p.click(refresh);await q.p.settle(6);
      assert(q.p.q('[role="meter"]').getAttribute('aria-valuenow')==='50' && q.p.q('[data-slot="quick-quota-warning"]')?.textContent===(lang==='ru'?'Последняя проверка не удалась':'Last check failed') && refresh.getAttribute('aria-describedby') && refresh.getAttribute('aria-disabled')==='false', `popup quota ${lang}: a failed request keeps the known value, displays the warning and leaves retry available`);
      q.w.capacityFail=false;q.w.capacityNext.google_drive.used=6*GIB;
      await q.p.click(refresh);await q.p.settle(6);
      assert(q.p.q('[role="meter"]').getAttribute('aria-valuenow')==='37.5' && !q.p.q('[data-slot="quick-quota-warning"]'), `popup quota ${lang}: a successful retry replaces the last figure and clears the warning`);
      }
      await q.p.unmount();
    }

    // A failed initial read never claims the persisted cloud destination is a healthy PC fallback.
    for(const surface of ['quick','full']){
      const world=cloudWorld({backend:'google_drive',providers:{google_drive:{oauth:true,state:'connected',method:'oauth',label:'owner'},yandex_disk:{oauth:true,state:'disconnected',method:'',label:''}}});
      let broken=true;const route=m=>{if(m.action==='CLOUD_STATUS' && broken)throw Error('fixture unavailable');return world.route(m);};
      const brokenPage=await page(surface,{session:[],history:[],local:{uiLanguage:lang},cloudRoute:route},{hash:'#saving'});
      const alert=brokenPage.q('[data-slot="destination-chooser"][role="alert"]');
      assert(alert && !brokenPage.q('[data-slot="destination-select"]'),`cloud154 ${lang} ${surface}: failed read shows unavailable, not healthy PC`);
      const usePc=brokenPage.byText('button',new RegExp(L.pc),alert);await brokenPage.click(usePc);
      assert(world.backend==='local' && (brokenPage.q('[data-slot="destination-select"]') || brokenPage.q('[data-slot="saving-profiles"]')),`cloud154 ${lang} ${surface}: explicit Use PC is still available after read failure`);
      broken=false;await brokenPage.unmount();
    }

    // Downloads rows: a real upload stage, a separate progress number, no folder action for a cloud file
    const jobs = [
      { id: 'job-c1', op: 'op-c1', filename: 'up.jpg', state: 'exporting', received: 1000, total: 1000, uploaded: 400, speed: 0, error: '', createdAt: Date.now(), ready: true, location: 'cloud', cloud: 'google_drive', downloadId: null },
      { id: 'job-c2', op: 'op-c2', filename: 'done.jpg', state: 'complete', received: 1000, total: 1000, speed: 0, error: '', createdAt: Date.now() - 1000, location: 'cloud', cloud: 'google_drive', downloadId: null },
    ];
    const rows = await page('full', { session: [], history: [], local: { uiLanguage: lang }, jobs, cloudRoute: cloudWorld().route }, { hash: '#downloads' });
    const up = rows.q('[data-job="job-c1"]'), done = rows.q('[data-job="job-c2"]');
    assert(up.textContent.includes(L.uploading) && up.querySelector('progress')?.getAttribute('value') === '400' && up.querySelector('progress').getAttribute('max') === '1000', `cloud153 ${lang}: an upload shows its own stage and determinate progress`);
    assert(done.textContent.includes(L.saved) && !rows.q('[data-slot="folder-show"]', done) && !rows.q('[data-slot="folder-limited"]', done), `cloud153 ${lang}: success is stated per provider and a cloud file offers no local-folder action`);
    const info = await rows.info(done);
    assert(info.textContent.includes(L.where) && info.textContent.includes('Google Drive'), `cloud153 ${lang}: details name the actual destination`);
    await rows.closeInfo(); await rows.unmount();
  }
}

// UX158: readable names, compact cloud/failed popup rows, the removing/arriving marks, collapsed overview details, panels mounted on first visit,
// repeated debug rows, and the selected-state logic of the measured segmented pill and of the motion rules.
async function ux158Checks() {
  console.log('\n--- UX158. Owner notes: names, cloud metadata, failed rows, row marks, lazy panels, debug repeats, segmented pill, motion ---');
  const css = read('ui/src/index.css');
  const x = (id) => ({ site: 'x', id, name: id });
  const job = (id, over = {}) => ({ id: 'job-' + id, op: 'op-' + id, site: 'x', filename: id + '.png', state: 'complete', createdAt: 100, received: 10, total: 10, speed: 0, error: '', ...over });

  // names: the generated date/time prefix gives way first; display only, every split rebuilds the exact name
  {
    const stamped = '2026-10-29_16-40-24_x_may_you_was.mp4';
    const p = await page('quick', { session: [], history: [], local: { uiLanguage: 'en' }, jobs: [job('stamp', { filename: stamped, author: x('may_you_was') })] });
    const U = p.U, split = (name) => U.splitName(name);
    assert(JSON.stringify(split(stamped)) === JSON.stringify(['2026-10-29_16-40-24_', 'x_may_you_was.mp4']) && JSON.stringify(split('2020-01-02_x_user.jpg')) === JSON.stringify(['2020-01-02_', 'x_user.jpg']), 'ux158-name: the date/time prefix is the part that truncates; the meaningful stem and extension stay as the fixed end');
    const emoji = '2026-10-29_16-40-24_x_😀👨‍👩‍👧🇯🇵_art.png', [eh, et] = split(emoji);
    assert(eh + et === emoji && eh === '2026-10-29_16-40-24_' && et === 'x_😀👨‍👩‍👧🇯🇵_art.png', 'ux158-name: a timestamped name with an emoji, a ZWJ family and a flag is split between whole graphemes only');
    const long = '2026-10-29_16-40-24_' + 'abcdefghijklmnopqrstuvwxyz0123456789' + '.jpg', [lh, lt] = split(long);
    assert(lh + lt === long && lt.length === 22 && lt.endsWith('.jpg') && lh.startsWith('2026-10-29_16-40-24_'), 'ux158-name: a long stem behind a timestamp keeps a bounded fixed end');
    const wide = 'x'.repeat(300) + '.jpeg', [wh, wt] = split(wide), bare = 'y'.repeat(300), [bh, bt] = split(bare);
    assert(wh + wt === wide && wt.length === 21 && bh + bt === bare && bt.length === 16 && split('2026-10-29_')[1] === '' && split('a.png')[1] === '', 'ux158-name: arbitrary long names keep a bounded end (extension + 16), a bare date and a short name are not split');
    const row = p.q('[data-job="job-stamp"]'), name = row.querySelector('[data-slot="file-name"]');
    assert(name.textContent === stamped && name.title === stamped && name.querySelector('.sr-only')?.textContent === '2026-10-29_16-40-24_' && name.lastElementChild.textContent === 'x_may_you_was.mp4' && name.dataset.compact === 'true', 'ux158-name: the popup hides the generated prefix visually while keeping the complete accessible filename and original copy text');
    await p.unmount();
  }

  // cloud metadata: provider mark and short label in the line, the full localized status stays in the row; the author keeps a readable pill
  for (const lang of ['en', 'ru']) {
    const full = lang === 'en' ? 'Saved to Google Drive' : 'Сохранено в «Google Drive»', short = lang === 'en' ? 'Saved' : 'Сохранено';
    const p = await page('quick', { session: [], history: [], local: { uiLanguage: lang }, jobs: [
      job('cloud', { filename: '2026-10-29_16-40-24_x_may_you_was.mp4', location: 'cloud', cloud: 'google_drive', author: x('may_you_was'), received: 847000, total: 847000 }),
      job('local', { filename: '2026-10-29_16-40-25_x_pirat_nation.jpg', author: x('pirat_nation'), received: 402000, total: 402000 }),
    ] });
    const meta = (id) => p.q(`[data-job="job-${id}"] [data-slot="meta-line"]`), c = meta('cloud'), l = meta('local');
    const author = c.querySelector('[data-slot="meta-author"]');
    assert(c.getAttribute('data-cloud') === 'google_drive' && c.querySelector('[data-slot="storage-mark"][data-provider="google_drive"]') && c.querySelector('.sr-only').textContent.trim() === full && c.textContent.includes(full) && c.title === full && ![...c.querySelectorAll('[aria-hidden="true"]')].some((n) => n.textContent === short), `REF77-cloud ${lang}: a cloud save retains its provider mark and accessible destination without the redundant visible Saved label`);
    assert(author.title === '@may_you_was' && author.textContent.includes('@may_you_was') && author.className.includes('min-w-14') && author.className.includes('text-ellipsis') && !author.className.includes('shrink-[3]'), `ux158-cloud ${lang}: the author pill keeps a readable minimum width and a full title instead of an @ stub`);
    assert(!l.hasAttribute('data-cloud') && !l.querySelector('[data-slot="meta-cloud"]') && l.querySelector('.sr-only').textContent.trim() === short && !l.querySelector('[data-slot="saved-dot"]') && l.querySelector('[data-slot="meta-author"]').title === '@pirat_nation', `REF77-cloud ${lang}: a local save keeps accessible status and the full author title`);
    await p.unmount();
  }

  // failed popup row: one status line carries the size; the third byte paragraph is gone; the reason stays behind the info control
  {
    const p = await page('quick', { session: [], history: [], local: { uiLanguage: 'en' }, jobs: [
      job('fail', { state: 'failed', error: 'NETWORK_FAILED', received: 197000, total: 197000 }),
      job('part', { state: 'failed', error: 'NETWORK_FAILED', received: 102000, total: 409000 }),
    ] });
    const fail = p.q('[data-job="job-fail"]'), part = p.q('[data-job="job-part"]');
    const size = (row) => row.querySelector('[data-slot="failed-size"]')?.textContent || '';
    assert(/197/.test(size(fail)) && !/ \/ /.test(size(fail)) && ![...fail.querySelectorAll('p')].some((n) => / \/ /.test(n.textContent)) && fail.children.length === 1 && fail.firstElementChild.dataset.slot === 'job-content', 'ux158-failed: a failed popup file shows its size on the status line and has no separate received/total paragraph');
    assert(/102/.test(size(part)) && /409/.test(size(part)) && fail.querySelector('[role="status"]').className.includes('flex'), 'ux158-failed: a partial transfer keeps both figures on the same line');
    assert((await p.info(fail))?.querySelector('[data-slot="job-error"]') && /Received/.test(p.q('[data-slot="job-info-content"]').textContent), 'ux158-failed: the error title, code and received bytes remain behind the info control');
    await p.closeInfo();
    await p.unmount();
  }

  // row marks and the glint, driven through a controller whose store the test owns
  {
    const p = await page('quick', { session: [], history: [], local: { uiLanguage: 'en' } });
    const U = p.U, now = Date.now();
    const store = U.createStore({ jobs: [job('a'), job('b')], batches: [], paused: false, status: 'ready', error: '', busy: false, pendingBatch: '', pendingAction: '', retryOutcome: null, filters: { status: 'all', q: '', media: 'all' }, removingIds: [], dismissedIds: [] });
    const controller = { store, load: async () => {}, command: async () => {}, setFilters() {}, dispose() {} };
    const mount = async (props = {}) => { await U.act(async () => { p.root.render(U.React.createElement(U.I18nProvider, { language: p.language }, U.React.createElement(U.DownloadsPanel, { controller, ...props }))); }); await p.settle(4); };
    await mount();
    const by = (id) => p.q(`[data-job="job-${id}"]`);
    assert(!by('a').hasAttribute('data-removing') && !by('a').hasAttribute('data-entering') && !by('b').hasAttribute('data-entering'), 'ux158-marks: rows of the first loaded list carry no removing or arriving mark');
    const b = by('b');
    await U.act(async () => { store.setState({ removingIds: ['job-b'] }); }); await p.settle(2);
    assert(by('b') === b && b.getAttribute('data-removing') === 'true' && !by('a').hasAttribute('data-removing') && b.querySelector('[data-slot="file-name"]').textContent === 'b.png', 'ux158-marks: a pending removal marks only its row, in the same element, and the name stays readable');
    await U.act(async () => { store.setState({ removingIds: [] }); }); await p.settle(2);
    assert(!by('b').hasAttribute('data-removing'), 'ux158-marks: the mark follows the pending state and clears with it');
    await U.act(async () => { store.setState((s) => ({ jobs: [...s.jobs, job('c')] })); }); await p.settle(2);
    const c = by('c');
    assert(c.getAttribute('data-entering') === 'true' && !by('a').hasAttribute('data-entering'), 'ux158-marks: a row arriving in an already loaded list is marked once');
    await U.act(async () => { store.setState((s) => ({ jobs: s.jobs.map((j) => j.id === 'job-c' ? { ...j, received: 20 } : j) })); }); await p.settle(2);
    assert(by('c') === c && !c.hasAttribute('data-entering'), 'ux158-marks: a later refresh keeps the element and drops the mark (no replay on progress ticks)');
    await U.act(async()=>store.setState(s=>({jobs:s.jobs.map(j=>j.id==='job-b'?{...j,state:'receiving'}:j)})));await p.settle(2);
    await U.act(async()=>store.setState(s=>({filters:{...s.filters,q:'a.png'}})));await p.settle(2);
    await U.act(async()=>store.setState(s=>({jobs:s.jobs.map(j=>j.id==='job-b'?{...j,state:'complete'}:j)})));await p.settle(2);
    await U.act(async()=>store.setState(s=>({filters:{...s.filters,q:''}})));await p.settle(2);
    assert(!by('b').hasAttribute('data-entering') && !by('b').querySelector('[data-slot="saved-dot"]')?.hasAttribute('data-pop'),'audit190: clearing filters does not replay arrival or a completion that occurred while hidden');
    const mapSet=p.win.Map.prototype.set;let snapshotWrites=0;
    p.win.Map.prototype.set=function(key,value){if(key==='job-b' && typeof value==='boolean')snapshotWrites++;return mapSet.call(this,key,value);};
    try{
      await U.act(async()=>store.setState(s=>({filters:{...s.filters,q:'no-matching-history'}})));await p.settle(2);
      await U.act(async()=>store.setState(s=>({filters:{...s.filters,q:''}})));await p.settle(2);
      assert(snapshotWrites===0 && by('b') && !by('b').hasAttribute('data-entering'),'audit190: compact filter-only renders reuse the complete-list completion snapshot');
    }finally{p.win.Map.prototype.set=mapSet;}
    // the glint: only a determinate transfer that really flows, in a shown list
    await U.act(async () => { store.setState({ jobs: [
      job('flow', { state: 'receiving', received: 500, total: 1000, speed: 100, speedAt: now }),
      job('stalled', { state: 'receiving', received: 500, total: 1000, speed: 0, speedAt: now }),
      job('unknown', { state: 'receiving', received: 500, total: null, speed: 100, speedAt: now }),
      job('up', { state: 'exporting', location: 'cloud', cloud: 'google_drive', received: 1000, total: 1000, uploaded: 400 }),
      job('done'), job('bad', { state: 'failed', error: 'NETWORK_FAILED' }), job('wait', { state: 'queued', received: 0, total: null }),
    ] }); }); await p.settle(2);
    const sheen = (id) => by(id).querySelector('[data-slot="progress-sheen"]');
    assert(sheen('flow')?.style.width === '50%' && sheen('up')?.style.width === '40%' && sheen('flow').getAttribute('aria-hidden') === 'true' && ['stalled', 'unknown', 'done', 'bad', 'wait'].every((id) => !sheen(id)), 'ux158-glint: only actively flowing determinate transfers get the glint; stalled, unknown-total, finished, failed and queued work stay still');
    await mount({ visible: false });
    assert(!p.q('[data-slot="progress-sheen"]'), 'ux158-glint: a list that is not shown draws no glint');
    await p.unmount();
  }

  // overview: details behind one closed native disclosure, icon-only Pause, scope text kept for assistive technology
  for (const lang of ['en', 'ru']) {
    const p = await page('full', { session: [], history: [rec(), rec({ state: 'failed', failure: failure('download', 'network') })], local: { uiLanguage: lang }, jobs: [job('ov')] }, { hash: '#history' });
    const d = p.q('[data-slot="stats-details-body"]');
    assert(d && p.q('[data-slot="platform-details-toggle"]').getAttribute('aria-expanded')==='false' && ['stat-tiles', 'type-evidence', 'total-volume', 'stats-method', 'rate-definition', 'scope-note'].every((slot) => d.querySelector(`[data-slot="${slot}"]`)) && d.closest('[data-slot="top-sites"]'), `ux158-overview ${lang}: tiles, evidence and volume remain mounted inside the collapsed details disclosure`);
    const queue = p.q('[data-slot="overview-queue"]'), pause = p.byLabel('button', lang === 'en' ? /^Pause queue$/ : /^Приостановить очередь$/, queue);
    assert(pause && pause.textContent.trim() === '' && pause.title === pause.getAttribute('aria-label') && queue.querySelector('[data-slot="overview-scope"]').className.includes('sr-only') && queue.querySelector('[data-slot="overview-scope"]').textContent.length > 20, `ux158-overview ${lang}: Pause is icon-only with its name and tooltip; the scope sentence stays for assistive technology`);
    await p.unmount();
  }

  // Saving: Universal setup in the header, one destination card, PC-only controls subordinate in Cloud mode only (checked with the cloud fixtures in cloud153)
  {
    const p = await page('full', { session: [], history: [], local: { uiLanguage: 'en' } }, { hash: '#saving' });
    assert(p.q('[data-slot="saving"] [data-slot="section-header"] [data-slot="universal-setup"]') && !p.q('[data-slot="saving"] > [data-slot="universal-setup"]') && p.q('[data-slot="destination-split"]') && !p.q('[data-slot="destination-mode"]').hasAttribute('data-pc-only'), 'ux158-saving: Universal setup is a header action and a PC destination keeps its controls prominent');
    await p.unmount();
  }

  // Overview follows the persisted destination/profile, never whichever unsaved draft Saving shows.
  for(const lang of ['en','ru']) {
    const state={session:[],history:[rec()],local:{uiLanguage:lang,saveBackend:'google_drive',subfolder:'PcSaved',folderOrganizationMode:'single',filenameTemplate:'original',savingProfileGoogleDrive:{subfolder:'DriveSaved',folderOrganizationMode:'custom',customFolderTemplate:'{site}/{type}',filenameTemplate:'site+author',xAuthorFolders:true},savingProfileYandexDisk:{subfolder:'YandexSaved'}}};
    const p=await page('full',state,{hash:'#history'}),path=()=>p.q('[data-slot="overview-path"]').textContent;
    assert(path().includes('Google Drive') && path().includes('DriveSaved') && !path().includes('PcSaved') && path().includes('x_username.jpg'),'ux158-routing '+lang+': Overview resolves the stored Google layout and filename instead of the PC policy');
    await p.U.act(async()=>{p.settings.setProfile('yandex_disk');p.settings.setField('subfolder','YandexDirty');});await p.settle();
    assert(path().includes('DriveSaved') && !path().includes('YandexDirty') && p.q('[data-slot="overview-draft"]'),'ux158-routing '+lang+': editing another profile never leaks its draft or root into the saved route');
    state.local.savingProfileGoogleDrive={...state.local.savingProfileGoogleDrive,subfolder:'DriveNew'};
    await p.U.act(async()=>{for(const cb of state.changeListeners || [])cb({savingProfileGoogleDrive:{newValue:state.local.savingProfileGoogleDrive}},'local');});await p.settle(6);
    assert(path().includes('DriveNew') && !path().includes('DriveSaved'),'ux158-routing '+lang+': a Google-only storage change refreshes the overview');
    state.local.saveBackend='local';
    await p.U.act(async()=>{for(const cb of state.changeListeners || [])cb({saveBackend:{newValue:'local'}},'local');});await p.settle(6);
    assert(path().includes('PcSaved') && !path().includes('DriveNew') && !path().includes('Google Drive') && !path().includes('YandexDirty'),'ux158-routing '+lang+': switching the stored destination to PC restores its saved policy despite a dirty cloud draft');
    await p.unmount();
  }

  // lazy panels: content is created on the first visit and then kept; Saving is always ready; the volume card follows Downloads/Overview
  {
    const ev = { seq: 1, t: Date.now() - 1000, lvl: 'info', src: 'worker', comp: 'menu', act: 'click', out: 'ok' };
    const p = await page('full', { session: [], history: [], local: { uiLanguage: 'en', debugEnabled: true }, debug: { events: [ev] } }, { hash: '#saving' });
    const volume = () => p.q('[data-slot="sidebar-volume"]');
    assert(p.qa('[role="tabpanel"]').length === 10 && p.q('#subfolderInput') && !p.q('[data-slot="debug"]') && !p.q('[data-slot="updates"]') && !p.q('[data-slot="about"]') && p.q('[data-slot="statistics"]')?.closest('[role="tabpanel"]').hidden === true && !p.calls.messages.includes('DEBUG_LIST') && volume().hidden === false && volume().childElementCount > 0, 'ux158-lazy: all ten panel shells exist, but Debug, Updates and About are not mounted (no journal read); the overview stays mounted behind Saving only to draw the saved-volume card, which the sidebar shows on every section (CLOUD166)');
    const input = p.q('#subfolderInput');
    await p.type(input, 'Drafted');
    await p.mousedown(p.q('[data-section="debug"]'));
    assert(p.q('[data-slot="debug"]') && p.calls.messages.filter((m) => m === 'DEBUG_LIST').length === 1 && p.q('[role="tabpanel"][data-state="active"]').contains(p.q('[data-slot="debug"]')) && input.closest('[role="tabpanel"]').hidden, 'ux158-lazy: opening Debug mounts it once and reads the journal');
    await p.mousedown(p.q('[data-section="saving"]'));
    const debug = p.q('[data-slot="debug"]');
    assert(p.q('#subfolderInput') === input && input.value === 'Drafted' && p.settings.store.getState().dirty && debug && debug.closest('[role="tabpanel"]').hidden && p.calls.messages.filter((m) => m === 'DEBUG_LIST').length === 1, 'ux158-lazy: switching back keeps the Saving draft and keeps the visited Debug panel mounted (hidden, no second read)');
    await p.U.act(async () => { p.win.location.hash = '#updates'; }); await p.settle();
    assert(p.q('[data-slot="updates"]') && p.q('[role="tabpanel"][data-state="active"]').contains(p.q('[data-slot="updates"]')), 'ux158-lazy: a hashchange mounts and shows the selected section');
    await p.unmount();
    const cold = await page('full', { session: [], history: [], local: { uiLanguage: 'en' }, jobs: [job('cold')] }, { hash: '#downloads' });
    const host = cold.q('[data-slot="sidebar-volume"]');
    assert(cold.q('[data-job="job-cold"]') && cold.q('[data-slot="statistics"]') && host.hidden === false && host.childElementCount > 0 && !cold.q('[data-slot="debug"]') && cold.q('#subfolderInput'), 'ux158-lazy: opening Downloads cold brings the overview panel that draws the volume card; Saving stays ready and Debug stays unmounted');
    await cold.unmount();
  }

  // debug: identical CONSECUTIVE events collapse into one counted row; differing identity or payload never merges; raw events stay whole
  {
    const now = Date.now(), texts = [], blobs = [];
    const base = { lvl: 'info', src: 'content', comp: 'target', act: 'reset', out: 'ok', tab: 7, frame: 0, page: 'www.reddit.com', cid: 'a1b2c3d4' };
    const newestFirst = [{}, {}, { tab: 8 }, { tab: 8 }, { frame: 1 }, { cid: 'e5f6a7b8' }, { d: { which: 'this' } }, { op: 'op-abc123' }, {}, {}, {}].map((over) => ({ ...base, ...over }));
    const events = newestFirst.slice().reverse().map((e, i) => ({ ...e, seq: i + 1, t: now - 60000 + i * 1000 }));
    const p = await page('full', { session: [], history: [], local: { uiLanguage: 'en', debugEnabled: true }, debug: { events, dropped: 0, expired: 0 } }, { hash: '#debug', clipboard: { writeText: async (t) => { texts.push(t); } } });
    const rows = () => p.qa('[data-slot="debug-event"]'), badges = () => p.qa('[data-slot="debug-repeat"]');
    assert(rows().length === 7 && badges().map((b) => b.firstElementChild.textContent).join() === '×2,×2,×3' && rows()[0].contains(badges()[0]) && rows()[1].contains(badges()[1]) && rows()[6].contains(badges()[2]) && /^Identical events in a row: 3, /.test(badges()[2].querySelector('.sr-only').textContent) && /Showing 11 of 11/.test(p.q('[data-slot="debug-shown"]').textContent), 'ux158-debug: only identical consecutive events collapse (tab, frame, click id, details and operation id each keep a row); the count and its time range are written out and the shown total stays raw');
    assert(!rows().some((r, i) => i >= 2 && i <= 5 && r.querySelector('[data-slot="debug-repeat"]')), 'ux158-debug: the single rows between the runs carry no badge');
    p.win.HTMLAnchorElement.prototype.click = function () {};
    p.win.URL.createObjectURL = (b) => { blobs.push(b); return 'blob:chrome-extension://testid/debug'; }; p.win.URL.revokeObjectURL = () => {};
    await p.click(p.byText('button', /^Copy report$/)); await p.click(p.byText('button', /^Download JSON$/));
    const json = blobs.length ? JSON.parse(await blobs[0].text()) : null;
    assert(texts.length === 1 && texts[0].split('target.reset').length - 1 === 11 && json && json.events.length === 11, 'ux158-debug: the readable report and the JSON export still hold all 11 raw events');
    const expanded=rows()[0].querySelector('details');expanded.open=true;
    p.state.debug.events.push({...events.at(-1),seq:12,t:now});
    for(const cb of p.state.msgListeners || [])cb({action:'DEBUG_CHANGED'},{id:'testid'});
    await p.settle(6);
    assert(rows()[0].querySelector('details')===expanded && expanded.open && badges()[0].firstElementChild.textContent==='×3','ux158-debug: an arriving identical event updates the badge without collapsing the open details');
    await p.click(p.q('label[for="debugGroupCheckbox"]'));
    assert(rows().length === 12 && badges().length === 0, 'ux158-debug: grouped by operation lists every raw event without counted rows');
    await p.unmount();
  }

  // Downloads filters paint their selected button directly, without a measured pill.
  {
    const p=await page('full',{session:[],history:[],local:{uiLanguage:'en'},jobs:[job('seg')]},{hash:'#downloads'});
    const group=p.q('[data-slot="queue-type-filter"]'),buttons=p.qa('button',group);
    assert(!group.querySelector('[data-slot="segmented-indicator"]')&&buttons[0].getAttribute('data-variant')==='default','ux158-segmented: the first commit paints its selected filter without a measured pill');
    await p.click(buttons[1]);
    assert(buttons[0].getAttribute('aria-pressed')==='false'&&buttons[1].getAttribute('aria-pressed')==='true'&&buttons[1].getAttribute('data-variant')==='default','ux158-segmented: changing the filter moves the highlight in the same commit');
    await p.unmount();
  }

  // CSS contracts of the new motion: decelerated disclosure both ways, motion only for no-preference, forced colours keep a clear state
  {
    const outside = css.replace(/^@scope [^\n]*data-motion="full"[^\n]*\{\r?\n[\s\S]*?\r?\n\}/gm, '');
    assert(!/transition:\s*grid-template-rows/.test(css) && !/@keyframes medialatch-(?:expand|collapse)[^}]*height:/.test(css) && /\[data-preserve-content\]\[data-state="open"\] > \[data-slot="collapsible-grid"\][^{]*\{[^}]*animation:\s*medialatch-disclosure-in/.test(css) && !/medialatch-disclosure-in/.test(outside.replace(/@keyframes medialatch-disclosure-in[^\n]*\n/, '')), 'ux158-css: preserved and Radix disclosures animate strictly on the GPU compositor under full motion without grid-template-rows or height reflow');
    assert(/\[data-slot="choice-mark"\][^{]*\{[^}]*transition:\s*transform/.test(css) && !/\[data-slot="choice-mark"\][^{]*\{[^}]*transition:[^}]*(?:width|margin-right)/.test(css), 'm5-css: choice-mark reserves layout space and animates transform/opacity on the GPU compositor');
    assert(/transform:\s*translateX\(/.test(/@keyframes medialatch-indeterminate[\s\S]*?\n\}/.exec(css)?.[0] || '') && !/background-position/.test(/@keyframes medialatch-indeterminate[\s\S]*?\n\}/.exec(css)?.[0] || ''), 'gpu-progress-css: indeterminate progress animates GPU transform instead of background-position');
    assert(/data-slot="saved-count"[^\n]*tabular-nums/.test(read('ui/src/components/app/downloads-panel.tsx')) && /data-slot="saving-preset-count"[^\n]*tabular-nums/.test(read('ui/src/components/app/settings-panels.tsx')), 'u1-tabular: saved-count and saving-preset-count keep tabular-nums');
    assert(/segmented-indicator[^{]*\{[^}]*transition:\s*transform/.test(css) && !/segmented-indicator[^{]*\{[^}]*transition:\s*transform/.test(outside) && !/medialatch-sheen/.test(outside.replace(/@keyframes medialatch-sheen[^\n]*\n/, '')) && !/data-(removing|entering)[^{]*\{[^}]*transition/.test(outside) && !/@starting-style/.test(outside), 'ux158-css: the pill glide, sheen, arrival and removal require effective full motion');
    assert(/forced-colors: active\) \{[^}]*segmented-indicator[^}]*display:\s*none[\s\S]*?Highlight/.test(css) && /\[data-segmented="ready"\] > button\[aria-pressed="true"\]\s*\{[^}]*background:\s*transparent\s*!important/.test(css) && !/(^|\n)button\[aria-pressed="true"\]\s*\{[^}]*transparent/.test(css), 'ux158-css: the selected button gives up its own fill only when the pill is ready; forced colours hide the pill and keep a system-colour edge');
    assert(/\[data-slot="progress-sheen"\] > i \{ animation: medialatch-sheen/.test(css) && /forced-colors: active\) \{ \[data-slot="progress-sheen"\] \{ display: none; \} \}/.test(css) && /transform: translateX\(/.test(/@keyframes medialatch-sheen[^\n]*/.exec(css)[0]) && !/background-position/.test(/@keyframes medialatch-sheen[^\n]*/.exec(css)[0]), 'ux158-css: the glint is a transform-only overlay that is hidden in forced colours');
  }
}
async function motion167Checks() {
  for (const lang of ['en','ru']) {
    const p=await page('quick',{session:[],history:[],jobs:[],local:{uiLanguage:lang}});
    const gear=p.q('[data-slot="quick-settings"]'),carrier=gear?.querySelector(':scope > [data-slot="quick-settings-icon"]');
    assert(carrier?.querySelector('svg') && carrier.getAttribute('aria-hidden')==='true' && !gear.querySelector(':scope > svg') && gear.getAttribute('aria-label'),`motion167 ${lang}: a decorative wrapper isolates the stationary gear from generic SVG motion, preserving the labelled button`);
    await p.click(carrier.querySelector('svg'));
    assert(p.calls.tabsCreate.length===1 && p.calls.tabsCreate[0].endsWith('popup/popup.html#saving'),`motion167 ${lang}: clicking the inner gear still opens Saving once`);
    await p.unmount();
  }
  // Shared Button labels animate only committed text replacement, without replacing the focused button or authorizing a clear.
  {
    const animations=[],listeners=new Set(),media={matches:false,addEventListener:(_,fn)=>listeners.add(fn),removeEventListener:(_,fn)=>listeners.delete(fn)};
    const state={session:[rec()],history:[],local:{uiLanguage:'en'}};
    const p=await page('full',state,{hash:'#storage',prepareWindow:win=>{
      win.matchMedia=()=>media;
      win.HTMLElement.prototype.animate=function(frames,options){const a={target:this,frames,options,finished:Promise.resolve(),cancelled:false,cancel(){this.cancelled=true;this.oncancel?.()}};if(this.dataset.slot==='button-label')animations.push(a);return a};
    }});
    const local=p.q('[data-slot="local-data"]'),clear=p.byLabel('button',/^Clear statistics/,local),label=p.q('[data-slot="button-label"]',clear),own=()=>animations.filter(a=>a.target===label);
    assert(label && !own().length,'motion167-button: initial action label stays quiet');
    await p.click(clear);
    assert(p.q('[data-slot="statistics-clear-confirm"]')===clear && p.q('[data-slot="button-label"]',clear)===label && own().length===1 && own()[0].options.duration===180 && !p.calls.messages.includes('STATISTICS_CLEAR'),'motion167-button: first Clear changes the persistent inner label once and asks confirmation without clearing');
    await p.click(p.q('[data-slot="cache-refresh"]'));await p.settle();
    assert(own().length===1,'motion167-button: unrelated cache state does not replay label motion');
    const cancel=p.q('[data-slot="statistics-clear-cancel"]');await p.click(cancel);
    assert(!p.q('[data-slot="statistics-clear-cancel"]') && own().length===2 && p.doc.activeElement===clear && !p.calls.messages.includes('STATISTICS_CLEAR'),'motion167-button: Cancel restores the label and focus without a destructive request');
    await p.U.act(async()=>{media.matches=true;for(const listener of [...listeners])listener({matches:true})});
    assert(own().every(a=>a.cancelled),'motion167-button: enabling reduced motion cancels active label effects');
    await p.click(clear);assert(own().length===2 && clear.dataset.slot==='statistics-clear-confirm','motion167-button: reduced motion keeps immediate confirmation semantics without an effect');
    await p.unmount();
  }
  for (const kind of ['quick','full']) {
    const state={session:[],history:[],local:{uiLanguage:'en'},jobs:[
      {id:'job-old-fail',op:'old-fail',filename:'old.png',state:'failed',received:0,total:null,speed:0,error:'NETWORK',createdAt:1},
      {id:'job-new-fail',op:'new-fail',filename:'new.png',state:'receiving',received:10,total:100,speed:0,error:'',createdAt:2}
    ]};
    const p=await page(kind,state,{hash:'#downloads'});
    const glyph=id=>p.q(`[data-job="${id}"] [data-slot="state-icon"]`),marked=id=>p.q(`[data-job="${id}"] [data-slot="media-thumbnail"][data-fresh-failure]`);
    const fire=async()=>{await p.U.act(async()=>{for(const cb of state.msgListeners||[])cb({action:'DOWNLOADS_CHANGED'});await sleep(5)});await p.settle(5)};
    assert(glyph('job-old-fail') && !marked('job-old-fail'),`motion167 ${kind}: historical errors stay quiet`);
    state.jobs[1]={...state.jobs[1],state:'failed',error:'NETWORK'};await fire();
    const icon=glyph('job-new-fail');
    assert(icon && marked('job-new-fail'),`motion167 ${kind}: a visible new failure marks only its glyph`);
    await fire();assert(glyph('job-new-fail')===icon,`motion167 ${kind}: a repeated state keeps the same glyph`);
    await p.U.act(async()=>icon.dispatchEvent(new p.win.Event('animationend',{bubbles:true})));await fire();
    assert(!marked('job-new-fail'),`motion167 ${kind}: an ended shake is consumed and does not re-arm`);
    if(kind==='full')await p.mousedown(p.q('[data-section="saving"]'));
    else Object.defineProperty(p.doc,'hidden',{configurable:true,value:true});
    state.jobs[1]={...state.jobs[1],state:'receiving'};await fire();
    state.jobs[1]={...state.jobs[1],state:'failed'};await fire();
    assert(!marked('job-new-fail'),`motion167 ${kind}: hidden panel/document does not arm failure motion`);
    if(kind==='full')await p.mousedown(p.q('[data-section="downloads"]'));
    else Object.defineProperty(p.doc,'hidden',{configurable:true,value:false});
    await fire();assert(!marked('job-new-fail'),`motion167 ${kind}: showing a previous failure never replays it`);
    p.win.matchMedia=()=>({matches:true,addEventListener(){},removeEventListener(){}});
    state.jobs[1]={...state.jobs[1],state:'receiving'};await fire();
    state.jobs[1]={...state.jobs[1],state:'failed'};await fire();
    assert(!marked('job-new-fail'),`motion167 ${kind}: reduced motion consumes the new failure`);
    await p.unmount();
  }
  // Prepared previews replace their Tooltip subtree on failure; feedback belongs to the persistent thumbnail component.
  for(const kind of ['quick','full']) {
    const r=rec({id:'motion167-record',state:'complete',filename:'cached.png'}),id='job-cache167-'+kind;
    const state={session:kind==='full'?[r]:[],history:[],local:{uiLanguage:'en'},jobs:[{id,op:r.id,filename:'cached.png',state:kind==='full'?'complete':'exporting',received:1024,total:1024,speed:0,error:'',createdAt:1}],thumbnails:{[id]:'data:image/webp;base64,'+Buffer.from('RIFF1234WEBPsample').toString('base64')}};
    const p=await page(kind,state,{hash:'#downloads'}),row=()=>p.q(`[data-job="${id}"]`);
    assert(row().querySelector('[data-slot="media-thumbnail"] img') && (kind!=='full'||row().dataset.slot==='result-item'),`motion167 ${kind}: cached thumbnail begins in the intended row path`);
    state.jobs=[{...state.jobs[0],state:'failed'}];if(kind==='full')state.session=[rec({...r,state:'failed',failure:failure('export','export_failed')})];
    await p.U.act(async()=>{for(const cb of state.msgListeners||[])cb({action:'DOWNLOADS_CHANGED'});for(const cb of (state.changeListeners||[]).slice())cb({imageSaverFeedbackV1:{newValue:{}}},'session');await sleep(5)});await p.settle(5);
    assert(!row().querySelector('[data-slot="media-thumbnail"] img') && row().querySelector('[data-slot="media-thumbnail"][data-fresh-failure] [data-slot="state-icon"]'),`motion167 ${kind}: cached preview can disappear without dropping observed failure feedback`);
    await p.unmount();
  }
  for(const lang of ['en','ru']) {
    let deny=false,release;const state={session:[],history:[],local:{uiLanguage:lang}};
    const p=await page('full',state,{hash:'#embed',clipboard:{writeText:async()=>{if(deny)throw Error('DENIED');if(release===null)await new Promise(r=>{release=r})}}});
    const field=()=>p.q('[data-slot="link-result-field"]'),copy=()=>p.q('[data-slot="copy-link-example"]');
    assert(!field().hasAttribute('data-copied'),`motion167 ${lang}: converter has no initial copy success`);
    await p.click(copy());assert(field().dataset.copied==='true',`motion167 ${lang}: confirmed exact URL copy has feedback`);
    await p.type(p.q('#embedSourceInput'),'https://www.pixiv.net/artworks/12345');
    assert(!field().hasAttribute('data-copied'),`motion167 ${lang}: another URL loses old feedback`);
    deny=true;await p.click(copy());assert(!field().hasAttribute('data-copied'),`motion167 ${lang}: refused clipboard stays without success`);
    deny=false;release=null;
    await p.U.act(async()=>{copy().dispatchEvent(new p.win.MouseEvent('click',{bubbles:true,cancelable:true}));await sleep(0)});
    await p.type(p.q('#embedSourceInput'),'https://www.youtube.com/shorts/ABCDEFGHIJK');
    await p.U.act(async()=>{release();await sleep(0)});await p.settle();
    assert(!field().hasAttribute('data-copied'),`motion167 ${lang}: a late previous copy cannot green a new result`);
    await p.mousedown(p.q('[data-section="saving"]'));
    assert(p.q('[data-slot="destination-mode"] > [data-slot="segmented-indicator"]')?.getAttribute('aria-hidden')==='true',`motion167 ${lang}: destination reuses measured decorative selection`);
    await p.click(p.q('[data-slot="filename-tokens"] [data-token="date"]'));
    const scope=p.q('[data-slot="name-services-toggle"]');
    assert(scope?.querySelectorAll(':scope > [data-slot="button-label"]').length===1 && scope.querySelector('[data-slot="button-label"]').textContent.includes(': '),`motion167 ${lang}: service-summary punctuation stays in one flex label without inserted gaps`);
    await p.mousedown(p.q('[data-section="updates"]'));
    const group=p.q('[data-slot="changelog-filters"]');
    assert(group?.querySelector(':scope > [data-slot="segmented-indicator"]') && group.getAttribute('role')==='group',`motion167 ${lang}: release categories reuse same segmented group`);
    assert([...group.querySelectorAll('button')].every(b=>b.querySelectorAll(':scope > [data-slot="button-label"]').length===1 && /\(\d+\)$/.test(b.querySelector('[data-slot="button-label"]').textContent)),`motion167 ${lang}: title and parenthesized count form one label`);
    await p.click(group.querySelector('[data-category="fix"]'));
    assert(group.querySelectorAll('button[aria-pressed="true"]').length===1 && group.querySelector('button[aria-pressed="true"]').dataset.category==='fix',`motion167 ${lang}: category action retains one real selection`);
    await p.unmount();
  }
}
async function managerLoadingErrorCheck() {
  const p=await page('quick',{session:[],history:[],local:{},failMessages:true});
  try { assert(p.qa('[role="alert"]').some(el=>el.textContent.includes('Не удалось загрузить список')),'manager-render-7: manager loading failure is visible alongside the separate cloud failure'); }
  finally { await p.unmount(); }
}

async function postMetadata(p,key){const button=p.q('[data-slot="post-meta-'+key+'-trigger"]');assert(button,'postMetadata: trigger [data-slot="post-meta-'+key+'-trigger"] must exist');if(button.getAttribute('aria-expanded')!=='true')await p.click(button);}
async function postingP1Checks(){
  const guarded=p=>!p.win.dispatchEvent(new p.win.Event('beforeunload',{cancelable:true}));
  for(const lang of ['en','ru']){
    const telegram={state:'connected',supportsUrlButton:true,channels:[
      {id:'-1001234567890',label:'Telegram Archive'},{id:'-1001234567891',label:'Telegram New'},
    ]};
    const vk={state:'connected',channels:[{id:'vk:-42',platform:'vk',label:'VK Community'}]};
    const base={state:'draft',publishMode:'text',delivery:'media',items:[],includeSource:false,revision:1};
    const a={...base,id:'post-00000000-0000-4000-8000-000000000301',channel:'vk:-42',secondaryChannel:telegram.channels[0].id,text:'x'.repeat(4100)};
    const b={...base,id:'post-00000000-0000-4000-8000-000000000302',channel:telegram.channels[0].id,text:'Draft B'};
    const rows=[a,b],actions=[],session=new Map();
    const postsRoute=async m=>{
      actions.push(m.action);
      if(m.action==='POSTS_LIST')return {success:true,drafts:structuredClone(rows),telegram,vk};
      if(m.action==='POSTS_REMOVE')return {success:false,error:'POST_CHANGED'};
      if(m.action==='POSTS_DEFAULTS')return {success:true,defaults:{}};
      if(m.action==='POSTS_NEW'){
        const draft={...base,id:'post-00000000-0000-4000-8000-000000000303',channel:m.channel,text:'',publishMode:'media'};
        rows.push(draft);
        return {success:true,draft};
      }
      return {success:false,error:'POST_FAILED'};
    };
    const open=(search='')=>page('full',{session:[],history:[],local:{uiLanguage:lang},postsRoute},{
      hash:'#posting',search,prepareWindow:win=>Object.defineProperty(win,'sessionStorage',{value:{
        getItem:key=>session.get(key)??null,setItem:(key,value)=>session.set(key,value),removeItem:key=>session.delete(key),
      }}),
    });
    const p=await open();
    const publish=()=>p.q('[data-action="publish"]'),errors=()=>p.q('#postPublicationErrors')?.textContent||'';
    assert(publish().disabled&&errors().includes('Telegram Archive')&&errors().includes('4100/4096'),`PR 1 ${lang}: VK → Telegram blocks at the Telegram limit and names the failing target`);
    await p.click(publish());
    const links=`[x](https://example.test/${'x'.repeat(1450)})\n`.repeat(7);
    Object.assign(a,{text:links,textFormat:'links',secondaryChannel:'',revision:a.revision+1});
    await emitPostChange(p);
    assert(!publish().disabled,`PR 1 ${lang}: formatted text fits the VK draft and output limits`);
    await p.click(p.q('#postChannel'));
    await p.click(p.byText('[data-slot="channel-choice"]',/Telegram Archive/));await p.settle(4);
    assert(publish().disabled&&errors().includes(`${links.length}/10000`),`PR 1 ${lang}: switching to Telegram explains its raw draft text limit`);
    await p.click(p.byText('button',lang==='en'?/^Discard changes$/:/^Отменить изменения$/));
    for(const delivery of ['media','document']){
      Object.assign(a,{secondaryChannel:'',text:'',signatureText:'Channel signature',publishMode:'media',delivery,revision:a.revision+1});
      await emitPostChange(p);
      assert(publish().disabled&&errors().includes(lang==='en'?'attachment':'вложение'),`PR 1 ${lang}: ${delivery} with only a signature cannot publish`);
    }
    const updateA=async value=>{Object.assign(a,value,{revision:a.revision+1});await emitPostChange(p);};
    await updateA({publishMode:'text',text:'Draft A'});
    assert(!publish().disabled,`PR 1 ${lang}: valid Text only can publish`);
    {
      let ariaHiddenWhileFocused=0;
      const origSetAttr=p.win.Element.prototype.setAttribute;
      p.win.Element.prototype.setAttribute=function(k,v){
        if(k==='aria-hidden'&&v==='true'&&this.contains(p.doc.activeElement))ariaHiddenWhileFocused++;
        return origSetAttr.call(this,k,v);
      };
      try{
        const trig=p.q('#postTiming');
        trig.focus();
        await p.key(trig,'Enter');
        await p.settle(2);
        assert(ariaHiddenWhileFocused===0,'postTiming a11y: focus moves into the portalled listbox before hideOthers marks ancestors aria-hidden');
        await p.key(p.doc.activeElement,'Escape');
        await p.settle(3);
        assert(p.doc.activeElement===trig,'postTiming a11y: Escape closes the select and returns focus to #postTiming');
      }finally{p.win.Element.prototype.setAttribute=origSetAttr;}
    }
    const pickTime=async()=>{
      await p.key(p.q('#postTiming'),'Enter');
      await p.key(p.qa('[role="option"]').at(-1),'Enter');
      const later=new Date(Date.now()+7200000);
      await p.type(p.q('#postScheduleTime'),new Date(later.getTime()-later.getTimezoneOffset()*60000).toISOString().slice(0,16));
    };
    await pickTime();
    await updateA({secondaryChannel:b.channel});
    await updateA({secondaryChannel:''});
    assert(!p.q('#postScheduleTime'),`PR 1 ${lang}: removing a second target does not revive the old date`);
    await pickTime();
    await p.click(p.byText('.ml-post-draft',/Draft B/));await p.settle(3);
    assert(p.q('#postText').value===b.text&&!p.q('#postScheduleTime'),`PR 1 ${lang}: switching drafts clears the selected schedule`);
    await pickTime();
    await p.click(p.q('[data-slot="post-new-draft"]'));
    await p.click(p.byText('[data-slot="channel-choice"]',/Telegram New/));await p.settle(5);
    assert(rows.length===3&&p.q('#postText').value===''&&!p.q('#postScheduleTime'),`PR 1 ${lang}: a new draft starts at Send now`);
    const guidance=()=>p.q('#postPublicationErrors');
    assert(publish().disabled&&guidance()?.classList.contains('text-muted-foreground'),`PR 1 ${lang}: a blank media draft gives neutral guidance and cannot publish`);
    await p.type(p.q('#postText'),'Caption without media');
    assert(publish().disabled&&guidance()?.classList.contains('text-danger'),`PR 1 ${lang}: a filled media draft still reports its missing attachment`);
    await p.click(p.byText('button',lang==='en'?/^Discard changes$/:/^Отменить изменения$/));
    await p.click(p.byText('.ml-post-draft',/Draft B/));await p.settle(3);
    await p.type(p.q('#postText'),'Unsaved local text');
    assert(session.size===1&&guarded(p),`PR 1 ${lang}: a tab-local recovery copy still needs a close warning`);
    const remove=()=>p.q('[data-slot="post-remove-draft"]');
    await p.click(remove());
    b.revision++;await emitPostChange(p);
    assert(p.q('#postText').value==='Unsaved local text'&&b.text==='Draft B'&&p.q('[data-slot="post-delete-conflict"]'),`PR 1 ${lang}: list refresh during delete confirmation retains the local edit`);
    await p.click(remove());b.revision++;await p.click(remove());await p.settle(5);
    assert(p.q('#postText').value==='Unsaved local text'&&p.q('[data-slot="post-delete-conflict"]')&&session.size===1,`PR 1 ${lang}: stale delete response retains one local copy`);
    await p.unmount();
    const reloaded=await open('?qa=reload');
    assert(reloaded.q('#postText').value==='Unsaved local text'&&reloaded.q('.ml-post-draft[aria-pressed="true"]').textContent.includes('Draft B'),`PR 1 ${lang}: reload recovers the correct draft and its edits`);
    await reloaded.unmount();
    b.text='Saved elsewhere';b.revision++;
    const conflict=await open();
    assert(guarded(conflict),`PR 1 ${lang}: a recovered conflict still guards unsaved edits`);
    assert(conflict.q('#postText').value==='Unsaved local text'&&conflict.q('[data-slot="post-edit-conflict"]')&&conflict.q('[data-action="publish"]').disabled,`PR 1 ${lang}: reload preserves a conflicting edit and blocks publication`);
    await conflict.click(conflict.byText('button',lang==='en'?/^Discard changes$/:/^Отменить изменения$/));
    assert(conflict.q('#postText').value===b.text&&session.size===0&&!guarded(conflict),`PR 1 ${lang}: discard removes the recovery copy and guard`);
    assert(!actions.some(action=>['POSTS_PUBLISH','POSTS_SCHEDULE','POSTS_SAVE'].includes(action)),`PR 1 ${lang}: recovery and validation never save or send implicitly`);
    await conflict.unmount();
  }
}
async function refs212PostingChecks(){
  for(const lang of ['en','ru']){
    const draft={id:'post-00000000-0000-4000-8000-000000000212',state:'draft',text:'Caption first',source:'https://x.com/artist/status/123',author:'artist',includeSource:true,channel:'-1001234567890',delivery:'media',collecting:false,revision:1,items:[{id:'job-post-00000000-0000-4000-8000-000000000212',name:'photo.png',mime:'image/png',size:1234,state:'ready'}],createdAt:1,error:''},rows=[draft],log=[];
    const channel={id:draft.channel,label:'Archive'};
    let uploadId=213;
    const route=async m=>{log.push(m);if(m.action==='POSTS_LIST')return {success:true,drafts:JSON.parse(JSON.stringify(rows)),telegram:{state:'connected',supportsUrlButton:true,channels:[channel]}};
      if(m.action==='POSTS_SAVE'){Object.assign(draft,m.value);draft.revision++;return {success:true,draft:{...draft}};}
      if(m.action==='POSTS_SCHEDULE'){draft.state='scheduled';draft.scheduledAt=1800000000000;draft.revision++;return {success:true,draft:{...draft}};}
      if(m.action==='POSTS_UNSCHEDULE'){draft.state='draft';delete draft.scheduledAt;draft.revision++;return {success:true,draft:{...draft}};}
      if(m.action==='POSTS_FILE_BEGIN')return {success:true,draft:{...draft,upload:{id:'job-post-00000000-0000-4000-8000-'+String(uploadId++).padStart(12,'0'),size:m.file.size,mime:m.file.mime}}};
      if(m.action==='POSTS_FILE_COMMIT'){draft.items.push({id:m.fileId,name:'pasted.png',mime:'image/png',size:3,state:'ready'});draft.revision++;return {success:true,draft:{...draft}};}
      return {success:false,error:'POST_FAILED'};
    };
    const p=await page('full',{session:[],history:[],local:{uiLanguage:lang},postsRoute:route},{hash:'#posting'});await p.settle(5);
    await postMetadata(p,'credits');
    assert(p.q('#postText').compareDocumentPosition(p.q('[data-slot="post-credits"]'))&4,'refs212 '+lang+': caption precedes optional credits');
    assert(p.qa('[data-slot^="post-meta-"][data-slot$="-trigger"]').length===3&&p.q('[data-slot="post-embed-settings"]')&&!p.q('[data-slot="post-credit-mode"]'),'refs214 '+lang+': three compact metadata triggers; media has an explicit embed-mode switch and no duplicated credit mode');
    await postMetadata(p,'signature');await p.type(p.q('#post-signatureText'),'Main | Backup');
    const credit=p.q('#post-via-medialatch');
    assert(credit.getAttribute('aria-checked')==='false','signature: credit is opt-in');
    await p.click(credit);
    assert(p.q('#post-signatureText').value==='Main | Backup\nPosted via MediaLatch','signature: preserve the existing template text');
    await p.click(credit);
    assert(p.q('#post-signatureText').value==='Main | Backup','signature: remove just the optional line');
    p.q('#post-signatureText').setSelectionRange(0,4);
    for(const init of [{ctrlKey:true},{metaKey:true}]){const e=new p.win.KeyboardEvent('keydown',{key:'k',...init,bubbles:true,cancelable:true});p.q('#post-signatureText').dispatchEvent(e);assert(!e.defaultPrevented&&!p.q('#postLinkText'),'refs212 '+lang+': modified K is not intercepted in the signature');}
    assert(!p.q('[data-slot="post-signature"] kbd'),'refs212 '+lang+': signature has no shortcut hint');
    const signatureLink=p.q('[data-slot="post-signature"] button');
    await p.click(signatureLink);await p.settle(3);
    assert(p.q('#postLinkText')?.value==='Main','refs212 '+lang+': Insert link uses the signature selection');
    await p.click(p.byText('button',lang==='en'?/^Cancel$/:/^Отмена$/));await p.settle(5);
    assert(p.doc.activeElement===signatureLink,'refs212 '+lang+': cancelling a link dialog returns focus to its trigger');
    await p.click(p.q('[data-slot="post-signature"] button'));await p.settle(3);
    await p.type(p.q('#postLinkUrl'),'https://t.me/+main');await p.click(p.byText('button',lang==='en'?/^Insert link$/:/^Вставить ссылку$/,p.q('.ml-post-link-dialog')));
    assert(p.qa('.ml-post-caption a').some(a=>a.textContent==='Main'&&a.href==='https://t.me/+main')&&p.q('.ml-post-caption').textContent.includes(' | Backup'),'refs212 '+lang+': signature preview links the selected label and leaves separator plain');
    await p.click(p.byLabel('button',lang==='en'?/^Edit link$/:/^Изменить ссылку$/));await p.type(p.q('#postLinkUrl'),'https://t.me/+edited');await p.click(p.byText('button',lang==='en'?/^Insert link$/:/^Вставить ссылку$/,p.q('.ml-post-link-dialog')));
    assert(p.qa('.ml-post-caption a').some(a=>a.href==='https://t.me/+edited'),'refs212 '+lang+': detected signature link is editable');
    await p.click(p.byLabel('button',lang==='en'?/^Remove link$/:/^Убрать ссылку$/));assert(p.q('#post-signatureText').value==='Main | Backup','refs212 '+lang+': removing a link keeps its visible text');
    const writes=[];Object.defineProperty(p.win.navigator,'storage',{configurable:true,value:{getDirectory:async()=>({getDirectoryHandle:async()=>({getFileHandle:async()=>({createWritable:async()=>({write:async file=>writes.push(file.size),close:async()=>{},abort:async()=>{}})})})})}});
    await p.type(p.q('#postText'),'Unsaved caption before paste');const pasted=new p.win.File(['abc'],'pasted.png',{type:'image/png'}),event=new p.win.Event('paste',{bubbles:true,cancelable:true});Object.defineProperty(event,'clipboardData',{value:{files:[pasted]}});
    const second=new p.win.Event('paste',{bubbles:true,cancelable:true});Object.defineProperty(second,'clipboardData',{value:{files:[pasted]}});
    await p.U.act(async()=>{p.q('#postText').dispatchEvent(event);p.q('#postText').dispatchEvent(second)});await p.settle(12);
    assert(second.defaultPrevented&&log.filter(m=>m.action==='POSTS_FILE_BEGIN').length===1,'refs212 '+lang+': immediate image pastes start only one upload');
    const save=log.findIndex(m=>m.action==='POSTS_SAVE'),begin=log.findIndex(m=>m.action==='POSTS_FILE_BEGIN');
    assert(event.defaultPrevented&&save>=0&&begin>save&&writes[0]===3&&draft.text==='Unsaved caption before paste'&&draft.items.length===2,'refs212 '+lang+': image paste saves edits then uses a worker lease, preserving the caption and original attachment');
    let releaseClipboard,reads=0;Object.defineProperty(p.win.navigator,'clipboard',{configurable:true,value:{read:()=>{reads++;return new Promise(resolve=>{releaseClipboard=resolve})}}});
    const paste=()=>p.q('[data-slot="post-add-tile"] button[aria-label]');
    await p.type(p.q('#postText'),'Keep caption during clipboard permission');await p.click(paste());await p.settle(3);
    assert(p.q('#postText').disabled&&paste().disabled&&p.qa('.ml-post-draft').every(b=>b.disabled)&&p.byText('button',lang==='en'?/^New draft$/:/^Новый черновик$/)?.disabled&&p.byText('button',lang==='en'?/^Discard changes$/:/^Отменить изменения$/)?.disabled,'refs212 '+lang+': pending clipboard permission locks edits, discard, selection and new drafts');
    await p.click(paste());assert(reads===1,'refs212 '+lang+': pending clipboard read cannot start a second request');
    await p.U.act(async()=>releaseClipboard([{types:['image/png'],getType:async()=>new Blob(['abc'],{type:'image/png'})}]));await p.settle(12);
    assert(!p.q('#postText').disabled&&draft.text==='Keep caption during clipboard permission'&&draft.items.length===3,'refs212 '+lang+': delayed clipboard result keeps the exact caption and draft, then unlocks');
    Object.defineProperty(p.win.navigator,'clipboard',{configurable:true,value:{read:async()=>{throw Error('DENIED')}}});await p.click(paste());await p.settle(4);
    assert(!p.q('#postText').disabled&&draft.items.length===3&&p.q('#postText').value===draft.text&&p.text().includes(lang==='en'?'Could not read an image':'Не удалось прочитать изображение'),'refs212 '+lang+': clipboard refusal unlocks without losing edits or attachments');
    const captionLink=p.q('[data-slot="post-text-toolbar"] button');
    await p.click(captionLink);await p.settle(3);
    await p.key(p.q('#postLinkText'),'Escape');await p.settle(5);
    assert(!p.q('#postLinkText')&&p.doc.activeElement===captionLink,'posting audit '+lang+': Escape restores focus to Insert link');
    await p.key(p.q('#postTiming'),'Enter');await p.key(p.qa('[role="option"]').at(-1),'Enter');await p.settle(3);
    const time=p.q('#postScheduleTime'),scheduleButton=p.q('.ml-post-publish');
    assert(scheduleButton.disabled,'posting audit '+lang+': an empty custom time cannot be scheduled');
    const localTime=offset=>{const date=new Date(Date.now()+offset);return new Date(date.getTime()-date.getTimezoneOffset()*60000).toISOString().slice(0,16);};
    for(const offset of [-86400000,30000,367*86400000]){
      await p.type(time,localTime(offset));await p.click(scheduleButton);
      assert(scheduleButton.disabled&&time.getAttribute('aria-invalid')==='true'&&!log.some(m=>m.action==='POSTS_SCHEDULE'),'posting audit '+lang+': the UI refuses dates outside the worker window');
    }
    await p.type(time,localTime(7200000));
    assert(!scheduleButton.disabled&&!time.hasAttribute('aria-invalid'),'posting audit '+lang+': a valid future time enables scheduling');
    await p.click(scheduleButton);await p.settle(7);
    assert(log.some(m=>m.action==='POSTS_SCHEDULE'&&m.mode==='at')&&!p.q('#postScheduleTime'),'posting audit '+lang+': a scheduled draft no longer offers the custom date field');
    const realNow=p.win.Date.now;
    try{
      p.win.Date.now=()=>realNow()+10800000;
      await p.U.act(async()=>{await sleep(1100);});
      assert(!p.q('#postScheduleError'),'posting audit '+lang+': the date warning stays hidden after scheduling even if the date elapses');
    }finally{p.win.Date.now=realNow;}
    await p.click(p.byText('button',lang==='en'?/^Return to draft$/:/^Вернуть в черновики$/));await p.settle(5);
    await p.key(p.q('#postTiming'),'Enter');await p.key(p.qa('[role="option"]').find(o=>o.textContent.includes('+2')),'Enter');await p.settle(3);await p.click(p.byText('button',lang==='en'?/^Schedule post$/:/^Запланировать$/));await p.settle(7);
    assert(log.some(m=>m.action==='POSTS_SCHEDULE'&&m.mode==='queue')&&!log.some(m=>m.action==='POSTS_PUBLISH')&&p.q('#postText').disabled,'refs212 '+lang+': explicit queue action schedules instead of publishing, and locks the scheduled draft');
    await p.click(p.byText('button',lang==='en'?/^Return to draft$/:/^Вернуть в черновики$/));await p.settle(5);assert(!p.q('#postText').disabled,'refs212 '+lang+': cancelling a schedule restores editing');
    await p.unmount();
    const defaultsLog=[];const emptyRoute=async m=>{defaultsLog.push(m);if(m.action==='POSTS_LIST')return {success:true,drafts:[],telegram:{state:'connected',supportsUrlButton:true,channels:[channel]}};if(m.action==='POSTS_DEFAULTS')return {success:true,defaults:{signatureText:'Default',authorLinkText:'*****'}};if(m.action==='POSTS_DEFAULTS_SAVE')return {success:true};return {success:false,error:'POST_FAILED'};};
    const empty=await page('full',{session:[],history:[],local:{uiLanguage:lang},postsRoute:emptyRoute},{hash:'#posting'});await empty.settle(8);
    assert(!empty.q('.ml-post-drafts')&&empty.q('[data-slot="post-start"].col-span-full')&&empty.q('#postDefaultSignature')?.value==='Default','refs212 '+lang+': empty state uses full width and can configure channel defaults');
    await empty.type(empty.q('#postDefaultSignature'),'[Main](https://t.me/main)');await empty.click(empty.byText('button',lang==='en'?/^Save channel defaults$/:/^Сохранить оформление$/));await empty.settle(5);
    assert(defaultsLog.some(m=>m.action==='POSTS_DEFAULTS_SAVE'&&m.value.signatureText.includes('[Main]'))&&!defaultsLog.some(m=>m.action==='POSTS_NEW'||m.action==='POSTS_PUBLISH'),'refs212 '+lang+': saving channel defaults creates neither draft nor publication');await empty.unmount();
  }
}

async function freePostingUiChecks(){
  const first='-1001234567890', second='-1001234567891', id='post-00000000-0000-4000-8000-000000000291';
  const draft={id,state:'draft',text:'Cross-post',source:'',includeSource:false,channel:first,secondaryChannel:'',delivery:'media',publishMode:'text',collecting:false,revision:1,items:[],createdAt:1,error:'',vkEditText:null};
  const telegram={state:'connected',channels:[{id:first,label:'First'},{id:second,label:'Second'}]};
  const presets={items:Array.from({length:13},(_,i)=>({id:'preset-00000000-0000-4000-8000-'+String(i).padStart(12,'0'),name:'Preset '+(i+1),channel:first,format:{delivery:'media'}})),defaults:{}};
  const actions=[];
  const route=async m=>{
    actions.push(m);
    if(m.action==='POSTS_LIST')return {success:true,drafts:[draft],telegram};
    if(m.action==='POSTS_PRESETS_LIST')return {success:true,presets};
    if(m.action==='POSTS_SAVE'){Object.assign(draft,m.value,{revision:draft.revision+1});return {success:true,draft};}
    return {success:true};
  };
  const p=await page('full',{session:[],history:[],local:{uiLanguage:'en'},postsRoute:route},{hash:'#posting'});
  assert(p.qa('[data-slot=post-preset]').length===13 && !p.q('[data-slot=post-preset-new]').disabled,'free posting: saving presets stays available past the old count cap');
  assert(!p.q('#postSecondary') && p.q('[data-slot="post-secondary-add"]') && !p.q('[data-slot="post-secondary-add"]').disabled,'free posting: empty second channel stays tucked behind the compact + Second channel button');
  await p.click(p.q('[data-slot="post-secondary-add"]'));
  const picker=p.q('#postSecondary');
  assert(picker && !picker.disabled,'free posting: second channel is always available to edit');
  const menu=p.q('.ml-channel-menu');
  assert(menu&&picker.getAttribute('aria-expanded')==='true','free posting: the compact action opens the second-channel menu directly');
  const choice=p.byText('[data-slot="channel-label"]',/^Second$/,menu);
  assert(choice&&!p.byText('[data-slot="channel-label"]',/^First$/,menu),'free posting: second-channel picker excludes the primary channel');
  await p.click(choice.closest('button'));
  assert(p.q('#postTiming').disabled,'free posting: a second channel keeps timing at Send now');
  await p.click(p.byText('button',/^Save draft$/));
  assert(actions.some(m=>m.action==='POSTS_SAVE'&&m.value.secondaryChannel===second),'free posting: selected second channel reaches the ordinary draft save');
  await p.click(p.q('[data-slot=about-trigger]'));
  const cards=p.qa('[data-slot=about] .ml-about-grid > [data-slot]');
  assert(cards.map(el=>el.dataset.slot).join() === 'about-product,about-developer,about-privacy,about-legal','About: version opens the four project cards');
  assert(!p.q('[data-slot=app-header]').textContent.includes('PRO')&&!p.calls.messages.some(action=>action.startsWith('LICENSE_')),'free build: no upsell in the header or activation IPC on startup');
  await p.unmount();

  Object.assign(draft,{state:'published',secondaryChannel:second,revision:4,secondaryResult:{channel:second,state:'failed',error:'VK_CAPTCHA'}});
  const cross=await page('full',{session:[],history:[],local:{uiLanguage:'en'},postsRoute:route},{hash:'#posting'});
  assert(cross.q('[data-slot=post-secondary-result]')?.textContent.includes('Second')&&cross.q('[data-slot=post-secondary-result]')?.textContent.includes('Failed'),'cross-post: secondary failure is distinct from published primary');
  assert(!cross.byText('button',/^Clear published drafts$/),'cross-post: clearing published records excludes an unresolved second channel');
  await cross.click(cross.byText('button',/^Retry second channel$/));
  assert(actions.some(m=>m.action==='POSTS_PUBLISH'&&m.id===id&&m.revision===4),'cross-post: retry uses the published revision');
  Object.assign(draft,{revision:5,secondaryResult:{channel:second,state:'uncertain',error:'EXPORT_UNCERTAIN'}});await emitPostChange(cross);
  assert(!cross.byText('button',/^Retry second channel$/),'cross-post: uncertain result does not offer retry');
  await cross.click(cross.byText('button',/^Mark as published$/));
  assert(!actions.some(m=>m.action==='POSTS_MARK_PUBLISHED'),'cross-post: acknowledgement requires explicit confirmation');
  await cross.click(cross.byText('button',/^Confirm publication$/));
  assert(actions.some(m=>m.action==='POSTS_MARK_PUBLISHED'&&m.leg==='secondary'&&m.revision===5),'cross-post: manual confirmation is scoped to the second channel');
  await cross.unmount();

  Object.assign(draft,{state:'draft',revision:1});delete draft.secondaryResult;
  const embeddedActions=[],partial=await page('postModal',{session:[],history:[],local:{uiLanguage:'en'},postsRoute:async m=>{
    embeddedActions.push(m.action);
    if(m.action==='POSTS_PUBLISH')Object.assign(draft,{state:'published',revision:3,secondaryResult:{channel:second,state:'failed',error:'VK_CAPTCHA'}});
    return route(m);
  }});
  assert(!partial.q('#postSecondary').disabled,'free posting: the embedded composer offers cross-posting');
  await partial.click(partial.byText('button',/^Publish to First$/));
  assert(embeddedActions.includes('POSTS_PUBLISH')&&!embeddedActions.includes('POSTS_OVERLAY_CLOSE')&&!!partial.q('[data-slot=post-secondary-result]'),'cross-post: embedded composer stays open when the second channel fails');
  await partial.unmount();
}

async function posting198Checks(){
  for(const lang of ['en','ru']){
    const published={id:'post-00000000-0000-4000-8000-000000000201',state:'published',text:'Published record',source:'',includeSource:false,channel:'',delivery:'media',collecting:false,revision:1,items:[],createdAt:1,error:''};
    const remaining={...published,id:'post-00000000-0000-4000-8000-000000000202',state:'draft',text:'Keep this draft'};
    const rows=[published,remaining],actions=[];
    let refuseRemove=false;
    const route=async m=>{actions.push(m.action);if(m.action==='POSTS_LIST')return {success:true,drafts:JSON.parse(JSON.stringify(rows)),telegram:{state:'disconnected',channels:[]}};if(m.action==='POSTS_REMOVE'){if(refuseRemove)return {success:false,error:'POST_FAILED'};const i=rows.findIndex(p=>p.id===m.id);if(i>=0)rows.splice(i,1);return {success:true};}if(m.action==='POSTS_NEW'){const draft={...remaining,id:'post-00000000-0000-4000-8000-000000000203',state:'draft',text:''};rows.push(draft);return {success:true,draft};}return {success:false,error:'POST_FAILED'};};
    const p=await page('full',{session:[],history:[],local:{uiLanguage:lang},postsRoute:route},{hash:'#posting',search:'?draft='+published.id});
    await p.click(p.byText('button',lang==='en'?/^Clear published drafts$/:/^Очистить опубликованные черновики$/));
    await p.click(p.byText('button',lang==='en'?/^Confirm — channel posts stay$/ :/^Подтвердить — посты в канале останутся$/));await p.settle(8);
    assert(rows.length===1&&rows[0].id===remaining.id,'posting200 '+lang+': clearing published records preserves the remaining draft');
    assert(p.q('#postText')?.value===remaining.text&&!p.q('#postText')?.disabled,'posting200 '+lang+': clearing the selected published record opens the remaining draft editor');
    assert(p.q('.ml-post-draft[aria-pressed="true"]')?.textContent.includes(remaining.text),'posting200 '+lang+': the visible draft and selected list entry agree');
    assert(!actions.includes('POSTS_PUBLISH')&&!actions.includes('POSTS_SAVE'),'posting200 '+lang+': selecting the remaining draft neither saves nor publishes');
    await p.unmount();
    const stale=await page('full',{session:[],history:[],local:{uiLanguage:lang},postsRoute:route},{hash:'#posting',search:'?draft='+published.id});
    assert(stale.q('#postText')?.value===remaining.text,'posting200 '+lang+': reopening a removed draft link opens an available local draft');
    await stale.unmount();
    remaining.state='published';remaining.revision++;
    const last=await page('full',{session:[],history:[],local:{uiLanguage:lang},postsRoute:route},{hash:'#posting'});
    const clear=()=>last.byText('button',lang==='en'?/^Clear published drafts$/:/^Очистить опубликованные черновики$/),confirm=()=>last.byText('button',lang==='en'?/^Confirm — channel posts stay$/:/^Подтвердить — посты в канале останутся$/);
    refuseRemove=true;await last.click(clear());await last.click(confirm());await last.settle(8);
    assert(rows.length===1&&last.q('#postText')?.value===remaining.text&&last.q('[role="alert"]'),'posting200 '+lang+': failed cleanup retains the selected record and shows the failure');
    refuseRemove=false;await last.click(clear());await last.click(confirm());await last.settle(8);
    assert(!rows.length&&last.q('[data-slot="post-start"]')&&!last.q('#postText'),'posting200 '+lang+': clearing the last published record restores the empty creation state');
    await last.click(last.byText('button',lang==='en'?/^Create a text draft$/:/^Создать текстовый черновик$/));
    assert(rows.length===1&&last.q('#postText')?.value===''&&!last.q('#postText')?.disabled,'posting200 '+lang+': a new draft opens after clearing the last record');
    await last.type(last.q('#postText'),'Unsaved local text');
    await emitPostChange(last);
    assert(last.q('#postText')?.value==='Unsaved local text'&&rows[0].text==='','posting200 '+lang+': polling preserves unsaved text without saving it');
    rows[0].text='Rival edit';rows[0].revision++;await emitPostChange(last);
    assert(last.q('#postText')?.value==='Unsaved local text'&&last.q('[data-slot="post-edit-conflict"]')&&last.byText('button',lang==='en'?/^Save draft$/:/^Сохранить черновик$/)?.disabled,'posting200 '+lang+': competing edit retains local text and shows conflict');
    await last.click(last.byText('button',lang==='en'?/^Discard changes$/:/^Отменить изменения$/));
    assert(last.q('#postText')?.value==='Rival edit'&&!last.q('[data-slot="post-edit-conflict"]'),'posting200 '+lang+': discard safely reloads the rival draft');
    await last.unmount();
    const created=rows.pop();
    const late=await page('full',{session:[],history:[],local:{uiLanguage:lang},postsRoute:route},{hash:'#posting',search:'?draft='+published.id});
    assert(late.q('[data-slot="post-start"]'),'posting200 '+lang+': a stale link with no records starts at the normal empty state');
    rows.push(created);await emitPostChange(late);
    assert(late.q('#postText')?.value==='Rival edit'&&!late.q('#postText')?.disabled&&late.q('.ml-post-draft[aria-pressed="true"]'),'posting200 '+lang+': a draft discovered on a later poll opens after an empty stale link');
    assert(!actions.includes('POSTS_SAVE')&&!actions.includes('POSTS_PUBLISH'),'posting200 '+lang+': polling only selects the draft, without saving or publishing');
    await late.unmount();
  }
  for(const lang of ['en','ru']){
    const rows=[],actions=[];
    const route=async m=>{actions.push(m.action);if(m.action==='POSTS_LIST')return {success:true,drafts:rows,telegram:{state:'disconnected',channels:[]}};if(m.action==='POSTS_NEW'){const draft={id:'post-00000000-0000-4000-8000-000000000003',state:'draft',text:'',source:'',includeSource:true,channel:'',publishMode:m.textOnly?'text':'media',delivery:'document',collecting:false,revision:1,items:[],createdAt:1,error:''};rows.push(draft);return {success:true,draft};}return {success:false,error:'POST_FAILED'};};
    const p=await page('full',{session:[],history:[],local:{uiLanguage:lang},postsRoute:route},{hash:'#posting'});
    assert(p.q('[data-slot="post-start"]')&&!p.q('#postText'),'posting199 '+lang+': empty workspace shows a starting action instead of a blank editor area');
    await p.click(p.byText('button',lang==='en'?/^Create a text draft$/:/^Создать текстовый черновик$/));
    assert(p.q('#postText')&&!p.q('[data-slot="post-start"]'),'posting199 '+lang+': the starting action creates and opens a normal local draft');
    assert(actions.filter(a=>a==='POSTS_NEW').length===1&&!actions.includes('POSTS_PUBLISH'),'posting199 '+lang+': starting a draft never publishes');
    assert(p.q('[data-slot="post-new-draft"]').textContent===(lang==='en'?'Open draft':'Открыть черновик'),'posting199 '+lang+': the unassigned draft is labelled Open draft');
    await p.type(p.q('#postText'),'a'.repeat(1297));
    assert(p.text().includes('1297/4096'),'posting199 '+lang+': a text draft starts with the text-only allowance');
    await p.unmount();
  }
  for(const lang of ['en','ru']){
    const draft={id:'post-00000000-0000-4000-8000-000000000001',state:'draft',publishMode:'text',text:'Source <script>unsafe</script>',source:'https://x.com/artist/status/123',includeSource:true,channel:'-1001234567890',delivery:'media',collecting:false,revision:1,items:[],createdAt:1,error:''};
    const rows=[draft],log=[],world=cloudWorld();world.providers.telegram={oauth:false,state:'connected',method:'token',label:'@testbot',channel:draft.channel,delivery:'media',channels:[{id:draft.channel,label:'Art Archive'}]};
    const route=async m=>{log.push(m);if(m.action==='POSTS_LIST')return {success:true,drafts:JSON.parse(JSON.stringify(rows)),telegram:{state:'connected',supportsUrlButton:true,channels:world.providers.telegram.channels}};if(m.action==='POSTS_SAVE'){if(m.revision!==draft.revision)return {success:false,error:'POST_CHANGED'};Object.assign(draft,m.value);draft.revision++;return {success:true,draft:{...draft}};}if(m.action==='POSTS_PUBLISH'){draft.state='published';draft.revision++;return {success:true};}return {success:false,error:'POST_FAILED'}};
    const p=await page('full',{session:[],history:[],local:{uiLanguage:lang},cloudRoute:world.route,postsRoute:route},{hash:'#posting',search:'?draft='+draft.id});await p.settle(10);
    assert(p.q('[data-slot="posting-panel"]')&&p.q('#postText')?.value===draft.text,`posting198 ${lang}: source draft opens in its dedicated section`);
    assert(!p.doc.querySelector('script[src="unsafe"]')&&p.text().includes('Source <script>unsafe</script>'),`posting198 ${lang}: description is plain text, never interpreted markup`);
    assert(!log.some(m=>m.action==='POSTS_PUBLISH'),`posting198 ${lang}: reading and previewing never publishes`);
    await p.click(p.q('.ml-post-draft[aria-pressed="true"]'));
    assert(p.q('#postText')?.value===draft.text,`posting199 ${lang}: clicking the selected draft retains its editor`);
    await p.type(p.q('#postText'),'Selected words');p.q('#postText').focus();p.q('#postText').setSelectionRange(0,8);
    for(const init of [{ctrlKey:true},{metaKey:true}]){const e=new p.win.KeyboardEvent('keydown',{key:'k',...init,bubbles:true,cancelable:true});p.q('#postText').dispatchEvent(e);assert(!e.defaultPrevented&&!p.q('#postLinkText'),`posting209 ${lang}: modified K is not intercepted in the caption`);}
    assert(!p.q('[data-slot="post-text-toolbar"] kbd'),`posting209 ${lang}: caption has no shortcut hint`);
    await p.click(p.q('[data-slot="post-text-toolbar"] button'));await p.settle(4);
    assert(p.q('#postLinkText')?.value==='Selected',`posting209 ${lang}: Insert link captures the actual textarea selection`);
    await p.type(p.q('#postLinkUrl'),'https://example.org/art?one=1&two=2');
    await p.click(p.byText('button',lang==='en'?/^Insert link$/:/^Вставить ссылку$/,p.q('.ml-post-link-dialog')));await p.settle(4);
    const inserted=p.qa('.ml-post-caption a').find(a=>a.textContent==='Selected');
    assert(inserted?.href==='https://example.org/art?one=1&two=2'&&inserted.title===inserted.href,`posting209 ${lang}: preview renders the validated hyperlink without raw HTML`);
    assert(!p.q('#postLinkUrl'),`posting209 ${lang}: link dialog closes after insertion`);
    await postMetadata(p,'signature');await p.type(p.q('#post-signatureText'),'[Channel signature](https://t.me/example_channel)');
    const signature=p.qa('.ml-post-caption a').find(a=>a.textContent==='Channel signature');assert(signature?.href==='https://t.me/example_channel',`posting209 ${lang}: signature uses the shared caption preview`);
    await postMetadata(p,'credits');await p.type(p.q('#authorLinkText'),'*****');await p.click(p.byText('button',lang==='en'?/^Source$/:/^Источник$/));
    assert(p.q('#authorLinkText').value===''&&!p.qa('.ml-post-caption a').some(a=>a.textContent==='*****'),`posting209 ${lang}: original-link mode removes the custom label instead of being inert`);
    await p.type(p.q('#postText'),'Edited text');await p.settle(3);
    const publish=()=>p.byText('button',lang==='en'?/^Publish to Art Archive$/:/^Опубликовать в Art Archive$/),save=()=>p.byText('button',lang==='en'?/^Save draft$/:/^Сохранить черновик$/);
    assert(!publish().disabled&&!save().disabled,`posting198 ${lang}: explicit Publish saves the displayed form before sending`);
    await p.click(save());await p.settle(8);
    assert(p.win.dispatchEvent(new p.win.Event('beforeunload',{cancelable:true})),`posting198 ${lang}: a successful save clears the unload guard`);
    assert(draft.text==='Edited text'&&!publish().disabled,`posting198 ${lang}: explicit save persists edited text and revision`);
    await p.click(publish());await p.settle(8);assert(draft.state==='published'&&log.filter(m=>m.action==='POSTS_PUBLISH').length===1&&publish().disabled,`posting198 ${lang}: one explicit publication cannot be repeated`);
    assert(!p.consoleErrors.length,`posting198 ${lang}: no render errors or act warnings`);await p.unmount();
  }
  {
    const draft={id:'post-00000000-0000-4000-8000-000000000209',state:'draft',text:'Keep content',source:'https://x.com/artist/status/123',author:'artist',includeSource:false,signatureText:'First style',channel:'-1001234567890',delivery:'media',collecting:false,revision:1,items:[],createdAt:1,error:''};
    let finish;const log=[],channels=[{id:draft.channel,label:'First'},{id:'-1009876543210',label:'Second'}];
    const route=async m=>{log.push(m);if(m.action==='POSTS_LIST')return {success:true,drafts:[{...draft}],telegram:{state:'connected',supportsUrlButton:true,channels}};if(m.action==='POSTS_DEFAULTS')return new Promise(r=>finish=r);if(m.action==='POSTS_SAVE'){Object.assign(draft,m.value);draft.revision++;return {success:true,draft:{...draft}};}return {success:true};};
    const p=await page('postModal',{session:[],history:[],local:{uiLanguage:'en'},postsRoute:route});
    await p.click(p.q('#postChannel'));await p.click(p.qa('[data-slot="channel-choice"]').find(o=>o.querySelector('[data-slot=channel-label]')?.textContent==='Second'));await p.settle(3);
    assert(typeof finish==='function','posting209: channel defaults request is pending');
    for(const button of [p.byLabel('button',/^Save draft and close$/),p.byText('button',/^Save & close$/),p.byText('button',/^All drafts$/)])assert(button?.disabled,'posting209: close/manager cannot save another channel while defaults are pending');
    await p.U.act(async()=>{p.win.dispatchEvent(new p.win.Event('medialatch-post-close'))});await p.settle(3);
    assert(!log.some(m=>m.action==='POSTS_SAVE'||m.action==='POSTS_OVERLAY_CLOSE'||m.action==='POSTS_OPEN_MANAGER'),'posting209: Escape cannot implicitly save stale channel style');
    finish({success:true,defaults:{signatureText:'Second style',authorLinkText:'*****'}});await p.settle(5);
    await postMetadata(p,'signature');
    assert(p.q('#post-signatureText').value==='Second style'&&p.q('#postText').value==='Keep content','posting209: resolved style changes defaults only, retaining post content');
    await postMetadata(p,'credits');
    assert(p.q('#authorLinkText')?.value==='*****'&&!p.q('[data-slot="post-credit-mode"]'),'posting212: a loaded custom label has one effective author control');
    await p.click(p.byText('button',/^Save & close$/));assert(log.find(m=>m.action==='POSTS_SAVE')?.value.signatureText==='Second style','posting209: close saves only the loaded target style');await p.unmount();
  }
  {
    const draft={id:'post-00000000-0000-4000-8000-000000000002',state:'draft',text:'Slow publication',source:'',includeSource:false,channel:'-1001234567890',delivery:'media',publishMode:'text',collecting:false,revision:1,items:[],createdAt:1,error:''};
    let finish,started=false;const log=[];
    const route=async m=>{log.push(m.action);if(m.action==='POSTS_LIST')return {success:true,drafts:[{...draft}],telegram:{state:'connected',supportsUrlButton:true,channels:[{id:draft.channel,label:'Archive'}]}};if(m.action==='POSTS_SAVE'){Object.assign(draft,m.value);draft.revision++;return {success:true,draft:{...draft}};}if(m.action==='POSTS_PUBLISH'){started=true;draft.state='sending';draft.revision++;return new Promise(r=>finish=r);}if(m.action==='POSTS_OVERLAY_CLOSE')return {success:true};return {success:false,error:'POST_FAILED'};};
    const p=await page('postModal',{session:[],history:[],local:{uiLanguage:'en'},postsRoute:route});
    const hostMessages=[];p.win.postMessage=message=>hostMessages.push(message.action);
    assert(p.q('.ml-post-modal > .ml-post-actions') && !p.q('.ml-post-body .ml-post-actions'), 'reference202: in-page publish/save actions stay outside the scrolling editor body');
    await p.click(p.byText('button',/^Publish to Archive$/));
    // Allow the regular poll to observe the durable sending state while the request is still unresolved.
    await emitPostChange(p);
    const close=p.byLabel('button',/^Save draft and close$/);
    assert(started && close && !close.disabled,'posting199: a slow publication does not trap the in-page editor');
    if(close)await p.click(close);
    assert(log.includes('POSTS_OVERLAY_CLOSE')&&hostMessages.join(',')==='MEDIALATCH_POST_CLOSE'&&!!p.q('[data-slot="posting-panel"]'),'posting199: closing while sending signals the outer host once and keeps the editor mounted for the fade');
    finish({success:true});await p.settle(5);await p.unmount();
  }
  for(const lang of ['en','ru']){
    const draft={id:'post-00000000-0000-4000-8000-000000000243',state:'draft',text:'Kept on failure',source:'',includeSource:false,channel:'',delivery:'media',collecting:false,revision:1,items:[],createdAt:1,error:''};
    let removed=false;const log=[];
    const route=async m=>{
      if(m.action==='POSTS_LIST')return {success:true,drafts:removed?[]:[{...draft}],telegram:{state:'disconnected',channels:[]}};
      if(m.action==='POSTS_PRESETS_LIST')return {success:true,presets:{items:[],defaults:{}}};
      log.push(m);
      if(m.action==='POSTS_REMOVE'){
        if(log.filter(a=>a.action==='POSTS_REMOVE').length===1)return {success:false,error:'STORAGE_FAILED'};
        removed=true;return {success:true};
      }
      return {success:true};
    };
    const p=await page('postModal',{session:[],history:[],local:{uiLanguage:lang},postsRoute:route});
    const hostMessages=[];p.win.postMessage=message=>hostMessages.push(message.action);
    const button=()=>p.q('[data-slot="post-remove-draft"]');
    await p.click(button());assert(!log.length,`refs239 ${lang}: embedded removal asks for confirmation`);
    await p.click(button());await p.settle(4);
    assert(p.q('#postText')?.value===draft.text && !hostMessages.length && !log.some(m=>m.action==='POSTS_OVERLAY_CLOSE'),`refs239 ${lang}: failed cleanup preserves the editor`);
    assert(log[0]?.id===draft.id && log[0]?.revision===1 && !!log[0]?.token,`refs239 ${lang}: deletion carries exact draft, revision and capability`);
    await p.click(button());await p.settle(4);
    assert(removed && log.map(m=>m.action).join(',')==='POSTS_REMOVE,POSTS_REMOVE,POSTS_OVERLAY_CLOSE' && hostMessages.join(',')==='MEDIALATCH_POST_CLOSE' && !!p.q('[data-slot="posting-panel"]'),`refs239 ${lang}: retry signals the host only after confirmed cleanup`);
    await p.unmount();
  }
  for(const lang of ['en','ru']){
    const record=rec({site:'x',filename:'original & translated.jpg'}),writes=[];
    const p=await page('quick',{session:[record],history:[],local:{uiLanguage:lang},jobs:[{id:'job-inspector',op:record.id,filename:record.filename,state:'complete',received:4,total:4,speed:0,error:'',ready:false,verifiedMime:'image/jpeg',createdAt:1,site:'x'}]}, {clipboard:{writeText:async value=>writes.push(value)}});
    const info=await p.info(p.q('[data-job="job-inspector"]'));
    assert(info?.textContent.includes('image/jpeg'),'ui199 '+lang+': the inspector shows the worker-verified MIME after staging cleanup');
    const copy=p.byLabel('button',lang==='en'?/^Copy filename$/:/^Копировать имя файла$/,info);
    await p.click(copy);assert(writes.length===1&&writes[0]===record.filename,'ui199 '+lang+': Copy filename preserves the exact displayed name');
    await p.unmount();
  }
}

async function reference202Checks(){
  for(const lang of ['en','ru']){
    const world=cloudWorld();Object.assign(world.providers.google_drive,{state:'connected',method:'oauth',label:'owner@example.test'});
    const p=await page('full',{session:[],history:[],local:{uiLanguage:lang},cloudRoute:world.route},{hash:'#storage'});
    const inspect=id=>p.q(`[data-slot="storage-option"][data-provider="${id}"] [data-slot="storage-inspect"]`);
    const mutations=()=>world.log.filter(m=>['CLOUD_SELECT','CLOUD_CONNECT','CLOUD_CONNECT_TOKEN','CLOUD_CONNECT_MEGA','CLOUD_CONNECT_TELEGRAM','CLOUD_DISCONNECT'].includes(m.action));
    assert(!p.q('#storageDetail-local').hidden && p.q('#storageDetail-google_drive').hidden && inspect('local').closest('[data-active]') && inspect('local').getAttribute('aria-expanded')==='true',`reference202 ${lang}: the inspector starts on the confirmed route`);
    const before=mutations().length;await p.click(inspect('google_drive'));await p.settle(4);
    assert(!p.q('#storageDetail-google_drive').hidden && p.q('#storageDetail-local').hidden && inspect('google_drive').getAttribute('aria-expanded')==='true' && world.backend==='local' && mutations().length===before && p.calls.localSets.length===0,`reference202 ${lang}: inspecting a connected account neither routes saves nor writes settings`);
    await p.click(p.q('#cloudName-google_drive label') || p.q('#cloudName-google_drive'));await p.settle(3);
    assert(world.backend==='local' && mutations().length===before,`reference202 ${lang}: the inspected heading is descriptive and leaves the destination alone`);
    await p.click(p.q('#storageDetail-google_drive [data-slot="storage-activate"]'));await p.settle(6);
    assert(world.backend==='google_drive' && inspect('google_drive').closest('[data-active]') && p.q('#storageDetail-google_drive [data-slot="cloud-in-use"]') && !p.q('#storageDetail-google_drive [data-slot="storage-activate"]') && mutations().filter(m=>m.action==='CLOUD_SELECT').length===1,`reference202 ${lang}: the explicit button routes once and becomes the active marker`);
    const routed=mutations().length;await p.click(inspect('mega'));await p.settle(4);
    assert(!p.q('#storageDetail-mega').hidden && !p.q('#storageDetail-mega [data-slot="storage-activate"]') && inspect('mega').querySelectorAll('[data-slot="cloud-state"]').length===1 && world.backend==='google_drive' && mutations().length===routed,`reference202 ${lang}: a disconnected service has one status and can be inspected without enabling or connecting it`);
    await p.click(p.q('[data-slot="cloud-card"][data-provider="mega"] button[aria-controls="cloudConnection-mega"]'));await p.settle(3);
    assert(p.q('[data-slot="connection-dialog"][data-provider="mega"]') && p.doc.activeElement===p.q('#cloudCredential-megaEmail') && world.backend==='google_drive' && mutations().length===routed,`reference202 ${lang}: connection still opens the private modal without routing or sending credentials`);
    await p.key(p.q('[data-slot="connection-dialog"]'),'Escape');await p.settle(4);
    assert(!p.q('[data-slot="connection-dialog"]') && p.doc.activeElement?.getAttribute('aria-controls')==='cloudConnection-mega',`reference202 ${lang}: closing credentials restores the service action focus`);
    await p.unmount();
  }
}

async function ref30PackagesChecks(){
  for(const lang of ['en','ru']){
    const now=Date.now(),capacity={state:'ok',used:0,total:25*1024**3,at:now};
    const world=cloudWorld({backend:'mega',providers:{mega:{state:'connected',method:'session',capacity},google_drive:{state:'connected',oauth:true,method:'oauth',capacity},yandex_disk:{state:'not_configured'},telegram:{state:'connected',method:'session',delivery:'document',channels:[{id:'-1001234567890',label:'Archive'}],channel:'-1001234567890'}}});
    const jobs=[{id:'job-ref30-clip',op:'op-ref30-clip',state:'complete',filename:'clip.mp4',verifiedMime:'video/mp4',received:850000,total:850000,site:'x',createdAt:now-1000},{id:'job-ref30-fail',op:'op-ref30-fail',state:'failed',filename:'failed.png',received:0,total:null,site:'x',createdAt:now-2000,error:'NETWORK_FAILED'}];
    const clip=rec({site:'x',createdAt:now-1000,updatedAt:now-100,output:{type:'video',sizeKind:'measured',sizeBytes:850000}});
    const p=await page('full',{session:[],history:[clip,rec({site:'x',state:'failed'}),rec({site:'x',state:'failed'})],jobs,local:{uiLanguage:lang,historyEnabled:true},cloudRoute:world.route},{hash:'#history'});
    const plot=p.q('[data-slot="activity-panel"]');
    assert(plot.querySelectorAll('[data-slot="activity-y-axis"] span').length===4 && plot.querySelector('path[data-series="video"]').getAttribute('stroke-dasharray') && plot.querySelector('path[data-series="video"]').getAttribute('d')===plot.querySelector('path[data-series="total"]').getAttribute('d'),`ref30 ${lang}: coincident video and total series retain dashed differentiation and measured scale`);
    const quota=p.q('[data-slot="sidebar-capacity-text"]');
    assert(quota.dataset.provider==='mega'&&quota.textContent.includes('25')&&p.q('[data-slot="sidebar-capacity-meter"] > span').style.width==='0%'&&!world.log.some(m=>m.action==='CLOUD_CAPACITY_REFRESH'),`ref30 ${lang}: selected cached provider is named, exact zero fill, no additional reads`);
    await p.type(p.q('#globalSearch'),'hidden by query');await p.click(p.q('[data-slot="overview-failures"]'));
    // StatisticsPanel moves focus on the next animation frame after navigation.
    await p.U.act(async()=>{await new Promise(resolve=>p.win.requestAnimationFrame(resolve))});
    const download=p.q('[data-slot="downloads"]')||p.q('[data-slot="results-section"]');
    assert(p.win.location.hash==='#downloads'&&p.q('#globalSearch').value===''&&download?.querySelector('[data-job="job-ref30-fail"]')&&!download.querySelector('[data-job="job-ref30-clip"]')&&p.q('[data-slot="retained-failures-hint"]')&&p.doc.activeElement===p.q('[data-slot="downloads-failed-filter"]'),`ref30 ${lang}: historical failure count opens the retained failed filter without stale query and focuses the failed filter`);
    await p.unmount();

    const storage=await page('full',{session:[],history:[],local:{uiLanguage:lang},cloudRoute:world.route},{hash:'#storage'});
    const inspect=id=>storage.q(`[data-slot="storage-option"][data-provider="${id}"] [data-slot="storage-inspect"]`);
    assert(storage.q('[data-slot="storage-quota"] [data-slot="capacity-used"]')?.textContent.includes('0'),`ref30 ${lang}: Storage visibly labels exact used bytes`);
    await storage.click(inspect('yandex_disk'));assert(storage.q('#storageDetail-yandex_disk [data-slot="provider-setup-hint"]')?.textContent.includes('app:/'),`ref30 ${lang}: unconfigured Yandex explains its app-folder destination`);
    await storage.click(inspect('telegram'));
    const card=kind=>storage.q(`[data-format-rule="${kind}"]`);
    await storage.click(card('video'));await storage.settle(4);
    assert(world.providers.telegram.delivery==='media'&&card('photo').getAttribute('aria-pressed')==='true'&&card('video').getAttribute('aria-pressed')==='true'&&card('document').getAttribute('aria-pressed')==='false',`ref30 ${lang}: Video card selects the shared Media mode`);
    await storage.click(card('document'));await storage.settle(4);
    assert(world.providers.telegram.delivery==='document'&&card('document').getAttribute('aria-pressed')==='true'&&world.log.filter(m=>m.action==='CLOUD_TELEGRAM_DELIVERY').length===2,`ref30 ${lang}: Document card uses the existing delivery action once`);
    await storage.unmount();

    const debug=await page('full',{session:[],history:[],local:{uiLanguage:lang,debugEnabled:false}},{hash:'#debug'});
    await debug.click(debug.q('[data-slot="debug-start-recording"]'));await debug.settle(4);
    assert(debug.calls.localSets.filter(v=>v.debugEnabled===true).length===1&&debug.q('#debugEnabledSwitch').getAttribute('aria-checked')==='true'&&debug.doc.activeElement===debug.q('#debugEnabledSwitch')&&!debug.q('[data-slot="debug-start-recording"]'),`ref30 ${lang}: Start recording applies the existing setting and returns focus to its switch`);
    await debug.unmount();
  }
}

async function popup206Checks(){
 for(const lang of ['en','ru']){
  const world=cloudWorld({backend:'local'});for(const id of Object.keys(world.providers))Object.assign(world.providers[id],{state:'connected',channel:'-1001234567890',channels:[{id:'-1001234567890',label:'Art Archive'}]});
  const state={session:[],history:[],local:{uiLanguage:lang},cloudRoute:world.route},p=await page('quick',state),trigger=()=>p.q('[data-slot="destination-select"]'),label=()=>trigger().querySelector('[data-slot="cloud-route-label"]');
  assert(label().textContent===(lang==='ru'?'Облако':'Cloud')&&label().querySelector('svg')&&!label().querySelector('[data-slot="storage-mark"]')&&!trigger().hasAttribute('data-active'),'popup206 '+lang+': local route shows a generic cloud icon without falsely naming a selected provider');
  for(const [id,full,short] of [['google_drive','Google Drive','Drive'],['yandex_disk',lang==='ru'?'Яндекс Диск':'Yandex Disk',lang==='ru'?'Яндекс':'Yandex'],['mega','MEGA','MEGA']]){
   await p.key(trigger(),'Enter');await p.settle(4);const menu=p.q('[data-destination-menu]'),option=p.qa('[role="menuitemradio"]',menu).find(e=>[...e.querySelectorAll('span')].some(label=>label.textContent===full));
   assert(option&&menu.textContent.includes('Google Drive')&&menu.textContent.includes('MEGA'),'popup206 '+lang+' '+id+': menu retains the full provider names');await p.key(option,'Enter');await p.settle(5);
   assert(world.backend===id&&label().textContent===short&&label().querySelector('[data-slot="storage-mark"]').dataset.provider===id&&trigger().getAttribute('aria-label').includes(full)&&trigger().title===full&&trigger().hasAttribute('data-active'),'popup206 '+lang+' '+id+': selected icon and short name follow the confirmed backend, full name remains accessible');
  }
  assert(world.log.filter(m=>m.action==='CLOUD_SELECT').length===3,'popup206 '+lang+': rendering and opening a menu never add routing writes');await p.unmount();
  const re=await page('quick',state),rt=()=>re.q('[data-slot="destination-select"]'),rl=()=>rt().querySelector('[data-slot="cloud-route-label"]');
  assert(rl().textContent==='MEGA'&&rl().querySelector('[data-provider="mega"]'),'popup206 '+lang+': reopening reflects the persisted provider');
  const changed=async()=>{await emitPostChange(re,{action:'CLOUD_CHANGED'});await re.settle(5)};
  world.backend='telegram';await changed();assert(!rl().querySelector('[data-slot="storage-mark"]')&&!rt().hasAttribute('data-active'),'popup206 '+lang+': Telegram selection clears the cloud mark instead of leaving a stale provider');
  world.backend='mega';world.providers.mega.state='reconnect';await changed();assert(rl().querySelector('[data-provider="mega"]')&&re.q('[data-slot="destination-unusable"]')&&!re.q('[data-slot="quick-route-status"]'),'popup206 '+lang+': reconnect shows the chosen provider and recovery warning without reserving an empty status slot');await re.unmount();
 }
}
async function popup203Checks(){
  for(const lang of ['en','ru']){
    const world=cloudWorld({backend:'telegram'});
    Object.assign(world.providers.telegram,{state:'connected',channel:'-1001234567890',channels:[{id:'-1001234567890',label:'Art Archive'}]});
    const empty=await page('quick',{session:[],history:[],local:{uiLanguage:lang},cloudRoute:world.route});
    await empty.key(empty.q('[data-slot="destination-select"]'),'Enter');await empty.settle(4);
    const emptyMenu=empty.q('[data-destination-menu]');
    assert(emptyMenu && empty.qa('[role="menuitem"]',emptyMenu).length===1 && !emptyMenu.querySelector('[data-slot="select-separator"]') && !empty.q('[data-slot="quick-destination"] > p'),`popup203 ${lang}: no divider above the sole connect action with only Telegram connected`);
    await empty.unmount();
    for(const id of Object.keys(world.providers))Object.assign(world.providers[id],{state:'connected',label:id,channel:'-1001234567890',channels:[{id:'-1001234567890',label:'Art Archive'}]});
    const p=await page('quick',{session:[],history:[],local:{uiLanguage:lang},cloudRoute:world.route});
    const trigger=p.q('[data-slot="destination-select"]');await p.key(trigger,'Enter');await p.settle(4);
    const menu=p.q('[data-destination-menu]');
    assert(menu?.hasAttribute('data-side') && p.qa('[role="menuitemradio"]',menu).length===3 && p.qa('[role="menuitem"]',menu).length===1 && p.qa('[data-slot="select-separator"]',menu).length===1 && !p.q('[data-slot="quick-destination"] > p'),`popup203 ${lang}: connected cloud providers have one divider above Connect cloud`);
    assert(menu.textContent.includes('Google Drive') && menu.textContent.includes('MEGA') && menu.textContent.includes(lang==='en'?'Yandex Disk':'Яндекс Диск') && !menu.textContent.includes('Telegram') && p.q('[data-slot="route-local"]').getAttribute('aria-pressed')==='true',`popup203 ${lang}: every cloud is present and Telegram is reserved for posting`);
    assert(world.backend==='telegram'&&!world.log.some(m=>m.action==='CLOUD_SELECT'),`popup203 ${lang}: opening the chooser never routes a save`);
    assert(p.doc.body.style.pointerEvents===''&&!p.doc.body.hasAttribute('data-scroll-locked')&&!p.q('#root').hasAttribute('aria-hidden'),`popup203 ${lang}: the open Cloud menu leaves the rest of the popup interactive`);
    await p.key(p.doc.activeElement,'Escape');await p.settle(3);
    assert(!p.q('[data-destination-menu]')&&p.doc.activeElement===trigger,`popup203 ${lang}: Escape closes the menu and returns focus`);
    await p.key(trigger,'Enter');
    await p.U.act(async()=>p.doc.activeElement.dispatchEvent(new p.win.KeyboardEvent('keydown',{key:'Tab',shiftKey:true,bubbles:true,cancelable:true})));
    assert(!p.q('[data-destination-menu]')&&p.doc.activeElement===trigger,`popup203 ${lang}: Shift+Tab closes the menu and focuses Cloud`);
    await p.unmount();
  }
}

// Retained originals reuse the private cache and Add file lease; no source URL is fetched.
async function savedDraft205Checks(){
 for(const denied of [false,true]){
  const draft={id:'post-00000000-0000-4000-8000-000000000205',state:'draft',text:'',source:'https://x.com/artist/status/1',author:'artist',includeSource:true,creditMode:'linked_author',channel:'',delivery:'media',collecting:false,revision:1,items:[],createdAt:1,error:''},messages=[],writes=[],reads=[];
  const fileId='job-post-00000000-0000-4000-8000-000000000205',job={id:'job-saved-205',op:'op-saved-205',filename:'original.png',state:'complete',createdAt:1,received:8,total:8};
  const state={session:[],history:[],local:{uiLanguage:'en'},jobs:[job],postsRoute:async m=>{messages.push(m);if(m.action==='POSTS_FROM_SAVE')return {success:true,draft,file:{id:job.id,op:job.op,previewOp:'retained-op'}};if(m.action==='POSTS_FILE_BEGIN')return {success:true,draft:{...draft,upload:{id:fileId}}};if(m.action==='POSTS_FILE_COMMIT'){if(m.cancel)return {success:true};if(denied)return {success:false,error:'POST_FILE_INVALID'};draft.revision++;draft.items=[{id:fileId,state:'ready',name:job.filename,mime:'image/png',size:8}];return {success:true,draft};}if(m.action==='POSTS_LIST')return {success:true,drafts:[draft],telegram:{state:'disconnected',channels:[]}};return {success:false,error:'FORBIDDEN'}}};
  const p=await page('quick',state);
  p.win.indexedDB={};
  p.win.MediaLatchThumbnails.originals=()=>({get:async(id,op)=>{reads.push({id,op});return new p.win.Blob(['original'],{type:'image/png'})}});
  const directory={getFileHandle:async id=>{
    assert(id===fileId,'ui205 retained original: worker-issued lease owns staged bytes');
    return {createWritable:async()=>({write:async f=>writes.push(f),close:async()=>{},abort:async()=>{}})};
  }};
  Object.defineProperty(p.win.navigator,'storage',{configurable:true,value:{getDirectory:async()=>({getDirectoryHandle:async name=>{
    assert(name==='medialatch-downloads','ui205 retained original: existing private staging directory');return directory;
  }})}});
  await p.click(p.q('[data-job="job-saved-205"] [data-slot="job-create-draft"]'));
  const begin=messages.find(m=>m.action==='POSTS_FILE_BEGIN');
  assert(reads.length===1&&reads[0].id===job.id&&reads[0].op==='retained-op'&&writes.length===1&&writes[0].name==='original.png'&&writes[0].type==='image/png'&&writes[0].size===8&&begin.file.size===8&&begin.revision===1,'ui205 retained original: exact cache operation and original bytes pass through the normal bounded staging lease');
  assert(p.calls.tabsCreate.at(-1)?.includes('draft='+draft.id+(denied?'&attach=1':'')+'#posting')&&!messages.some(m=>m.action==='POSTS_PUBLISH'),'ui205 retained original: '+(denied?'failed attachment retains a credited draft with an explicit Add file hint':'successful attachment opens the prepared draft without a missing-file hint')+'; neither publishes');
  assert(messages.some(m=>m.action==='POSTS_FILE_COMMIT'&&m.cancel)===denied,'ui205 retained original: a refused commit cancels its staging lease');
  await p.unmount();
 }
}
async function review205Checks(){
 for(const lang of ['en','ru']){
  for(const denied of [true,false]){
   const world=cloudWorld({backend:'local'}),a='-1001234567890',b='-1001234567899';
   Object.assign(world.providers.telegram,{state:'connected',channel:a,channels:[{id:a,label:'Channel A'},{id:b,label:'Channel B'}]});if(denied)world.fail='CLOUD_AUTH_FAILED';
   const p=await page('full',{session:[],history:[],local:{uiLanguage:lang},cloudRoute:world.route},{hash:'#storage'});
   await p.click(p.q('#storageInspect-telegram'));await p.click(p.q('#storageChannel'));const option=p.byText('[data-slot="channel-choice"] [data-slot="channel-label"]',/^Channel B$/);await p.click(option.closest('button'));await p.settle(8);
   const actions=world.log.filter(m=>['CLOUD_TELEGRAM_CHANNEL','CLOUD_SELECT'].includes(m.action));
   assert(world.backend==='local'&&world.providers.telegram.channel===(denied?a:b)&&actions.map(m=>m.action).join()==='CLOUD_TELEGRAM_CHANNEL','ui205 '+lang+': choosing the posting channel leaves the saving route alone');
   await p.unmount();
  }
  const row={id:'post-00000000-0000-4000-8000-000000000205',state:'draft',text:'caption',source:'https://x.com/artist/status/1',author:'artist',includeSource:true,creditMode:'linked_author',channel:'-1001234567890',delivery:'media',collecting:true,revision:1,items:[],createdAt:1,error:''},messages=[];
  const p=await page('postModal',{session:[],history:[],local:{uiLanguage:lang},postsRoute:async m=>{messages.push(m);return m.action==='POSTS_LIST'?{success:true,drafts:[JSON.parse(JSON.stringify(row))],telegram:{state:'connected',supportsUrlButton:true,channels:[{id:row.channel,label:'Channel B'}]}}:{success:false,error:'FORBIDDEN'}}});
  const save=()=>p.byText('button',lang==='en'?/^Save draft$/:/^Сохранить черновик$/);
  await postMetadata(p,'credits');
  assert(p.q('#post-author').disabled&&p.q('#postText').disabled&&save().disabled,'ui205 '+lang+': collecting draft locks edits and Save until trusted source preparation completes');
  await p.click(save());assert(!messages.some(m=>m.action==='POSTS_SAVE'),'ui205 '+lang+': preparing metadata cannot be saved over while collection is in flight');
  row.author='Verified author';row.collecting=false;row.revision++;
  await emitPostChange(p);
  assert(p.q('#post-author').value==='Verified author'&&!p.q('#post-author').disabled&&!p.q('#postText').disabled,'ui205 '+lang+': completed preparation exposes the trusted author and unlocks editing');await p.unmount();
 }
}
async function reference205Checks(){
 for(const lang of ['en','ru']){
  const world=cloudWorld({backend:'telegram'}),now=Date.now();
  for(const id of Object.keys(world.providers))Object.assign(world.providers[id],{state:'connected',label:id,channel:'-1001234567890',channels:[{id:'-1001234567890',label:'Art Archive'}],capacity:{state:'ok',at:now,used:1024**3,total:20*1024**3}});
  const full=await page('full',{session:[],history:[rec()],local:{uiLanguage:lang},cloudRoute:world.route},{hash:'#history'});
  const disclosure=full.q('[data-slot="stats-details-disclosure"]'),left=full.q('[data-slot="overview-summary-column"]');
  assert(disclosure && full.q('[data-slot="platform-details-toggle"]').getAttribute('aria-expanded')==='false' && ['stat-tiles','type-evidence','total-volume','stats-method'].every(slot=>disclosure.querySelector('[data-slot="'+slot+'"]')),'ui205 '+lang+': detailed statistics collapse by default and preserve the evidence DOM');
  const right=full.q('[data-slot="overview-downloads-column"]');
  assert(left.lastElementChild===full.q('[data-slot="routing-summary"]') && left.firstElementChild.contains(disclosure) && right.lastElementChild===full.q('[data-slot="overview-queue-card"]'),'ui205 '+lang+': routing follows combined activity/details and the recent queue has its own column');
  await full.mousedown(full.q('[role="tab"][data-section="saving"]'));await full.click(full.q('[data-slot="settings-view-choice"][data-section="storage"]'));await full.settle(3);
  assert(!full.q('[data-slot="storage-route-summary"]') && full.qa('[data-slot="storage-option-capacity"]').filter(e=>/free|Свободно/.test(e.textContent)).length===3,'ui205 '+lang+': no duplicate route banner; every connected cloud has a cached capacity pill');
    assert(full.qa('[data-slot="storage-option-state"]').length===6&&full.qa('[data-slot="storage-option-state"]').every(e=>e.tagName.toLowerCase()==='svg'&&e.parentElement.lastElementChild===e),'fix219 '+lang+': all six Storage options keep only their chevron in the trailing column');
  const tg=full.q('[data-slot="cloud-card"][data-provider="telegram"]');
  assert(world.backend==='telegram' && !tg.querySelector('[data-slot="storage-activate"]') && tg.querySelector('[data-slot="telegram-open-posting"]') && tg.querySelector('[data-slot="storage-session"] button[aria-controls="cloudConnection-telegram-account"]') && tg.querySelectorAll('[data-slot="telegram-format-rules"] > button[data-format-rule][aria-pressed]').length===3,'ui205 '+lang+': Telegram exposes posting and account actions without a save-route action');
  await full.mousedown(full.q('[data-section="saving"]'));await full.settle(3);
  const profiles=full.qa('[data-slot="saving-profile-choice"]');
  assert(profiles.length===4 && !profiles.some(b=>b.dataset.profile==='telegram') && profiles.find(b=>b.dataset.profile==='local').getAttribute('aria-pressed')==='true' && !world.log.some(m=>m.action==='CLOUD_SELECT'||m.action==='CLOUD_CONNECT'),'ui205 '+lang+': entering Saving shows the effective local route with no account or settings mutation');await full.unmount();
  {
    const legacy=cloudWorld({backend:'telegram'}), route=async m=>{if(m.action==='CLOUD_SELECT'){legacy.log.push({...m});return {success:false,error:'CLOUD_UNAVAILABLE'}}return legacy.route(m)};
    const f=await page('full',{session:[],history:[],local:{uiLanguage:lang},cloudRoute:route},{hash:'#storage'});
    await f.settle(5);
    assert(legacy.backend==='telegram' && !legacy.log.some(m=>m.action==='CLOUD_SELECT'),'saving destinations '+lang+': hidden Saving does not select a backend');
    await f.mousedown(f.q('[data-section="saving"]'));await f.settle(8);
    assert(legacy.backend==='telegram' && !legacy.log.some(m=>m.action==='CLOUD_SELECT') && f.q('[data-slot="saving-profile-choice"][data-profile="local"]').getAttribute('aria-pressed')==='true','saving destinations '+lang+': local fallback is effective without a destination write');
    await f.settle(8);
    assert(!legacy.log.some(m=>m.action==='CLOUD_SELECT'),'saving destinations '+lang+': fallback does not issue a route write');
    await f.click(f.q('[data-slot="settings-view-choice"][data-section="storage"]'));await f.mousedown(f.q('[data-section="saving"]'));await f.settle(8);
    assert(!legacy.log.some(m=>m.action==='CLOUD_SELECT'),'saving destinations '+lang+': reopening makes no route write');await f.unmount();
    const connected=cloudWorld({backend:'google_drive',providers:{google_drive:{oauth:true,state:'connected',method:'oauth',label:'owner'}}});
    const g=await page('full',{session:[],history:[],local:{uiLanguage:lang},cloudRoute:connected.route},{hash:'#saving'});await g.settle(5);
    assert(connected.backend==='google_drive' && !connected.log.some(m=>m.action==='CLOUD_SELECT') && g.q('[data-slot="saving-profile-choice"][data-profile="google_drive"]').getAttribute('aria-pressed')==='true' && g.q('#subfolderInput'),'saving destinations '+lang+': connected cloud remains selected with folder controls');await g.unmount();
  }
  world.backend='telegram';const q=await page('quick',{session:[],history:[],local:{uiLanguage:lang},cloudRoute:world.route});
  assert(q.q('[data-slot="route-local"]').getAttribute('aria-pressed')==='true' && q.q('[data-slot="route-local"]').className.includes('ml-selected') && !q.q('[data-slot="route-telegram"]') && !q.q('[data-slot="destination-select"]').hasAttribute('data-active'),'ui212 '+lang+': legacy Telegram routing resolves to This PC, outside Cloud');
  await q.click(q.q('[data-slot="route-local"]'));assert(world.backend==='local' && !q.q('[data-slot="route-telegram"]'),'ui205 '+lang+': explicit local selection persists This PC');await q.unmount();
  const draft={id:'post-00000000-0000-4000-8000-000000000205',state:'draft',text:'',source:'https://x.com/artist/status/1',author:'artist',includeSource:true,creditMode:'linked_author',channel:'',delivery:'media',collecting:false,revision:1,items:[],createdAt:1,error:''},messages=[];
  const p=await page('quick',{session:[],history:[],local:{uiLanguage:lang},jobs:[{id:'job-saved-205',op:'op-saved-205',filename:'art.png',state:'complete',createdAt:1,received:4,total:4}],postsRoute:async m=>{messages.push(m);return m.action==='POSTS_FROM_SAVE'?{success:true,draft,file:null}:{success:false,error:'FORBIDDEN'}}});
  await p.click(p.q('[data-job="job-saved-205"] [data-slot="job-create-draft"]'));
  assert(messages.filter(m=>m.action==='POSTS_FROM_SAVE').length===1 && Object.keys(messages.find(m=>m.action==='POSTS_FROM_SAVE')).sort().join()==='action,id,op' && p.calls.tabsCreate.at(-1)?.includes('draft='+draft.id+'&attach=1#posting') && !messages.some(m=>m.action==='POSTS_PUBLISH'),'ui205 '+lang+': one completed-save action prepares a draft; missing bytes request explicit attachment, never a source fetch or publication');await p.unmount();
 }
}

async function mass217AddendumChecks(){
  for(const lang of ['en','ru']){
    const empty=await page('full',{session:[],history:[],jobs:[],local:{uiLanguage:lang}},{hash:'#downloads'});
    assert(empty.q('[data-slot="downloads-filters"]')&&empty.qa('[data-slot="downloads-view"] button').length===2&&empty.qa('[data-slot="downloads-grouping"] button').length===2,'mass217 '+lang+': empty Downloads retains its complete toolbar');
    await empty.click(empty.qa('[data-slot="downloads-view"] button')[1]);assert(empty.q('[data-slot="empty"]')&&!empty.q('[data-slot="copy-visible-links"]'),'mass217 '+lang+': changing an empty view is safe and cannot copy nonexistent sources');await empty.unmount();
    const quick=await page('quick',{session:[],history:[],local:{uiLanguage:lang}});
    const search=quick.q('[type="search"]');assert(search.placeholder===(lang==='en'?'Search downloads…':'Поиск загрузок…')&&search.classList.contains('text-ellipsis')&&quick.doc.querySelector('label[for="'+search.id+'"]').textContent.includes(lang==='en'?'author':'автора'),'mass217 '+lang+': compact placeholder fits without weakening the full accessible search label');await quick.unmount();
    const item={id:'job-post-00000000-0000-4000-8000-000000000217',name:'first.png',state:'ready',mime:'image/png',size:3},draft={id:'post-00000000-0000-4000-8000-000000000217',state:'draft',revision:1,text:'Caption',source:'',includeSource:false,channel:'-1001234567890',delivery:'media',spoiler:false,items:[item]},log=[];let lease,failWrite=false;
    const route=async m=>{log.push(m);if(m.action==='POSTS_LIST')return {success:true,drafts:[structuredClone(draft)],telegram:{state:'connected',supportsUrlButton:true,channels:[{id:draft.channel,label:'Archive'}]}};if(m.action==='POSTS_SAVE'){Object.assign(draft,m.value);draft.revision++;return {success:true,draft:structuredClone(draft)}};if(m.action==='POSTS_FILE_BEGIN'){lease={id:'job-post-00000000-0000-4000-8000-'+String(300+log.length).padStart(12,'0'),name:m.file.name,mime:m.file.mime,size:m.file.size};return {success:true,draft:{...draft,upload:lease}};}if(m.action==='POSTS_FILE_COMMIT'){if(!m.cancel){draft.items.push({...lease,state:'ready'});draft.revision++;}return {success:true,draft:structuredClone(draft)};}return {success:false,error:'POST_INVALID'};};
    let p=await page('postModal',{session:[],history:[],local:{uiLanguage:lang},postsRoute:route});
    Object.defineProperty(p.win.navigator,'storage',{configurable:true,value:{getDirectory:async()=>({getDirectoryHandle:async()=>({getFileHandle:async()=>({createWritable:async()=>({write:async()=>{if(failWrite)throw Error('QUOTA');},close:async()=>{},abort:async()=>{}})})})})}});
    const drop=async files=>{const e=new p.win.Event('drop',{bubbles:true,cancelable:true});Object.defineProperty(e,'dataTransfer',{value:{files}});await p.U.act(async()=>p.q('[data-slot="post-add-tile"]').dispatchEvent(e));await p.settle(12);return e;};
    assert(p.q('[data-slot="post-attached-media"]>[data-slot="post-add-tile"]')&&!p.q('[data-slot="post-filmstrip"]>[data-slot="post-add-tile"]'),'mass217 '+lang+': add and paste stay outside the scrollable filmstrip');
    const file=new p.win.File(['abc'],'dropped.png',{type:'image/png'});await drop([file,file]);
    assert(draft.items.length===1&&!log.some(m=>m.action==='POSTS_FILE_BEGIN')&&p.text().includes(lang==='en'?'one file at a time':'по одному файлу'),'mass217 '+lang+': multiple-file drop is explicitly rejected without silent truncation');
    await p.type(p.q('#postText'),'Unsaved caption before drop');await drop([file]);
    assert(draft.items.length===2&&draft.text==='Unsaved caption before drop'&&log.findIndex(m=>m.action==='POSTS_SAVE')<log.findIndex(m=>m.action==='POSTS_FILE_BEGIN'),'mass217 '+lang+': dropping one file saves the exact unsaved caption before the normal worker lease');
    failWrite=true;await drop([file]);assert(draft.items.length===2&&log.some(m=>m.action==='POSTS_FILE_COMMIT'&&m.cancel)&&p.q('#postText').value===draft.text,'mass217 '+lang+': failed file write cancels its lease and retains existing media and caption');
    failWrite=false;
    const paste=async files=>{const e=new p.win.Event('paste',{bubbles:true,cancelable:true});Object.defineProperty(e,'clipboardData',{value:{files}});await p.U.act(async()=>p.q('[data-slot="post-add-tile"] button').dispatchEvent(e));await p.settle(12);return e;};
    const beforePaste=draft.items.length,begins=log.filter(m=>m.action==='POSTS_FILE_BEGIN').length;
    await paste([file,file]);assert(draft.items.length===beforePaste&&log.filter(m=>m.action==='POSTS_FILE_BEGIN').length===begins,'mass217 '+lang+': paste tile rejects multiple files without bubbling a silent first-file upload');
    await paste([file]);assert(draft.items.length===beforePaste+1&&log.filter(m=>m.action==='POSTS_FILE_BEGIN').length===begins+1,'mass217 '+lang+': one paste gesture creates exactly one attachment lease');
    await p.click(p.q('[data-slot="post-options-trigger"]'));
    const spoiler=p.q('.ml-post-preview [data-slot="post-spoiler-toggle"]');
    assert(spoiler?.getAttribute('aria-pressed')==='false'&&!p.q('[data-slot="post-spoiler-reveal"]'),'mass217 '+lang+': Telegram media starts with its spoiler off');
    assert(spoiler.textContent===''&&spoiler.getAttribute('aria-label')===(lang==='en'?'Media spoiler':'Спойлер для медиа'),'mass217 '+lang+': spoiler button has a compact icon and an accessible label');
    assert(!p.qa('[data-slot="post-options-list"] label').some(label=>label.textContent===spoiler.getAttribute('aria-label')),'mass217 '+lang+': only the preview offers the spoiler setting');
    await p.click(spoiler);
    const writes=log.filter(m=>m.action==='POSTS_SAVE').length,reveal=()=>p.q('[data-slot="post-spoiler-reveal"]');assert(reveal()?.parentElement.hasAttribute('data-spoiler'),'mass217 '+lang+': enabled spoiler starts hidden in preview');
    await p.click(reveal());assert(reveal().getAttribute('aria-pressed')==='true'&&!reveal().parentElement.hasAttribute('data-spoiler')&&log.filter(m=>m.action==='POSTS_SAVE').length===writes,'mass217 '+lang+': revealing is local preview state, never an implicit save');
    await p.click(reveal());assert(reveal().parentElement.hasAttribute('data-spoiler'),'mass217 '+lang+': the preview can be hidden again');
    await p.click(p.byText('button',lang==='en'?/^Save draft$/:/^Сохранить черновик$/));assert(draft.spoiler===true&&!log.some(m=>m.action==='POSTS_PUBLISH'),'mass217 '+lang+': explicit Save keeps spoiler enabled and does not publish');await p.unmount();
    p=await page('postModal',{session:[],history:[],local:{uiLanguage:lang},postsRoute:route});assert(p.q('[data-slot="post-spoiler-reveal"]')?.parentElement.hasAttribute('data-spoiler'),'mass217 '+lang+': reopening resets reveal without changing the persisted spoiler');await p.unmount();
  }
}

async function refs214PostingSelectionChecks(){
  for(const lang of ['en','ru']){
    const items=[1,2,3].map(n=>({id:'job-post-00000000-0000-4000-8000-'+String(n).padStart(12,'0'),name:'2026-11-19_17-00-00_photo-'+n+'.png',mime:'image/png',size:123,state:'ready'}));
    const draft={id:'post-00000000-0000-4000-8000-000000000214',state:'draft',text:'Selected caption',source:'https://x.com/artist/status/123',author:'artist',includeSource:true,channel:'-1001234567890',delivery:'media',collecting:false,revision:1,items,createdAt:1,error:''},log=[];
    const route=async m=>{log.push(m);if(m.action==='POSTS_LIST')return {success:true,drafts:[structuredClone(draft)],telegram:{state:'connected',supportsUrlButton:true,channels:[{id:draft.channel,label:'Archive'}]}};if(m.action==='POSTS_SAVE'){Object.assign(draft,m.value);draft.revision++;return {success:true,draft:structuredClone(draft)}};return {success:false,error:'POST_FAILED'}};
    let p=await page('postModal',{session:[],history:[],local:{uiLanguage:lang},postsRoute:route});await p.settle(5);
    assert(p.qa('[data-slot="post-filmstrip"]>li[data-included]').length===3&&!p.q('#postPublishMode'),'refs214 '+lang+': filmstrip retains every attachment and replaces the redundant Publication select');
    assert(p.qa('.ml-post-album > .ml-post-media').length===3,'refs214 '+lang+': album slots exist before preview bytes load');
    assert(p.q('[data-slot="post-attachment-limit"]')?.textContent==='3 / 10','ref30 '+lang+': attachment count remains separate from selection');
    const file=p.q('[data-slot="post-filmstrip"] [data-slot="file-name"]');
    assert(file?.title===items[0].name&&file.querySelector('[data-slot="file-name-tail"]')?.textContent==='photo-1.png','attachment name '+lang+': generated prefix yields to filename, complete name remains available');
    await postMetadata(p,'button');
    assert(p.q('[data-slot="post-use-source"]')?.disabled&&!p.q('[data-slot="post-url-button-preview"]'),'ref30 '+lang+': album cannot use the source shortcut or preview a URL button');
    const delivery=()=>p.qa('.ml-post-delivery button');assert(delivery().length===3,'refs214 '+lang+': one Media / Document / Text only group');
    await p.click(p.byText('button',lang==='en'?/^Only #2$/:/^Только №2$/));
    assert(!p.q('.ml-post-album')&&p.q('.ml-post-media'),'refs214 '+lang+': a single selected attachment keeps its original preview proportions');
    assert(p.qa('[data-slot="post-filmstrip"] [role="checkbox"][data-state="checked"]').length===1&&p.qa('[data-slot="post-filmstrip"]>li[data-included]').length===3,'refs214 '+lang+': Only #2 changes inclusion without deleting the other two files');
    await p.click(p.q('[data-slot="post-use-source"]'));
    assert(p.q('#postButtonUrl').value===draft.source&&!log.some(m=>m.action==='POSTS_SAVE'||m.action==='POSTS_PUBLISH'),'ref30 '+lang+': source shortcut fills the validated draft URL without sending or saving');
    await p.type(p.q('#postButtonUrl'),'');
    const only=()=>p.qa('[data-slot="post-only-item"]');
    assert(!only()[1].disabled&&only()[1].textContent===(lang==='en'?'Select all':'Выбрать все'),'mass217 '+lang+': selected-only tile offers the inverse action');
    await p.click(only()[1]);
    assert(p.qa('[data-slot="post-filmstrip"] [role="checkbox"][data-state="checked"]').length===3,'mass217 '+lang+': the same tile restores all attachments without deleting bytes');
    await p.click(only()[1]);
    await p.click(delivery()[2]);assert(p.q('[data-slot="post-embed-settings"]')&&!p.q('[data-slot="post-optimize-hint"]'),'refs214 '+lang+': Text only exposes webpage preview settings');
    await p.click(delivery()[1]);assert(p.qa('[data-slot="post-embed-settings"] [data-embed]').every(button=>button.disabled),'Document delivery keeps link preview controls inactive');
    await p.click(delivery()[0]);assert(p.q('[data-slot="post-embed-settings"]')&&p.qa('[data-slot="post-filmstrip"] [role="checkbox"][data-state="checked"]').length===1,'refs214 '+lang+': returning to Media preserves the exact selected item');
    await postMetadata(p,'signature');await p.type(p.q('#post-signatureText'),'[Archive](https://t.me/art_archive)');await postMetadata(p,'credits');
    assert(p.q('#post-signatureText')?.closest('[inert]')&&!p.q('[data-slot="post-credits"]').closest('[inert]')&&p.q('[data-slot="post-meta-signature-trigger"]').textContent.includes('Archive'),'refs214 '+lang+': one metadata editor is interactive; the closed trigger retains a live signature summary');
    await p.click(p.byText('button',lang==='en'?/^Save draft$/:/^Сохранить черновик$/));await p.settle(5);
    assert(JSON.stringify(draft.excludedItems)===JSON.stringify([items[0].id,items[2].id])&&draft.items.length===3&&!log.some(m=>m.action==='POSTS_PUBLISH'),'refs214 '+lang+': Save persists exact exclusions and never publishes');
    await p.unmount();p=await page('postModal',{session:[],history:[],local:{uiLanguage:lang},postsRoute:route});await p.settle(5);
    assert(p.qa('[data-slot="post-filmstrip"] [role="checkbox"][data-state="checked"]').length===1,'refs214 '+lang+': reopening restores the selection');
    await p.click(p.qa('[data-slot="post-filmstrip"] [role="checkbox"]')[1]);
    const publish=()=>p.byText('button',lang==='en'?/^Publish to Archive$/:/^Опубликовать в Archive$/);
    assert(publish()?.disabled&&p.text().includes(lang==='en'?'Select an attachment':'Выберите вложение'),'refs214 '+lang+': all-off Media is visibly blocked before publication');
    await p.click(p.byText('button',lang==='en'?/^Select all$/:/^Выбрать все$/));assert(p.qa('[data-slot="post-filmstrip"] [role="checkbox"][data-state="checked"]').length===3&&!publish()?.disabled,'refs214 '+lang+': Select all re-includes retained items');
    await postMetadata(p,'button');await p.type(p.q('#postButtonText'),'Open source');await p.type(p.q('#postButtonUrl'),'https://example.org/art');
    assert(p.q('[data-slot="post-clear-button"]')&&publish()?.disabled,'mass217 '+lang+': album button conflict offers an explicit recovery action');
    await p.click(delivery()[1]);await p.click(delivery()[2]);
    await p.click(p.qa('[data-slot="post-filmstrip"] [role="checkbox"]')[0]);
    await p.click(p.byText('button',lang==='en'?/^Save draft$/:/^Сохранить черновик$/));
    assert(draft.publishMode==='text'&&draft.delivery==='document'&&!p.q('[data-slot="post-clear-button"]'),'mass217 '+lang+': attachment changes and saving Text only retain document preference without album warning');
    await p.click(delivery()[1]);
    assert(p.q('[data-slot="post-clear-button"]')&&publish()?.disabled,'mass217 '+lang+': returning to a document album restores its warning');
    await p.click(p.q('[data-slot="post-clear-button"]'));
    assert(p.q('#postButtonText').value===''&&p.q('#postButtonUrl').value===''&&!publish()?.disabled,'mass217 '+lang+': one explicit action clears label and URL together and unblocks publishing');
    await p.click(p.byText('button',lang==='en'?/^Save draft$/:/^Сохранить черновик$/));
    assert(draft.delivery==='document'&&draft.buttonText===''&&draft.buttonUrl===''&&!log.some(m=>m.action==='POSTS_PUBLISH'),'mass217 '+lang+': recovery persists only on Save and never sends a post');
    await p.unmount();
    p=await page('postModal',{session:[],history:[],local:{uiLanguage:lang},postsRoute:route});await p.settle(5);
    assert(p.qa('.ml-post-delivery button')[1].getAttribute('aria-pressed')==='true','mass217 '+lang+': reopening restores saved document delivery');await postMetadata(p,'button');
    assert(p.q('#postButtonText').value===''&&p.q('#postButtonUrl').value==='','mass217 '+lang+': reopening retains both cleared button fields');await p.unmount();
  }
}

async function navReveal223Checks(){

    const rect = (l, r) => ({ left: l, right: r, top: 0, bottom: 40, width: r - l, height: 40, x: l, y: 0 });
    const geometry = (query) => (win) => {
      const left = new WeakMap(), proto = win.HTMLElement.prototype;
      Object.defineProperty(proto, 'scrollLeft', { configurable: true, get() { return left.get(this) || 0; }, set(v) { left.set(this, Math.max(0, Math.min(650, v))); } });
      Object.defineProperty(proto, 'scrollWidth', { configurable: true, get() { return this.getAttribute('data-slot') === 'app-nav' ? 1040 : 0; } });
      Object.defineProperty(proto, 'clientWidth', { configurable: true, get() { return this.getAttribute('data-slot') === 'app-nav' ? 390 : 0; } });
      proto.getBoundingClientRect = function () {
        if (this.getAttribute('data-slot') === 'app-nav') return rect(0, 390);
        if (this.getAttribute('role') === 'tab') { const list=this.closest('[data-slot="app-nav"]');const x = [...list.querySelectorAll('[role="tab"]')].indexOf(this) * 130 - list.scrollLeft; return rect(x, x + 130); }
        return rect(0, 0);
      };
      win.scrollTo = () => { win.__pageScrolled = true; };
      win.matchMedia = (text) => text === '(min-width: 768px)' ? query : { matches: false, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} };
    };
    const query = { matches: false, listeners: [], addEventListener(type, fn) { this.listeners.push(fn); }, removeEventListener() {} };
    const p = await page('full', { session: [], history: [], local: { uiLanguage: 'en' } }, { hash: '#updates', prepareWindow: geometry(query) });
    const list = () => p.q('[data-slot="app-nav"]'), before = p.win.scrollY;
    assert(list().scrollLeft === 544 && p.doc.activeElement === p.doc.body && p.scrolled.length === 0 && !p.win.__pageScrolled && p.win.scrollY === before, 'UI139-01: a cold #updates hash reveals the selected tab inside the narrow row (right edge + 24px) with no focus move, page scroll or scrollIntoView');
    await p.changeHash('#history');
    assert(list().scrollLeft === 0 && p.scrolled.length === 0, 'UI139-01: a later selection of the first tab brings it back into view (clamped at the row start)');
    await p.changeHash('#downloads');
    assert(list().scrollLeft === 0, 'UI139-01: an already visible selected tab does not move the row (scrollLeft ' + list().scrollLeft + ', selected ' + p.qa('[role="tab"][aria-selected="true"]').map((t) => t.getAttribute('data-section')) + ')');
    // wide: the same page is the vertical list and is never scrolled sideways; switching to narrow reveals the selected tab
    query.matches = true;
    for (const fn of query.listeners) await p.U.act(async () => { fn({ matches: true }); });
    await p.changeHash('#debug');
    assert(list().scrollLeft === 0 && p.qa('[role="tab"][aria-selected="true"]').length === 1, 'UI139-01: a wide page leaves the list at its start whatever tab is selected');
    query.matches = false;
    for (const fn of query.listeners) await p.U.act(async () => { fn({ matches: false }); });
    await p.settle(4);
    assert(list().scrollLeft === 650 && p.doc.activeElement === p.doc.body && p.scrolled.length === 0, 'UI139-01: the wide-to-narrow switch reveals the selected last tab (to the row end)');
    await p.unmount();

}

async function creator223Checks(){
  for(const lang of ['en','ru']){
    const copied=[];
    const p=await page('full',{session:[],history:[],local:{uiLanguage:lang}},{hash:'#history',clipboard:{writeText:async value=>copied.push(value)}});
    assert(!p.q('[data-slot="sidebar-author"]') && p.q('[data-slot="sidebar-summary"]'), 'creator223 '+lang+': sidebar author card is removed to protect short viewports');
    await p.click(p.q('[data-slot="about-trigger"]'));
    const card=p.q('[data-slot="about-developer"]');
    assert(card && card.querySelector('img').getAttribute('src')==='../icons/creator.png','creator223 '+lang+': local avatar and author card live in About');
    const links=[...card.querySelectorAll('a')];
    assert(links.map(a=>a.href).join('|')==='https://noiz.bio/fs0x1337|https://boosty.to/fs0x1337|https://dalink.to/fs0x1337|https://pay.cloudtips.ru/p/da0d3dbe'&&links.every(a=>a.rel==='noopener noreferrer'&&a.target==='_blank'),'creator223 '+lang+': approved developer links open safely in a new tab');
    assert(card.querySelector('[data-brand="donationalerts"]').textContent.includes(lang==='en'?'Support the author on DonationAlerts':'Поддержать автора на DonationAlerts')&&card.querySelector('[data-brand="cloudtips"]').textContent.includes(lang==='en'?'Donate via SBP or with a Russian bank card':'Донат по СБП или с карты российского банка'),'creator223 '+lang+': donation methods have localized subtitles');
    assert(card.querySelector('a[href="https://noiz.bio/fs0x1337"]').textContent.includes('Bio')&&!/noiz\.bio|@vk\.com|Email|Копировать/.test(card.textContent),'author224 '+lang+': first reference retains Bio and Boosty without a visible address');
    assert(!card.querySelector('button,[role="status"]')&&copied.length===0,'author224 '+lang+': email action and its async clipboard state are removed');
    assert(card.textContent.includes('fs0x1337'),'author224 '+lang+': creator fs0x1337 is identified');
    await p.unmount();
  }
}

async function obsidian223Checks(){
  for(const lang of ['en','ru']){
    const p=await page('full',{session:[],history:[],local:{uiLanguage:lang,uiTheme:'obsidian',subfolder:'Keep',xAuthorFolders:true,folderOrganizationMode:'by_site_and_type'}},{hash:'#saving'});
    assert(p.doc.documentElement.dataset.theme==='obsidian'&&p.tabs().length===8&&p.qa('[data-slot="nav-group-label"]').length===3&&p.q('[data-slot="about-header-trigger"]'),'obsidian223 '+lang+': six-theme choice and eight grouped entries and the header About shortcut');
    const modes=()=>p.qa('[data-slot="settings-workspace-tabs"] button');
    await p.type(p.q('#subfolderInput'),'Unsaved');await p.click(modes()[1]);
    assert(!p.q('[data-slot="storage"]').hidden&&p.q('[data-slot="storage-workspace"]')&&p.settings.store.getState().subfolder==='Unsaved'&&p.calls.localSets.length===0,'obsidian223 '+lang+': Storage opens without saving or losing the folder draft');
    await p.click(modes()[0]);
    const authors=p.q('[data-slot="author-folders"]');assert(!authors.open&&authors.querySelector('summary [data-slot="author-count"]'),'obsidian223 '+lang+': author choices start collapsed with an honest selected count');
    await p.click(p.q('[data-slot="path-crumb"][data-target="author"]'));
    assert(authors.open&&p.doc.activeElement===p.q('#authorFoldersLabel'),'obsidian223 '+lang+': author shortcut reveals and focuses the configuration');
    await p.U.act(async()=>{p.settings.setField('folderOrganizationMode','custom');p.settings.setField('customFolderTemplate','{site}/{site}')});await p.settle();
    let levels=p.qa('[data-slot="folder-simple-chain"] [data-slot="folder-token"]');assert(levels.length===2&&levels.every(b=>b.dataset.token==='site'),'notion222 '+lang+': repeated site levels render as distinct controls');
    await p.click(levels[0]);levels=p.qa('[data-slot="folder-simple-chain"] [data-slot="folder-token"]');assert(levels.length===1&&p.settings.store.getState().customFolderTemplate==='{site}','notion222 '+lang+': removing one repeated level retains its peer');
    await p.mousedown(p.q('[data-section="history"]'));
    assert(p.q('[data-slot="storage"] [data-slot="local-data"] [data-slot="settings-transfer"]')&&!p.q('[data-slot="saving-policy"] [data-slot="settings-transfer"]'),'obsidian223 '+lang+': settings backups live in Storage, retaining the same draft controller');
    await p.U.act(async()=>{p.win.location.hash='#storage'});await p.settle();
    assert(modes()[1].getAttribute('aria-pressed')==='true'&&p.settings.store.getState().subfolder==='Unsaved','obsidian223 '+lang+': old Storage deep link and unsaved Saving draft survive');
    assert(p.qa('[data-slot="storage-inspect"]').every(b=>!b.hasAttribute('aria-label')&&b.textContent.trim()),'notion222 '+lang+': provider state/account text remains in the inspection button name');
    const eye=p.q('[data-slot="account-visibility"]');assert(!eye.hasAttribute('aria-pressed'),'notion222 '+lang+': Show/Hide accounts uses action wording without a second toggle signal');
    await p.mousedown(p.q('[data-section="debug"]'));const control=p.q('#debugHideRoutine');assert(p.doc.getElementById(control.getAttribute('aria-describedby'))?.textContent,'notion222 '+lang+': routine filter hint is available to assistive technology');
    await p.unmount();
    const r=rec({site:'x',filename:'timeline.jpg'}),j={id:'job-notion222',op:r.id,site:'x',filename:r.filename,state:'complete',createdAt:r.createdAt,received:1000,total:1000,location:'browser'};
    const d=await page('full',{session:[r],history:[],jobs:[j],local:{uiLanguage:lang}},{hash:'#downloads'});
    await d.click(d.qa('[data-slot="downloads-grouping"] button')[1]);
    const destination=d.q('[data-slot="row-destination"]');assert(destination?.querySelector('[data-slot="job-site"]')&&!destination.className.includes('max-lg:hidden'),'notion222 '+lang+': Timeline site identity remains visible at narrow widths');
    await d.click(d.qa('[data-slot="downloads-view"] button')[1]);assert(d.qa('[data-slot="gallery-site"]').length===1&&!d.q('[data-slot="job-site"]'),'notion222 '+lang+': Gallery has one site label per card');await d.unmount();
    const overview=await page('full',{session:[],history:[],jobs:[j],local:{uiLanguage:lang}},{hash:'#history'});await overview.click(overview.q('[data-slot="job-info"]'));
    assert(overview.q('[data-slot="job-info-content"][role="dialog"]')&&!overview.q('[data-slot="job-info-drawer"]'),'obsidian223 '+lang+': Overview opens the shared compact file information popover');
    await overview.key(overview.doc.activeElement,'Escape');assert(!overview.q('[data-slot="job-info-content"]')&&overview.doc.activeElement===overview.q('[data-slot="job-info"]'),'obsidian223 '+lang+': Escape closes file details and restores its trigger focus');await overview.unmount();
  }
}

async function refs222Checks(){
  for(const lang of ['en','ru']){
    const events=[['start','info','offscreen','request'],['ok','info','offscreen','request'],['failed','error','offscreen','request'],['start','warn','offscreen','request'],['start','info','resolve','media']].map(([out,lvl,comp,act],i)=>({t:Date.now()+i,seq:i+1,src:'worker',out,lvl,comp,act}));
    const state={session:[],history:[],local:{uiLanguage:lang,debugEnabled:true},debug:{events}};
    const p=await page('full',state,{hash:'#debug'});await p.settle(5);
    assert(p.qa('[data-slot="debug-event"]').length===4&&p.q('#debugHideRoutine').getAttribute('aria-checked')==='true','refs222 '+lang+': default noise filter hides only routine info/debug starts');
    assert(p.qa('[data-slot="debug-event"][data-out="failed"]').length===1&&p.qa('[data-slot="debug-event"][data-out="start"]').length===2,'refs222 '+lang+': failures, warning starts and unrelated starts remain visible');
    const outcome=p.q('[data-slot="debug-event"][data-out="start"] summary > span:last-child');
    assert(outcome.classList.contains('text-muted-foreground')&&!outcome.classList.contains('text-ring'),'refs222 '+lang+': started operations have neutral outcome color');
    await p.click(p.q('#debugHideRoutine'));
    assert(p.qa('[data-slot="debug-event"]').length===5&&state.debug.events.length===5&&p.q('[data-slot="debug-kept"]').textContent.includes('5'),'refs222 '+lang+': noise filter is reversible and keeps the actual journal/count intact');
    await p.unmount();
    const id='post-00000000-0000-4000-8000-000000000222',draft={id,state:'draft',revision:1,text:'Art',includeSource:true,source:'https://x.com/a/status/123',channel:'-1001234567890',items:[{id:'job-post-00000000-0000-4000-8000-000000000222',name:'art.jpg',state:'ready',mime:'image/jpeg',size:10}]};
    const editor=await page('full',{session:[],history:[],local:{uiLanguage:lang},postsRoute:async m=>m.action==='POSTS_LIST'?{success:true,drafts:[draft],telegram:{state:'connected',supportsUrlButton:true,channels:[{id:draft.channel,label:'Archive'}]}}:{success:false}},{hash:'#posting',search:'?draft='+id});await editor.settle(5);
    assert(editor.q('.ml-post-draft').textContent.includes(lang==='en'?'1 file':'1 файл')&&!editor.q('.ml-post-draft').textContent.includes(lang==='en'?'1 files':'1 файлов'),'refs222 '+lang+': draft row uses the singular file form');
    await postMetadata(editor,'credits');
    const extra=editor.q('[data-slot="post-extra-credits"]');
    assert(extra?.querySelector('#post-fandom')&&extra.querySelector('#post-translator')&&extra.previousElementSibling.previousElementSibling.contains(editor.q('#authorLinkText'))&&!editor.byText('button',lang==='en'?/^FD \/ translation credit$/:/^FD \/ перевод$/),'refs222 '+lang+': empty fandom and translation fields stay visible directly below link destination/text');
    await editor.type(editor.q('#post-fandom'),'Artwork');await postMetadata(editor,'signature');await postMetadata(editor,'credits');
    assert(editor.q('#post-fandom').value==='Artwork'&&draft.fandom===undefined,'refs222 '+lang+': toggling metadata sections keeps the edited credit without persisting it');await editor.unmount();
    const world=cloudWorld();
    for(const id of ['google_drive','yandex_disk','mega'])Object.assign(world.providers[id],{state:'connected',label:'owner@example.test',capacity:{state:'ok',at:Date.now(),used:1024**3,total:20*1024**3}});
    world.providers.yandex_disk.label='fixture@example.test';world.providers.mega.label='fixture';
    Object.assign(world.providers.telegram,{state:'connected',label:'@TestFixture_bot'});
    const accounts=['owner@example.test','fixture@example.test','fixture','@TestFixture_bot'],maskedAccounts=['o***@example.test','f***@example.test','f***','@T***'];
    const layout=await page('full',{session:[],history:[],local:{uiLanguage:lang,subfolder:'Media',xAuthorFolders:true,folderOrganizationMode:'by_site_and_type'},cloudRoute:world.route},{hash:'#saving'});
    const chain=()=>layout.q('[data-slot="folder-simple-chain"]'),pool=()=>layout.q('[data-slot="folder-simple-pool"]');
    assert(layout.qa('[data-slot="folder-token"]',chain()).every(b=>b.getAttribute('aria-pressed')==='true')&&layout.qa('[data-slot="folder-token"]',pool()).every(b=>b.getAttribute('aria-pressed')==='false')&&!pool().querySelector('[data-slot="folder-separator"]'),'refs222 '+lang+': selected path and available levels have distinct groups without stray separators');
    const order=()=>layout.qa('[data-slot="folder-token"]',chain()).map(b=>b.dataset.token);
    await layout.click(layout.q('[data-token="author"]',chain()).parentElement.querySelector('[data-slot="folder-reorder"]'));
    assert(order().join()==='author,site,type'&&layout.settings.store.getState().customFolderTemplate==='{author}/{site}/{type}'&&layout.calls.localSets.length===0,'refs222 '+lang+': earlier arrow changes the shared draft order without saving');
    await layout.click(layout.q('[data-output-kind="subfolder"]'));
    assert(layout.doc.activeElement===layout.q('#subfolderInput')&&!layout.q('[data-slot="path-crumbs"]').hasAttribute('aria-hidden'),'refs222 '+lang+': subfolder breadcrumb is an accessible focus shortcut');
    await layout.click(layout.q('[data-slot="path-crumb"][data-target="author"]'));
    assert(layout.doc.activeElement===layout.q('#authorFoldersLabel'),'refs222 '+lang+': author shortcut focuses its section');
    await layout.mousedown(layout.q('[data-section="notifications"]'));
    const stage=layout.q('[data-slot="notice-stage"]'),placement=layout.q('[data-slot="example-placement"]');
    assert(stage.querySelectorAll('[data-slot="corner-option"]').length===4&&!stage.querySelector('[data-slot="notice-viewport"] [data-slot="corner-option"]'),'refs222 '+lang+': corner selectors live in the notice stage outside the inner toast viewport');
    await layout.click(layout.q('[data-slot="corner-option"][data-corner="top-left"]'));
    assert(layout.q('[data-slot="example-placement"]')===placement&&placement.dataset.corner==='top-left','refs222 '+lang+': moving the example retains the toast element');
    await layout.mousedown(layout.q('[role="tab"][data-section="saving"]'));await layout.click(layout.q('[data-slot="settings-view-choice"][data-section="storage"]'));
    assert(layout.q('[data-slot="storage"] [data-slot="local-data"] [data-slot="settings-transfer"]'),'refs222 '+lang+': transfer settings are in Local data');
    const quotas=layout.qa('[data-slot="storage-option-capacity"]');
    assert(quotas.length===3&&quotas.every(q=>q.parentElement.dataset.slot==='storage-option-title'&&q.parentElement.querySelector('strong')&&q.nextElementSibling===null),'refs222 '+lang+': each cached quota shares the provider name row, above the account label');
    const labels=()=>layout.qa('[data-slot="account-label"]'),beforeReveal=world.log.length;
    const showsAccounts=(expected)=>labels().length===8&&expected.every(text=>labels().filter(e=>e.textContent===text).length===2);
    assert(showsAccounts(maskedAccounts)&&accounts.every(text=>!layout.q('[data-slot="storage-workspace"]').textContent.includes(text)),'refs222 '+lang+': masked emails keep the first letter and domain; usernames keep the first letter and optional @, including hidden inspectors');
    await layout.click(layout.q('[data-slot="account-visibility"]'));
    assert(showsAccounts(accounts)&&world.log.length===beforeReveal&&world.providers.google_drive.label==='owner@example.test','refs222 '+lang+': explicit reveal changes only presentation, never credentials or cloud routing');
    await layout.click(layout.q('[data-slot="account-visibility"]'));
    assert(showsAccounts(maskedAccounts)&&!layout.q('[data-slot="account-visibility"]').hasAttribute('aria-pressed'),'refs222 '+lang+': account labels can be masked again without a stale revealed copy');
    await layout.click(layout.q('[data-slot="storage-option"][data-provider="google_drive"] [data-slot="storage-inspect"]'));
    const activate=layout.q('[data-provider="google_drive"][data-slot="cloud-card"] [data-slot="storage-activate"]');
    assert(activate&&!activate.disabled&&activate.closest('.ml-provider-heading')&&world.backend==='local','refs222 '+lang+': inspecting a cloud exposes a heading action without selecting it');
    await layout.click(activate);assert(world.backend==='google_drive','refs222 '+lang+': only the explicit heading action selects that cloud');
    await layout.mousedown(layout.q('[data-section="downloads"]'));await layout.settle(5);
    const action=layout.q('[data-slot="sidebar-volume-action"]');
    assert(action?.textContent.includes(lang==='en'?'Folder settings':'Настроить папку'),'refs222 '+lang+': Downloads sidebar action names the Saving destination');
    await layout.click(action);assert(layout.q('[data-section="saving"]').getAttribute('data-state')==='active','refs222 '+lang+': sidebar action opens Saving instead of returning to Downloads');
    await layout.unmount();
  }
}

async function savedCompletionChecks(){
  // SETTINGS-POPUP-MOTION-61: the Saved accent pops only for a file this list saw finish. A list that opens on saved files, an
  // unchanged refresh and a filter remount stay quiet; the finishing row keeps its element.
  for (const kind of ['full']) {
    const state={session:[],history:[],local:{uiLanguage:'en'},jobs:[{id:'job-old',op:'op-old',filename:'old.png',state:'complete',received:2048,total:2048,speed:0,error:'',createdAt:1},{id:'job-live',op:'op-live',filename:'live.png',state:'exporting',received:2048,total:2048,speed:0,error:'',createdAt:2},...['a','b'].map((n,i)=>({id:'job-'+n,op:'op-'+n,filename:n+'.mp4',state:'complete',received:2048,total:2048,speed:0,error:'',createdAt:3+i}))]};
    const p=await page(kind,state,kind==='full'?{hash:'#downloads'}:{});
    const fire=async()=>{await p.U.act(async()=>{for(const cb of state.msgListeners||[])cb({action:'DOWNLOADS_CHANGED'});await sleep(5)});await p.settle(5)};
    const dot=(id)=>p.q(`[data-job="${id}"] [data-slot="saved-dot"]`);
    assert(!dot('job-old') && !dot('job-live'),`motion61-saved-quiet ${kind}: files already saved when the list opens have no redundant accent`);
    const row=p.q('[data-job="job-live"]');
    state.jobs[1]={...state.jobs[1],state:'complete'};await fire();
    const popped=dot('job-live');
    assert(popped?.getAttribute('data-pop')==='true' && p.q('[data-job="job-live"]')===row && !dot('job-old'),`motion61-saved-pop ${kind}: the file seen finishing pops its accent once, in the same row; the older one stays quiet`);
    await fire();
    assert(dot('job-live')===popped,`motion61-saved-tick ${kind}: an unchanged refresh keeps the accent element (no replay)`);
    const pills=()=>p.qa('[data-slot="queue-type-filter"] button');
    await p.click(pills()[2]);assert(!dot('job-live'),`motion61-saved-filter ${kind}: the video filter hides the image rows`);
    await p.click(pills()[0]);
    assert(!dot('job-live') && pills()[0].getAttribute('aria-pressed')==='true',`motion61-saved-remount ${kind}: rows shown again by the filter do not replay the accent; the shared filter still works`);
    await p.unmount();
  }

}

async function tg236Checks(){
  const avatar='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a3h0AAAAASUVORK5CYII=';
  for(const lang of ['en','ru']){
    const channels=[{id:'-1001234567890',label:'Art Archive',username:'first_archive',avatar},{id:'-1009876543210',label:'Art Archive',username:'second_archive'}],world=cloudWorld();
    world.providers.telegram={state:'connected',method:'token',label:'@testbot',channel:channels[0].id,channels};
    const draft={id:'post-00000000-0000-4000-8000-000000000001',state:'draft',text:'Local unsaved caption',source:'',includeSource:false,channel:channels[0].id,delivery:'media',collecting:false,revision:1,items:[],createdAt:1,error:''},log=[];
    const route=async m=>{log.push(m.action);if(m.action==='POSTS_LIST')return {success:true,drafts:[draft],telegram:{state:'connected',supportsUrlButton:true,channels}};if(m.action==='POSTS_DEFAULTS')return {success:true,defaults:{signatureText:'',authorLinkText:'',authorLinkTarget:'post'}};return {success:false,error:'POST_FAILED'};};
    const p=await page('full',{session:[],history:[],local:{uiLanguage:lang},cloudRoute:world.route,postsRoute:route},{hash:'#posting',search:'?draft='+draft.id});await p.settle(6);
    assert(p.q('#postChannel img')?.getAttribute('src')===avatar,'tg236 '+lang+': selected channel shows its local cached avatar');
    assert(p.q('[data-slot="post-preview-channel"] img')?.getAttribute('src')===avatar&&p.q('[data-slot="post-preview-channel"]').textContent.includes('@first_archive'),'tg236 '+lang+': preview shows the same channel avatar and handle');
    assert(p.qa('[data-slot="channel-avatar"] img').every(i=>i.alt===''&&i.closest('[aria-hidden="true"]')),'tg236 '+lang+': decorative photos do not duplicate channel labels');
    const image=p.q('#postChannel img');await p.U.act(async()=>image.dispatchEvent(new p.win.Event('error')));await p.settle();assert(!p.q('#postChannel img')&&p.q('#postChannel [data-slot="channel-avatar"]').textContent==='AA','tg236 '+lang+': failed photo falls back without a broken image');
    await p.click(p.q('#postChannel'));const options=p.qa('[data-slot="channel-choice"]');assert(options.length===2&&options.some(o=>o.textContent.includes('@first_archive'))&&options.some(o=>o.textContent.includes('@second_archive')),'tg236 '+lang+': duplicate names remain distinguishable in the menu');
    await p.click(options.find(o=>o.textContent.includes('@second_archive')));await p.settle(5);
    assert(p.q('[data-slot="post-preview-channel"]').textContent.includes('@second_archive')&&!p.q('[data-slot="post-preview-channel"] img'),'tg236 '+lang+': channel choice updates preview and the no-photo fallback');
    assert(p.q('#postText').value==='Local unsaved caption'&&!log.some(a=>a==='POSTS_SAVE'||a==='POSTS_PUBLISH'),'tg236 '+lang+': channel identity refresh/selection neither saves nor publishes');await p.unmount();
    const storage=await page('full',{session:[],history:[],local:{uiLanguage:lang},cloudRoute:world.route},{hash:'#storage'});await storage.settle(4);
    const inspect=storage.q('[data-backend="telegram"] [data-slot="storage-inspect"]')||storage.qa('[data-slot="storage-inspect"]').find(b=>b.textContent.includes('Telegram'));if(inspect)await storage.click(inspect);await storage.settle(3);
    assert(storage.q('#storageChannel [data-slot="channel-avatar"]'),'tg236 '+lang+': Storage uses the shared channel identity');
    const refresh=storage.byLabel('button',lang==='en'?/^Refresh channel names and photos$/:/^Обновить названия и фото каналов$/);assert(refresh,'tg236 '+lang+': metadata has a localized manual refresh');if(refresh)await storage.click(refresh);assert(world.log.some(m=>m.action==='CLOUD_TELEGRAM_CHANNELS_REFRESH'&&m.force===true),'tg236 '+lang+': refresh is explicit and does not change routing');await storage.unmount();
    const quick=await page('quick',{session:[],history:[],local:{uiLanguage:lang},cloudRoute:world.route});await quick.settle(4);assert(quick.q('[data-slot="quick-posting-target"] [data-slot="channel-avatar"]')&&quick.q('[data-slot="quick-posting-target"]').getAttribute('aria-label').includes('Art Archive')&&quick.q('[data-slot="route-local"]').getAttribute('aria-pressed')==='true','tg236 '+lang+': the channel shortcut retains its accessible identity without taking over the save route');await quick.unmount();
  }
}

async function ui235Checks(){
  for(const lang of ['en','ru']){
    const history=[rec(),rec({filename:'loop.gif',output:{type:'gif',ext:'.gif',evidence:'filename_hint'}})];
    const p=await page('full',{session:[],history,local:{uiLanguage:lang,historyEnabled:true}},{hash:'#history'});
    const nav=p.q('[data-slot=app-nav]'),aboutTab=p.q('[data-slot=about-header-trigger]'),shortcut=p.q('[data-slot=about-trigger]');
    assert(aboutTab&&!nav.contains(aboutTab)&&p.q('[data-slot=header-controls]').lastElementChild===aboutTab&&shortcut.tagName==='BUTTON'&&shortcut.textContent==='v2.0.0','ui235 '+lang+': About follows Language in the header and manifest version is a native button');
    assert(shortcut.getAttribute('aria-label').includes('2.0.0')&&shortcut.getAttribute('aria-label').includes('MediaLatch'),'ui235 '+lang+': version shortcut has a localized purpose and version');
    const disclosure=p.q('[data-slot=stats-details-disclosure]');
    assert(disclosure&&p.q('[data-slot=platform-details-toggle]').getAttribute('aria-expanded')==='false'&&disclosure.querySelectorAll('[data-stat]').length===5,'ui235 '+lang+': five detailed outcomes remain collapsed initially');
    const evidence=disclosure.querySelector('[data-type=gif]');
    assert(evidence.querySelector('[data-slot=evidence-verified] dd').textContent==='0'&&evidence.querySelector('[data-slot=evidence-hinted] dd').textContent==='1','ui235 '+lang+': a filename hint is never presented as verified type');
    assert(disclosure.querySelector('[data-slot=rate-formula]').textContent.includes('100')&&disclosure.querySelector('[data-slot=size-text]').textContent.includes('2'),'ui235 '+lang+': method and partial-size coverage remain available');
    await p.click(aboutTab);
    const about=p.q('[data-slot=about]');
    assert(about&&!about.closest('[role=tabpanel]').hidden&&aboutTab.getAttribute('aria-current')==='page'&&shortcut.getAttribute('aria-current')==='page','ui235 '+lang+': header and version shortcut share the About route');
    await p.U.act(async()=>nav.querySelector('[role="tab"]').focus());await p.settle();
    assert(aboutTab.getAttribute('aria-current')==='page'&&!about.closest('[role=tabpanel]').hidden,'ui235 '+lang+': entering the sidebar with keyboard focus does not dismiss About');
    assert(['about-product','about-developer','about-privacy','about-legal'].every(slot=>about.querySelector('[data-slot='+slot+']'))&&about.querySelectorAll('[data-slot=about-routing] li').length===3,'ui235 '+lang+': four responsive cards retain the three real delivery destinations');
    const links=[...about.querySelectorAll('a')];
    const credits=about.querySelector('[data-slot=about-credits]');
    assert(credits&&['shadcn/ui','Radix UI','Lucide'].every(name=>credits.textContent.includes(name)),'ui235 '+lang+': About credits the current component libraries');
    assert(links.some(a=>a.href==='https://noizworks.github.io/medialatch/')&&links.some(a=>a.href==='https://noizworks.github.io/privacy.html')&&links.some(a=>a.href==='https://github.com/NoizWorks/MediaLatch/releases')&&links.some(a=>a.getAttribute('href')==='../LICENSE')&&links.some(a=>a.getAttribute('href')==='./THIRD_PARTY_NOTICES.txt'),'ui235 '+lang+': current website, privacy, repository releases and packaged licenses are reachable');
    assert(!links.some(a=>a.href.includes('github.com/xhthc/'))&&!about.querySelector('iframe')&&!about.querySelector('img[src^="http"]'),'ui235 '+lang+': About uses current organization links and local media');
    await p.unmount();
  }
}

async function overview252Checks(){
  const measured=(site,sizeBytes)=>rec({site,output:{type:'pic',ext:'.jpg',evidence:'verified_mime',mime:'image/jpeg',sizeBytes,sizeKind:'measured'}});
  const history=[measured('other',1200),measured('x',571)];
  for(const incomplete of [false,true]){
    const records=incomplete?[...history,rec({site:'x',output:{type:'pic'}})]:history;
    const p=await page('full',{session:[],history:records,local:{uiLanguage:'en',historyEnabled:true}},{hash:'#history'});
    const top=p.q('[data-slot="top-sites"]');
    const bars=[...top.querySelectorAll('[data-slot="stat-bar"]')].map(bar=>parseFloat(bar.style.width));
    const firstShare=incomplete?200/3:1200/1771*100;
    assert(bars.length===2&&Math.abs(bars[0]-firstShare)<0.01&&Math.abs(bars[0]+bars[1]-100)<0.01&&top.querySelector('[data-slot="platform-share-basis"]').textContent.includes(incomplete?'files':'volume'),`overview252: ${incomplete?'missing size uses file-count shares':'equal file counts still show different measured-byte shares'}`);
    const details=top.querySelector('[data-slot="platform-details-toggle"]');
    await p.click(details);
    assert(details.getAttribute('aria-expanded')==='true'&&top.querySelector('[data-slot="stats-details-disclosure"]').getAttribute('aria-hidden')==='false','overview252: Details opens inside the platform card');
    await p.click(details);
    assert(details.getAttribute('aria-expanded')==='false'&&top.querySelector('[data-slot="stats-details-disclosure"]').hasAttribute('inert'),'overview252: the collapsed details leave the tab order');
    const all=p.q('[data-slot="overview-queue-footer"] button');
    await p.click(all);
    assert(p.q('[data-section="downloads"]').getAttribute('aria-selected')==='true','overview252: View all downloads opens the existing full queue');
    await p.U.act(async()=>{p.win.location.hash='#storage'});await p.settle();
    const imports=p.qa('[data-slot="storage"] [data-slot="backup-cards"] input[type="file"]');
    assert(imports.length===3&&new Set(imports.map(input=>input.getAttribute('aria-label'))).size===3,'overview252: the three matching import controls have distinct accessible names');
    await p.unmount();
  }
  // The widget keeps whole post summaries and limits the matching entries, independent of the full manager.
  {
    const job=(id,createdAt,over={})=>({id:'job-recent-'+id,op:'op-recent-'+id,site:'x',filename:id+'.jpg',state:'complete',received:10,total:10,createdAt,...over});
    const batch={id:'batch-recent',site:'x',count:2,saved:2,failed:0,cancelled:0,skipped:0,remaining:0,createdAt:T0+10};
    const jobs=[...Array.from({length:6},(_,i)=>job('single'+i,T0+i,{site:i===5?'pixiv':'x',...(i===0?{total:1000000}:i===1?{total:null}:{})})),
      job('album1',T0+10,{batch:batch.id,batchIndex:0}),job('album2',T0+11,{batch:batch.id,batchIndex:1}),
      job('active',T0-1,{site:'reddit',state:'receiving',received:1})];
    const media=[['pic','.jpg'],['pic','.jpg'],['pic','.jpg'],['video','.mp4'],['video','.mp4'],['gif','.gif']];
    const history=media.map(([type,ext])=>rec({filename:'loop-test'+ext,output:{type,ext,evidence:'filename_hint'}}));
    const state={session:[],history,local:{uiLanguage:'en',historyEnabled:true},jobs,batches:[batch]};
    const p=await page('full',state,{hash:'#history'});
    const queue=p.q('[data-slot="overview-queue"]');
    const viewport=queue.querySelector('[data-slot="overview-downloads-viewport"]');
    assert(viewport?.contains(queue.querySelector('[data-slot="download-jobs"]'))&&viewport.tabIndex===0&&viewport.getAttribute('role')==='region'&&!!viewport.getAttribute('aria-label')&&!viewport.contains(p.q('#globalSearch'))&&!viewport.contains(p.q('[data-slot="overview-queue-footer"]'))&&!queue.querySelector('[data-slot="history-window"]'),'UI261: only the list scrolls in a named keyboard-focusable region');
    assert(viewport.querySelectorAll('[data-job]').length===jobs.length&&viewport.querySelector('[data-slot="batch-jobs"]').children.length===2&&viewport.querySelector('[data-job="job-recent-single1"]'),'UI263: all nine matching files across three sites are in the same viewport, with the batch intact');
    assert([...queue.querySelectorAll('[data-slot="site-toggle"]')].map(button=>button.getAttribute('aria-expanded')).join()==='true,true,false'&&queue.querySelector('[data-slot="site-group"]').dataset.site==='reddit','OVERVIEW257: active work is first, the latest group is open and older groups start folded');
    const settings=queue.querySelector('[data-slot="overview-downloads-settings"]');
    const toggleCompact=async()=>{
      await p.key(settings,'Enter');
      const item=p.q('[data-slot="overview-compact-downloads"]');
      await p.click(item);
      await p.settle(4);
    };
    await toggleCompact();
    assert(state.local.overviewCompactDownloads===true&&viewport.querySelectorAll('[data-job]').length===6&&viewport.querySelector('[data-slot="batch-jobs"]').children.length===2&&queue.querySelector('[data-slot="overview-compact-count"]').textContent.includes('6 of 9'),'UI263: compact preference persists and five entries show six files, including both batch members');
    const recentX=queue.querySelector('[data-site="x"] [data-slot="site-toggle"]');
    assert(recentX?.textContent.includes('Files: 7') && /at least\s+1\.0\s+MB/i.test(recentX.querySelector('[data-slot="site-size"]')?.textContent || '') && recentX.querySelector('[id$="-time"]')?.textContent.includes('·'), 'Recent compact: site metadata includes known bytes from omitted files and marks an incomplete total');
    await toggleCompact();
    assert(state.local.overviewCompactDownloads===false&&viewport.querySelectorAll('[data-job]').length===jobs.length&&!queue.querySelector('[data-slot="overview-compact-count"]'),'UI263: the same setting restores all files');
    state.failSet=true;
    await toggleCompact();
    assert(state.local.overviewCompactDownloads===false&&viewport.querySelectorAll('[data-job]').length===jobs.length&&queue.querySelector('[role="alert"]')?.textContent.includes('Could not save'),'UI263: failed preference writes keep all files and expose a recoverable error');
    state.failSet=false;
    await p.U.act(async()=>{for(const cb of state.changeListeners)cb({overviewCompactDownloads:{newValue:false}},'local');});
    await p.settle(4);
    assert(!queue.querySelector('[role="alert"]'),'UI263: a later external preference update clears the stale save error');
    await toggleCompact();
    assert(state.local.overviewCompactDownloads===true&&!queue.querySelector('[role="alert"]'),'UI263: retry stores the preference and clears its error');
    const restored=await page('full',{session:[],history:[],local:{uiLanguage:'ru',overviewCompactDownloads:true},jobs,batches:[batch]},{hash:'#history'});
    assert(restored.qa('[data-slot="overview-downloads-viewport"] [data-job]').length===6&&restored.q('[data-slot="overview-compact-count"]').textContent.includes('6 из 9')&&restored.q('[data-slot="overview-downloads-settings"]').getAttribute('aria-label')==='Настройки недавних загрузок','UI263: a new Russian page restores compact mode with localized settings and counts');
    await restored.unmount();
    await toggleCompact();
    const segments=p.qa('[data-highlight="loops"] [data-slot="kpi-bar"] > span');
    assert(segments.length===2&&Math.abs(segments.reduce((sum,segment)=>sum+parseFloat(segment.style.width),0)-50)<0.01,'OVERVIEW257: two videos and a GIF fill half the rail even with no verified types');
    const batchToggle=queue.querySelector('[data-slot="batch-toggle"]'),siteToggle=queue.querySelector('[data-site="x"] [data-slot="site-toggle"]');
    if(batchToggle.getAttribute('aria-expanded')==='false')await p.click(batchToggle);
    const snapshot=()=>({ids:[...queue.querySelectorAll('[data-job]')].map(el=>el.dataset.job),groups:[...queue.querySelectorAll('[data-slot="site-toggle"],[data-slot="batch-toggle"]')].map(el=>el.getAttribute('aria-expanded')),counts:[...queue.querySelectorAll('[data-slot="site-count"],[data-slot="stack-count"]')].map(el=>el.textContent)});
    const initial=snapshot(),details=p.q('[data-slot="platform-details-toggle"]');
    assert(siteToggle.textContent.includes('Files: 7')&&siteToggle.querySelector('[data-slot="site-count"]')?.textContent==='7','UI263: X badge counts all seven matching files');
    for(const expanded of ['true','false']){
      await p.click(details);await p.settle(4);
      assert(details.getAttribute('aria-expanded')===expanded&&JSON.stringify(snapshot())===JSON.stringify(initial),'overview260: Details '+expanded+' leaves the right list, disclosures and counts unchanged');
    }
    await p.click(batchToggle);await p.click(siteToggle);const collapsed=snapshot();
    await p.click(details);assert(JSON.stringify(snapshot())===JSON.stringify(collapsed),'overview260: manual site and batch collapse survive opening Details');
    await p.type(p.q('#globalSearch'),'single0');
    assert(queue.querySelectorAll('[data-job]').length===1&&queue.querySelector('[data-job="job-recent-single0"]'),'UI263: search matches the entire retained list');
    await p.unmount();
  }

}

async function argon225Checks(){
  const nav = await import(pathToFileURL(path.resolve(ROOT, 'ui/src/core/nav.js')).href);
  for(const lang of ['en','ru']){
    let replacedUrl = null;
    // 1. #about screen deep-link, trigger, manifest identity, project/legal/dev links, updates shortcut
    const p = await page('full', { session: [], history: [], local: { uiLanguage: lang } }, {
      hash: '#about',
      search: '?section=about',
      prepareWindow: win => {
        const orig = win.history.replaceState.bind(win.history);
        win.history.replaceState = (data, title, url) => {
          replacedUrl = url;
          try { orig(data, title, url); } catch (_) {}
        };
      }
    });
    const trigger = p.q('[data-slot="about-trigger"]');
    assert(trigger && trigger.getAttribute('aria-current') === 'page', 'argon225 '+lang+': version About shortcut reflects current page');
    const about = p.q('[data-slot="about"]');
    assert(about && !about.hidden, 'argon225 '+lang+': #about panel renders on deep link');
    assert(about.querySelector('[data-slot="about-version"]')?.textContent.includes('2.0.0'), 'argon225 '+lang+': manifest version is displayed');
    const links = [...about.querySelectorAll('[data-slot="about-link"]')].map(a => a.href);
    assert(links.includes('https://github.com/NoizWorks/MediaLatch') && links.includes('https://github.com/NoizWorks/MediaLatch/releases') && links.includes('https://noiz.bio/fs0x1337') && links.includes('https://boosty.to/fs0x1337'), 'argon225 '+lang+': factual project and creator links are present');
    assert([...about.querySelectorAll('a')].every(a => a.target === '_blank' && a.rel === 'noopener noreferrer'), 'argon225 '+lang+': external links have secure target/rel');
    // Navigation to updates from About consumes ?section query parameter
    await p.click(about.querySelector('[data-slot="about-updates"]'));
    assert(p.q('[data-slot="updates"]') && !p.q('[data-slot="updates"]').hidden, 'argon225 '+lang+': check updates button navigates to updates panel');
    assert(replacedUrl && !replacedUrl.includes('section=about') && nav.sectionFromLocation(new URL(replacedUrl, p.win.location.href)) === 'updates', 'argon225 '+lang+': navigating to updates consumes ?section=about so reload stays on updates');
    // Draft retention when visiting about
    await p.click(p.tabs().find(t => t.getAttribute('data-section') === 'saving'));
    await p.type(p.q('#subfolderInput'), 'ArgonDraft');
    await p.click(trigger);
    assert(!p.q('[data-slot="about"]').hidden, 'argon225 '+lang+': trigger opens about from saving');
    await p.click(p.tabs().find(t => t.getAttribute('data-section') === 'saving'));
    assert(p.q('#subfolderInput').value === 'ArgonDraft', 'argon225 '+lang+': saving draft survives visiting about');
    await p.unmount();

    // 2. PostingPanel signature URL stability when cleared
    const draft = { id: 'post-00000000-0000-4000-8000-000000000225', state: 'draft', revision: 1, text: 'Hello', source: '', includeSource: true, delivery: 'media', signatureText: 'Sig', signatureUrl: 'https://example.com/sig', channel: '-1001234567890', items: [], createdAt: 1, error: '' };
    const route = async m => {
      if (m.action === 'POSTS_LIST') return { success: true, drafts: [draft], telegram: { state: 'connected', channels: [{ id: '-1001234567890', label: 'Ch' }] } };
      if (m.action === 'POSTS_SAVE') { Object.assign(draft, m.value); draft.revision++; return { success: true, draft: { ...draft } }; }
      return { success: false };
    };
    const posting = await page('full', { session: [], history: [], local: { uiLanguage: lang }, postsRoute: route }, { hash: '#posting', search: '?draft=' + draft.id });
    await posting.settle(5);
    await postMetadata(posting, 'signature');
    const sigUrl = posting.q('#post-signatureUrl');
    assert(sigUrl && sigUrl.value === 'https://example.com/sig', 'argon225 '+lang+': signatureUrl input is mounted initially');
    await posting.type(sigUrl, '');
    assert(posting.q('#post-signatureUrl') !== null && posting.q('#post-signatureUrl').value === '', 'argon225 '+lang+': signatureUrl input stays mounted when cleared to empty');
    await posting.unmount();

    // 3. ARGON230: ChannelDefaults syncs when channels connect/change; Publisher disables publish and shows placeholder when draft channel is no longer connected
    let tgState = { state: 'disconnected', channels: [] };
    let emptyDrafts = [];
    const defaultsAsked = [];
    const route230 = async m => {
      if (m.action === 'POSTS_LIST') return { success: true, drafts: emptyDrafts, telegram: tgState };
      if (m.action === 'POSTS_DEFAULTS') {
        defaultsAsked.push(m.channel);
        return { success: true, defaults: { signatureText: 'DefaultSig ' + m.channel, authorLinkText: 'Creator', authorLinkTarget: 'post' } };
      }
      if (m.action === 'POSTS_SAVE') {
        Object.assign(emptyDrafts[0], m.value);
        emptyDrafts[0].revision++;
        return { success: true, draft: { ...emptyDrafts[0] } };
      }
      return { success: false };
    };
    const p230 = await page('full', { session: [], history: [], local: { uiLanguage: lang }, postsRoute: route230 }, { hash: '#posting' });
    await p230.settle(5);
    assert(!p230.q('[data-slot="post-empty-defaults"]'), 'argon230 '+lang+': ChannelDefaults hidden while disconnected');
    const postReads=()=>p230.calls.messages.filter(action=>action==='POSTS_LIST').length;
    const initialReads=postReads();
    await p230.mousedown(p230.q('[data-section="saving"]'));
    await p230.mousedown(p230.q('[data-section="posting"]'));
    assert(postReads()===initialReads,'argon230 '+lang+': rapid return uses the cached Posts list before any change');
    await p230.mousedown(p230.q('[data-section="saving"]'));
    tgState = { state: 'connected', channels: [{ id: '-100777', label: 'ConnectedCh' }] };
    await emitPostChange(p230,{action:'CLOUD_CHANGED'});
    assert(postReads()===initialReads,'argon230 '+lang+': a hidden editor defers the invalidated list read');
    await p230.mousedown(p230.q('[data-section="posting"]'));
    await p230.settle(6);
    const defs = p230.q('[data-slot="post-empty-defaults"]');
    assert(defs && defaultsAsked.includes('-100777') && defs.querySelector('#postDefaultSignature')?.value === 'DefaultSig -100777', 'argon230 '+lang+': ChannelDefaults automatically selects and loads newly connected channel after returning to #posting');
    await p230.type(p230.q('#postDefaultSignature'),'Unsaved channel A');
    tgState = { state:'connected', channels:[{id:'-100888',label:'Replacement'}] };
    await p230.mousedown(p230.q('[role="tab"][data-section="saving"]'));
    await emitPostChange(p230,{action:'CLOUD_CHANGED'});
    await p230.mousedown(p230.q('[role="tab"][data-section="posting"]'));await p230.settle(6);
    assert(p230.q('#postDefaultSignature')?.value==='Unsaved channel A','review233 '+lang+': channel removal retains dirty defaults instead of loading another channel');
    const defaultsButtons=()=>[...p230.q('[data-slot="post-empty-defaults"]').querySelectorAll('button')];
    assert(p230.q('#post-defaults-channel-missing')&&defaultsButtons().find(b=>/Save channel defaults|Сохранить оформление/.test(b.textContent))?.disabled,'review233 '+lang+': missing channel explains retained edits and blocks Save');
    await p230.click(defaultsButtons().find(b=>/Discard changes|Отменить изменения/.test(b.textContent)));await p230.settle(6);
    assert(p230.q('#postDefaultSignature')?.value==='DefaultSig -100888','review233 '+lang+': explicit discard follows the replacement channel');
    await p230.type(p230.q('#postDefaultSignature'),'Unsaved channel B');tgState={state:'disconnected',channels:[]};
    await p230.mousedown(p230.q('[role="tab"][data-section="saving"]'));await emitPostChange(p230,{action:'CLOUD_CHANGED'});await p230.mousedown(p230.q('[role="tab"][data-section="posting"]'));await p230.settle(6);
    assert(p230.q('#postDefaultSignature')?.value==='Unsaved channel B'&&p230.q('#post-defaults-channel-missing'),'review233 '+lang+': complete disconnect keeps the dirty form visible');
    tgState={state:'connected',channels:[{id:'-100888',label:'Reconnected'}]};
    await p230.mousedown(p230.q('[role="tab"][data-section="saving"]'));await emitPostChange(p230,{action:'CLOUD_CHANGED'});await p230.mousedown(p230.q('[role="tab"][data-section="posting"]'));await p230.settle(6);
    assert(p230.q('#postDefaultSignature')?.value==='Unsaved channel B'&&!p230.q('#post-defaults-channel-missing'),'review233 '+lang+': reconnect restores Save without replacing unsaved values');
    emptyDrafts = [{ id: 'post-00000000-0000-4000-8000-000000000230', state: 'draft', revision: 1, text: 'Ready caption', publishMode: 'text', source: '', includeSource: false, delivery: 'media', signatureText: '', signatureUrl: '', channel: '-100999', items: [], createdAt: 1, error: '' }];
    await p230.mousedown(p230.q('[data-section="saving"]'));
    await emitPostChange(p230);
    await p230.mousedown(p230.q('[data-section="posting"]'));
    await p230.settle(6);
    const pubBtn = () => [...p230.qa('.ml-post-actions button')].at(-1);
    assert(!pubBtn()?.disabled && pubBtn().dataset.action === 'choose-channel' && pubBtn().textContent === (lang === 'ru' ? 'Выберите канал' : 'Choose a channel') && p230.q('#postChannel')?.textContent.includes(lang === 'ru' ? 'Выберите канал' : 'Choose a channel'), 'argon230 '+lang+': draft referencing a disconnected channel turns the bottom CTA into a Channel selector trigger');
    await p230.click(pubBtn());
    assert(!!p230.q('.ml-channel-menu') && p230.q('#postChannel')?.getAttribute('aria-expanded') === 'true' && !p230.calls.messages.includes('POSTS_PUBLISH'), 'argon230 '+lang+': clicking Choose a channel opens the top Channel picker without publishing');
    await p230.key(p230.q('.ml-channel-menu'), 'Escape');
    await p230.unmount();
  }
}

async function argon237Checks() {
  for (const lang of ['en', 'ru']) {
    const pendingDraft = { id: 'post-00000000-0000-4000-8000-000000000237', state: 'draft', revision: 1, collecting: true, text: 'Collecting media', source: '', includeSource: false, delivery: 'media', signatureText: '', signatureUrl: '', channel: '-100123', items: [], createdAt: 1, error: '' };
    const p = await page('full', {
      session: [], history: [],
      local: { uiLanguage: lang, subfolder: 'Media/Photos', folderOrganizationMode: 'by_site_and_type', xAuthorFolders: true, notifySuccess: true, noticeDurationMs: 4000, debugEnabled: true },
      postsRoute: async m => m.action === 'POSTS_LIST' ? { success: true, drafts: [pendingDraft], telegram: { state: 'connected', channels: [{ id: '-100123', label: 'Ch' }] } } : { success: false }
    }, { hash: '#saving', search: '?draft=' + pendingDraft.id });

    // 1. Saving: data-output-token on PathCrumbs matches active folder & filename tokens
    const tokensWithAuthor = p.qa('[data-slot="path-crumbs"] [data-slot="path-crumb"]').map(n => n.getAttribute('data-output-token'));
    assert(JSON.stringify(tokensWithAuthor) === JSON.stringify(['root', 'subfolder', 'subfolder', 'site', 'author', 'type', 'file']), `argon237 ${lang}: Saving PathCrumbs map data-output-token with author folder enabled`);
    await p.click(p.q('[data-service="xAuthorFolders"]'));
    const tokensWithoutAuthor = p.qa('[data-slot="path-crumbs"] [data-slot="path-crumb"]').map(n => n.getAttribute('data-output-token'));
    assert(JSON.stringify(tokensWithoutAuthor) === JSON.stringify(['root', 'subfolder', 'subfolder', 'site', 'type', 'file']), `argon237 ${lang}: Saving PathCrumbs omit skipped author token when no author service is enabled`);

    // 2. Notifications: example-toast-timer reflects active duration and hides when duration is 0
    await p.mousedown(p.q('[role="tab"][data-section="notifications"]'));
    assert(p.q('[data-slot="example-toast-timer"]')?.getAttribute('data-duration') === '4000', `argon237 ${lang}: example-toast-timer reflects 4000ms duration`);
    const durBtns = p.qa('[data-slot="notice-duration"] button');
    await p.click(durBtns[0]);
    assert(p.q('[data-slot="example-toast-timer"]')?.getAttribute('data-duration') === '2000', `argon237 ${lang}: example-toast-timer updates to 2000ms`);
    await p.click(durBtns[3]);
    assert(!p.q('[data-slot="example-toast-timer"]'), `argon237 ${lang}: example-toast-timer is absent when duration is until closed (0)`);

    // 3. About: interactive routing cards navigate to saving, storage, and posting; creator links carry data-brand
    await p.click(p.q('[data-slot="about-trigger"]'));
    const routeCards = () => p.qa('[data-slot="about-routing"] [data-slot="about-route-card"]');
    assert(routeCards().length === 3 && JSON.stringify(routeCards().map(b => b.getAttribute('data-route'))) === JSON.stringify(['local', 'cloud', 'telegram']), `argon237 ${lang}: About renders 3 interactive route cards`);
    const devCard = p.q('[data-slot="about-developer"]');
    assert(devCard.querySelector('[data-slot="about-link"][data-brand="bio"]') && devCard.querySelector('[data-slot="about-link"][data-brand="boosty"]') && !devCard.querySelector('button,[role="status"]'), `argon237 ${lang}: About developer card exposes bio/boosty brand attributes without extra buttons`);
    await p.click(p.q('[data-slot="about-route-card"][data-route="local"]'));
    assert(p.q('[data-slot="saving"]') && !p.q('[data-slot="saving"]').hidden, `argon237 ${lang}: About local route card navigates to Saving`);
    await p.click(p.q('[data-slot="about-trigger"]'));
    await p.click(p.q('[data-slot="about-route-card"][data-route="cloud"]'));
    assert(p.q('[data-slot="storage"]') && !p.q('[data-slot="storage"]').hidden, `argon237 ${lang}: About cloud route card navigates to Storage`);
    await p.click(p.q('[data-slot="about-trigger"]'));
    await p.click(p.q('[data-slot="about-route-card"][data-route="telegram"]'));
    await p.settle(5);
    assert(p.q('[data-slot="posting-panel"]') && !p.q('[data-slot="posting-panel"]').hidden, `argon237 ${lang}: About telegram route card navigates to Posting`);

    // 4. Posting: pending media skeleton tile with glyph
    const pendingTile = p.q('[data-slot="post-pending-tile"]');
    assert(pendingTile && pendingTile.getAttribute('role') === 'status' && pendingTile.querySelector('.ml-post-pending-glyph'), `argon237 ${lang}: Posting filmstrip renders pending tile skeleton glyph while collecting`);

    // 5. Debug: recording badge dot slot
    await p.mousedown(p.q('[role="tab"][data-section="debug"]'));
    await p.settle(3);
    assert(p.q('[data-slot="debug-recording"] [data-slot="debug-recording-dot"]'), `argon237 ${lang}: Debug recording badge renders live dot slot`);
    await p.unmount();
  }
}

async function argon235Checks() {
  for (const lang of ['en', 'ru']) {
    const ru = lang === 'ru';
    const labels = ru
      ? { 'top-left': 'Слева вверху', 'top-right': 'Справа вверху', 'bottom-left': 'Слева внизу', 'bottom-right': 'Справа внизу' }
      : { 'top-left': 'Top left', 'top-right': 'Top right', 'bottom-left': 'Bottom left', 'bottom-right': 'Bottom right' };
    const state = { session: [], history: [], local: { uiLanguage: lang, notifySuccess: true, noticeCorner: 'top-right', subfolder: 'Media' } };
    const p = await page('full', state, { hash: '#notifications' });
    const stage = () => p.q('[data-slot="notice-stage"]');
    const viewport = () => p.q('[data-slot="notice-viewport"]');
    const group = () => p.q('#noticeCorner');
    const radios = () => p.qa('[data-slot="corner-option"]', stage());
    const radio = (c) => p.q(`[data-slot="corner-option"][data-corner="${c}"]`, stage());
    const placement = () => p.q('[data-slot="example-placement"]');

    // 1. Single accessible RadioGroup inside the notice stage, outside the inner toast viewport, with non-color indicators and persistent labels.
    assert(
      p.qa('#noticeCorner').length === 1 &&
      group()?.getAttribute('role') === 'radiogroup' &&
      stage()?.contains(group()) &&
      radios().length === 4 &&
      !viewport()?.querySelector('[data-slot="corner-option"]') &&
      radios().every((r) =>
        r.getAttribute('role') === 'radio' &&
        r.textContent.trim() === labels[r.dataset.corner] &&
        r.querySelector('[data-slot="corner-indicator"]') &&
        r.querySelector('[data-slot="corner-check"]') &&
        r.querySelector('[data-slot="corner-anchor"]')
      ),
      `argon235 ${lang}: single in-canvas RadioGroup with 4 labeled corner radios and non-color selection cues`
    );

    // 2. Selecting all 4 corners updates aria-checked, active corner badge, retained toast placement, and storage immediately without dirtying Saving.
    const initialPlacement = placement();
    for (const c of ['top-left', 'bottom-left', 'bottom-right', 'top-right']) {
      await p.click(radio(c));
      assert(
        radio(c).getAttribute('aria-checked') === 'true' &&
        radios().filter((r) => r.getAttribute('aria-checked') === 'true').length === 1 &&
        placement() === initialPlacement &&
        placement()?.dataset.corner === c &&
        p.q('[data-slot="notice-active-corner"]')?.textContent.includes(labels[c]) &&
        state.local.noticeCorner === c &&
        !p.q('[data-slot="dirty-indicator"]'),
        `argon235 ${lang}: selecting ${c} persists immediately, updates active corner and toast placement without dirtying Saving`
      );
    }

    // 3. Rejecting a corner write rolls back visibly and shows the alert; a stale in-flight rejection never overwrites a newer selection.
    await p.click(radio('bottom-left'));
    state.failSet = true;
    await p.click(radio('top-left'));
    assert(
      radio('bottom-left').getAttribute('aria-checked') === 'true' &&
      placement()?.dataset.corner === 'bottom-left' &&
      state.local.noticeCorner === 'bottom-left' &&
      p.q('[data-slot="corner-error"]')?.getAttribute('role') === 'alert',
      `argon235 ${lang}: rejected corner write rolls back to last confirmed corner and shows save error alert`
    );
    state.failSet = false;

    const realSet = p.chrome.storage.local.set;
    let rejectStale;
    const staleGate = new Promise((_, rej) => { rejectStale = rej; });
    let callNum = 0;
    p.chrome.storage.local.set = async (v) => {
      if ('noticeCorner' in v) {
        callNum++;
        if (callNum === 1) return staleGate;
      }
      return realSet(v);
    };
    await p.click(radio('top-left'));
    await p.click(radio('bottom-right'));
    await p.U.act(async () => { rejectStale(new Error('STALE_QUOTA')); await sleep(0); });
    await p.settle(6);
    assert(
      radio('bottom-right').getAttribute('aria-checked') === 'true' &&
      placement()?.dataset.corner === 'bottom-right' &&
      state.local.noticeCorner === 'bottom-right' &&
      !p.q('[data-slot="corner-error"]'),
      `argon235 ${lang}: older rejected corner write does not overwrite a newer confirmed selection or leave a stale error`
    );
    p.chrome.storage.local.set = realSet;

    // 4. Notifications off retains the selected corner, removes the example toast, and explains preview-only retained state honestly.
    await p.click(p.q('#notifySuccessSectionSwitch'));
    const offBox = p.q('[data-slot="notice-preview-off"]');
    assert(
      !placement() &&
      offBox &&
      offBox.textContent.includes(labels['bottom-right']) &&
      radio('bottom-right').getAttribute('aria-checked') === 'true' &&
      radios().every((r) => !r.disabled),
      `argon235 ${lang}: turning notifications off retains the selected corner and explains the off state`
    );
    await p.click(radio('top-left'));
    assert(
      radio('top-left').getAttribute('aria-checked') === 'true' &&
      state.local.noticeCorner === 'top-left' &&
      p.q('[data-slot="notice-preview-off"]')?.textContent.includes(labels['top-left']),
      `argon235 ${lang}: corner remains selectable and persisted while notifications are off`
    );

    // 5. Transfer busy disables the corner targets and notification switch.
    await p.U.act(async () => {
      p.settings.store.setState({ transfer: { ...p.settings.store.getState().transfer, busy: true } });
    });
    await p.settle(3);
    assert(
      radios().every((r) => r.disabled) && p.q('#notifySuccessSectionSwitch')?.disabled,
      `argon235 ${lang}: transfer busy disables all corner radios and the notification switch`
    );
    await p.unmount();
  }
}

async function deferredThumbnailChecks(){
  const live={id:'job-preview-live',op:'op-live',site:'x',filename:'live.png',state:'complete',received:10,total:10,createdAt:20};
  const archived={...live,id:'job-preview-archive',op:'archive-preview',filename:'archive.png',createdAt:10,archived:true};
  const p=await page('full',{session:[],history:[],local:{uiLanguage:'en'},jobs:[live,archived]},{hash:'#downloads',prepareWindow:w=>{
    const closed=new w.MessageChannel();closed.port1.close();closed.port2.close();
    w.IntersectionObserver=class{constructor(){throw Error('thumbnail visibility must not gate rendering')}};
  }});
  const seen=()=>p.calls.messages.filter(m=>m==='THUMBNAIL_GET').length;
  await p.settle(4);
  assert(seen()===1&&!p.q('[data-job="job-preview-archive"] button[aria-label*="Preview"]'),'live row reads its cached thumbnail immediately; archived row never requests preview bytes');
  await p.unmount();
  const jobs=Array.from({length:120},(_,i)=>({...archived,id:'job-large-overview-'+i,op:'archive-large-'+i,site:i%2?'x':'reddit',createdAt:i+1}));
  const overview=await page('full',{session:[],history:[],local:{uiLanguage:'en'},jobs},{hash:'#history'});
  const queue=overview.q('[data-slot="overview-queue-card"]'),closed=queue.querySelector('[data-slot="site-toggle"][aria-expanded="false"]');
  assert(queue.querySelectorAll('[data-job]').length===60&&closed,'large Overview mounts the entire opened site without a six-row portion');
  await overview.click(closed);
  assert(queue.querySelectorAll('[data-job]').length===120&&!queue.querySelector('[data-slot="history-window"]'),'opening another site reveals every row without automatic load-more');
  await overview.U.act(async()=>{overview.win.location.hash='#downloads'});await overview.settle(4);
  assert(!overview.q('[data-slot="overview-queue-card"]'),'leaving Overview unmounts its subscribed downloads tree');
  await overview.unmount();
}

async function manualPublishChecks(){
  const channel='-1001234567890',id='post-00000000-0000-4000-8000-000000000249';
  const draft={id,channel,revision:7,state:'uncertain',text:'Publication to check',includeSource:true,delivery:'media',items:[],error:'EXPORT_UNCERTAIN'},log=[];
  let reject=true;
  const route=async m=>{
    log.push(m);
    if(m.action==='POSTS_LIST')return {success:true,drafts:[{...draft}],telegram:{state:'connected',supportsUrlButton:true,channels:[{id:channel,label:'Archive'}]}};
    if(m.action==='POSTS_MARK_PUBLISHED'){if(reject)return {success:false,error:'POST_CHANGED'};draft.state='published';draft.manualPublishedAt=1700000000000;draft.revision++;draft.error='';return {success:true,draft:{...draft}};}
    return {success:true};
  };
  const p=await page('full',{session:[],history:[],local:{uiLanguage:'en'},postsRoute:route},{hash:'#posting',search:'?draft='+id});
  const action=()=>p.q('[data-slot="post-mark-published"] button');
  await p.click(action());
  assert(!log.some(m=>m.action==='POSTS_MARK_PUBLISHED')&&p.q('[data-slot="post-mark-published"]').textContent.includes('Archive'),'manual publication prompts for channel verification before writing');
  await p.click(action());await p.settle(4);
  const catalogue=JSON.parse(read('lib/locales/en.json'));
  assert(messageCount(p,catalogue['posting.error.POST_CHANGED'])===1&&messageCount(p,catalogue['posting.uncertain'])===1&&messageCount(p,catalogue['posting.error.EXPORT_UNCERTAIN'])===0,'manual publication: a failed confirmation remains visible beside one uncertainty warning');
  reject=false;await p.click(action());await p.click(action());await p.settle(4);
  const mark=log.find(m=>m.action==='POSTS_MARK_PUBLISHED');
  assert(mark?.id===id&&mark?.revision===7&&!log.some(m=>m.action==='POSTS_PUBLISH')&&p.text().includes('Marked as published manually'),'manual confirmation sends exact revision and displays manual provenance without resending');
  await p.unmount();
}

async function reviewPackageChecks(){
  for(const mode of ['full','postModal']){
    const draft={id:'post-00000000-0000-4000-8000-000000000246',revision:1,state:'draft',text:'Initial caption',includeSource:true,source:'https://x.com/artist/status/123',buttonText:'Original',buttonUrl:'https://example.org/art',channel:'-1001234567890',delivery:'media',items:[]};
    let supports=false,removed=false;const actions=[];
    const route=async m=>{
      actions.push(m);
      if(m.action==='POSTS_LIST')return {success:true,drafts:removed?[]:[structuredClone(draft)],telegram:{state:'connected',supportsUrlButton:true,channels:[{id:draft.channel,label:'Archive'}],supportsUrlButton:supports}};
      if(m.action==='POSTS_SAVED_ELIGIBLE')return {success:true,files:[{id:'job-unverified',op:'op-retained',name:'scarf_sensei.gif',unverified:true}]};
      if(m.action==='POSTS_REMOVE'){
        if(m.revision!==draft.revision)return {success:false,error:'POST_CHANGED'};
        removed=true;return {success:true};
      }
      return {success:true};
    };
    const state={session:[],history:[],local:{uiLanguage:'en'},postsRoute:route};
    const p=await page(mode,state,{hash:'#posting',search:'?draft='+draft.id+'&attach=unverified'});
    await postMetadata(p,'button');
    assert(p.q('#postButtonText')?.disabled&&p.q('#postButtonUrl')?.disabled&&!p.q('[data-slot="post-url-button-preview"]'),mode+': personal account disables URL fields and preview');
    assert(p.q('#postButtonText')?.value==='Original'&&p.q('#postButtonUrl')?.value===draft.buttonUrl,mode+': account capability preserves persisted URL button');
    assert(p.q('#post-button-account-hint')?.textContent.includes('values stay'),mode+': disabled fields explain account capability');
    const before=actions.filter(a=>a.action==='POSTS_LIST').length;
    supports=true;await emitPostChange(p,{action:'CLOUD_CHANGED'},{id:'testid',url:p.chrome.runtime.getURL('background.js'),tab:{id:9}});
    assert(actions.filter(a=>a.action==='POSTS_LIST').length===before,mode+': rejects draft invalidation from a source tab');
    await emitPostChange(p,{action:'CLOUD_CHANGED'});
    assert(!p.q('#postButtonText')?.disabled&&p.q('[data-slot="post-url-button-preview"]')?.textContent.includes('Original'),mode+': bot reconnect restores URL preview and editability');
    if(mode==='full'){
      assert(!actions.some(a=>a.action==='POSTS_SAVED_ELIGIBLE'),'retained originals are not checked before opening the picker');
      const file=p.q('[data-slot="posting-panel"] input[type="file"]');let picks=0;file.click=()=>picks++;
      await p.click(p.q('[data-slot="post-attach-hint"] button'));
      assert(picks===1&&!actions.some(a=>a.action==='POSTS_FILE_BEGIN'),'unverified original offers explicit manual choice without silently attaching');
      const picker=p.q('[data-slot="post-from-saved"]');
      await p.click(picker.querySelector('summary'));await p.settle(5);
      assert(actions.filter(a=>a.action==='POSTS_SAVED_ELIGIBLE').length===1,'first picker opening performs one bounded lookup');
      assert(picker.textContent.includes('scarf_sensei.gif')&&!picker.querySelector('[role="checkbox"]'),'unverified retained file is explained and cannot be selected for automatic attachment');
    }
    const remove=()=>p.q('[data-slot="post-remove-draft"]');
    await p.click(remove());
    draft.revision=2;draft.text='Updated in another tab';
    await p.click(remove());await p.settle(6);
    const removals=()=>actions.filter(a=>a.action==='POSTS_REMOVE');
    assert(!removed&&removals().map(a=>a.revision).join()==='1'&&p.q('#postText')?.value===draft.text,mode+': stale deletion preserves the draft and reloads latest text');
    assert(p.q('[data-slot="post-delete-conflict"]')?.textContent.includes('1 → 2'),mode+': conflict names both revisions');
    await p.click(remove());assert(removals().length===1,mode+': current revision requires fresh confirmation');
    await p.click(remove());await p.settle(6);
    assert(removed&&removals().map(a=>a.revision).join()==='1,2',mode+': only explicitly confirmed revision is removed');
    await p.unmount();
  }
  const css=read('ui/src/index.css');
  const savedBody=/\.ml-post-saved-body\s*\{([^}]*)\}/.exec(css)?.[1]||'';
  const savedList=/\.ml-post-saved-list\s*\{([^}]*)\}/.exec(css)?.[1]||'';
  const savedItem=/\.ml-post-saved-list\s*>\s*li\s*\{([^}]*)\}/.exec(css)?.[1]||'';
  const savedChoice=/\.ml-post-saved-choice\s*\{([^}]*)\}/.exec(css)?.[1]||'';
  const savedBadge=/\.ml-post-saved-badge\s*\{([^}]*)\}/.exec(css)?.[1]||'';
  assert(/grid-template-columns:\s*minmax\(0,\s*1fr\)/.test(savedBody)&&/min-width:\s*0/.test(savedBody),'saved picker body locks its single grid track to minmax(0, 1fr)');
  assert(/grid-template-columns:\s*minmax\(0,\s*1fr\)/.test(savedList)&&/min-width:\s*0/.test(savedList)&&/overflow-x:\s*hidden/.test(savedList)&&/overflow-y:\s*auto/.test(savedList),'saved picker list constrains horizontal width with minmax(0, 1fr) and vertical-only scrolling');
  assert(/min-width:\s*0/.test(savedItem)&&/min-width:\s*0/.test(savedChoice)&&/flex-shrink:\s*0/.test(savedBadge)&&!/\.ml-post-saved[^{]*\*/.test(css),'saved picker items shrink cleanly without universal wildcard selectors and keep format badges fixed');
  const longName='2026-11-24_01-23-45_supercalifragilisticexpialidocious_unbreakable_filename_with_no_spaces_regression_0123456789abcdef0123456789abcdef.png';
  const longDraft={id:'post-00000000-0000-4000-8000-000000000247',revision:1,state:'draft',text:'Long saved name check',includeSource:true,channel:'-1001234567890',delivery:'media',items:[]};
  const longPage=await page('full',{session:[],history:[],local:{uiLanguage:'en'},postsRoute:async m=>{
    if(m.action==='POSTS_LIST')return {success:true,drafts:[structuredClone(longDraft)],telegram:{state:'connected',supportsUrlButton:true,channels:[{id:longDraft.channel,label:'Archive'}]}};
    if(m.action==='POSTS_SAVED_ELIGIBLE')return {success:true,files:[{id:'job-long',op:'op-long',name:longName}],next:null};
    return {success:true};
  }},{hash:'#posting',search:'?draft='+longDraft.id});
  try{
    const picker=longPage.q('[data-slot="post-from-saved"]');
    await longPage.click(picker.querySelector('summary'));await longPage.settle(5);
    const list=picker.querySelector('ul.ml-post-saved-list'),choice=list?.querySelector(':scope > li > label.ml-post-saved-choice');
    const nameEl=choice?.querySelector('[data-slot="file-name"][data-compact="true"]'),badge=choice?.querySelector('[data-slot="post-saved-badge"].ml-post-saved-badge');
    assert(Boolean(list&&choice&&choice.querySelector('[role="checkbox"]')&&choice.querySelector('[data-slot="post-saved-thumbnail"]')&&nameEl?.querySelector('.truncate')&&badge?.textContent==='PNG'),'saved picker renders unbreakable filenames with compact truncation and a fixed format badge inside the contained list');
  }finally{await longPage.unmount();}
}

async function emitPostChange(p,message={action:'POSTS_CHANGED'},sender={id:'testid',url:p.chrome.runtime.getURL('background.js')}){
  await p.U.act(async()=>{for(const listener of [...p.state.msgListeners])listener(message,sender);await sleep(0);});
  await p.settle(5);
}

async function fix219Checks(){
  for(const lang of ['en','ru'])for(const mode of ['postModal','full']){
    const draft={id:'post-00000000-0000-4000-8000-000000000219',state:'draft',revision:1,text:'Caption #art',textFormat:'links',source:'https://x.com/artist/status/123',author:'',authorLinkText:'*****',creditMode:'raw_url',includeSource:true,channel:'-1001234567890',delivery:'media',items:[],collecting:false},log=[];
    const route=async m=>{log.push(m);if(m.action==='POSTS_LIST')return {success:true,drafts:[structuredClone(draft)],telegram:{state:'connected',supportsUrlButton:true,channels:[{id:draft.channel,label:'Archive'}]}};if(m.action==='POSTS_SAVE'){Object.assign(draft,m.value);draft.revision++;return {success:true,draft:structuredClone(draft)}};return {success:false,error:'POST_FAILED'};};
    const p=await page(mode,{session:[],history:[],local:{uiLanguage:lang},postsRoute:route},{hash:'#posting',search:'?draft='+draft.id+'&attach=1'});await p.settle(5);
    if(mode==='full'&&lang==='ru')assert(p.q('[data-slot="post-attach-hint"]').textContent.includes('«Добавить медиа»'),'gemini221: failed-attachment hint names the current visible media picker');
    const toolbar=p.q('[data-slot="post-text-toolbar"]'),actions=[...toolbar.querySelectorAll('button')];
    assert(actions.length===3&&actions[2]===p.q('[data-slot="post-clear-text"]')&&!actions[2].hidden&&toolbar.querySelector('label[for="postText"]')&&toolbar.querySelector('[data-slot="post-caption-budget"]')&&toolbar.nextElementSibling===p.q('#postText'),'fix219 '+lang+' '+mode+': caption actions, Clear text and the counter share the textarea header');
    await p.click(actions[1]);await p.click(p.q('[data-slot="post-meta-credits-trigger"]'));
    assert(p.q('#postText').value==='Caption'&&p.q('#post-tags').value==='#art','fix219 '+lang+' '+mode+': the integrated hashtag action still moves tags without publishing');
    const presets=()=>[...p.q('#post-meta-credits').querySelectorAll('button[aria-pressed]')];
    assert(presets().length===3&&presets().filter(b=>b.getAttribute('aria-pressed')==='true').length===1&&presets()[1].getAttribute('aria-pressed')==='true','fix219 '+lang+' '+mode+': only the persisted matching preset is pressed');
    await p.click(presets()[2]);assert(presets()[2].getAttribute('aria-pressed')==='true'&&presets().filter(b=>b.getAttribute('aria-pressed')==='true').length===1,'fix219 '+lang+' '+mode+': original-source preset selection is exclusive');
    await p.click(presets()[0]);assert(presets()[0].getAttribute('aria-pressed')==='true','fix219 '+lang+' '+mode+': author preset is selectable');
    await p.type(p.q('#authorLinkText'),'My custom attribution');assert(!presets().some(b=>b.getAttribute('aria-pressed')==='true'),'fix219 '+lang+' '+mode+': custom text never falsely marks a built-in preset');
    await p.type(p.q('#authorLinkText'),'');assert(presets()[2].getAttribute('aria-pressed')==='true'&&p.q('.ml-post-caption a')?.textContent===draft.source,'gemini221 '+lang+' '+mode+': clearing an authorless link label selects the raw-source preset shown by the actual caption');await p.type(p.q('#authorLinkText'),'My custom attribution');
    const add=p.q('[data-slot="post-add-tile"]'),buttons=[...add.querySelectorAll('button')],paste=lang==='en'?'Paste image':'Вставить изображение';
    assert(buttons.length===2&&p.qa('button').filter(b=>b.getAttribute('aria-label')===paste).length===1&&buttons[0].textContent===(lang==='en'?'Add media':'Добавить медиа'),'fix219 '+lang+' '+mode+': one compact tile owns the only picker and clipboard actions');
    assert(buttons[0].disabled,'fix219 '+lang+' '+mode+': file replacement stays locked until dirty caption edits are saved');let picks=0;p.q('[data-slot="posting-panel"] input[type="file"]').click=()=>{picks++};
    await p.click(p.byText('button',lang==='en'?/^Save draft$/:/^Сохранить черновик$/));assert(draft.text==='Caption'&&draft.tags==='#art'&&draft.authorLinkText==='My custom attribution'&&!log.some(m=>m.action==='POSTS_PUBLISH'),'fix219 '+lang+' '+mode+': toolbar/preset edits survive explicit Save without publication');
    await p.click(p.q('[data-slot="post-add-tile"] button'));assert(picks===1,'fix219 '+lang+' '+mode+': saved caption unlocks the real file picker exactly once');
    await p.unmount();
  }
}


async function refs223RemovalRaceChecks(){
  for(const lang of ['en','ru'])for(const clearBy of ['filter','escape']){
    const state={session:[],history:[],local:{uiLanguage:lang},failRemovalIds:['job-refused'],jobs:[
      {id:'job-ok',op:'op-ok',site:'x',filename:'saved.jpg',state:'complete',createdAt:2,received:500,total:500},
      {id:'job-refused',op:'op-refused',site:'x',filename:'refused.jpg',state:'cancelled',createdAt:1,received:0,total:null}
    ]};
    const p=await page('full',state,{hash:'#downloads'}),send=p.chrome.runtime.sendMessage;
    await p.click(p.qa('[data-slot="downloads-grouping"] button')[1]);
    const site=p.q('[data-job="job-ok"] [data-slot="job-site"]');
    assert(site && !site.parentElement.className.includes('max-lg:hidden'),`notion222 ${lang}: Timeline fallback rows retain site identity at narrow widths`);
    let release;const gate=new Promise(resolve=>release=resolve);
    p.chrome.runtime.sendMessage=async m=>{if(m.action==='DOWNLOADS_COMMAND'&&m.command==='remove'&&m.id==='job-ok')await gate;return send(m);};
    await p.click(p.q('[data-slot="downloads-select-mode"]'));await p.click(p.q('[data-slot="selection-select-all"]'));
    await p.click(p.q('[data-slot="selection-remove-records"]'));await p.click(p.q('[data-slot="selection-remove-records"]'));
    if(clearBy==='filter'){await p.type(p.q('#globalSearch'),'refused');await p.type(p.q('#globalSearch'),'');}
    else {const section=p.q('[data-slot="results-section"]');section.focus();await p.key(section,'Escape');}
    await p.U.act(async()=>release());await p.settle(8);
    assert(!p.qa('[data-job][data-selected="true"]').length && p.q('[data-slot="selection-count"]').textContent.includes('0'),`refs223 ${lang}: clearing by ${clearBy} during removal never restores a refused selection`);
    await p.unmount();
  }
}

async function refs223DownloadSelectionChecks(){
  const shiftClick=async(p,el)=>{await p.U.act(async()=>{el.dispatchEvent(new p.win.MouseEvent('click',{bubbles:true,cancelable:true,shiftKey:true}));await sleep(0)});await p.settle(3)};
  const selectedIds=p=>p.qa('[data-job][data-selected="true"]').map(n=>n.dataset.job);
  const checkOf=(p,id)=>p.q(`[data-job="${id}"] [data-slot="download-select-item"]`);
  for(const lang of ['en','ru']){
    const ru=lang==='ru';
    // 1. Scope boundary: Overview and Quick popup have no selection controls.
    {
      const r=rec({site:'x',filename:'overview-item.jpg',state:'complete'});
      const jobs=[{id:'job-ov-1',op:r.id,site:'x',filename:r.filename,state:'complete',createdAt:10,received:100,total:100}];
      const ov=await page('full',{session:[r],history:[r],jobs,local:{uiLanguage:lang}},{hash:'#history'});
      assert(ov.qa('[data-job]').length===1 && !ov.q('[data-slot="downloads-select-mode"]') && !ov.q('[data-slot="download-selection-bar"]') && !ov.q('[data-slot="download-select-item"]'),`refs223 ${lang}: Overview keeps current behavior without selection controls`);
      await ov.unmount();
      const qp=await page('quick',{session:[r],history:[],jobs,local:{uiLanguage:lang}});
      assert(qp.qa('[data-job]').length===1 && !qp.q('[data-slot="downloads-select-mode"]') && !qp.q('[data-slot="download-selection-bar"]') && !qp.q('[data-slot="download-select-item"]'),`refs223 ${lang}: toolbar popup keeps current behavior without selection controls`);
      await qp.unmount();
    }
    // 2. Entry, accessible checkbox names, nested controls, Shift range vs collapsed groups, views, progress snapshots, filters, and Escape.
    {
      const recA=rec({id:'op-sel-a',site:'x',filename:'alpha.jpg',state:'complete',postUrl:'https://x.com/artist/status/101',author:{site:'x',id:'alice',userId:'42',name:'Alice'}});
      const recB0=rec({id:'op-sel-b0',site:'x',filename:'batch-zero.jpg',state:'complete',postUrl:'https://x.com/artist/status/102'});
      const recB1=rec({id:'op-sel-b1',site:'x',filename:'batch-one.mp4',state:'complete',postUrl:'https://x.com/artist/status/102',output:{type:'video',ext:'.mp4',evidence:'verified_mime',mime:'video/mp4',sizeBytes:4000,sizeKind:'measured'}});
      const jobs=[
        {id:'job-a',op:recA.id,site:'x',filename:recA.filename,state:'complete',postUrl:recA.postUrl,author:{site:'x',id:'alice',userId:'42',name:'Alice'},createdAt:T0+50,received:1000,total:1000,location:'browser',downloadId:11},
        {id:'job-b0',op:recB0.id,site:'x',batch:'b-main',batchIndex:0,filename:recB0.filename,state:'complete',postUrl:recB0.postUrl,createdAt:T0+40,received:1000,total:1000},
        {id:'job-b1',op:recB1.id,site:'x',batch:'b-main',batchIndex:1,filename:recB1.filename,state:'complete',postUrl:recB1.postUrl,createdAt:T0+39,received:4000,total:4000},
        {id:'job-r1',op:'op-r1',site:'reddit',filename:'reddit-clip.mp4',state:'complete',postUrl:'https://www.reddit.com/comments/xyz987',author:{name:'Bob'},createdAt:T0+20,received:2048,total:2048,location:'directory'},
        {id:'job-r2',op:'op-r2',site:'reddit',filename:'reddit-pic.png',state:'complete',postUrl:'https://www.reddit.com/comments/xyz988',createdAt:T0+19,received:1024,total:1024}
      ];
      const batches=[{id:'b-main',site:'x',count:2,saved:2,failed:0,cancelled:0,skipped:0,remaining:0,createdAt:T0+40}];
      const draft={id:'post-00000000-0000-4000-8000-000000000223',state:'draft',text:'',source:recA.postUrl,author:'Alice',includeSource:true,creditMode:'linked_author',channel:'',delivery:'media',collecting:false,revision:1,items:[],createdAt:1,error:''};
      const postCalls=[];
      const state={
        session:[recA,recB0,recB1],
        history:[],
        jobs,
        batches,
        nativeItems:[{id:11,state:'complete',exists:true,byExtensionId:'testid'}],
        local:{uiLanguage:lang},
        postsRoute:async m=>{postCalls.push(m);return m.action==='POSTS_FROM_SAVE'?{success:true,draft,file:null}:{success:false};}
      };
      const p=await page('full',state,{hash:'#downloads'});
      const send=p.chrome.runtime.sendMessage;
      p.chrome.runtime.sendMessage=async msg=>msg.action==='IMAGE_PREVIEW_CHECK'?{success:true,...state.jobs.find(j=>j.id===msg.id),gallery:state.jobs}:send(msg);
      p.win.indexedDB={};
      p.win.MediaLatchThumbnails.originals=()=>({get:async id=>new p.win.Blob([id],{type:'image/png'})});
      p.win.URL.createObjectURL=()=>'blob:chrome-extension://testid/sel-preview';
      p.win.URL.revokeObjectURL=()=>{};
      p.win.HTMLImageElement.prototype.decode=async function(){};
      p.win.HTMLMediaElement.prototype.pause=function(){};
      p.win.HTMLMediaElement.prototype.load=function(){};

      const modeBtn=()=>p.q('[data-slot="downloads-select-mode"]');
      assert(modeBtn() && modeBtn().getAttribute('aria-pressed')==='false' && !p.q('[data-slot="download-selection-bar"]') && modeBtn().title.includes(ru?'фильтров':'filters'),`refs223 ${lang}: labelled selection mode toggle starts inactive with filter-reset hint`);
      await p.click(modeBtn());
      assert(modeBtn().getAttribute('aria-pressed')==='true' && p.q('[data-slot="download-selection-bar"]') && p.q('[data-slot="selection-count"]').textContent.includes('0'),`refs223 ${lang}: entering selection mode shows compact action bar with 0 selected`);

      // Expand second site group so all 5 rows (ResultRow + fallback queue rows) are visible.
      await p.click(p.q('[data-site="reddit"] [data-slot="site-toggle"]'));
      const expectedNames=[['job-a','alpha.jpg'],['job-b0','batch-zero.jpg'],['job-b1','batch-one.mp4'],['job-r1','reddit-clip.mp4'],['job-r2','reddit-pic.png']];
      assert(expectedNames.every(([id,name])=>{const cb=checkOf(p,id);return cb?.getAttribute('role')==='checkbox' && (cb.getAttribute('aria-label')||'').includes(name);}),`refs223 ${lang}: every rendered row checkbox names its file`);

      // Ordinary checkbox toggle.
      await p.click(checkOf(p,'job-a'));
      assert(selectedIds(p).join()==='job-a' && p.q('[data-slot="selection-count"]').textContent.includes('1'),`refs223 ${lang}: ordinary click selects row`);
      await p.click(checkOf(p,'job-a'));
      assert(selectedIds(p).length===0,`refs223 ${lang}: second ordinary click unchecks row`);
      await p.click(checkOf(p,'job-a'));

      // Nested controls execute their own action without toggling selection, and Escape inside overlays never clears selection.
      await p.click(p.q('[data-job="job-a"] [data-slot="row-details-toggle"]'));
      assert(p.q('[data-slot="job-info-content"]') && selectedIds(p).join()==='job-a',`refs223 ${lang}: row details toggle keeps selection intact`);
      await p.click(p.q('[data-job="job-a"] [data-slot="folder-show"]'));
      assert(p.calls.folderShows.includes(11) && selectedIds(p).join()==='job-a',`refs223 ${lang}: Show in folder keeps selection intact`);
      await p.click(p.q('[data-job="job-a"] [data-slot="job-create-draft"]'));
      assert(postCalls.length===1 && postCalls[0].action==='POSTS_FROM_SAVE' && !postCalls.some(m=>m.action==='POSTS_PUBLISH') && selectedIds(p).join()==='job-a',`refs223 ${lang}: Post draft action keeps selection intact and never publishes`);
      await p.click(p.q('[data-job="job-a"] [data-slot="author-link"]'));
      assert(selectedIds(p).join()==='job-a',`refs223 ${lang}: Author link click keeps selection intact`);
      await p.key(p.q('[data-job="job-a"] [data-slot="source-menu"]'),'Enter');
      assert(p.q('[role="menu"]') && selectedIds(p).join()==='job-a',`refs223 ${lang}: opening Source menu keeps selection intact`);
      await p.key(p.q('[role="menu"]'),'Escape');
      assert(!p.q('[role="menu"]') && selectedIds(p).join()==='job-a',`refs223 ${lang}: Escape closes Source menu without clearing selection`);
      await p.click(p.q('[data-job="job-r1"] [data-slot="job-info"]'));
      assert(p.q('[data-slot="job-info-content"]') && selectedIds(p).join()==='job-a',`refs223 ${lang}: opening JobInfo popover keeps selection intact`);
      await p.key(p.q('[data-slot="job-info-content"]'),'Escape');
      assert(!p.q('[data-slot="job-info-content"]') && selectedIds(p).join()==='job-a',`refs223 ${lang}: Escape closes JobInfo popover without clearing selection`);
      await p.click(p.q('[data-job="job-r1"] [data-slot="folder-limited"]'));
      assert(p.q('[data-slot="folder-limit-info"]') && selectedIds(p).join()==='job-a',`refs223 ${lang}: opening folder-limit popover keeps selection intact`);
      await p.key(p.q('[data-slot="folder-limit-info"]'),'Escape');
      assert(!p.q('[data-slot="folder-limit-info"]') && selectedIds(p).join()==='job-a',`refs223 ${lang}: Escape closes folder-limit popover without clearing selection`);
      await p.click(p.q('[data-job="job-a"] [data-slot="media-thumbnail"]'));
      assert(p.q('[data-slot="image-preview"]') && selectedIds(p).join()==='job-a',`refs223 ${lang}: opening MediaThumbnail preview keeps selection intact`);
      await p.key(p.q('[data-slot="image-preview"]'),'Escape');
      await p.U.act(async()=>{await sleep(180)});await p.settle(4);
      assert(!p.q('[data-slot="image-preview"]') && selectedIds(p).join()==='job-a',`refs223 ${lang}: Escape closes image preview dialog without clearing selection`);

      // Inclusive Shift+Click range & collapsed group protection.
      await p.click(p.q('[data-batch="b-main"] [data-slot="batch-toggle"]'));
      await p.click(p.q('[data-slot="selection-clear"]'));
      await p.click(checkOf(p,'job-a'));
      await shiftClick(p,checkOf(p,'job-r1'));
      assert(selectedIds(p).join()==='job-a,job-r1',`refs223 ${lang}: Shift-click across a collapsed batch selects only displayed files`);
      await p.click(p.q('[data-batch="b-main"] [data-slot="batch-toggle"]'));
      assert(selectedIds(p).join()==='job-a,job-r1',`refs223 ${lang}: re-expanding the collapsed batch confirms hidden batch rows were never selected`);
      await p.click(p.q('[data-slot="selection-clear"]'));
      await p.click(p.q('[data-site="x"] [data-slot="site-toggle"]'));
      await p.click(checkOf(p,'job-r2'));
      await shiftClick(p,checkOf(p,'job-r1'));
      assert(selectedIds(p).join()==='job-r1,job-r2',`refs223 ${lang}: upward Shift-click selects inclusive displayed range`);
      await p.click(p.q('[data-site="x"] [data-slot="site-toggle"]'));
      assert(selectedIds(p).join()==='job-r1,job-r2',`refs223 ${lang}: collapsed site rows stayed unselected`);

      // View (List <-> Gallery) and Grouping (By site <-> Timeline) retain valid IDs.
      await p.click(checkOf(p,'job-a'));
      await p.click(p.qa('[data-slot="downloads-grouping"] button')[1]);
      assert(selectedIds(p).slice().sort().join()==='job-a,job-r1,job-r2',`refs223 ${lang}: Timeline grouping retains selected job IDs`);
      await p.click(p.qa('[data-slot="downloads-view"] button')[1]);
      assert(p.qa('.ml-gallery-grid .ml-download-selection-card-check [data-slot="download-select-item"]').length===4 && selectedIds(p).slice().sort().join()==='job-a,job-r1,job-r2',`refs223 ${lang}: Gallery view renders one checkbox per visible card and retains selected job IDs`);
      await p.click(p.qa('[data-slot="downloads-view"] button')[0]);
      await p.click(p.qa('[data-slot="downloads-grouping"] button')[0]);
      assert(selectedIds(p).slice().sort().join()==='job-a,job-r1,job-r2',`refs223 ${lang}: returning to By-site List retains selected job IDs`);

      // Stable IDs across reordered progress snapshots and reconciliation of removed IDs.
      state.jobs=[
        {id:'job-live-stream',op:'op-live-stream',site:'x',filename:'stream.mp4',state:'receiving',createdAt:T0+60,received:512,total:2048,speed:256,speedAt:Date.now()},
        ...state.jobs.slice().reverse()
      ];
      await p.U.act(async()=>{for(const cb of state.msgListeners||[])cb({action:'DOWNLOADS_CHANGED'});await sleep(5)});await p.settle(5);
      assert(selectedIds(p).slice().sort().join()==='job-a,job-r1,job-r2' && p.q('[data-slot="selection-count"]').textContent.includes('3'),`refs223 ${lang}: reordered progress snapshot preserves exact selected job IDs`);
      state.jobs=state.jobs.filter(j=>j.id!=='job-r2');
      await p.U.act(async()=>{for(const cb of state.msgListeners||[])cb({action:'DOWNLOADS_CHANGED'});await sleep(5)});await p.settle(5);
      assert(selectedIds(p).slice().sort().join()==='job-a,job-r1' && p.q('[data-slot="selection-count"]').textContent.includes('2'),`refs223 ${lang}: externally removed job ID is reconciled out automatically`);

      // Filter changes clear selection AND Shift range anchor.
      await p.type(p.q('#globalSearch'),'alpha');
      assert(selectedIds(p).length===0 && p.q('[data-slot="selection-count"]').textContent.includes('0'),`refs223 ${lang}: search filter clears selection`);
      await p.type(p.q('#globalSearch'),'');
      await shiftClick(p,checkOf(p,'job-b1'));
      assert(selectedIds(p).join()==='job-b1',`refs223 ${lang}: filter change also cleared the prior Shift range anchor`);
      await p.click(p.qa('[data-slot="queue-type-filter"] button')[2]);
      assert(selectedIds(p).length===0,`refs223 ${lang}: media filter clears selection`);
      await p.click(p.qa('[data-slot="queue-type-filter"] button')[0]);

      // Escape inside search input vs Escape clearing selection and exiting mode.
      await p.click(checkOf(p,'job-a'));
      await p.click(checkOf(p,'job-b0'));
      assert(selectedIds(p).length===2,`refs223 ${lang}: two items selected before Escape checks`);
      const search=p.q('#globalSearch');search.focus();
      await p.key(search,'Escape');
      assert(selectedIds(p).length===2 && p.q('[data-slot="download-selection-bar"]'),`refs223 ${lang}: Escape inside search input never clears selection`);
      checkOf(p,'job-a').focus();
      await p.key(checkOf(p,'job-a'),'Escape');
      assert(selectedIds(p).length===0 && p.q('[data-slot="download-selection-bar"]'),`refs223 ${lang}: Escape outside inputs/overlays clears selection first`);
      const clearBtn=p.q('[data-slot="selection-select-all"]');clearBtn.focus();
      await p.key(clearBtn,'Escape');
      assert(!p.q('[data-slot="download-selection-bar"]') && modeBtn().getAttribute('aria-pressed')==='false' && p.doc.activeElement===modeBtn(),`refs223 ${lang}: second Escape on empty selection exits selection mode and restores toggle focus`);
      await p.unmount();
    }
    // 3. Select all selects all matching jobs including items beyond Load more.
    {
      const jobs=Array.from({length:125},(_,n)=>({id:'job-many-'+n,op:'archive-many-'+n,archived:true,site:'x',filename:'archive-'+n+'.jpg',state:'complete',createdAt:n+1,received:10,total:10,speed:0,error:''}));
      const p=await page('full',{session:[],history:[],jobs,local:{uiLanguage:lang}},{hash:'#downloads'});
      await p.click(p.q('[data-slot="downloads-select-mode"]'));
      assert(p.qa('[data-job]').length===100 && p.q('[data-slot="history-window"]') && p.q('[data-slot="selection-select-all"]').textContent.includes('125'),`refs223 ${lang}: Select all names all 125 matching items beyond the first portion`);
      await p.click(p.q('[data-slot="selection-select-all"]'));
      assert(p.q('[data-slot="selection-count"]').textContent.includes('125') && selectedIds(p).length===100,`refs223 ${lang}: Select all selects all 125 matching IDs with truthful count`);
      await p.click(p.q('[data-slot="history-window"] button'));
      assert(selectedIds(p).length===125,`refs223 ${lang}: items in the next portion are already selected`);
      await p.click(p.q('[data-slot="selection-clear"]'));
      assert(selectedIds(p).length===0 && p.q('[data-slot="selection-count"]').textContent.includes('0'),`refs223 ${lang}: Clear resets full selection`);
      await p.unmount();
    }
    // 4. Selection Copy links: empty/unvalidated refusal, bounded 6-in-flight de-duplicated copy, partial and clipboard error states.
    {
      const session=Array.from({length:12},(_,n)=>rec({id:'op-selcopy-'+(n<2?0:n),site:'x',postUrl:'https://x.com/artist/status/'+(2000+(n<3?0:n)),filename:'copy-'+n+'.jpg',state:'complete'}));
      const jobs=[
        {id:'job-nolink',op:'op-nolink',site:'x',filename:'nolink.jpg',state:'complete',createdAt:300},
        {id:'job-unsafe',op:'op-unsafe',site:'x',filename:'unsafe.jpg',state:'complete',postUrl:'javascript:alert(1)',createdAt:299},
        ...session.map((r,n)=>({id:'job-selcopy-'+n,op:r.id,site:'x',postUrl:r.postUrl,filename:'copy-'+n+'.jpg',state:'complete',createdAt:200-n}))
      ];
      const pending=[],started=[],copied=[];
      let active=0,peak=0,failClipboard=false;
      const resolveUrl=op=>'https://x.com/artist/status/'+(op==='op-selcopy-0'||op==='op-selcopy-2'?2000:2000+Number(op.split('-').at(-1)));
      const state={
        session,
        history:[],
        jobs,
        local:{uiLanguage:lang},
        sourceRoute:m=>{
          started.push(m.op);active++;peak=Math.max(peak,active);
          return new Promise((resolve,reject)=>pending.push(()=>{active--;if(m.op==='op-selcopy-4')reject(Error('MISSING'));else resolve({success:true,url:resolveUrl(m.op)});}));
        }
      };
      const p=await page('full',state,{hash:'#downloads',clipboard:{writeText:async text=>{if(failClipboard)throw Error('CLIPBOARD_DENIED');copied.push(text);}}});
      await p.click(p.q('[data-slot="downloads-select-mode"]'));
      await p.click(checkOf(p,'job-nolink'));
      await p.click(checkOf(p,'job-unsafe'));
      await p.click(p.q('[data-slot="selection-copy-links"]'));
      assert(started.length===0 && copied.length===0 && p.calls.releaseRequests.length===0 && p.q('[data-slot="action-notice"]').textContent.includes(ru?'нет ссылок':'No selected items'),`refs223 ${lang}: missing or unsafe post URLs report empty without IPC, media fetch or clipboard write`);
      await p.click(p.q('[data-slot="selection-select-all"]'));
      await p.click(p.q('[data-slot="selection-copy-links"]'));
      assert(started.length===6 && active===6 && copied.length===0 && p.q('[data-slot="selection-copy-links"]').disabled,`refs223 ${lang}: selection Copy links bounds concurrency to 6 and waits before clipboard write`);
      while(pending.length){const batch=pending.splice(0);await p.U.act(async()=>{for(const release of batch.reverse())release()});await p.settle(4);}
      assert(started.length===11 && peak===6 && active===0 && copied.length===1 && copied[0].split('\n').length===9,`refs223 ${lang}: shared post operations and duplicate resolved URLs are de-duplicated in display order`);
      assert(p.q('[data-slot="action-notice"]').textContent.includes(ru?'Часть источников':'Some sources'),`refs223 ${lang}: missing/rejected sources report partial copy`);
      failClipboard=true;
      state.sourceRoute=async m=>({success:true,url:resolveUrl(m.op)});
      await p.click(p.q('[data-slot="selection-copy-links"]'));
      assert(copied.length===1 && p.q('[data-slot="action-notice"]').getAttribute('data-tone')==='error' && p.q('[data-slot="action-notice"]').textContent.includes(ru?'Не удалось':'could not be copied'),`refs223 ${lang}: failed clipboard write reports error without claiming success`);
      await p.unmount();
    }
    // 5. Selection Remove records: eligibility count, file-safety confirmation, active/uncertain/refused retention, and zero side effects.
    {
      const jobs=[
        {id:'job-ok-complete',op:'op-ok-complete',site:'x',filename:'saved.jpg',state:'complete',createdAt:60,received:500,total:500,downloadId:77,location:'browser'},
        {id:'job-ok-archived',op:'archive-ok',archived:true,site:'x',filename:'archived.jpg',state:'complete',createdAt:50,received:500,total:500},
        {id:'job-ok-failed',op:'op-ok-failed',site:'x',filename:'failed.jpg',state:'failed',error:'NETWORK_TIMEOUT',createdAt:40,received:0,total:null},
        {id:'job-refused',op:'op-refused',site:'x',filename:'refused.jpg',state:'cancelled',error:'CANCELLED',createdAt:30,received:0,total:null},
        {id:'job-active',op:'op-active',site:'x',filename:'active.mp4',state:'receiving',createdAt:20,received:512,total:2048,speed:128},
        {id:'job-uncertain',op:'op-uncertain',site:'x',filename:'uncertain.png',state:'failed',error:'EXPORT_UNCERTAIN',ready:true,createdAt:10,received:1024,total:1024}
      ];
      const state={session:[],history:[],jobs,failRemovalIds:['job-refused'],local:{uiLanguage:lang}};
      const p=await page('full',state,{hash:'#downloads'});
      await p.click(p.q('[data-slot="downloads-select-mode"]'));
      await p.click(p.q('[data-slot="selection-select-all"]'));
      const removeBtn=()=>p.q('[data-slot="selection-remove-records"]');
      assert(p.q('[data-slot="selection-count"]').textContent.includes('6') && removeBtn().textContent.includes('(4)') && p.q('[data-slot="selection-eligibility"]').textContent.includes('4') && p.q('[data-slot="selection-eligibility"]').textContent.includes('2') && p.q('[data-slot="selection-files-note"]').textContent.includes(ru?'файлы остаются':'files stay'),`refs223 ${lang}: bar shows exact removable count (4 of 6) and file-preservation note before removal`);
      await p.click(removeBtn());
      assert(removeBtn().getAttribute('data-confirm')==='true' && removeBtn().textContent.includes('(4)') && removeBtn().textContent.includes(ru?'файлы останутся':'files stay') && p.q('[data-slot="selection-remove-cancel"]') && !(state.downloadCommands||[]).length,`refs223 ${lang}: first click arms confirmation naming exported file safety without sending IPC`);
      await p.click(p.q('[data-slot="selection-remove-cancel"]'));
      assert(!removeBtn().hasAttribute('data-confirm') && !p.q('[data-slot="selection-remove-cancel"]') && !(state.downloadCommands||[]).length,`refs223 ${lang}: Cancel disarms confirmation cleanly`);
      const beforeMsgLen=p.calls.messages.length,beforeRelLen=p.calls.releaseRequests.length,beforeFolderLen=p.calls.folderSearches.length;
      await p.click(removeBtn());
      await p.click(removeBtn());
      assert(JSON.stringify(state.downloadCommands)===JSON.stringify([
        {command:'remove',id:'job-ok-complete'},
        {command:'remove',id:'job-ok-archived'},
        {command:'remove',id:'job-ok-failed'},
        {command:'remove',id:'job-refused'}
      ]),`refs223 ${lang}: Remove records sends remove only for eligible terminal items, never cancelling active or uncertain jobs`);
      assert(p.calls.messages.slice(beforeMsgLen).filter(m=>m==='DOWNLOADS_LIST').length===1 && p.calls.messages.slice(beforeMsgLen).every(m=>['DOWNLOADS_COMMAND','DOWNLOADS_LIST','FEEDBACK_LIST','FEEDBACK_MARK_SEEN'].includes(m)) && p.calls.releaseRequests.length===beforeRelLen && p.calls.folderSearches.length===beforeFolderLen,`refs223 ${lang}: Remove records causes zero publish, cloud, network or file side effects`);
      assert(p.qa('[data-job]').map(n=>n.dataset.job).join()==='job-refused,job-active,job-uncertain' && selectedIds(p).join()==='job-refused,job-active,job-uncertain',`refs223 ${lang}: refused, active and EXPORT_UNCERTAIN rows remain in the list and stay selected`);
      assert(p.q('[data-slot="download-selection-status"]').classList.contains('text-danger') && p.q('[data-slot="download-selection-status"]').textContent.includes('3'),`refs223 ${lang}: partial removal refusal is reported truthfully without claiming all records were removed`);
      state.failRemovalIds=[];
      assert(removeBtn().textContent.includes('(1)') && !removeBtn().disabled,`refs223 ${lang}: remaining refused item stays retryable for removal`);
      await p.click(removeBtn());
      await p.click(removeBtn());
      assert(p.qa('[data-job]').map(n=>n.dataset.job).join()==='job-active,job-uncertain' && selectedIds(p).join()==='job-active,job-uncertain' && removeBtn().disabled,`refs223 ${lang}: once only active and EXPORT_UNCERTAIN items remain, they stay untouched and Remove disables`);
      await p.unmount();
    }
  }
}

async function refs247SelectedDraftChecks(){
  for(const lang of ['en','ru']){
    const rows=Array.from({length:11},(_,i)=>({id:'op-247-'+i,site:'x',filename:'selected-'+i+'.png',state:'complete',postUrl:'https://x.com/artist/status/'+(100+i)}));
    const jobs=rows.map((r,i)=>({id:'job-247-'+i,op:r.id,site:'x',filename:r.filename,state:'complete',createdAt:T0-i,received:100,total:100}));
    const draft={id:'post-00000000-0000-4000-8000-000000000247',state:'draft',text:'',source:'',includeSource:false,channel:'',delivery:'media',items:[],revision:1};
    const messages=[];let reject=false,retained=false,errorCode='POST_FILE_INVALID',waiting;
    const p=await page('full',{session:rows,history:[],jobs,local:{uiLanguage:lang},postsRoute:async m=>{messages.push(m);if(m.action==='POSTS_FROM_SAVES'){if(waiting)await waiting;return reject?{success:false,error:errorCode,failedIds:[jobs[1].id],...retained?{draftId:draft.id}:{}}:{success:true,draft};}return {success:!retained};}},{hash:'#downloads'});
    await p.click(p.q('[data-slot="downloads-select-mode"]'));
    const button=()=>p.q('[data-slot="selection-create-draft"]'),selected=()=>p.qa('[data-job][data-selected="true"]').map(e=>e.dataset.job);
    assert(button().disabled && button().getAttribute('aria-describedby')==='selection-draft-hint' && p.q('#selection-draft-hint').textContent.includes('1–10'),`refs247 ${lang}: empty action is disabled with visible, associated album/original/limit guidance`);
    await p.click(p.q('[data-slot="selection-select-all"]'));
    assert(button().disabled && button().textContent.includes('11'),`refs247 ${lang}: eleven selected files are never silently truncated`);
    await p.click(p.q('[data-slot="selection-clear"]'));
    for(const j of jobs.slice(0,2))await p.click(p.q(`[data-job="${j.id}"] [data-slot="download-select-item"]`));
    assert(!button().disabled && button().textContent.includes('(2)'),`refs247 ${lang}: two chosen records enable one counted draft action`);
    const order=selected();let release;waiting=new Promise(resolve=>release=resolve);await p.click(button());
    assert(button().disabled && button().getAttribute('aria-busy')==='true' && button().querySelector('svg.animate-spin.motion-reduce\\:animate-none') && button().textContent.includes(lang==='ru'?'Подготовка':'Preparing'),`refs247 ${lang}: pending import has a visible waiting label and reduced-motion-safe spinner`);
    await p.U.act(async()=>release());waiting=null;await p.settle(4);
    const request=messages.find(m=>m.action==='POSTS_FROM_SAVES');
    assert(request?.files.map(j=>j.id).join()===order.join() && request.files.every(j=>Object.keys(j).sort().join()==='id,op'),`refs247 ${lang}: one worker request preserves displayed order and sends only stable job references`);
    assert(messages.filter(m=>m.action==='POSTS_OPEN_MANAGER').length===1 && !messages.some(m=>m.action==='POSTS_PUBLISH'||m.action==='POSTS_FROM_SAVE') && selected().join()===order.join(),`refs247 ${lang}: one editor opens without publishing or creating individual drafts; selection remains`);
    reject=true;await p.click(button());
    assert(p.q('[data-slot="download-selection-status"]').textContent.includes(jobs[1].filename) && selected().join()===order.join() && !button().disabled,`refs247 ${lang}: failed import names the affected file, keeps selection and permits an explicit retry`);
    assert(p.q('[data-slot="download-selection-status"] [role="status"]'),`refs247 ${lang}: persistent error is announced without moving focus`);
    retained=true;await p.click(button());const recovery=p.q('[data-slot="download-selection-status"] button');
    assert(recovery && p.q('[data-slot="download-selection-status"]').textContent.includes(lang==='ru'?'восстановления':'recovery'),`refs247 ${lang}: failed cleanup exposes the retained draft and an explicit recovery action`);
    await p.click(recovery);
    assert(p.q('[data-slot="download-selection-status"]').textContent.includes(lang==='ru'?'восстановления':'recovery') && selected().join()===order.join(),`refs247 ${lang}: failed editor opening keeps the recovery notice and selection without an unhandled rejection`);
    for(const [code,expected] of [['POST_FAILED',lang==='ru'?'Не удалось выполнить действие':'Could not complete this action'],['POST_BUSY',lang==='ru'?'Дождитесь':'Wait'],['POST_INTERRUPTED',lang==='ru'?'Подготовка прервалась':'Preparation was interrupted'],['DIRECTORY_ACCESS_REQUIRED',lang==='ru'?'Выберите её снова':'Select the same folder'],['STORAGE_QUOTA',lang==='ru'?'Освободите место':'Free some disk space']]){
      errorCode=code;await p.click(button());
      assert(p.q('[data-slot="download-selection-status"]').textContent.includes(expected) && p.q('[data-slot="download-selection-status"] button') && selected().join()===order.join(),`refs247 ${lang}: ${code} keeps the draft action and reports the actual next step`);
    }
    reject=false;await p.click(button());
    const openerText=p.q('[data-slot="download-selection-status"]').textContent;
    assert(openerText.includes(lang==='ru'?'Не удалось открыть редактор':'editor could not open') && !openerText.includes(lang==='ru'?'Подготовка прервалась':'Preparation was interrupted') && !openerText.includes(lang==='ru'?'Проверьте, что сохранения':'Check that each save'),`refs247 ${lang}: a ready draft with a failed editor opener is not mislabelled as a failed import`);
    assert(openerText.includes(p.q('[data-slot="download-selection-status"] button').textContent),`refs247 ${lang}: editor recovery instructions name the actual localized button`);
    reject=true;retained=false;errorCode='POST_FAILED';await p.click(button());
    const failedText=p.q('[data-slot="download-selection-status"]').textContent;
    assert(failedText.includes(lang==='ru'?'Проверьте, что сохранения':'Check that each save') && !failedText.includes(lang==='ru'?'Черновик сохранён':'draft is retained') && !p.q('[data-slot="download-selection-status"] button'),`refs247 ${lang}: a generic import failure without a retained draft ID never claims draft retention`);
    await p.unmount();
  }
}


async function ui258RefinementChecks(){
 {
  const batch={id:'batch-large258',site:'x',count:10,saved:10,failed:0,cancelled:0,skipped:0,remaining:0,createdAt:T0};
  const jobs=Array.from({length:10},(_,i)=>({id:'job-large258-'+i,op:'op-large258-'+i,site:'x',filename:i+'.jpg',state:'complete',received:10,total:10,createdAt:T0,batch:batch.id,batchIndex:i}));
  const p=await page('full',{session:[],history:[rec({site:'x'})],jobs,batches:[batch],local:{uiLanguage:'en'}},{hash:'#history'});
  try{await p.click(p.q('[data-slot="platform-details-toggle"]'));await p.settle(3);assert(p.qa('[data-slot="overview-queue"] [data-job]').length===10&&p.q('[data-slot="overview-queue"] [data-slot="batch-toggle"]').getAttribute('aria-expanded')==='false','overview260: a ten-file post occupies one intact preview entry, and Details leaves it collapsed');}finally{await p.unmount();}
 }

 for(const lang of ['en','ru']){
  const channels=Array.from({length:20},(_,i)=>({id:'-100'+String(1234567890+i),label:'Channel '+(i+1),username:'channel'+(i+1)}));
  const world=cloudWorld({backend:'mega'});
  for(const id of Object.keys(world.providers))Object.assign(world.providers[id],{state:'connected',label:id});
  Object.assign(world.providers.telegram,{channels,channel:channels[0].id});
  const filename='2026-11-05_19-37-33_ x_長い名前_👩‍🎨_mmnyang_oo.png';
  const quick=await page('quick',{session:[],history:[],local:{uiLanguage:lang},cloudRoute:world.route,jobs:[{id:'job-ui258-long',op:'ui258-long',site:'x',filename,state:'complete',createdAt:T0,received:10,total:10}]});
  try{
   const name=quick.q('[data-slot="file-name"]');
   assert(name?.textContent===filename&&name.title===filename&&name.querySelector('.sr-only')?.textContent==='2026-11-05_19-37-33_ '&&name.lastElementChild.textContent.endsWith('_mmnyang_oo.png'),'ui258 '+lang+': compact names hide only the generated prefix while retaining exact accessible text and a single native ellipsis');
   assert(!name.lastElementChild.classList.contains('text-ellipsis'),'ui258 '+lang+': fixed-tail clipping never adds a second ellipsis or drops the extension');
   const trigger=quick.q('[data-slot="destination-select"]');trigger.focus();await quick.key(trigger,'Enter');await quick.settle(3);
   const menu=quick.q('[data-destination-menu]');
   assert(menu?.classList.contains('ml-route-menu')&&quick.qa('[role="menuitemradio"],[role="menuitem"]',menu).length===4&&quick.q('[data-slot="select-separator"]',menu)&&!quick.q('[data-slot="select-scroll-up-button"]',menu)&&!quick.q('[data-slot="select-scroll-down-button"]',menu),'ui258 '+lang+': four compact cloud items have a plain separator and no scroll arrow overlays');
   await quick.key(quick.doc.activeElement,'Escape');await quick.settle(3);
   assert(quick.doc.activeElement===trigger&&!quick.q('[data-destination-menu]'),'ui258 '+lang+': Escape returns cloud focus to its trigger');
   assert(quick.q('[data-slot="quick-posting-target"]')&&!quick.q('[data-slot="quick-posting-target"]').hasAttribute('data-active'),'ui258 '+lang+': connected Telegram channels have a separate posting shortcut');
  }finally{await quick.unmount();}
  const storage=await page('full',{session:[],history:[],local:{uiLanguage:lang},cloudRoute:world.route},{hash:'#storage'});
  try{
   await storage.click(storage.q('#storageInspect-telegram'));
   const channel=storage.q('#storageChannel');channel.focus();await storage.key(channel,'ArrowDown');await storage.settle(3);
   const list=storage.q('.ml-channel-menu');
   assert(storage.qa('[data-slot="channel-choice"]',list).length===20&&storage.qa('[data-slot="channel-identity"]',list).length===20&&!storage.q('[data-slot="select-scroll-down-button"]',list),'ui258 '+lang+': long posting lists retain all 20 channels without scroll arrow overlays');
   await storage.key(storage.doc.activeElement,'End');await storage.settle(3);
   assert(storage.doc.activeElement.textContent.includes('Channel 20'),'ui258 '+lang+': End reaches the final channel');
   await storage.key(storage.doc.activeElement,'Escape');await storage.settle(3);
   assert(storage.doc.activeElement===channel&&!world.log.some(m=>['CLOUD_SELECT','CLOUD_TELEGRAM_CHANNEL'].includes(m.action)),'ui258 '+lang+': keyboard traversal sends no selection');
  }finally{await storage.unmount();}
  const drafts=[{id:'post-00000000-0000-4000-8000-000000000258',channel:'-1009999999999'},{id:'post-00000000-0000-4000-8000-000000000259',channel:''}].map((r,i)=>({...r,state:'draft',revision:1,text:'Draft '+i,includeSource:false,delivery:'media',items:[],createdAt:2-i}));
  const posts=await page('full',{session:[],history:[],local:{uiLanguage:lang},postsRoute:async m=>m.action==='POSTS_LIST'?{success:true,drafts,telegram:{state:'connected',supportsUrlButton:true,channels}}:{success:false,error:'POST_FAILED'}},{hash:'#posting'});
  try{const labels=posts.qa('[data-slot="draft-channel"]');assert(labels[0]?.textContent.includes(lang==='ru'?'Канал недоступен':'Channel unavailable')&&labels[0].textContent.includes('-1009999999999')&&labels[1]?.textContent.includes(lang==='ru'?'Выберите':'Choose'),'ui258 '+lang+': assigned unavailable channel is distinct from an unassigned draft');}finally{await posts.unmount();}
 }
}



function statsGridChecks(){
  const css = read('ui/src/index.css'), tsx = read('ui/src/components/app/stats-card.tsx');
  const builtCss = fs.readdirSync(path.resolve(ROOT, 'popup/assets')).filter((f) => f.endsWith('.css')).map((f) => read('popup/assets/' + f)).join('');
  assert(/@container stats \(width>=26rem\)/.test(builtCss) && /@container stats \(width>=40rem\)/.test(builtCss) && /@container stats \(width>=27rem\)/.test(builtCss), 'R46y0: the built CSS carries three-up evidence, a wide notes footer and five-up outcomes');
  assert(/@container stats \(min-width:21rem\).*\.ml-outcome-strip/.test(css) && /@container stats \(min-width:26rem\)\s*\{\s*\.ml-evidence-grid/.test(css) && /@container\/stats/.test(tsx), 'R46y: the two grids adapt to the statistics frame width');
}

async function ui260Checks(){
 for(const lang of ['en','ru']){
  const providers={google_drive:{state:'connected',method:'oauth',label:'artist@example.test',capacity:{state:'ok',used:200,total:1000,at:Date.now()}},yandex_disk:{state:'connected',method:'oauth',label:'artist@example.test'},mega:{state:'disconnected'}};
  const world=cloudWorld({providers});
  const history=[rec({site:'x',output:{type:'pic',sizeBytes:1000}}),rec({site:'reddit',output:{type:'video',sizeBytes:900}})];
  const job=over=>({filename:'fixture.jpg',received:100,total:100,speed:0,site:'x',createdAt:100,...over});
  const jobs=[job({id:'quota-saved',state:'complete',location:'cloud',cloud:'google_drive'}),job({id:'quota-failed',state:'failed',location:'cloud',cloud:'google_drive'}),job({id:'quota-archived',state:'complete',archived:true,location:'cloud',cloud:'google_drive'})];
  const p=await page('full',{session:[],history,jobs,local:{uiLanguage:lang,subfolder:'Art',historyEnabled:true},cloudRoute:world.route},{hash:'#history'});await p.settle(5);
  const cards=Array.from(p.q('[data-slot="overview-summary-column"]').children).map(el=>el.getAttribute('data-slot'));
  assert(cards.join(',')==='overview-activity-card,routing-summary' && p.q('[data-slot="overview-downloads-column"] [data-slot="overview-queue-card"]'),'ui260 '+lang+': activity and platforms lead routing beside the recent queue');
  await p.U.act(async()=>{p.win.location.hash='#storage'});await p.settle();
  assert(p.qa('[data-slot="storage"] [data-slot="backup-cards"] input[type="file"]').length===3&&p.q('[data-slot="storage"] [data-slot="preview-cache"]'),'ui260 '+lang+': all backup inputs and cache controls retained in Storage');
  await p.click(p.q('[data-slot="settings-view-choice"][data-section="saving"]'));await p.settle(5);
  assert(p.q('[data-slot="saving"] [data-slot="section-header"] [data-slot="settings-workspace-tabs"]')&&p.q('[data-slot="universal-status"]').classList.contains('sr-only'),'ui260 '+lang+': switches share the section header and redundant status stays screen-reader-only');
  const before=p.settings.store.getState(),writes=p.calls.localSets.length;
  await p.click(p.q('[data-starter="month"]'));assert(p.settings.store.getState().customFolderTemplate==='{month}/{site}'&&p.settings.store.getState().dirty,'ui260 '+lang+': chronological starter edits the active folder draft');
  await p.click(p.q('[data-starter="flat"]'));assert(p.settings.store.getState().customFolderTemplate===''&&p.settings.store.getState().folderOrganizationMode==='custom','ui260 '+lang+': flat starter really omits every optional level');
  await p.click(p.q('[data-starter="art"]'));assert(p.settings.store.getState().folderOrganizationMode==='by_site_and_type'&&p.settings.store.getState().xAuthorFolders&&p.settings.store.getState().filenameTemplate===before.filenameTemplate&&p.calls.localSets.length===writes,'ui260 '+lang+': art starter enables its author folders without saving or changing the filename rule');
  await p.click(p.q('[data-slot="settings-view-choice"][data-section="storage"]'));await p.settle(6);
  assert(p.q('[data-slot="storage"] [data-slot="section-header"] [data-slot="settings-workspace-tabs"]')&&p.q('[data-slot="storage-crumb"][data-output-kind="subfolder"]')?.textContent==='Art','ui260 '+lang+': storage shows header switches and the saved path, not the unsaved layout');
  assert(!p.q('[data-slot="storage-quotas"]'),'ui260 '+lang+': the This PC inspector shows no cloud quota');
  await p.click(p.q('[data-slot="storage-option"][data-provider="google_drive"] button'));await p.settle(3);
  const quota=p.q('[data-slot="storage-quota"][data-provider="google_drive"]');
  assert(quota?.querySelector('[role="meter"]')?.getAttribute('aria-valuenow')==='20'&&quota.textContent.includes(lang==='en'?'1 file in retained downloads':'1 файл в списке загрузок'),'ui260 '+lang+': quota displays real account usage and counts only retained completed cloud saves');
  assert(p.qa('[data-slot="storage-quota"]').length===1,'ui260 '+lang+': the inspector shows only the inspected quota');
  await p.click(p.q('[data-slot="storage-option"][data-provider="yandex_disk"] button'));await p.settle(3);
  const missing=p.q('[data-slot="storage-quota"][data-provider="yandex_disk"]');
  assert(missing&&!missing.querySelector('[role="meter"]')&&!p.q('[data-slot="storage-quota"][data-provider="mega"]'),'ui260 '+lang+': missing quotas never get a fabricated meter and disconnected accounts are omitted');
  await p.unmount();
 }
}

async function ui259Checks(){
 for(const lang of ['en','ru']){
  const draft={id:'post-00000000-0000-4000-8000-000000000259',state:'draft',text:'Keep my caption',author:'artist',authorProfile:'https://x.com/artist',source:'https://x.com/artist/status/123',signatureText:'Archive',signatureUrl:'https://t.me/archive',includeSource:true,channel:'-1001234567890',delivery:'media',revision:1,items:[{id:'job-post-00000000-0000-4000-8000-000000000259',name:'image.png',mime:'image/png',size:12,state:'ready'}]};
  let library={items:[],defaults:{}},fail=false;const log=[];
  const route=async m=>{log.push(m);if(m.action==='POSTS_LIST')return {success:true,drafts:[structuredClone(draft)],telegram:{state:'connected',supportsUrlButton:true,channels:[{id:draft.channel,label:'Archive',username:'archive'}]}};
   if(m.action==='POSTS_PRESETS_LIST')return {success:true,presets:structuredClone(library)};
   if(m.action==='POSTS_PRESET_CREATE'){if(fail)return {success:false,error:'STORAGE_FAILED'};const id='preset-00000000-0000-4000-8000-000000000259';library.items.push({id,name:m.name,channel:m.channel,format:m.value});if(m.makeDefault)library.defaults[m.channel]=id;return {success:true,presets:structuredClone(library)};}
   if(m.action==='POSTS_PRESET_DEFAULT'){library.defaults[m.channel]=m.presetId;return {success:true,presets:structuredClone(library)};}
   if(m.action==='POSTS_PRESET_REMOVE'){library={items:[],defaults:{}};return {success:true,presets:structuredClone(library)};}
   if(m.action==='POSTS_SAVE'){Object.assign(draft,m.value);draft.revision++;return {success:true,draft:structuredClone(draft)};}
   return {success:false,error:'POST_INVALID'};
  };
  const p=await page('full',{session:[],history:[],local:{uiLanguage:lang},postsRoute:route},{hash:'#posting'});await p.settle(8);
  const initialItems=p.qa('[data-slot="post-filmstrip"] [role="checkbox"]').length;
  assert(p.q('.ml-post-preview-column [data-slot="post-attached-media"]')&&!p.q('.ml-post-editor [data-slot="post-filmstrip"]'),'ui259 '+lang+': one complete media editor below preview');
  assert(p.qa('#postPresetName').length===0&&p.qa('[data-slot="post-presets"]').length===1,'ui259 '+lang+': one library and no duplicate form IDs');
  assert(p.q('[data-embed="author"]').disabled && !p.q('[data-slot="post-embed-preview"]'),'ui259 '+lang+': Media keeps the link preview inactive');
  await p.click(p.qa('.ml-post-delivery button')[2]);
  await p.click(p.q('[data-embed="author"]'));await p.settle(4);
  assert(p.q('[data-slot="post-embed-preview"] a')?.href==='https://x.com/artist'&&p.q('#postText').value==='Keep my caption'&&p.qa('[data-slot="post-filmstrip"] [role="checkbox"]').length===initialItems,'ui259 '+lang+': profile embed keeps caption and staged attachments');
  assert(p.q('[data-slot="post-embed-settings"]').textContent.includes(lang==='en'?'will not be uploaded':'не будут загружены'),'ui259 '+lang+': text-only staged-media notice');
  await p.click(p.q('[data-embed="custom"]'));await p.settle(3);
  assert(p.byText('button',lang==='en'?/^Publish to/:/^Опубликовать в/).disabled,'ui259 '+lang+': missing custom link cannot publish');
  const translated=JSON.parse(read('lib/locales/'+lang+'.json'));
  assert(messageCount(p,translated['posting.error.POST_EMBED_INVALID'])===1&&p.q('#postPublicationErrors').textContent.includes(translated['posting.error.POST_EMBED_INVALID']),'ui259 '+lang+': preview validation appears once above Publish');
  await p.type(p.q('#postEmbedUrl'),'https://example.org/card');await p.settle(3);
  assert(p.q('[data-slot="post-embed-preview"] a')?.href==='https://example.org/card','ui259 '+lang+': explicit custom URL renders without inserting caption text');
  const save=p.q('[data-slot="post-preset-new"]');await p.click(save);await p.type(p.q('#postPresetName'),'My style');fail=true;await p.click(p.q('[role="dialog"] button[type="submit"]'));await p.settle(5);
  assert(p.q('#postPresetName')?.value==='My style'&&p.q('[role="dialog"] [role="alert"]'),'ui259 '+lang+': failed preset write retains name/dialog and shows error');
  assert(messageCount(p,p.q('[role="dialog"] [role="alert"]')?.textContent)===1,'ui259 '+lang+': only the preset dialog displays its failed write');
  fail=false;await p.click(p.q('[role="dialog"] button[type="submit"]'));await p.settle(6);
  assert(!p.q('#postPresetName')&&p.q('[data-slot="post-preset"]')&&p.doc.activeElement===save,'ui259 '+lang+': successful save closes dialog and restores focus');
  const sent=log.find(x=>x.action==='POSTS_PRESET_CREATE');assert(!('text' in sent.value)&&!('author' in sent.value)&&!('items' in sent.value)&&!log.some(x=>['POSTS_SAVE','POSTS_PUBLISH','POSTS_SCHEDULE'].includes(x.action)),'ui259 '+lang+': preset save contains only formatting and never saves/publishes the draft');
  await p.click(p.q('[data-slot="post-preset-default"]'));await p.settle(4);assert(p.q('[data-slot="post-preset-default"]').getAttribute('aria-pressed')==='true','ui259 '+lang+': named preset can become channel default');
  await p.type(p.q('#postText'),'New caption');await p.click(p.q('[data-embed="none"]'));await p.click(p.q('[data-slot="post-preset-apply"]'));await p.settle(3);assert(p.q('#postText').value==='New caption'&&p.q('[data-slot="post-embed-preview"] a')?.href==='https://example.org/card','ui259 '+lang+': apply changes format and retains current caption');
  const remove=p.q('[data-slot="post-preset-remove"]');await p.click(remove);assert(!log.some(x=>x.action==='POSTS_PRESET_REMOVE'),'ui259 '+lang+': first delete asks for confirmation');await p.click(remove);await p.settle(4);assert(!p.q('[data-slot="post-preset"]')&&p.q('#postText').value==='New caption','ui259 '+lang+': remove clears template without touching draft');
  await postMetadata(p,'credits');await p.type(p.q('#postSourceTemplate'),'Art by {author}\n{source}');
  const saveChannel=p.q('[data-slot="post-save-channel-style"]');await p.click(saveChannel);await p.settle(3);
  assert(p.q('[role="dialog"] [role="checkbox"]')?.getAttribute('aria-checked')==='true','Telegram template '+lang+': channel default is preselected from the editor');
  await p.type(p.q('#postChannelPresetName'),'Archive format');fail=true;await p.click(p.q('[role="dialog"] button[type="submit"]'));await p.settle(5);
  assert(messageCount(p,p.q('[role="dialog"] [role="alert"]')?.textContent)===1,'ui259 '+lang+': only the channel preset dialog displays its failed write');
  fail=false;await p.click(p.q('[role="dialog"] button[type="submit"]'));await p.settle(5);
  const saved=log.findLast(x=>x.action==='POSTS_PRESET_CREATE');
  assert(saved.makeDefault&&saved.value.sourceTemplate==='Art by {author}\n{source}'&&saved.value.signatureText==='Archive','Telegram template '+lang+': saving preserves the source template and signature together');
  assert(!p.q('#postChannelPresetName')&&p.doc.activeElement===saveChannel&&p.q('[data-slot="post-preset-default"]').getAttribute('aria-pressed')==='true','Telegram template '+lang+': save restores focus and marks the default');
  await p.unmount();
  Object.assign(draft,{signatureText:'[A](https://example.org/a) [B](https://example.org/b)',signatureUrl:'',embedTarget:'signature:1',hideLinkPreview:false,publishMode:'text',revision:draft.revision+1});
  const links=await page('full',{session:[],history:[],local:{uiLanguage:lang},postsRoute:route},{hash:'#posting'});await links.settle(6);await postMetadata(links,'signature');
  assert(links.q('[data-slot="post-embed-preview"] a')?.href==='https://example.org/b','ui259 '+lang+': selected second signature is previewed');
  await links.type(links.q('#post-signatureText'),'[B](https://example.org/b) [A](https://example.org/a)');
  assert(links.q('[data-slot="post-embed-preview"] a')?.href==='https://example.org/b','ui259 '+lang+': reordering retains the selected URL');
  await links.type(links.q('#post-signatureText'),'[A](https://example.org/a)');
  assert(!links.q('[data-slot="post-embed-preview"]')&&links.q('[data-embed="none"]').getAttribute('aria-pressed')==='true','ui259 '+lang+': removing selected URL turns preview off');
  await links.unmount();
  Object.assign(draft,{embedTarget:'signature:9',revision:draft.revision+1});
  const orphan=await page('full',{session:[],history:[],local:{uiLanguage:lang},postsRoute:route},{hash:'#posting'});await orphan.settle(6);
  assert(orphan.q('[data-embed="none"]')&&!orphan.q('[data-embed="none"]').disabled,'ui259 '+lang+': orphaned signature preview can be turned off');
  await orphan.click(orphan.q('[data-embed="none"]'));assert(!orphan.byText('button',lang==='en'?/^Publish to/:/^Опубликовать в/).disabled,'ui259 '+lang+': orphan recovery restores publishing');await orphan.unmount();
  const modal=await page('postModal',{session:[],history:[],local:{uiLanguage:lang},postsRoute:route});await modal.settle(6);
  assert(modal.q('[data-slot="post-presets"]')&&!modal.q('[data-slot="post-preset-default"]')&&!modal.q('[data-slot="post-preset-remove"]')&&modal.q('.ml-post-editor [data-slot="post-filmstrip"]')&&!modal.q('.ml-post-preview-column [data-slot="post-filmstrip"]'),'ui259 '+lang+': scoped modal keeps one media strip inside the editor, without global preset controls');await modal.unmount();
 }
}

async function ui258NoteChecks(){
 const {CHANGELOG:log}=await import(pathToFileURL(path.join(UI,'src/core/changelog.js')).href);
 const notePage=log.findIndex(entry=>entry.categories.includes('note'));
 if(notePage<0)throw Error('Changelog has no bundled release with a note');
 for(const lang of ['en','ru']){
  const p=await page('full',{session:[],history:[],local:{uiLanguage:lang},fetchRelease:async()=>({ok:true,json:async()=>[]})},{hash:'#updates'});
  try{
   if(lang==='en')assert(p.qa('[data-slot="changelog-category"]').map(n=>n.textContent).join()===[...new Set(log[0].categories)].map(c=>({new:'New',fix:'Fixes',core:'CORE',note:'Note'})[c]+' ('+log[0].categories.filter(x=>x===c).length+')').join(),'R44n: corrected label expectation preserves every category and bundled count');
   for(let i=0;i<notePage;i++)await p.click(p.q('[data-slot="changelog-arrows"] button:last-child'));
   const note=p.q('[data-slot="changelog-group"][data-category="note"] [data-slot="changelog-category"]');
   const count=log[notePage].categories.filter(x=>x==='note').length;
   assert(note?.textContent===(lang==='en'?'Note':'Примечание')+' ('+count+')','ui258 '+lang+': sentence-case Note label retains the exact bundled category count');
  }finally{await p.unmount();}
 }
}

async function ui258Checks(){
  for(const lang of ['en','ru']){
    const channels=[{id:'-1001234567890',label:'Art Archive',username:'artarchive'},{id:'-1001234567891',label:'Sketchbook',username:'sketchbook'}];
    const drafts=channels.map((channel,i)=>({id:'post-00000000-0000-4000-8000-'+String(258+i).padStart(12,'0'),state:'draft',revision:1,text:'Draft '+(i+1),author:'artist',source:'https://x.com/artist/status/'+(i+1),includeSource:true,channel:channel.id,delivery:'media',items:[{id:'job-post-00000000-0000-4000-8000-'+String(258+i).padStart(12,'0'),name:'art.png',state:'ready',mime:'image/png',size:10}],collecting:false,createdAt:2-i}));
    let copySourceText=true;
    const messages=[],presets={items:[{id:'preset-00000000-0000-4000-8000-000000000258',name:'Hashtag fixture',channel:channels[0].id,format:{tags:'#hoyoverse #hoyo',includeSource:false,authorLinkText:'Cred: {author}'}}],defaults:{}};
    const route=async m=>{
      messages.push(m);
      if(m.action==='POSTS_SOURCE_TEXT'){copySourceText=m.enabled;return {success:true};}
      if(m.action==='POSTS_PRESETS_LIST')return {success:true,presets};
      return m.action==='POSTS_LIST'?{success:true,drafts:structuredClone(drafts),copySourceText,timing:{value:'now',channels:{[channels[0].id]:'queue'}},telegram:{state:'connected',supportsUrlButton:true,channels}}:{success:false,error:'POST_FAILED'};
    };
    Object.assign(drafts[0],{originalText:'Draft 1',sourceTextManaged:true,captureTags:'#HOYO #Art'});
    drafts[0].items=[];
    const p=await page('full',{session:[],history:[],local:{uiLanguage:lang},postsRoute:route},{hash:'#posting'});await p.settle(5);
    try{
      const labels=p.qa('[data-slot="draft-channel"]');
      assert(labels.length===2&&labels[0].textContent.includes('Art Archive')&&labels[1].textContent.includes('Sketchbook')&&labels[1].textContent.includes('@sketchbook'),'ui258 '+lang+': every draft names its own channel, independently of the editor selection');
      const before=p.q('#postText');await p.type(before,'Unsaved local caption');p.q('[data-slot="post-meta-credits-trigger"]').focus();await postMetadata(p,'credits');
      const creditsTrigger=p.q('[data-slot="post-meta-credits-trigger"]'),creditsPanel=p.q('#post-meta-credits');
      assert(creditsTrigger.getAttribute('aria-expanded')==='true'&&creditsTrigger.getAttribute('aria-controls')===creditsPanel.id&&!creditsPanel.hasAttribute('inert')&&p.doc.activeElement===creditsTrigger,'ui258 '+lang+': opening metadata exposes its linked region and retains focus on the trigger');
      assert(p.q('[data-slot="post-credits-count"]').textContent==='1/4','ui258 '+lang+': credit count reflects the filled author field');
      await p.type(p.q('#post-fandom'),'Fandom');
      assert(p.q('[data-slot="post-credits-count"]').textContent==='2/4','ui258 '+lang+': the credit count updates while typing');
      await postMetadata(p,'signature');
      assert(creditsTrigger.getAttribute('aria-expanded')==='false'&&p.q('#post-meta-credits')===creditsPanel&&creditsPanel.hasAttribute('inert')&&creditsPanel.getAttribute('aria-hidden')==='true'&&p.q('#postText')===before&&before.value==='Unsaved local caption','ui258 '+lang+': switching metadata retains an inert panel for its exit and preserves unsaved text');
      const footer=()=>p.q('[data-slot="post-preview-footer"]');
      const budget=()=>p.q('[data-slot="post-caption-budget"]').textContent;
      assert(budget().endsWith('/1024'),'ui258 '+lang+': empty Media draft displays the caption limit');
      assert(footer()?.textContent.includes(lang==='en'?'Media':'Медиа')&&footer().textContent.includes(lang==='en'?'Preview only':'Предпросмотр')&&!p.q('[data-slot="post-preview-silent"]')&&!footer().querySelector('time'),'ui258 '+lang+': preview footer shows the actual mode, clearly names preview and invents no sent time');
      const options=p.q('[data-slot="post-options-trigger"]');
      const optionsList=p.q('[data-slot="post-options-list"]');
      assert(options.getAttribute('aria-expanded')==='false'&&optionsList.closest('[inert]'),'ui258 '+lang+': post options are collapsed and inert at rest');
      await p.click(options);
      assert(options.getAttribute('aria-expanded')==='true'&&!optionsList.closest('[inert]'),'ui258 '+lang+': opening post options makes its switches available');
      await p.click(p.q('#postCopySourceText'));await p.settle(4);
      assert(p.q('#postCopySourceText').getAttribute('aria-checked')==='false'&&before.value==='Unsaved local caption','draft defaults '+lang+': copy OFF persists and preserves manual caption');
      assert(p.q('#postTiming').textContent.includes('+2')&&!p.q('#postScheduleTime'),'draft defaults '+lang+': channel Queue restores without a date');
      const silent=p.qa('label',optionsList).find(el=>el.textContent.includes(lang==='en'?'Send silently':'Отправить без звука'));
      await p.click(silent.querySelector('[role="switch"]'));
      await p.click(options);
      assert(p.q('[data-slot="post-preview-silent"]')?.textContent.includes(lang==='en'?'Silent':'Без звука'),'ui258 '+lang+': silent marker follows the current unsaved option');
      await p.click(p.qa('.ml-post-delivery button')[1]);
      assert(footer().textContent.includes(lang==='en'?'Document':'Документ'),'ui258 '+lang+': switching delivery updates the decorative footer');
      assert(budget().endsWith('/1024'),'ui258 '+lang+': empty Document draft displays the caption limit');
      await p.click(p.qa('.ml-post-delivery button')[2]);
      assert(footer().textContent.includes(lang==='en'?'Text only':'Только текст')&&messages.every(m=>!['POSTS_SAVE','POSTS_PUBLISH','POSTS_SCHEDULE'].includes(m.action)),'ui258 '+lang+': visual editing performs no save, schedule or publication');
      assert(budget().endsWith('/4096'),'ui258 '+lang+': Text only displays the text limit');
      await p.click(p.q('[data-slot="post-preset-apply"]'));await postMetadata(p,'credits');
      assert(p.q('#post-tags').value==='#hoyoverse #hoyo #Art'&&p.q('#authorLinkTarget').disabled&&!p.q('#authorLinkText').disabled,'draft defaults '+lang+': explicit preset merges tags and disables only link controls');
      assert(p.q('.ml-post-preview').textContent.includes('Cred: artist')&&!p.q('.ml-post-preview a[href*="x.com"]'),'draft defaults '+lang+': preview keeps plain credit with the source link off');
    }finally{await p.unmount();}
    const world=cloudWorld(),listeners=new Set();
    Object.assign(world.providers.google_drive,{state:'connected',label:'test@example.test',capacity:{state:'ok',at:Date.now(),used:1024,total:4096}});
    const media={matches:true,addEventListener(type,fn){if(type==='change')listeners.add(fn)},removeEventListener(type,fn){if(type==='change')listeners.delete(fn)}};
    const cloud=await page('full',{session:[],history:[],local:{uiLanguage:lang},cloudRoute:world.route},{hash:'#storage',prepareWindow:win=>{win.matchMedia=q=>q==='(min-width:768px)'?media:{matches:false,addEventListener(){},removeEventListener(){}}}});await cloud.settle(5);
    try{
      await cloud.click(cloud.q('[data-slot="capacity-toggle"]'));
      assert(listeners.size===1&&cloud.q('[data-slot="capacity-panel"]')?.dataset.side==='right','ui258 '+lang+': desktop quota disclosure prefers the sidebar right side');
      await cloud.U.act(async()=>{media.matches=false;for(const fn of listeners)fn();});await cloud.settle(3);
      assert(cloud.q('[data-slot="capacity-panel"]')?.dataset.side==='bottom'&&world.backend==='local'&&!world.log.some(m=>['CLOUD_SELECT','CLOUD_CONNECT','CLOUD_CONNECT_TOKEN'].includes(m.action)),'ui258 '+lang+': narrow placement changes without reconnecting or changing save destination');
      await cloud.key(cloud.q('[data-slot="capacity-panel"]'),'Escape');await cloud.settle(3);
      assert(!cloud.q('[data-slot="capacity-panel"]')&&cloud.doc.activeElement===cloud.q('[data-slot="capacity-toggle"]'),'ui258 '+lang+': quota disclosure closes with Escape and restores trigger focus');
      await cloud.mousedown(cloud.q('[data-section="saving"]'));await cloud.settle(3);
      const profiles=cloud.q('[data-slot="saving-profiles"]');
      assert(cloud.q('[data-slot="settings-workspace-tabs"]')&&profiles&&!cloud.byText('button',lang==='en'?/^Manage storage$/:/^Настроить хранилища$/,profiles),'ui258 '+lang+': ready Saving keeps the workspace switcher without a duplicate Manage storage action');
    }finally{await cloud.unmount();}
    assert(listeners.size===0,'ui258 '+lang+': responsive quota listener is released on unmount');
    const job={id:'ui258-pin',op:'ui258-pin',site:'pinterest',filename:'2026-11-06_01-02-03_pinterest_artist.jpg',state:'complete',createdAt:1,received:123,total:123,speed:0,error:''};
    const manager=await page('full',{session:[],history:[],jobs:[job],local:{uiLanguage:lang}},{hash:'#downloads'});await manager.settle(4);
    try{
      const mark=manager.q('[data-slot="embed-icon"][data-site="pinterest"]'),name=manager.q('[data-slot="results-section"] [data-slot="file-name"]');
      assert(mark?.tagName.toLowerCase()==='svg'&&mark.querySelector('path[fill="#e60023"]')&&mark.getAttribute('aria-hidden')==='true','ui258 '+lang+': Pinterest keeps its named source and bundled decorative brand mark instead of a generic globe');
      assert(name?.textContent===job.filename&&name.title===job.filename&&name.querySelector('.sr-only')?.textContent==='2026-11-06_01-02-03_','ui258 '+lang+': hiding a generated prefix preserves the exact filename and hover title');
    }finally{await manager.unmount();}
    const debug=await page('full',{session:[],history:[],local:{uiLanguage:lang},debug:{events:[]}},{hash:'#debug'});await debug.settle(3);
    try{assert(debug.q('[data-slot="debug-filters"]').contains(debug.q('#debugHideRoutine'))&&debug.qa('#debugHideRoutine').length===1,'ui258 '+lang+': routine filter shares the existing responsive controls without duplication');}finally{await debug.unmount();}
  }
}

async function popup54Checks() {
  for (const lang of ['en','ru']) {
    const jobs=[{id:'popup54-x',site:'x',filename:'saved.jpg',state:'complete',received:473088,total:473088,createdAt:T0+2},{id:'popup54-reddit',site:'reddit',filename:'pending.mp4',state:'receiving',received:10,total:null,createdAt:T0+1}];
    const p=await page('quick',{session:[],history:[],local:{uiLanguage:lang},jobs});
    const group=p.q('[data-slot="site-group"][data-site="x"]'),trigger=group.querySelector('[data-slot="site-toggle"]'),header=group.querySelector('[data-slot="site-header-text"]');
    const text=header.textContent,body=group.querySelector('[data-preserve-content]'),row=group.querySelector('[data-job="popup54-x"]'),stack=trigger.querySelector('[data-slot="thumbnail-stack"]');
    assert(header.textContent.includes('\u00a0·\u00a0') && group.querySelector('[data-slot="site-size"]').textContent.startsWith('\u00a0·\u00a0'),`POPUP54A ${lang}: metadata separators retain both spaces at flex-item boundaries`);
    assert(trigger.getAttribute('aria-expanded')==='true' && group.querySelector('[data-slot="site-size"]').textContent.includes('473'),`POPUP54 ${lang}: newest group exposes the real measured size`);
    for(const open of [false,true,false,true]) {
      await p.click(trigger);
      assert(trigger.getAttribute('aria-expanded')===String(open) && body.getAttribute('aria-hidden')===String(!open) && body.hasAttribute('inert')===!open,`POPUP54 ${lang}/${open}: body visibility and accessibility update together`);
      assert(group.querySelector('[data-slot="site-header-text"]')===header && header.textContent===text && trigger.querySelector('[data-slot="site-count"],[data-slot="stack-count"]').textContent==='1',`POPUP54 ${lang}/${open}: header content and count never change when toggled`);
      assert(group.querySelector('[data-job="popup54-x"]')===row && !group.querySelector('[data-slot="site-preview-strip"]') && trigger.querySelector('[data-slot="thumbnail-stack"]')===stack&&stack.getAttribute('data-expanded')===String(open),`POPUP54 ${lang}/${open}: original row and preview deck stay mounted while the header records its expanded state`);
    }
    assert(!p.calls.localSets.length && !p.calls.messages.includes('DOWNLOADS_COMMAND'),`POPUP54 ${lang}: disclosure never changes preferences or download operations`);
    await p.unmount();
  }
}

async function localizedJobFailuresChecks() {
    const codes = ['STORAGE_QUOTA', 'AUTH_REQUIRED', 'RATE_LIMIT', 'NETWORK_TIMEOUT', 'SEEK_TIMEOUT', 'HTTP_404', 'INVALID_MEDIA', 'SOURCE_EXPIRED', 'EXPORT_UNCERTAIN', 'DIRECTORY_ACCESS_REQUIRED', 'NEW_UNMAPPED_CODE'];
    const expected = {
      en: { STORAGE_QUOTA: 'Local storage is full', AUTH_REQUIRED: 'Access required', RATE_LIMIT: 'Too many requests', NETWORK_TIMEOUT: 'Network error', SEEK_TIMEOUT: 'Could not convert to GIF', HTTP_404: 'File not found', INVALID_MEDIA: 'Invalid content', SOURCE_EXPIRED: 'Source no longer available', EXPORT_UNCERTAIN: 'Save not confirmed', DIRECTORY_ACCESS_REQUIRED: 'Folder unavailable', NEW_UNMAPPED_CODE: 'Reason not determined' },
      ru: { STORAGE_QUOTA: 'Локальное хранилище заполнено', AUTH_REQUIRED: 'Нужен доступ', RATE_LIMIT: 'Слишком много запросов', NETWORK_TIMEOUT: 'Сетевая ошибка', SEEK_TIMEOUT: 'Не удалось конвертировать в GIF', HTTP_404: 'Файл не найден', INVALID_MEDIA: 'Недопустимое содержимое', SOURCE_EXPIRED: 'Источник больше недоступен', EXPORT_UNCERTAIN: 'Сохранение не подтверждено', DIRECTORY_ACCESS_REQUIRED: 'Папка недоступна', NEW_UNMAPPED_CODE: 'Причина не определена' },
    };
    for (const lang of ['en', 'ru']) for (const kind of ['quick', 'full']) {
      const jobs = codes.map((code) => ({ id: 'job-' + code, filename: code.toLowerCase() + '-with-a-rather-long-file-name-to-wrap.mp4', state: 'failed', received: 2048, total: 4096, speed: 0, error: code, ready: code === 'STORAGE_QUOTA' }));
      const p = await page(kind, { session: [], history: [], jobs, local: { uiLanguage: lang } }, kind === 'full' ? { hash: '#downloads' } : {});
      const cards = p.qa('[data-job]');
      // The popup names the reason on the file's status line and keeps the explanation, raw code and report in its info control.
      const errorOf = async (c) => { const box = (await p.info(c))?.querySelector('[data-slot="job-error"]'); const copy = box?.cloneNode(true); await p.closeInfo(); return copy; };
      const errors = []; for (const c of cards) errors.push(await errorOf(c));
      const titles = errors.map((e) => e?.querySelector('[data-slot="job-error-title"]')?.textContent);
      if (kind === 'quick') assert(cards.every((c, i) => c.querySelector('[role="status"]').textContent.includes(expected[lang][codes[i]])), `R23a0 ${lang}: the popup status line names each localized reason`);
      assert(cards.length === codes.length && codes.every((c, i) => titles[i] === expected[lang][c]), `R23a ${kind}/${lang}: every error code has a localized title (${titles.join(' | ')})`);
      assert(errors.every((e, i) => e.textContent.includes(codes[i]) && e.querySelector('.font-mono')), `R23b ${kind}/${lang}: the technical code stays on its own small line`);
      assert(errors[codes.indexOf('SEEK_TIMEOUT')]?.textContent.includes(lang==='en'?'frame from the downloaded video':'кадра из загруженного видео'),`R23b2 ${kind}/${lang}: GIF timeout describes reading a frame, not a connection error`);
      const quota = errors[0].textContent;
      assert(quota.includes(lang === 'en' ? 'Prepared file kept for another save attempt' : 'Готовый файл оставлен для повторного сохранения') && quota.includes(lang === 'en' ? 'Free some disk space' : 'Освободите место'), `R23c ${kind}/${lang}: file details name retained bytes and the supported next step`);
      assert(!p.q('[data-job] [data-slot="job-error"]'),`R23c2 ${kind}/${lang}: error details do not add a second block below the file`);
      const uncertain = cards[codes.indexOf('EXPORT_UNCERTAIN')];
      const check=uncertain.querySelector(`button[aria-label="${lang==='en'?'Check saved file':'Проверить сохранённый файл'}"]`);
      assert(check,`roadmap98 ${kind}/${lang}: an uncertain export offers an explicit check rather than another export`);
      assert(!uncertain.querySelector(`button[aria-label="${lang === 'en' ? 'Retry download' : 'Повторить загрузку'}"]`) && cards[1].querySelector(`button[aria-label="${lang === 'en' ? 'Retry download' : 'Повторить загрузку'}"]`), `R23d ${kind}/${lang}: retry eligibility is unchanged (none for an uncertain export)`);
      await p.unmount();
    }
}

async function info57Checks() {
  for (const lang of ['en','ru']) for (const surface of ['quick','downloads','overview']) {
    const writes=[], name='2026-11-06_'+'long-'.repeat(28)+'artist.jpg';
    const source='https://x.com/artist/status/5742';
    const record=rec({filename:name,site:'x',postUrl:source,author:{site:'x',id:'artist'},output:{type:'pic',ext:'.jpg',mime:'image/jpeg',evidence:'verified_mime',sizeBytes:462000,sizeKind:'measured'}});
    const job={id:'job-info57',op:record.id,filename:name,site:'x',author:record.author,postUrl:source,state:'complete',location:'browser',received:462000,total:462000,verifiedMime:'image/jpeg',createdAt:1000};
    const p=await page(surface==='quick'?'quick':'full',{session:[record],history:[],jobs:[job],local:{uiLanguage:lang}},{hash:surface==='overview'?'#history':'#downloads',clipboard:{writeText:async value=>writes.push(value)}});
    const row=p.q((surface==='overview'?'[data-slot="overview-queue"] ':'')+'[data-job="job-info57"]');
    const trigger=row.querySelector('[data-file-info-trigger]');await p.U.act(async()=>{trigger.focus()});
    const info=await p.info(row);
    assert(info?.classList.contains('ml-file-info') && info.querySelectorAll('dl > div').length===6 && !p.q('[data-slot="job-info-drawer"],[data-slot="row-details-panel"]'),`INFO57 ${lang}/${surface}: one compact shared six-field popover replaces inline details/drawer`);
    assert(info.textContent.includes('image/jpeg') && /462\u00a0(KB|КБ)/.test(info.textContent) && !/KiB|КиБ|measured/.test(info.textContent),`INFO57 ${lang}/${surface}: verified MIME and decimal size agree`);
    assert(!info.querySelector('[data-slot="job-create-draft"]') && row.querySelector('[data-slot="job-create-draft"]'),`INFO57 ${lang}/${surface}: draft action remains on the row, outside file information`);
    assert(info.querySelector('[data-slot="job-destination"]').textContent.includes(lang==='en'?'Downloads':'Загрузки'),`INFO57 ${lang}/${surface}: destination comes from the job`);
    await p.click(p.byLabel('button',lang==='en'?/^Copy filename$/:/^Копировать имя файла$/,info));
    assert(writes.length===1 && writes[0]===name && info.textContent.includes(name),`INFO57 ${lang}/${surface}: full long filename survives clamping and exact copying`);
    const original=info.querySelector('[data-slot="file-info-source"]');
    assert(original?.querySelector('a').href===source,`INFO57 ${lang}/${surface}: the information popover links to the validated original post`);
    if(original)await p.click(original.querySelector('button'));
    assert(writes[1]===source,`INFO57 ${lang}/${surface}: source copy preserves the validated original link`);
    await p.closeInfo();assert(!p.q('[data-slot="job-info-content"]') && p.doc.activeElement===trigger,`INFO57 ${lang}/${surface}: Escape restores the information trigger`);
    await p.unmount();
  }
  const failed=unnamedFailure(), p=await page('full',{session:[failed],history:[],local:{uiLanguage:'en'}},{hash:'#downloads'});
  const info=await p.info(p.rows()[0]);
  assert(info.textContent.includes('Unknown') && !info.textContent.includes('image/jpeg') && info.querySelector('[data-slot="job-destination"]').textContent==='Unknown', 'INFO57 unknown: absent MIME/destination evidence stays unknown');
  assert(!p.q('[data-slot="report"]') && info.querySelector('[data-slot="file-info-report-trigger"]'),'INFO57 failure: information does not automatically open a report');
  const reportTrigger=info.querySelector('[data-slot="file-info-report-trigger"]');await p.click(reportTrigger);
  const dialog=p.q('[data-slot="file-info-report"]');
  assert(dialog?.getAttribute('role')==='dialog' && dialog.querySelector('textarea[readonly]')?.value.startsWith('MediaLatch bug report'),'INFO57 failure: explicit report keeps diagnostic text');
  await p.key(dialog,'Escape');assert(!p.q('[data-slot="file-info-report"]') && p.q('[data-slot="job-info-content"]') && p.doc.activeElement===reportTrigger,'INFO57 failure: dialog Escape closes only the report and restores its trigger');
  await p.closeInfo();await p.unmount();
  const deep=await page('full',{session:[failed],history:[],local:{uiLanguage:'en'}},{search:'?op='+failed.id});
  assert(deep.q('[data-slot="file-info-report"]'),'INFO57 deep link: a failure notification opens its diagnostic report');
  await deep.closeInfo();await deep.info(deep.rows()[0]);
  assert(deep.q('[data-slot="job-info-content"]') && !deep.q('[data-slot="file-info-report"]'),'INFO57 deep link: reopening information does not reopen a previously dismissed report');
  await deep.unmount();
  const raw={id:'job-info57-partial',op:'op-info57-partial',site:'x',filename:'partial.mp4',state:'receiving',location:'cloud',received:1000,total:4000,createdAt:1000};
  const pending=await page('quick',{session:[],history:[],jobs:[raw],local:{uiLanguage:'en'}},{clipboard:{writeText:async()=>{throw Error('DENIED')}}});
  const partial=await pending.info(pending.q('[data-job="'+raw.id+'"]'));
  assert(partial.textContent.includes('Received') && partial.textContent.includes('1.0\u00a0KB / 4.0\u00a0KB') && !partial.textContent.includes('cloud.name.undefined'),'INFO57 partial: transfer bytes are labelled Received and missing cloud provider stays unknown');
  await pending.click(pending.byLabel('button',/^Copy filename$/,partial));
  assert(pending.q('[data-slot="action-notice"]').textContent.includes('Could not copy the filename. Try again.') && pending.q('[data-slot="action-notice"]').dataset.tone==='error','INFO57 copy failure: filename-specific notification makes no success claim');
  const copyButton=pending.byLabel('button',/^Copy filename$/,partial);
  await pending.U.act(async()=>copyButton.focus());
  await pending.click(pending.byLabel('button',/^Copy filename$/,partial));
  assert(pending.doc.activeElement===copyButton && partial.querySelector('[data-slot="action-announcer"]')?.textContent==='Could not copy the filename. Try again.','INFO57 modal notification: feedback is announced inside the modal and keeps the action focused');
  await pending.unmount();
  const expiryCallbacks=[];
  const sourceRecord=rec({id:'notice-race',site:'x',postUrl:'https://x.com/artist/status/123',filename:'photo.jpg'});
  const notifications=await page('quick',{session:[sourceRecord],history:[],local:{uiLanguage:'en'},jobs:[{id:'notice-job',op:sourceRecord.id,site:'x',postUrl:sourceRecord.postUrl,filename:sourceRecord.filename,state:'complete',createdAt:T0}]},{
    clipboard:{writeText:async()=>{}},
    prepareWindow(win){
      const schedule=win.setTimeout.bind(win);
      win.setTimeout=(callback,delay,...args)=>{
        if(delay===4000)expiryCallbacks.push(callback);
        return schedule(callback,delay,...args);
      };
    },
  });
  const copySource=async()=>{
    await notifications.key(notifications.q('[data-slot="source-menu"]'),'Enter');
    await notifications.key(notifications.byText('[role="menuitem"]',/^Copy source link$/),'Enter');
  };
  await copySource();
  const obsoleteExpiry=expiryCallbacks.at(-1);
  await copySource();
  await notifications.U.act(async()=>obsoleteExpiry());
  assert(notifications.q('[data-slot="action-notice"]').dataset.state==='open','INFO57 notification expiry: an obsolete timer cannot dismiss a replacement');
  await notifications.unmount();
}

async function meta65Checks() {
  for(const lang of ['en','ru']){
    const names=['2026-11-06_14-11-17_x_oriori937182_001.jpg','custom_2026-11-06_14-11-17_x_artist.png','2026-11-06_14-11-17_','my_👩‍🎨_e\u0301.png'];
    const jobs=names.map((filename,i)=>({id:'job-meta65-'+i,op:'op-meta65-'+i,site:'x',filename,state:'complete',createdAt:T0+i,received:322000,total:322000,author:{site:'x',id:'oriori937182'},location:'browser'}));
    const copied=[],p=await page('quick',{session:[],history:[],jobs,local:{uiLanguage:lang}},{clipboard:{writeText:async v=>copied.push(v)}});
    for(const [i,name] of names.entries()){
      const row=p.q('[data-job="'+jobs[i].id+'"]'),file=row.querySelector('[data-slot="file-name"]'),visible=file.querySelector('[data-slot="file-name-tail"]');
      assert(file.textContent===name&&file.title===name&&file.dataset.compact==='true'&&visible.querySelector('.truncate')&&visible.textContent===(i===0?'x_oriori937182_001.jpg':name),'META65 '+lang+'/'+i+': the compact stem truncates, and the full accessible filename stays exact');
      assert([...file.querySelectorAll('.shrink-0')].every(el=>el.dataset.slot==='file-name-extension')&&row.querySelector('[data-slot="meta-size"]').textContent.includes('322'),'META65 '+lang+'/'+i+': only the extension reserves space, and file size remains a complete separate field');
      const info=await p.info(row);await p.click(info.querySelector('button'));
      assert(copied.at(-1)===name,'META65 '+lang+'/'+i+': exact filename copy survives the compact display');await p.closeInfo();
    }
    assert(!p.calls.messages.includes('DOWNLOADS_COMMAND'),'META65 '+lang+': compact display and information never rename or mutate jobs');await p.unmount();
  }
}

async function deck67Checks() {
  const webp='data:image/webp;base64,'+Buffer.from('RIFF1234WEBPsample').toString('base64');
  for(const lang of ['en','ru'])for(const kind of ['quick','overview','full']){
    const batch={id:'batch-deck67',site:'x',count:3,saved:3,failed:0,cancelled:0,skipped:0,remaining:0,createdAt:T0};
    const jobs=Array.from({length:3},(_,i)=>({id:'job-deck67-'+i,op:'op-deck67-'+i,site:'x',filename:'art_00'+i+'.jpg',state:'complete',location:'browser',received:322000,total:322000,createdAt:T0+i,batch:batch.id,batchIndex:i}));
    const state={session:jobs.map(j=>rec({id:j.op,filename:j.filename,site:'x'})),history:[],jobs,batches:[batch],local:{uiLanguage:lang},thumbnails:Object.fromEntries(jobs.map(j=>[j.id,webp]))};
    const p=await page(kind==='quick'?'quick':'full',state,{hash:kind==='full'?'#downloads':'#history'}),scope=p.q(kind==='overview'?'[data-slot="overview-queue"]':kind==='full'?'[data-slot="results-section"]':'[data-popup="quick"]');
    const group=scope.querySelector('[data-slot="batch-group"]'),stack=group.querySelector('.ml-list-post-stack'),toggle=group.querySelector('[data-slot="batch-toggle"]');
    assert(stack.getAttribute('aria-hidden')==='true'&&stack.querySelectorAll('[data-slot="stack-thumb"]').length===2&&stack.querySelector('[data-slot="stack-fallback"]').classList.contains('lucide-images'),'DECK67 '+kind+'/'+lang+': shared album shows two local thumbnails and a photo-stack fallback');
    assert(stack.querySelector('[data-slot="stack-count"]').textContent==='3'&&jobs.every(j=>state.thumbnailRequests.filter(r=>r.id===j.id).length===1),'DECK67 '+kind+'/'+lang+': album total stays exact and shared row/stack reads are deduplicated');
    await p.click(toggle);assert(group.querySelector('.ml-list-post-stack')===stack,'DECK67 '+kind+'/'+lang+': disclosure retains the same deck');
    for(const img of [...stack.querySelectorAll('img')]){await p.U.act(async()=>img.dispatchEvent(new p.win.Event('error')));await p.settle();}
    assert(!stack.querySelector('img')&&stack.querySelector('[data-slot="stack-count"]').textContent==='3','DECK67 '+kind+'/'+lang+': decode failures independently remove previews without changing the total');
    state.thumbnails={};await p.U.act(async()=>{for(const f of [...state.msgListeners])f({action:'THUMBNAIL_CHANGED',reset:true})});await p.settle();
    assert(!stack.querySelector('img'),'DECK67 '+kind+'/'+lang+': clearing the local cache leaves no stale album preview');
    state.thumbnails[jobs[1].id]='data:image/webp;base64,'+Buffer.from('RIFF1234WEBPrecovered').toString('base64');await p.U.act(async()=>{for(const f of [...state.msgListeners])f({action:'THUMBNAIL_CHANGED',id:jobs[1].id,op:jobs[1].op})});await p.settle();
    assert(stack.querySelectorAll('img').length===1&&stack.querySelector('img').getAttribute('src')===state.thumbnails[jobs[1].id],'DECK67 '+kind+'/'+lang+': a single recovered preview occupies the front slot');
    assert(!p.calls.messages.includes('DOWNLOADS_COMMAND')&&[...stack.querySelectorAll('img')].every(i=>i.getAttribute('src').startsWith('data:image/webp;')),'DECK67 '+kind+'/'+lang+': presentation uses local previews without export or remote image requests');await p.unmount();
  }
}

async function layers63Checks() {
  for(const lang of ['en','ru'])for(const kind of ['quick','overview','full']){
    const batch={id:'batch-layers63',site:'x',count:3,saved:3,failed:0,cancelled:0,skipped:0,remaining:0,createdAt:T0};
    const jobs=Array.from({length:4},(_,i)=>({id:'job-layers63-'+i,op:'op-layers63-'+i,site:'x',filename:'2026-11-06_14-11-17_ x_artist'+(i?'_00'+i:'')+'.jpg',state:'complete',location:'browser',received:462000,total:462000,createdAt:T0+i,postUrl:'https://x.com/artist/status/'+(i?2:1),...(i?{batch:batch.id,batchIndex:i-1}:{})}));
    const records=jobs.map(j=>rec({id:j.op,site:j.site,filename:j.filename,postUrl:j.postUrl}));
    const copies=[],p=await page(kind==='full'?'full':kind==='overview'?'full':'quick',{session:records,history:[],jobs,batches:[batch],local:{uiLanguage:lang}},{hash:kind==='full'?'#downloads':'#history',clipboard:{writeText:async value=>copies.push(value)}});
    const scope=p.q(kind==='overview'?'[data-slot="overview-queue"]':kind==='full'?'[data-slot="results-section"]':'[data-popup="quick"]');
    const body=scope.querySelector('[data-slot="site-jobs"]'),group=scope.querySelector('[data-slot="batch-group"]'),trigger=group.querySelector('[data-slot="batch-toggle"]');
    assert(body?.classList.contains('ml-download-list-body')&&body.children.length===2&&body.contains(group),'LAYERS63 '+kind+'/'+lang+': one shared list body contains the single file and post as top-level siblings');
    if(trigger.getAttribute('aria-expanded')==='false')await p.click(trigger);
    const tray=group.querySelector('[data-slot="batch-tray"]'),children=group.querySelector('[data-slot="batch-jobs"]');
    assert(tray?.classList.contains('ml-post-child-tray')&&tray.firstElementChild===children&&children.children.length===3&&children.classList.contains('ml-list-post-children'),'LAYERS63 '+kind+'/'+lang+': the recessed well and its three-file tree are separate layers');
    assert(!body.classList.contains('ml-list-post-children')&&scope.querySelectorAll('.ml-list-post-children').length===1,'LAYERS63 '+kind+'/'+lang+': the tree belongs only to the multi-file child list');
    const row=scope.querySelector('[data-job="'+jobs[0].id+'"]'),name=row.querySelector('[data-slot="file-name"]');
    assert(name.textContent===jobs[0].filename&&name.title===jobs[0].filename&&name.querySelector('[data-slot="file-name-tail"]').textContent==='x_artist.jpg'&&name.querySelector('.sr-only')?.textContent==='2026-11-06_14-11-17_ ','LAYERS63 '+kind+'/'+lang+': the generated prefix and boundary whitespace are hidden in every queue while the filename stays exact');
    const info=await p.info(row);await p.click(info.querySelector('button'));await p.closeInfo();
    assert(copies[0]===jobs[0].filename,'LAYERS63 '+kind+'/'+lang+': exact filename copy retains its original space');
    await p.click(trigger);const disclosure=group.querySelector('[data-preserve-content]');
    assert(disclosure.getAttribute('aria-hidden')==='true'&&disclosure.hasAttribute('inert')&&group.querySelector('[data-slot="batch-tray"]')===tray,'LAYERS63 '+kind+'/'+lang+': collapsing keeps the well mounted and makes descendants inert');
    await p.click(trigger);
    assert(disclosure.getAttribute('aria-hidden')==='false'&&!disclosure.hasAttribute('inert'),'LAYERS63 '+kind+'/'+lang+': reopening restores the existing child tree');
    if(kind==='full'){
      const heading=scope.querySelector('[data-slot="site-heading"]'),site=heading.querySelector('[data-slot="site-toggle"]'),size=heading.querySelector('[data-slot="site-size"]').textContent;
      assert(site.querySelector('[data-slot="site-count"]').textContent==='4' && size.includes(lang==='en'?'1.8':'1,8') && name.querySelector('[data-slot="file-name-extension"]')?.textContent==='.jpg' && !row.querySelector('[data-slot="type-badge"]'),'List parity '+lang+': site totals, muted extension and unobstructed list thumbnail use the shared layout');
      await p.click(site);
      assert(site.querySelector('[data-slot="stack-count"]').textContent==='4' && heading.querySelector('[data-slot="site-size"]').textContent===size,'List parity '+lang+': the collapsed header keeps the same summary and count');
      await p.click(site);
      await p.click(scope.querySelector('[data-slot="downloads-select-mode"]'));await p.click(scope.querySelector('[data-slot="download-select-item"]'));await p.click(scope.querySelector('[data-slot="download-select-batch"]'));
      assert(scope.querySelectorAll('[data-slot="download-select-item"][aria-checked="true"]').length===4&&scope.querySelector('[data-slot="download-select-batch"]').getAttribute('aria-checked')==='true','LAYERS63 '+lang+': single and post checkbox selection still selects the exact four files');
      await p.click(scope.querySelector('[data-slot="downloads-grouping"]').querySelectorAll('button')[1]);
      assert(scope.querySelector('[data-slot="download-jobs"]').classList.contains('ml-download-list-body')&&scope.querySelector('[data-slot="batch-tray"]'),'LAYERS63 '+lang+': Timeline uses the same card and child-well hierarchy');
      await p.click(scope.querySelector('[data-slot="downloads-view"]').querySelectorAll('button')[1]);
      assert(scope.querySelector('.ml-gallery-grid')&&!scope.querySelector('.ml-download-list-body')&&scope.querySelectorAll('.ml-gallery-grid>.ml-sub').length===2,'LAYERS63 '+lang+': Gallery renders one single and one three-image album card');
    }
    assert(!p.calls.messages.includes('DOWNLOADS_COMMAND'),'LAYERS63 '+kind+'/'+lang+': layout/disclosure/selection does not mutate download jobs');await p.unmount();
  }
}

async function telegramPinsChecks(){
  const key='pinnedTelegramChannels';
  const channels=Array.from({length:7},(_,i)=>({id:'-10012345678'+String(i).padStart(2,'0'),label:'Channel '+(i+1),...i===5?{username:'public_six'}:{}}));
  for(const lang of ['en','ru']){
    const world=cloudWorld(),current=channels[0],last=channels.at(-1);
    Object.assign(world.providers.telegram,{state:'connected',channel:current.id,channels});
    const state={session:[],history:[],local:{uiLanguage:lang,[key]:[last.id,'bad',last.id]}};
    state.cloudRoute=async msg=>{
      if(msg.action!=='CLOUD_TELEGRAM_PIN')return world.route(msg);
      world.log.push(msg);
      const pins=[...new Set(state.local[key].filter(id=>channels.some(c=>c.id===id)))].filter(id=>id!==msg.channel);
      if(msg.pinned)pins.push(msg.channel);
      state.local[key]=pins;
      for(const listener of state.changeListeners||[])listener({[key]:{newValue:pins}},'local');
      return {success:true,pins};
    };
    const quick=await page('full',state,{hash:'#storage'});
    try{
      await quick.click(quick.q('#storageInspect-telegram'));
      const trigger=quick.q('#storageChannel');
      await quick.click(trigger);
      const menu=()=>quick.q('.ml-channel-menu'),choices=()=>quick.qa('[data-slot="channel-choice"]',menu());
      const selected=choices().find(node=>node.getAttribute('aria-pressed')==='true');
      assert(!trigger.hasAttribute('data-active')&&selected?.closest('.ml-channel-row')?.hasAttribute('data-active')&&selected.querySelector('[data-slot="select-item-indicator"] svg'),'pins '+lang+': the last Telegram channel retains its check while This PC is active');
      assert(choices()[0]?.textContent.includes(last.label)&&menu().textContent.includes(lang==='ru'?'★ Закреплённые':'★ Pinned')&&menu().querySelector('.ml-channel-divider'),'pins '+lang+': validated pins sort before the unpinned group');
      const filter=menu().querySelector('[data-slot="channel-filter"]');
      await quick.type(filter,'@PUBLIC_SIX');
      assert(choices().length===1&&choices()[0].textContent.includes('Channel 6'),'pins '+lang+': filter matches usernames case-insensitively');
      await quick.type(filter,'Channel 2');
      assert(choices().length===1&&choices()[0].textContent.includes('Channel 2'),'pins '+lang+': filter matches titles');
      await quick.type(filter,'');
      const button=choices().find(node=>node.querySelector('[data-slot="channel-label"]').textContent==='Channel 2').closest('li').querySelector('[data-slot="channel-pin"]');
      button.focus();
      await quick.key(button,'Enter');
      assert(menu()&&button.getAttribute('aria-pressed')==='true'&&quick.doc.activeElement===button&&choices()[1].textContent.includes('Channel 2'),'pins '+lang+': Enter pins, reorders and retains focus inside the open picker');
      assert(world.backend==='local'&&world.providers.telegram.channel===current.id&&!world.log.some(m=>['CLOUD_SELECT','CLOUD_TELEGRAM_CHANNEL'].includes(m.action)),'pins '+lang+': pinning writes no route or channel selection');
      await quick.key(button,' ');
      assert(menu()&&button.getAttribute('aria-pressed')==='false'&&state.local[key].join()===last.id,'pins '+lang+': Space unpins without closing or changing the stored first pin');
      await quick.click(button);
      await quick.click(choices().find(node=>node.getAttribute('aria-pressed')==='true'));
      assert(world.backend==='local'&&!menu()&&world.providers.telegram.channel===current.id&&!world.log.some(m=>m.action==='CLOUD_SELECT'),'pins '+lang+': publishing preferences never activate a save route');
    }finally{await quick.unmount();}
    const storage=await page('full',state,{hash:'#storage'});
    try{
      await storage.click(storage.q('#storageInspect-telegram'));
      await storage.click(storage.q('#storageChannel'));
      assert(storage.qa('[data-slot="channel-pin"][aria-pressed="true"]').length===2&&storage.qa('[data-slot="channel-pin"]').slice(0,2).every(button=>button.getAttribute('aria-pressed')==='true')&&!storage.q('[data-slot="select-scroll-down-button"]'),'pins '+lang+': reopening in Storage retains both saved pins and has no overlay');
    }finally{await storage.unmount();}
  }
}

async function quickVkPinsChecks(){
  const channel='vk:-42',telegram={id:'-1001234567890',label:'Telegram Archive'};
  for(const lang of ['en','ru']){
    const world=cloudWorld(),requests=[];
    if(lang==='en')Object.assign(world.providers.telegram,{state:'connected',channel:telegram.id,channels:[telegram]});
    let pins=[channel],failSelect=true,selected;
    const vk=()=>({state:'connected',pins,channels:[{id:channel,label:'VK Community'}]});
    const p=await page('quick',{
      session:[],history:[],local:{uiLanguage:lang,pinnedTelegramChannels:[telegram.id]},cloudRoute:world.route,
      vkRoute:async m=>{requests.push(m);return {success:true,vk:vk()};},
      postsRoute:async m=>{
        requests.push(m);
        if(m.action==='POSTS_POPUP_DESTINATION'){
          if(m.channel&&failSelect)return {success:false,error:'VK_AUTH'};
          if(m.channel)selected=m.channel;
          return {success:true,channel:selected};
        }
        if(m.action==='POSTS_VK_PIN'){pins=m.pinned?[channel]:[];return {success:true,vk:vk()};}
        return {success:true,count:0};
      }
    });
    const trigger=()=>p.q('[data-slot="quick-posting-target"]');
    const community=()=>p.qa('[data-slot="channel-choice"]').find(node=>node.textContent.includes('VK Community'));
    await p.click(trigger());
    assert(community()?.closest('li').querySelector('[data-slot="channel-pin"][aria-pressed="true"]')&&p.q('[data-telegram-route-menu]').textContent.includes(lang==='ru'?'Закреплённые':'Pinned'),'Popup VK '+lang+': shared pinned community is visible even without Telegram');
    assert(p.qa('[data-slot="channel-choice"][aria-pressed="true"]').length===(lang==='en'?1:0),'Popup VK '+lang+': an existing Telegram posting channel gets its checkmark');
    const mark=provider=>p.q('[data-slot="channel-platform"][data-platform="'+provider+'"]');
    assert(mark('vk')?.querySelector('svg[data-site="vk"][aria-hidden="true"]')&&mark('vk').querySelector('.sr-only').textContent==='VK'&&(lang!=='en'||mark('telegram')),'Popup VK '+lang+': posting channels retain their local platform icons');
    await p.click(community());await p.settle(3);
    const issue=p.q('[data-slot="quick-posting-error"]');
    assert(issue?.getAttribute('role')==='status'&&issue.textContent.includes(lang==='ru'?'VK не разрешил запрос':'VK could not authorize this request'),'Popup VK '+lang+': a refused destination explains the VK authorization failure after the menu closes');
    failSelect=false;
    await p.click(trigger());await p.click(community());await p.settle(3);
    assert(!p.q('[data-slot="quick-posting-error"]')&&selected===channel&&trigger().textContent.includes('VK Community')&&requests.filter(m=>m.action==='POSTS_POPUP_DESTINATION'&&m.channel===channel).length===2&&!requests.some(m=>m.action==='POSTS_VK_NEW')&&world.backend==='local'&&!world.log.some(m=>['CLOUD_SELECT','CLOUD_TELEGRAM_CHANNEL'].includes(m.action)),'Popup VK '+lang+': choosing the target leaves the route unchanged and does not create an empty draft');
    await p.click(trigger());await p.click(community().closest('li').querySelector('[data-slot="channel-pin"]'));await p.settle(3);
    assert(community()&&requests.some(m=>m.action==='POSTS_VK_PIN'&&m.channel===channel&&m.pinned===false)&&!community().closest('li').querySelector('[data-slot="channel-pin"]').getAttribute('aria-pressed').includes('true'),'Popup VK '+lang+': unpin keeps the verified community available');
    await p.click(community().closest('li').querySelector('[data-slot="channel-pin"]'));await p.settle(3);
    assert(community().closest('li').querySelector('[data-slot="channel-pin"]').getAttribute('aria-pressed')==='true','Popup VK '+lang+': the community can be pinned again using the same control');
    await p.unmount();
  }
}

async function menus62Checks() {
  for(const lang of ['en','ru']){
    const channels=[{id:'-1001234567890',label:'Art Archive',username:'artarchives1'}];
    const world=cloudWorld({backend:'telegram'});Object.assign(world.providers.telegram,{state:'connected',channels,channel:channels[0].id});
    const job={id:'job-menu62',op:'op-menu62',site:'x',filename:'2026-11-05_19-37-33_ x_mmnyang_oo.png',state:'complete',received:462000,total:462000,location:'browser',createdAt:T0,postUrl:'https://x.com/example/status/123'};
    const searchSlot='[data-slot="media-tool-find"]',searchLabel=lang==='ru'?'Найти оригинал':'Find original';
    const copied=[],p=await page('quick',{session:[],history:[],jobs:[job],local:{uiLanguage:lang},cloudRoute:world.route},{clipboard:{writeText:async v=>copied.push(v)}});
    const file=p.q('[data-slot="file-name"]');
    assert(file.textContent===job.filename&&file.querySelector('.sr-only').textContent==='2026-11-05_19-37-33_ '&&file.lastElementChild.textContent==='x_mmnyang_oo.png','MENUS62 '+lang+': the actual fixture date and intentional filename space are preserved');
    assert(p.q('[data-slot="route-local"]').getAttribute('aria-pressed')==='true'&&!p.q('[data-telegram-route-menu]')&&!world.log.some(m=>['CLOUD_SELECT','CLOUD_TELEGRAM_CHANNEL'].includes(m.action)),'MENUS62 '+lang+': legacy Telegram preference displays the local route without a destination write');
    await p.key(p.q('[data-slot="source-menu"]'),'Enter');await p.settle(3);
    const actions=p.qa('[role="menu"] [role="menuitem"]');
    const search=p.q(searchSlot);
    assert(actions[1].tagName==='A'&&actions[1].href===job.postUrl&&actions[1].rel.includes('noopener')&&!p.q('[role="menu"] '+searchSlot)&&search?.getAttribute('aria-label')===searchLabel,'MENUS62 '+lang+': the menu preserves source links and reverse search has its own labelled button');
    await p.key(actions[0],'Enter');await p.settle(4);
    assert(copied[0]===FB.sharePostUrl(job.postUrl),'MENUS62 '+lang+': the structured Copy action still copies the owning post through existing preferences');
    search.focus();await p.click(search);await p.settle(5);
    const searchDialog=p.q('[data-slot="media-tool-dialog"]');
    assert(searchDialog?.querySelector('h2')?.textContent===searchLabel&&/Google Lens/.test(searchDialog.textContent)&&p.byText('button',/^IQDB$/,searchDialog).disabled,'MENUS62 '+lang+': the popup search opens and disables sending when no preview is available');
    await p.key(searchDialog,'Escape');
    assert(p.doc.activeElement===search,'MENUS62 '+lang+': closing search restores focus to the magnifier');
    await p.unmount();
  }
}

async function downloadsRefinementChecks() {
  for(const lang of ['en','ru']){
    const batch={id:'batch-refine',site:'x',count:2,saved:2,failed:0,cancelled:0,skipped:0,remaining:0,createdAt:T0};
    const base={state:'complete',received:2000,total:2000,location:'browser',createdAt:T0,verifiedMime:'image/jpeg',author:{site:'x',id:'artist'},postUrl:'https://x.com/artist/status/123'};
    const jobs=[
      {...base,id:'job-refine-a',op:'op-refine-a',site:'x',filename:'2026-11-16_09-08-04_album-a.jpg',batch:batch.id,batchIndex:0,previousSavedAt:T0-1000},
      {...base,id:'job-refine-b',op:'op-refine-b',site:'x',filename:'album-b.jpg',batch:batch.id,batchIndex:1},
      {...base,id:'job-refine-failed',op:'op-refine-failed',site:'x',filename:'failed.gif',state:'failed',error:'SEEK_TIMEOUT'},
      {...base,id:'job-refine-unmanaged',op:'op-refine-unmanaged',site:'pinterest',filename:'',state:'failed',managed:false,error:'NO_MEDIA',postUrl:'https://ru.pinterest.com/pin/1000784348468579290/'},
    ];
    const records=jobs.map(j=>rec({id:j.op,state:j.state,site:j.site,filename:j.filename,filenameKind:'actual',author:j.author,postUrl:j.postUrl,failure:j.error?failure('verify','network',{code:j.error}):null,...j.id==='job-refine-a'?{output:{mime:'image/jpeg'}}:{}}));
    const state={session:records,history:[],jobs,batches:[batch],local:{uiLanguage:lang}};
    const p=await page('full',state,{hash:'#downloads'});
    try{
      const section=()=>p.q('[data-slot="results-section"]');
      assert(!p.q('#downloadsStatus')&&section().querySelector('[data-slot="downloads-failed-filter"]').textContent.includes('2'),'Downloads refinement '+lang+': a counted error filter replaces the ambiguous status dropdown');
      const site=p.q('[data-slot="results-section"] [data-site="x"]');
      await p.click(site.querySelector('[data-slot="site-retry"]'));
      assert(JSON.stringify(state.downloadCommands)==='[{"command":"retry","id":"job-refine-failed"}]','Downloads refinement '+lang+': site retry touches only retryable failures in its own group');
      await p.click(p.q('[data-slot="downloads-collapse-all"]'));
      assert([...section().querySelectorAll('[data-slot="site-toggle"]')].every(b=>b.getAttribute('aria-expanded')==='false'),'Downloads refinement '+lang+': collapse all closes every site');
      await p.click(p.q('[data-slot="downloads-collapse-all"]'));
      assert([...section().querySelectorAll('[data-slot="site-toggle"]')].every(b=>b.getAttribute('aria-expanded')==='true'),'Downloads refinement '+lang+': expand all restores every site');
      await p.click(p.q('[data-slot="downloads-failed-filter"]'));
      assert(section().querySelectorAll('[data-job]').length===2,'Downloads refinement '+lang+': Failed shows both managed and earlier preparation failures');
      await p.click(p.q('[data-slot="downloads-failed-filter"]'));
      assert(!section().querySelector('[data-job] [data-slot="job-error"]'),'Downloads refinement '+lang+': the list keeps a compact status without a separate error banner');
      await p.click(p.qa('[data-slot="downloads-view"] button')[1]);
      assert(section().querySelectorAll('[data-job]').length===3,'Downloads refinement '+lang+': a known album occupies one gallery card');
      const gallerySite=p.q('[data-slot="gallery-site-groups"] [data-site="x"]');
      const toggle=gallerySite.querySelector('[data-slot="site-toggle"]');
      const panel=gallerySite.querySelector('[data-slot="site-gallery-body"]').closest('[data-preserve-content]');
      await p.click(toggle);
      assert(toggle.getAttribute('aria-expanded')==='false'&&panel.dataset.state==='closed'&&panel.hasAttribute('inert')&&panel.getAttribute('aria-hidden')==='true','Downloads refinement '+lang+': Gallery collapse hides the preserved site grid and removes it from interaction');
      await p.click(toggle);
      assert(toggle.getAttribute('aria-expanded')==='true'&&panel.dataset.state==='open'&&!panel.hasAttribute('inert')&&panel.getAttribute('aria-hidden')==='false','Downloads refinement '+lang+': Gallery expansion restores the preserved site grid');
      const saved=p.q('[data-job="job-refine-a"]');
      assert(!saved.querySelector('[data-slot="result-support"] > div:not(:empty)'),'Downloads refinement '+lang+': completed album cards with prior saves and missing report sizes have no third row');
      assert(/2[.,]0\s+(?:KB|КБ)/.test(saved.querySelector('[data-slot="type-badge"]')?.textContent||''),'Downloads refinement '+lang+': the byte total appears on the preview when the report has no size');
      await p.click(saved.querySelector('[data-file-info-trigger]'));
      assert(p.q('[data-slot="job-info-content"] [data-slot="previous-save"]'),'Downloads refinement '+lang+': prior save date stays available in file details');
      await p.key(p.q('[data-slot="job-info-content"]'),'Escape');
      const failed=p.q('[data-job="job-refine-failed"]');
      assert(failed.querySelector('[data-slot="gallery-media"] [data-slot="gallery-error"]')?.textContent.includes('SEEK_TIMEOUT')&&failed.querySelector('[data-slot="gallery-error"] [data-slot="job-retry"]'),'Downloads refinement '+lang+': the preview holds failure, diagnostic code and a working retry');
      assert(failed.querySelector('[data-slot="gallery-error"] [data-slot="job-open-post"]')&&failed.querySelector('[data-slot="gallery-file-title"]')&&failed.querySelector('[data-slot="gallery-file-footer"]')&&!failed.querySelector('[data-slot="result-support"] > div:not(:empty)'),'Downloads refinement '+lang+': a failure keeps both actions in the preview and uses the same two footer rows');
      assert(p.q('[data-job="job-refine-unmanaged"] [data-slot="job-retry"]').disabled&&p.q('[data-job="job-refine-unmanaged"] [data-slot="gallery-error"] a'),'Downloads refinement '+lang+': a preparation failure shows its disabled retry and retains the owning post action');
      const next=p.q('[data-slot="gallery-batch-position"] button:last-child');
      await p.click(next);
      assert(p.q('[data-job="job-refine-b"]')&&!p.q('[data-job="job-refine-a"]'),'Downloads refinement '+lang+': next album image updates the preview and file identity together');
      await p.click(p.qa('[data-slot="downloads-grid-size"] button')[2]);
      assert(p.q('.ml-gallery-grid').dataset.columns==='5','Downloads refinement '+lang+': grid density can be selected without changing the retained jobs');
    }finally{await p.unmount()}
  }
}

async function galleryGifHoverChecks() {
  const job={id:'job-hover-gif',op:'op-hover-gif',site:'x',filename:'heavy.gif',state:'complete',received:9000000,total:9000000,createdAt:T0,location:'browser'};
  let release,reads=0;
  const created=[],revoked=[];
  const p=await page('full',{session:[],history:[],jobs:[job],local:{uiLanguage:'en'}},{hash:'#downloads',prepareWindow:win=>{
    win.indexedDB={};
    win.URL.createObjectURL=()=>{const url='blob:gif-hover-'+created.length;created.push(url);return url};
    win.URL.revokeObjectURL=url=>revoked.push(url);
  }});
  try{
    p.win.MediaLatchThumbnails.originals=()=>({get:async()=>{reads++;return new p.win.Blob(['GIF89a-fixture'],{type:'image/gif'})}});
    const send=p.chrome.runtime.sendMessage;
    p.chrome.runtime.sendMessage=async msg=>{
      if(msg.action!=='IMAGE_PREVIEW_CHECK')return send(msg);
      await new Promise(resolve=>{release=resolve});
      return {success:true,id:job.id,op:job.op};
    };
    await p.click(p.qa('[data-slot="downloads-view"] button')[1]);
    const card=p.q('[data-job="job-hover-gif"]');
    const pointer=async type=>{await p.U.act(async()=>card.dispatchEvent(new p.win.MouseEvent(type)));await p.settle(2)};
    assert(card.querySelector('[data-slot="gif-hover-prompt"]')&&reads===0&&created.length===0,'Gallery GIF: idle heavy preview reads no original bytes');
    await pointer('pointerenter');
    await pointer('pointerleave');
    release();await p.settle(5);
    assert(created.length===0&&!card.querySelector('[data-slot="thumbnail-image"]'),'Gallery GIF: a delayed preview read cannot revive an abandoned hover');
    await pointer('pointerenter');
    release();await p.settle(6);
    assert(created.length===1&&card.querySelector('[data-slot="thumbnail-image"] img')?.getAttribute('src')===created[0],'Gallery GIF: a retained authorized original plays on hover');
    await pointer('pointerleave');
    assert(revoked.includes(created[0])&&!card.querySelector('[data-slot="thumbnail-image"]'),'Gallery GIF: leaving revokes the animation and restores its idle tile');
  }finally{await p.unmount()}
}

async function mediaToolsChecks() {
  const job={id:'job-media-tools',op:'op-media-tools',site:'x',filename:'art.webp',verifiedMime:'image/webp',state:'complete',received:1000,total:1000,location:'browser',createdAt:T0};
  const misleading={...job,id:'job-wrong-suffix',op:'op-wrong-suffix',filename:'video.webp',verifiedMime:'video/mp4',postUrl:'https://x.com/artist/status/9'};
  const unusual={...job,id:'job-image-no-suffix',op:'op-image-no-suffix',filename:'art-file'};
  const failed={...job,id:'job-search-failed',op:'op-search-failed',state:'failed'};
  const preview='data:image/webp;base64,'+Buffer.from('RIFF1234WEBP').toString('base64'), submitted=[];
  const openPage=kind=>page(kind,{session:[],history:[],jobs:[job,misleading,unusual,failed],local:{uiLanguage:'en'},thumbnails:{[job.id]:preview,[misleading.id]:preview}},{hash:kind==='full'?'#downloads':'',prepareWindow:win=>{
    win.createImageBitmap=async()=>({width:16,height:16,close(){}});
    win.OffscreenCanvas=class {getContext(){return {fillRect(){},drawImage(){}}}async convertToBlob(){return new win.Blob(['fixture'],{type:'image/jpeg'})}};
    win.DataTransfer=class {files=[];items={add:file=>this.files.push(file)}};
    Object.defineProperty(win.HTMLInputElement.prototype,'files',{set(files){this.testFiles=files},configurable:true});
    win.HTMLFormElement.prototype.requestSubmit=function(){submitted.push({action:this.action,target:this.target,method:this.method,fields:Object.fromEntries([...this.elements].map(field=>[field.name,field.testFiles?.[0].name??field.value]))})};
  }});
  const p=await openPage('full');
  try{
    const send=p.chrome.runtime.sendMessage;
    p.chrome.runtime.sendMessage=async msg=>msg.action==='SIMILAR_IMAGES'?{success:msg.id===job.id&&msg.op===job.op,matches:[{id:'job-match',op:'op-match',filename:'match.png',distance:2}]}:send(msg);
    const row=p.q('[data-job="job-media-tools"]'),dialog=()=>p.q('[data-slot="media-tool-dialog"]'),menu=row.querySelector('[data-slot="media-tools-menu"]');
    const find='[data-slot="media-tool-find"]';
    assert(!p.q(find),'media tools: original search is absent from the Downloads dashboard');
    assert(!p.q('[data-job="job-wrong-suffix"] [data-slot="media-tools-menu"]')&&p.q('[data-job="job-image-no-suffix"] [data-slot="media-tools-menu"]'),'media tools: verified MIME overrides misleading and missing extensions');
    const open=async tool=>{await p.key(menu,'Enter');await p.key(p.q(`[data-slot="media-tool-${tool}"]`),'Enter');await p.settle(5)};
    row.focus();await p.key(row,' ');
    assert(row.getAttribute('aria-keyshortcuts')==='Space'&&p.q('[data-slot="image-preview"]'),'media tools: Space opens the focused download without a second viewer');
    await p.key(p.q('[data-slot="image-preview"]'),'Escape');await p.U.act(async()=>{await sleep(175)});
    assert(!p.q('[data-slot="image-preview"]')&&p.doc.activeElement===row,'media tools: Escape restores focus to the same row');
    await p.key(menu,' ');assert(!p.q('[data-slot="image-preview"]'),'media tools: Space on a nested button does not trigger Quick Look');
    if(p.q('[role="menu"]'))await p.key(p.q('[role="menu"]'),'Escape');
    const quick=await openPage('quick');
    try{
    const dialog=()=>quick.q('[data-slot="media-tool-dialog"]'), search=quick.q('[data-job="job-media-tools"] '+find);
    assert(quick.q('[data-job="job-wrong-suffix"] '+find)&&quick.q('[data-job="job-image-no-suffix"] '+find)&&!quick.q('[data-job="job-search-failed"] '+find),'media tools: Popup search is available for completed video and image, absent for a failed save');
    search.focus();await quick.click(search);await quick.settle(5);
    assert(dialog()?.contains(quick.doc.activeElement)&&!quick.q('[role="menu"]'),'media tools: direct reverse search puts keyboard focus in the dialog');
    assert(dialog()?.textContent.includes('Only the small preview')&&submitted.length===0,'media tools: the source search opens locally and identifies the data sent on confirmation');
    const services=[
      [/^SauceNAO$/,'https://saucenao.com/search.php',{file:'image.jpg'}],
      [/^IQDB$/,'https://iqdb.org/',{file:'image.jpg'}],
      [/^Google Lens$/,'https://lens.google.com/v3/upload',{encoded_image:'image.jpg'}],
      [/^Yandex Images$/,'https://yandex.com/images/search?rpt=imageview',{upfile:'image.jpg',original_width:'16',original_height:'16',prg:'1'}],
    ];
    for(const [name,action,fields] of services){
      await quick.click(quick.byText('button',name,dialog()));
      assert(submitted.at(-1)?.action===action&&submitted.at(-1).method==='post'&&submitted.at(-1).target==='_blank'&&JSON.stringify(submitted.at(-1).fields)===JSON.stringify(fields),'media tools: '+action+' receives the anonymized preview and service-specific fields');
    }
    assert(submitted.length===services.length,'media tools: each click sends exactly one search');
    await quick.key(dialog(),'Escape');
    assert(!dialog()&&quick.doc.activeElement===search,'media tools: dialog closes and restores focus to the magnifier');
    await quick.click(quick.q('[data-job="job-wrong-suffix"] '+find));await quick.settle(5);
    assert(!quick.byText('button',/^Google Lens$/,dialog())?.disabled&&dialog().textContent.includes(misleading.filename),'media tools: video search uses the selected saved frame');
    await quick.key(dialog(),'Escape');
    }finally{await quick.unmount()}
    await open('similar');
    assert(dialog()?.textContent.includes(job.filename)&&dialog().textContent.includes('match.png'),'media tools: compare the selected file and nearest local match');
    await p.key(dialog(),'Escape');await open('convert');
    assert(dialog()?.textContent.includes('original file is unavailable')&&p.byText('button',/^Save converted copy$/,dialog()).disabled,'media tools: a missing original disables conversion without refetching');
    await p.key(dialog(),'Escape');
    p.chrome.runtime.sendMessage=async msg=>msg.action==='IMAGE_PREVIEW_CHECK'?{success:true,id:job.id,op:job.op}:send(msg);
    p.win.indexedDB={};p.win.MediaLatchThumbnails.originals=()=>({get:async()=>new p.win.Blob(['original'],{type:'image/webp'})});
    p.win.MediaLatchImageConvert.convert=async()=>new p.win.Blob(['converted'],{type:'image/png'});
    let cancelled=true,written,closed=0;
    p.win.showSaveFilePicker=async function(options){assert(this===p.win&&options.suggestedName==='art.png','media tools: native picker receives the converted name and correct Window receiver');if(cancelled)throw new p.win.DOMException('Cancelled','AbortError');return {createWritable:async()=>({write:async blob=>{written=blob},close:async()=>{closed++},abort:async()=>{}})}};
    await open('convert');await p.click(p.byText('button',/^Save converted copy$/,dialog()));
    assert(!dialog().querySelector('[role="alert"]')&&closed===0,'media tools: cancelling the picker preserves the prepared copy for another attempt');
    cancelled=false;await p.click(p.byText('button',/^Save converted copy$/,dialog()));
    assert(written?.type==='image/png'&&closed===1&&dialog().textContent.includes('Copy saved.'),'media tools: success follows native writer close');
  }finally{await p.unmount()}
}

async function popup77Checks() {
  for(const lang of ['en','ru']){
    const base={state:'complete',site:'x',location:'browser',received:322000,total:322000,verifiedMime:'image/jpeg',createdAt:1000,author:{site:'x',id:'artist'}};
    const jobs=[
      {...base,id:'job-ref77-image',op:'ref77-image',filename:'2026-11-06_14-11-17_x_artist.jpg'},
      {...base,id:'job-ref77-video',op:'ref77-video',filename:'2026-11-06_14-11-17_x_artist.mp4'},
      {...base,id:'job-ref77-sent',op:'ref77-sent',filename:'sent.jpg',location:'cloud',cloud:'telegram'},
      {...base,id:'job-ref77-other',op:'ref77-other',filename:'drive.jpg',location:'cloud',cloud:'google_drive'},
      {...base,id:'job-ref77-pending',op:'ref77-pending',filename:'pending.jpg',location:'cloud',cloud:'telegram',state:'exporting'},
      {...base,id:'job-ref77-failed',op:'ref77-failed',filename:'failed.jpg',location:'cloud',cloud:'telegram',state:'failed',error:'EXPORT_UNCERTAIN'},
      {...base,id:'job-ref77-unknown',op:'ref77-unknown',filename:'unknown.jpg',location:undefined,cloud:'telegram'},
    ];
    const data='data:image/webp;base64,'+Buffer.from('RIFF1234WEBP').toString('base64');
    const p=await page('quick',{session:[],history:[],jobs,local:{uiLanguage:lang},thumbnails:Object.fromEntries(jobs.map(j=>[j.id,data]))});
    const search=p.q('#quickSearch'),press=(target,init={})=>{const e=new p.win.KeyboardEvent('keydown',{bubbles:true,cancelable:true,key:'/',...init});target.dispatchEvent(e);return e};
    search.blur();
    assert(press(p.doc.body).defaultPrevented && p.doc.activeElement===search,'REF77 '+lang+': slash focuses search from the popup');
    assert(!press(search).defaultPrevented,'REF77 '+lang+': slash remains editable in search');
    for(const tag of ['input','textarea','div']){
      const el=p.doc.createElement(tag);if(tag==='div')el.setAttribute('contenteditable','true');p.doc.body.append(el);
      assert(!press(el).defaultPrevented,'REF77 '+lang+': slash preserves '+tag+' input');el.remove();
    }
    for(const role of ['menu','listbox','dialog']){
      const menu=p.doc.createElement('div');menu.setAttribute('role',role);p.doc.body.append(menu);search.blur();
      assert(!press(p.doc.body).defaultPrevented && p.doc.activeElement!==search,'REF77 '+lang+': slash does not steal '+role+' keyboard handling');menu.remove();
    }
    const prevented=new p.win.KeyboardEvent('keydown',{bubbles:true,cancelable:true,key:'/'});prevented.preventDefault();search.blur();p.doc.body.dispatchEvent(prevented);
    assert(p.doc.activeElement!==search && !press(p.doc.body,{isComposing:true}).defaultPrevented && !press(p.doc.body,{altKey:true}).defaultPrevented && !press(p.doc.body,{ctrlKey:true}).defaultPrevented && !press(p.doc.body,{metaKey:true}).defaultPrevented,'REF77 '+lang+': prevented, IME and modified slash are untouched');
    assert(p.q('[data-slot="search-shortcut"]')?.textContent==='/' && p.q('[data-slot="search-shortcut"]').getAttribute('aria-hidden')==='true','REF77 '+lang+': empty search has a decorative shortcut hint');
    const image=p.q('[data-job="job-ref77-image"]'),video=p.q('[data-job="job-ref77-video"]');
    assert(p.q('[data-slot="file-name-extension"]',image)?.textContent==='.jpg' && p.q('[data-slot="file-name"]',image).textContent===jobs[0].filename,'REF77 '+lang+': filename extension is muted without changing the complete name');
    assert(!p.q('[data-slot="type-badge"]',image) && p.q('[data-slot="thumbnail-play"]',video),'REF77 '+lang+': cached artwork is unobscured and video has a play marker');
    assert(p.q('[data-slot="meta-line"] > .sr-only',image) && !p.q('[data-slot="saved-dot"]',image) && p.q('[data-slot="meta-size"]',image).textContent.includes('322'),'REF77 '+lang+': completed status remains accessible while author and size stay visible');
    assert(p.qa('[data-slot="job-create-draft"][data-sent="true"]').length===1 && p.q('[data-job="job-ref77-sent"] [data-sent="true"] svg.lucide-check') && p.q('[data-job="job-ref77-image"] [data-slot="job-create-draft"] svg.lucide-send'),'REF77 '+lang+': only confirmed Telegram export shows the check, never a local save or other provider');
    const pending=p.q('[data-job="job-ref77-pending"]');p.state.jobs=p.state.jobs.map(j=>j.id==='job-ref77-pending'?{...j,state:'complete'}:j);
    await p.U.act(async()=>{for(const fn of p.state.msgListeners)fn({action:'DOWNLOADS_CHANGED'});await sleep(5)});await p.settle(5);
    assert(p.q('[data-job="job-ref77-pending"]')===pending && pending.querySelector('[data-slot="meta-line"] > .sr-only') && pending.querySelector('[data-sent="true"]') && !pending.querySelector('[data-slot="saved-dot"]'),'REF77 '+lang+': live confirmed completion updates the existing popup row without restoring redundant status decoration');
    await p.type(search,'artist');assert(p.q('[data-slot="queue-search"]')?.getAttribute('data-filled')==='true'&&p.q('[data-slot="queue-search"] button'),'REF77 '+lang+': populated search marks the retained decorative hint hidden while keeping the clear action');
    await p.unmount(()=>assert(!press(p.doc.body).defaultPrevented,'REF77 '+lang+': shortcut is removed on unmount'));
  }
}

async function popupStartupFrames(){
  let reveal;
  const status=new Promise(resolve=>{reveal=resolve});
  const job={id:'job-startup',op:'op-startup',site:'x',filename:'startup.png',state:'complete',received:1024,total:1024,createdAt:1};
  const p=await page('quick',{session:[],history:[],jobs:[job],local:{uiLanguage:'en'},cloudRoute:m=>m.action==='CLOUD_STATUS'?status:Promise.resolve({success:false})});
  const local=p.q('[data-slot="route-local"]');
  assert(p.q('[data-slot="quick-destination"][data-starting]')&&local?.disabled&&local.getAttribute('aria-pressed')==='false'&&p.q('#quickDestination')?.disabled,'popup shows its route controls without claiming an active destination while cloud status is pending');
  assert(p.q('#quickSearch:enabled')&&p.q('#quickMain [data-job="job-startup"]')&&!p.q('[data-quick-starting]'),'a pending cloud reply leaves the downloads and search usable');
  await p.type(p.q('#quickSearch'),'nothing-matches');
  assert(p.q('#quickMain [data-slot="downloads-no-match"]'),'search can filter loaded downloads before the cloud replies');
  await p.U.act(async()=>reveal({success:true,backend:'local',providers:[]}));await p.settle(5);
  assert(p.q('[data-slot="route-local"][aria-pressed="true"]:enabled')&&p.q('[data-slot="quick-local-route"]')&&p.q('#quickSearch').value==='nothing-matches','the resolved route enables its controls and leaves the queue filter intact');
  await p.unmount();
}

async function motion82Checks() {
  await popupStartupFrames();
  for(const lang of ['en','ru']) {
    let release,refuse=false;const gate=new Promise(r=>{release=r}),requests=[];
    const jobs=[{id:'job-motion82-local',op:'op-motion82-local',site:'x',state:'complete',filename:'x_artist.jpg',location:'browser',downloadId:1,received:322000,total:322000,createdAt:2},{id:'job-motion82-sent',op:'op-motion82-sent',site:'x',state:'complete',filename:'x_sent.jpg',location:'cloud',cloud:'telegram',received:1000,total:1000,createdAt:1}];
    const data='data:image/webp;base64,'+Buffer.from('RIFF1234WEBP').toString('base64');
    const draft={id:'post-00000000-0000-4000-8000-000000000082',state:'draft',text:'',source:'',author:'',includeSource:true,creditMode:'linked_author',channel:'',delivery:'media',collecting:false,revision:1,items:[],createdAt:1,error:''};
    const world=cloudWorld({providers:{google_drive:{state:'connected'},telegram:{state:'connected',channel:'-1001234567890',channels:[{id:'-1001234567890',label:'Art Archive',username:'artarchives1'}]}}});
    const p=await page('quick',{session:[],history:[],jobs,local:{uiLanguage:lang},thumbnails:Object.fromEntries(jobs.map(j=>[j.id,data])),cloudRoute:world.route,postsRoute:async m=>{
      requests.push(m);if(m.action!=='POSTS_FROM_SAVE')return {success:true,count:0};if(refuse)return {success:false,error:'POST_FAILED'};await gate;return {success:true,draft,file:null};
    }});
    const route=p.q('[data-slot="quick-route"]'), filter=p.q('[data-slot="queue-type-filter"]');
    const local=route.querySelector('[data-slot="route-local"]'), posting=route.querySelector('[data-slot="quick-posting-target"]'), cloud=route.querySelector('[data-slot="destination-select"]');
    assert([route,filter].every(group=>!group.hasAttribute('data-segmented')&&!group.querySelector('[data-slot="segmented-indicator"]')),'POPUP94 '+lang+': route and filter selection are styled on the selected button');
    assert(local.tagName==='BUTTON' && local.getAttribute('aria-pressed')==='true' && posting.getAttribute('aria-haspopup')==='dialog' && !posting.hasAttribute('data-active') && cloud.tagName==='BUTTON' && cloud.getAttribute('aria-haspopup')==='menu' && !cloud.hasAttribute('aria-pressed'),'REF86 '+lang+': posting, local saving and Cloud each keep their own actions');
    await p.click(p.qa('button',filter)[2]);
    assert(p.qa('button[aria-pressed="true"]',filter).length===1 && p.qa('button',filter)[2].getAttribute('aria-pressed')==='true','REF86 '+lang+': selected filter changes on its own button');
    await p.click(p.qa('button',filter)[0]);
    const group=p.q('[data-slot="site-group"]'),toggle=group.querySelector('[data-slot="site-toggle"]'),previews=group.querySelector('[data-slot="site-stack-previews"]'),image=previews.querySelector('img');
    assert(previews&&image&&previews.parentElement.getAttribute('data-expanded')==='true'&&group.querySelector('[data-slot="site-count"]').textContent==='2','MOTION82 '+lang+': expanded header retains cached previews for exit motion');
    await p.click(toggle);assert(group.querySelector('[data-slot="site-stack-previews"]')===previews&&previews.querySelector('img')===image&&group.querySelector('[data-slot="stack-count"]').textContent==='2','MOTION82 '+lang+': collapse retains deck nodes and exact count');
    await p.click(toggle);assert(group.querySelector('[data-slot="site-stack-previews"]')===previews&&group.querySelector('[data-slot="site-count"]').textContent==='2','MOTION82 '+lang+': rapid reopen reuses deck without an exit timer');
    const button=p.q('[data-job="job-motion82-local"] [data-slot="job-create-draft"]');
    await p.click(button);assert(button.disabled&&button.getAttribute('aria-busy')==='true'&&button.querySelector('[data-slot="draft-spinner"]')&&!button.querySelector('[data-slot="draft-confirmed"]'),'MOTION82 '+lang+': draft preparation shows pending state without fake sent check');
    await p.U.act(async()=>{release();await sleep(5)});await p.settle(5);
    assert(!button.disabled&&button.getAttribute('aria-busy')==='false'&&!button.hasAttribute('data-sent')&&!button.querySelector('[data-slot="draft-confirmed"]')&&p.calls.tabsCreate.at(-1)?.includes('#posting')&&!requests.some(m=>m.action==='POSTS_PUBLISH'),'MOTION82 '+lang+': ready draft opens composer and never implies delivery or publishes');
    refuse=true;await p.click(button);assert(!button.disabled&&button.parentElement.querySelector('[role="status"]')&&!button.hasAttribute('data-sent'),'MOTION82 '+lang+': failed preparation preserves error and retry');
    assert(p.q('[data-job="job-motion82-sent"] [data-slot="draft-confirmed"]')&&p.q('[data-job="job-motion82-sent"] [data-sent="true"]'),'MOTION82 '+lang+': only retained confirmed Telegram export has green check');
    await p.unmount();
  }
}

async function popup60Checks() {
  for(const lang of ['en','ru']){
    const job={id:'job-popup60',op:'op-popup60',filename:'2026-11-06_14-11-17_x_xiimin03.jpg',site:'gelbooru',state:'complete',received:462000,total:462000,location:'browser',verifiedMime:'image/jpeg',createdAt:1000,width:2048,height:1536};
    const p=await page('quick',{session:[],history:[],jobs:[job],local:{uiLanguage:lang},cloudRoute:async()=>({success:false,error:'CLOUD_UNAVAILABLE'})});
    const root=p.q('[data-popup="quick"]'),actions=p.q('[data-slot="destination-fallback-actions"]');
    assert(root.classList.contains('w-[424px]') && root.classList.contains('max-w-full') && p.qa('#quickMain',root).length===1,'Popup '+lang+': 424px shell retains narrow-width fallback and one queue');
    assert(actions?.classList.contains('grid') && p.qa('button',actions).length===2,'POPUP60 '+lang+': storage retry/local actions share one grid row');
    assert(p.q('[data-slot="site-tile"] svg text')?.textContent==='G' && !p.q('[data-slot="site-tile"] img'),'POPUP60 '+lang+': a popup PNG-only site has a readable local monogram');
    const info=await p.info(p.q('[data-job="'+job.id+'"]')),cells=p.qa('dl > div',info);
    assert(info.textContent.includes('2048 × 1536'),'file info uses already-known dimensions without decoding an original');
    assert(!p.calls.messages.includes('POSTS_SAVED_ELIGIBLE'),'file info never enumerates retained originals');
    assert(p.qa('[data-slot="file-info-facts"] > div',info).length===3 && p.qa('[data-slot="file-info-details"] > div',info).length===3 && cells.length===6,'POPUP61 '+lang+': three equal fact boxes and three full-width identity rows');
    assert(p.qa('dd',info).every(c=>!c.classList.contains('truncate') && c.classList.contains('wrap-anywhere')) && p.qa('[data-slot="file-info-facts"] dt',info).every(c=>c.classList.contains('uppercase')),'POPUP61 '+lang+': metadata keeps semantic labels and full wrapping values');
    const filename=p.q('[data-job="'+job.id+'"] [data-slot="file-name"]');
    assert(filename.textContent===job.filename && filename.querySelector('.sr-only')?.textContent==='2026-11-06_14-11-17_' && filename.lastElementChild.textContent==='x_xiimin03.jpg','POPUP61 '+lang+': generated prefix stays accessible and the visible bold name uses one native ellipsis');
    await p.unmount();
    const full=await page('full',{session:[],history:[],jobs:[job],local:{uiLanguage:lang}},{hash:'#downloads'});
    assert(full.q('[data-slot="site-tile"] img[data-site="gelbooru"]'),'POPUP60 '+lang+': full-manager bundled favicon is unchanged');await full.unmount();
  }
}

async function settingsReadErrorChecks(){
  for(const lang of ['en','ru']){
    const p=await page('full',{session:[],history:[],uiLanguage:lang,local:{uiLanguage:lang},failGet:true},{hash:'#history'});
    const msg=JSON.parse(read('lib/locales/'+lang+'.json'))['settings.error.load'];
    try{
      for(const [section,selector] of [['history','[data-slot="saved-settings-error"]'],['storage','[data-slot="storage-local-path"]'],['saving','[data-slot="settings-load-error"]'],['embed','[data-slot="settings-load-error"]']]){
        await p.U.act(async()=>{p.win.location.hash='#'+section});await p.settle();
        assert(messageCount(p,msg)===1&&p.q(selector)?.textContent.includes(msg),`settings read ${lang} ${section}: only the active context displays the read error`);
      }
    }finally{await p.unmount();}
  }
}

async function statisticsErrorCountCheck(){
  const p=await page('full',{session:[],history:[],local:{uiLanguage:'en'},failClear:true},{hash:'#history'});
  const msg=JSON.parse(read('lib/locales/en.json'))['statistics.clearFailed'];
  try{
    await p.click(p.q('[data-slot="overview-statistics-clear"]'));
    await p.click(p.q('[data-slot="overview-statistics-clear-confirm"]'));await p.settle(5);
    assert(messageCount(p,msg)===1&&p.q('[data-slot="statistics"] [role="alert"]')?.textContent===msg,'statistics error: Overview owns the only clear failure');
    await p.U.act(async()=>{p.win.location.hash='#storage'});await p.settle(3);
    assert(messageCount(p,msg)===1&&p.q('[data-slot="storage"] [role="alert"]')?.textContent===msg,'statistics error: Storage owns the only clear failure when active');
  }finally{await p.unmount();}
}

async function postingErrorCountChecks(){
  for(const lang of ['en','ru'])for(const [channel,code] of [['vk:-42','VK_PERMISSION'],['-1001234567890','CLOUD_CHANNEL_DENIED']]){
    const draft={id:'post-00000000-0000-4000-8000-000000000990',channel,state:'draft',text:'Keep the caption',delivery:'media',publishMode:'text',includeSource:false,items:[],revision:1,createdAt:1};
    const vk={state:'connected',channels:[{id:'vk:-42',label:'VK Community'}]},telegram={state:'connected',supportsUrlButton:true,channels:[{id:'-1001234567890',label:'Telegram Archive'}]};
    const postsRoute=async m=>{
      if(m.action==='POSTS_LIST')return {success:true,drafts:[draft],telegram,vk};
      if(m.action==='POSTS_SAVE')return {success:true,draft};
      if(m.action==='POSTS_PUBLISH'){draft.error=code;draft.revision++;return {success:false,error:code};}
      return {success:true};
    };
    const p=await page('full',{session:[],history:[],local:{uiLanguage:lang},postsRoute},{hash:'#posting'});
    const catalogue=JSON.parse(read('lib/locales/'+lang+'.json')),message=catalogue['posting.error.'+code];
    try{
      await p.click(p.q('[data-action="publish"]'));await p.settle(5);
      const alerts=p.qa('.ml-post-editor .ml-post-actions [role="alert"]');
      assert(messageCount(p,message)===1&&alerts.some(a=>a.textContent===message),`posting errors ${lang} ${code}: persisted and returned failure share one alert above the composer buttons`);
      if(channel===telegram.channels[0].id){
        Object.assign(draft,{error:'',publishMode:'media',buttonText:'Open',buttonUrl:'https://example.test/',
          items:[1,2].map(n=>({id:'job-post-00000000-0000-4000-8000-00000000099'+n,state:'ready',mime:'image/png',name:n+'.png',size:64})),revision:draft.revision+1});
        await emitPostChange(p);await postMetadata(p,'button');
        assert(messageCount(p,catalogue['posting.error.POST_BUTTON_ALBUM'])===1&&p.q('[data-slot="post-use-source"]').getAttribute('aria-describedby')==='postPublicationErrors',`posting errors ${lang}: album control points at the only validation message`);
      }
    }finally{await p.unmount();}
  }
}

async function vkReconnectChecks(){
  for(const lang of ['en','ru']){
    const channel='vk:-42',tg='-1001234567890',log=[];
    let refusePreflight=false,attempt=1,offeredConnection='';
    const item={id:'job-post-00000000-0000-4000-8000-000000000991',state:'ready',name:'photo.png',mime:'image/png',size:128};
    const draft={id:'post-00000000-0000-4000-8000-000000000991',state:'draft',text:'Keep the caption',channel,delivery:'media',includeSource:false,items:[item],revision:1,createdAt:1,error:'VK_PERMISSION'};
    const vk={state:'connected',error:'',connectionId:'vk:00000000-0000-4000-8000-000000000001',channels:[{id:channel,label:'VK Community'}]};
    const telegram={state:'connected',channels:[{id:tg,label:'Telegram Archive'}]};
    const postsRoute=async m=>{
      log.push(m);
      if(m.action==='POSTS_LIST')return {success:true,drafts:[structuredClone(draft)],telegram,vk:{...vk}};
      if(m.action==='POSTS_VK_RECONNECT'){
        offeredConnection='vk:00000000-0000-4000-8000-'+String(++attempt).padStart(12,'0');
        vk.state='connecting';vk.error='';return {success:true,connectionId:offeredConnection};
      }
      if(m.action==='POSTS_SCHEDULE'){Object.assign(draft,{state:'remote_scheduled',scheduledAt:m.at??Date.now()+7200000,error:'',revision:draft.revision+1});return {success:true,draft};}
      if(m.action==='POSTS_PUBLISH'){
        if(refusePreflight)return {success:false,error:'VK_AUTH'};
        draft.secondaryResult={channel,state:'published',error:''};draft.revision++;return {success:true};
      }
      return {success:true};
    };
    const open=()=>page('full',{session:[],history:[],local:{uiLanguage:lang},postsRoute},{hash:'#posting'});
    const p=await open();
    const action=()=>p.q('[data-slot="post-vk-reconnect"] button');
    const attempts=()=>log.filter(m=>['POSTS_SCHEDULE','POSTS_PUBLISH'].includes(m.action));
    const label=lang==='ru'?'Переподключить VK и повторить':'Reconnect VK & retry';
    try{
      await p.settle(5);
      assert(!!p.q('#postTiming'),'VK recovery UI '+lang+': fixture opens the draft composer');
      assert(!action(),'VK recovery UI '+lang+': non-auth error offers no reconnect');
      await p.key(p.q('#postTiming'),'Enter');
      await p.key(p.qa('[role="option"]').find(option=>option.textContent.includes('+2')),'Enter');
      Object.assign(draft,{state:'sending',revision:2});await emitPostChange(p);
      Object.assign(draft,{state:'draft',error:'VK_AUTH',revision:3});await emitPostChange(p);
      assert(action()?.textContent===label&&!action().disabled,'VK recovery UI '+lang+': failed VK draft shows localized recovery');
      await p.click(action());
      assert(action()?.disabled&&action().getAttribute('aria-busy')==='true'&&!attempts().length,'VK recovery UI '+lang+': authorization disables the action and defers publish');
      Object.assign(vk,{state:'connected',error:'VK_CANCELLED'});await emitPostChange(p);
      assert(action()?.textContent===label&&!action().disabled&&!attempts().length&&p.q('#postText').value===draft.text,
        'VK recovery UI '+lang+': cancel returns to the intact draft without publishing');
      await p.click(action());
      Object.assign(vk,{state:'connected',error:''});await emitPostChange(p);
      assert(action()?.textContent===label&&!action().disabled&&!attempts().length,
        'VK recovery UI '+lang+': an idle old connection after losing OAuth completion cannot send');
      await p.click(action());
      Object.assign(vk,{state:'connected',error:'',connectionId:offeredConnection});await emitPostChange(p);
      const scheduled=attempts().at(-1);
      assert(attempts().length===1&&scheduled?.action==='POSTS_SCHEDULE'&&scheduled.mode==='queue'&&scheduled.revision===3&&scheduled.vkConnectionId===offeredConnection&&!action(),
        'VK recovery UI '+lang+': primary retry preserves queue timing across sending, failure and OAuth');
      assert(draft.text==='Keep the caption'&&draft.items[0]===item&&!log.some(m=>m.action==='POSTS_SAVE'),
        'VK recovery UI '+lang+': retry reuses the stored caption and attached file');
      const recoveredAt=Date.now()+10800123;
      Object.assign(draft,{state:'draft',revision:5,error:'VK_AUTH',scheduledAt:recoveredAt});
      const reopened=await open();
      try{
        await reopened.settle(5);
        const button=reopened.q('[data-slot="post-vk-reconnect"] button');
        assert(button?.textContent===label&&reopened.q('#postScheduleTime')?.value,
          'VK recovery UI '+lang+': reopening a failed scheduled draft restores its planned date');
        await reopened.click(button);
        Object.assign(vk,{state:'connected',error:'',connectionId:offeredConnection});await emitPostChange(reopened);
        const retry=attempts().at(-1);
        assert(attempts().length===2&&retry?.action==='POSTS_SCHEDULE'&&retry.mode==='at'&&retry.at===recoveredAt&&retry.vkConnectionId===offeredConnection,
          'VK recovery UI '+lang+': a reopened schedule keeps its exact time and never sends now');
      }finally{await reopened.unmount();}
      Object.assign(draft,{channel:tg,secondaryChannel:channel,state:'published',revision:7,error:'',scheduledAt:null,secondaryResult:{channel,state:'failed',error:'VK_AUTH'}});
      await emitPostChange(p);
      assert(action()?.closest('[data-slot="post-secondary-result"]')&&p.q('#postText').value===draft.text&&action().textContent===label,
        'VK recovery UI '+lang+': secondary failure shows recovery next to the failed leg');
      await p.click(action());
      Object.assign(vk,{state:'connected',error:'',connectionId:offeredConnection});await emitPostChange(p);
      assert(log.filter(m=>m.action==='POSTS_VK_RECONNECT').at(-1)?.channel===channel&&attempts().length===3
        &&attempts()[2].action==='POSTS_PUBLISH'&&attempts()[2].revision===7&&attempts()[2].vkConnectionId===offeredConnection&&!action(),
        'VK recovery UI '+lang+': secondary retry uses the existing published revision and only the failed VK leg');
      refusePreflight=true;
      Object.assign(draft,{revision:9,secondaryResult:{channel,state:'failed',error:'VK_PERMISSION'}});
      await emitPostChange(p);
      await p.click(p.byText('button',lang==='ru'?/^Повторить во второй канал$/:/^Retry second channel$/));
      assert(action()?.closest('[data-slot="post-secondary-result"]')&&!action().disabled,
        'VK recovery UI '+lang+': an auth error before retrying the failed VK leg also offers reconnect');
    }finally{await p.unmount();}
  }
}

async function vkPostingChecks(){
  await vkReconnectChecks();
  for(const lang of ['en','ru']){
    const channel='-1001234567890',vkChannel='vk:-42',first={id:'post-00000000-0000-4000-8000-000000000993',state:'draft',text:'Keep this caption',channel,delivery:'media',includeSource:true,items:[],revision:1,createdAt:1};
    const telegram={state:'connected',channels:[{id:channel,label:'Art Archive'}]},vk={state:'connected',channels:[{id:vkChannel,label:'VK Community',platform:'vk'}]};
    const rows=[first],requested=[];
    const postsRoute=async m=>{
      if(m.action==='POSTS_LIST')return {success:true,drafts:structuredClone(rows),telegram,vk};
      if(m.action!=='POSTS_NEW')return {success:false,error:'POST_FAILED'};
      requested.push(m.channel);
      let draft=rows.find(row=>row.channel===m.channel);
      if(!draft){draft={...first,id:'post-00000000-0000-4000-8000-000000000994',channel:m.channel,text:''};rows.push(draft);}
      return {success:true,draft:structuredClone(draft)};
    };
    const p=await page('full',{session:[],history:[],local:{uiLanguage:lang},postsRoute},{hash:'#posting'});
    try{
      await p.settle(5);
      const show=()=>p.click(p.q('[data-slot="post-new-draft"]'));
      const choice=label=>p.qa('[data-slot="channel-choice"]').find(button=>button.textContent.includes(label));
      const note=label=>choice(label)?.querySelector('[data-slot="channel-choice-note"]')?.textContent;
      const choose=async label=>{
        await p.click(choice(label));
        // Opening the draft moves focus on the next frame. Finish that move before opening another picker.
        await p.U.act(async()=>{await new Promise(resolve=>p.win.requestAnimationFrame(resolve))});
        assert(p.doc.activeElement===p.q('#postText'),'New draft '+lang+': opening '+label+' focuses the caption');
      };
      await show();
      assert(!requested.length&&note('VK Community')===(lang==='en'?'New draft':'Новый черновик')&&note('Art Archive')===(lang==='en'?'Open draft':'Открыть черновик'),'New draft '+lang+': opens a destination choice with the outcome shown on each channel');
      await choose('VK Community');
      assert(requested[0]===vkChannel&&p.q('#postChannel').textContent.includes('VK Community'),'New draft '+lang+': creates directly for the chosen VK community');
      await show();await choose('VK Community');
      assert(rows.length===2&&requested[1]===vkChannel,'New draft '+lang+': opens the occupied slot without growing the list');
      await show();await choose('Art Archive');
      assert(requested[2]===channel&&p.q('#postText').value==='Keep this caption','New draft '+lang+': opening a different channel preserves its caption');
    }finally{await p.unmount();}
  }
  for(const lang of ['en','ru']){
    let fail=false;
    const log=[],vkRoute=async m=>{log.push(m);return fail&&m.action==='VK_CONNECT'?{success:false,error:'VK_AUTH'}:{success:true,vk:{state:'disconnected',channels:[]}}};
    const p=await page('full',{session:[],history:[],local:{uiLanguage:lang},vkRoute},{hash:'#storage'});await p.settle(5);
    const vkOption=p.q('[data-slot="storage-option"][data-provider="vk"]');
    assert(vkOption?.classList.contains('ml-storage-option')&&vkOption.querySelector('svg[data-site="vk"]'),'VK storage '+lang+': shared framed row and local brand mark');
    await p.click(vkOption.querySelector('[data-slot="storage-inspect"]'));await p.settle(3);
    assert(vkOption.hasAttribute('data-inspected')&&p.q('#storageDetail-vk svg[data-site="vk"]'),'VK storage '+lang+': selected row and inspector reuse the same mark');
    const open=async()=>p.click(p.q('[data-slot="vk-account"] button'));
    const select=async(id,index)=>{await p.key(p.q(id),'Enter');await p.key(p.qa('[role="option"]')[index],'Enter');};
    const signIn=()=>p.q('[data-slot="vk-sign-in"]');
    const sent=()=>log.filter(m=>m.action==='VK_CONNECT');
    await open();
    assert(p.q('#vk-application')&&!p.q('#vk-client-id')&&!p.q('#vk-flow')&&!signIn().disabled,'VK connection '+lang+': default preset is ready without manual fields');
    const labels=lang==='ru'?['Сферум · Бессрочно','vk.com · 24 ч','Своё приложение']:['Sferum · No expiry','vk.com · 24h','My application'];
    assert(p.q('#vk-application [data-slot="select-value"]')?.textContent===labels[0],'VK connection '+lang+': Sferum is selected with its expiry label');
    await p.key(p.q('#vk-application'),'Enter');
    assert(JSON.stringify(p.qa('[role="option"]').map(option=>option.textContent))===JSON.stringify(labels),'VK connection '+lang+': two localized expiry labels precede My application');
    await p.key(p.qa('[role="option"]')[0],'Enter');
    fail=true;await p.click(signIn());await p.settle(3);
    assert(messageCount(p,p.q('[role="dialog"] [role="alert"]')?.textContent)===1,'VK connection '+lang+': the failed sign-in appears once in the dialog');
    fail=false;
    await p.click(signIn());
    assert(JSON.stringify(sent().at(-1))===JSON.stringify({action:'VK_CONNECT',flow:'implicit',clientId:'7556576'}),'VK connection '+lang+': default sends only implicit and Sferum ID');
    await open();await select('#vk-application',1);
    assert(!p.q('#vk-client-id')&&!p.q('#vk-flow')&&!signIn().disabled,'VK connection '+lang+': another preset needs no manual fields');
    await p.click(signIn());
    assert(JSON.stringify(sent().at(-1))===JSON.stringify({action:'VK_CONNECT',flow:'implicit',clientId:'6287487'}),'VK connection '+lang+': another preset sends its own ID');
    await open();await select('#vk-application',2);await p.type(p.q('#vk-client-id'),'123456');await select('#vk-flow',1);
    assert(p.q('[role="dialog"] code')?.textContent==='https://oauth.vk.ru/blank.html','VK connection '+lang+': custom implicit callback uses vk.ru');
    await select('#vk-application',0);await select('#vk-application',2);
    assert(p.q('#vk-client-id').value==='123456'&&p.q('#vk-flow').textContent.includes('Implicit'),'VK connection '+lang+': custom ID and flow survive preset switching');
    await select('#vk-flow',0);await p.click(signIn());
    assert(JSON.stringify(sent().at(-1))===JSON.stringify({action:'VK_CONNECT',flow:'pkce',clientId:'123456'}),'VK connection '+lang+': custom PKCE uses the custom ID');
    await open();await p.click(p.q('[role="dialog"] summary'));await p.type(p.q('#vk-token'),'manual-token');await p.click(p.q('[role="dialog"] details button'));
    assert(JSON.stringify(sent().at(-1))===JSON.stringify({action:'VK_CONNECT',accessToken:'manual-token'}),'VK connection '+lang+': manual token remains available');
    await p.unmount();
  }
  for(const lang of ['en','ru'])for(const media of [false,true]){
    const draft={id:'post-00000000-0000-4000-8000-000000000992',state:'published',text:'Before',channel:'vk:-42',target:{provider:'vk',root:'vk:-42'},messageIds:[98],delivery:'media',includeSource:false,publishMode:media?'media':'text',items:media?[{id:'job-post-00000000-0000-4000-8000-000000000992',state:'ready',name:'image.png',mime:'image/png',size:3}]:[],buttonText:media?'Open':'',buttonUrl:media?'https://example.org/button':'',vkSigned:media,vkNativeSource:media,source:media?'https://example.org/source':'',revision:3,createdAt:1};
    const log=[],vk={state:'connected',channels:[{id:'vk:-42',label:'VK Community'}]};
    const route=async m=>{
      log.push(m);
      if(m.action==='POSTS_LIST')return {success:true,drafts:[structuredClone(draft)],vk};
      if(m.action==='POSTS_VK_EDIT'){if(m.text==='Denied')return {success:false,error:'VK_PERMISSION'};draft.text=m.text;draft.revision++;return {success:true,draft:structuredClone(draft)};}
      return {success:false,error:'POST_FAILED'};
    };
    const p=await page('full',{session:[],history:[],local:{uiLanguage:lang},postsRoute:route},{hash:'#posting'});await p.settle(5);
    const actions=p.q('[data-slot="vk-published-actions"]');
    assert(actions?.querySelector('a')?.getAttribute('href')==='https://vk.ru/wall-42_98','VK edit '+lang+': published receipt opens its exact original post');
    assert(actions?.querySelector('button'),'VK edit '+lang+': edit stays available with media, URL button, signing and native source: '+media);
    await p.click(actions.querySelector('button'));await p.settle(2);
    assert(p.q('#vkEditText')?.value==='Before'&&p.q('[data-slot="vk-edit-submit"]').disabled,'VK edit '+lang+': editor starts with published text');
    await p.type(p.q('#vkEditText'),'Denied');await p.click(p.q('[data-slot="vk-edit-submit"]'));await p.settle(3);
    assert(messageCount(p,p.q('[data-slot="vk-edit-dialog"] [role="alert"]')?.textContent)===1,'VK edit '+lang+': the edit failure appears once in the dialog');
    await p.type(p.q('#vkEditText'),'After');await p.click(p.q('[data-slot="vk-edit-submit"]'));await p.settle(5);
    assert(log.some(m=>m.action==='POSTS_VK_EDIT'&&m.id===draft.id&&m.revision===3&&m.text==='After')&&!log.some(m=>m.action==='POSTS_PUBLISH')&&p.q('#postText')?.value==='After'&&p.q('#postText').disabled&&!p.q('[data-slot="vk-edit-dialog"]'),'VK edit '+lang+': updates existing post without republishing');
    await p.unmount();
  }
  {
    let subscribed=false;
    const query={get matches(){return !subscribed},addEventListener(){subscribed=true},removeEventListener(){}};
    const p=await page('full',{session:[],history:[],local:{uiLanguage:'en'}},{hash:'#posting',prepareWindow:win=>{win.matchMedia=q=>q==='(min-width: 768px)'?query:{matches:false,addEventListener(){},removeEventListener(){}}}});await p.settle(3);
    assert(p.q('[data-slot="tabs"]').getAttribute('data-orientation')==='horizontal','responsive: a media-query change before subscription is reconciled before paint');await p.unmount();
  }
  for(const lang of ['en','ru']){
    const draft={id:'post-00000000-0000-4000-8000-000000000991',platform:'vk',state:'draft',text:'VK post',source:'https://x.com/artist/status/123',includeSource:true,channel:'vk:-42',delivery:'media',collecting:false,revision:1,items:[],createdAt:1,error:'',vkSigned:true,vkNativeSource:true,buttonUrl:'https://example.org/post',buttonText:'Existing Telegram label'};
    const vk={state:'connected',pins:[],channels:[{id:'vk:7',platform:'vk',label:'Personal profile'},{id:'vk:-42',platform:'vk',label:'VK Community',username:'community'}]},tg={state:'connected',supportsUrlButton:true,channels:[{id:'-1001234567890',label:'Telegram Archive'}]},log=[];
    const route=async m=>{log.push(m);if(m.action==='POSTS_LIST')return {success:true,drafts:[structuredClone(draft)],telegram:tg,vk};if(m.action==='POSTS_DEFAULTS')return {success:true,defaults:{}};if(m.action==='POSTS_VK_PIN'){vk.pins=m.pinned?[m.channel]:[];return {success:true,pins:vk.pins}}if(m.action==='POSTS_SAVE'){Object.assign(draft,m.value);draft.revision++;return {success:true,draft:structuredClone(draft)}}return {success:false,error:'POST_FAILED'}};
    const p=await page('full',{session:[],history:[],local:{uiLanguage:lang},postsRoute:route},{hash:'#posting'});await p.settle(5);
    assert(p.q('#postText')?.maxLength===15895&&p.q('.ml-post-bubble[data-platform="vk"]')&&p.q('[data-slot="vk-options"]'),'VK '+lang+': selected VK draft restores its platform, native options and text limit');
    assert(p.q('.ml-post-preview h3')?.textContent.includes('VK')&&!p.q('.ml-post-preview').textContent.includes('07:36'),'VK '+lang+': honest platform preview');
    await p.click(p.q('#postChannel'));const choices=p.qa('[data-slot="channel-choice"]');assert(!choices.some(c=>c.textContent.includes('Personal profile')),'VK '+lang+': legacy personal wall is hidden');const vkRow=choices.find(c=>c.textContent.includes('VK Community')).closest('li');await p.click(vkRow.querySelector('[data-slot="channel-pin"]'));await p.settle(3);assert(log.some(m=>m.action==='POSTS_VK_PIN'&&m.channel==='vk:-42'&&m.pinned===true)&&p.qa('[data-slot="channel-pin"]').some(c=>c.getAttribute('aria-pressed')==='true'),'VK '+lang+': community pin persisted');
    const telegramChoice=p.q('[data-slot="channel-choice"]:has([data-slot="channel-platform"][data-platform="telegram"] svg)');
    assert(p.q('[data-slot="channel-choice"] [data-slot="channel-platform"][data-platform="vk"] svg')&&telegramChoice,'VK '+lang+': destination menu shows both platform logos');await p.click(telegramChoice);await p.settle(3);
    assert(p.q('#postText').maxLength===10000&&p.q('.ml-post-bubble[data-platform="telegram"]'),'VK '+lang+': Telegram switch restores its editor');
    await postMetadata(p,'button');assert(p.q('#postButtonUrl').value==='https://example.org/post'&&p.q('#postButtonText').value==='Existing Telegram label','VK '+lang+': switching preserves URL button values');
    await p.click(p.q('#postChannel'));await p.click(p.qa('[data-slot="channel-choice"]').find(c=>c.textContent.includes('VK Community')));await p.settle(3);await p.click(p.byText('button',lang==='en'?/^Save draft$/:/^Сохранить черновик$/));
    assert(log.some(m=>m.action==='POSTS_SAVE'&&m.value.platform==='vk'&&m.value.channel==='vk:-42')&&!log.some(m=>m.action==='POSTS_PUBLISH'),'VK '+lang+': saving persists platform and destination without publishing');await p.unmount();
  }
}

async function interfaceMotionChecks() {
  const state = { session: [], history: [], local: { uiLanguage: 'en' } };
  const cache = new Map();
  const prepareWindow = win => {
    win.matchMedia = () => ({ matches: true, addEventListener() {}, removeEventListener() {} });
    Object.defineProperty(win, 'localStorage', { value: {
      getItem: key => cache.get(key), setItem: (key, value) => cache.set(key, value), removeItem: key => cache.delete(key),
    } });
  };
  const full = await page('full', state, { hash: '#notifications', prepareWindow });
  const quick = await page('quick', state, { prepareWindow });
  try {
    const toggle = full.q('#interfaceMotion[role="switch"]');
    const data = p => p.doc.documentElement.dataset;
    assert(toggle && full.q('label[for="interfaceMotion"]').textContent === 'Interface animations' && toggle.getAttribute('aria-checked') === 'false' && !data(full).motion && data(full).systemMotion === 'reduced', 'interface motion: a fresh profile follows the OS without writing an override');
    await quick.U.act(() => full.click(toggle));
    assert(toggle.getAttribute('aria-checked') === 'true' && state.local.uiMotion === 'full' && cache.get('medialatch.uiMotion') === 'full' && data(full).motion === 'full' && data(quick).motion === 'full', 'interface motion: enabling stores full and updates both open surfaces under system reduce');
    await quick.U.act(() => full.click(toggle));
    assert(toggle.getAttribute('aria-checked') === 'false' && state.local.uiMotion === 'reduced' && cache.get('medialatch.uiMotion') === 'reduced' && data(quick).motion === 'reduced', 'interface motion: disabling stores reduced and updates the open Popup');
    state.failSet = true;
    await quick.U.act(() => full.click(toggle));
    assert(toggle.getAttribute('aria-checked') === 'false' && data(full).motion === 'reduced' && full.q('[role="alert"]')?.textContent === 'Could not save the settings', 'interface motion: a failed write keeps the previous preference and reports the error');
    const css = read('ui/src/index.css');
    const on = /@scope \((:root:is\(\[data-motion="full"\].*\))\) \{/.exec(css)?.[1];
    const off = /@scope \((:root:is\(\[data-motion="reduced"\].*\))\) \{/.exec(css)?.[1];
    const root = full.doc.documentElement;
    root.dataset.motion = 'full';
    assert(on && off && root.matches(on) && !root.matches(off) && /data-motion="full"[^\n]*\{\s*\.ml-post-modal \{ animation:/.test(css), 'interface motion: the CSS animation scope wins over system reduce, including the embedded editor');
    root.dataset.motion = 'reduced';
    delete root.dataset.systemMotion;
    assert(on && off && !root.matches(on) && root.matches(off), 'interface motion: reduced overrides system no-preference');
  } finally {
    await quick.unmount();
    await full.unmount();
  }
}

async function dashboardMotionChecks() {
  const {createSectionMotion}=await import(pathToFileURL(path.join(UI,'src/core/sectionMotion.js')).href);
  const {createMotion}=await import(pathToFileURL(path.join(UI,'src/core/motion.js')).href);
  const dom=new JSDOM('<div id="canvas"></div>',{pretendToBeVisual:true});
  const doc=dom.window.document,root=doc.getElementById('canvas'),listeners=new Set(),transitions=[],commits=[];
  const preference={matches:false,addEventListener:(_,fn)=>listeners.add(fn),removeEventListener:(_,fn)=>listeners.delete(fn)};
  dom.window.matchMedia=()=>preference;
  const motionPreference=createMotion({document:doc});
  for(const name of ['history','downloads','saving','storage','debug']){
    const panel=doc.createElement('div');panel.setAttribute('role','tabpanel');panel.dataset.name=name;panel.dataset.state=name==='history'?'active':'inactive';panel.hidden=name!=='history';root.append(panel);
  }
  const motion=createSectionMotion({document:doc,getRoot:()=>root});
  const commit=to=>()=>{
    commits.push(to);
    for(const panel of root.children){panel.hidden=panel.dataset.name!==to;panel.dataset.state=panel.hidden?'inactive':'active';}
    motion.committed(to);
  };
  const install=()=>{doc.startViewTransition=update=>{
    let finish,reject;
    const transition={update,skipped:false,ready:Promise.resolve(),finished:new Promise((yes,no)=>{finish=yes;reject=no;}),skipTransition(){this.skipped=true;},finish:()=>finish(),reject:()=>reject(Error('skipped'))};
    transitions.push(transition);return transition;
  };};
  try{
    install();
    motion.run({from:'history',to:'downloads',commit:commit('downloads')});
    motion.run({from:'downloads',to:'saving',commit:commit('saving')});
    await transitions[0].update();await transitions[1].update();
    assert(transitions[0].skipped && commits.join(',')==='saving' && root.querySelectorAll('[role="tabpanel"]:not([hidden])').length===1,'dashboard motion: a superseded capture never commits or exposes a second panel');
    motion.run({from:'saving',to:'storage',commit:commit('storage')});
    transitions[1].finish();await sleep();
    assert(doc.documentElement.dataset.sectionTransition==='horizontal' && doc.documentElement.style.getPropertyValue('--section-x')==='1','dashboard motion: stale completion cannot remove the newer horizontal transition');
    await transitions[2].update();
    motion.run({from:'storage',to:'saving',commit:commit('saving')});
    assert(doc.documentElement.style.getPropertyValue('--section-x')==='-1','dashboard motion: returning to Saving uses the opposite horizontal direction');
    await transitions[3].update();transitions[3].finish();await sleep();
    assert(!doc.documentElement.hasAttribute('data-section-transition') && !doc.documentElement.style.getPropertyValue('--section-x'),'dashboard motion: completion removes transient styling');
    motion.run({from:'saving',to:'downloads',commit:commit('downloads')});
    const upward=transitions.at(-1);
    assert(doc.documentElement.style.getPropertyValue('--section-y')==='-1','dashboard motion: a preceding sidebar section enters upwards');
    preference.matches=true;for(const listener of listeners)listener();
    await upward.update();
    assert(upward.skipped && commits.at(-1)==='downloads' && !doc.documentElement.hasAttribute('data-section-transition'),'dashboard motion: enabling reduced motion skips visuals and still completes the latest navigation');
    const count=transitions.length;
    motion.run({from:'downloads',to:'debug',commit:commit('debug')});
    assert(transitions.length===count && commits.at(-1)==='debug','dashboard motion: reduced motion commits synchronously without snapshots');
    preference.matches=false;doc.startViewTransition=undefined;
    motion.run({from:'debug',to:'saving',commit:commit('saving')});
    assert(commits.at(-1)==='saving','dashboard motion: an unsupported API preserves routing');
    doc.startViewTransition=()=>{throw Error('snapshot unavailable');};
    motion.run({from:'saving',to:'storage',commit:commit('storage')});
    assert(commits.at(-1)==='storage' && !doc.documentElement.hasAttribute('data-section-transition'),'dashboard motion: capture failure leaves the requested section usable');
    install();
    motion.run({from:'storage',to:'debug',commit:commit('debug')});
    const rejected=transitions.at(-1);await rejected.update();rejected.reject();await sleep();
    assert(commits.at(-1)==='debug' && !doc.documentElement.hasAttribute('data-section-transition'),'dashboard motion: a rejected finish releases the snapshot state');
    const nativeStart=doc.startViewTransition;
    doc.startViewTransition=update=>{const item=nativeStart(update);item.ready=Promise.reject(Error('capture skipped'));return item;};
    motion.run({from:'debug',to:'storage',commit:commit('storage')});
    const skippedReady=transitions.at(-1);await skippedReady.update();skippedReady.finish();await sleep();
    assert(commits.at(-1)==='storage' && !doc.documentElement.hasAttribute('data-section-transition'),'dashboard motion: a skipped ready promise keeps the committed destination and cleans up');
    install();
    motion.run({from:'debug',to:'saving',commit:commit('saving')});
    const abandoned=transitions.at(-1),beforeDispose=commits.length;
    motion.dispose();motionPreference.dispose();await abandoned.update();
    assert(abandoned.skipped && commits.length===beforeDispose && listeners.size===0,'dashboard motion: disposal cancels work, removes its listener and refuses late callbacks');
  } finally {motion.dispose();motionPreference.dispose();dom.window.close();}
}

async function reviewFixesChecks(){
  for(const language of ['en','ru']){
    const draft={id:'post-00000000-0000-4000-8000-000000000316',state:'draft',revision:1,text:'Existing caption',source:'https://x.com/artist/status/123',author:'artist',creditMode:'linked_author',language,includeSource:true,channel:'-1001234567890',delivery:'media',items:[],createdAt:1,error:''},log=[];
    const route=async m=>{if(m.action==='POSTS_LIST')return {success:true,drafts:[{...draft}],telegram:{state:'connected',channels:[{id:draft.channel,label:'Archive'}]}};if(m.action==='POSTS_SAVE'){log.push(m);Object.assign(draft,m.value);draft.revision++;return {success:true,draft:{...draft}};}return {success:false,error:'POST_FAILED'};};
    const p=await page('full',{session:[],history:[],local:{uiLanguage:language==='en'?'ru':'en'},postsRoute:route},{hash:'#posting'});await p.settle(5);
    const credit=language==='ru'?'Автор: artist':'Author: artist';
    assert(p.q('.ml-post-caption')?.textContent.includes(credit),'review fixes '+language+': existing draft caption ignores the interface locale');
    await p.type(p.q('#postText'),'Unsaved caption');
    await p.U.act(async()=>{await p.language.setLanguage(language)});await p.settle(4);
    assert(p.q('#postText').value==='Unsaved caption'&&p.q('.ml-post-caption').textContent.includes(credit),'review fixes '+language+': interface switch preserves unsaved text and credits');
    await p.click(p.byText('button',language==='en'?/^Save draft$/:/^Сохранить черновик$/));await p.settle(4);
    assert(log.at(-1)?.value.language===language&&log.at(-1)?.value.text==='Unsaved caption','review fixes '+language+': saving retains the draft language');
    await p.unmount();
  }
}

async function reviewFixesPopupChecks(){
  let count=1,reads=0
  const quick=await page('quick',{session:[],history:[],local:{uiLanguage:'en'},postsRoute:async m=>{
    if(m.action==='POSTS_COUNT'){reads++;return {success:true,count}}
    return {success:false}
  }})
  assert(quick.q('[data-slot="quick-posts"]').textContent.includes('(1)'),'review fixes: popup shows its initial draft count')
  count=2;const initialReads=reads
  await emitPostChange(quick,{action:'POSTS_CHANGED'},{id:'testid',url:'https://example.com/',tab:{id:1}})
  assert(reads===initialReads,'review fixes: a content sender cannot trigger a draft count reload')
  await emitPostChange(quick)
  assert(reads===initialReads+1&&quick.q('[data-slot="quick-posts"]').textContent.includes('(2)'),'review fixes: an open popup refreshes after a trusted draft change')
  await quick.unmount()
  const full=await page('full',{session:[],history:[],local:{uiLanguage:'en'},vkRoute:async()=>({success:true,vk:{state:'connected',label:'Test VK Account',channels:[{id:'vk:-123',label:'Community',platform:'vk'}],pins:[]}})},{hash:'#storage'})
  const local=full.q('[data-slot="storage-local-facts"]')
  assert(local?.textContent.includes('Communities: 1'),'review fixes: Storage reports connected VK communities separately')
  const saving=full.q('[data-nav-entry="saving"]')
  assert(saving?.getAttribute('aria-selected')==='true','review fixes: sidebar Saving & Storage is selected on Storage')
  await full.click(saving)
  assert(full.win.location.hash==='#saving','review fixes: clicking Saving & Storage from Storage returns to Saving')
  for(const key of ['Enter',' ']){
    await full.click(full.q('[data-slot="settings-view-choice"][data-section="storage"]'))
    await full.key(full.q('[data-nav-entry="saving"]'),key)
    assert(full.win.location.hash==='#saving','review fixes: keyboard activation returns from Storage to Saving ('+key+')')
  }
  await full.unmount()
}

async function redesignPostUpdatesChecks() {
  for (const lang of ['en', 'ru']) {
    const channel = 'vk:-42';
    const draft = {
      id: 'post-00000000-0000-4000-8000-000000000301', state: 'draft', revision: 1,
      platform: 'vk', channel, text: 'Recovered draft', includeSource: true, delivery: 'media',
      items: [{id: 'job-post-00000000-0000-4000-8000-000000000301', name: 'recovered.png', state: 'ready', mime: 'image/png', size: 12}],
    };
    let finish, requests = 0;
    const firstResponse = new Promise(resolve => { finish = resolve; });
    const route = async m => {
      if (m.action === 'POSTS_LIST') return ++requests === 1 ? firstResponse : {
        success: true, drafts: [draft], telegram: {state: 'disconnected'},
        vk: {state: 'connected', channels: [{id: channel, label: 'VK QA community'}]},
      };
      if (m.action === 'POSTS_PRESETS_LIST') return {success: true, presets: {
        items: [{id: 'preset-00000000-0000-4000-8000-000000000301', channel, name: 'VK QA preset', format: {delivery: 'media'}}], defaults: {},
      }};
      return {success: false, error: 'POST_FAILED'};
    };
    const p = await page('postModal', {session: [], history: [], local: {uiLanguage: lang}, postsRoute: route});
    const strings = JSON.parse(read(`lib/locales/${lang}.json`));
    const falseEmpty = () => ['posting.vk.connectEither', 'posting.preset.empty'].some(key => messageCount(p, strings[key]));
    assert(!falseEmpty(), `Prepare post ${lang}: pending hydration never claims disconnected or empty`);
    finish({success: false, error: 'NO_ANSWER'});
    await p.settle(4);
    const retry = p.q('[data-slot="post-load-error"] button');
    assert(retry && !falseEmpty(), `Prepare post ${lang}: a failed first read offers retry without false empty UI`);
    await p.click(retry);await p.settle(4);
    assert(p.q('#postText')?.value === draft.text && p.q('[data-slot="post-attached-media"]')?.textContent.includes('recovered.png'), `Prepare post ${lang}: retry restores the draft and attachment`);
    assert(p.q('#postChannel')?.textContent.includes('VK QA community') && !falseEmpty(), `Prepare post ${lang}: VK remains available without Telegram`);
    assert(p.q('[data-slot="post-preset-apply"]')?.textContent.includes('VK QA preset'), `Prepare post ${lang}: preset is available after retry`);
    await p.unmount();
    const empty = await page('postModal', {session: [], history: [], local: {uiLanguage: lang}, postsRoute: async m =>
      m.action === 'POSTS_PRESETS_LIST' ? {success: true, presets: {items: [], defaults: {}}} : {success: false, error: 'NO_ANSWER'}});
    const heading = empty.q('[data-slot="post-presets"] h3');
    assert(heading?.textContent.trim() === strings['posting.preset.title'] && !messageCount(empty, strings['posting.preset.empty']),
      `Prepare post ${lang}: a failed draft load suppresses the zero count and empty-preset guidance`);
    await empty.unmount();
  }
  for (const lang of ['en', 'ru']) {
    const draft = {
      id: 'post-00000000-0000-4000-8000-000000000311', state: 'draft', revision: 1,
      text: 'Hello modal text', source: 'https://x.com/artist/status/311', author: 'artist',
      includeSource: true, channel: '', secondaryChannel: '', delivery: 'media',
      items: [{ id: 'job-post-00000000-0000-4000-8000-000000000311', name: 'art.png', state: 'ready', mime: 'image/png', size: 100 }],
      collecting: false, createdAt: 1, error: ''
    };
    const channels = [{ id: '-1001234567890', label: 'Primary' }, { id: '-1001234567891', label: 'Backup' }];
    const actions = [];
    const route = async m => {
      actions.push(m.action);
      if (m.action === 'POSTS_LIST') return { success: true, drafts: [structuredClone(draft)], telegram: { state: 'connected', supportsUrlButton: true, channels } };
      if (m.action === 'POSTS_PRESETS_LIST') return { success: true, presets: { items: [], defaults: {} } };
      if (m.action === 'POSTS_SAVE') { Object.assign(draft, m.value); draft.revision++; return { success: true, draft: structuredClone(draft) }; }
      return { success: true };
    };
    const p = await page('postModal', { session: [], history: [], local: { uiLanguage: lang }, postsRoute: route }, {
      prepareWindow: win => { win.document.documentElement.dataset.theme = 'sakura'; },
    });
    if (lang === 'en') await redesignLocaleAndFocusChecks(p);
    const hostMessages = [];
    p.win.postMessage = message => hostMessages.push(message.action);
    const textEl = p.q('#postText'), optsEl = p.q('[data-slot="post-options"]'), metaEl = p.q('[data-slot="post-metadata"]'), embedEl = p.q('[data-slot="post-embed-settings"]'), mediaEl = p.q('[data-slot="post-attached-media"]');
    assert((textEl.compareDocumentPosition(optsEl) & 4) && (optsEl.compareDocumentPosition(metaEl) & 4) && (metaEl.compareDocumentPosition(embedEl) & 4) && (embedEl.compareDocumentPosition(mediaEl) & 4),
      `redesign ${lang}: Post options, metadata and Link preview card appear immediately below Post text and before Attached media`);
    const clearBtn = p.q('[data-slot="post-clear-text"]');
    assert(p.q('[data-slot="post-text-toolbar"]').contains(clearBtn) && !clearBtn.hidden && !clearBtn.disabled, `redesign ${lang}: Clear text sits in the Post text header while text is present`);
    await p.click(clearBtn);
    assert(p.q('#postText').value === '' && clearBtn.hidden && clearBtn.disabled, `redesign ${lang}: Clear text empties the caption and hides when empty`);
    const delBtn = p.q('[data-slot="post-remove-draft"]');
    assert(delBtn.textContent === '' && delBtn.getAttribute('aria-label') === (lang === 'ru' ? 'Удалить черновик' : 'Delete draft'), `redesign ${lang}: Delete draft is a compact icon-only button with an accessible label`);
    await p.click(delBtn);
    assert(delBtn.dataset.confirm === 'true' && delBtn.textContent.length > 0 && !actions.includes('POSTS_REMOVE'), `redesign ${lang}: first click switches Delete draft into explicit confirmation`);
    const cta = p.q('.ml-post-publish');
    assert(!cta.disabled && cta.dataset.action === 'choose-channel', `redesign ${lang}: bottom Choose a channel CTA is interactive when no channel is selected`);
    await p.click(cta);
    assert(!!p.q('.ml-channel-menu') && !actions.includes('POSTS_PUBLISH'), `redesign ${lang}: clicking Choose a channel opens the top Channel selector without publishing`);
    await p.key(p.q('.ml-channel-menu'), 'Escape');
    const overlay = p.q('.ml-post-overlay');
    await p.U.act(async () => {
      p.q('#postText').dispatchEvent(new p.win.MouseEvent('pointerdown', { bubbles: true, button: 0 }));
      overlay.dispatchEvent(new p.win.MouseEvent('click', { bubbles: true }));
    });
    await p.settle(3);
    assert(!hostMessages.includes('MEDIALATCH_POST_CLOSE'), `redesign ${lang}: pointer drag starting inside modal never closes on backdrop release`);
    await p.click(overlay);
    await p.settle(4);
    assert(hostMessages.includes('MEDIALATCH_POST_CLOSE') && actions.includes('POSTS_OVERLAY_CLOSE'), `redesign ${lang}: clicking the backdrop around the modal card closes Prepare post`);
    await p.unmount();

    const { CHANGELOG: LOG } = await import(pathToFileURL(path.join(UI, 'src/core/changelog.js')).href);
    const u = await page('full', { session: [], history: [], local: { uiLanguage: lang }, version: LOG[0].version, fetchRelease: async () => ({ ok: true, json: async () => [] }) }, { hash: '#updates' });
    assert(u.q('[data-slot="changelog-page"]').dataset.version === LOG[0].version, `redesign ${lang}: Updates defaults to installed version`);
    assert(u.qa('[data-slot="changelog-note"] strong').length === LOG[0].notes[lang].length, `redesign ${lang}: every changelog bullet highlights its key lead phrase in strong`);
    const v310 = LOG.findIndex(r => r.categories?.includes('new') && r.categories?.includes('fix') && r.categories?.includes('note'));
    for (let i = 0; i < v310; i++) await u.click(u.q('[data-slot="changelog-arrows"] button:last-child'));
    const rightCol = u.q('[data-slot="changelog-column"][data-column="right"]');
    const rightCats = [...rightCol.querySelectorAll('[data-slot="changelog-group"]')].map(el => el.dataset.category);
    assert(rightCats.join(',') === 'fix,note', `redesign ${lang}: All mode places Note directly under Fixes in the right column`);
    for (const cat of ['new', 'fix', 'note']) {
      await u.click(u.q(`[data-slot="changelog-filters"] [data-category="${cat}"]`));
      assert(u.q('[data-slot="changelog-notes"]').dataset.layout === 'wide' && u.q('[data-slot="changelog-notes"] ul').dataset.columns === '2', `redesign ${lang}: single filter ${cat} expands to full-width 2-column grid`);
    }
    await u.click(u.q('[data-slot="whats-new-trigger"]'));
    assert(u.q('[data-slot="changelog-page"]').dataset.version === LOG[0].version && u.q('[data-slot="changelog-filters"] [data-category="all"]').getAttribute('aria-pressed') === 'true', `redesign ${lang}: What's new returns changelog selector to current installed version`);
    await u.unmount();
  }
}

async function redesignLocaleAndFocusChecks(p) {
  assert(p.doc.activeElement === p.q('.ml-post-overlay'), 'redesign focus: the dialog initially has focus instead of All drafts');
  const add = '[data-slot="post-secondary-add"]';
  await p.click(p.q(add));
  const menu = p.q('.ml-channel-menu');
  assert(menu?.dataset.theme === 'sakura', 'redesign theme: secondary channel portal carries the active post theme');
  await p.key(menu, 'Escape');
  await p.click(p.q('[data-slot="post-secondary-dismiss"]'));
  assert(p.doc.activeElement === p.q(add), 'redesign focus: dismissing the second channel returns focus to its add button');
  const mediaMenu = '[data-slot="dropdown-menu-content"]';
  await p.key(p.q('[data-slot="post-attached-media"] [data-slot="dropdown-menu-trigger"]'), 'Enter');
  assert(p.q(mediaMenu)?.dataset.theme === 'sakura', 'redesign theme: the attachment menu carries the active post theme');
  await p.key(p.q(mediaMenu), 'Escape');
  const examples = [
    ['en', 'Preview v3.1.1 is faster.', ' The image keeps its ratio.'],
    ['ru', 'Превью стало быстрее.', ' Что ещё изменилось?'],
    ['ja', '画像を保存できます。', '改善も含まれます。'],
    ['zh-CN', '已修复预览。', '图片会保持原有比例。'],
    ['ko', '미리보기가 개선되었습니다.', ' 이미지 비율을 유지합니다.'],
    ['es', 'La vista previa es más rápida.', ' ¿Qué más cambió?'],
    ['pt-BR', 'A página carrega mais rápido.', ' É possível voltar.'],
    ['zh-CN', '预览：', '保存图片。'],
  ];
  for (const [lang, lead, rest] of examples) {
    const split = p.U.splitReleaseNoteLead(lead + rest, new Intl.Segmenter(lang, { granularity: 'sentence' }));
    assert(split[0] === lead && split[1] === rest, 'redesign ' + lang + ': release lead preserves wording, punctuation and spacing');
  }
}

(async () => {
  if(process.argv.includes('--interface-motion-only')){await interfaceMotionChecks();console.log(`Interface motion: ${passed}/${passed+failed}`);process.exit(failed?1:0);}
  if(!process.argv.some(arg=>arg.endsWith('-only')))await interfaceMotionChecks();
  if(process.argv.includes('--redesign-only')){await redesignPostUpdatesChecks();console.log(`Redesign UI: ${passed}/${passed+failed}`);process.exit(failed?1:0);}
  if(!process.argv.some(arg=>arg.endsWith('-only')))await redesignPostUpdatesChecks();
  if(process.argv.includes('--support-only')){await supportUiChecks();console.log(`Support UI: ${passed}/${passed+failed}`);process.exit(failed?1:0);}
  if(!process.argv.some(arg=>arg.endsWith('-only')))await supportUiChecks();
  if(process.argv.includes('--about-tools-only')){await aboutToolsChecks();await whatsNewChecks();await releasePanelChecks();console.log(`About tools: ${passed}/${passed+failed}`);process.exit(failed?1:0);}
  if(!process.argv.some(arg=>arg.endsWith('-only')))await aboutToolsChecks();
  if(process.argv.includes('--whats-new-only')){await whatsNewChecks();await releasePanelChecks();await layout102Checks();console.log(`Whats New: ${passed}/${passed+failed}`);process.exit(failed?1:0);}
  if(!process.argv.some(arg=>arg.endsWith('-only')))await whatsNewChecks();
  if(process.argv.includes('--surface-pack-only')){await surfacePackChecks();await telegramPinsChecks();console.log(`Surface pack: ${passed}/${passed+failed}`);process.exit(failed?1:0);}
  if(!process.argv.some(arg=>arg.endsWith('-only')))await surfacePackChecks();
  if(process.argv.includes('--review2-only')){await reviewFixesPopupChecks();await mediaToolsChecks();await viewer52CompletionChecks();console.log(`Review 2 UI: ${passed}/${passed+failed}`);process.exit(failed?1:0);}
  if(!process.argv.some(arg=>arg.endsWith('-only')))await reviewFixesPopupChecks();
  if(process.argv.includes('--review-fixes-only')){await reviewFixesChecks();console.log(`Review fixes UI: ${passed}/${passed+failed}`);process.exit(failed?1:0);}
  if(!process.argv.some(arg=>arg.endsWith('-only')))await reviewFixesChecks();
  if(process.argv.includes('--downloads-refine-only')){await downloadsRefinementChecks();await galleryGifHoverChecks();await refs212DownloadsChecks();await localizedJobFailuresChecks();console.log('Downloads refinement UI: '+passed+'/'+(passed+failed));process.exit(failed?1:0);}
  if(process.argv.includes('--media-tools-only')){await mediaToolsChecks();await menus62Checks();console.log(`Media tools UI: ${passed}/${passed+failed}`);process.exit(failed?1:0);}
  if(!process.argv.some(arg=>arg.endsWith('-only'))){await downloadsRefinementChecks();await galleryGifHoverChecks();await mediaToolsChecks();}
  if(process.argv.includes('--posting-p1-only')){await postingP1Checks();console.log(`Posting PR 1 UI: ${passed}/${passed+failed}`);process.exit(failed?1:0);}
  if(process.argv.includes('--posting-free-only')){await freePostingUiChecks();console.log(`Free posting UI: ${passed}/${passed+failed}`);process.exit(failed?1:0);}
  if(!process.argv.some(arg=>arg.endsWith('-only')))await freePostingUiChecks();
  if(process.argv.includes('--dashboard-motion-only')){await dashboardMotionChecks();console.log(`Dashboard motion: ${passed}/${passed+failed}`);process.exit(failed?1:0);}
  if(process.argv.includes('--live-ui-smooth-only')){await deferredThumbnailChecks();await popup60Checks();await localData89Checks();await refs223DownloadSelectionChecks();console.log(`Live UI smooth: ${passed}/${passed+failed}`);process.exit(failed?1:0);}
  if(process.argv.includes('--ref30-packages-only')){await ref30PackagesChecks();await refs214PostingSelectionChecks();console.log(`Ref30 packages: ${passed}/${passed+failed}`);process.exit(failed?1:0);}
  if(process.argv.includes('--telegram-pins-only')){await telegramPinsChecks();await quickVkPinsChecks();await tg236Checks();await ui258RefinementChecks();console.log(`Channel picker: ${passed}/${passed+failed}`);process.exit(failed?1:0);}
  if(!process.argv.some(arg=>arg.endsWith('-only'))){await telegramPinsChecks();await quickVkPinsChecks();}
  if(process.argv.includes('--overview-precision-only')){await overviewPrecisionChecks();await overviewCompactChecks();await overviewPulseChecks();await improve174Checks();console.log(`OVERVIEW-PRECISION: ${passed}/${passed+failed}`);process.exit(failed?1:0);}
  if(process.argv.includes('--overview-compact-only')){await overviewCompactChecks();await overviewPulseChecks();await ui260Checks();await improve174Checks();console.log(`OVERVIEW-COMPACT: ${passed}/${passed+failed}`);process.exit(failed?1:0);}
  if(process.argv.includes('--overview-pulse-only')){await overviewPulseChecks();await improve174Checks();await motion167Checks();console.log(`OVERVIEW-PULSE: ${passed}/${passed+failed}`);process.exit(failed?1:0);}
  if(process.argv.includes('--transition-frames-only')){await cloud153Checks();await motion82Checks();await ux158Checks();await navReveal223Checks();console.log('Transition frames: '+passed+'/'+(passed+failed));process.exit(failed?1:0);}
  if(process.argv.includes('--ref86-only')){await blur84Checks();await motion82Checks();await ux158Checks();console.log(`REF86: ${passed}/${passed+failed}`);process.exit(failed?1:0);}
  if(process.argv.includes('--blur84-only')){await blur84Checks();console.log(`BLUR84: ${passed}/${passed+failed}`);process.exit(failed?1:0);}
  if(process.argv.includes('--motion82-only')){await motion82Checks();console.log(`MOTION82: ${passed}/${passed+failed}`);process.exit(failed?1:0);}
  if(!process.argv.some(arg=>arg.endsWith('-only')))await motion82Checks();
  if(process.argv.includes('--ref77-only')){await popup77Checks();console.log(`REF77: ${passed}/${passed+failed}`);process.exit(failed?1:0);}
  if(!process.argv.some(arg=>arg.endsWith('-only')))await popup77Checks();
  if(process.argv.includes('--flat67-only')){await deck67Checks();await meta65Checks();await layers63Checks();await menus62Checks();await popup60Checks();console.log(`FLAT67: ${passed}/${passed+failed}`);process.exit(failed?1:0);}
  if(!process.argv.some(arg=>arg.endsWith('-only')))await deck67Checks();
  if(process.argv.includes('--meta65-only')){await meta65Checks();await layers63Checks();await menus62Checks();await popup60Checks();console.log(`META65: ${passed}/${passed+failed}`);process.exit(failed?1:0);}
  if(!process.argv.some(arg=>arg.endsWith('-only')))await meta65Checks();
  if(process.argv.includes('--layers63-only')){await layers63Checks();await menus62Checks();await popup60Checks();console.log(`LAYERS63: ${passed}/${passed+failed}`);process.exit(failed?1:0);}
  if(!process.argv.some(arg=>arg.endsWith('-only')))await layers63Checks();
  if(process.argv.includes('--menus62-only')){await menus62Checks();await info57Checks();await localizedJobFailuresChecks();await popup60Checks();console.log(`MENUS62: ${passed}/${passed+failed}`);process.exit(failed?1:0);}
  if(!process.argv.some(arg=>arg.endsWith('-only')))await menus62Checks();
  if(process.argv.includes('--popup60-only')){await info57Checks();await localizedJobFailuresChecks();await popup60Checks();console.log(`POPUP60: ${passed}/${passed+failed}`);process.exit(failed?1:0);}
  if(!process.argv.some(arg=>arg.endsWith('-only')))await popup60Checks();
  if(process.argv.includes('--info57-only')){await info57Checks();await localizedJobFailuresChecks();console.log(`INFO57: ${passed}/${passed+failed}`);process.exit(failed?1:0);}
  if(!process.argv.some(arg=>arg.endsWith('-only')))await info57Checks();
  if(process.argv.includes('--popup54-only')){await popup54Checks();console.log(`POPUP54: ${passed}/${passed+failed}`);process.exit(failed?1:0);}
  if(!process.argv.some(arg=>arg.endsWith('-only')))await popup54Checks();
  if(process.argv.includes('--stats-grid-only')){statsGridChecks();console.log('Stats grid: '+passed+'/'+(passed+failed));process.exit(failed?1:0);}
  if(process.argv.includes('--overview-independent-only')){await overview252Checks();await ui258RefinementChecks();console.log('Independent Overview: '+passed+'/'+(passed+failed));process.exit(failed?1:0);}
  if(process.argv.includes('--ui260-only')){await ui260Checks();await overview252Checks();await localData89Checks();await improve174Checks();await name151Checks();await cloud153Checks();await cloud193Checks();console.log('UI260: '+passed+'/'+(passed+failed));process.exit(failed?1:0);}
  if(process.argv.includes('--review-packages-only')){await deferredThumbnailChecks();await manualPublishChecks();await reviewPackageChecks();await posting198Checks();await reference205Checks();await refs223DownloadSelectionChecks();console.log(`Review packages: ${passed}/${passed+failed}`);process.exit(failed?1:0);}
  if(process.argv.includes('--ui259-only')){await ui259Checks();await posting198Checks();await refs212PostingChecks();await refs214PostingSelectionChecks();console.log('UI259: '+passed+'/'+(passed+failed));process.exit(failed?1:0);}
  if(process.argv.includes('--ui258-note-only')){await ui258NoteChecks();console.log('Note labels: '+passed+'/'+(passed+failed));process.exit(failed?1:0);}
  if(process.argv.includes('--ui258-only')){await ui258RefinementChecks();await refs212DownloadsChecks();await refs223DownloadSelectionChecks();await overview252Checks();await popup203Checks();await ui258Checks();await refs222Checks();await tg236Checks();await argon237Checks();await ux158Checks();console.log(`UI258: ${passed}/${passed+failed}`);process.exit(failed?1:0);}
  if(process.argv.includes('--about-only')){await creator223Checks();await ui235Checks();await argon225Checks();console.log(`About UI: ${passed}/${passed+failed}`);process.exit(failed?1:0);}
  if(process.argv.includes('--posting-vk-tail-only')){
  await posting198Checks();
  await reference202Checks();
  await ref30PackagesChecks();
  await popup203Checks();await popup206Checks();await refs222Checks();await creator223Checks();await obsidian223Checks();await refs223DownloadSelectionChecks();await refs223RemovalRaceChecks();await argon225Checks();await argon235Checks();await argon237Checks();await refs247SelectedDraftChecks();
  await reference205Checks();await savedDraft205Checks();await review205Checks();
  await vkPostingChecks();
  await dashboardMotionChecks();
console.log(`Posting/VK tail: ${passed}/${passed+failed}`);process.exit(failed?1:0);}
  if(process.argv.includes('--error-dedup-only')){
    await settingsReadErrorChecks();await postingErrorCountChecks();await manualPublishChecks();await statisticsErrorCountCheck();await vkPostingChecks();await ui259Checks();await cloud195Checks();await save106Checks();await selection110Checks();
    console.log(`Error deduplication UI: ${passed}/${passed+failed}`);process.exit(failed?1:0);
  }
  if(process.argv.includes('--vk-only')){await vkPostingChecks();console.log(`VK UI: ${passed}/${passed+failed}`);process.exit(failed?1:0);}
  if(!process.argv.some(arg=>arg.endsWith('-only'))){await settingsReadErrorChecks();await postingErrorCountChecks();await statisticsErrorCountCheck();}
  if(process.argv.includes('--refs247-only')){await refs247SelectedDraftChecks();console.log(`REFS247 UI: ${passed}/${passed+failed}`);process.exit(failed?1:0);}
  if(process.argv.includes('--tg236-compat-only')){await popup203Checks();await reference205Checks();await review205Checks();console.log(`TG236 compatibility: ${passed}/${passed+failed}`);process.exit(failed?1:0);}
  if(process.argv.includes('--tg236-only')){await tg236Checks();console.log(`TG236: ${passed}/${passed+failed}`);process.exit(failed?1:0);}
  if(process.argv.includes('--ui235-only')){await ui235Checks();console.log(`UI235: ${passed}/${passed+failed}`);process.exit(failed?1:0);}
  if(process.argv.includes('--overview252-only')){await overview252Checks();await ui235Checks();await localData89Checks();await ux158Checks();await disclosure110Checks();console.log(`Overview: ${passed}/${passed+failed}`);process.exit(failed?1:0);}
  if(process.argv.includes('--argon225-only')){await argon225Checks();console.log(`ARGON225 UI: ${passed}/${passed+failed}`);process.exit(failed?1:0);}
  if(process.argv.includes('--refs223-race-only')){await refs223RemovalRaceChecks();console.log(`REFS223 removal race: ${passed}/${passed+failed}`);process.exit(failed?1:0);}
  if(process.argv.includes('--obsidian223-compat-only')){await controls41Checks();await red110Checks();await refs222Checks();await navReveal223Checks();await resourceVisibilityCase();console.log(`OBSIDIAN223 compatibility: ${passed}/${passed+failed}`);process.exit(failed?1:0);}
  if(process.argv.includes('--creator223-only')){await creator223Checks();console.log(`CREATOR223 UI: ${passed}/${passed+failed}`);process.exit(failed?1:0);}
  if(process.argv.includes('--obsidian223-only')){await creator223Checks();await obsidian223Checks();console.log(`OBSIDIAN223 UI: ${passed}/${passed+failed}`);process.exit(failed?1:0);}
  if(process.argv.includes('--refs223-only')){await refs223DownloadSelectionChecks();await refs223RemovalRaceChecks();await refs212DownloadsChecks();await mass217BulkCopyChecks();console.log(`REFS223 UI: ${passed}/${passed+failed}`);process.exit(failed?1:0);}
  if(process.argv.includes('--refs222-only')){await refs222Checks();console.log(`REFS222 UI: ${passed}/${passed+failed}`);process.exit(failed?1:0);}
  if(process.argv.includes('--perf221-only')){await savedCompletionChecks();await fix219Checks();console.log(`PERF221 UI: ${passed}/${passed+failed}`);process.exit(failed?1:0);}
  if(process.argv.includes('--fix219-only')){await fix219Checks();await mass217AddendumChecks();console.log(`FIX219 UI: ${passed}/${passed+failed}`);process.exit(failed?1:0);}
  if(process.argv.includes('--mass217-only')){await refs214PostingSelectionChecks();await mass217BulkCopyChecks();await mass217AddendumChecks();console.log(`Mass217 UI: ${passed}/${passed+failed}`);process.exit(failed?1:0);}
  if(process.argv.includes('--preview213-only')){await preview213Checks();await localData89Checks();console.log('Preview213 UI: '+passed+'/'+(passed+failed));process.exit(failed?1:0);}
  if(process.argv.includes('--posting212-only')){await refs212PostingChecks();await posting198Checks();console.log('Posting212 UI: '+passed+'/'+(passed+failed));process.exit(failed?1:0);}
  if(process.argv.includes('--refs-only')){await refs212DownloadsChecks();await popup203Checks();await savedDraft205Checks();console.log(`Refs212 UI: ${passed}/${passed+failed}`);process.exit(failed?1:0);}
  if(process.argv.includes('--links-only')){await links211Checks();await reflink210Checks();await clean109Checks();await embed107Checks();console.log(`Links211 UI: ${passed}/${passed+failed}`);process.exit(failed?1:0);}
  if(process.argv.includes('--reflink-only')){await reflink210Checks();await clean109Checks();await embed107Checks();console.log(`Reflink210 UI: ${passed}/${passed+failed}`);process.exit(failed?1:0);}
  if(process.argv.includes('--popup206-only')){await popup206Checks();console.log(`Popup206: ${passed}/${passed+failed}`);process.exit(failed?1:0);}
  if(process.argv.includes('--ui205-only')){await reference205Checks();await savedDraft205Checks();await review205Checks();console.log(`UI205: ${passed}/${passed+failed}`);process.exit(failed?1:0);}
  if(process.argv.includes('--motion167-only')){await motion167Checks();console.log(`Motion167 UI: ${passed}/${passed+failed}`);process.exit(failed?1:0);}
  if(process.argv.includes('--posting198-only')){await posting198Checks();console.log(`Posting198 UI: ${passed}/${passed+failed}`);process.exit(failed?1:0);}
  if(process.argv.includes('--cloud193-only')){await cloud193Checks();console.log(`Cloud193 UI: ${passed}/${passed+failed}`);process.exit(failed?1:0);}
  if(process.argv.includes('--cloud-only')){await cloud193Checks();await cloud153Checks();await managerLoadingErrorCheck();console.log(`Cloud UI: ${passed}/${passed+failed}`);process.exit(failed?1:0);}
  if(process.argv.includes('--ux158-only')){await ux158Checks();console.log(`UX158 UI: ${passed}/${passed+failed}`);process.exit(failed?1:0);}
  if(process.argv.includes('--name151-only')){await name151Checks();console.log(`Name151 UI: ${passed}/${passed+failed}`);process.exit(failed?1:0);}
  if(process.argv.includes('--selection-only')){await selection110Checks();console.log(`Selection110 UI: ${passed}/${passed+failed}`);process.exit(failed?1:0);}
  if(process.argv.includes('--disclosure-only')){await disclosure110Checks();console.log(`Disclosure110 UI: ${passed}/${passed+failed}`);process.exit(failed?1:0);}
  if(process.argv.includes('--red-only')){await red110Checks();console.log(`Red110 UI: ${passed}/${passed+failed}`);process.exit(failed?1:0);}
  if(process.argv.includes('--clean-only')){await clean109Checks();console.log(`Clean109 UI: ${passed}/${passed+failed}`);process.exit(failed?1:0);}
  if(process.argv.includes('--embed-only')){await embed107Checks();console.log(`Embed107 UI: ${passed}/${passed+failed}`);process.exit(failed?1:0);}
  await resourceVisibilityCase();
  if(process.argv.includes('--transfer-freshness-only')){await transferFreshnessChecks();console.log(`Transfer freshness: ${passed}/${passed+failed}`);process.exit(failed?1:0);}
  if(process.argv.includes('--resource-visibility-only')){console.log(`Resource visibility UI: ${passed}/${passed+failed}`);process.exit(failed?1:0);}
  await save106Checks();
  if(process.argv.includes('--save-actions-only')){console.log(`Save106: ${passed}/${passed+failed}`);process.exit(failed?1:0);}
  if(process.argv.includes('--layout102-only')){await layout102Checks();console.log(`Layout102: ${passed}/${passed+failed}`);process.exit(failed?1:0);}
  if(process.argv.includes('--svg-only')){await svg101Checks();console.log(`SVG UI: ${passed}/${passed+failed}`);process.exit(failed?1:0);}
  if(process.argv.includes('--local-data-only')){await localData89Checks();console.log(`Local data: ${passed}/${passed+failed}`);process.exit(failed?1:0);}
  await name151Checks();
  if(process.argv.includes('--folder-templates-only')) {
    await folderTemplate81Checks();await typeFolderNames97Checks();await folderAccess84Checks();console.log(`Folder access/templates: ${passed}/${passed+failed}`);process.exit(failed?1:0);
  }
  await motion167Checks();
  await selection110Checks();
  await disclosure110Checks();
  await red110Checks();
  await clean109Checks();
  await reflink210Checks();
  await links211Checks();
  await preview213Checks();
  await refs212DownloadsChecks();
  await mass217BulkCopyChecks();
  await embed107Checks();
  await viewer52CompletionChecks();
  if(process.argv.includes('--profiles-only')){await profile37Checks();console.log(`${passed}/${passed+failed} profile checks passed`);process.exit(failed?1:0);}
  if(process.argv.includes('--reference-only')){await reference35Checks();await controls41Checks();console.log(`${passed}/${passed+failed} reference checks passed`);process.exit(failed?1:0);}
  if(!process.argv.includes('--workflow-only')) {
  // The real page components apply themes to both documents and expose one labelled choice in settings.
  {
    for(const kind of ['full','quick'])for(const stored of [undefined,'invalid']) {
      const first=await page(kind,{session:[],history:[],local:{uiLanguage:'en',...(stored===undefined?{}:{uiTheme:stored})}});
      assert(first.doc.documentElement.dataset.theme==='obsidian',`theme-default-${kind}-${stored}: missing or invalid preferences show Obsidian`);
      await first.unmount();
    }
    for (const theme of ['obsidian', 'sakura', 'dark', 'light']) {
      const full = await page('full', { session: [], history: [], local: { historyEnabled: true, uiTheme: theme, uiLanguage: 'en' } });
      const quick = await page('quick', { session: [], history: [], local: { historyEnabled: true, uiTheme: theme, uiLanguage: 'en' } });
      assert(full.doc.documentElement.dataset.theme === theme && quick.doc.documentElement.dataset.theme === theme,
        `theme-render-${theme}: full and compact pages apply the saved palette`);
      assert(full.q('#themeSelect')?.getAttribute('role') === 'combobox' && full.q('label[for="themeSelect"]').textContent === 'Theme',
        `theme-control-${theme}: settings expose an accessible theme combobox`);
      await full.unmount(); await quick.unmount();
    }
  }
  const sessionRecords = (n = 7) => Array.from({ length: n }, (_, i) => rec({ filename: `file-number-${i + 1}.jpg` }));

  // =================================================================================================
  console.log('\n--- R1. Native-style download manager popup independent of statistics ---');
  {
    const jobs=[{id:'job-known',filename:'photo.png',state:'receiving',received:1024,total:4096,speed:1024},{id:'job-unknown',filename:'movie.mp4',state:'receiving',received:1024,total:null,speed:512},{id:'job-local',filename:'ready.png',state:'failed',received:2048,total:2048,ready:true,error:'EXPORT_FAILED'}];
    for(const enabled of [true,false]) {
      const p=await page('quick',{session:[],history:[],jobs,local:{historyEnabled:enabled}});
      assert(p.q('h1').textContent==='MediaLatch' && p.qa('[data-job]').length===3,'manager-render-1: jobs show with either statistics setting');
      assert(!p.q('#historyInvite') && !p.q('#enableHistoryButton'),'manager-render-2: no statistics gate or invitation');
      const bars=p.qa('progress');assert(bars.length===2 && bars[0].getAttribute('max')==='4096' && bars[0].getAttribute('value')==='1024' && !bars[1].hasAttribute('value'),'manager-render-3: measured total and unknown total remain distinct');
      const local=await p.info(p.q('[data-job="job-local"]'));
      assert(p.text().includes('размер неизвестен') && local && local.textContent.includes('Готовый файл оставлен для повторного сохранения') && local.querySelector('[data-slot="job-error"]'),'manager-render-4: unknown sizes are explicit; the info control names the prepared file kept for retry');
      await p.closeInfo();
      assert(p.q('button[aria-label="Отменить загрузку"]') && p.q('button[aria-label="Сохранить готовый файл снова"]'),'manager-render-5: cancel and local-file retry are accessible');
      await p.click(p.q('#openSettingsButton'));assert(p.calls.tabsCreate[0].endsWith('#saving') && p.closed.length===1,'manager-render-6: settings navigation closes only after opening');
      await p.unmount();
    }
    await managerLoadingErrorCheck();
    const preparation=await page('quick',{session:[],history:[],local:{},jobs:[{id:'op-preparation',managed:false,filename:'',state:'converting',received:0,total:null}]});
    assert(preparation.text().includes('Обработка медиа') && preparation.text().includes('Выбранное медиа') && preparation.text().includes('после подготовки'),'manager-render-8: processing is visible without invented byte progress or controls');
    assert(!preparation.q('button[aria-label="Отменить загрузку"]') && !preparation.q('progress').hasAttribute('value'),'manager-render-9: preparation does not promise transport cancellation');await preparation.unmount();
    {
      const stages=await page('quick',{session:[],history:[],local:{},jobs:[{id:'job-check',filename:'a.png',state:'validating',received:2048,total:2048},{id:'job-export',filename:'b.png',state:'exporting',received:2048,total:2048},{id:'job-wait',filename:'c.png',state:'queued',received:0,total:null},{id:'job-done',filename:'d.png',state:'complete',received:2048,total:2048}]});
      const bar=(id)=>stages.q(`[data-job="${id}"] progress`);
      assert(bar('job-check') && !bar('job-check').hasAttribute('value') && bar('job-export') && !bar('job-export').hasAttribute('value') && !bar('job-wait') && !bar('job-done'),'manager-render-9b: received bytes never draw a full bar before the save is confirmed; queued and finished jobs have no bar');
      await stages.unmount();
    }
    for(const lang of ['en','ru'])for(const kind of ['quick','full']) {
      const jobs=[{id:'browser-saved',filename:'photo.png',state:'complete',location:'browser',downloadId:41},{id:'directory-saved',filename:'clip.mp4',state:'complete',location:'directory'}];
      const state={session:[],history:[],jobs,local:{uiLanguage:lang,saveDirectoryId:'directory-saved'}};
      const p=await page(kind,state,{hash:'#downloads'});
      assert(p.qa('[data-job]').length===2 && p.q('[data-job="browser-saved"] [data-slot="folder-show"]') && p.q('[data-job="directory-saved"] [data-slot="folder-limited"]'),'folder102: saved rows distinguish browser reveal from chosen-directory explanation in '+kind+' '+lang);
      assert(p.qa('[data-job] button:not([data-slot="job-info"])').length===(kind==='quick'?4:6) && p.qa('[data-job] [data-slot="job-info"]').length===2 && p.qa('[data-job] [data-slot="job-create-draft"]').length===2,'manager-flat: completed rows retain folder/draft controls and full-manager-only immediate removal (plus info) in '+lang);
      assert(p.qa('[data-job] svg.lucide-trash-2').length===(kind==='full'?2:0),'manager-flat: row removal is immediate in the full manager, bulk-only in popup '+kind+' '+lang);
      assert(!p.q('[data-job] [data-slot="collapsible-trigger"]'),'manager-flat: successful rows have no disclosure or chevron');
      await p.unmount();
      if(kind==='full'){
        const saving=await page(kind,state,{hash:'#saving'});
        const choose=saving.q('[data-slot="destination-mode"] button:last-child');
        assert(choose && !choose.disabled && saving.text().includes(lang==='ru'?'Выберите её снова':'Select the same folder again'),'folder79: destination choice remains available with recovery guidance for an unavailable saved handle in '+lang);
        await saving.unmount();
      }
    }
  }


    for(const lang of ['en','ru'])for(const theme of ['obsidian', 'sakura', 'dark', 'light'])for(const kind of ['quick','full']){
      const failed=unnamedFailure(), state={session:[failed],history:[],local:{uiLanguage:lang,uiTheme:theme},failRemoval:true};
      const p=await page(kind,state,{hash:'#downloads'});
      const label=kind==='quick'?(lang==='ru'?'Очистить завершённые записи, оставив файлы и статистику':'Clear finished records; keep files and statistics'):(lang==='ru'?'Удалить запись':'Remove record');
      if(kind==='full')await p.click(p.q('[data-job] [data-slot="row-details-toggle"]'));
      const remove=p.q('button[aria-label="'+label+'"]');
      assert(remove,'unmanaged-dismiss: supported removal is labelled in '+kind+' '+lang+' '+theme);
      if(kind==='quick'){const info=await p.info(p.q('[data-job]'));assert(!p.q('[data-job] svg.lucide-trash-2') && info?.querySelector('[data-slot="open-operation"]'),'popup-bulk-clear: feedback-only failures offer a report link (info control), no individual trash');await p.closeInfo();}
      assert(!p.q('button[aria-label="'+(lang==='ru'?'Повторить загрузку':'Retry download')+'"]'),'unmanaged-dismiss: no unproven retry');
      if(remove){const perform=async()=>{await p.click(remove);if(kind==='quick')await p.click(p.q('[data-slot="queue-clear-confirm"]'));};await perform();assert(p.qa('[data-job]').length===1 && p.q('[role="alert"]'),'unmanaged-dismiss: persistence failure retains card with error');state.failRemoval=false;await perform();assert(p.qa('[data-job]').length===0,'unmanaged-dismiss: selected terminal card removed');}
      await p.unmount();
      const reopened=await page(kind,state,{hash:'#downloads'});assert(reopened.qa('[data-job]').length===0,'unmanaged-dismiss: no card on reopen');await reopened.unmount();
    }

    for(const lang of ['en','ru']){
      const state={session:[],history:[rec()],local:{uiLanguage:lang},jobs:[
        {id:'active',filename:'active.mp4',state:'receiving',received:100,total:1000},
        {id:'saved',filename:'saved.jpg',state:'complete',received:1000,total:1000},
        {id:'cancelled',filename:'cancelled.mp4',state:'cancelled',received:100,total:1000},
        {id:'retryable',filename:'retryable.jpg',state:'failed',received:1000,total:1000,ready:true,error:'EXPORT_FAILED'}
      ]};
      const p=await page('quick',state),clear=p.q('button[aria-label="'+(lang==='ru'?'Очистить завершённые записи, оставив файлы и статистику':'Clear finished records; keep files and statistics')+'"]');
      assert(p.qa('svg.lucide-trash-2').length===1 && !p.q('[data-job] svg.lucide-trash-2'),'popup-bulk-clear: only global trash remains across terminal and active states in '+lang);
      assert(p.q('[data-job="active"] button[aria-label="'+(lang==='ru'?'Отменить загрузку':'Cancel download')+'"]') && p.q('[data-job="retryable"] button[aria-label="'+(lang==='ru'?'Сохранить готовый файл снова':'Save prepared file again')+'"]'),'popup-bulk-clear: active cancellation and supported prepared-file retry stay reachable in '+lang);
      await p.click(clear);
      await p.click(p.q('[data-slot="queue-clear-confirm"]'));
      assert(p.qa('[data-job]').length===1 && p.q('[data-job="active"]') && clear.disabled && state.history.length===1,'popup-bulk-clear: global clear removes only terminal records, retains active job/statistics and disables when none remain in '+lang);
      await p.unmount();
      const reopened=await page('quick',state);
      assert(reopened.qa('[data-job]').length===1 && reopened.q('[data-job="active"]'),'popup-bulk-clear: reopening retains active job without cleared cards in '+lang);
      await reopened.unmount();
    }

  console.log('\n--- R3. Unread failures, acknowledgement and states ---');
  {
    const saved=rec({filename:'one-file.mp4'}),failed=unnamedFailure();
    const state={session:[saved,failed],history:[],local:{},jobs:[{id:'job-one',op:saved.id,filename:saved.filename,state:'complete',received:2048,total:2048},{id:'job-failed',op:failed.id,filename:'',state:'failed',received:0,error:'NO_MEDIA'}]};
    const p=await page('full',state,{hash:'#downloads'});
    assert(p.qa('[data-job]').length===2 && p.rows().length===2 && !p.text().includes('Результаты сохранения') && !p.q('[data-slot="results"]'),'manager-unified-1: one card per job, no separate results list or heading');
    const card=p.q('[data-job="job-one"]');
    assert(card.querySelector('[data-slot="name"]').textContent===saved.filename && /1,0\u00a0КБ/.test(card.querySelector('[data-slot="meta"]').textContent) && !card.textContent.includes('2.0 KB / 2.0 KB'),'manager-unified-2: one card holds the name and the one-line result with its measured size; a finished transfer repeats no byte counter');
    assert(!card.querySelector('button button'),'manager-unified-3: action buttons are siblings of the details trigger');
    assert(card.querySelector('svg.lucide-trash-2') && card.querySelector('[data-slot="row-details-toggle"] svg.lucide-info'),'manager-row-flat: completed row has immediate trash and a media information icon');
    assert(!card.querySelector('[data-slot="tooltip-trigger"]'),'manager-row-hover: no duplicate filename tooltip');
    await p.report(p.q('[data-job="job-failed"]'));
    assert(p.q('[data-slot="file-info-report"] [data-slot="report"]'),'manager-unified-5: failed download retains the copyable report');
    await p.click(card.querySelector('button[aria-label="Удалить запись и временный файл"]'));
    assert(!p.q('[data-job="job-one"]') && !state.session.some(r=>r.id===saved.id) && state.session.some(r=>r.id===failed.id),'manager-unified-6: removing a card clears only its diagnostic record, without resurrecting a duplicate');
    await p.unmount();
    const deep=await page('full',{session:[saved],history:[],local:{},jobs:[]},{search:`?op=${saved.id}`});
    assert(deep.rows().length===1 && deep.rows()[0].querySelector('button[aria-expanded="true"]') && !deep.q('button[aria-label="Удалить запись и временный файл"]'),'manager-unified-7: an old notification deep link still opens retained details without a fabricated queue action');
    await deep.unmount();
    const focusedRecord=rec({filename:'focused-clear.png'}),focusedState={session:[focusedRecord],history:[],local:{},jobs:[{id:'job-focus',op:focusedRecord.id,state:'complete',filename:'focused-clear.png',received:10,total:10}]};
    const clearing=await page('full',focusedState,{hash:'#downloads',search:`?op=${focusedRecord.id}`});
    const clear=clearing.q('button[aria-label="Очистить завершённые записи, оставив файлы и статистику"]');
    await clearing.click(clear);
    await clearing.click(clearing.q('[data-slot="queue-clear-confirm"]'));
    assert(!clearing.rows().length && !clearing.qa('[data-job]').length,'manager-clear-focus-stale: successful bulk removal cannot reconstruct a deep-linked card from the independent old feedback snapshot');
    await clearing.unmount();
  }
  {
    const fail = unnamedFailure();
    const interrupted = rec({ state: 'interrupted', filename: 'part.webm', filenameKind: 'intended', output: { type: 'video', ext: '.webm', evidence: 'filename_hint' }, failure: failure('download', 'download_interrupted', { downloadError: 'NETWORK_FAILED' }) });
    const state = { session: [rec(), fail, interrupted, rec({ state: 'cancelled', output: {}, failure: failure('save', 'cancelled') }), rec({ state: 'saving', filename: 'now.jpg', filenameKind: 'intended', output: {} })], history: [], local: { historyEnabled: true } };
    const p = await page('full', state, {hash:'#downloads'});
    const kinds = p.rows().map((r) => r.getAttribute('data-state-kind'));
    assert(kinds.join() === 'saving,cancelled,interrupted,failed,complete' || kinds.length === 5, 'R3a: every state has its row');
    assert(p.rows().filter((r) => r.getAttribute('data-unread') === 'true').length === 2 && p.qa('[data-slot="result-item"] .bg-destructive, [data-slot="badge"]').length >= 2, 'R3b: the two unread failures are marked "новое"');
    assert(p.calls.messages.filter((m) => m === 'FEEDBACK_MARK_SEEN').length === 1, 'R3c: viewing the visible list acknowledges the failures once');
    assert(p.qa('[data-slot="result-item"] svg').every((s) => s.getAttribute('aria-hidden') === 'true'), 'R3d: state icons are decorative; the state is in the text');
    const pend = p.rows()[0];
    assert(/Сохранение/.test(pend.textContent) && p.qa('svg.animate-spin', pend).length === 1 && p.qa('svg.animate-spin', pend)[0].getAttribute('class').includes('motion-reduce:animate-none'), 'R3e: a pending result shows a spinner that stops under reduced motion');
    await p.report(p.rows()[3]); // explicitly open the unnamed failure report
    const report = p.q('[data-slot="report"]');
    assert(report && /один раз попытаться возобновить/.test(report.textContent) && /не отправляется автоматически/.test(report.textContent), 'R3f: a failed result shows the bounded native resume and the no-submission promise');
    const preview = p.q('textarea[aria-label="Предпросмотр отчёта"]');
    assert(preview && preview.readOnly && preview.value.startsWith('MediaLatch bug report') && /browser: Chromium 126/.test(preview.value), 'R3g: the report preview is read-only and carries the browser only when reliable');
    await p.unmount();
  }

  // =================================================================================================
  console.log('\n--- R4. Report: notes, clipboard success and failure ---');
  {
    const texts = [];
    let denyClipboard = false;
    const clipboard = { writeText: async (t) => { if (denyClipboard) throw new Error('DENIED'); texts.push(t); } };
    const state = { session: [unnamedFailure()], history: [], local: { historyEnabled: true } };
    const p = await page('full', state, {hash:'#downloads', clipboard});
    await p.report(p.rows()[0]);
    const notes = p.q('textarea[aria-label="Что вы делали (необязательно)"]');
    const preview = p.q('textarea[aria-label="Предпросмотр отчёта"]');
    assert(notes.getAttribute('maxlength') === String(FB.LIMITS.notes) && notes.getAttribute('placeholder') === 'Что вы делали (необязательно)', 'R4a: the notes field is bounded and labelled');
    await p.type(notes, 'save fails <b>bold</b> https://x.test/?token=NOTE123');
    assert(/user_notes: save fails/.test(preview.value) && !/NOTE123|https?:/.test(preview.value), 'R4b: notes update the preview and are redacted');
    const copy = p.byText('button', /Копировать отчёт/);
    const status = p.q('[data-slot="report"] [role="status"]');
    assert(!/скопирован/.test(status.textContent), 'R4c: nothing is claimed before the copy');
    await p.click(copy);
    assert(texts.length === 1 && texts[0] === preview.value && /Отчёт скопирован в буфер обмена/.test(status.textContent), 'R4d: success is shown only after the clipboard write resolved, with exactly the previewed text');
    denyClipboard = true;
    await p.click(copy);
    assert(texts.length === 1 && !/Отчёт скопирован/.test(status.textContent) && /Не удалось скопировать отчёт/.test(status.textContent), 'R4e: a clipboard failure is reported truthfully');
    assert(p.doc.activeElement === preview && preview.selectionStart === 0 && preview.selectionEnd === preview.value.length, 'R4f: the report text is focused and selected for a manual copy');
    await p.unmount();
  }

  // =================================================================================================
  console.log('\n--- R5. Full page: tabs, deep links, keyboard ---');
  {
    const failedOne = unnamedFailure();
    const state = { session: [rec({ filename: 'ok-before.jpg' }), failedOne], history: [], local: {} };
    const p = await page('full', state, { hash: '#embed', prepareWindow:win=>{win.matchMedia=()=>({matches:false,addEventListener(){},removeEventListener(){}})} });
    const tabs = p.tabs();
    assert(tabs.length === 8 && tabs.map((t) => t.getAttribute('data-section')==='downloads'?'Загрузки':t.textContent.trim()).join('|') === 'Обзор и статистика|Загрузки|Публикации|Сохранение и хранилища|Превью ссылок|Уведомления|Обновления|Отладка' && p.q('[role="tablist"]'), 'R5a: eight sidebar entries (Storage shares Saving) in a tab list with the requested names');
    const sel = () => tabs.filter((t) => t.getAttribute('aria-selected') === 'true').map((t) => t.textContent.trim());
    const shown = () => p.qa('[role="tabpanel"]').filter((x) => !x.hidden && !x.hasAttribute('hidden')).map((x) => x.id || x.getAttribute('aria-labelledby'));
    assert(sel().join() === 'Превью ссылок' && p.qa('[role="tabpanel"]').length === 10 && shown().length === 1, 'R5b: the URL hash selects the section; exactly one panel is displayed');
    assert(p.qa('[role="tabpanel"]').every((panel) => panel.getAttribute('aria-label') || panel.getAttribute('aria-labelledby') && p.doc.getElementById(panel.getAttribute('aria-labelledby'))), 'R5c: every panel is labelled by its tab');
    const tablist = p.q('[role="tablist"]');
    await p.U.act(async()=>tablist.focus());
    await p.settle(4);
    assert(tablist.getAttribute('tabindex') === '0' && p.doc.activeElement === tabs.find(t=>t.dataset.section==='embed') && tabs.filter((t) => t.getAttribute('tabindex') === '0').length === 1 && tabs.find(t=>t.dataset.section==='embed').getAttribute('tabindex') === '0', 'R5d: the tab list is one tab stop and hands focus to the selected tab (roving focus)');
    assert(p.q('#settingsSaveBar') !== null, 'R5e: the settings save bar is visible for Embed');
    await p.mousedown(tabs.find(t=>t.dataset.section==='history'));
    assert(sel().join() === 'Обзор и статистика' && !p.q('#settingsSaveBar') && p.win.location.hash === '#history', 'R5f: choosing a tab shows its panel, hides the save bar and updates the hash');
    await p.mousedown(tabs.find(t=>t.dataset.section==='notifications'));
    assert(!p.q('#settingsSaveBar'), 'R5g: no save bar for Notifications (its preference applies immediately)');
    await p.mousedown(tabs.find(t=>t.dataset.section==='saving'));
    assert(p.q('#settingsSaveBar'), 'R5h: the save bar is visible for Saving');
    await p.U.act(async()=>tabs.find(t=>t.dataset.section==='downloads').focus());
    await p.mousedown(tabs.find(t=>t.dataset.section==='downloads'));
    await p.key(tabs.find(t=>t.dataset.section==='downloads'), 'ArrowRight');
    assert(sel().join() === 'Публикации' && p.doc.activeElement === tabs.find(t=>t.dataset.section==='posting'), 'R5i: ArrowRight moves focus and selection to the next tab');
    await p.key(tabs.find(t=>t.dataset.section==='posting'), 'ArrowLeft');
    await p.key(p.doc.activeElement, 'ArrowLeft');
    await p.key(p.doc.activeElement, 'ArrowLeft');
    assert(sel().join() === 'Отладка' && p.doc.activeElement === tabs.find(t=>t.dataset.section==='debug'), 'R5j: ArrowLeft wraps through Overview to Debug with focus');
    await p.key(p.doc.activeElement, 'Home');
    assert(sel().join() === 'Обзор и статистика', 'R5k: Home selects Overview first');
    await p.key(p.doc.activeElement, 'End');
    assert(sel().join() === 'Отладка' && p.doc.activeElement === tabs.find(t=>t.dataset.section==='debug'), 'R5l: End selects Debug last with focus');
    await p.changeHash('#notifications');
    assert(sel().join() === 'Уведомления', 'R5m: a hash change switches the section');
    await p.changeHash('#nonsense');
    assert(sel().join() === 'Обзор и статистика', 'R5n: an invalid hash falls back to the default section');
    const headerHeight = () => p.doc.documentElement.style.getPropertyValue('--app-header-height');
    assert(!p.q('[data-slot="app-header"]').contains(p.q('[role="tablist"]')) && p.q('[data-slot="app-sidebar"]').contains(p.q('[role="tablist"]')) && p.q('[data-slot="main"]').contains(p.q('[data-slot="app-sidebar"]')) && headerHeight() === '0px', 'ui131-nav: the section list lives in the left sidebar inside main, not in the command header, which alone is measured (jsdom measures 0 px)');
    await p.unmount(() => assert(headerHeight() === '', 'remake130-header-cleanup: unmounting removes the header clearance from the root style'));

    const deep = await page('full', { session: [rec({ filename: 'a.jpg' }), failedOne], history: [], local: {} }, { hash: '#embed', search: '?op=' + encodeURIComponent(failedOne.id) });
    const open = deep.rows().filter((r) => r.querySelector('[data-slot="row-details-toggle"]')?.getAttribute('aria-expanded') === 'true');
    assert(deep.tabs().find((t) => t.getAttribute('aria-selected') === 'true').textContent.includes('Загрузки') && open.length === 1 && /Не удалось определить медиа/.test(open[0].textContent) && deep.scrolled.includes('result-item'), 'R5o: ?op= opens the history section, expands exactly that operation and scrolls to it');
    assert(!deep.q('input[type="checkbox"]#notifyHistoryDup') && deep.qa('[data-slot="results-section"] [role="switch"]').length === 0, 'R5p: the results list does not duplicate the notification preference');
    await deep.unmount();
  }

  // =================================================================================================
  console.log('\n--- R6. Full page: only displayed Downloads acknowledges failures ---');
  {
    const state={session:[rec({filename:'ok-before.jpg'}),unnamedFailure()],history:[],local:{}};
    const p=await page('full',state,{hash:'#saving'}),seen=()=>p.calls.messages.filter(m=>m==='FEEDBACK_MARK_SEEN').length;
    const tab=name=>p.tabs().find(t=>t.getAttribute('data-section')===name);
    assert(p.rows().length===0 && seen()===0,'R6a: unvisited Downloads is not mounted and does not acknowledge failures');
    await p.mousedown(tab('history'));await p.settle(6);
    assert(seen()===0,'R6b-overview: opening Overview does not acknowledge hidden full-manager failures');
    await p.mousedown(tab('downloads'));await p.settle(6);
    assert(seen()===1,'R6b: opening actual Downloads acknowledges displayed failures exactly once');
    await p.mousedown(tab('saving'));await p.mousedown(tab('downloads'));await p.settle(4);
    assert(seen()===1,'R6c: switching away and back does not acknowledge again');await p.unmount();
  }

  // =================================================================================================
  console.log('\n--- R7. Full page: Saving, Notifications and Embed ---');
  {
    const state = { session: [], history: [], local: { askEveryTime: true, notifySuccess: false, historyEnabled: true, unrelatedKey: 'keep-me' } };
    const p = await page('full', state, { hash: '#saving' });
    const input = p.q('#subfolderInput');
    const useDownloads = p.qa('button').find(b=>b.textContent.includes('Использовать') && b.textContent.includes('Загрузки'));
    await p.click(p.q('[aria-labelledby="destinationLabel"] [data-slot="embed-help"]'));
    assert(useDownloads?.getAttribute('aria-pressed') === 'true' && p.text().includes('системных папок') && p.text().includes('расположение загрузок'), 'saving133: Downloads retains explicit selection and truthful system-folder guidance in its accessible help');
    await p.key(p.q('[aria-labelledby="destinationLabel"] [data-slot="embed-help"]'),'Escape');
    const label = p.q('label[for="subfolderInput"]');
    assert(label && /^Подпапка$/.test(label.textContent) && input.value === 'SavedImages' && input.getAttribute('aria-describedby') === 'folderPreviewHint', 'R7a: the folder field is labelled, loaded with the default and linked to its example path');
    const preset = p.q('#folderPreset');
    assert(preset.getAttribute('role')==='combobox' && preset.getAttribute('aria-labelledby')==='folderPresetLabel folderPresetValue' && p.q('#folderPresetValue').textContent==='В одну папку (по умолчанию)' && p.q('[data-token="author"][data-slot="folder-token"]').getAttribute('aria-pressed')==='true', 'R7b: folder organization is a labelled preset selector with the legacy default selected');
    assert(p.q('#folderPreviewPath').textContent === 'Загрузки/SavedImages/photo.jpg', 'R7c: the example path follows the settings');
    await p.click(preset);await p.key(p.qa('[role="option"]')[1],'Enter');
    assert(p.settings.store.getState().folderOrganizationMode==='by_site_and_type' && p.q('#folderPreviewPath').textContent === 'Загрузки/SavedImages/x/Image/photo.jpg' && p.calls.localSets.length === 0, 'R7d: choosing a mode updates the example and writes nothing yet');
    assert(!p.q('#askEveryTimeCheckbox') && !/Всегда спрашивать, куда сохранять/.test(p.text()), 'R7e: the removed Save As control is absent even with legacy askEveryTime=true');
    await p.type(input, '  My/Pics  ');
    await p.click(p.q('#saveButton'));
    const saved = p.calls.localSets[p.calls.localSets.length - 1];
    assert(p.calls.localSets.length === 1 && saved.subfolder === 'My/Pics' && saved.folderOrganizationMode === 'by_site_and_type' && !('saveDirectoryId' in saved) && ['x', 'reddit', 'pixiv', 'vk', 'redgifs', 'instagram', 'tiktok'].every((id) => !((id + 'AuthorFolders') in saved)) && !('askEveryTime' in saved) && Object.keys(saved).sort().join() === 'folderOrganizationMode,savingProfileGoogleDrive,savingProfileMega,savingProfileTelegram,savingProfileYandexDisk,subfolder' && saved.savingProfileGoogleDrive.subfolder === 'SavedImages' && saved.savingProfileGoogleDrive.folderOrganizationMode === 'single' && saved.savingProfileYandexDisk.subfolder === 'SavedImages', 'R7g: explicit Save writes only the changed Saving keys (folder and mode), sanitized; the cloud profiles are seeded with the pre-edit PC policy so the PC edit does not change them');
    assert(state.local.notifySuccess === false && state.local.historyEnabled === true && state.local.unrelatedKey === 'keep-me', 'R7h: other preferences are untouched');
    assert(/Настройки сохранены/.test(p.q('[data-slot="action-announcer"]').textContent) && p.q('#statusMessage').getAttribute('aria-live') === 'off' && p.q('#statusMessage').getAttribute('data-type') === 'success', 'R7i: the result is announced once in the notification live region');
    await p.type(input, 'x'.repeat(300));
    await p.click(p.q('#saveButton'));
    assert(p.calls.localSets.length === 1 && /Слишком|максимум/.test(p.q('#statusMessage').textContent) && p.q('#statusMessage').getAttribute('data-type') === 'error' && p.q('#folderPreviewPath').getAttribute('data-error') === 'true', 'R7j: an invalid root is rejected with a message and nothing is written');
    assert(messageCount(p,p.q('#statusMessage').textContent)===1,'R7j: Save and the preview share one invalid-root message');
    await p.mousedown(p.tabs().find(t=>t.dataset.section==='embed')); await p.mousedown(p.tabs().find(t=>t.dataset.section==='saving'));
    assert(p.q('#subfolderInput').value === 'x'.repeat(300), 'R7k: unsaved edits survive switching sections');
    state.failSet = true;
    await p.type(p.q('#subfolderInput'), 'ok');
    await p.click(p.q('#saveButton'));
    assert(/Не удалось сохранить настройки/.test(p.q('#statusMessage').textContent) && !p.q('#saveButton').disabled, 'R7l: a storage failure is reported and the button is released');
    state.failSet = false;

    const authorChips=()=>p.qa('[data-slot="author-chip"]');
    assert(authorChips().length===8 && p.q('[role="group"][aria-labelledby="authorFoldersLabel"]') && authorChips().every(c=>c.tagName==='BUTTON' && c.getAttribute('aria-pressed')==='false' && !c.disabled),'R7author1: author folders are eight labelled toggle buttons in one group');
    const writes=p.calls.localSets.length;
    await p.click(p.q('[data-service="xAuthorFolders"]'));
    assert(p.calls.localSets.length===writes && p.q('[data-service="xAuthorFolders"]').getAttribute('aria-pressed')==='true' && p.q('#folderPreviewPath').textContent.includes('x/username/Image/'),'R7author2: author choice is a draft reflected in the preview');
    await p.click(p.q('#saveButton'));assert(state.local.xAuthorFolders===true,'R7author3: explicit Save persists author choice');

    // notifications
    await p.mousedown(p.tabs().find(t=>t.dataset.section==='notifications'));
    const sw = p.q('#notifySuccessSectionSwitch');
    assert(sw.getAttribute('role') === 'switch' && sw.getAttribute('aria-checked') === 'false' && p.q('label[for="notifySuccessSectionSwitch"]') && !p.q('#settingsSaveBar'), 'R7m: the notification preference is a labelled switch reflecting the stored value, with no save bar');
    assert(/Ошибки остаются в менеджере загрузок/.test(p.text()) && /Применяется сразу/.test(p.text()), 'R7n: the explanations are present');
    const before = p.calls.localSets.length;
    await p.click(sw);
    assert(sw.getAttribute('aria-checked') === 'true' && p.calls.localSets.length === before + 1 && JSON.stringify(p.calls.localSets[before]) === JSON.stringify({ notifySuccess: true }), 'R7o: the switch writes only notifySuccess, at once');
    state.failSet = true;
    await p.click(sw);
    assert(sw.getAttribute('aria-checked') === 'true' && /Не удалось сохранить настройку уведомлений/.test(p.q('[role="alert"]').textContent), 'R7p: a storage failure reverts the switch and says so');
    state.failSet = false;

    // embed
    await p.mousedown(p.tabs().find(t=>t.dataset.section==='embed'));
    const ids = ['xShareHostSelect', 'youtubeWatchShareHostSelect', 'igShareHostSelect', 'youtubeShareHostSelect', 'ttShareHostSelect'];
    assert(ids.every((id) => { const t = p.q(`#${id}`); return t && t.getAttribute('role') === 'combobox' && p.q(`[data-slot="embed-label"][id="${id}-label"]`) && t.getAttribute("aria-labelledby")===`${id}-label ${id}-value`; }), 'R7q: the five share-host choices are labelled comboboxes');
    assert(ids.map((id) => p.q(`#${id}`).textContent).join('|') === 'fixupx.com|yfxtube.com|oginstagram.com|koutube.com|tnktok.com', 'R7r: missing preferences select platform and per-format defaults');
    // the help is a floating Radix bubble (portal): nothing in the grid is a disclosure any more
    const helps = p.qa('[data-slot="embed"] button[data-slot="embed-help"]');
    const bubbles = () => p.qa('[data-slot="tooltip-content"]');
    const focusHelp = async (el) => { await p.U.act(async () => { el.focus(); await sleep(0); }); await p.settle(3); };
    assert(helps.length === 1 && p.q('[data-slot="embed"] [data-slot="section-header"]').contains(helps[0]) && helps[0].getAttribute('aria-label').includes(p.q('[data-slot="embed"] h2').textContent) && !helps[0].hasAttribute('aria-expanded') && !p.q('[data-slot="embed"] [data-slot="collapsible-trigger"]') && bubbles().length === 0 && /Копировать ссылку/.test(p.q('[data-slot="embed"]').textContent) && /сторонним сервисам/.test(p.q('[data-slot="embed"]').textContent) && p.q('#settingsSaveBar') && !p.q('#saveButton') && p.q('[data-slot="save-action"]').classList.contains('sr-only'), 'R7s: one labelled help icon beside the title (no per-card help row), no bubble until asked; the third-party note stays without an idle Save footer');
    await focusHelp(helps[0]);
    assert(bubbles().length === 1 && !p.q('[data-slot="embed"] [data-slot="tooltip-content"]') && bubbles()[0].textContent.includes('cunnyx.com') && bubbles()[0].textContent.includes('kkclip.com') && /не скачивает MP4/.test(bubbles()[0].textContent) && /Shorts/.test(bubbles()[0].textContent) && /youtube\.com/.test(bubbles()[0].textContent) && bubbles()[0].getAttribute('role') === 'tooltip' && helps[0].getAttribute('aria-describedby') === bubbles()[0].id && p.q('#xShareHostSelect').getAttribute('aria-describedby')==='xShareHostSelect-desc' && !!p.q('#xShareHostSelect-desc')?.textContent && !p.q('[id$="ShareHostSelectHint"]'), 'R7s1: keyboard focus opens one bubble outside the grid that explains every service (X, Instagram, TikTok, YouTube videos and Shorts) and describes the help button, no dangling select description');
    await p.key(helps[0], 'Escape');
    assert(bubbles().length === 0 && !helps[0].hasAttribute('aria-describedby') && p.doc.activeElement === helps[0], 'R7s3: Escape dismisses the bubble, keeps focus on the icon and leaves no dangling description');
    await p.click(helps[0]);
    assert(bubbles().length === 1 && /не скачивает MP4/.test(bubbles()[0].textContent), 'R7s4: Enter/Space (a click without a pointer) reopens a dismissed bubble');
    await p.click(helps[0]);
    assert(bubbles().length === 0 && !helps[0].hasAttribute('aria-describedby'), 'R7s5: the same key closes it again');
    await p.U.act(async () => { helps[0].blur(); await sleep(0); }); await p.settle(3);
    const cards = p.qa('[data-slot="embed-card"]');
    assert(cards.length === 12 && cards.every(c => c.querySelectorAll('[role="combobox"]').length===1 && c.querySelector('[data-slot="embed-icon"][aria-hidden="true"]')) && p.q('#youtubeWatchShareHostSelect-label').textContent === 'Видео YouTube' && p.q('#youtubeShareHostSelect-label').textContent === 'YouTube Shorts', 'R7s6: twelve compact labelled rows keep independent YouTube video and Shorts choices');
    assert(p.qa('[data-slot="embed-note"]').length === 1 && !/Auto-saved/.test(p.q('[data-slot="embed"]').textContent), 'R7s6b: one service notice and no automatic-save claim');
    const beforeEmbedChange = p.calls.localSets.length;
    await p.key(p.q('#xShareHostSelect'), 'Enter');
    await p.settle(6);
    const options = p.qa('[role="option"]');
    assert(options.length === 10 && options.slice(0,3).map((o) => o.textContent).join('|') === 'fixupx.com (по умолчанию)|x.com (оригинал)|cunnyx.com (резерв)', 'R7t: preview default first, optional original and backup remain available');
    await p.key(options[1], 'Enter');
    await p.settle(6);
    assert(p.q('#xShareHostSelect').textContent === 'x.com', 'R7u: the original is an explicit selectable option');
    assert(p.calls.localSets.length === beforeEmbedChange && p.q('#settingsSaveBar').getAttribute('data-state') === 'dirty', 'R7u1: selecting a service stays a draft until explicit Save');
    state.failSet = false;
    await p.click(p.q('#saveButton'));
    assert(p.calls.localSets[p.calls.localSets.length - 1].xShareHost === 'x.com' && !('igShareHost' in p.calls.localSets[p.calls.localSets.length - 1]), 'R7v: original choice saves alone, without rewriting the other preview defaults');
    await p.key(p.q('#youtubeWatchShareHostSelect'), 'Enter'); await p.settle(6);
    const videoOptions = p.qa('[role="option"]');
    assert(videoOptions.length === 3 && videoOptions[0].textContent === 'yfxtube.com (по умолчанию)', 'R7yt1: ordinary videos recommend FxYouTube');
    await p.key(videoOptions[1], 'Enter'); await p.settle(6);
    assert(p.q('#youtubeWatchShareHostSelect').textContent === 'youtube.com' && p.q('#youtubeShareHostSelect').textContent === 'koutube.com' && state.local.youtubeWatchShareHost === undefined, 'R7yt2: changing Videos is a draft and leaves Shorts on Koutube');
    state.failSet = true; await p.click(p.q('#saveButton'));
    assert(state.local.youtubeWatchShareHost === undefined && p.q('#statusMessage').getAttribute('data-type') === 'error' && p.q('#youtubeWatchShareHostSelect').textContent === 'youtube.com', 'R7yt3: failed Save retains the video draft and visible error');
    state.failSet = false; await p.click(p.q('#saveButton'));
    assert(state.local.youtubeWatchShareHost === 'youtube.com' && !('youtubeShareHost' in p.calls.localSets.at(-1)), 'R7yt4: explicit Save persists the video choice without rewriting Shorts');
    await p.unmount();
  }

  // =================================================================================================
  console.log('\n--- R8. Clean all-time statistics ---');
  {
    const ok = rec({ output: { type:'pic', ext:'.jpg', evidence:'verified_mime', mime:'image/jpeg', sizeBytes:2048, sizeKind:'measured' } });
    const state = { session: [], history:[ok,unnamedFailure()], local:{historyEnabled:true} };
    const p = await page('full',state);
    const value = k => p.q('[data-stat="'+k+'"] [data-slot="value"]')?.textContent;
    assert(p.q('[data-slot="stat-tiles"]') && p.q('[data-slot="size-text"]') && p.q('[data-slot="scope-note"]') && p.q('[data-slot="top-sites"] [data-slot="platform-details-toggle"]') && /Всего сохранено\s*1/.test(p.q('[data-highlight="saved"]').textContent),'R8a0: the overview shows four cards preserving video and GIF measures; detailed outcomes and evidence are always visible (no outer disclosure, no collapsible-trigger button)');

    assert(value('total') === '2' && value('success') === '1' && value('failed') === '1','R8a: aggregate outcome tiles');
    assert(!p.q('[data-slot="history"]') && p.q('[data-slot="overview-queue"]').closest('[role="tabpanel"]').hidden === false && /без ограничения/.test(p.q('[data-slot="scope-note"]').textContent),'R8b: clean Statistics; download results live in another section');
    assert(/Известный суммарный размер: 2,0\u00a0КБ\./.test(p.q('[data-slot="size-text"]').textContent) && !/не менее/.test(p.q('[data-slot="size-text"]').textContent),'R8c: measured-size evidence retained without false partial wording at 100% coverage');
    const sw=p.q('#statisticsEnabled');
    assert(sw && p.q('label[for="statisticsEnabled"]'),'R8d: labelled recording switch');
    await p.click(sw); assert(state.local.historyEnabled === false && value('total')==='2','R8e: turning recording off retains totals');
    state.failSet=true; await p.click(sw); assert(sw.getAttribute('aria-checked')==='false' && /Не удалось сохранить настройку учёта/.test(p.text()),'R8f: failed preference write is truthful');
    await p.U.act(async()=>{p.win.location.hash='#storage'});await p.settle();
    state.failSet=false;state.failClear=true;await p.click(p.q('[data-slot="statistics-clear"]'));await p.click(p.q('[data-slot="statistics-clear-confirm"]'));assert(value('total')==='2' && /итоги сохранены/.test(p.text()),'R8g: failed clear retains totals');
    state.failClear=false;await p.click(p.q('[data-slot="statistics-clear"]'));await p.click(p.q('[data-slot="statistics-clear-confirm"]'));assert(p.q('[data-slot="stats-message"]') && /Статистика очищена/.test(p.text()),'R8h: successful durable clear');
    await p.unmount();
  }

  // =================================================================================================
  console.log('\n--- R8b. Statistics by site: one labelled selector, the same counters, a global clear ---');
  for (const lang of ['en', 'ru']) {
    const T = lang === 'en'
      ? { site: 'Site', all: 'All sites', legacy: 'Earlier records / site unknown', empty: 'No recorded operations yet.', emptySite: 'No recorded operations for this site yet.', cleared: 'Statistics cleared for all sites.', clear: /Clear statistics for all sites/, load: 'Could not load statistics.', total: 'Operations' }
      : { site: 'Сайт', all: 'Все сайты', legacy: 'Прежние записи без сайта', empty: 'Учтённых операций пока нет.', emptySite: 'Для этого сайта учтённых операций пока нет.', cleared: 'Статистика очищена для всех сайтов.', clear: /Очистить статистику всех сайтов/, load: 'Не удалось загрузить статистику.', total: 'Операций' };
    const history = [rec({ site: 'reddit' }), rec({ site: 'reddit' }), rec({ site: 'x', state: 'failed', failure: failure('download', 'network') }), rec({ site: 'example.com' }), rec({ site: '' })];
    const state = { session: [], history, local: { historyEnabled: true, uiLanguage: lang } };
    const p = await page('full', state);

    const value = (k) => p.q('[data-stat="' + k + '"] [data-slot="value"]')?.textContent;
    const trigger = () => p.q('#statisticsSite');
    const choose = async (name) => { await p.key(trigger(), 'Enter'); const o = p.qa('[role="option"]').find((n) => n.textContent.trim() === name); await p.key(o, 'Enter'); await p.settle(); };
    const refresh = async () => { await emitPostChange(p,{action:'STATISTICS_CHANGED'}); await p.settle(6); };
    assert(p.q('label[for="statisticsSite"]')?.textContent === T.site && trigger().getAttribute('role') === 'combobox' && trigger().textContent === T.all && value('total') === '5', `R8b-a ${lang}: a labelled selector starts on All sites with the overall figures`);
    await p.key(trigger(), 'Enter');
    const options = p.qa('[role="option"]').map((n) => n.textContent.trim());
    assert(options.length === 5 && options[0] === T.all && options.at(-1) === T.legacy && options.includes('Reddit') && options.includes('X') && !options.includes('Pixiv') && !options.includes('Danbooru'), `R8b-b ${lang}: only populated services plus All sites are offered (${options.join('|')})`);
    await p.key(p.qa('[role="option"]').find((n) => n.textContent.trim() === 'Reddit'), 'Enter'); await p.settle();
    assert(trigger().textContent === 'Reddit' && value('total') === '2' && value('success') === '2' && value('failed') === '0', `R8b-c ${lang}: choosing a site shows that site's counters`);
    state.history = history.concat([rec({ site: 'danbooru' }), rec({ site: 'gelbooru', state: 'failed', failure: failure('download', 'network') }), rec({ site: 'pixiv' }), rec({ site: 'pinterest' })]); await refresh();
    const booru = lang === 'en' ? 'Booru' : 'Booru-сайты';
    await p.key(trigger(), 'Enter');
    const populated = p.qa('[role="option"]').map(n => n.textContent.trim());
    assert(populated.length === 8 && populated.includes(booru) && populated.includes('Pixiv') && populated.includes('Pinterest') && !populated.includes('Danbooru') && !populated.includes('Gelbooru') && !populated.some(opt => opt.startsWith('statistics.site.')), `R8b-e ${lang}: new recorded services appear; Pinterest is localized and multiple boards use one Booru choice`);
    await p.key(p.qa('[role="option"]').find(n => n.textContent.trim() === booru), 'Enter'); await p.settle();
    assert(value('total') === '2' && value('success') === '1' && value('failed') === '1', `R8b-e2 ${lang}: Booru sums successful and failed operations`);
    state.history = history; await refresh();
    assert(trigger().textContent === booru && p.q('[data-slot="stats-message"]')?.textContent === T.emptySite, `R8b-e3 ${lang}: the selected view stays visible if its counters become empty`);
    await choose('X'); assert(value('total') === '1' && value('failed') === '1', `R8b-f ${lang}: a second site has its own counters`);
    await choose(T.legacy); assert(value('total') === '1', `R8b-g ${lang}: legacy / unattributed is its own view`);
    await choose('Reddit');
    state.history = history.concat([rec({ site: 'reddit' })]); await refresh();
    assert(trigger().textContent === 'Reddit' && value('total') === '3', `R8b-h ${lang}: a refresh keeps the selected site and updates its figures`);
    state.failStats = true; state.history = history; await refresh();
    assert(trigger().textContent === 'Reddit' && value('total') === '3' && p.text().includes(T.load), `R8b-i ${lang}: a failed refresh keeps the selection and the last good figures and says so`);
    state.failStats = false; await refresh();
    assert(trigger().textContent === 'Reddit' && value('total') === '2' && !p.text().includes(T.load), `R8b-j ${lang}: recovery restores the figures under the same selection`);
    state.noSites = true; await refresh();
    assert(!p.q('[data-stat="total"]') && p.text().includes(T.load), `R8b-k ${lang}: a snapshot without the site buckets never shows the overall figures under a site label`);
    state.noSites = false; await refresh(); assert(trigger().textContent === 'Reddit' && value('total') === '2', `R8b-k2 ${lang}: the selection is still there when the buckets return`);
    if (lang === 'en') { await p.U.act(async () => { await p.language.setLanguage('ru'); }); await p.settle(); assert(trigger().textContent === 'Reddit' && p.q('label[for="statisticsSite"]').textContent === 'Сайт' && value('total') === '2', 'R8b-l: a language change keeps the selection and the figures'); await p.U.act(async () => { await p.language.setLanguage('en'); }); await p.settle(); }
    await p.U.act(async()=>{p.win.location.hash='#storage'});await p.settle();
    assert(p.q('[data-backup="statistics"] [data-slot="statistics-clear"]')?.getAttribute('aria-label').match(T.clear) && p.q('[data-slot="statistics-clear"]').title.match(T.clear), `R8b-d ${lang}: Clear statistics sits inside the Statistics row and names all sites in Local data`);
    state.failClear = true; await p.click(p.q('[data-slot="statistics-clear"]'));await p.click(p.q('[data-slot="statistics-clear-confirm"]'));
    assert(trigger().textContent === 'Reddit' && value('total') === '2', `R8b-m ${lang}: a failed clear is reported and nothing is zeroed`);
    state.failClear = false; await p.click(p.q('[data-slot="statistics-clear"]'));await p.click(p.q('[data-slot="statistics-clear-confirm"]'));
    assert(trigger().textContent === 'Reddit' && p.q('[data-slot="stats-message"]')?.textContent === T.emptySite && p.text().includes(T.cleared) && state.history.length === 0, `R8b-n ${lang}: clear is global, keeps the view and says all sites were cleared`);
    await p.U.act(async()=>{p.win.location.hash='#history'});await p.settle();
    await choose(T.all); assert(p.q('[data-slot="stats-message"]')?.textContent === T.empty, `R8b-o ${lang}: All sites is empty as well: every bucket was cleared`);
    await p.key(trigger(), 'Enter'); assert(p.qa('[role="option"]').length === 1, `R8b-o2 ${lang}: empty services disappear once All sites is selected`); await p.key(p.qa('[role="option"]')[0], 'Enter');
    assert(!/example|picture-|cdn\./.test(p.q('[data-slot="statistics"]').textContent), `R8b-p ${lang}: the page shows no host or file name`);
    await p.unmount();
  }

  // =================================================================================================
  console.log('\n--- R9. Long names, accessibility of names and identifiers ---');
  {
    const long = rec({ filename: `${'очень-длинное-имя-'.repeat(20)}.png`, site: 'a-very-long-subdomain.example-gallery-site.com' });
    const p = await page('full', { session: [long], history: [long], local: { historyEnabled: true } }, {hash:'#downloads'});
    const name = p.q('[data-slot="name"]');
    const fileName = name.querySelector('[data-slot="file-name"]');
    assert(name.textContent === long.filename && fileName.getAttribute('title') === long.filename && fileName.firstElementChild.className.includes('truncate') && fileName.lastElementChild.textContent.endsWith('.png') && !fileName.lastElementChild.className.includes('truncate') && name.className.includes('min-w-0'), 'R9a: a long file name stays one line with a middle ellipsis: complete text and title, the end and extension never clipped');
    assert(!name.closest('button') && p.q('[data-slot="row-details-toggle"]')?.parentElement===name.parentElement, 'R9b: every completed file has a labelled details icon beside its intact filename');
    const unnamed = (el) => { const label = el.getAttribute('aria-label') || (el.labels && Array.from(el.labels).map(l=>l.textContent).join(' ')) || (el.getAttribute('aria-labelledby') && p.doc.getElementById(el.getAttribute('aria-labelledby'))?.textContent) || (el.id && p.q(`label[for="${el.id}"]`)?.textContent) || el.textContent.trim() || el.getAttribute('placeholder') || ''; return label.trim() === ''; };
    const controls = p.qa('button, input, textarea, [role="switch"], [role="checkbox"], [role="radio"], [role="combobox"], [role="tab"], a[href]');
    assert(controls.length > 10 && controls.filter(unnamed).length === 0, `R9c: every control has an accessible name (${controls.length} checked)`);
    const ids = p.qa('[id]').map((n) => n.id);
    assert(new Set(ids).size === ids.length, 'R9d: element ids are unique');
    assert(p.qa('h1').length === 1 && p.qa('[role="tabpanel"][data-state="active"] h2').length === 1, 'R9e: one page heading and one heading in the active section; unvisited sections are lazy');
    await p.unmount();
  }

  // =================================================================================================
  console.log('\n--- R10. UX-06: an open page follows the tracker (completion, failure, cancellation) ---');
  {
    const emit = (state, area = 'session') => { for (const cb of (state.changeListeners || []).slice()) cb({ imageSaverFeedbackV1: { newValue: {} } }, area); for(const cb of (state.msgListeners || []).slice())cb({action:'DOWNLOADS_CHANGED'}); };
    const state = { session: [rec({ filename: 'first.jpg' })], history: [], local: { historyEnabled: true } };
    const p = await page('full', state, {hash:'#downloads'});
    const rows = () => p.rows().map((r) => ({ name: (r.querySelector('[data-slot="name"]') || r.querySelector('[data-slot="legacy"]')).textContent, kind: r.getAttribute('data-state-kind'), unread: r.getAttribute('data-unread') }));
    assert(rows().length === 1 && rows()[0].name === 'first.jpg', 'R10a: the popup opens with one result');
    assert((state.changeListeners || []).length >= 3, 'R10b: the full page retains independent language/theme/results subscriptions');

    state.session.push(rec({ state: 'saving', filename: 'moving.jpg', filenameKind: 'intended', output: {} }));
    emit(state);
    await p.settle(8);
    assert(rows().length === 2 && rows()[0].name === 'moving.jpg' && rows()[0].kind === 'saving' && p.qa('svg.animate-spin', p.rows()[0]).length === 1, 'R10c: a save that starts while the popup is open appears with its spinner');
    const movingRow = p.rows()[0], movingIcon = p.q('[data-slot="state-icon"]', movingRow), movingAction = p.q('button', movingRow);
    movingAction.focus();
    emit(state);
    await p.settle(8);
    assert(p.q('[data-slot="state-icon"]', movingRow) === movingIcon && p.doc.activeElement === movingAction, 'R10c-motion: an unchanged state does not restart its glyph or replace the focused action');
    const idx = state.session.length - 1;
    state.session[idx] = { ...state.session[idx], state: 'complete', updatedAt: Date.now() };
    emit(state);
    await p.settle(8);
    assert(rows()[0].kind === 'complete' && p.qa('svg.animate-spin', p.rows()[0]).length === 0 && /Сохранено/.test(p.rows()[0].textContent), 'R10d: the spinner turns into the completed state in the same row');
    assert(p.rows()[0] === movingRow && p.q('[data-slot="state-icon"]', movingRow) !== movingIcon && p.doc.activeElement === movingAction, 'R10d-motion: completion replaces only the glyph and retains focus on the persistent details icon');
    state.session.push(unnamedFailure());
    const ackBefore = p.calls.messages.filter((m) => m === 'FEEDBACK_MARK_SEEN').length;
    emit(state);
    await p.settle(8);
    assert(rows()[0].kind === 'failed' && rows()[0].unread === 'true' && p.rows()[0].textContent.includes('новое') && p.calls.messages.filter((m) => m === 'FEEDBACK_MARK_SEEN').length === ackBefore + 1, 'R10e: a failure appears at once with its "новое" mark and is acknowledged once (the list is visible)');
    state.session.push(rec({ state: 'cancelled', filename: 'stopped.png', output: {}, failure: failure('save', 'cancelled') }));
    emit(state);
    await p.settle(8);
    assert(rows()[0].kind === 'cancelled' && /Сохранение отменено/.test(p.rows()[0].textContent), 'R10f: a cancellation appears');
    for (let i = 0; i < 4; i++) { state.session.push(rec({ filename: 'bulk-' + i + '.jpg' })); emit(state); await p.settle(4); }
    assert(rows().length === 8 && rows()[0].name === 'bulk-3.jpg', 'R10g: the full Downloads page retains all eight recent results');
    const failedRow = p.rows().find(r=>r.dataset.stateKind==='failed'), trigger = failedRow.querySelector('[data-slot="row-details-toggle"]');
    await p.click(trigger); emit(state); await p.settle(8);
    assert(failedRow.querySelector('[data-slot="row-details-toggle"]').getAttribute('aria-expanded') === 'true' && p.rows().length === 8, 'R10h: a refresh retains explicit failure details and all rows');
    state.session.length = 0;
    emit(state);
    await p.settle(8);
    assert(p.rows().length === 0 && /Загрузок пока нет\./.test(p.q('[data-slot="empty"]').textContent), 'R10i: a clear elsewhere empties the open popup');
    await p.unmount();
    assert((state.changeListeners || []).length === 1, 'R10j: closing the page removes results/statistics/theme subscriptions; only the page-lifetime language controller remains');
    const requests = p.calls.messages.length;
    state.session.push(rec());
    emit(state);
    await sleep(20);
    assert(p.calls.messages.length === requests, 'R10k: after closing no more requests are made');

    // the full page: results and statistics follow
    const fstate = { session: [rec({ filename: 'a.jpg' })], history: [rec({ filename: 'h1.jpg' })], local: { historyEnabled: true } };
    const f = await page('full', fstate, { hash: '#history' });
    await f.mousedown(f.tabs().find(t=>t.getAttribute('data-section')==='downloads'));
    await f.mousedown(f.tabs().find(t=>t.getAttribute('data-section')==='history'));

    const val = (k) => f.q('[data-stat="' + k + '"] [data-slot="value"]').textContent;
    assert(val('total') === '1' && val('success') === '1' && !f.q('[data-slot="history"]'), 'R10l: the full page starts with one result and one history entry');
    fstate.history.push(rec({ state: 'failed', output: {}, failure: failure('download', 'network') }));
    fstate.session.push(unnamedFailure());
    for (const cb of (fstate.changeListeners || []).slice()) { cb({ imageSaverHistoryV1: { newValue: {} } }, 'local'); cb({ imageSaverFeedbackV1: { newValue: {} } }, 'session'); }
    for (const cb of fstate.msgListeners || []) { cb({action:'STATISTICS_CHANGED'},{id:f.chrome.runtime.id,url:f.chrome.runtime.getURL('background.js')}); cb({action:'DOWNLOADS_CHANGED'}); }
    await f.settle(10);
    assert(val('total') === '2' && val('failed') === '1' && !f.q('[data-slot="history"]') && f.qa('[data-slot="results-section"] [data-slot="result-item"]').length === 2, 'R10m: the open full page shows the new failure in the results and in the history, and updates the statistics');
    await f.unmount();
    assert((fstate.changeListeners || []).length === 2, 'R10n: closing the page removes results/settings/history subscriptions; only page-lifetime language and the journal client started by navigation remain');
  }

  // =================================================================================================
  console.log('\n--- R11. Regressions: keyboard accordion, failure inspectability, folder validation, honest stats rendering ---');
  {
    // Case 1: Activation of disclosure button toggling aria-expanded
    const singleRec = rec({ filename: 'keyboard-test.jpg', site: 'example.com', fallback:true });
    const pQuick = await page('full', { session: [singleRec], history: [], local: { historyEnabled: true } }, {hash:'#downloads'});
    const trigger = pQuick.q('[data-slot="result-item"] [data-slot="row-details-toggle"]');
    assert(trigger.getAttribute('aria-expanded') === 'false', 'R11a: row disclosure button starts collapsed');

    await pQuick.click(trigger);
    assert(trigger.getAttribute('aria-expanded') === 'true', 'R11b: row expands after activation');
    assert(pQuick.q('[data-slot="job-info-content"]') !== null && !pQuick.q('[data-slot="row-details-panel"]'), 'R11c: compact information is portalled without expanding the row');
    await pQuick.click(trigger);
    assert(trigger.getAttribute('aria-expanded') === 'false', 'R11d: row collapses after second activation');
    await pQuick.unmount();

    // Case 2: Inspectable failure details for interrupted download vs user cancellation
    const dlFail = rec({
      state: 'failed',
      site: 'youtube.com',
      filename: 'video.mp4',
      failure: failure('download', 'download_interrupted', { downloadError: 'SERVER_BAD_CONTENT' })
    });
    const userCancel = rec({
      state: 'cancelled',
      site: 'reddit.com',
      filename: 'cancelled.png',
      failure: failure('save', 'cancelled')
    });
    const pFails = await page('full', { session: [dlFail, userCancel], history: [dlFail, userCancel], local: { historyEnabled: true } }, { hash: '#downloads' });

    // Expand interrupted download row
    const dlRow = pFails.rows().find((r) => r.textContent.includes('video.mp4'));
    assert(Boolean(dlRow), 'R11e: interrupted download row exists');
    const failureDialog = await pFails.report(dlRow);
    assert(pFails.q('[data-slot="report"]', failureDialog) !== null, 'R11f: interrupted download row offers bug report');
    assert(pFails.q('[data-slot="retry-hint"]', failureDialog) !== null, 'R11g: interrupted download row offers retry hint');
    const reportPreview = pFails.q('textarea[readonly]', failureDialog);
    assert(reportPreview && reportPreview.value.includes('SERVER_BAD_CONTENT'), 'R11h: report preview contains SERVER_BAD_CONTENT code');
    assert(reportPreview && reportPreview.value.includes('download_interrupted'), 'R11i: report preview contains download_interrupted category');

    // Expand cancelled row
    const cancelRow = pFails.rows().find((r) => r.textContent.includes('cancelled.png'));
    assert(Boolean(cancelRow), 'R11j: cancelled row exists');
    await pFails.closeInfo(); const cancelInfo = await pFails.info(cancelRow);
    assert(pFails.q('[data-slot="file-info-report-trigger"]', cancelInfo) === null, 'R11k: user-cancelled row does NOT show bug report');
    assert(pFails.q('[data-slot="retry-hint"]', cancelInfo) === null, 'R11l: user-cancelled row does NOT show retry hint');
    assert(cancelRow.textContent.includes('Сохранение отменено'), 'R11m: user-cancelled row explains cancellation');
    await pFails.unmount();

    // Case 3: Saving panel subfolder validation feedback and failed save prevention
    const pSaving = await page('full', { session: [], history: [], local: {} }, { hash: '#saving' });
    const subfolderInput = pSaving.q('#subfolderInput');
    const previewSpan = pSaving.q('#folderPreviewPath');
    assert(previewSpan.getAttribute('data-error') === 'false', 'R11n: folder preview starts without error');
    assert(previewSpan.textContent === 'Загрузки/SavedImages/photo.jpg', 'R11o: folder preview starts with default SavedImages');

    // Type excessive depth (9 levels)
    await pSaving.type(subfolderInput, '1/2/3/4/5/6/7/8/9/10/11');
    assert(previewSpan.getAttribute('data-error') === 'true', 'R11p: preview highlights excessive depth error');
    assert(previewSpan.textContent.includes('Слишком много вложенных папок'), 'R11q: preview displays depth limit explanation');

    // Attempt to save invalid depth via SaveBar button
    const saveBtn = pSaving.q('#saveButton');
    await pSaving.click(saveBtn);
    const statusMsg = pSaving.q('#statusMessage');
    assert(statusMsg.getAttribute('data-type') === 'error', 'R11r: status message shows error state');
    assert(statusMsg.textContent.includes('Слишком много вложенных папок'), 'R11s: status message reports rejected depth');
    assert(pSaving.calls.localSets.length === 0, 'R11t: storage.local.set never called when folder is invalid');

    // Type excessive length (>120 chars)
    await pSaving.type(subfolderInput, 'x'.repeat(121));
    assert(previewSpan.getAttribute('data-error') === 'true', 'R11u: preview highlights excessive length error');
    assert(previewSpan.textContent.includes('Слишком длинный путь'), 'R11v: preview displays length limit explanation');
    await pSaving.click(saveBtn);
    assert(statusMsg.getAttribute('data-type') === 'error', 'R11w: status message shows error state for length');
    assert(pSaving.calls.localSets.length === 0, 'R11x: storage.local.set never called when folder is too long');
    await pSaving.unmount();

    // Case 4: Statistics rendering with mixed measured (0B), estimated, and missing sizes
    const zeroSize = rec({
      filename: 'zero.jpg',
      output: { type: 'pic', ext: '.jpg', evidence: 'verified_mime', mime: 'image/jpeg', sizeBytes: 0, sizeKind: 'measured' }
    });
    const estSize = rec({
      filename: 'est.jpg',
      output: { type: 'pic', ext: '.jpg', evidence: 'verified_mime', mime: 'image/jpeg', sizeBytes: 45000, sizeKind: 'estimated' }
    });
    const noSize = rec({
      filename: 'none.jpg',
      output: { type: 'pic', ext: '.jpg', evidence: 'verified_mime', mime: 'image/jpeg', sizeBytes: null, sizeKind: 'none' }
    });
    const pStats = await page('full', { session: [], history: [zeroSize, estSize, noSize], local: { historyEnabled: true } }, { hash: '#history' });

    const statVal = (k) => pStats.q('[data-stat="' + k + '"] [data-slot="value"]').textContent;
    assert(statVal('total') === '3', 'R11y: stats card shows 3 total operations');
    assert(statVal('success') === '3', 'R11z: stats card shows 3 successful operations');
    const sizeTextEl = pStats.q('[data-slot="size-text"]');
    assert(sizeTextEl !== null, 'R11za: size text paragraph rendered');
    assert(sizeTextEl.textContent.includes('не менее 0\u00a0Б'), 'R11zb: size text truthfully includes measured 0 Б');
    assert(sizeTextEl.textContent.includes('оценки по заголовкам (1) не суммируются'), 'R11zc: size text notes estimated count exclusion');
    assert(sizeTextEl.textContent.includes('размер неизвестен у 1'), 'R11zd: size text notes missing size count');
    await pStats.unmount();
  }

  await releasePanelChecks();

  // =================================================================================================
  console.log('\n--- R13. UI-LOCALIZATION-01: English / Русский on both pages, live switch, persistence and failures ---');
  {
    const chooseLanguage = async (p, name) => {
      await p.key(p.q('#languageSelect'), 'Enter');
      await p.settle(6);
      const option = p.qa('[role="option"]').find((o) => o.getAttribute('aria-label') === name);
      if (!option) return false;
      await p.key(option, 'Enter');
      await p.settle(8);
      return true;
    };
    const tabNames = (p) => p.tabs().map((t) => {const label=t.cloneNode(true);label.querySelector('[data-slot="dirty-indicator"]')?.remove();if(label.getAttribute('data-section')==='downloads')return p.doc.documentElement.lang==='en'?'Downloads':'Загрузки';return label.textContent.trim()}).join('|');
    const failRec = rec({ state: 'failed', site: 'x', filename: 'clip <img src=x onerror=1> & co.mp4', filenameKind: 'intended', output: { type: 'video', ext: '.mp4', evidence: 'filename_hint' }, failure: failure('download', 'download_interrupted', { downloadError: 'NETWORK_FAILED' }) });
    const state = { session: [rec({ filename: 'Фото.jpg' }), failRec], history: [rec({ filename: 'old-entry.jpg' })], local: { historyEnabled: true } };
    state.jobs=state.session.map(r=>({id:r.id,op:r.id,managed:false,filename:r.filename,state:r.state,site:r.site,createdAt:r.createdAt,received:0,total:null})).reverse(); // real snapshot includes the owning site's metadata

    const full = await page('full', state, { hash: '#saving' });
    // Localisation is checked across visited panels; untouched sections intentionally remain unmounted.
    for(const section of ['embed','downloads','saving'])await full.mousedown(full.tabs().find(t=>t.getAttribute('data-section')===section));
    assert(tabNames(full) === 'Обзор и статистика|Загрузки|Публикации|Сохранение и хранилища|Превью ссылок|Уведомления|Обновления|Отладка' && full.q('[data-slot=about-header-trigger]').getAttribute('aria-label') === 'О проекте' && full.doc.documentElement.lang === 'ru' && full.doc.title === 'MediaLatch: загрузки и настройки', 'R13a: a Russian browser with no saved choice shows the Russian page including About (lang and title follow)');
    const langBox = full.q('#languageSelect');
    assert(langBox && langBox.getAttribute('role') === 'combobox' && full.q('label[for="languageSelect"]').textContent === 'Язык' && /Русский/.test(langBox.textContent), 'R13b: the language choice is a labelled combobox showing the current language');
    // :hover is forwarded from a <label for> to its control, so the header labels stay associated but take no pointer
    assert(['themeSelect', 'languageSelect'].every((id) => { const l = full.q(`label[for="${id}"]`); return l && l.classList.contains('pointer-events-none') && full.q('#' + id).getAttribute('role') === 'combobox'; }) && !full.q('[data-slot="embed"] label.pointer-events-none'), 'R13b2: header labels stay associated with their selects but are not pointer targets, so hovering a label cannot highlight its select; other labels are unchanged');
    const quick = await page('quick', state);
    assert(quick.q('#openSettingsButton').getAttribute('aria-label') === 'Настройки' && quick.doc.documentElement.lang === 'ru', 'R13c: the compact popup opens in the same language');
    assert(full.q('#authorFoldersLabel').textContent === 'Папки авторов' && /аккаунт выбранного поста/.test(full.q('[data-slot="author-folders-help"]').textContent) && !full.q('[data-slot="author-folders-help"]').open && full.q('#xShareHostSelect-label').textContent === 'x.com', 'R13c-labels: collapsed Russian author help names the posting account; link previews display x.com');

    const trackMotion = (p) => {
      const animations = [], listeners = new Set();
      const add = p.doc.addEventListener.bind(p.doc), remove = p.doc.removeEventListener.bind(p.doc);
      p.doc.addEventListener = (type, listener, ...args) => {
        if (type === 'medialatch-motion-change') listeners.add(listener);
        add(type, listener, ...args);
      };
      p.doc.removeEventListener = (type, listener, ...args) => {
        if (type === 'medialatch-motion-change') listeners.delete(listener);
        remove(type, listener, ...args);
      };
      p.win.HTMLElement.prototype.animate = function () {
        const a = { target: this, finished: Promise.resolve(), cancelled: false, cancel() { this.cancelled = true; } };
        animations.push(a);
        return a;
      };
      return { animations, listeners, async reduce() { await p.U.act(() => p.chrome.storage.local.set({ uiMotion: 'reduced' })); } };
    };
    const fullMotion = trackMotion(full), quickMotion = trackMotion(quick);
    // Both mounted React roots receive the storage change.
    const switchLanguage = (name) => quick.U.act(() => chooseLanguage(full, name));

    // an unsaved edit survives en -> ru -> en; only the language is written
    await full.type(full.q('#subfolderInput'), 'Unsaved/Edit');
    const setsBefore = full.calls.localSets.length;
    assert(await switchLanguage('English'), 'R13d: setup - English is offered by its own name');
    assert(tabNames(full) === 'Overview & Stats|Downloads|Posts & Drafts|Saving & Storage|Link previews|Notifications|Updates|Debug' && full.q('[data-slot=about-header-trigger]').getAttribute('aria-label') === 'About' && full.doc.documentElement.lang === 'en' && full.doc.title === 'MediaLatch: downloads and settings', 'R13e: ru -> en switches the open page at once (all eight tabs and About shortcut, lang, title)');
    assert(full.q('#subfolderInput').value === 'Unsaved/Edit' && full.q('#folderPreviewPath').textContent === 'Downloads/Unsaved/Edit/photo.jpg' && JSON.stringify(full.calls.localSets.slice(setsBefore)) === JSON.stringify([{ uiLanguage: 'en' }]), 'R13f: the unsaved folder edit is kept and only uiLanguage is written');
    assert(/Save settings/.test(full.q('#saveButton').textContent) && full.q('label[for="languageSelect"]').textContent === 'Language', 'R13g: the save action and language label follow the selected locale');
    assert(full.q('#authorFoldersLabel').textContent === 'Author folders' && /account of the selected post may differ from the original artist/.test(full.q('[data-slot="author-folders-help"]').textContent) && !full.q('[data-slot="author-folders-help"]').open && full.q('#xShareHostSelect-label').textContent === 'x.com', 'R13g-labels: collapsed English author help names the posting account; link previews display x.com');
    await quick.settle(6);
    assert(quick.q('#openSettingsButton').getAttribute('aria-label') === 'Settings' && quick.doc.documentElement.lang === 'en' && /Saved/.test(quick.q('[data-job="'+state.session[0].id+'"]').textContent), 'R13h: the open compact popup follows the change made on the full page (rows and accessible names)');
    assert(full.qa('[data-slot="site-title"]').some((row) => row.textContent==='x.com') && full.qa('[data-site="x"] [data-slot="meta"]').every(row=>!row.textContent.includes('x.com')), 'R13h-labels: the group displays x.com once without repeating it in child metadata');
    assert(quick.q('[data-job="'+failRec.id+'"]').textContent.includes('clip <img src=x onerror=1> & co.mp4') && quick.doc.querySelectorAll('img').length === 0, 'R13i: an original file name is shown as text in every language, never as markup');
    assert(await switchLanguage('Русский') && tabNames(full).startsWith('Обзор и статистика') && full.q('#subfolderInput').value === 'Unsaved/Edit', 'R13j: en -> ru keeps the edit');
    assert(await switchLanguage('English') && tabNames(full).startsWith('Overview & Stats') && full.q('#subfolderInput').value === 'Unsaved/Edit' && state.local.uiLanguage === 'en' && state.local.subfolder === undefined, 'R13k: ru -> en again; the folder edit is still unsaved');
    await quick.settle(6);
    assert(fullMotion.animations.length === 3 && quickMotion.animations.length === 3 && fullMotion.animations.every((a) => a.target === full.q('[data-popup]')), 'R13k-motion: each committed switch animates both mounted pages once; storage echoes do not restart it');
    await fullMotion.reduce();
    assert(fullMotion.animations.every((a) => a.cancelled), 'R13k-reduce: replacing the language cancels old effects; enabling reduced motion stops the current effect');
    await full.mousedown(full.tabs().find(t=>t.getAttribute('data-section')==='history'));
    assert(/Statistics/.test(full.text()) && /Record statistics/.test(full.text()) && !/Save history/.test(full.text()), 'R13l: statistics, history and results are English');
    const failRow = full.qa('[data-slot="results-section"] [data-slot="result-item"]').find((r) => r.getAttribute('data-state-kind') === 'failed');
    const failureDetails = await full.report(failRow);
    assert(/Download interrupted/.test(failureDetails.textContent) && /Chrome code: NETWORK_FAILED/.test(failureDetails.textContent) && /Copy report/.test(failureDetails.textContent) && /MediaLatch bug report/.test(failureDetails.querySelector('textarea[readonly]').value), 'R13m: an older record is shown in English; diagnostic codes and the report format stay intact');

    // close / reopen: the saved choice is read again
    await quick.unmount();
    await full.unmount();
    assert(quickMotion.animations.every((a) => a.cancelled) && !quickMotion.listeners.size && !fullMotion.listeners.size, 'R13n-cleanup: closing pages cancels effects and releases the motion listeners');
    const reopened = await page('full', state);
    assert(tabNames(reopened).startsWith('Overview & Stats') && reopened.doc.documentElement.lang === 'en', 'R13n: a reopened page uses the saved English choice over the Russian browser');

    // a failed write keeps the language and says so
    state.failSet = true;
    const failedMotion = trackMotion(reopened);
    await chooseLanguage(reopened, 'Русский');
    assert(tabNames(reopened).startsWith('Overview & Stats') && state.local.uiLanguage === 'en' && /Could not save the language/.test(reopened.q('[data-slot="language-status"]').textContent), 'R13o: a failed write keeps English and reports the failure (no success state)');
    assert(failedMotion.animations.length === 0, 'R13o-motion: a failed language write has no success transition');
    state.failSet = false;
    await reopened.unmount();

    // an unreadable preference shows the browser language and says so; an English browser defaults to English
    const unreadable = await page('full', { session: [], history: [], local: { uiLanguage: 'en' }, failGet: true });
    assert(tabNames(unreadable).startsWith('Обзор и статистика') && /Не удалось прочитать сохранённый язык/.test(unreadable.q('[data-slot="language-status"]').textContent), 'R13p: an unreadable preference shows the browser language with a message');
    await unreadable.unmount();
    const enBrowser = await page('quick', { session: [], history: [], local: {}, uiLanguage: 'en-US' });
    assert(enBrowser.q('#openSettingsButton').getAttribute('aria-label') === 'Settings' && enBrowser.q('#quickMain').getAttribute('aria-label') === 'Downloads' && !enBrowser.q('#enableHistoryButton'), 'R13q: an English browser with no saved choice gets the English compact popup');
    await enBrowser.unmount();
    const invalid = await page('quick', { session: [], history: [], local: { uiLanguage: 'de' }, uiLanguage: 'ru-RU' });
    assert(invalid.q('#openSettingsButton').getAttribute('aria-label') === 'Настройки' && invalid.calls.localSets.length === 0, 'R13r: an invalid saved value falls back to the browser language and is not rewritten');
    await invalid.unmount();
  }

  // =================================================================================================
  console.log('\n--- R20. Debug journal (DEBUG-MENU-01): loading, switch, filters, copy, export, clear, live, language ---');
  {
    const now = Date.now();
    const ev = (i, over = {}) => ({ seq: i, t: now - 60000 + i * 1000, lvl: 'info', src: 'worker', comp: 'menu', act: 'click', out: 'start', cid: 'a1b2c3d4', ...over });
    const events = [
      ev(1),
      ev(2, { src: 'content', comp: 'reddit.inline', act: 'click', out: 'refused', why: 'NOT_TRUSTED', lvl: 'warn', tab: 7, frame: 0, page: 'www.reddit.com', d: { which: 'this' } }),
      ev(3, { comp: 'op', act: 'fail', out: 'failed', why: 'NO_MEDIA', op: 'op-abc123', d: { stage: 'resolve', http: 404, host: 'cdn.example.com' } }),
      // a stored event with values the allowlist does not admit: they never reach the page
      ev(4, { comp: 'plan', act: 'select', out: 'ok', why: 'free text reason', d: { host: 'https://cdn.example.com/a/secret.jpg?token=SIGNED', filename: 'secret.jpg', url: 'https://x.test/?q=1' } })
    ];
    const state = { session: [], history: [], local: { debugEnabled: false }, debug: { events: events.slice(), dropped: 2, expired: 1 } };
    const texts = [];
    let denyClipboard = false;
    const clipboard = { writeText: async (t) => { if (denyClipboard) throw new Error('DENIED'); texts.push(t); } };
    const p = await page('full', state, { hash: '#debug', clipboard });
    const panel = () => p.q('[data-slot="debug"]');
    const rows = () => p.qa('[data-slot="debug-event"]');
    assert(panel() && /Журнал отладки/.test(panel().textContent) && p.tabs().find((t) => t.getAttribute('aria-selected') === 'true').textContent.trim() === 'Отладка', 'R20a: #debug opens the Debug section with the journal (Russian)');
    assert(rows().length === 4 && /хранится 4 · отброшено 2 · устарело 1/.test(p.q('[data-slot="debug-counts"]').textContent) && /Запись выключена/.test(p.q('[data-slot="debug-recording"]').textContent), 'R20b: events newest first, retained/dropped/expired counters and the recording state are shown');
    assert(/NOT_TRUSTED/.test(rows()[2].textContent) && /reddit\.inline\.click/.test(rows()[2].textContent) && !/secret|token=|SIGNED|free text|x\.test/.test(panel().textContent) && /cdn\.example\.com/.test(panel().textContent), 'R20c: rows show codes and hosts only; a full URL, a filename and free text from storage are not shown');
    const sw = p.q('#debugEnabledSwitch');
    await p.click(sw);
    assert(p.calls.localSets.some((v) => v.debugEnabled === true) && /Запись идёт/.test(p.q('[data-slot="debug-recording"]').textContent), 'R20d: the switch saves debugEnabled and shows that recording is on');
    await p.type(p.q('#debugSearch'), 'not_trusted');
    assert(rows().length === 1 && /NOT_TRUSTED/.test(rows()[0].textContent), 'R20e: search filters by codes (case-insensitive)');
    await p.type(p.q('#debugSearch'), 'zzz-no-such');
    assert(rows().length === 0 && p.q('[data-slot="debug-nomatch"]'), 'R20f: no match is shown as such');
    await p.type(p.q('#debugSearch'), '');
    const copy = p.byText('button', /Копировать отчёт/);
    await p.click(copy);
    assert(texts.length === 1 && /Отчёт отладки MediaLatch/.test(texts[0]) && /reddit\.inline\.click \| refused NOT_TRUSTED/.test(texts[0]) && !/secret|token=/.test(texts[0]) && /Отчёт скопирован \(событий: 4\)/.test(p.q('[data-slot="debug-notice"]').textContent), 'R20g: the readable report is copied (oldest first, codes only) and success is shown only after the write');
    denyClipboard = true;
    await p.click(copy);
    assert(texts.length === 1 && /Не удалось скопировать/.test(p.q('[data-slot="debug-notice"]').textContent), 'R20h: a refused clipboard is reported as a failure');
    const blobs = [];
    p.win.URL.createObjectURL = (b) => { blobs.push(b); return 'blob:chrome-extension://testid/debug'; };
    p.win.URL.revokeObjectURL = () => {};
    p.win.HTMLAnchorElement.prototype.click = function () { (p.downloads = p.downloads || []).push(this.getAttribute('download')); };
    await p.click(p.byText('button', /Скачать JSON/));
    const json = blobs.length ? JSON.parse(await blobs[0].text()) : null;
    assert(json && json.kind === 'MediaLatch debug journal' && json.events.length === 4 && json.dropped === 2 && !JSON.stringify(json).includes('secret') && /^medialatch-debug-.*\.json$/.test(p.downloads[0]) && /Подготовлен JSON для скачивания, событий: 4/.test(p.q('[data-slot="debug-notice"]').textContent), 'R20i: JSON export holds the re-sanitized events and counters; a local file is offered');
    delete p.win.URL.createObjectURL;
    await p.click(p.byText('button', /Скачать JSON/));
    assert(/Не удалось подготовить файл JSON/.test(p.q('[data-slot="debug-notice"]').textContent), 'R20j: an export that cannot be prepared is reported as a failure');
    state.debug.events.push(ev(5, { comp: 'download', act: 'complete', out: 'ok', d: { downloadId: 42 } }));
    for (const cb of state.msgListeners || []) cb({ action: 'DEBUG_CHANGED' }, { id: 'testid' });
    await p.settle(6);
    assert(rows().length === 5 && /download\.complete/.test(rows()[0].textContent), 'R20k: a DEBUG_CHANGED notice from the extension reloads the list live');
    for (const cb of state.msgListeners || []) cb({ action: 'DEBUG_CHANGED' }, { id: 'other', tab: { id: 1 } });
    state.failDebugClear = true;
    await p.click(p.byLabel('button', /Очистить журнал/));
    assert(rows().length === 5 && /Не удалось очистить журнал/.test(p.q('[data-slot="debug-notice"]').textContent), 'R20l: a failed clear keeps every event and says nothing was deleted');
    state.failDebugClear = false;
    await p.click(p.byLabel('button', /Очистить журнал/));
    assert(rows().length === 0 && p.q('[data-slot="debug-empty"]') && /Журнал отладки очищен/.test(p.q('[data-slot="debug-notice"]').textContent) && p.calls.messages.filter((m) => m === 'DEBUG_CLEAR').length === 2, 'R20m: a successful clear empties the journal and says so');
    await p.unmount();
    const failing = await page('full', { session: [], history: [], local: {}, failDebug: true }, { hash: '#debug' });
    assert(/Не удалось загрузить журнал/.test(failing.q('[data-slot="debug"]').textContent), 'R20n: an unavailable journal is reported');
    await failing.unmount();
    const en = await page('full', { session: [], history: [], local: { uiLanguage: 'en', debugEnabled: true }, debug: { events: [ev(1)] } }, { hash: '#debug' });
    assert(/Debug journal/.test(en.q('[data-slot="debug"]').textContent) && /Recording/.test(en.q('[data-slot="debug-recording"]').textContent) && /1 kept · 0 dropped · 0 expired/.test(en.q('[data-slot="debug-counts"]').textContent) && /Background/.test(en.q('[data-slot="debug-event"]').textContent), 'R20o: the English page renders the journal in English');
    await en.unmount();
  }

  // =================================================================================================
  console.log('\n--- R21. FIRST-RUN-SETUP-01 / UI-COMPLETION-01: redesigned welcome with live themes and two actions ---');
  {
    const KEY = 'firstRunGuideDismissed';
    const T = {
      en: { title: 'Quick start', open: 'Open MediaLatch', configure: 'Configure folder & cloud', menu: '“MediaLatch: Save media”', failSave: /Could not save that you completed the guide/ },
      ru: { title: 'Быстрый старт', open: 'Открыть MediaLatch', configure: 'Настроить папку и облако', menu: '«MediaLatch: Save media»', failSave: /Не удалось запомнить, что вы прошли руководство/ },
    };
    const guide = (p) => p.q('section#onboarding');
    const main = (p) => p.q('[data-slot="main"]');
    const openBtn = (p) => p.q('[data-slot="welcome-open"]', guide(p));
    const configureBtn = (p) => p.q('[data-slot="welcome-configure"]', guide(p));
    const selected = (p) => p.tabs().find((t) => t.getAttribute('aria-selected') === 'true')?.getAttribute('data-section');
    const activePanel = (p) => p.q('[role="tabpanel"][data-state="active"]');
    // no tutorial entry anywhere on the normal page: no Quick start/Help button and no welcome text
    const noTutorialEntry = (p) => !p.q('#onboardingHelp') && !p.qa('button').some((b) => /Quick start|Быстрый старт|Skip|Пропустить/.test(b.textContent));
    {
      const p = await page('full', { session: [], history: [], local: { uiLanguage: 'en' } });
      assert(!p.consoleErrors.some((m) => /getSnapshot/.test(m)), 'R21C: the initial mounted snapshot has no getSnapshot caching warning');
      await p.unmount();
    }
    for (const lang of ['en', 'ru']) for (const theme of ['obsidian', 'sakura', 'dark', 'light']) {
      const tx = T[lang];
      const p = await page('full', { version: '3.9.4', session: [], history: [], local: { uiLanguage: lang, uiTheme: theme } }, { search: '?welcome=1' });
      const g = guide(p);
      assert(g && p.doc.documentElement.dataset.theme === theme, `R21a ${lang}/${theme}: the install URL shows the welcome screen in the saved theme`);
      // UI131: the section list and panels live in the hidden main, apart from the welcome screen.
      assert(g && main(p).hidden && main(p).contains(p.q('[role="tablist"]')) && main(p).contains(p.q('#subfolderInput')) && !g.contains(p.q('[role="tablist"]')), `R21b ${lang}/${theme}: tabs, panels and Save bar are mounted but hidden`);
      assert(
        g && p.q('#onboardingTitle').textContent === tx.title && p.q('[data-slot="welcome-version"]', g)?.textContent === 'v3.9.4' &&
        p.qa('ol[aria-label] > li[data-slot="welcome-feature"]', g).length === 3 &&
        p.q('[data-slot="welcome-preview-dock"]', g) && p.q('[data-slot="welcome-preview-routes"]', g) && p.q('[data-slot="welcome-preview-post"]', g) &&
        p.q('[data-slot="welcome-destination"]', g)?.textContent.includes('SavedImages') &&
        p.qa('[data-slot="welcome-clouds"] > li', g).length === 4 &&
        g.textContent.includes(tx.menu) && !/Explorer|Проводник|helper|native/i.test(g.textContent),
        `R21c ${lang}/${theme}: dynamic manifest version, 3 capability cards with previews, destination strip and real menu item`,
      );
      const themeButtons = p.qa('[data-slot="welcome-theme-option"]', g);
      assert(
        themeButtons.length === 4 &&
        themeButtons.filter((b) => b.getAttribute('aria-pressed') === 'true').map((b) => b.dataset.themeChoice).join(',') === theme &&
        openBtn(p)?.textContent.trim() === tx.open && configureBtn(p)?.textContent.trim() === tx.configure,
        `R21d ${lang}/${theme}: 4 live theme buttons plus Open MediaLatch and Configure folder & cloud actions`,
      );
      assert(!p.q('[data-slot="global-search"]') && !p.q('[data-slot="about-header-trigger"]') && p.q('#themeSelect') && p.q('#languageSelect') && noTutorialEntry(p), `R21e ${lang}/${theme}: onboarding hides empty search and disabled about button while keeping theme/language controls`);
      assert(p.calls.localSets.length === 0 && p.calls.tabsCreate.length === 0 && p.calls.messages.every((m) => m !== 'DOWNLOADS_COMMAND'), `R21f ${lang}/${theme}: showing the welcome writes nothing and starts nothing`);
      await p.unmount();
    }

    // live 4-theme switcher inside the card updates theme immediately and syncs with storage/header
    {
      const state = { session: [], history: [], local: { uiLanguage: 'ru', uiTheme: 'obsidian' } };
      const p = await page('full', state, { search: '?welcome=1' });
      for (const next of ['sakura', 'dark', 'light', 'obsidian']) {
        await p.click(p.q(`[data-slot="welcome-theme-option"][data-theme-choice="${next}"]`, guide(p)));
        assert(
          p.doc.documentElement.dataset.theme === next &&
          state.local.uiTheme === next &&
          p.q(`[data-slot="welcome-theme-option"][data-theme-choice="${next}"]`, guide(p)).getAttribute('aria-pressed') === 'true',
          `R21-theme-${next}: clicking the in-card theme option switches immediately and persists`,
        );
      }
      await p.unmount();
    }

    // all 7 locales render localized titles and actions without missing keys
    for (const lang of ['en', 'ru', 'es', 'zh-CN', 'ko', 'pt-BR', 'ja']) {
      const p = await page('full', { session: [], history: [], local: { uiLanguage: lang } }, { search: '?welcome=1' });
      const g = guide(p);
      assert(
        g && p.q('#onboardingTitle').textContent.trim() && !p.q('#onboardingTitle').textContent.includes('onboarding.') &&
        openBtn(p)?.textContent.trim() && !openBtn(p).textContent.includes('onboarding.') &&
        configureBtn(p)?.textContent.trim() && !configureBtn(p).textContent.includes('onboarding.') &&
        p.qa('[data-slot="welcome-feature"]', g).length === 3,
        `R21-locale-${lang}: welcome renders localized copy across all 7 locales`,
      );
      await p.unmount();
    }

    // loading: the main interface is not flashed while the marker read is pending
    {
      let release;
      const state = { session: [], history: [], local: { uiLanguage: 'en' }, guideGate: new Promise((r) => { release = r; }) };
      const p = await page('full', state, { search: '?welcome=1' });
      assert(!guide(p) && main(p).hidden && p.q('[data-slot="welcome-loading"]')?.getAttribute('role') === 'status', 'R21g: while the marker is read only a loading status is shown');
      release();
      await p.settle(6);
      assert(guide(p) && !p.q('[data-slot="welcome-loading"]'), 'R21h: the welcome screen follows the read');
      await p.unmount();
      let release2;
      const done = { session: [], history: [], local: { uiLanguage: 'en', [KEY]: true }, guideGate: new Promise((r) => { release2 = r; }) };
      const q = await page('full', done, { search: '?welcome=1' });
      assert(main(q).hidden, 'R21i: an acknowledged profile also waits for the read');
      release2();
      await q.settle(6);
      assert(!guide(q) && !main(q).hidden && noTutorialEntry(q) && done.local[KEY] === true, 'R21j: a completed install reveals the normal page with no tutorial entry; the marker stays true');
      await q.unmount();
    }

    // ordinary pages, existing/completed profiles and the popup: no welcome, no tutorial entry, deep links unchanged
    for (const lang of ['en', 'ru']) for (const local of [{ uiLanguage: lang }, { uiLanguage: lang, [KEY]: true }]) {
      const p = await page('full', { session: [], history: [], local }, { hash: '#downloads' });
      assert(!guide(p) && !main(p).hidden && selected(p) === 'downloads' && p.q('[data-slot="global-search"]') && noTutorialEntry(p) && p.calls.localSets.length === 0, `R21k ${lang}/${KEY in local ? 'completed' : 'existing'}: no automatic welcome or tutorial entry; deep link intact; nothing written`);
      await p.unmount();
    }
    const quick = await page('quick', { session: [], history: [], local: { uiLanguage: 'en' } }, { search: '?welcome=1' });
    assert(!quick.q('section#onboarding') && noTutorialEntry(quick) && quick.q('#openSettingsButton'), 'R21l: the compact popup is unchanged');
    await quick.unmount();

    // Primary Open MediaLatch opens Overview; secondary Configure folder & cloud opens Saving & Storage.
    for (const lang of ['en', 'ru']) {
      const stateOpen = { session: [], history: [], local: { uiLanguage: lang, uiTheme: 'blue', subfolder: 'Kept' } };
      const pOpen = await page('full', stateOpen, { search: '?welcome=1', hash: '#downloads' });
      await pOpen.click(openBtn(pOpen));
      assert(!guide(pOpen) && !main(pOpen).hidden && selected(pOpen) === 'history' && pOpen.q('[data-slot="global-search"]') && pOpen.doc.activeElement === activePanel(pOpen), `R21m-open ${lang}: Open MediaLatch reveals Overview, restores header search and focuses its panel`);
      assert(JSON.stringify(pOpen.calls.localSets) === JSON.stringify([{ [KEY]: true }, {whatsNewSeenVersion:currentVersion}]) && stateOpen.local.uiTheme === 'blue' && stateOpen.local.subfolder === 'Kept' && noTutorialEntry(pOpen), `R21n ${lang}: onboarding and release markers are written without changing preferences`);
      await pOpen.unmount();
      const again = await page('full', stateOpen, { search: '?welcome=1' });
      assert(!guide(again) && !main(again).hidden, `R21o ${lang}: the welcome stays closed after a reload`);
      await again.unmount();

      const stateCfg = { session: [], history: [], local: { uiLanguage: lang, uiTheme: 'obsidian', subfolder: 'Kept' } };
      const pCfg = await page('full', stateCfg, { search: '?welcome=1', hash: '#downloads' });
      await pCfg.click(configureBtn(pCfg));
      assert(!guide(pCfg) && !main(pCfg).hidden && selected(pCfg) === 'saving' && pCfg.doc.activeElement === activePanel(pCfg) && activePanel(pCfg).contains(pCfg.q('#subfolderInput')), `R21m-configure ${lang}: Configure folder & cloud reveals Saving & Storage and focuses its panel`);
      await pCfg.unmount();
    }
    {
      const open = { session: [], history: [], local: { uiLanguage: 'en' } };
      const unfinished = await page('full', open, { search: '?welcome=1' });
      await unfinished.unmount();
      const reload = await page('full', open, { search: '?welcome=1' });
      assert(guide(reload) && !(KEY in open.local), 'R21p: closing the tab without completing keeps the welcome for the next load');
      await reload.unmount();
    }

    // write/read failures keep the welcome screen with a visible error; the retry works and only then reveals the chosen section
    {
      const state = { session: [], history: [], local: { uiLanguage: 'en' }, failSet: true };
      const p = await page('full', state, { search: '?welcome=1' });
      await p.click(configureBtn(p));
      assert(guide(p) && main(p).hidden && T.en.failSave.test(p.q('[data-slot="onboarding-error"]').textContent) && !(KEY in state.local), 'R21q: a failed write keeps the welcome screen and the main interface hidden');
      assert(p.qa('[data-slot="welcome-actions"] button', guide(p)).every((b) => !b.disabled), 'R21r: action buttons are enabled again for a retry');
      state.failSet = false;
      await p.click(configureBtn(p));
      assert(!guide(p) && state.local[KEY] === true && selected(p) === 'saving' && p.doc.activeElement === activePanel(p), 'R21s: the retry succeeds and reveals Saving');
      await p.unmount();
      const ru = await page('full', { session: [], history: [], local: { uiLanguage: 'ru' }, failSet: true }, { search: '?welcome=1' });
      await ru.click(openBtn(ru));
      assert(T.ru.failSave.test(ru.q('[data-slot="onboarding-error"]').textContent), 'R21t: the failure is explained in Russian');
      await ru.unmount();
      const unreadable = await page('full', { session: [], history: [], local: { uiLanguage: 'en' }, failGet: true }, { search: '?welcome=1' });
      assert(guide(unreadable) && /Could not check whether you completed this guide|Не удалось проверить/.test(unreadable.q('[data-slot="onboarding-error"]')?.textContent || ''), 'R21u: an unreadable marker leaves the welcome open with a visible error');
      await unreadable.unmount();
    }

    // language switch keeps the welcome and the mounted draft
    {
      const p = await page('full', { session: [], history: [], local: { uiLanguage: 'en' } }, { search: '?welcome=1' });
      const input = p.q('#subfolderInput');
      await p.type(input, 'Draft folder');
      await p.U.act(async()=>{await p.language.setLanguage('ru');});
      await p.settle(6);
      assert(guide(p).textContent.includes(T.ru.menu) && openBtn(p)?.textContent.trim() === T.ru.open && p.q('#subfolderInput') === input && input.value === 'Draft folder', 'R21w: a language switch keeps the welcome and the mounted draft');
      await p.unmount();
    }

    // hidden Downloads does not acknowledge failures behind the welcome screen, nor while Overview is shown after dismissal
    {
      const state = { session: [unnamedFailure()], history: [], local: { uiLanguage: 'en' } };
      const p = await page('full', state, { search: '?welcome=1', hash: '#downloads' });
      const acks = () => p.calls.messages.filter((m) => m === 'FEEDBACK_MARK_SEEN').length;
      assert(acks() === 0, 'R21D: an install welcome over a Downloads deep link acknowledges nothing');
      state.session.push(unnamedFailure());
      for (const cb of state.changeListeners || []) cb({ imageSaverFeedbackV1: { newValue: {} } }, 'session');
      await p.settle(8);
      assert(acks() === 0, 'R21A: a failure arriving behind the welcome screen is not acknowledged');
      await p.click(openBtn(p));
      await p.settle(8);
      assert(acks() === 0 && selected(p) === 'history', 'R21E: Open MediaLatch shows Overview; Downloads stays unacknowledged');
      await p.mousedown(p.q('[data-section="downloads"]'));
      await p.settle(8);
      assert(acks() === 1, 'R21B: failures are acknowledged once Downloads is actually shown');
      await p.unmount();
    }
  }

  // =================================================================================================
  console.log('\n--- R22. UI-COMPLETION-01: settings lifecycle states ---');
  const btn22 = (p, label, from) => p.qa('button', from).find((b) => b.textContent.trim() === label);
  for (const lang of ['en', 'ru']) {
    const L = lang === 'en'
      ? { idle: 'No unsaved changes', unsaved: 'Unsaved changes', failed: 'Could not save the settings', load: 'Could not load settings', retry: 'Try again' }
      : { idle: 'Нет несохранённых изменений', unsaved: 'Несохранённые изменения', failed: 'Не удалось сохранить настройки', load: 'Не удалось загрузить настройки', retry: 'Повторить' };
    const state = { session: [], history: [], local: { uiLanguage: lang, subfolder: 'Stored' } };
    const p = await page('full', state, { hash: '#saving' });
    const status = () => p.q('#statusMessage');
    assert(status().getAttribute('data-type') === '' && status().textContent === '' && !p.q('#saveButton') && !status().querySelector('svg'), `R22a ${lang}: a freshly loaded form has no idle Save or status text`);
    await p.type(p.q('#subfolderInput'), 'Changed');
    assert(status().getAttribute('data-type') === 'dirty' && status().textContent.includes(L.unsaved), `R22b ${lang}: an edit is shown as unsaved`);
    await p.type(p.q('#subfolderInput'), 'Stored');
    assert(status().getAttribute('data-type') === '' && !p.q('#saveButton'), `R22c ${lang}: returning to the stored value removes the contextual action`);
    await p.mousedown(p.q('[data-section="embed"]'));
    await p.type(p.q('#subfolderInput'), 'Changed');
    assert(p.q('#settingsSaveBar') && status().getAttribute('data-type') === 'dirty', `R22d ${lang}: the unsaved mark is visible on the Embed tab too`);
    state.failSet = true;
    await p.click(p.q('#saveButton'));
    assert(status().getAttribute('data-type') === 'error' && status().textContent.includes(L.failed) && !p.q('#saveButton').disabled && state.local.subfolder === 'Stored', `R22e ${lang}: a failed save shows a lasting error and keeps the draft unsaved`);
    state.failSet = false;
    await p.click(p.q('#saveButton'));
    assert(status().getAttribute('data-type') === 'success' && state.local.subfolder === 'Changed' && !p.q('#saveButton'), `R22f ${lang}: the retry saves, announces success and removes the contextual action`);
    await p.unmount();

    const broken = { session: [], history: [], uiLanguage: lang, local: { uiLanguage: lang, subfolder: 'Mine' }, failGet: true };
    const b = await page('full', broken, { hash: '#saving' });
    await b.mousedown(b.tabs().find(t=>t.getAttribute('data-section')==='embed'));
    await b.mousedown(b.tabs().find(t=>t.getAttribute('data-section')==='saving'));
    const alerts = () => b.qa('[data-slot="settings-load-error"]');
    assert(alerts().length === 1 && alerts()[0].textContent.includes(lang === 'en' ? L.load : 'Не удалось загрузить настройки') && b.q('#subfolderInput').disabled && !b.q('#saveButton'), `R22g ${lang}: the active settings panel owns the read failure, and Save stays disabled`);
    assert(b.q('#statusMessage').textContent === ''&&messageCount(b,JSON.parse(read('lib/locales/'+lang+'.json'))['settings.error.load'])===1, `R22h ${lang}: the read failure appears once in the active settings panel`);
    broken.failGet = false;
    await b.click(btn22(b, L.retry, alerts()[0]));
    assert(alerts().length === 0 && !b.q('#subfolderInput').disabled && b.q('#subfolderInput').value === 'Mine' && b.calls.localSets.every((o) => !('subfolder' in o)), `R22i ${lang}: Retry reads the stored values through the same load, writing nothing`);
    assert(b.doc.activeElement === b.q('[role="tabpanel"][data-state="active"]'), `R22j ${lang}: focus moves to the recovered panel, not the page body`);
    await b.unmount();
  }

  // =================================================================================================
  console.log('\n--- R23. UI-COMPLETION-01: localized download failures and list recovery ---');
  {
    await localizedJobFailuresChecks();
    // a resolver failure the shared taxonomy leaves uncategorized is explained by its code
    {
      const batch = rec({ state: 'failed', filename: '', filenameKind: '', output: {}, failure: failure('resolve', 'unknown', { code: 'BATCH_LIMIT' }) });
      const p = await page('full', { session: [batch], history: [], local: { uiLanguage: 'en' } }, { hash: '#downloads' });
      assert(p.rows()[0]?.textContent.includes('Post exceeds the file limit'), 'R23e: a batch-limit failure is explained instead of "Reason not determined"');
      await p.unmount();
    }
    // list failure: retained cards, explicit retry, distinct from loading and empty
    for (const kind of ['quick', 'full']) {
      const state = { session: [], history: [], local: { uiLanguage: 'en' }, jobs: [{ id: 'job-live', filename: 'live.mp4', state: 'receiving', received: 1024, total: 4096, speed: 512 }] };
      const p = await page(kind, state, kind === 'full' ? { hash: '#downloads' } : {});
      assert(p.qa('[data-job]').length === 1 && !p.q('[data-slot="downloads-error"]'), `R23f ${kind}: the list loads`);
      state.failMessages = true;
      for (const cb of state.msgListeners || []) cb({ action: 'DOWNLOADS_CHANGED' });
      await p.settle(6);
      const alert = p.q('[data-slot="downloads-error"]');
      assert(alert && alert.textContent.includes('Downloads could not be loaded') && p.qa('[data-job]').length === 1 && p.q('progress[value="1024"]') && !p.q('[data-slot="empty"]'), `R23g ${kind}: a failed refresh keeps the card and its progress and is not shown as empty`);
      const retry = p.qa('button', alert).find((x) => x.textContent.trim() === 'Try again');
      assert(retry && !retry.disabled, `R23h ${kind}: the list error offers Try again`);
      await p.click(retry);
      assert(p.q('[data-slot="downloads-error"]') && p.qa('[data-job]').length === 1, `R23i ${kind}: a failing retry keeps the error and the card`);
      state.failMessages = false;
      state.jobs = [];
      await p.click(p.qa('button', p.q('[data-slot="downloads-error"]')).find((x) => x.textContent.trim() === 'Try again'));
      assert(!p.q('[data-slot="downloads-error"]') && p.q('[data-slot="empty"]'), `R23j ${kind}: a successful retry clears the error and shows the real (empty) list`);
      assert(p.doc.activeElement === p.q('section[aria-label="Downloads"]'), `R23j2 ${kind}: focus moves to the recovered list`);
      await p.unmount();
      const first = await page(kind, { session: [], history: [], local: { uiLanguage: 'en' }, failMessages: true }, kind === 'full' ? { hash: '#downloads' } : {});
      assert(first.q('[data-slot="downloads-error"]') && !first.q('[data-slot="empty"]') && !first.text().includes('Loading downloads'), `R23k ${kind}: a failed first load is an error, not loading or empty`);
      await first.unmount();
    }
  }

  // =================================================================================================
  console.log('\n--- R24. UI-COMPLETION-01 follow-up: truthful save status, overlapping retry, matched failure texts ---');
  for (const lang of ['en', 'ru']) for (const tab of ['saving', 'embed']) {
    const L = lang === 'en' ? { unsaved: 'Unsaved changes', saved: 'Settings saved' } : { unsaved: 'Несохранённые изменения', saved: 'Настройки сохранены' };
    const state = { session: [], history: [], local: { uiLanguage: lang, subfolder: 'Stored', xShareHost: 'fixupx.com' } };
    const p = await page('full', state, { hash: '#' + tab });
    const status = () => p.q('#statusMessage');
    // the draft edit for each tab: the folder field on Saving, a share host on Embed (the Radix select writes through setField)
    const edit = async (n) => {
      if (tab === 'saving') await p.type(p.q('#subfolderInput'), 'Folder' + n);
      else { await p.U.act(async () => { p.settings.setField('xShareHost', n % 2 ? 'x.com' : 'cunnyx.com'); }); await p.settle(2); }
    };
    // clean save shows success
    await edit(1);
    await p.click(p.q('#saveButton'));
    assert(status().getAttribute('data-type') === 'success' && status().textContent.includes(L.saved), `R24a ${lang}/${tab}: a clean save still shows success`);
    // sequence 1: save, then edit immediately: unsaved replaces the stale success at once
    await edit(2);
    assert(status().getAttribute('data-type') === 'dirty' && status().textContent.includes(L.unsaved) && !status().textContent.includes(L.saved), `R24b ${lang}/${tab}: an edit right after a successful save shows unsaved changes, not "saved"`);
    // sequence 2: edit during an awaited save: saving while pending, then unsaved (not "saved") once it completes
    let release;
    state.setGate = new Promise((r) => { release = r; });
    await p.click(p.q('#saveButton'));
    assert(status().getAttribute('data-type') === 'saving', `R24c ${lang}/${tab}: the awaited write shows saving`);
    await edit(3);
    assert(status().getAttribute('data-type') === 'saving', `R24d ${lang}/${tab}: saving keeps precedence while the write is pending`);
    release(); state.setGate = null;
    await p.settle(6);
    assert(status().getAttribute('data-type') === 'dirty' && status().textContent.includes(L.unsaved), `R24e ${lang}/${tab}: after the awaited save the edit made meanwhile is shown as unsaved`);
    // a failure keeps precedence over the unsaved mark
    state.failSet = true;
    await p.click(p.q('#saveButton'));
    assert(status().getAttribute('data-type') === 'error', `R24f ${lang}/${tab}: a failed save shows its error, not just unsaved`);
    state.failSet = false;
    await p.click(p.q('#saveButton'));
    assert(status().getAttribute('data-type') === 'success', `R24g ${lang}/${tab}: the clean retry shows success again`);
    await p.unmount();
  }

  // overlapping list refresh: all four older-automatic -> queued-retry outcomes. Retry stays the same focused, busy control until its
  // own read finished; failure leaves it focused and usable, success hands focus to the recovered list; cards are retained throughout
  for (const kind of ['quick', 'full']) for (const auto of ['ok', 'fail']) for (const queued of ['ok', 'fail']) {
    const tag = `${kind}/auto-${auto}/queued-${queued}`;
    const state = { session: [], history: [], local: { uiLanguage: 'en' }, jobs: [{ id: 'job-live', filename: 'live.mp4', state: 'receiving', received: 1024, total: 4096, speed: 512 }] };
    const p = await page(kind, state, kind === 'full' ? { hash: '#downloads' } : {});
    const fire = () => { for (const cb of state.msgListeners || []) cb({ action: 'DOWNLOADS_CHANGED' }); };
    const reads = () => p.calls.messages.filter((m) => m === 'DOWNLOADS_LIST').length;
    const alertBox = () => p.q('[data-slot="downloads-error"]');
    const retryBtn = () => alertBox() && p.qa('button', alertBox()).find((x) => x.textContent.trim() === 'Try again');
    // the list becomes unavailable
    state.downloadGates = [Promise.resolve('fail')];
    fire();
    await p.settle(6);
    assert(retryBtn() && p.qa('[data-job]').length === 1, `R24h ${tag}: the list error offers Try again and keeps the card`);
    // an automatic refresh is in flight when the user activates Retry from the keyboard; both reads are held
    let finishAuto, finishQueued;
    state.downloadGates = [new Promise((r) => { finishAuto = r; }), new Promise((r) => { finishQueued = r; })];
    fire();
    await p.settle(2);
    const button = retryBtn();
    button.focus();
    await p.key(button, 'Enter');
    await p.click(button); // a native button activates on Enter with a click event
    assert(p.doc.activeElement === button && button.getAttribute('aria-disabled') === 'true' && !button.disabled, `R24i ${tag}: while the automatic refresh is pending Retry is busy but keeps focus`);
    const readsBusy = reads();
    await p.click(button);
    await p.settle(2);
    assert(reads() === readsBusy, `R24i2 ${tag}: activating the busy Retry again requests nothing more`);
    // the older automatic read finishes first
    finishAuto(auto);
    await p.settle(8);
    assert(retryBtn() === button && p.doc.activeElement === button && button.getAttribute('aria-disabled') === 'true' && p.qa('[data-job]').length === 1, `R24p ${tag}: after the automatic read the same Retry is still busy and focused; the card stays`);
    if (auto === 'ok') assert(alertBox() && !alertBox().textContent.includes('Downloads could not be loaded') && alertBox().textContent.includes('Loading downloads'), `R24q ${tag}: a successful background read is not presented as a failure while the retry is pending`);
    // then the queued user retry finishes
    finishQueued(queued);
    await p.settle(8);
    if (queued === 'ok') {
      assert(!alertBox() && p.doc.activeElement === p.q('section[aria-label="Downloads"]') && p.qa('[data-job]').length === 1, `R24j ${tag}: once the queued read succeeds, focus moves to the recovered list and the card stays`);
    } else {
      assert(retryBtn() === button && p.doc.activeElement === button && button.getAttribute('aria-disabled') === 'false' && alertBox()?.textContent.includes('Downloads could not be loaded') && p.qa('[data-job]').length === 1, `R24k ${tag}: a failed recovery leaves the same Retry focused and usable, the failure visible and the card in place`);
    }
    assert(reads() === readsBusy + 1, `R24l ${tag}: exactly one read was requested by the retry, after the automatic one`);
    await p.unmount();
  }

  // matched job + feedback record: the row, the expanded details and the manager card explain the same code
  for (const lang of ['en', 'ru']) for (const [code, title] of [['STORAGE_QUOTA', lang === 'en' ? 'Local storage is full' : 'Локальное хранилище заполнено'], ['PREPARED_FILE_MISSING', lang === 'en' ? 'Prepared file unavailable' : 'Готовый файл недоступен'], ['RATE_LIMIT', lang === 'en' ? 'Too many requests' : 'Слишком много запросов']]) {
    const record = rec({ state: 'failed', filename: 'clip.mp4', filenameKind: 'intended', output: { type: 'video', ext: '.mp4', evidence: 'filename_hint' }, failure: failure('download', code === 'RATE_LIMIT' ? 'rate_limited' : 'download_interrupted', { code }) });
    const jobs = [{ id: 'job-match', op: record.id, filename: 'clip.mp4', state: 'failed', received: 2048, total: 4096, speed: 0, error: code, ready: false }];
    const p = await page('full', { session: [record], history: [], jobs, local: { uiLanguage: lang } }, { search: '?op=' + record.id, hash: '#downloads' });
    const row = p.rows()[0];
    const details = p.q('[data-slot="result-details"]');
    const contradict = lang === 'en' ? /Chrome stopped downloading/ : /Chrome остановил загрузку/;
    assert(row && row.querySelector('[data-slot="job-error-summary"]').textContent === title, `R24m ${lang}/${code}: the manager card explains the code compactly`);
    assert(details && details.querySelector('[data-slot="title"]').textContent.includes(title) && !contradict.test(details.textContent), `R24n ${lang}/${code}: the expanded details say the same, without the generic Chrome interruption text`);
    assert(details.textContent.includes(code), `R24o ${lang}/${code}: the recorded code stays visible as evidence`);
    await p.unmount();
  }

  // =================================================================================================
  console.log('\n--- R25. UI-MATCH-09: author-folder chips ---');
  {
    const L = { en: 'Author folders', ru: 'Папки авторов' };
    const SERVICES = 'x.com|Reddit|Pixiv|VK|RedGIFs|Instagram|TikTok|Booru', SITES = 'x,reddit,pixiv,vk,redgifs,instagram,tiktok';
    const chip = (p, key) => p.q(`[data-slot="author-chip"][data-service="${key}"]`);
    const chips = (p) => p.qa('[data-slot="author-chip"]');
    const pressed = (p) => chips(p).filter((c) => c.getAttribute('aria-pressed') === 'true').map((c) => c.textContent.trim()).join(', ');
    for (const lang of ['en', 'ru']) for (const theme of ['obsidian', 'sakura', 'dark', 'light']) {
      const p = await page('full', { session: [], history: [], local: { uiLanguage: lang, uiTheme: theme } }, { hash: '#saving' });
      assert(p.q('[role="group"][aria-labelledby="authorFoldersLabel"]') && p.q('#authorFoldersLabel').textContent === L[lang] && chips(p).map((c) => c.textContent.trim()).join('|') === SERVICES && chips(p).every((c) => c.tagName === 'BUTTON' && c.getAttribute('aria-pressed') === 'false' && !c.disabled), `R25a ${lang}/${theme}: eight labelled toggle buttons, all off by default`);
      assert(pressed(p) === '' && !p.q('#xAuthorFolders') && !p.q('#authorFoldersTrigger'), `R25b ${lang}/${theme}: defaults are off; neither the old switch nor the old menu button exists`);
      // real bundled brand marks, never letter placeholders
      const marks = chips(p).filter(c=>c.getAttribute('data-service')!=='booruAuthorFolders').map((c) => c.querySelector('svg[data-slot="embed-icon"]'));
      assert(marks.every(Boolean) && marks.map((m) => m.getAttribute('data-site')).join() === SITES && marks.every((m) => m.querySelector('path') && m.getAttribute('aria-hidden') === 'true') && !chips(p).some((c) => /(^| )before:content/.test(c.innerHTML)), `R25b2 ${lang}/${theme}: each chip carries its real SVG mark`);
      await p.unmount();
    }
    // the existing x.com choice survives; the other services default off
    {
      const p = await page('full', { session: [], history: [], local: { uiLanguage: 'en', xAuthorFolders: true } }, { hash: '#saving' });
      assert(pressed(p) === 'x.com' && p.q('#folderPreviewPath').textContent.includes('username/photo.jpg'), 'R25c: a stored x.com choice is shown and kept');
      await p.unmount();
    }
    // several independent choices are drafts until the explicit Save; a failed Save keeps them; reopening shows the stored state
    {
      const state = { session: [], history: [], local: { uiLanguage: 'en', xAuthorFolders: true, folderOrganizationMode: 'by_site_and_type' } };
      const p = await page('full', state, { hash: '#saving' });
      assert(chips(p).every((c) => c.tabIndex !== -1) && p.q('#settingsSaveBar'), 'R25d: every chip is a focusable button (Enter/Space activate a native button) and the one Save is available');
      await p.click(chip(p, 'xAuthorFolders'));
      await p.click(chip(p, 'redditAuthorFolders'));
      await p.click(chip(p, 'pixivAuthorFolders'));
      assert(chip(p, 'redditAuthorFolders').getAttribute('aria-pressed') === 'true' && chip(p, 'pixivAuthorFolders').getAttribute('aria-pressed') === 'true' && chip(p, 'xAuthorFolders').getAttribute('aria-pressed') === 'false', 'R25f: several chips toggle independently');
      assert(pressed(p) === 'Reddit, Pixiv' && p.q('#folderPreviewPath').textContent.includes('reddit/username/Image/') && p.calls.localSets.length === 0 && p.q('#statusMessage').getAttribute('data-type') === 'dirty', 'R25g: a draft: example follows, nothing is written, unsaved is shown');
      state.failSet = true;
      await p.click(p.q('#saveButton'));
      assert(pressed(p) === 'Reddit, Pixiv' && state.local.redditAuthorFolders === undefined && p.q('#statusMessage').getAttribute('data-type') === 'error', 'R25i: a failed save keeps the choices as an unsaved draft');
      state.failSet = false;
      await p.click(p.q('#saveButton'));
      assert(state.local.xAuthorFolders === false && state.local.redditAuthorFolders === true && state.local.pixivAuthorFolders === true && Object.keys(state.local).filter((k) => /AuthorFolders$/.test(k)).length >= 3, 'R25j: explicit Save writes the changed choices under the same keys');
      await p.unmount();
      const again = await page('full', state, { hash: '#saving' });
      assert(pressed(again) === 'Reddit, Pixiv', 'R25k: the saved choices are shown after reopening');
      await again.unmount();
    }
    // Pixiv only: the example names the author with its user id; all off: no author folder
    {
      const p = await page('full', { session: [], history: [], local: { uiLanguage: 'ru', pixivAuthorFolders: true, folderOrganizationMode: 'by_site_and_type' } }, { hash: '#saving' });
      assert(p.q('#folderPreviewPath').textContent.includes('pixiv/Автор (12345678)/Image/') && pressed(p) === 'Pixiv', 'R25l: a Pixiv-only choice shows the name + id example (RU)');
      await p.click(chip(p, 'pixivAuthorFolders'));
      assert(chip(p, 'pixivAuthorFolders').getAttribute('aria-pressed') === 'false' && pressed(p) === '' && p.q('#folderPreviewPath').textContent.endsWith('/x/Image/photo.jpg'), 'R25n: no choice means the usual layout');
      await p.unmount();
    }
  }

  // Instagram preview host: a real dropdown choice, draft/save failure/retry and reopened preference.
  for (const lang of ['en', 'ru']) {
    const state = { session: [], history: [], local: { uiLanguage: lang } };
    const p = await page('full', state, { hash: '#embed' });
    await p.key(p.q('#igShareHostSelect'), 'Enter'); await p.settle();
    const option = p.qa('[role="option"]').find((n) => n.textContent.startsWith('kkclip.com'));
    assert(option && p.qa('[role="option"]').length === 4, `R26a ${lang}: Instagram exposes kkclip alongside the existing three choices`);
    await p.key(option, 'Enter');
    assert(p.q('#igShareHostSelect').textContent === 'kkclip.com' && p.calls.localSets.length === 0 && p.q('#settingsSaveBar').getAttribute('data-state') === 'dirty', `R26b ${lang}: selecting kkclip remains an unsaved draft`);
    await p.mousedown(p.q('[data-section="saving"]')); await p.mousedown(p.q('[data-section="embed"]'));
    const igHelp = p.q('[data-slot="embed"] button[data-slot="embed-help"]');
    await p.U.act(async () => { igHelp.focus(); await sleep(0); }); await p.settle(3);
    assert(p.q('#igShareHostSelect').textContent === 'kkclip.com' && p.q('[data-slot="tooltip-content"]').textContent.includes('kkclip.com') && p.q('#settingsSaveBar').getAttribute('data-state') === 'dirty', `R26c ${lang}: navigation retains the choice and the localized bubble names the service without touching the draft`);
    await p.key(igHelp, 'Escape'); await p.U.act(async () => { igHelp.blur(); await sleep(0); }); await p.settle(3);
    state.failSet = true; await p.click(p.q('#saveButton'));
    assert(p.q('#igShareHostSelect').textContent === 'kkclip.com' && state.local.igShareHost === undefined && p.q('#statusMessage').getAttribute('data-type') === 'error', `R26d ${lang}: failed Save retains the kkclip draft and error`);
    state.failSet = false; await p.click(p.q('#saveButton'));
    assert(state.local.igShareHost === 'kkclip.com' && (state.local.xShareHost ?? 'fixupx.com') === 'fixupx.com' && (state.local.ttShareHost ?? 'tnktok.com') === 'tnktok.com' && (state.local.youtubeShareHost ?? 'koutube.com') === 'koutube.com', `R26e ${lang}: explicit Save persists kkclip without changing other defaults`);
    await p.unmount(); const again = await page('full', state, { hash: '#embed' });
    assert(again.q('#igShareHostSelect').textContent === 'kkclip.com', `R26f ${lang}: reopened settings show the saved kkclip choice`); await again.unmount();
  }

  // MANAGER-BATCH-PROGRESS-01: one compact summary per post batch in the shared download panel, rows keep their own actions.
  {
    const T = {
      en: { title: 'x.com post', saved: (s, c) => `Saved ${s} of ${c}`, all: (c) => `All ${c} files saved`, failed: (n) => `${n} failed`, remaining: (n) => `${n} in progress`, skipped: (n) => `${n} skipped`, cancelled: (n) => `${n} cancelled`, retry: 'Retry download', cancel: 'Cancel download' },
      ru: { title: 'Пост x.com', saved: (s, c) => `Сохранено ${s} из ${c}`, all: (c) => `Все файлы сохранены (${c})`, failed: (n) => `ошибок: ${n}`, remaining: (n) => `в работе: ${n}`, skipped: (n) => `пропущено: ${n}`, cancelled: (n) => `отменено: ${n}`, retry: 'Повторить загрузку', cancel: 'Отменить загрузку' }
    };
    const job = (id, state, over = {}) => ({ id, filename: id + '.png', state, received: state === 'complete' ? 2048 : 1024, total: state === 'receiving' ? 4096 : 2048, speed: state === 'receiving' ? 512 : 0, error: state === 'failed' ? 'NETWORK_FAILED' : '', ...over });
    const batch = (over = {}) => ({ id: 'batch-1', site: 'x', count: 4, saved: 2, failed: 1, cancelled: 0, skipped: 0, remaining: 1, createdAt: 5, ...over });
    for (const lang of ['en', 'ru']) for (const kind of ['quick', 'full']) {
      const t = T[lang];
      const mk = (state) => page(kind, { session: [], history: [], local: { uiLanguage: lang }, ...state }, kind === 'full' ? { hash: '#downloads' } : {});
      // mixed, still running: counts, member rows after the summary, an unrelated row elsewhere, row actions intact
      {
        const p = await mk({ jobs: [job('single', 'complete'), job('m1', 'complete', { batch: 'batch-1' }), job('m2', 'failed', { batch: 'batch-1' }), job('m3', 'receiving', { batch: 'batch-1' })], batches: [batch()] });
        const summaries = p.qa('[data-slot="batch-summary"]');
        assert(summaries.length === 1 && summaries[0].querySelector('[role="status"]').textContent.replace(/\s+/g, ' ').trim() === `${t.title} · ${t.saved(2, 4)} · ${t.failed(1)} · ${t.remaining(1)}`, `R27a ${kind}/${lang}: one localized summary with distinct saved / failed / in-progress counts (${summaries[0] && summaries[0].textContent})`);
        const postRows=p.qa('[data-slot="batch-jobs"] > li').map(n=>n.getAttribute('data-job'));
        assert(postRows.join(',')==='m1,m2,m3' && p.q('[data-slot="site-jobs"] > [data-job="single"]') && !p.q('[data-slot="batch-jobs"] [data-job="single"]'), `R27b ${kind}/${lang}: the post contains only its own ordered rows; the unrelated row is directly under its site`);
        assert(p.qa('[data-job]').length === 4 && p.q('[data-job="m2"] button[aria-label="' + t.retry + '"]') && p.q('[data-job="m3"] button[aria-label="' + t.cancel + '"]') && p.q('progress[value="1024"]'), `R27c ${kind}/${lang}: individual rows keep their progress and Cancel / Retry`);
        assert(!/\/s|%|MB|KB|[0-9] s\b/.test(summaries[0].querySelector('[role="status"]').textContent) && !summaries[0].querySelector('progress, a, [role="status"] button') && [...summaries[0].querySelectorAll('button')].every((b) => ['batch-cancel','batch-toggle','batch-retry'].includes(b.getAttribute('data-slot'))), `R27d ${kind}/${lang}: the status line has no byte, speed, percentage or ETA and no control; the summary offers disclosure and safe cancel/retry actions`);
        await p.unmount();
      }
      // finished: all saved is only said when every file is saved; a mixed result is a count, not "complete"
      {
        const all = await mk({ jobs: [job('a', 'complete', { batch: 'batch-1' }), job('b', 'complete', { batch: 'batch-1' }), job('c', 'complete', { batch: 'batch-1' })], batches: [batch({ count: 3, saved: 3, failed: 0, remaining: 0 })] });
        assert(all.q('[data-slot="batch-summary"] [role="status"]').textContent.replace(/\s+/g, ' ').trim() === `${t.title} · ${t.all(3)}`, `R27e ${kind}/${lang}: every file saved`);
        await all.unmount();
        const mixed = await mk({ jobs: [job('a', 'complete', { batch: 'batch-1' }), job('b', 'failed', { batch: 'batch-1' }), job('c', 'cancelled', { batch: 'batch-1', error: 'CANCELLED' })], batches: [batch({ count: 5, saved: 1, failed: 2, cancelled: 1, skipped: 1, remaining: 0 })] });
        const text = mixed.q('[data-slot="batch-summary"] [role="status"]').textContent.replace(/\s+/g, ' ').trim();
        assert(text === `${t.title} · ${t.saved(1, 5)} · ${t.failed(2)} · ${t.cancelled(1)} · ${t.skipped(1)}` && !text.includes(t.all(5)), `R27f ${kind}/${lang}: finished with failures says what was saved, never "all saved" (${text})`);
        await mixed.unmount();
      }
      // no summary without a batch (older worker), without a member row once finished (no orphan), but one while a slot is unfinished
      {
        const none = await mk({ jobs: [job('a', 'complete')] });
        assert(!none.q('[data-slot="batch-summary"]') && none.qa('[data-job]').length === 1, `R27g ${kind}/${lang}: a reply without batches shows rows only`);
        await none.unmount();
        const orphan = await mk({ jobs: [job('a', 'complete')], batches: [batch({ saved: 4, failed: 0, remaining: 0 })] });
        assert(!orphan.q('[data-slot="batch-summary"]'), `R27h ${kind}/${lang}: a finished batch whose rows are gone has no summary`);
        await orphan.unmount();
        const early = await mk({ jobs: [], batches: [batch({ saved: 0, failed: 0, remaining: 4 })] });
        assert(early.q('[data-slot="batch-summary"]') && !early.q('[data-slot="empty"]') && early.q('[data-slot="batch-summary"]').textContent.includes(t.remaining(4)), `R27i ${kind}/${lang}: a batch with only proven, unstarted slots is shown, not an empty list`);
        await early.unmount();
      }
      // site text is rendered as text; two batches are two summaries
      {
        const two = await mk({ jobs: [job('a', 'complete', { batch: 'batch-1' }), job('b', 'receiving', { batch: 'batch-2' })], batches: [batch({ saved: 1, failed: 0, remaining: 0, count: 1 }), batch({ id: 'batch-2', site: '<img src=x onerror=alert(1)>', count: 1, saved: 0, failed: 0, remaining: 1 })] });
        assert(two.qa('[data-slot="batch-summary"]').length === 2 && !two.q('[data-slot="batch-summary"] img') && two.text().includes('<img src=x onerror=alert(1)>'), `R27j ${kind}/${lang}: separate batches have separate summaries; page-derived text stays text`);
        await two.unmount();
      }
    }
    // clearing finished rows removes the summary with its last row (full manager has per-row removal and clearing)
    for (const lang of ['en', 'ru']) {
      const state = { session: [], history: [], local: { uiLanguage: lang }, jobs: [{ ...job('a', 'complete', { batch: 'batch-1' }) }, { ...job('b', 'complete', { batch: 'batch-1' }) }], batches: [batch({ count: 2, saved: 2, failed: 0, remaining: 0 })] };
      const p = await page('full', state, { hash: '#downloads' });
      assert(p.q('[data-slot="batch-summary"]'), `R27k ${lang}: the summary is listed with its rows`);
      await p.click(p.q('[data-slot="queue-clear-finished"]'));await p.click(p.q('[data-slot="queue-clear-confirm"]'));await p.settle(6);
      assert(!p.q('[data-slot="batch-summary"]') && p.qa('[data-job]').length === 0 && p.q('[data-slot="empty"]'), `R27l ${lang}: after clearing, neither the rows nor the summary come back`);
      await p.unmount();
    }
  }

  // MANAGER-BATCH-PROGRESS-02: Pixiv and Pawchive groups use the same summary with their own label; a partly imported post is qualified and never says all saved.
  {
    const T = {
      en: { saved: (s, c) => `Saved ${s} of ${c}`, all: (c) => `All ${c} files saved`, failed: (n) => `${n} failed`, remaining: (n) => `${n} in progress`, partial: 'some originals are not available on the site', title: { x: 'x.com post', reddit: 'Reddit post', pixiv: 'Pixiv post', pawchive: 'Pawchive post' }, retry: 'Retry download' },
      ru: { saved: (s, c) => `Сохранено ${s} из ${c}`, all: (c) => `Все файлы сохранены (${c})`, failed: (n) => `ошибок: ${n}`, remaining: (n) => `в работе: ${n}`, partial: 'часть оригиналов недоступна на сайте', title: { x: 'Пост x.com', reddit: 'Пост Reddit', pixiv: 'Пост Pixiv', pawchive: 'Пост Pawchive' }, retry: 'Повторить загрузку' },
    };
    const job = (id, state, over = {}) => ({ id, filename: id + '.png', state, received: state === 'complete' ? 2048 : 1024, total: state === 'receiving' ? 4096 : 2048, speed: state === 'receiving' ? 512 : 0, error: state === 'failed' ? 'NETWORK_FAILED' : '', ...over });
    const batch = (over = {}) => ({ id: 'batch-g', site: 'pixiv', count: 4, saved: 2, failed: 1, cancelled: 0, skipped: 0, remaining: 1, createdAt: 5, ...over });
    for (const lang of ['en', 'ru']) for (const kind of ['quick', 'full']) {
      const t = T[lang];
      const mk = (state) => page(kind, { session: [], history: [], local: { uiLanguage: lang }, ...state }, kind === 'full' ? { hash: '#downloads' } : {});
      const text = (p) => p.q('[data-slot="batch-summary"] [role="status"]').textContent.replace(/\s+/g, ' ').trim();
      const rows = (extra) => [job('m1', 'complete', { batch: 'batch-g', ...extra }), job('m2', 'failed', { batch: 'batch-g' }), job('m3', 'receiving', { batch: 'batch-g' })];
      for (const site of ['pixiv', 'pawchive']) {
        const p = await mk({ jobs: rows(), batches: [batch({ site })] });
        assert(p.qa('[data-slot="batch-summary"]').length === 1 && text(p) === `${t.title[site]} · ${t.saved(2, 4)} · ${t.failed(1)} · ${t.remaining(1)}`, `R28a ${kind}/${lang}/${site}: one summary with the service's own label and the committed counts (${text(p)})`);
        assert(p.q('[data-job="m2"] button[aria-label="' + t.retry + '"]') && p.qa('[data-job]').length === 3 && !p.q('[data-slot="batch-summary"] [role="status"] button, [data-slot="batch-summary"] a, [data-slot="batch-summary"] progress'), `R28b ${kind}/${lang}/${site}: the file rows keep their own actions and the status line has no control`);
        await p.unmount();
      }
      const all = await mk({ jobs: [job('a', 'complete', { batch: 'batch-g' }), job('b', 'complete', { batch: 'batch-g' }), job('c', 'complete', { batch: 'batch-g' })], batches: [batch({ site: 'pixiv', count: 3, saved: 3, failed: 0, remaining: 0 })] });
      assert(text(all) === `${t.title.pixiv} · ${t.all(3)}`, `R28c ${kind}/${lang}: every Pixiv page saved`);
      await all.unmount();
      const partialDone = await mk({ jobs: [job('a', 'complete', { batch: 'batch-g' }), job('b', 'complete', { batch: 'batch-g' }), job('c', 'complete', { batch: 'batch-g' })], batches: [batch({ site: 'pawchive', count: 3, saved: 3, failed: 0, remaining: 0, partial: true })] });
      assert(text(partialDone) === `${t.title.pawchive} · ${t.saved(3, 3)} · ${t.partial}` && !text(partialDone).includes(t.all(3)), `R28d ${kind}/${lang}: a partly imported Pawchive post says what was saved and that some originals were not imported, never "all saved" (${text(partialDone)})`);
      await partialDone.unmount();
      const partialRun = await mk({ jobs: [job('a', 'complete', { batch: 'batch-g' }), job('b', 'receiving', { batch: 'batch-g' })], batches: [batch({ site: 'pawchive', count: 3, saved: 1, failed: 0, remaining: 2, partial: true })] });
      assert(text(partialRun) === `${t.title.pawchive} · ${t.saved(1, 3)} · ${t.remaining(2)} · ${t.partial}`, `R28e ${kind}/${lang}: a running partial group keeps its counts and the qualifier (${text(partialRun)})`);
      await partialRun.unmount();
      const complete = await mk({ jobs: [job('a', 'complete', { batch: 'batch-g' }), job('b', 'complete', { batch: 'batch-g' })], batches: [batch({ site: 'pawchive', count: 2, saved: 2, failed: 0, remaining: 0 })] });
      assert(text(complete) === `${t.title.pawchive} · ${t.all(2)}`, `R28f ${kind}/${lang}: a post with nothing missing says all files saved`);
      await complete.unmount();
      const legacy = await mk({ jobs: [job('a', 'complete', { batch: 'batch-g' })], batches: [batch({ site: 'reddit', count: 1, saved: 1, failed: 0, remaining: 0 }), batch({ id: 'batch-h', site: 'x', count: 1, saved: 1, failed: 0, remaining: 0 })] });
      assert(legacy.qa('[data-slot="batch-summary"]').length >= 1 && legacy.text().includes(t.title.reddit), `R28g ${kind}/${lang}: the earlier X and Reddit labels are unchanged`);
      await legacy.unmount();
    }
  }

  // Site groups contain every single/batch save; new requests promote/reuse their owning site in both surfaces.
  for(const lang of ['en','ru'])for(const kind of ['quick','full']) {
    const batch={id:'post-x',site:'x',createdAt:10,count:2,saved:2,failed:0,cancelled:0,skipped:0,remaining:0};
    const j=(id,site,createdAt,over={})=>({id,site,createdAt,filename:id+'.png',state:'complete',received:2048,total:2048,speed:0,error:'',...over});
    const state={session:[],history:[],local:{uiLanguage:lang},batches:[batch],jobs:[j('x-last','x',100,{batch:'post-x',batchIndex:1}),j('reddit-old','reddit.com',20),j('x-single','x.com',15),j('x-first','twitter.com',12,{batch:'post-x',batchIndex:0}),j('pixiv-old','pixiv',5)]};
    const p=await page(kind,state,{hash:'#downloads'}),group=(site)=>p.q(`[data-slot="site-group"][data-site="${site}"]`),toggle=(site)=>group(site).querySelector('[data-slot="site-toggle"]'),content=(site)=>group(site).querySelector('[data-slot="site-jobs"]').closest('[data-preserve-content]');
    const order=()=>p.qa('[data-slot="download-jobs"] > li').map(n=>n.getAttribute('data-site')).join();
    const refresh=async()=>{await p.U.act(async()=>{for(const cb of state.msgListeners||[])cb({action:'DOWNLOADS_CHANGED'});await sleep(5)});await p.settle(5)};
    assert(order()==='reddit,x,pixiv' && p.qa('[data-slot="site-group"]').length===3,`S1 ${kind}/${lang}: one group per owning site including canonical aliases`);
    assert(group('x').querySelectorAll('[data-job]').length===3 && group('x').querySelector('[data-job="x-single"]') && !group('x').querySelector('[data-job="reddit-old"]'),`S2 ${kind}/${lang}: single and batch X downloads share one group without foreign files`);
    assert([...group('x').querySelectorAll('[data-job]')].map(n=>n.getAttribute('data-job')).join()==='x-single,x-first,x-last',`S3 ${kind}/${lang}: recent singles first; batch members in original source order`);
    assert(p.qa('[data-slot="site-toggle"]').map(t=>t.getAttribute('aria-expanded')).join()==='true,false,false' && content('reddit').getAttribute('aria-hidden')==='false' && content('x').getAttribute('aria-hidden')==='true' && content('x').hasAttribute('inert'),`S4 ${kind}/${lang}: the newest site group starts open so its saved rows are visible; older terminal groups start folded`);
    await p.click(toggle('x'));toggle('x').focus();
    assert(content('x').getAttribute('aria-hidden')==='false' && !content('x').hasAttribute('inert') && group('x').querySelector('[data-slot="batch-toggle"]') && !group('x').querySelector('[data-slot="singles-toggle"]') && p.calls.messages.filter(m=>m==='DOWNLOADS_COMMAND').length===0,`S5 ${kind}/${lang}: site disclosure reveals direct single rows and the post group without a queue command`);
    await p.click(toggle('x'));assert(content('x').getAttribute('aria-hidden')==='true' && content('x').hasAttribute('inert') && p.doc.activeElement===toggle('x'),`S6 ${kind}/${lang}: collapse retains trigger focus`);
    state.jobs.push(j('x-new','twitter.com',30,{state:'receiving',total:4096}));await refresh();
    assert(order()==='x,reddit,pixiv' && p.qa('[data-slot="site-group"]').length===3 && group('x').querySelectorAll('[data-job]').length===4,`S7 ${kind}/${lang}: a new X single promotes and reuses X's existing group`);
    assert(toggle('x').getAttribute('aria-expanded')==='true' && content('x').getAttribute('aria-hidden')==='false' && !content('x').hasAttribute('inert'),`S8 ${kind}/${lang}: new activity reopens the existing site without moving focus`);
    state.jobs=state.jobs.map(j=>j.id==='x-new'?{...j,state:'complete',received:4096,total:4096}:j);await refresh();
    assert(order()==='x,reddit,pixiv' && toggle('x').getAttribute('aria-expanded')==='true',`S9 ${kind}/${lang}: progress/completion does not reorder or auto-fold`);
    state.jobs.push(j('pixiv-new','www.pixiv.net',40));await refresh();assert(order()==='pixiv,x,reddit' && p.qa('[data-slot="site-group"]').length===3,`S10 ${kind}/${lang}: switching to Pixiv promotes its same site group`);
    state.jobs.push(j('reddit-new','reddit',50,{state:'failed',error:'NETWORK_FAILED'}));await refresh();assert(order()==='reddit,pixiv,x' && group('reddit').querySelectorAll('[data-job]').length===2 && group('reddit').querySelector('button[title="'+(lang==='en'?'Retry download':'Повторить загрузку')+'"]'),`S11 ${kind}/${lang}: returning to Reddit promotes/reuses it; failed row keeps Retry`);
    await p.unmount();const again=await page(kind,state,{hash:'#downloads'});assert(again.qa('[data-slot="download-jobs"] > li').map(n=>n.getAttribute('data-site')).join()==='reddit,pixiv,x' && again.qa('[data-slot="site-toggle"]').map(t=>t.getAttribute('aria-expanded')).join()==='true,false,false',`S12 ${kind}/${lang}: reopen reconstructs site order, opens the newest group and folds the older finished ones`);await again.unmount();
  }
  {
    const record=rec({filename:'linked-page.png',site:'pixiv'}),state={session:[record],history:[],local:{uiLanguage:'en'},jobs:[{id:'linked-job',op:record.id,batch:'linked-post',batchIndex:0,createdAt:1,site:'pixiv',filename:record.filename,state:'complete',received:100,total:100}],batches:[{id:'linked-post',site:'pixiv',createdAt:1,count:1,saved:1,failed:0,cancelled:0,skipped:0,remaining:0}]};
    const p=await page('full',state,{hash:'#downloads',search:`?op=${record.id}`});assert(p.q('[data-site="pixiv"] [data-slot="site-toggle"]').getAttribute('aria-expanded')==='true' && p.q('[data-site="pixiv"] [data-slot="batch-toggle"]').getAttribute('aria-expanded')==='true' && p.q('[data-job="linked-job"] [data-file-info-trigger][aria-expanded="true"]') && p.q('[data-slot="job-info-content"]'), 'S13: notification deep link expands its site and the exact diagnostic row');await p.unmount();
  }

  {
    const p=await page('quick',{session:[],history:[],local:{uiLanguage:'en'},jobs:[{id:'retained-success',site:'pixiv',filename:'retained.png',batch:'expired-failure',batchIndex:1,createdAt:2,state:'complete',received:1,total:1}],batches:[{id:'expired-failure',site:'pixiv',createdAt:1,count:22,saved:21,failed:1,cancelled:0,skipped:0,remaining:0}]});
    assert(p.q('[data-site="pixiv"] [data-slot="site-toggle"]').textContent.includes('1 failed') && p.q('[data-site="pixiv"] [data-job="retained-success"]'),'S14: the site header retains the canonical batch error after its failed preparation card expires, beside the retained success row');await p.unmount();
  }

  // The owner withdrew every file-manager action; saved browser/direct files remain previewable.
  for(const lang of ['en','ru'])for(const kind of ['quick','full']){
    const jobs=[{id:'native',op:'op-native',site:'pixiv',createdAt:10,filename:'native.png',state:'complete',received:100,total:100,speed:0,error:'',downloadId:41},{id:'job-direct',op:'op-direct',site:'pixiv',createdAt:9,filename:'direct.png',state:'complete',received:100,total:100,speed:0,error:'',downloadId:null}];
    const p=await page(kind,{session:[],history:[],local:{uiLanguage:lang},jobs},{hash:'#downloads'});
    assert(!p.q('[data-slot="browse-folder"], [data-slot="folder-access"], [data-slot="native-setup"]') && !p.qa('button').some(button=>/Show in folder|View folder|Показать в папке|Посмотреть папку/.test(button.getAttribute('aria-label')||'')),`folder81 ${kind}/${lang}: all withdrawn folder actions are absent`);
    assert(p.qa('[data-job]').length===2 && !p.calls.messages.includes('DOWNLOADS_COMMAND'),`folder81 ${kind}/${lang}: saved browser and direct exports remain without reveal IPC`);await p.unmount();
  }

  // Mixed settled batches and singles must expose actual files on reopening, in both surfaces/locales.
  for(const kind of ['quick','full'])for(const lang of ['en','ru']) {
    const j=(id,time,over={})=>({id,site:'pixiv',createdAt:time,filename:id+'.png',state:'complete',received:100,total:100,speed:0,error:'',...over});
    const b=(id,time,count)=>({id,site:'pixiv',createdAt:time,count,saved:count,failed:0,cancelled:0,skipped:0,remaining:0});
    const state={session:[],history:[],local:{uiLanguage:lang},batches:[b('long-post',30,40),b('short-post',10,2)],jobs:[j('alone-new',40),...Array.from({length:40},(_,i)=>j('page-'+i,30+i,{batch:'long-post',batchIndex:i})).reverse(),j('alone-old',5),j('short-0',10,{batch:'short-post',batchIndex:0}),j('short-1',11,{batch:'short-post',batchIndex:1})]};
    for(let reopen=0;reopen<2;reopen++) {
      const p=await page(kind,state,{hash:'#downloads'}),site=p.q('[data-slot="site-group"][data-site="pixiv"]'),post=p.q('[data-slot="batch-group"][data-batch="long-post"]');
      assert(site.querySelector('[data-slot="site-toggle"]').getAttribute('aria-expanded')==='true' && !p.q('[data-slot="single-files"], [data-slot="singles-toggle"]'),`U1 ${kind}/${lang}/${reopen}: latest site opens without Individual files`);
      assert(site.querySelector('[data-slot="site-jobs"] > [data-job="alone-new"]') && site.querySelector('[data-slot="site-jobs"] > [data-job="alone-old"]') && !site.querySelector('[data-job="alone-new"]').closest('[aria-hidden="true"]'),`U2 ${kind}/${lang}/${reopen}: single rows are immediate visible children`);
      const toggle=post.querySelector('[data-slot="batch-toggle"]');
      assert(toggle.getAttribute('aria-expanded')==='true' && post.querySelectorAll('[data-job]').length===40,`U3 ${kind}/${lang}/${reopen}: most recent settled batch starts expanded`);
      toggle.focus();await p.click(toggle);
      assert(toggle.getAttribute('aria-expanded')==='false' && p.doc.activeElement===toggle && !site.querySelector('[data-job="alone-new"]').closest('[inert]'),`U4 ${kind}/${lang}/${reopen}: folding a batch keeps singles visible and retains focus`);
      assert(p.calls.messages.filter(m=>m==='DOWNLOADS_COMMAND').length===0,`U5 ${kind}/${lang}/${reopen}: presentation changes send no queue commands`);
      await p.unmount();
    }
  }

  // MANAGER-BATCH-CANCEL-01: one "Cancel remaining" action on a batch summary that still has unfinished work, in the popup and the full manager.
  {
    const T = {
      en: { cancel: 'Cancel remaining', cancelling: 'Cancelling…', failed: 'Could not cancel the remaining files. Try again.', title: { x: 'x.com post', reddit: 'Reddit post', pixiv: 'Pixiv post', pawchive: 'Pawchive post' } },
      ru: { cancel: 'Отменить оставшиеся', cancelling: 'Отмена…', failed: 'Не удалось отменить оставшиеся файлы. Повторите попытку.', title: { x: 'Пост x.com', reddit: 'Пост Reddit', pixiv: 'Пост Pixiv', pawchive: 'Пост Pawchive' } },
    };
    const job = (id, state, over = {}) => ({ id, filename: id + '.png', state, received: state === 'complete' ? 2048 : 1024, total: state === 'receiving' ? 4096 : 2048, speed: state === 'receiving' ? 512 : 0, error: '', ...over });
    const batch = (over = {}) => ({ id: 'batch-1', site: 'pixiv', count: 4, saved: 1, failed: 0, cancelled: 0, skipped: 0, remaining: 3, createdAt: 5, ...over });
    for (const lang of ['en', 'ru']) for (const kind of ['quick', 'full']) {
      const t = T[lang];
      const mk = (state) => page(kind, { session: [], history: [], local: { uiLanguage: lang }, ...state }, kind === 'full' ? { hash: '#downloads' } : {});
      const rows = [job('a', 'complete', { batch: 'batch-1' }), job('b', 'receiving', { batch: 'batch-1' })];
      // every service gets the action while something is unfinished, and only then
      {
        const sites = ['x', 'reddit', 'pixiv', 'pawchive'];
        const p = await mk({ jobs: sites.flatMap((s, i) => [job('r' + i, 'receiving', { batch: 'b' + i })]).concat([job('done', 'complete', { batch: 'bd' })]), batches: sites.map((s, i) => batch({ id: 'b' + i, site: s })).concat([batch({ id: 'bd', site: 'x', count: 2, saved: 2, remaining: 0 })]) });
        const buttons = p.qa('[data-slot="batch-cancel"]');
        assert(buttons.length === 4 && buttons.every(b => b.textContent.trim() === '' && b.querySelector('svg[aria-hidden="true"]') && b.getAttribute('title') === b.getAttribute('aria-label')) && buttons.map(b=>b.getAttribute('aria-label')).sort().join('|')===sites.map(s=>`${t.cancel}: ${t.title[s]}`).sort().join('|'), `R29a ${kind}/${lang}: one icon-only Cancel remaining per unfinished batch, with a localized name and tooltip for its post (${buttons.map((b) => b.getAttribute('aria-label'))})`);
        assert(!p.q('[data-batch="bd"] [data-slot="batch-cancel"]') && p.qa('[data-slot="batch-summary"]').every((s) => !s.querySelector('progress')), `R29b ${kind}/${lang}: a finished batch has no action; the summary still aggregates no bytes`);
        assert(p.qa('[data-job] button[aria-label]').length >= 4, `R29c ${kind}/${lang}: the file rows keep their own actions`);
        await p.unmount();
      }
      // pending: the request is in flight; focus stays on the button, a second activation is ignored
      {
        let release; const state = { jobs: rows, batches: [batch()], batchGate: new Promise((resolve) => { release = resolve; }) };
        const p = await mk(state);
        const btn = p.q('[data-slot="batch-cancel"]'); btn.focus();
        await p.click(btn);
        const pending = p.q('[data-slot="batch-cancel"]');
        assert(pending === btn && pending.getAttribute('aria-disabled') === 'true' && pending.textContent.trim() === '' && pending.getAttribute('aria-label') === `${t.cancelling}: ${t.title.pixiv}` && pending.getAttribute('title') === pending.getAttribute('aria-label') && pending.querySelector('svg.animate-spin[aria-hidden="true"]') && p.doc.activeElement === btn && !pending.disabled, `R29d ${kind}/${lang}: while pending the icon spins with a localized contextual name and tooltip, stays focusable and keeps focus`);
        await p.click(btn); await p.click(btn);
        assert((p.state.batchCommands || []).length === 1 && p.state.batchCommands[0].id === 'batch-1', `R29e ${kind}/${lang}: one command for the exact batch id, repeated activation ignored (${JSON.stringify(p.state.batchCommands)})`);
        assert(p.qa('[data-job] button[title]:not([data-slot="job-info"]):not([data-slot="job-create-draft"])').length > 0 && p.qa('[data-job] button[title]:not([data-slot="job-info"]):not([data-slot="job-create-draft"])').every((b) => b.disabled), `R29f ${kind}/${lang}: the row actions wait for the result (the info control stays readable)`);
        release(); await p.settle(8);
        const accepted = p.q('[data-slot="batch-cancel"]');
        assert(accepted && accepted.getAttribute('aria-disabled') !== 'true' && accepted.textContent.trim() === '' && accepted.getAttribute('aria-label') === `${t.cancel}: ${t.title.pixiv}` && accepted.getAttribute('title') === accepted.getAttribute('aria-label') && p.q('[data-slot="batch-summary"] [role="status"]').textContent.includes(t.cancelling) && !p.q('[data-slot="downloads-error"]'), `R29g ${kind}/${lang}: once accepted, the summary says it is cancelling until the running items have stopped; the action stays available (it is not the busy state)`);
        // the worker finishes: the action goes away and the focus goes to the summary, not to nowhere
        p.state.batches = [batch({ cancelRequested: true, saved: 1, cancelled: 3, remaining: 0 })]; p.state.jobs = [job('a', 'complete', { batch: 'batch-1' }), job('b', 'cancelled', { batch: 'batch-1', error: 'CANCELLED' })];
        accepted.focus();
        await p.U.act(async () => { for (const cb of p.state.msgListeners || []) cb({ action: 'DOWNLOADS_CHANGED' }); await sleep(5); }); await p.settle(8);
        assert(!p.q('[data-slot="batch-cancel"]') && p.doc.activeElement === p.q('[data-slot="batch-summary"]'), `R29h ${kind}/${lang}: after settlement no action is offered and focus moved to the summary`);
        await p.unmount();
      }
      // a refused command: the counts are unchanged, the action is available again and keeps focus, the error is announced
      {
        const state = { jobs: rows, batches: [batch()], failBatch: true };
        const p = await mk(state);
        const btn = p.q('[data-slot="batch-cancel"]'); btn.focus(); await p.click(btn); await p.settle(6);
        const alert = p.q('[data-slot="downloads-error"]');
        assert(alert && alert.textContent.includes(t.failed) && alert.getAttribute('role') === 'alert', `R29i ${kind}/${lang}: a failed cancellation is an error`);
        const again = p.q('[data-slot="batch-cancel"]');
        assert(again === btn && again.getAttribute('aria-disabled') !== 'true' && again.textContent.trim() === '' && again.getAttribute('aria-label') === `${t.cancel}: ${t.title.pixiv}` && again.getAttribute('title') === again.getAttribute('aria-label') && p.doc.activeElement === btn && p.q('[data-slot="batch-summary"]').textContent.includes(t.title.pixiv), `R29j ${kind}/${lang}: nothing changed: the action is back and keeps focus`);
        p.state.failBatch = false; await p.click(btn); await p.settle(6);
        assert(!p.q('[data-slot="downloads-error"]') && (p.state.batchCommands || []).length === 2, `R29k ${kind}/${lang}: the click can be repeated and clears the error`);
        await p.unmount();
      }
      // F1: a command that failed after the intent was stored: the error is announced, the committed state is shown, and the action can be repeated
      {
        const state = { jobs: rows, batches: [batch()], failBatch: true, failStores: true };
        const p = await mk(state);
        const btn = p.q('[data-slot="batch-cancel"]'); btn.focus(); await p.click(btn); await p.settle(8);
        const again = p.q('[data-slot="batch-cancel"]');
        assert(p.q('[data-slot="downloads-error"]')?.textContent.includes(t.failed) && p.q('[data-slot="batch-summary"] [role="status"]').textContent.includes(t.cancelling) && again === btn && again.getAttribute('aria-disabled') !== 'true' && again.textContent.trim() === '' && again.getAttribute('aria-label') === `${t.cancel}: ${t.title.pixiv}` && again.getAttribute('title') === again.getAttribute('aria-label') && p.doc.activeElement === btn, `R29n ${kind}/${lang}: after a partial failure the error and the committed cancellation are both shown, the action is available and keeps focus`);
        p.state.failBatch = false; await p.click(btn); await p.settle(8);
        assert((p.state.batchCommands || []).length === 2 && !p.q('[data-slot="downloads-error"]') && p.q('[data-slot="batch-cancel"]') === btn, `R29o ${kind}/${lang}: the repeated click is sent and clears the error`);
        await p.unmount();
      }
      // a batch the worker is already cancelling (reopened popup): the state is shown and the action can be repeated (an earlier click may have failed halfway)
      {
        const state = { jobs: rows, batches: [batch({ cancelRequested: true, cancelling: true })] };
        const p = await mk(state);
        const btn = p.q('[data-slot="batch-cancel"]');
        assert(btn && btn.getAttribute('aria-disabled') !== 'true' && btn.textContent.trim() === '' && btn.getAttribute('aria-label') === `${t.cancel}: ${t.title.pixiv}` && btn.getAttribute('title') === btn.getAttribute('aria-label') && p.q('[data-slot="batch-summary"] [role="status"]').textContent.includes(t.cancelling), `R29l ${kind}/${lang}: a reopened manager shows the accepted cancellation and still offers the action`);
        await p.click(btn); await p.settle(6);
        assert((p.state.batchCommands || []).length === 1 && p.state.batchCommands[0].id === 'batch-1', `R29m ${kind}/${lang}: a repeated click is sent for the exact batch id`);
        await p.unmount();
      }
      // F1: the cancellation was accepted earlier, the user then retried a file: only that running file is left; that is not "Cancelling"
      {
        const state = { jobs: rows, batches: [batch({ cancelRequested: true, saved: 1, cancelled: 2, remaining: 1 })] };
        const p = await mk(state);
        const btn = p.q('[data-slot="batch-cancel"]');
        assert(btn && btn.getAttribute('aria-disabled') !== 'true' && btn.textContent.trim() === '' && btn.getAttribute('aria-label') === `${t.cancel}: ${t.title.pixiv}` && btn.getAttribute('title') === btn.getAttribute('aria-label') && !p.q('[data-slot="batch-summary"]').textContent.includes(t.cancelling), `R29p ${kind}/${lang}: a retried running file is not called Cancelling; the action is available`);
        await p.click(btn); await p.settle(6);
        assert((p.state.batchCommands || []).length === 1 && p.q('[data-slot="batch-summary"] [role="status"]').textContent.includes(t.cancelling), `R29q ${kind}/${lang}: a click covers it again and the committed state says so`);
        await p.unmount();
      }
    }
  }

  // DOWNLOAD-AUTHORS-01: same compact attribution on both surfaces, with and without a retained feedback record.
  for(const kind of ['quick','full']) for(const lang of ['en','ru']) {
    const author={site:'pixiv',id:'12345',name:'長い名前'.repeat(12)}, account={site:'x',id:'SelectedOwner',name:'SelectedOwner'};
    const feedback=rec({site:'x',author:account,filename:'owned.jpg'});
    const jobs=[{id:'author-single',op:feedback.id,site:'x',author:account,filename:'owned.jpg',state:'complete',received:20,total:20,speed:0,error:'',createdAt:T0},
      {id:'author-post',site:'pixiv',author,batch:'batch-author',batchIndex:0,filename:'page.jpg',state:'complete',received:20,total:20,speed:0,error:'',createdAt:T0}];
    const batches=[{id:'batch-author',site:'pixiv',author,count:1,saved:1,failed:0,cancelled:0,skipped:0,remaining:0,createdAt:T0}];
    const p=await page(kind,{session:[feedback],history:[],jobs,batches,local:{uiLanguage:lang}});
    assert(p.q('[data-slot="batch-summary"]').textContent.includes('12345') && p.q('[data-slot="batch-summary"]').textContent.includes('長い名前'),`R30a ${kind}/${lang}: post account visible while folded`);
    for(const toggle of p.qa('[data-slot="site-toggle"], [data-slot="singles-toggle"], [data-slot="batch-toggle"]')) if(toggle.getAttribute('aria-expanded')==='false') await p.click(toggle);
    await p.settle(4);
    assert(p.q('[data-job="author-single"]').textContent.includes('@selectedowner') && p.q('[data-job="author-post"]').textContent.includes('12345'),`R30b ${kind}/${lang}: individual record and durable post job both labelled`);
    assert(!p.q('[data-job="author-single"] a[href*="SelectedOwner"]'),`R30c ${kind}/${lang}: account is plain text, no inferred link`);
    await p.unmount();
  }

  // =================================================================================================
  console.log('\n--- R40. UI-POLISH-07: presentation derived from the real state ---');
  {
    const crumbs = (p) => p.qa('[data-slot="path-crumbs"] [data-slot="path-crumb"]').map((n) => n.textContent);
    const chips = (p) => p.qa('[data-slot="author-chip"][aria-pressed="true"]').map((n) => n.textContent.trim());
    const saving = await page('full', { session: [], history: [], local: { subfolder: 'Media/Photos', folderOrganizationMode: 'by_site_and_type', xAuthorFolders: true, redditAuthorFolders: true } }, { hash: '#saving' });
    assert(crumbs(saving).length === 7 && crumbs(saving).join('/') === saving.q('#folderPreviewPath').textContent && saving.q('#folderPreviewPath').textContent === 'Загрузки/Media/Photos/x/username/Image/photo.jpg', 'R40a: the breadcrumb is the draft preview split on "/": nothing dropped, nothing hardcoded');
    assert(JSON.stringify(chips(saving)) === JSON.stringify(['x.com', 'Reddit']) && saving.qa('[data-slot="author-chip"]').length === 8 && saving.q('[data-service="booruAuthorFolders"]'), 'R40b: eight chips including Booru; the pressed ones are exactly the stored choices');
    await saving.type(saving.q('#subfolderInput'), '1/2/3/4/5/6/7/8/9/10/11');
    assert(saving.q('#folderPreviewPath').getAttribute('data-error') === 'true' && crumbs(saving).length === 0 && /Слишком много вложенных папок/.test(saving.q('#folderPreviewPath').textContent), 'R40c: a normalization error is plain error text, never a valid-looking path');
    await saving.type(saving.q('#subfolderInput'), 'Other/Place');
    assert(crumbs(saving).join('/') === 'Загрузки/Other/Place/x/username/Image/photo.jpg', 'R40d: the breadcrumb follows the current draft');
    assert(!saving.q('[data-slot="path-crumbs"]').hasAttribute('aria-hidden') && saving.q('[data-slot="path-crumb"] button')===null && saving.q('#folderPreviewPath').className.includes('sr-only') && !saving.q('[data-slot="author-chip"]').closest('[aria-hidden="true"]'), 'R40d2: the breadcrumb exposes focus shortcuts and the literal text stays available to assistive technology; author controls remain named');
    await saving.click(saving.q('[data-service="pixivAuthorFolders"]'));
    assert(JSON.stringify(chips(saving)) === JSON.stringify(['x.com', 'Reddit', 'Pixiv']) && saving.q('#statusMessage').getAttribute('data-type') === 'dirty', 'R40d3: a draft toggle updates the pressed chips and shows the unsaved status');
    await saving.unmount();
    const none = await page('full', { session: [], history: [], local: {} }, { hash: '#saving' });
    assert(chips(none).length === 0 && none.qa('[data-slot="author-chip"]').length === 8 && crumbs(none).join('/') === 'Загрузки/SavedImages/photo.jpg', 'R40e: no author service means no pressed chip and the usual layout');
    await none.unmount();

    const okRecord = rec({ output: { type: 'pic', ext: '.jpg', evidence: 'verified_mime', mime: 'image/jpeg', sizeBytes: 2048, sizeKind: 'measured' } });
    const empty = await page('full', { session: [], history: [], local: { historyEnabled: true } }, { hash: '#history' });
    assert(empty.q('[data-slot="stats-empty"] [data-slot="stats-message"]')?.textContent === 'Учтённых операций пока нет.' && !empty.q('[data-slot="stat-tiles"]') && !empty.q('[data-slot="disabled-note"]'), 'R40f: the empty state is its own calm block (no tiles, no paused notice while recording is on)');
    const toolbar = (p) => p.q('[data-slot="statistics"] [data-slot="statistics-toolbar"]');
    const head = empty.q('[data-slot="statistics"] [data-slot="section-header"]');
    assert(toolbar(empty).contains(empty.q('#statisticsSite')) && toolbar(empty).contains(empty.q('#statisticsEnabled')) && toolbar(empty).contains(empty.q('[data-slot="overview-statistics-clear"]')) && head.contains(head.querySelector('h2')) && head.contains(toolbar(empty)) && !empty.q('[data-slot="statistics-clear"]'), 'R40g: the Overview header groups site scope, recording and semantic clear trigger');
    await empty.click(empty.q('[data-slot="overview-statistics-clear"]'));
    const overviewDialog = empty.q('[data-slot="overview-statistics-clear-dialog"]');
    assert(overviewDialog && Boolean(overviewDialog.getAttribute('aria-label')?.trim()) && empty.q('[data-slot="overview-statistics-clear-confirm"]'), 'R40g2: Overview clear trigger opens a named confirmation dialog');
    await empty.click(empty.q('[data-slot="overview-statistics-clear-cancel"]'));
    await empty.unmount();
    const paused = await page('full', { session: [], history: [okRecord, unnamedFailure()], local: { historyEnabled: false } }, { hash: '#history' });

    assert(paused.q('[data-slot="statistics"] [data-slot="section-header"] [data-slot="disabled-note"]') && !paused.q('[data-slot="amber-pill"]') && paused.q('#statisticsEnabled').getAttribute('aria-checked') === 'false' && JSON.stringify(paused.qa('[data-slot="stat-tiles"] [data-stat]').map((n) => n.dataset.stat)) === JSON.stringify(['total', 'success', 'failed', 'cancelled', 'unknown']) && paused.q('[data-stat="total"] [data-slot="value"]').textContent === '2' && !paused.q('[data-slot="stats-empty"]'), 'R40h: recording off keeps the recorded totals and all five tiles, with the header-mounted notice and no layout-shifting pill');
    assert(paused.qa('[data-slot="stat-highlights"] [data-highlight] svg[aria-hidden="true"]').length === 4 && paused.qa('[data-slot="type-evidence"] [data-type] svg[aria-hidden="true"]').length === 3, 'R40i: the four KPI cards and three evidence cards keep their decorative icons');
    await paused.unmount();

    const failed = await page('full', { session: [], history: [], local: { historyEnabled: true }, failStats: true }, { hash: '#history' });
    const failText = failed.q('[data-slot="statistics"]').textContent;
    assert(failText.split('Не удалось загрузить статистику.').length === 2 && !failed.q('[data-stat]') && !failed.q('[data-slot="stats-empty"]'), 'R40l: a failed first read is one error (not a second copy), never an empty state or zero tiles');
    await failed.unmount();

    const { CHANGELOG: LOG } = await import(require('node:url').pathToFileURL(path.join(UI, 'src/core/changelog.js')).href);
    const updates = await page('full', { session: [], history: [], local: { uiLanguage: 'en' }, releases: [] }, { hash: '#updates' });
    const steps = updates.qa('[data-slot="update-steps"] li');
    assert(steps.length === 3 && steps.every((li) => !li.querySelector('button, [role="button"]') && li.querySelector('svg')) && steps[0].querySelector('a')?.href === 'https://chromewebstore.google.com/detail/medialatch/cimghidldpjhhhngdhigddjfpcofhbmh' && steps.slice(1).every((li) => !li.querySelector('a')) && !steps.some((li) => /ZIP/.test(li.textContent)), 'R40j: installation help links to the official Store and describes automatic updates');
    assert(steps.map((li) => li.querySelector('p').textContent.replace(/^\d+\.\s*/, '')).join('|') === 'Chrome Web Store|Install MediaLatch|Automatic updates', 'R40j2: installation headings use the localized catalogue');
    assert(updates.qa('[data-slot="changelog-notes"] li').length === LOG[0].notes.en.length && updates.q('[data-slot="changelog-page"]').dataset.version === LOG[0].version, 'R40k: the changelog still lists exactly the newest bundled notes');
    await updates.unmount();
  }

  // UI-REFRESH-08: real raster payloads stay decorative; old/failed previews keep usable rows.
  {
    const thumb='data:image/webp;base64,'+Buffer.from('RIFF1234WEBPsample').toString('base64');
    const row={id:'job-preview',op:'op-preview',filename:'photo.jpg',state:'complete',site:'x',received:1024,total:1024,speed:0,error:'',createdAt:T0,downloadId:12};
    const state={session:[],history:[],local:{uiLanguage:'en'},jobs:[row],thumbnails:{'job-preview':thumb}};
    const p=await page('quick',state);
    const tile=p.q('[data-slot="media-thumbnail"]');
    assert(tile?.getAttribute('aria-hidden')==='true' && tile.querySelector('img')?.getAttribute('src')===thumb && tile.querySelector('img')?.getAttribute('alt')==='', 'R42a: a bounded local raster is a decorative real thumbnail');
    assert(p.q('[data-slot="saved-count"] .sr-only')?.textContent==='1 saved' && p.q('[data-job="job-preview"]').textContent.includes('Saved') && p.q('[data-job="job-preview"] button'), 'R42b: saved count, truthful status and row actions remain available with thumbnails');
    await p.unmount();state.thumbnails['job-preview']='https://third-party/preview.webp';
    const fallback=await page('quick',state);assert(!fallback.q('[data-slot="media-thumbnail"] img') && fallback.q('[data-slot="media-thumbnail"] svg'), 'R42c: a foreign or invalid payload keeps the local type tile');await fallback.unmount();
    const history=[rec(),unnamedFailure(),rec({state:'cancelled'}),rec({state:'interrupted',failure:failure('save','outcome_unknown')})];
    const stats=await page('full',{session:[],history,local:{uiLanguage:'en',historyEnabled:true}},{hash:'#history'});
    assert(stats.qa('[data-slot="stat-highlights"] > li').length===4 && stats.q('[data-highlight="saved"]').textContent.includes('1') && stats.q('[data-highlight="rate"]').textContent.includes('50%'), 'R42d: four overview cards retain image/video/GIF measures and saved outcomes; rate excludes cancelled and unknown');
    assert(stats.q('[data-slot="rate-definition"]') && stats.q('[data-slot="stat-tiles"]'), 'R42e0: the rate explanation is retained and the outcome counters appear immediately');assert(stats.q('[data-slot="rate-definition"]').textContent.includes('Cancelled and unknown') && stats.qa('[data-slot="stat-tiles"] [data-stat]').length===5 && stats.q('[data-slot="type-evidence"] [data-type="pic"]'), 'R42e: the permanent panel contains the rate explanation, all five outcomes and the type breakdown');await stats.unmount();
    const empty=await page('full',{session:[],history:[],local:{uiLanguage:'en',historyEnabled:true}},{hash:'#history'});assert(empty.q('[data-highlight="rate"]').textContent.includes('—%'), 'R42f: no confirmed outcome means no invented percentage');await empty.unmount();
    const notice=await page('full',{session:[],history:[],local:{uiLanguage:'en'}},{hash:'#notifications'});assert(/Notice position/.test(notice.q('[data-slot="notification-preview"] figcaption').textContent) && /example/.test(notice.q('[data-slot="notification-preview"] figcaption').textContent) && notice.q('[data-slot="example-toast"]').getAttribute('aria-hidden')==='true' && !notice.q('[data-slot="example-toast"] button') && notice.qa('[data-slot="notification-preview"] button').every((b)=>b.getAttribute('role')==='radio'), 'R42g: the local notification example is labelled as an example, decorative and contains no inert control; the only controls are the corner choices');await notice.unmount();
  }

  // The popup header owns one Pause/Clear/Settings group; the portal uses the existing single controller.
  for(const lang of ['en','ru']) {
    const job={id:'job-toolbar',op:'op-toolbar',filename:'photo.jpg',state:'complete',site:'x',received:1024,total:1024,speed:0,error:'',createdAt:T0,downloadId:12};
    const state={session:[],history:[],jobs:[job],local:{uiLanguage:lang},failRemoval:true};
    const p=await page('quick',state),group=p.q('header [data-slot="quick-actions"]');
    const buttons=()=>[...group.querySelectorAll('button')];
    assert(buttons().length===3 && buttons()[2].getAttribute('data-slot')==='quick-settings' && !p.q('#quickMain button[title="'+buttons()[0].title+'"]'),`R43a ${lang}: Pause, Clear and Settings are one header group, with no list duplicates`);
    assert(buttons().every(b=>b.getAttribute('aria-label') && b.title),`R43b ${lang}: all three icon controls retain localized names and tooltips`);
    const pause=buttons()[0];await p.click(pause);
    assert(state.queueCommands?.length===1 && buttons()[0]===pause && /Resume|Продолжить/.test(pause.getAttribute('aria-label')),`R43c ${lang}: Pause calls the existing controller once, keeps its button and becomes Resume`);
    await p.click(buttons()[1]);
    await p.click(p.q('[data-slot="queue-clear-confirm"]'));
    assert(p.q('[data-job="job-toolbar"]') && p.q('[data-slot="downloads-error"]'),`R43d ${lang}: a refused Clear preserves the record and exposes recovery`);
    state.failRemoval=false;await p.click(buttons()[1]);
    await p.click(p.q('[data-slot="queue-clear-confirm"]'));
    assert(!p.q('[data-job="job-toolbar"]') && buttons()[1].disabled,`R43e ${lang}: successful Clear removes only finished records and disables the empty action`);
    await p.click(p.q('#openSettingsButton'));assert(p.calls.tabsCreate.length===1,`R43f ${lang}: Settings still opens the full page once`);
    await p.unmount();assert((state.msgListeners||[]).length===0,`R43g ${lang}: closing removes subscriptions owned by the popup/portal`);
  }

  // =================================================================================================
  console.log('\n--- R44. UI-MATCH-09: section Save placement, real marks, statistics frame, notice preview, truthful update badge, debug tones ---');
  {
    const dupIds = (p) => { const ids = p.qa('[id]').map((n) => n.id); return ids.filter((id, i) => ids.indexOf(id) !== i); };
    for (const lang of ['en', 'ru']) {
      const p = await page('full', { session: [], history: [], local: { uiLanguage: lang } }, { hash: '#saving' });
      assert(!p.q('#saveButton') && !p.q('#discardSettingsButton') && p.q('[data-slot="saving-actions"]').classList.contains('contents') && p.q('[data-slot="save-action"]').classList.contains('sr-only') && p.qa('#statusMessage').length === 1 && dupIds(p).length === 0, `R44a ${lang}: clean Saving retains only an out-of-flow live region, without action buttons or duplicate ids`);
      assert(p.q('#statusMessage').textContent === '', `R44a2 ${lang}: clean status has no idle text or automatic-save claim`);
      await p.mousedown(p.q('[data-section="embed"]'));
      assert(!p.q('#saveButton') && p.q('[data-slot="embed-actions"]').classList.contains('contents') && p.q('[data-slot="save-action"]').classList.contains('sr-only') && dupIds(p).length === 0, `R44b ${lang}: clean Embed has no visible footer or Save button`);
      await p.mousedown(p.q('[data-section="notifications"]'));
      assert(p.qa('#saveButton').length === 0 && !p.q('[data-slot="save-action"]'), `R44c ${lang}: a section without a Save action renders none`);
      await p.mousedown(p.q('[data-section="saving"]'));
      await p.type(p.q('#subfolderInput'), 'Draft/One');
      await p.mousedown(p.q('[data-section="embed"]'));
      assert(p.q('[data-slot="save-action"]').getAttribute('data-state') === 'dirty' && p.calls.localSets.length === 0 && p.qa('#saveButton').length === 1, `R44d ${lang}: one shared draft: the unsaved status follows to Embed and nothing was written`);
      await p.mousedown(p.q('[data-section="saving"]'));
      assert(p.q('#subfolderInput').value === 'Draft/One', `R44d2 ${lang}: the draft is still in Saving`);
      await p.unmount();
    }
    // real marks on every surface that names a service
    {
      const siteSrc = read('ui/src/components/app/site-mark.tsx');
      assert(!/before:content-\['/.test(siteSrc) && !/content-\[.R.\]/.test(siteSrc), 'R44e: no CSS letter placeholder (R/P/VK/RG) remains in the service marks');
      const em = await page('full', { session: [], history: [], local: { uiLanguage: 'en' } }, { hash: '#embed' });
      assert(em.qa('[data-slot="embed-card"] svg[data-slot="embed-icon"]').map((n) => n.getAttribute('data-site')).join() === 'x,instagram,reddit,bluesky,threads,tumblr,youtube,shorts,tiktok,twitch,bilibili,pixiv' && em.qa('[data-slot="embed-card"] svg[data-slot="embed-icon"]').every((n) => n.querySelector('path') && n.getAttribute('aria-hidden') === 'true'), 'R44f: compact Embed rows keep local vector marks for every configured platform');
      await em.unmount();
      const jobs = ['reddit', 'pixiv', 'vk', 'redgifs'].map((site, i) => ({ id: 'job-' + site, op: 'op-' + site, site, createdAt: 10 + i, filename: site + '.png', state: 'complete', received: 10, total: 10, speed: 0, error: '' }));
      const dl = await page('quick', { session: [], history: [], local: { uiLanguage: 'en' }, jobs });
      assert(['reddit', 'pixiv', 'vk', 'redgifs'].every((site) => { const m = dl.q(`[data-site="${site}"] [data-slot="site-toggle"] svg[data-site="${site}"]`); return m && m.querySelector('path, rect'); }), 'R44g: Downloads site groups use the same real marks (Reddit, Pixiv, VK, RedGIFs)');
      await dl.unmount();
    }
    // statistics: two recorded GIFs with recording on keep the real figures in the same calm frame
    {
      const gif = () => rec({ output: { type: 'gif', ext: '.gif', evidence: 'verified_mime', mime: 'image/gif', sizeBytes: 4096, sizeKind: 'measured' } });
      const gs = await page('full', { session: [], history: [gif(), gif()], local: { uiLanguage: 'en', historyEnabled: true } }, { hash: '#history' });
      const hv = (k) => gs.q(`[data-highlight="${k}"]`).textContent;
      assert(/Total Saved\s*2\s*files/.test(hv('saved')) && /Images\s*0/.test(hv('pic')) && /0\s*Videos/.test(gs.q('[data-measure="video"]').textContent) && /Success Rate\s*100%/.test(hv('rate')) && !gs.q('[data-slot="stats-empty"]') && !gs.q('[data-slot="disabled-note"]') && /2\s*GIF/.test(gs.q('[data-measure="gif"]').textContent), 'R44h: two recorded GIFs (recording on) stay Total Saved 2 files, Images 0, Videos 0, 100%, with GIF 2 alongside Videos in the overview - not the empty or paused state');
      assert(gs.q('[data-slot="stat-tiles"]') && gs.q('[data-slot="type-evidence"]') && gs.q('[data-slot="size-text"]'), 'R44h2: outcomes, type evidence and byte coverage appear immediately');

      assert(gs.qa('[data-slot="stat-tiles"] [data-stat]').length === 5 && gs.q('[data-type="gif"] [data-slot="evidence-verified"] dt').textContent==='Verified type' && gs.q('[data-type="gif"] [data-slot="evidence-verified"] dd').textContent==='2' && /Known total size/.test(gs.q('[data-slot="size-text"]').textContent), 'R44h3: Details holds the real outcome counters, two verified GIFs and byte coverage');
      await gs.unmount();
    }
    // notifications: the miniature follows the switch and claims no real download
    {
      const np = await page('full', { session: [], history: [], local: { uiLanguage: 'en' } }, { hash: '#notifications' });
      const mini = () => np.q('[data-slot="notice-miniature"]'), sw = np.q('#notifySuccessSectionSwitch');
      const first = sw.getAttribute('aria-checked') === 'true';
      assert(mini() && !np.q('[data-slot="example-toast"] button') && (mini().getAttribute('data-on') === 'true') === first && /example/.test(np.q('[data-slot="notification-preview"] figcaption').textContent) && !/Downloads|downloaded/i.test(np.q('[data-slot="notification-preview"]').textContent), 'R44i: the miniature is labelled as an example, its notice has no control and says nothing about a real download');
      await np.click(sw);
      assert((mini().getAttribute('data-on') === 'true') !== first && (first ? /Success notices are off/.test(mini().textContent) && !/photo\.jpg/.test(mini().textContent) : /Saved.*@sco_ttie/.test(mini().textContent)), 'R44j: switching the preference changes the miniature at once');
      await np.unmount();
    }
    // updates: the badge states only what the check found
    {
      const releaseVersion = JSON.parse(read('manifest.json')).version;
      const upd = (fetchRelease) => page('full', { version: releaseVersion, session: [], history: [], local: { uiLanguage: 'en' }, fetchRelease }, { hash: '#updates' });
      const badge = (p) => p.q('[data-slot="update-badge"]');
      const offline = await upd(async () => { throw Error('offline'); });
      assert(badge(offline).dataset.tone === 'warn' && /Check failed/.test(badge(offline).textContent) && !/private/i.test(badge(offline).textContent) && !/Private GitHub repo/i.test(offline.text()), 'R44k: a failed check is a neutral "Check failed" warning; no private-repository claim is hard-coded');
      await offline.unmount();
      const current = await upd(async () => ({ ok: true, json: async () => [{ tag_name: 'v' + releaseVersion, draft: false, prerelease: false }] }));
      assert(badge(current).dataset.tone === 'ok' && /GitHub · No newer release/.test(badge(current).textContent) && /Installed/.test(current.q('[data-slot="installed-version"]').textContent) && current.q('[data-slot="installed-version"]').textContent.includes('v' + releaseVersion), 'R44l: GitHub results make no claim about the Store');
      await current.unmount();
      let checks=0;
      const storePage=await page('full',{version:'3.2.1',session:[],history:[],local:{uiLanguage:'en'},updateUrl:'https://clients2.google.com/service/update2/crx',
        browserUpdate:async()=>++checks===1?{status:'update_available',version:'3.2.2'}:{status:'throttled'},
        fetchRelease:async()=>({ok:true,json:async()=>[{tag_name:'v3.2.1',draft:false,prerelease:false}]}),
      },{hash:'#updates'});
      const storeStatus=()=>storePage.q('[data-slot="store-status"]').textContent;
      assert(!checks&&storeStatus().includes('Not checked yet'),'R44l: opening Updates does not poll Chrome');
      await storePage.click(storePage.q('#checkUpdatesButton'));
      assert(checks===1&&storeStatus().includes('3.2.2')&&badge(storePage).textContent.includes('GitHub · No newer release'),'R44l: manual check shows the newer Store version independently');
      await storePage.click(storePage.q('#checkUpdatesButton'));
      assert(checks===2&&storeStatus().includes('Try again later')&&!storeStatus().includes('3.2.2'),'R44l: throttling replaces a prior Store result');
      await storePage.unmount();
      const newer = await upd(async () => ({ ok: true, json: async () => [{ tag_name: 'v99.0.0', draft: false, prerelease: false }] }));
      assert(badge(newer).dataset.tone === 'new' && /GitHub · New release/.test(badge(newer).textContent), 'R44m: a newer release is shown as available; nothing is shown as available without one');
      await newer.unmount();
      const { CHANGELOG: LOG2 } = await import(require('node:url').pathToFileURL(path.join(UI, 'src/core/changelog.js')).href);
      const log = await upd(async () => ({ ok: true, json: async () => [] }));
      const cats = log.qa('[data-slot="changelog-category"]').map((n) => n.textContent);
      assert(cats.join() === [...new Set(LOG2[0].categories)].map(c=>({new:'New',fix:'Fixes',core:'CORE',note:'Note'})[c]+' ('+LOG2[0].categories.filter(x=>x===c).length+')').join(), 'R44n: category panel headings and counts use exact bundled editorial metadata, never guessed from text');
      await log.unmount();
    }
    // review follow-ups: zero published releases is idle (not "Up to date"); byte units follow the language and never wrap apart; a size is shown only for a finished record; chips wait for the settings read
    {
      const releaseVersion = JSON.parse(read('manifest.json')).version;
      const none = await page('full', { version: releaseVersion, session: [], history: [], local: { uiLanguage: 'en' }, fetchRelease: async () => ({ ok: true, json: async () => [] }) }, { hash: '#updates' });
      assert(none.q('[data-slot="update-badge"]').dataset.tone === 'idle' && /No releases/.test(none.q('[data-slot="update-badge"]').textContent) && /no published releases/i.test(none.q('[data-slot="update-status"]').textContent), 'R44s: a successful check that finds no release is neutral ("No releases"), never "Up to date"');
      await none.unmount();
      const { formatBytes } = await import(require('node:url').pathToFileURL(path.join(UI, 'src/core/present.js')).href);
      assert(formatBytes(4823449, 'en') === '4.8\u00a0MB' && formatBytes(4823449, 'ru') === '4,8\u00a0МБ' && formatBytes(189000, 'en') === '189\u00a0KB' && formatBytes(1000, 'ru') === '1,0\u00a0КБ' && formatBytes(1000, 'en') === '1.0\u00a0KB', 'R44t: byte counts use the language units and a non-breaking space');
      const done = rec({ filename: 'done.jpg' }), failedSized = rec({ state: 'failed', filename: 'broke.jpg', failure: failure('download', 'network'), output: { type: 'pic', ext: '.jpg', evidence: 'verified_mime', mime: 'image/jpeg', sizeBytes: 4096, sizeKind: 'measured' } });
      const sized = await page('full', { session: [done, failedSized], history: [], local: { uiLanguage: 'en' }, jobs: [{ id: 'job-done', op: done.id, filename: 'done.jpg', state: 'complete', received: 1000, total: 1000 }, { id: 'job-broke', op: failedSized.id, filename: 'broke.jpg', state: 'failed', received: 0, error: 'NETWORK_FAILED' }] }, { hash: '#downloads' });
      const meta = (id) => sized.q(`[data-job="${id}"] [data-slot="meta"]`)?.textContent || '';
      assert(/1\.0\u00a0KB/.test(meta('job-done')) && !/4\.0|4096|KB/.test(meta('job-broke')), 'R44u: a finished row shows its size; a failed record with an attach-time size does not');
      await sized.unmount();
      const loading = await page('full', { session: [], history: [], local: { uiLanguage: 'en' }, failGet: true }, { hash: '#saving' });
      assert(loading.qa('[data-slot="author-chip"]').length === 8 && loading.qa('[data-slot="author-chip"]').every((c) => c.disabled), 'R44v: all eight author chips stay disabled until the settings were read');
      await loading.unmount();
    }
    // debug: the level and the outcome are separate fields with their own tones
    {
      const now = Date.now();
      const ev = (i, over = {}) => ({ seq: i, t: now - 60000 + i * 1000, lvl: 'info', src: 'worker', comp: 'menu', act: 'click', out: 'start', ...over });
      const events = [ev(1, { lvl: 'info', out: 'ok', comp: 'download', act: 'complete' }), ev(2, { lvl: 'error', out: 'failed', why: 'NO_MEDIA' }), ev(3, { lvl: 'warn', out: 'refused', why: 'NOT_TRUSTED' })];
      const dp = await page('full', { session: [], history: [], local: { uiLanguage: 'en', debugEnabled: true }, debug: { events, dropped: 1, expired: 2 } }, { hash: '#debug' });
      const rows = dp.qa('[data-slot="debug-event"]').map((r) => Array.from(r.querySelector('summary').children).map((c) => c.textContent));
      assert(rows.length === 3 && rows.map((r) => r[1]).join() === 'Warning,Error,Info' && rows.map((r) => r[4]).join() === 'refused,failed,ok' && !rows.some((r) => /^(OK|START)$/i.test(r[1])), 'R44o: each row keeps its level (Warning/Error/Info) apart from its outcome (refused/failed/ok); an info event is never relabelled OK or START');
      const pills = dp.qa('[data-slot="debug-event"] summary span:nth-child(2)').map((n) => n.className);
      assert(/warning/.test(pills[0]) && /danger/.test(pills[1]) && /sky/.test(pills[2]) && dp.qa('[data-slot="debug-event"]')[2].querySelector('summary span:nth-child(5)').className.includes('text-success') && dp.qa('[data-slot="debug-event"]')[1].querySelector('summary span:nth-child(5)').className.includes('text-danger'), 'R44p: warning, error and info levels have their own tones, and the outcome has its own (ok green, failed red)');
      // UI139-03: the level badge is at least 11px and neither it nor the column header is tracked uppercase (the project convention)
      const header = dp.q('[data-slot="debug-columns"]');
      assert(pills.every((c) => c.includes('text-[11px]') && !/text-\[10px\]|uppercase|tracking-/.test(c)) && !/uppercase|tracking-/.test(header.className) && header.className.includes('text-[11px]'), 'UI139-03: Debug level badges are 11px and the badge and column header carry no tracked-uppercase styling');
      {
        const ru = await page('full', { session: [], history: [], local: { uiLanguage: 'ru', debugEnabled: true }, debug: { events: [ev(1, { lvl: 'warn', out: 'refused' }), ev(2, { lvl: 'info', out: 'ok' })], dropped: 0, expired: 0 } }, { hash: '#debug' });
        const badges = ru.qa('[data-slot="debug-event"] summary span:nth-child(2)');
        assert(badges.map((b) => b.textContent).join() === 'Информация,Предупреждение' && badges.every((b) => !/uppercase/.test(b.className)) && ru.qa('[data-slot="debug-columns"] span').map((c) => c.textContent).join() === 'Время,Уровень,Источник,Событие,Итог', 'UI139-03 ru: the long localized level names and column names render in their own case, newest first');
        await ru.unmount();
      }
      const counts = Array.from(dp.q('[data-slot="debug-counts"]').children).filter((c) => !c.classList.contains('sr-only')).map((c) => c.textContent);
      assert(counts.join('|') === '3 kept|1 dropped|2 expired' && dp.q('[data-slot="debug-recording"]').getAttribute('data-recording') === 'true' && /success/.test(dp.q('[data-slot="debug-recording"]').className), 'R44q: the strip shows kept, dropped and expired as badges and the recording pill is lit');
      const bar = dp.q('[data-slot="debug-toolbar"]');
      assert(bar && bar.contains(dp.q('#debugSource')) && bar.contains(dp.q('#debugLevel')) && bar.contains(dp.q('#debugSearch')) && dp.byLabel('button', /^Refresh$/, bar) && dp.byText('button', /^Copy report$/, bar) && dp.byText('button', /^Download JSON$/, bar) && dp.byLabel('button', /^Clear journal$/, bar).textContent.trim() === 'Clear', 'R44r: one toolbar holds source, level, search, refresh, copy, JSON and a short Clear that keeps its scope in the name');
      await dp.unmount();
    }
  }

  console.log('--- R45. User UI v2 corrections ---');
  for(const lang of ['en','ru']) {
    const state={session:[],history:[],local:{uiLanguage:lang,subfolder:'SavedImages'}};
    const p=await page('full',state,{hash:'#saving'}),save=()=>p.q('#saveButton');
    assert(!save() && p.calls.localSets.length===0,`R45a ${lang}: clean form has no Save and writes nothing`);
    await p.type(p.q('#subfolderInput'),'Draft-v2');assert(!save().disabled,`R45b ${lang}: a draft enables Save`);
    save().focus();await p.click(save());assert(!save() && p.doc.activeElement===p.q('[role="tabpanel"][data-state="active"]') && state.local.subfolder==='Draft-v2',`R45c ${lang}: success persists and moves focus from the removed Save to its panel`);
    const chip=p.q('[data-service="xAuthorFolders"]');await p.click(chip);assert(chip.getAttribute('aria-pressed')==='true' && chip.querySelector('[data-slot="author-indicator"][data-on="true"]'),`saving133 ${lang}: enabled author has a filled indicator and labelled pressed state`);
    await p.click(chip);assert(chip.getAttribute('aria-pressed')==='false' && chip.querySelector('[data-slot="author-indicator"][data-on="false"]'),`saving133 ${lang}: turning it off restores the hollow indicator and saved draft`);
    await p.unmount();
  }
  {
    const good=rec({site:'x',postUrl:'https://x.com/owner/status/1700000000000000000'}),state={session:[good],history:[],local:{uiLanguage:'en'},jobs:[{id:'job-copy-v2',op:good.id,site:'x',filename:good.filename,state:'complete',createdAt:1,received:189000}]};
    const p=await page('full',state,{hash:'#downloads'}),writes=[];Object.defineProperty(p.win.navigator,'clipboard',{configurable:true,value:{writeText:async v=>{writes.push(v);}}});
    await p.key(p.q('[data-slot="source-menu"]'),'Enter');const copy=p.qa('[role="menuitem"]').find(n=>n.textContent==='Copy source link');await p.key(copy,'Enter');await p.settle();assert(writes[0]===FB.sharePostUrl(good.postUrl) && p.text().includes('Source link copied'),'R45f: Copy source uses only the validated owning-post URL and announces success');
    Object.defineProperty(p.win.navigator,'clipboard',{configurable:true,value:{writeText:async()=>{throw Error('blocked')}}});await p.key(p.q('[data-slot="source-menu"]'),'Enter');await p.key(p.qa('[role="menuitem"]').find(n=>n.textContent==='Copy source link'),'Enter');await p.settle();assert(p.text().includes('Could not copy') && p.qa('[data-job]').length===1,'R45g: clipboard denial is visible and retains the file row');
    const remove=p.q('[data-job] button[aria-label="Remove record and temporary file"]');remove.focus();state.failRemoval=true;await p.click(remove);assert(remove.isConnected && p.doc.activeElement===remove,'R45h: failed row removal retains record and keyboard focus');
    state.failRemoval=false;await p.click(remove);assert(!p.q('[data-job]') && p.doc.activeElement===p.q('[data-slot="results-section"]'),'R45i: successful row removal restores focus to the list');await p.unmount();
  }


  }
  // UI-WORKFLOW-12: shared actions, safe drafts, destructive confirmation and usable search.
  for(const lang of ['en','ru']) {
    const ru=lang==='ru';
    for(const kind of ['quick','full']) {
      const job={id:'wf-failed',op:'op-wf-failed',site:'x',filename:'failed.png',state:'failed',error:'NETWORK_FAILURE',postUrl:'https://x.com/owner/status/123456',received:0,total:null};
      const texts=[],state={session:[],history:[],local:{uiLanguage:lang},jobs:[job]};
      const p=await page(kind,state,{hash:'#downloads',clipboard:{writeText:async v=>texts.push(v)}});
      const copyName=ru?'Копировать ссылку на источник':'Copy source link';
      let copy=null;
      await p.key(p.q('[data-job] [data-slot="source-menu"]'),'Enter');copy=p.qa('[role="menuitem"]').find(n=>n.textContent.trim()===copyName)||null;
      assert(!!copy,`W1 ${kind}/${lang}: source link is a Copy action`);
      if(copy){await p.key(copy,'Enter');await p.settle();assert(texts[0]===FB.sharePostUrl(job.postUrl) && state.tabsCreate===undefined,`W2 ${kind}/${lang}: copies exact owning-post link without navigation`);}
      if(kind==='quick') {
        const info=await p.info(p.q('[data-job]'));const open=info?.querySelector('[data-slot="open-operation"]');assert(!!open && info.querySelector('[data-slot="job-error"]'),`W3 ${lang}: popup failure offers localized reason and full-report link (info control)`);
        if(open){await p.click(open);assert(new URL(p.calls.tabsCreate.at(-1)).searchParams.get('op')===job.op,`W4 ${lang}: report navigation targets this operation`);}
      }
      await p.unmount();
    }
    {
      const state={session:[],history:[],local:{uiLanguage:lang},jobs:Array.from({length:4},(_,i)=>({id:'wf-'+i,site:'x',filename:i===0?'cat.jpg':'dog'+i+'.png',state:'complete',received:100,total:100}))};
      const p=await page('full',state,{hash:'#downloads'}),search=p.q('#globalSearch');assert(!!search && p.q('[data-slot="downloads-failed-filter"]'),`W5 ${lang}: full manager exposes status and search controls`);
      if(search){await p.type(search,'cat');assert(p.qa('[data-job]').filter(row=>!row.closest('[data-filtered]')).length===1,`W6 ${lang}: search changes only visible rows`);await p.type(search,'missing');assert(p.q('[data-slot="downloads-no-match"]') && !p.q('[data-slot="empty"]'),`W7 ${lang}: no match is distinct from an empty queue`);}
      await p.unmount();
    }
    {
      const p=await page('full',{session:[],history:[],local:{uiLanguage:lang}},{hash:'#saving'});
      await p.type(p.q('#subfolderInput'),'Unsaved');
      assert(p.q('[data-section="saving"] [data-slot="dirty-indicator"]') && !p.q('[data-section="embed"] [data-slot="dirty-indicator"]'),`W8 ${lang}: only dirty section has an accessible marker`);
      const event=new p.win.Event('beforeunload',{cancelable:true});p.win.dispatchEvent(event);assert(event.defaultPrevented,`W9 ${lang}: dirty tab requests unload confirmation`);
      const discard=p.q('#discardSettingsButton');assert(!!discard,`W10 ${lang}: dirty settings offer Discard`);
      if(discard){discard.focus();await p.click(discard);assert(!p.settings.store.getState().dirty && p.q('#subfolderInput').value==='SavedImages' && !p.q('[data-slot="dirty-indicator"]'),`W11 ${lang}: discard restores stored draft and removes marker`);const clean=new p.win.Event('beforeunload',{cancelable:true});p.win.dispatchEvent(clean);assert(!clean.defaultPrevented,`W12 ${lang}: clean tab has no unload guard`);}
      await p.unmount();
    }
    {
      const p=await page('full',{session:[],history:[rec()],local:{uiLanguage:lang}},{hash:'#storage'}),clear=p.q('[data-slot="statistics-clear"]');
      await p.click(clear);assert(!p.calls.messages.includes('STATISTICS_CLEAR') && p.q('[data-slot="statistics-clear-cancel"]'),`W13 ${lang}: first Clear only arms confirmation`);
      const confirm=p.q('[data-slot="statistics-clear-confirm"]');if(confirm){await p.click(confirm);assert(p.calls.messages.filter(m=>m==='STATISTICS_CLEAR').length===1,`W14 ${lang}: second explicit confirmation clears exactly once`);}await p.unmount();
    }
    {
      const p=await page('full',{session:[],history:[],local:{uiLanguage:lang}},{hash:'#debug'});await p.type(p.q('#debugSearch'),'abc');const clear=p.q('[data-slot="debug-clear-search"]');assert(!!clear,`W15 ${lang}: nonempty Debug search offers clear`);if(clear){await p.click(clear);assert(p.q('#debugSearch').value==='' && p.doc.activeElement===p.q('#debugSearch'),`W16 ${lang}: clearing query restores field focus`);}await p.unmount();
    }
  }

  {
    const good=rec({postUrl:'https://x.com/owner/status/1700000000000000000'}),p=await page('full',{session:[good],history:[],local:{uiLanguage:'en'},jobs:[]},{search:'?op='+good.id,hash:'#downloads'});
    assert(p.qa('[data-job]').length===1 && !p.q('[data-slot="empty"]'),'W17: historical operation does not contradict Empty');
    await p.key(p.q('[data-job] [data-slot="source-menu"]'),'Enter');
    assert(p.q('[role="menuitem"][target="_blank"][rel="noopener noreferrer"]')?.href===good.postUrl,'W18: Open source remains separate from Copy for historical records');await p.unmount();
  }
  {
    const state={session:[],history:[],local:{uiLanguage:'en'},jobs:Array.from({length:4},(_,i)=>({id:'wf-ack-'+i,op:'wf-ack-'+i,filename:'ok'+i+'.png',state:'complete',site:'x'}))};
    const p=await page('full',state,{hash:'#downloads'});await p.type(p.q('#globalSearch'),'ok');
    const bad=unnamedFailure();state.session=[bad];state.jobs.push({id:'wf-hidden',op:bad.id,filename:'hidden.png',state:'failed',error:'NETWORK_FAILED'});
    await p.U.act(async()=>{for(const listener of state.changeListeners || [])listener({imageSaverFeedbackV1:{newValue:{}}},'session');for(const listener of state.msgListeners || [])listener({action:'DOWNLOADS_CHANGED'});await sleep(0);});await p.settle(8);
    assert(!p.calls.messages.includes('FEEDBACK_MARK_SEEN'),'W19: hidden failure is not acknowledged under a search filter');
    await p.type(p.q('#globalSearch'),'');assert(p.calls.messages.includes('FEEDBACK_MARK_SEEN'),'W20: clearing filters acknowledges the now-visible failure');await p.unmount();
  }
  // =================================================================================================
  console.log('\n--- R46. UI-STATS-DETAILS-13: Statistics Details as five outcome cards, evidence/volume cards and a two-part footer ---');
  {
    const NB = '\u00a0', V = (over = {}) => rec({ filename: 'clip.mp4', output: { type: 'video', ext: '.mp4', evidence: 'verified_mime', mime: 'video/mp4', sizeBytes: 37500000, sizeKind: 'measured' }, ...over });
    const tile = (p, k) => p.q('[data-slot="stat-tiles"] [data-stat="' + k + '"]');
    const num = (p, k) => tile(p, k)?.querySelector('[data-slot="value"]')?.textContent;
    const ev = (p, k) => p.q('[data-slot="type-evidence"] [data-type="' + k + '"]');
    // the supplied reference scenario (fixture data only): one verified video, 37,500,000 measured bytes, nothing else
    for (const lang of ['en', 'ru']) {
      const state = { session: [], history: [V()], local: { uiLanguage: lang, historyEnabled: true } };
      const p = await page('full', state, { hash: '#history' });
      assert(p.q('[data-slot="stats-details-frame"]') && !p.q('[data-slot="stats-details"] [data-slot="collapsible-trigger"]'), `R46a ${lang}: the detailed statistics stay mounted behind the platform Details button`);


      assert(p.qa('[data-slot="stat-tiles"] > li').length===5 && p.q('[data-slot="type-evidence"]') && p.q('[data-slot="total-volume"]'), `R46b ${lang}: all five outcomes, media evidence and volume are available without an opening action`);
      assert(['total', 'success', 'failed', 'cancelled', 'unknown'].map((k) => num(p, k)).join() === '1,1,0,0,0' && p.qa('[data-slot="stat-tiles"] > li').length === 5 && p.q('[data-highlight="rate"]').textContent.includes('100%') && p.q('[data-measure="video"]').textContent.includes('1'), `R46c ${lang}: the reference scenario reads Operations 1, Saved 1, Errors 0, Cancelled 0, Unknown 0, Video 1, 100%`);
      assert(p.q('[data-slot="volume-value"]').textContent === (lang === 'en' ? '37.5' : '37,5') + NB + (lang === 'en' ? 'MB' : 'МБ'), `R46d ${lang}: 37,500,000 measured bytes show as the existing formatter's 37.5 MB (${lang})`);
      const cards = p.qa('[data-slot="stat-tiles"] > li');
      assert(cards.every((li) => li.querySelector('[data-slot="value"]') && li.querySelector('[data-slot="label"]') && !li.querySelector('a') && li.querySelectorAll('button').length === (li.getAttribute('data-stat') === 'unknown' ? 1 : 0)) && cards.map((li) => li.getAttribute('data-stat')).join() === 'total,success,failed,cancelled,unknown', `R46e ${lang}: five peer metrics with readable labels; only Unknown result has a help control`);
      assert(cards.filter(li => li.dataset.active === 'true').map(li => li.dataset.stat).join() === 'total,success' && cards.filter(li => li.querySelector('[data-slot="value"]').dataset.zero === 'true').map(li => li.dataset.stat).join() === 'failed,cancelled,unknown', `R46f ${lang}: only positive outcomes get an accent and zeros stay muted`);
      assert(tile(p, 'unknown').querySelector('[data-slot="label"]').textContent === (lang === 'en' ? 'Unknown' : 'Неясно') && !!tile(p, 'unknown').querySelector('[data-slot="unknown-help"]'), `R46g ${lang}: the fifth card shows the short label with the help trigger (the full reason is in the tooltip, R47)`);
      assert(['pic', 'video', 'gif'].every((k) => ev(p, k)?.querySelector('svg[aria-hidden="true"]') && ev(p, k).querySelector('b')) && p.qa('[data-slot="type-evidence"] > li').length === 3 && ev(p, 'video').querySelector('b').textContent === '1' && ev(p, 'video').querySelector('b').dataset.verified==='true' && ev(p, 'pic').querySelector('b').dataset.verified==='false', `R46h ${lang}: three evidence rows with type icons; the confirmed count is a green figure only when above zero`);
      assert(ev(p,'video').querySelector('[data-slot=evidence-verified] dt').textContent === (lang==='en'?'Verified type':'Подтверждён') && ev(p,'video').querySelector('[data-slot=evidence-verified] dd').textContent==='1' && ev(p,'video').querySelector('[data-slot=evidence-hinted] dd').textContent==='0', `R46i ${lang}: structured labels distinguish verified evidence from filename hints`);
      const vol = p.q('[data-slot="total-volume"]'), notes = p.q('[data-slot="stats-notes"]');
      assert(vol?.closest('[data-slot="stats-method"] summary') && /Total volume|Общий объём/.test(vol.textContent) && /Known total size: 37\.5\u00a0MB|Известный суммарный размер: 37,5\u00a0МБ/.test(vol.querySelector('[data-slot="size-text"]').textContent) && !/at least|не менее/.test(vol.querySelector('[data-slot="size-text"]').textContent) && !vol.textContent.includes('0' + NB + 'MB'), `R46j ${lang}: the method summary includes the exact total when every save is measured`);
      assert(notes && notes.contains(p.q('[data-slot="rate-definition"]')) && notes.contains(p.q('[data-slot="scope-note"]')) && p.q('[data-slot="rate-definition"] svg[aria-hidden="true"]') && p.q('[data-slot="scope-note"] svg[aria-hidden="true"]') && p.q('[data-slot="rate-definition"]').textContent.length > 20 && p.q('[data-slot="scope-note"]').textContent.length > 40 && !p.q('[data-slot="stats-notes"] [title]'), `R46k ${lang}: both explanations stay in one footer as visible text with their own icons (no tooltip-only copy)`);


      await p.unmount();
    }
    // mixed outcomes, partial size and the evidence figures
    {
      const recs = [
        ...[0, 1, 2, 3].map(() => rec({ output: { type: 'pic', ext: '.jpg', evidence: 'verified_mime', mime: 'image/jpeg', sizeBytes: 1000000, sizeKind: 'measured' } })), rec({ output: { type: 'pic', ext: '.jpg', evidence: 'filename_hint', sizeBytes: 2000000, sizeKind: 'measured' } }),
        ...[0, 1, 2].map(() => V({ output: { type: 'video', ext: '.mp4', evidence: 'verified_mime', mime: 'video/mp4', sizeBytes: 10000000, sizeKind: 'measured' } })), rec({ output: { type: 'video', ext: '.mp4', evidence: 'verified_mime', mime: 'video/mp4', sizeBytes: null, sizeKind: 'none' } }),
        rec({ output: { type: 'gif', ext: '.gif', evidence: 'verified_mime', mime: 'image/gif', sizeBytes: 500000, sizeKind: 'estimated' } }),
        ...[0, 1, 2].map(() => rec({ state: 'failed', output: {}, failure: failure('download', 'network') })), ...[0, 1].map(() => rec({ state: 'cancelled', output: {} })), rec({ state: 'interrupted', output: {}, failure: failure('save', 'outcome_unknown') }),
      ];
      const p = await page('full', { session: [], history: recs, local: { uiLanguage: 'en', historyEnabled: true } }, { hash: '#history' });

      assert(['total', 'success', 'failed', 'cancelled', 'unknown'].map((k) => num(p, k)).join() === '16,10,3,2,1' && p.q('[data-highlight="rate"]').textContent.includes('76.9%'), 'R46n: mixed outcomes fill all five cards; the rate stays saved/(saved+failed) = 10/13 = 76.9%, excluding cancelled and unknown');
      assert([['pic','4','1'],['video','4','0'],['gif','1','0']].every(([type,verified,hinted])=>ev(p,type).querySelector('[data-slot="evidence-verified"] dt').textContent==='Verified type'&&ev(p,type).querySelector('[data-slot="evidence-verified"] dd').textContent===verified&&ev(p,type).querySelector('[data-slot="evidence-hinted"] dt').textContent==='From filename'&&ev(p,type).querySelector('[data-slot="evidence-hinted"] dd').textContent===hinted), 'R46o: confirmed and filename-based evidence stay distinguishable and match the aggregate');
      assert(p.q('[data-slot="volume-value"]').textContent.startsWith('at least') && /Size measured for 8 of 10 successful saves.*header estimates \(1\).*size unknown for 1/.test(p.q('[data-slot="size-text"]').textContent), 'R46p: a partial total keeps its lower-bound wording and the measured/estimated/missing coverage');
      await p.unmount();
    }
    // only cancelled / unknown outcomes, and no known size
    {
      const un = await page('full', { session: [], history: [rec({ state: 'interrupted', output: {}, failure: failure('save', 'outcome_unknown') }), rec({ state: 'cancelled', output: {} })], local: { uiLanguage: 'en', historyEnabled: true } }, { hash: '#history' });

      assert(['total', 'success', 'failed', 'cancelled', 'unknown'].map((k) => num(un, k)).join() === '2,0,0,1,1' && un.q('[data-highlight="rate"]').textContent.includes('—%') && /unknown/.test(un.q('[data-slot="volume-value"]').textContent) && !/^0/.test(un.q('[data-slot="volume-value"]').textContent), 'R46q: cancelled/unknown-only data shows an unknown rate and an unknown size, never 0 MB or an invented 100%');
      await un.unmount();
    }
    // large localized counts and bytes (explicit aggregate answer)
    for (const lang of ['en', 'ru']) {
      const big = { total: 1325579, success: 1234567, failed: 89012, cancelled: 1000, unknown: 0, types: { pic: { total: 900000, verified: 800000, hinted: 100000 }, video: { total: 234567, verified: 200000, hinted: 34567 }, gif: { total: 100000, verified: 90000, hinted: 10000 }, unknown: 0 }, size: { knownBytes: 98765432100, measuredCount: 1200000, estimatedCount: 0, missingCount: 34567 } };
      const p = await page('full', { session: [], history: [], statsOverride: big, local: { uiLanguage: lang, historyEnabled: true } }, { hash: '#history' });

      const fmt = (n) => n.toLocaleString(lang === 'en' ? 'en-US' : 'ru-RU');
      assert(num(p, 'total') === fmt(1325579) && num(p, 'success') === fmt(1234567) && num(p, 'failed') === fmt(89012) && p.q('[data-slot="volume-value"]').textContent === (lang === 'en' ? 'at least 98.8' + NB + 'GB' : 'не менее 98,8' + NB + 'ГБ') && ev(p, 'pic').textContent.includes(fmt(800000)) && p.q('[data-slot="stat-tiles"]').textContent.includes(fmt(1000)), `R46r ${lang}: large counts and bytes are grouped by the language's rules`);
      await p.unmount();
    }
    // loading, read failure, empty, paused with retained data, site filtering and live refresh
    {
      const failedRead = await page('full', { session: [], history: [], local: { uiLanguage: 'en', historyEnabled: true }, failStats: true }, { hash: '#history' });
      assert(!failedRead.q('[data-slot="stats-details"]') && !failedRead.q('[data-slot="stat-tiles"]') && failedRead.q('[role="alert"]'), 'R46s: a failed read shows the alert and no Details or zero cards');
      await failedRead.unmount();
      const empty = await page('full', { session: [], history: [], local: { uiLanguage: 'en', historyEnabled: true } }, { hash: '#history' });

      assert(!empty.q('[data-slot="stat-tiles"]') && !empty.q('[data-slot="total-volume"]') && !empty.q('[data-slot="type-evidence"]') && empty.q('[data-slot="stats-notes"] [data-slot="rate-definition"]') && empty.q('[data-slot="stats-notes"] [data-slot="scope-note"]') && empty.q('[data-slot="stats-empty"]'), 'R46t: with no data Details shows only the two explanations; the empty frame stays');
      await empty.unmount();
      const paused = await page('full', { session: [], history: [V(), V({ state: 'failed', output: {}, failure: failure('download', 'network') })], local: { uiLanguage: 'en', historyEnabled: false } }, { hash: '#history' });

      assert(paused.q('[data-slot="disabled-note"]') && num(paused, 'total') === '2' && num(paused, 'success') === '1' && num(paused, 'failed') === '1', 'R46u: recording off keeps the notice and the retained totals in the cards');
      await paused.unmount();
      // site filter and live refresh keep the disclosure open and scope every card
      const history = [V({ site: 'reddit' }), V({ site: 'reddit', state: 'failed', output: {}, failure: failure('download', 'network') }), V({ site: 'x' }), V({ site: 'x' })];
      const state = { session: [], history, local: { uiLanguage: 'en', historyEnabled: true } };
      const p = await page('full', state, { hash: '#history' });

      const refresh = async () => { await emitPostChange(p,{action:'STATISTICS_CHANGED'}); await p.settle(6); };
      assert(['total', 'success', 'failed'].map((k) => num(p, k)).join() === '4,3,1', 'R46v: all sites: 4 operations, 3 saved, 1 failed');
      await p.key(p.q('#statisticsSite'), 'Enter'); await p.key(p.qa('[role="option"]').find((n) => n.textContent.trim() === 'Reddit'), 'Enter'); await p.settle();
      assert(['total', 'success', 'failed'].map((k) => num(p, k)).join() === '2,1,1' && p.q('[data-slot="stats-details-frame"]') && /37\.5/.test(p.q('[data-slot="volume-value"]').textContent) && ev(p, 'video').querySelector('b').textContent === '1', 'R46w: choosing a site scopes every card, the evidence and the volume and keeps the panel visible');
      state.history = history.concat([V({ site: 'reddit' })]); await refresh();
      assert(num(p, 'total') === '3' && num(p, 'success') === '2' && /75/.test(p.q('[data-slot="volume-value"]').textContent) && p.q('[data-slot="stats-details-frame"]'), 'R46x: a live refresh updates the permanent panel for the selected site (two videos = 75.0 MB)');
      await p.unmount();
    }
    // Keep the responsive evidence and outcome grids in the shipped stylesheet.
    {
      statsGridChecks();
      const tsx = read('ui/src/components/app/stats-card.tsx');
      assert(!/#[0-9a-fA-F]{6}\b/.test(tsx) && !/37[.,]?5|37500000/.test(tsx), 'R46z: tones use semantic tokens and no sample figure is hard-coded in the component');
    }
  }

  // =================================================================================================
  console.log('\n--- R47. UI-POPUP-POLISH-15: compact popup header count and scroll, one-line metadata, Saved dot, Unknown result help ---');
  {
    const NB = '\u00a0', xAuthor = (id) => ({ site: 'x', id, name: id });
    const job = (id, over = {}) => ({ id, op: 'op-' + id, filename: id + '.png', state: 'complete', site: 'x', createdAt: 100, received: 1500000, total: 1500000, speed: 0, error: '', author: xAuthor('thesafeannaanon'), ...over });
    const meta = (el) => el.querySelector('[data-slot="meta-line"]');
    for (const lang of ['en', 'ru']) {
      const L = lang === 'en' ? { saved: 'Saved', dl: 'Downloads', count: (n) => n + ' saved' } : { saved: 'Сохранено', dl: 'Загрузки', count: (n) => 'Сохранено: ' + n };
      const state = { session: [], history: [], local: { uiLanguage: lang }, jobs: [job('long-author', { received: 37500000, total: 37500000 }), job('no-author', { author: undefined, filename: 'plain.jpg', received: 63000, total: 63000 }), job('no-size', { received: 0, total: null, filename: 'nosize.png', author: undefined }), job('failed-one', { state: 'failed', error: 'NETWORK_FAILED', received: 0 }), job('receiving-one', { state: 'receiving', received: 500, total: 1000, speed: 10 }), job('cancelled-one', { state: 'cancelled', received: 0 })] };
      const p = await page('quick', state);
      const header = p.q('[data-popup="quick"] > header');
      const badge = p.q('[data-slot="saved-count"]');
      assert(badge && header.contains(badge) && !p.q('#quickMain').contains(badge) && badge.querySelector('.sr-only').textContent === L.count(3) && !p.q('[data-slot="quick-actions"]').contains(badge) && !p.q('[data-popup="quick"] h2') && p.qa('[data-slot="saved-count"]').length === 1, `R47a ${lang}: the live saved count sits in the header beside the brand (complete jobs only: 3 of 6), with no heading row above the list`);
      assert(p.q('#quickMain').tagName === 'MAIN' && p.q('#quickMain').getAttribute('aria-label') === L.dl && p.q('section[aria-label="' + L.dl + '"]'), `R47b ${lang}: the list region and section keep the localized Downloads name`);
      assert(p.qa('[data-slot="quick-actions"] button').length === 3 && p.qa('[data-slot="quick-actions"] button').every((b) => b.getAttribute('aria-label') && b.title) && p.q('#openSettingsButton'), `R47c ${lang}: Pause/Resume, Clear and Settings stay together in the header with their names`);
      // The unframed native scrollport remains separate from the fixed header and footer (REF77).
      const root = p.q('[data-popup="quick"] > [data-slot="downloads-scroll-area"]');
      assert(root && root === p.q('#quickMain') && root.tabIndex === 0 && p.q('[data-popup="quick"] > footer') && !root.contains(header) && !root.contains(p.q('[data-popup="quick"] > footer')) && p.qa('[data-slot="downloads-scroll-area"]').length === 1 && !p.q('[data-radix-scroll-area-viewport], [data-slot="downloads-scrollbar"]'), `R47d ${lang}: one keyboard-scrollable native viewport between a fixed header and footer`);
      // fallback row renderer (the popup has no feedback records): one line, status + flexible author + size, no dangling dot
      const la = meta(p.q('[data-job="long-author"]')), na = meta(p.q('[data-job="no-author"]')), ns = meta(p.q('[data-job="no-size"]'));
      assert(la.textContent === L.saved + ' @thesafeannaanon · 37.5' + NB + (lang === 'en' ? 'MB' : 'МБ').replace('.', ',') || la.textContent === L.saved + ' @thesafeannaanon · ' + (lang === 'en' ? '37.5' : '37,5') + NB + (lang === 'en' ? 'MB' : 'МБ'), `R47e ${lang}: a long handle row keeps a dot-free author pill and the size separator`);
      assert(la.className.includes('whitespace-nowrap') && la.querySelector('[data-slot="meta-author"]').className.includes('text-ellipsis') && la.querySelector('[data-slot="meta-author"]').getAttribute('title') === '@thesafeannaanon' && la.lastElementChild.className.includes('shrink-0'), `R47f ${lang}: the author alone takes the remaining width, with a full title and fixed size`);
      assert(na.textContent === L.saved + ' 63' + NB + (lang === 'en' ? 'KB' : 'КБ') && !na.querySelector('[data-slot="meta-author"]') && !/·\s*$/.test(na.textContent) && ns.textContent.trim() === L.saved, `R47g ${lang}: a missing author leaves a size without a leading separator`);
      assert(na.querySelector('.sr-only')?.textContent.trim()===L.saved && la.querySelector('.sr-only')?.textContent.trim()===L.saved && !la.querySelector('[data-slot="saved-dot"]'),`REF77 ${lang}: popup completion status remains accessible without the redundant visible Saved dot/label`);
      assert(!meta(p.q('[data-job="failed-one"]')) && !meta(p.q('[data-job="receiving-one"]')) && !meta(p.q('[data-job="cancelled-one"]')) && !p.q('[data-job="failed-one"] [data-slot="saved-dot"]') && (await p.info(p.q('[data-job="failed-one"]')))?.querySelector('[data-slot="job-error"]'), `R47h ${lang}: failed/receiving/cancelled rows keep their status text, no Saved accent, and the error block behind the info control`);
      await p.closeInfo();
      // thumbnails: no corner mark on a confirmed save; the Saved dot is decorative and beside the text; other states keep their overlay
      const overlay = (row) => row.querySelector('[data-slot="media-thumbnail"] > span[class*="-top-1.5"]');
      assert(p.qa('[data-job][data-state="complete"]').every((row) => !overlay(row) && !row.querySelector('[data-slot="saved-dot"]') && row.querySelector('[data-slot="media-thumbnail"]').textContent.trim().length <= 4) && ['failed-one', 'receiving-one', 'cancelled-one'].every((id) => overlay(p.q('[data-job="' + id + '"]'))?.querySelector('svg')), `R47i ${lang}: completed thumbnails omit status decoration; missing previews retain type fallback and other states keep their overlay`);
      // the counter is the controller's live state
      state.jobs.push(job('late', { received: 10, total: 10 }));
      await p.U.act(async () => { for (const cb of state.msgListeners || []) cb({ action: 'DOWNLOADS_CHANGED' }); await sleep(5); }); await p.settle(6);
      assert(p.q('[data-slot="saved-count"] .sr-only').textContent === L.count(4), `R47j ${lang}: a newly completed job raises the header count from the same live state`);
      await p.unmount();
      const none = await page('quick', { session: [], history: [], local: { uiLanguage: lang }, jobs: [job('only-failed', { state: 'failed', error: 'NETWORK_FAILED', received: 0 })] });
      assert(none.q('[data-slot="saved-count"] .sr-only')?.textContent===L.count(0) && !none.q('[data-popup="quick"] h2') && none.qa('[data-slot="quick-actions"] button').length === 3, `R47k ${lang}: with nothing saved the count says zero and the controls stay`);
      await none.unmount();
    }
    // the record-backed renderer (full Downloads): same one-line rule, caveats and non-complete states stay readable
    {
      const ok = rec({ site: 'x', filename: 'ok.png', author: xAuthor('thesafeannaanon'), output: { type: 'pic', ext: '.png', evidence: 'verified_mime', mime: 'image/png', sizeBytes: 37500000, sizeKind: 'measured' } });
      const est = rec({ site: 'x', filename: 'est.png', author: xAuthor('short'), output: { type: 'pic', ext: '.png', evidence: 'verified_mime', mime: 'image/png', sizeBytes: 2000000, sizeKind: 'estimated' } });
      const intended = rec({ site: 'x', filename: 'intended.png', filenameKind: 'intended', author: xAuthor('anyone'), output: { type: 'pic', ext: '.png', evidence: 'verified_mime', mime: 'image/png', sizeBytes: 1000, sizeKind: 'measured' } });
      const bad = rec({ site: 'x', state: 'failed', filename: 'bad.png', author: xAuthor('anyone'), output: {}, failure: failure('download', 'network') });
      const jobs = [ok, est, intended, bad].map((r, i) => ({ id: 'job-r' + i, op: r.id, filename: r.filename, state: r.state === 'failed' ? 'failed' : 'complete', site: 'x', createdAt: 100 + i, received: 10, total: 10, error: r.state === 'failed' ? 'NETWORK_FAILED' : '', author: r.author }));
      const p = await page('full', { session: [ok, est, intended, bad], history: [], local: { uiLanguage: 'en' }, jobs }, { hash: '#downloads' });
      const row = (r) => p.q('[data-state-kind][data-job="job-r' + [ok, est, intended, bad].indexOf(r) + '"]');
      const m = (r) => row(r).querySelector('[data-slot="meta"]');
      assert(meta(m(ok))?.querySelector('.sr-only')?.textContent.trim() === 'Saved' && meta(m(ok)).querySelector('[data-slot="meta-author"]')?.title === '@thesafeannaanon' && m(ok).textContent.endsWith('37.5' + NB + 'MB') && m(est).textContent.endsWith('≈ 2.0' + NB + 'MB'), 'R47l: full-manager record metadata keeps accessible Saved status, full author and estimated size');
      assert(meta(m(intended)) && /intended|запланировано|name is planned|planned/i.test(m(intended).textContent), 'R47m: the unconfirmed-name caveat remains visible in the completed row');
      assert(!meta(m(bad)) && row(bad).querySelector('[data-slot="media-thumbnail"] > span[class*="-top-1.5"] svg') && [ok, est, intended].every((r) => !row(r).querySelector('[data-slot="saved-dot"], [data-slot="media-thumbnail"] > span[class*="-top-1.5"]')), 'R47n: completed rows are quiet and failed rows keep their overlay');
      assert(row(ok).getAttribute('aria-label') === null && row(ok).querySelector('[data-slot="result-summary"]').getAttribute('aria-label').includes('@thesafeannaanon') && row(ok).querySelector('[data-slot="result-summary"]').getAttribute('aria-label').includes('ok.png'), 'R47o: the accessible row description still carries the full author and name');
      await p.unmount();
    }
    // Full-manager fallback rows use the same completed-file metadata.
    for (const lang of ['en', 'ru']) {
      const p = await page('full', { session: [], history: [], local: { uiLanguage: lang }, jobs: [job('full-fallback', { received: 37500000, total: 37500000 })] }, { hash: '#downloads' });
      const m = p.q('[data-job="full-fallback"] p[role="status"]');
      const expected = lang === 'en' ? 'Saved @thesafeannaanon · 37.5' + NB + 'MB' : 'Сохранено @thesafeannaanon · 37,5' + NB + 'МБ';
      assert(meta(m) && m.textContent === expected, `R47l1 ${lang}: full-manager fallback keeps the accessible status, author and exact size`);
      assert(!m.querySelector('[data-slot="saved-dot"]') && !p.q('[data-job="full-fallback"] [data-slot="media-thumbnail"] > span[class*="-top-1.5"]'), `R47l2 ${lang}: full-manager fallback removes the redundant completion marks`);
      await p.unmount();
    }
    // Statistics Details: Unknown result with a keyboard-accessible help; the size note is plain muted text
    for (const lang of ['en', 'ru']) {
      const T = lang === 'en' ? { short: 'Unknown', reason: 'Browser download record unavailable', help: 'Why the result is unknown', others: 'Operations|Saved|Errors|Cancelled' } : { short: 'Неясно', reason: 'Нет записи о загрузке в браузере', help: 'Почему исход неизвестен', others: 'Операций|Сохранено|Ошибки|Отменено' };
      const p = await page('full', { session: [], history: [rec({ state: 'interrupted', output: {}, failure: failure('save', 'outcome_unknown') }), rec(), rec({ state: 'cancelled', output: {} })], local: { uiLanguage: lang, historyEnabled: true } }, { hash: '#history' });

      const tiles = p.qa('[data-slot="stat-tiles"] > li'), unknown = tiles[4], help = unknown.querySelector('[data-slot="unknown-help"]');
      assert(tiles.slice(0, 4).map((li) => li.querySelector('[data-slot="label"]').textContent).join('|') === T.others && unknown.querySelector('[data-slot="label"]').textContent === T.short && unknown.querySelector('[data-slot="value"]').textContent === '1' && help && help.tagName === 'BUTTON' && help.getAttribute('aria-label') === T.help && help.querySelector('svg[aria-hidden="true"]') && !unknown.textContent.includes(T.reason), `R47p ${lang}: the fifth card says "${T.short}" with a named help button; the other labels stay compact and the count stays exact; the reason is not printed in the card`);
      assert(p.qa('[data-slot="tooltip-content"]').length === 0, `R47q ${lang}: the reason is hidden until asked`);
      await p.U.act(async () => { help.focus(); await sleep(0); }); await p.settle(4);
      const tip = p.q('[data-slot="tooltip-content"]');
      const described = p.doc.getElementById(help.getAttribute('aria-describedby') || '');
      assert(tip && tip.textContent.includes(T.reason) && described && described.getAttribute('role') === 'tooltip' && described.textContent.includes(T.reason), `R47r ${lang}: keyboard focus opens the reason in a Radix tooltip`);
      await p.key(help, 'Escape');
      assert(p.qa('[data-slot="tooltip-content"]').length === 0 && p.doc.activeElement === help, `R47s ${lang}: Escape dismisses it and keeps focus on the help button`);
      await p.click(help); const opened = p.qa('[data-slot="tooltip-content"]').length > 0; await p.click(help);
      assert(opened && p.qa('[data-slot="tooltip-content"]').length === 0, `R47t ${lang}: a tap, Enter or Space toggles it (touch has no hover)`);
      const note = p.q('[data-slot="size-text"]');
      assert(note && note.parentElement === p.q('[data-slot="total-volume"]') && note.className.includes('text-muted-foreground') && !/(^| )(bg-|border|rounded|px-|py-)/.test(note.className) && note.textContent.length > 20, `R47u ${lang}: the size note is muted text directly in the Total volume card, with no inner box`);
      await p.unmount();
    }
  }

  // =================================================================================================
  console.log('\n--- R48. Popup: count beside the name, source actions in a menu, rounded post card, full manager unchanged ---');
  {
    const xAuthor = (id) => ({ site: 'x', id, name: id });
    const css = read('ui/src/index.css');
    const mk = (id, over) => ({ id, op: 'op-' + id, canShareMedia: true, filename: id + '.jpg', state: 'complete', site: 'x', createdAt: 100, received: 696000, total: 696000, speed: 0, error: '', downloadId: 5, ...over });
    const jobs = [
      mk('m-single', { createdAt: 200, filename:'2026-11-05_19-37-33_ x_mmnyang_oo.png', author: xAuthor('3nmo_440'), postUrl: 'https://x.com/3nmo_440/status/1' }),
      mk('m-1', { author: xAuthor('matsuudesu'), postUrl: 'https://x.com/matsuudesu/status/2', batch: 'batch-m', batchIndex: 0 }),
      mk('m-2', { author: xAuthor('matsuudesu'), postUrl: 'https://x.com/matsuudesu/status/2', batch: 'batch-m', batchIndex: 1 }),
    ];
    const batches = [{ id: 'batch-m', site: 'x', count: 2, saved: 2, failed: 0, cancelled: 0, skipped: 0, remaining: 0, createdAt: 100, author: xAuthor('matsuudesu') }];
    const quickDocument=read('ui/quick.html'),shell=read('ui/public/assets/quick-shell.css'),shellAt=quickDocument.indexOf('href="./assets/quick-shell.css"');
    assert(/<body data-quick-document>/.test(quickDocument) && shellAt>0 && shellAt<quickDocument.indexOf('/src/quick-main.tsx') && /html, body, #root\s*\{[^}]*width:\s*424px[^}]*height:\s*540px[^}]*overflow:\s*hidden/.test(shell), 'Popup: a local blocking stylesheet sizes html/body/root before React, including body portals');
    assert(/min-width:\s*424px/.test(shell)&&/max-width:\s*424px/.test(shell)&&/max-height:\s*100dvh/.test(shell)&&!/min-height:\s*540px/.test(shell)&&/\[data-popup="quick"\]\s*\{[^}]*height:100%/.test(css),'Popup: fixed width and a height capped by the available toolbar viewport');
    assert(/\[data-popup="quick"\] \.ml-list-post \{ --post-stack-size:2\.75rem/.test(css), 'REF77: the popup post square matches the 44px thumbnail axis');
    for (const lang of ['en', 'ru']) {
      const L = lang === 'en' ? { short: (n) => n + ' saved', full: (n) => n + ' saved', more: 'More actions', copy: 'Copy source link', open: 'Open source post', copied: 'Source link copied' }
        : { short: (n) => n + ' сохр.', full: (n) => 'Сохранено: ' + n, more: 'Ещё действия', copy: 'Копировать ссылку на источник', open: 'Открыть исходный пост', copied: 'Ссылка на источник скопирована' };
      const writes = [], p = await page('quick', { session: [], history: [], local: { uiLanguage: lang }, jobs, batches }, { clipboard: { writeText: async (v) => writes.push(v) } });
      const header = p.q('[data-popup="quick"] > header'), slot = p.q('[data-slot="quick-count"]'), badge = p.q('[data-slot="saved-count"]'), h1 = header.querySelector('h1');
      assert(badge && badge.parentElement === slot && slot.previousElementSibling.contains(h1) && h1.parentElement === slot.parentElement && p.qa('[data-slot="quick-actions"] button').length === 3, `R48c ${lang}: the count and measured-volume summary sit below the name, the three controls stay together`);
      assert(badge.querySelector('[aria-hidden="true"].truncate')?.textContent.includes(lang==='en'?'3 saved':'Сохранено: 3') && badge.querySelector('.sr-only').textContent === L.full(3) && badge.querySelectorAll('[aria-hidden="true"]').length === 2, `R48d ${lang}: compact visible count with the full localized meaning for assistive technology`);
      const rows = p.qa('[data-popup="quick"] [data-job]');
      assert(rows.length === 3 && rows.every((r) => r.querySelector('[data-slot="source-menu"]') && !r.querySelector(`button[aria-label="${L.copy}"]`) && !r.querySelector(`a[aria-label="${L.open}"]`)), `R48e ${lang}: a popup row keeps source actions in its More actions menu`);
      const trigger = p.q('[data-job="m-single"] [data-slot="source-menu"]');
      assert(trigger.getAttribute('aria-label') === L.more && trigger.getAttribute('title') === L.more && trigger.tagName === 'BUTTON', `R48f ${lang}: the menu trigger has a localized name`);
      await p.key(trigger, 'Enter'); const items = p.qa('[role="menu"] [role="menuitem"]');
      assert(items.slice(0,2).map((n) => n.textContent.trim()).join('|') === L.copy + '|' + L.open && items[1].tagName === 'A' && items[1].getAttribute('href') === jobs[0].postUrl && items[1].getAttribute('target') === '_blank' && /noopener/.test(items[1].getAttribute('rel')) && /noreferrer/.test(items[1].getAttribute('rel')), `R48g ${lang}: the menu preserves Copy source link and Open source post even with stale media-sharing flags`);
      await p.key(items[0], 'Enter'); await p.settle();
      assert(writes.at(-1) === FB.sharePostUrl(jobs[0].postUrl) && p.text().includes(L.copied), `R48h ${lang}: Copy source link copies the exact owning-post URL and reports it in a notification`);
      const group = p.q('[data-slot="batch-group"]'), toggle = group.querySelector('[data-slot="batch-toggle"]'), body = group.querySelector('[data-slot="collapsible-content"]'); const seen = [];
      const file=p.q('[data-job="m-single"] [data-slot="file-name"]');
      assert(file.textContent===jobs[0].filename&&file.title===jobs[0].filename&&file.querySelector('.sr-only')?.textContent==='2026-11-05_19-37-33_ '&&file.lastElementChild.textContent==='x_mmnyang_oo.png',`POPUP256 ${lang}: generated prefix is display-only hidden; the exact filename and its own space remain preserved`);
      assert(group.classList.contains('ml-list-post')&&!group.classList.contains('border')&&toggle.querySelector('[data-slot="stack-fallback"]')&&toggle.querySelector('[data-slot="stack-count"]').textContent==='2'&&body.querySelector('.ml-list-post-children'),`POPUP256 ${lang}: post has one layer tile and the children share a branch`);
      for (let k = 0; k < 3; k++) { await p.click(toggle); seen.push(toggle.getAttribute('aria-expanded') + ':' + body.getAttribute('aria-hidden') + ':' + body.hasAttribute('inert')); await p.click(toggle); seen.push(toggle.getAttribute('aria-expanded') + ':' + body.getAttribute('aria-hidden') + ':' + body.hasAttribute('inert')); }
      assert(seen.join() === 'false:true:true,true:false:false,false:true:true,true:false:false,false:true:true,true:false:false', `R48i ${lang}: the post disclosure collapses and expands repeatedly (hidden children are inert while collapsed): ${seen.join()}`);
      await p.unmount();
      // The full manager keeps its source actions with the shared completed-file metadata.
      const full = await page('full', { session: [], history: [], local: { uiLanguage: lang }, jobs, batches }, { hash: '#downloads' });
      const frow = full.q('[data-job="m-single"]');
      assert(frow?.querySelector('[data-slot="source-menu"]') && frow.querySelector('[data-slot="meta-line"]'), `R48j ${lang}: the full manager keeps source actions in one menu and shows compact completed-file metadata`);
      await full.unmount();
    }
  }

  // MANUAL-ACCEPTANCE-32: bundled favicons, accessible decorative fallbacks, source action without feedback.
  {
    const sites=['pawchive','anime-pictures','rule34','safebooru','gelbooru','realbooru','xbooru','hypnohub','curveybooru','mspabooru','yande.re','konachan','e-shuushuu','sankaku','tenor','giphy','wikimedia'];
    const fallback=['zerochan','danbooru','tbib','inkbooru','scatbooru','yakui','e621'];
    const jobs=[...sites,...fallback,'unknown.example','constructor'].map((site,i)=>({id:'job-mark-'+i,op:'op-mark-'+i,site,filename:'sample.png',state:'complete',createdAt:T0+i,received:100,total:100,postUrl:'https://x.com/owner/status/'+(i+1)}));
    const p=await page('full',{session:[],history:[],local:{uiLanguage:'en'},jobs},{hash:'#downloads'});
    for(const site of sites){const img=p.q(`[data-slot="site-heading"] img[data-site="${site}"]`);assert(img?.getAttribute('src')===`./assets/site-${site}.png` && img.getAttribute('alt')==='' && img.getAttribute('aria-hidden')==='true' && fs.existsSync(path.join(ROOT,'popup/assets/site-'+site+'.png')),`32-mark ${site}: decorative favicon is bundled locally`);}
    for(const site of fallback)assert(Boolean(p.q(`[data-slot="site-heading"] svg[data-site="${site}"] text`)),`32-mark ${site}: unavailable favicon has a local distinct monogram`);
    assert(Boolean(p.q('[data-site="unknown.example"] [data-slot="site-heading"] svg')),'32-mark: an unknown site has a local globe');
    assert(Boolean(p.q('[data-site="constructor"] [data-slot="site-heading"] svg')),'32-mark: a host named constructor also uses the unknown-site fallback');
    const img=p.q('[data-slot="site-heading"] img[data-site="pawchive"]');await p.win.__ui.act(async()=>img.dispatchEvent(new p.win.Event('error')));await p.settle();
    assert(!p.q('[data-slot="site-heading"] img[data-site="pawchive"]') && Boolean(p.q('[data-site="pawchive"] [data-slot="site-heading"] svg')),'32-mark: failed local image switches to the local fallback without retrying a remote source');
    assert(Boolean(p.q('[data-job="job-mark-0"] [data-slot="source-menu"]')),'32-source: source actions remain visible from the queue without feedback');
    await p.unmount();
  }

  // BULK30: real controls show drafts, explicit import changes and a focused cached preview.
  {
    const state={session:[],history:[],local:{uiLanguage:'en'},jobs:[{id:'job-preview',op:'op-preview',filename:'sample.jpg',state:'complete',received:123,total:123,downloadId:9,createdAt:T0,site:'pixiv'}],thumbnails:{'job-preview':'data:image/webp;base64,UklGRigCAABXRUJQVlA4WAoAAAAgAAAAHwAAHwAASUNDUMgBAAAAAAHIAAAAAAQwAABtbnRyUkdCIFhZWiAH4AABAAEAAAAAAABhY3NwAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAQAA9tYAAQAAAADTLQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAlkZXNjAAAA8AAAACRyWFlaAAABFAAAABRnWFlaAAABKAAAABRiWFlaAAABPAAAABR3dHB0AAABUAAAABRyVFJDAAABZAAAAChnVFJDAAABZAAAAChiVFJDAAABZAAAAChjcHJ0AAABjAAAADxtbHVjAAAAAAAAAAEAAAAMZW5VUwAAAAgAAAAcAHMAUgBHAEJYWVogAAAAAAAAb6IAADj1AAADkFhZWiAAAAAAAABimQAAt4UAABjaWFlaIAAAAAAAACSgAAAPhAAAts9YWVogAAAAAAAA9tYAAQAAAADTLXBhcmEAAAAAAAQAAAACZmYAAPKnAAANWQAAE9AAAApbAAAAAAAAAABtbHVjAAAAAAAAAAEAAAAMZW5VUwAAACAAAAAcAEcAbwBvAGcAbABlACAASQBuAGMALgAgADIAMAAxADZWUDggOgAAABADAJ0BKiAAIAA+bTKWR6QioiEoCACADYllAHYAAICgoAD+6Wkf//SbP+Js/4mz4RX/1DikPAAAAAA='}};
    const p=await page('full',state,{hash:'#saving'});
    // FILENAME-MULTI-TOKENS-01: one labelled group of toggle chips replaces the preset select.
    await p.mousedown(p.tabs().find(t=>t.getAttribute('data-section')==='history'));
    await p.mousedown(p.tabs().find(t=>t.getAttribute('data-section')==='saving'));
    const group=p.q('[data-slot="filename-tokens"]'),chip=k=>group.querySelector('button[data-token="'+k+'"]'),pressed=()=>[...group.querySelectorAll('button[aria-pressed="true"]')].map(b=>b.dataset.token).join(',');
    assert(group?.getAttribute('role')==='group' && group.id==='filenameTemplate' && p.q('#'+group.getAttribute('aria-labelledby')).textContent==='File naming' && !p.q('[role="combobox"]#filenameTemplate'),'bulk30-render1: naming choices are one labelled group (the old select is gone)');
    assert([...group.querySelectorAll('button')].map(b=>b.dataset.token+':'+b.type+':'+b.textContent).join('|')==='original:button:1Original filename|date:button:Date (UTC)|time:button:Time (UTC)|site:button:Site|author:button:Author' && pressed()==='original','saving133: chips expose selected steps without idle plus prefixes; Original is pressed by default');
    await p.click(chip('site'));
    assert(p.q('#folderPreviewPath').textContent.endsWith('x.jpg') && !state.local.filenameTemplate && pressed()==='site','bulk30-render2: live preview changes while the preference is still a draft');
    await p.click(chip('time'));
    assert(pressed()==='date,time,site' && p.q('#folderPreviewPath').textContent.endsWith('2026-10-21_09-05-03_x.jpg') && !state.local.filenameTemplate,'publication57-render: Time also selects Date; the draft preview shows date and time first');
    await p.click(chip('author'));
    assert(p.q('#folderPreviewPath').textContent.endsWith('2026-10-21_09-05-03_x_username.jpg') && p.settings.store.getState().filenameTemplate==='date+time+site+author','tokens60-render2: all parts in the fixed order');
    assert(p.q('[data-slot="overview-path"]')?.textContent.endsWith('photo.jpg') && !p.q('[data-slot="overview-path"]').textContent.includes('username_photo'),'tokens60-render3: the saved routing summary keeps the saved name while the draft differs');
    await p.click(chip('time'));assert(pressed()==='date,site,author','tokens60-render4: turning Time off keeps Date');
    await p.click(chip('time'));await p.click(chip('date'));assert(pressed()==='site,author','tokens60-render5: turning Date off also turns Time off');
    await p.click(chip('original'));assert(pressed()==='original' && p.settings.store.getState().filenameTemplate==='original','tokens60-render6: Original filename clears every part');
    await p.win.__ui.act(async()=>{p.settings.discard();await p.settings.prepareImport(JSON.stringify({kind:'MediaLatch settings',version:1,settings:{subfolder:'Imported'}}))});await p.settle();
    await p.U.act(async()=>{p.win.location.hash='#storage'});await p.settle();
    const transfer=p.q('[data-slot="settings-transfer"]');
    assert(transfer.textContent.includes('Imported') && !state.local.subfolder,'bulk30-render3: import changes are shown before writing');
    const apply=[...transfer.querySelectorAll('button')].find(b=>b.textContent==='Apply imported settings');await p.click(apply);
    assert(state.local.subfolder==='Imported' && !p.q('[data-slot="settings-import-preview"]'),'bulk30-render4: explicit apply saves and clears the import preview');
    await p.mousedown(p.q('[data-section="downloads"]'));
    const preview=p.q('button[aria-label="Preview sample.jpg"]');
    assert(Boolean(preview),'bulk30-render5: cached thumbnails expose a labelled focus target');
    await p.win.__ui.act(async()=>preview.focus());await p.settle();
    assert(p.qa('[role="tooltip"] img').some(img=>img.getAttribute('src')===state.thumbnails['job-preview']),'bulk30-render6: keyboard focus opens a larger image from the existing local cache');
    await p.key(preview,'Escape');assert(p.doc.activeElement===preview,'bulk30-render7: closing the preview retains focus');
    await p.click(preview);assert(Boolean(p.q('[data-slot="image-preview"]')),'preview47: thumbnail opens the extension viewer');
    assert(p.qa('[role="tooltip"]').length===0,'preview47: clicking hides the small hover preview');
    assert(p.q('[data-slot="image-preview"] input[type="file"]')?.accept.includes('image/png'),'preview47: unavailable originals offer explicit local-file selection');
    await p.key(p.q('[data-slot="image-preview"]'),'Escape');await p.U.act(()=>sleep(150));await p.settle();assert(!p.q('[data-slot="image-preview"]') && p.doc.activeElement===preview,'preview47: Escape closes and restores thumbnail focus');
    await p.unmount();
  }


  // INLINE-MOTION-POLISH-01 (PathCrumbs): typing remounts only the changed crumb; the rest of the path and the field focus stay.
  {
    const p=await page('full',{session:[],history:[],local:{uiLanguage:'en'}},{hash:'#saving'});
    const steps=()=>p.qa('[data-slot="path-crumbs"] [data-slot="crumb-step"]'),before=steps(),input=p.q('#subfolderInput');
    input.focus();await p.type(input,'SavedImagesX');const after=steps();
    assert(before.length===3 && after.length===3 && after[0]===before[0] && after[2]===before[2] && after[1]!==before[1] && after[1].querySelector('[data-slot="path-crumb"]').textContent==='SavedImagesX' && p.doc.activeElement===input && p.q('#folderPreviewPath').textContent.includes('SavedImagesX'),'motion60-crumbs: only the changed crumb remounts (and settles in); the field keeps focus and the real preview text');
    await p.unmount();
  }

  await savedCompletionChecks();

  // SETTINGS-POPUP-MOTION-61: rapid section switching keeps the same field, its draft and focusability; the active panel is the shown one,
  // and every section trigger has its decorative icon hook.
  {
    const p=await page('full',{session:[],history:[],local:{uiLanguage:'en'}},{hash:'#saving'});
    const input=p.q('#subfolderInput');input.focus();await p.type(input,'Drafted');
    for(const name of ['notifications','saving','embed','saving'])await p.mousedown(p.q(`[data-section="${name}"]`));
    const active=p.q('[role="tabpanel"][data-state="active"]');
    assert(p.q('#subfolderInput')===input && input.value==='Drafted' && active.contains(input) && !active.hidden && p.qa('[role="tabpanel"][data-state="active"]').length===1 && p.q('#settingsSaveBar').getAttribute('data-state')==='dirty' && p.qa('[data-slot="tabs-trigger"]').every(t=>t.querySelector('svg[data-slot="tab-icon"]')),'motion61-tabs: rapid switching keeps the field element and its draft in the one shown panel; every trigger has its icon hook');
    await p.unmount();
  }

  // UI139-02: the WebKit progress value keeps its unconditional fill gradient without layout-thrashing width transitions.
  {
    const css = read('ui/src/index.css');
    const rules = [...css.matchAll(/progress::-webkit-progress-value\s*\{([^}]*)\}/g)].map((m) => m[1]);
    assert(rules.length === 1 && !rules.some((r) => /transition/.test(r)) && /background:\s*linear-gradient/.test(rules[0]), 'UI139-02: the progress-value fill gradient stays unconditional without width transitions');
  }

  await navReveal223Checks();

  // ML-07: when the floating Save bar appears (first edit) or grows (localized wrap) and covers the focused field, that field is brought above it;
  // focus and the draft stay, a field the bar does not cover is not moved, and the clearance goes away with the bar.
  {
    const rect = (top, bottom) => ({ left: 0, right: 390, top, bottom, width: 390, height: bottom - top, x: 0, y: top });
    const run = async (fieldTop) => {
      const probe = { bar: [690, 754], reveals: [], observers: [] };
      const p = await page('full', { session: [], history: [], local: { uiLanguage: 'en' } }, { hash: '#saving', prepareWindow: (win) => {
        win.HTMLElement.prototype.scrollIntoView = function (o) { probe.reveals.push({ id: this.id, o }); };
        win.HTMLElement.prototype.getBoundingClientRect = function () { return this.id === 'settingsSaveBar' ? rect(...probe.bar) : this.id === 'subfolderInput' ? rect(fieldTop, fieldTop + 40) : rect(0, 0); };
        win.ResizeObserver = class { constructor(fn) { probe.observers.push(fn); } observe() {} unobserve() {} disconnect() {} };
      } });
      return { p, probe };
    };
    const { p, probe } = await run(700);
    const clearance = () => p.doc.documentElement.style.getPropertyValue('--settings-save-clearance');
    const input = p.q('#subfolderInput');
    input.focus();
    assert(clearance() === '' && probe.reveals.length === 0, 'ML-07: a clean form has no Save bar clearance and nothing is scrolled on focus');
    await p.type(input, 'Drafted');
    assert(probe.reveals.length === 1 && probe.reveals[0].id === 'subfolderInput' && probe.reveals[0].o.block === 'nearest' && clearance() === '88px' && p.doc.activeElement === input && input.value === 'Drafted' && p.q('#settingsSaveBar').getAttribute('data-state') === 'dirty', 'ML-07: the bar appearing over the focused Subfolder field reveals it above the bar (nearest, with the 24px clearance), keeping focus and the draft');
    probe.bar = [650, 754];
    for (const fn of probe.observers) fn();
    assert(clearance() === '128px' && probe.reveals.length === 2 && probe.reveals[1].id === 'subfolderInput', 'ML-07: a taller (localized, wrapped) bar updates the clearance and reveals the edited field again');
    probe.bar = [790, 844];
    for (const fn of probe.observers) fn();
    assert(probe.reveals.length === 2 && p.doc.activeElement === input, 'ML-07: a resize that leaves the field uncovered scrolls nothing');
    await p.mousedown(p.q('[data-section="notifications"]'));
    assert(clearance() === '' && !p.q('#settingsSaveBar') && probe.reveals.length === 2, 'ML-07: unrelated navigation removes the bar and its clearance without scrolling');
    await p.mousedown(p.q('[data-section="saving"]'));
    assert(p.q('#subfolderInput') === input && input.value === 'Drafted' && clearance() !== '', 'ML-07: returning to Saving keeps the draft and the bar');
    await p.click(p.q('#discardSettingsButton'));
    assert(clearance() === '' && input.value !== 'Drafted', 'ML-07: Discard clears the clearance with the bar');
    await p.unmount();
    // a field far above the bar is never moved, and unmounting a dirty bar leaves no clearance behind
    const quiet = await run(100);
    const field = quiet.p.q('#subfolderInput');
    field.focus();
    await quiet.p.type(field, 'Away');
    assert(quiet.probe.reveals.length === 0 && quiet.p.doc.documentElement.style.getPropertyValue('--settings-save-clearance') === '88px', 'ML-07: a field the bar does not cover is not scrolled');
    const root = quiet.p.doc.documentElement;
    await quiet.p.unmount();
    assert(root.style.getPropertyValue('--settings-save-clearance') === '', 'ML-07: unmounting a dirty Save bar removes the clearance');
  }

  // SETTINGS-POPUP-MOTION-61: the corner example settles in a keyed wrapper only. The radio items keep their elements and focus, the
  // choice is written at once, and turning notices off removes only the example.
  {
    const state={session:[],history:[],local:{uiLanguage:'en',noticeCorner:'top-right'}};
    const p=await page('full',state,{hash:'#notifications'});
    const items=p.qa('[data-slot="corner-option"]'),wrap=p.q('[data-slot="example-placement"]');
    assert(wrap?.getAttribute('data-corner')==='top-right' && wrap.getAttribute('aria-hidden')===null && wrap.querySelector('[data-slot="example-toast"][aria-hidden="true"]'),'motion61-corner-initial: the example sits in the stored corner and stays decorative');
    const target=items.find(x=>x.getAttribute('data-corner')==='bottom-left');await p.U.act(async()=>target.focus());await p.click(target);
    const moved=p.q('[data-slot="example-placement"]');
    assert(moved===wrap && moved.getAttribute('data-corner')==='bottom-left' && p.qa('[data-slot="corner-option"]').every((x,i)=>x===items[i]) && p.doc.activeElement===target && state.local.noticeCorner==='bottom-left','motion61-corner: the example retargets without remounting; the picker keeps its items and focus, and the choice is saved at once');
    await p.click(p.q('#notifySuccessSectionSwitch'));
    assert(!p.q('[data-slot="example-placement"]') && p.qa('[data-slot="corner-option"]').every((x,i)=>x===items[i]),'motion61-corner-off: turning notices off removes the example only');
    await p.unmount();
  }

  // SETTINGS-POPUP-MOTION-61: the quick mark keeps its element, gradient references and accessible name across a theme change; only its
  // arrow path carries the decorative hook.
  {
    const p=await page('quick',{session:[],history:[],local:{uiLanguage:'en'}});
    const button=p.q('[data-slot="quick-theme"]'),svg=button.querySelector('svg'),label=button.getAttribute('aria-label');
    await p.click(button);await p.settle(3);
    const arrow=svg.querySelector('[data-slot="brand-arrow"]'),ids=[...svg.querySelectorAll('linearGradient')].map(g=>g.id);
    assert(p.q('[data-slot="quick-theme"]')===button && button.querySelector('svg')===svg && svg.querySelectorAll('[data-slot="brand-arrow"]').length===1 && arrow.getAttribute('stroke')===`url(#${ids[1]})` && button.getAttribute('aria-label')!==label,'motion61-brand: a theme change keeps the button and mark elements; the arrow keeps its own gradient; the name follows the theme');
    await p.unmount();
  }

  // SETTINGS-POPUP-MOTION-61: no data never becomes a filled bar: an empty statistics page has no platform bar and no type mix.
  {
    const p=await page('full',{session:[],history:[],local:{uiLanguage:'en'}},{hash:'#history'});
    assert(p.q('[data-slot="top-sites"]') && p.qa('[data-slot="stat-bar"]').length===0 && !p.q('[data-slot="saved-type-mix"]'),'motion61-bars-empty: empty statistics reveal no invented bar');
    await p.unmount();
  }

  // SETTINGS-POPUP-MOTION-61 (positive control): saved files give one measured bar per platform row and a type mix.
  {
    const p=await page('full',{session:[],history:[rec({site:'x'}),rec({site:'x'}),rec({site:'reddit'})],local:{uiLanguage:'en',historyEnabled:true}},{hash:'#history'});
    const bars=p.qa('[data-slot="stat-bar"]'),rows=p.qa('[data-slot="platform-row"]');
    assert(rows.length===2 && bars.length===rows.length && Math.abs(parseFloat(bars[0].style.width)-200/3)<0.01 && Math.abs(parseFloat(bars[1].style.width)-100/3)<0.01 && p.q('[data-slot="saved-type-mix"]'),'motion61-bars: every platform row shows its share of all saved files and the type mix is shown '+JSON.stringify({rows:rows.map(r=>r.dataset.site),bars:bars.map(b=>b.style.width),mix:!!p.q('[data-slot="saved-type-mix"]')}));
    await p.unmount();
  }

  // SETTINGS-POPUP-MOTION-61: the full manager row (operation record + job) pops its Saved accent once, whichever of the record and the
  // job reaches complete first; a later refresh keeps the element.
  for (const order of ['job-first','record-first']) {
    const r=rec({state:'saving',filename:'rr.png',output:{type:'unknown'}});
    const state={session:[r],history:[],local:{uiLanguage:'en'},jobs:[{id:'job-rr',op:r.id,filename:'rr.png',state:'exporting',received:2048,total:2048,speed:0,error:'',createdAt:1}]};
    const p=await page('full',state,{hash:'#downloads'});
    const jobs=async()=>{await p.U.act(async()=>{for(const cb of state.msgListeners||[])cb({action:'DOWNLOADS_CHANGED'});await sleep(5)});await p.settle(5)};
    const records=async()=>{await p.U.act(async()=>{for(const cb of (state.changeListeners||[]).slice())cb({imageSaverFeedbackV1:{newValue:{}}},'session');await sleep(5)});await p.settle(5)};
    const done=async(which)=>{if(which==='job'){state.jobs=[{...state.jobs[0],state:'complete'}];await jobs()}else{state.session=[rec({...r,state:'complete',output:{type:'pic',ext:'.png',evidence:'verified_mime',mime:'image/png',sizeBytes:2048,sizeKind:'measured'}})];await records()}};
    const dot=()=>p.q('[data-job="job-rr"] [data-slot="saved-dot"]');
    assert(p.q('[data-job="job-rr"][data-slot="result-item"]') && !dot(),`motion61-row-start ${order}: the manager shows the operation row without a Saved accent`);
    await done(order==='job-first'?'job':'record');await done(order==='job-first'?'record':'job');
    const popped=dot();
    assert(popped?.getAttribute('data-pop')==='true',`motion61-row-pop ${order}: the manager row pops its Saved accent when it first shows it`);
    await jobs();await records();
    assert(dot()===popped,`motion61-row-tick ${order}: later refreshes keep the same accent element`);
    await p.unmount();
  }

  // REVIEW-65: a completion hidden by a kept-mounted panel or reduced motion must not arm a later success pop.
  for (const scenario of ['hidden', 'reduced', 'cancelled', 'hide-before-start', 'preference-change']) {
    const state={session:[],history:[],local:{uiLanguage:'en'},jobs:[{id:'job-pop65',op:'op-pop65',filename:'pop65.png',state:'exporting',received:2048,total:2048,speed:0,error:'',createdAt:1}]};
    const listeners=new Set();
    const media={matches:scenario==='reduced',addEventListener:(_,fn)=>listeners.add(fn),removeEventListener:(_,fn)=>listeners.delete(fn)};
    const p=await page('full',state,{hash:scenario==='hidden'?'#saving':'#downloads',prepareWindow:win=>{win.matchMedia=()=>media}});
    if(scenario==='hidden'){
      await p.mousedown(p.q('[data-section="downloads"]'));
      await p.mousedown(p.q('[data-section="saving"]'));
    }
    state.jobs=[{...state.jobs[0],state:'complete'}];
    await p.U.act(async()=>{for(const cb of state.msgListeners||[])cb({action:'DOWNLOADS_CHANGED'});await sleep(5)});await p.settle(5);
    const dot=()=>p.q(`${['hidden','hide-before-start'].includes(scenario)?'[data-slot="results-section"] ':''}[data-job="job-pop65"] [data-slot="saved-dot"]`);
    if(scenario==='cancelled') {
      assert(dot()?.hasAttribute('data-pop'),'review65-pop-start: a visible completion still starts its accent');
      await p.U.act(async()=>dot().dispatchEvent(new p.win.Event('animationcancel',{bubbles:true})));
    }
    if(scenario==='hide-before-start')await p.mousedown(p.q('[data-section="saving"]'));
    if(scenario==='preference-change')await p.U.act(async()=>{media.matches=true;for(const fn of [...listeners])fn({matches:true})});
    assert(!dot(),`review65-pop-${scenario}: an unseen or cancelled decoration is consumed without animationend`);
    if(scenario==='hidden') {
      await p.mousedown(p.q('[data-section="downloads"]'));
      assert(!dot(),'review65-pop-reshow: showing Downloads does not replay an unseen completion');
    }
    await p.unmount();
  }

  // FILENAME-MULTI-TOKENS-01: Russian chips, an unknown stored value selects nothing, and saving disables the chips.
  {
    const state={session:[],history:[],local:{uiLanguage:'ru',filenameTemplate:'time'}};
    const p=await page('full',state,{hash:'#saving'});
    const group=p.q('[data-slot="filename-tokens"]');
    assert([...group.querySelectorAll('button')].map(b=>b.textContent).join('|')==='1Исходное имя|Дата (UTC)|Время (UTC)|Сайт|Автор' && [...group.querySelectorAll('button[aria-pressed="true"]')].map(b=>b.dataset.token).join()==='original','saving133-ru: Russian labels and selected step badge; invalid stored value selects only Original');
    await p.click(group.querySelector('[data-token="date"]'));
    let release;state.setGate=new Promise(r=>{release=r;});
    let saving;
    await p.U.act(async()=>{saving=p.settings.save();});
    const disabledWhileSaving=p.settings.store.getState().saving && [...group.querySelectorAll('button')].every(b=>b.disabled);
    await p.U.act(async()=>{release();await saving;});await p.settle();
    assert(state.local.filenameTemplate==='publication-date' && disabledWhileSaving,'tokens60-render-save: a date-only selection saves as the legacy spelling; every chip is disabled while saving');
    await p.unmount();
  }

  // CLAUDE-MEDIA-VIEWER-52: compact viewer frame, MP4 activation, native player without autoplay, local MP4 selection, stop and revoke on close.
  {
    const probe = await page('quick', { session: [], history: [], local: { uiLanguage: 'en' } });
    const F = probe.U.viewerFrame; await probe.unmount();
    const portrait = F({ width: 1265, height: 1627 }, { width: 1440, height: 900 }), landscape = F({ width: 1800, height: 1200 }, { width: 1440, height: 900 });
    const small = F({ width: 300, height: 200 }, { width: 1440, height: 900 }), narrow = F({ width: 1265, height: 1627 }, { width: 390, height: 844 }), unknown = F({ width: 0, height: 0 }, { width: 1440, height: 900 });
    assert(portrait.width <= 620 && portrait.width >= 340 && portrait.height <= 820, `viewer52-frame: a 1265x1627 portrait gets a narrow card, not a wide theater (${JSON.stringify(portrait)})`);
    assert(landscape.width <= 1360 && landscape.height <= 820 && landscape.width > portrait.width, `viewer52-frame: landscape fits the viewport gaps (${JSON.stringify(landscape)})`);
    assert(small.width === 340 && small.height === 200 + 32 + 2 + 61, `viewer52-frame: small media is not upscaled; the card keeps a usable toolbar width (${JSON.stringify(small)})`);
    assert(narrow.width <= 390 - 24 && narrow.height <= 844 - 24, `viewer52-frame: a narrow viewport never clips the card (${JSON.stringify(narrow)})`);
    assert(unknown.width <= 560 && unknown.height <= 420, 'viewer52-frame: before the dimensions are known the card stays modest');
    for (const lang of ['en', 'ru']) {
      const jobs = [{ id: 'job-clip', op: 'op-clip', site: 'x', filename: 'clip.mp4', state: 'complete', received: 10, total: 10, createdAt: T0 }, { id: 'job-webm', op: 'op-webm', site: 'x', filename: 'other.webm', state: 'complete', received: 10, total: 10, createdAt: T0 - 1 }];
      const p = await page('full', { session: [], history: [], local: { uiLanguage: lang }, jobs }, { hash: '#downloads' });
      const name = lang === 'en' ? 'Preview' : 'Предпросмотр';
      const clip = p.q(`button[aria-label="${name} clip.mp4"]`);
      assert(clip && !p.q(`button[aria-label="${name} other.webm"]`), `viewer52-activate ${lang}: a completed MP4 thumbnail is an activatable control; other video containers are not`);
      if (!clip) { await p.unmount(); continue; }
      await p.click(clip);
      const viewer = p.q('[data-slot="image-preview"]');
      assert(viewer && p.qa('[role="tooltip"]').length === 0, `viewer52-activate ${lang}: the MP4 thumbnail opens the viewer and hides the hover preview`);
      const input = viewer.querySelector('input[type="file"]');
      assert(input?.accept.split(',').includes('video/mp4') && input.accept.includes('image/gif'), `viewer52-fallback ${lang}: an unavailable original offers local MP4/GIF selection`);
      const urls = [], revoked = [], paused = [];
      p.win.URL.createObjectURL = (b) => { urls.push(b); return 'blob:chrome-extension://testid/clip-' + urls.length; };
      p.win.URL.revokeObjectURL = (u) => revoked.push(u);
      p.win.HTMLMediaElement.prototype.pause = function () { paused.push(this.getAttribute('src')); };
      p.win.HTMLMediaElement.prototype.load = function () {};
      Object.defineProperty(input, 'files', { configurable: true, value: [new p.win.File(['mp4-bytes'], 'clip.mp4', { type: 'video/mp4' })] });
      await p.win.__ui.act(async () => { input.dispatchEvent(new p.win.Event('change', { bubbles: true })); }); await p.settle();
      const video = p.q('[data-slot="media-preview-video"]');
      assert(video && video.hasAttribute('controls') && video.hasAttribute('playsinline') && video.getAttribute('preload') === 'metadata' && !video.hasAttribute('autoplay') && !video.autoplay && video.getAttribute('src') === 'blob:chrome-extension://testid/clip-1', `viewer52-player ${lang}: a native <video controls playsinline preload=metadata> without autoplay plays the chosen MP4`);
      assert(!p.q('[data-slot="image-preview"] button[aria-pressed]') && p.q('[data-slot="image-preview"]').getAttribute('data-kind') === 'video', `viewer52-player ${lang}: the image fit/100% control is not offered for video`);
      await p.key(video, 'ArrowLeft');
      assert(p.q('[data-slot="media-preview-video"]') === video, `viewer52-keys ${lang}: arrow keys on the video stay with the player`);
      await p.key(p.q('[data-slot="image-preview"]'), 'Escape'); await p.U.act(()=>sleep(200)); await p.settle();
      assert(!p.q('[data-slot="image-preview"]') && paused.length >= 1 && revoked.includes('blob:chrome-extension://testid/clip-1'), `viewer52-close ${lang}: closing stops playback, detaches the source and revokes its object URL`);
      await p.unmount();
    }
    const q = await page('quick', { session: [], history: [], local: { uiLanguage: 'en' }, jobs: [{ id: 'job-clip', op: 'op-clip', site: 'x', filename: 'clip.mp4', state: 'complete', received: 10, total: 10, createdAt: T0 }] });
    const quickClip = q.q('button[aria-label="Preview clip.mp4"]');
    if (quickClip) await q.click(quickClip);
    assert(quickClip && q.calls.messages.includes('IMAGE_PREVIEW_OPEN'), 'viewer52-popup: the popup hands an MP4 to the worker viewer route');
    await q.unmount();
  }

  // UI-VIOLET-PRO-34: new interaction contracts of the redesigned pages.
  {
    const webp = 'data:image/webp;base64,UklGRigCAABXRUJQVlA4WAoAAAAgAAAAHwAAHwAASUNDUMgBAAAAAAHIAAAAAAQwAABtbnRyUkdCIFhZWiAH4AABAAEAAAAAAABhY3NwAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAQAA9tYAAQAAAADTLQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAlkZXNjAAAA8AAAACRyWFlaAAABFAAAABRnWFlaAAABKAAAABRiWFlaAAABPAAAABR3dHB0AAABUAAAABRyVFJDAAABZAAAAChnVFJDAAABZAAAAChiVFJDAAABZAAAAChjcHJ0AAABjAAAADxtbHVjAAAAAAAAAAEAAAAMZW5VUwAAAAgAAAAcAHMAUgBHAEJYWVogAAAAAAAAb6IAADj1AAADkFhZWiAAAAAAAABimQAAt4UAABjaWFlaIAAAAAAAACSgAAAPhAAAts9YWVogAAAAAAAA9tYAAQAAAADTLXBhcmEAAAAAAAQAAAACZmYAAPKnAAANWQAAE9AAAApbAAAAAAAAAABtbHVjAAAAAAAAAAEAAAAMZW5VUwAAACAAAAAcAEcAbwBvAGcAbABlACAASQBuAGMALgAgADIAMAAxADZWUDggOgAAABADAJ0BKiAAIAA+bTKWR6QioiEoCACADYllAHYAAICgoAD+6Wkf//SbP+Js/4mz4RX/1DikPAAAAAA=';
    // middle truncation: the visible end keeps the extension and whole characters; the split halves rebuild the exact name
    {
      const U = (await page('quick', { session: [], history: [], local: { uiLanguage: 'en' } })).U;
      const cases = ['AQMU2Fpn7vH3xKk9QeZt1mWc0RrBdYsL4uNjE8aGfTiOpVwXyZ6ZciufW.mp4', 'a.png', 'очень-длинное-имя-файла-с-кириллицей-и-эмодзи-😀😀😀-конец.jpeg', 'flag-🇯🇵🇯🇵🇯🇵🇯🇵🇯🇵🇯🇵🇯🇵.gif', 'no-extension-but-quite-a-long-name-anyway-0123456789'];
      for (const name of cases) {
        const [head, tail] = U.splitName(name);
        assert(head + tail === name && (!tail || tail.endsWith(name.slice(name.lastIndexOf('.') > 0 && name.length - name.lastIndexOf('.') <= 10 ? name.lastIndexOf('.') : name.length))) && !/^[\uDC00-\uDFFF]/.test(tail) && !/[\uD800-\uDBFF]$/.test(head), 'ui34-name: middle truncation keeps the whole name, its extension and complete characters: ' + name);
      }
      assert(U.splitName('a.png')[1] === '', 'ui34-name: a short name is not split');
    }
    // Collapsed groups keep local previews and the total count inside their one-line header.
    {
      const jobs = Array.from({ length: 6 }, (_, i) => ({ id: 'job-stack-' + i, op: 'op-stack-' + i, site: 'gelbooru', filename: 'g' + i + '.jpg', state: 'complete', received: 10, total: 10, createdAt: T0 + i }));
      jobs.push({ id: 'job-other', op: 'op-other', site: 'x', filename: 'later.jpg', state: 'complete', received: 10, total: 10, createdAt: T0 + 100 });
      const thumbnails = { 'job-stack-0': webp, 'job-stack-1': webp, 'job-stack-3': webp };
      const state = { session: [], history: [], local: { uiLanguage: 'en' }, jobs, thumbnails };
      const p = await page('quick', state);
      const group = p.q('[data-site="gelbooru"]');
      assert(group.querySelector('[data-slot="site-toggle"]').getAttribute('aria-expanded') === 'false', 'ui34-stack: an older group starts collapsed');
      const asked = p.calls.messages.filter((m) => m === 'THUMBNAIL_GET').length;
      assert(group.querySelector('[data-slot="site-toggle"] [data-slot="thumbnail-stack"] [data-slot="stack-count"]').textContent==='6' && group.querySelectorAll('[data-slot="site-toggle"] [data-slot="stack-thumb"]').length===2 && !group.querySelector('[data-slot="site-count"], [data-slot="site-preview-strip"]') && group.querySelector('[data-preserve-content]').getAttribute('aria-hidden')==='true', 'ui34-stack: the collapsed popup header shows two available previews and the total count (6) without a second preview row');
      assert(p.qa('img').every((i) => /^(data:image\/webp|\.\/assets\/site-)/.test(i.getAttribute('src') || '')), 'ui34-stack: every image is a local preview or bundled mark (no remote request)');
      await p.click(group.querySelector('[data-slot="site-toggle"]'));
      assert(group.querySelector('[data-slot="thumbnail-stack"]').getAttribute('data-expanded')==='true'&&group.querySelector('[data-slot="site-stack-previews"]')&&group.querySelector('[data-slot="site-count"]').textContent==='6'&&p.calls.messages.filter((m) => m === 'THUMBNAIL_GET').length === asked, 'ui34-stack: an expanded group keeps the deck for its hidden exit state and exact total without another preview read');
      await p.unmount();
    }
    // the info control: click/Enter opens identity and outcome; Escape closes and returns focus
    {
      const long = 'AQMU2Fpn7vH3xKk9QeZt1mWc0RrBdYsL4uNjE8aGfTiOpVwXyZ6ZciufW.mp4';
      const p = await page('quick', { session: [], history: [], local: { uiLanguage: 'en' }, jobs: [{ id: 'job-long', op: 'op-long', site: 'reddit', filename: long, state: 'complete', received: 2048, total: 2048, createdAt: T0 }] });
      const trigger = p.q('[data-job="job-long"] [data-slot="job-info"]');
      assert(trigger.getAttribute('aria-label') === 'Media details: ' + long && p.q('[data-job="job-long"] [data-slot="file-name"]').textContent === long, 'ui34-info: the info control names the complete file; the row keeps the complete text');
      await p.win.__ui.act(async () => trigger.focus()); await p.key(trigger, 'Enter'); await p.click(trigger);
      const content = p.q('[data-slot="job-info-content"]');
      assert(content && content.textContent.includes(long) && /Saved|Complete/.test(content.textContent), 'ui34-info: opening it shows the full name and the outcome');
      await p.key(content, 'Escape');
      assert(!p.q('[data-slot="job-info-content"]') && p.doc.activeElement === trigger, 'ui34-info: Escape closes it and focus returns to the control');
      await p.unmount();
    }
    // notice position: four labelled radios bound to the immediate preference
    {
      const state = { session: [], history: [], local: { uiLanguage: 'en' } };
      const p = await page('full', state, { hash: '#notifications' });
      const radios = p.qa('#noticeCorner [role="radio"]');
      assert(radios.length === 4 && p.q('#noticeCorner').getAttribute('aria-labelledby') === 'noticeCornerLabel' && radios.map((r) => r.textContent.trim()).join('|') === 'Top left|Top right|Bottom left|Bottom right' && radios[3].getAttribute('aria-checked') === 'true', 'ui34-corner: one labelled radio group with the four real corners in reading order; the default (bottom right) is checked');
      await p.click(radios[0]);
      assert(state.local.noticeCorner === 'top-left' && radios[0].getAttribute('aria-checked') === 'true' && p.q('[data-slot="example-toast"]').getAttribute('aria-hidden') === 'true', 'ui34-corner: choosing a corner saves it at once; the example stays decorative');
      await p.unmount();
    }
    // settings import: the dashed zone labels the native file input; a dropped file takes the same validated path, nothing is applied
    {
      const state = { session: [], history: [], local: { uiLanguage: 'en', subfolder: 'Keep' } };
      const p = await page('full', state, { hash: '#storage' });
      const zone = p.q('[data-slot="import-dropzone"]'), input = p.q('#settingsImport');
      assert(zone.tagName === 'LABEL' && zone.contains(input) && input.type === 'file' && input.getAttribute('aria-label').includes('Import backup') && zone.textContent.trim()==='Import', 'ui34-import: the dropzone is the label of the real file input (keyboard picker kept)');
      const drop = async (text) => { const file = new p.win.File([text], 'settings.json', { type: 'application/json' }); const ev = new p.win.Event('drop', { bubbles: true, cancelable: true }); ev.dataTransfer = { files: [file] }; await p.win.__ui.act(async () => { zone.dispatchEvent(ev); await sleep(20); }); await p.settle(6); };
      await drop('{not json');
      assert(/Invalid or unsupported settings file/.test(p.text()) && state.local.subfolder === 'Keep' && !p.q('[data-slot="settings-import-preview"]'), 'ui34-import: an invalid dropped file is refused and changes nothing');
      await drop(JSON.stringify({ kind: 'MediaLatch settings', version: 1, settings: { subfolder: 'Dropped' } }));
      assert(p.q('[data-slot="settings-import-preview"]')?.textContent.includes('Dropped') && state.local.subfolder === 'Keep', 'ui34-import: a valid dropped file shows the change preview and applies nothing until Apply');
      await p.unmount();
    }
    // debug: Group by operation is the square reference checkbox with its label; it changes the listing only
    {
      const now = Date.now();
      const ev = (i, op) => ({ seq: i, t: now - 60000 + i * 1000, lvl: 'info', src: 'worker', comp: 'download', act: 'step' + i, out: 'ok', op });
      const state = { session: [], history: [], local: { uiLanguage: 'en', debugEnabled: true }, debug: { events: [ev(1, 'op-a'), ev(2, 'op-b'), ev(3, 'op-a')], dropped: 0, expired: 0 } };
      const p = await page('full', state, { hash: '#debug' });
      const sw = p.q('#debugGroupCheckbox'), label = p.q('label[for="debugGroupCheckbox"]');
      assert(sw.getAttribute('role') === 'checkbox' && label?.textContent === 'Group by operation' && !p.q('[data-slot="debug-toolbar"] input[type="checkbox"]') && sw.closest('[data-slot="debug-filters"]'), 'ui34-group: the grouping control is the square reference checkbox with its associated label inside the filter grid');
      const before = p.qa('[data-slot="debug-event"]').length;
      await p.click(label);
      assert(sw.getAttribute('aria-checked') === 'true' && sw.querySelector('[data-slot="checkbox-indicator"] svg') && p.q('[data-slot="debug-groups"]') && p.qa('[data-slot="debug-event"]').length === before, 'ui34-group: one label press turns grouping on once, and the same events are listed');
      await p.key(sw, ' '); await p.click(sw);
      assert(sw.getAttribute('aria-checked') === 'false' && !p.q('[data-slot="debug-groups"]') && state.local.debugEnabled === true, 'ui34-group: the checkbox turns grouping off; recording is untouched');
      await p.unmount();
    }
  }

  for(const lang of ['en','ru']) {
    const p=await page('full',{session:[],history:[],local:{uiLanguage:lang,historyEnabled:true},jobs:[]},{hash:'#debug'});
    const box=p.q('#debugGroupCheckbox'),recording=p.q('#debugEnabledSwitch');
    assert(box?.getAttribute('role')==='checkbox' && box.getAttribute('aria-checked')==='false' && !box.querySelector('[data-slot="switch-thumb"]') && recording.getAttribute('role')==='switch','ui36 '+lang+': grouping is a square checkbox while recording remains a switch');
    const sets=p.calls.localSets.length;await p.click(p.q('label[for="debugGroupCheckbox"]'));
    assert(box.getAttribute('aria-checked')==='true' && box.querySelector('[data-slot="checkbox-indicator"] svg') && p.calls.localSets.length===sets,'ui36 '+lang+': label checks once, shows a checkmark and does not write settings');
    await p.click(box);assert(box.getAttribute('aria-checked')==='false' && !box.querySelector('[data-slot="checkbox-indicator"]'),'ui36 '+lang+': unchecked state removes the checkmark');await p.unmount();
  }
  {
    const webp='data:image/webp;base64,UklGRigCAABXRUJQVlA4WAoAAAAgAAAAHwAAHwAASUNDUMgBAAAAAAHIAAAAAAQwAABtbnRyUkdCIFhZWiAH4AABAAEAAAAAAABhY3NwAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAQAA9tYAAQAAAADTLQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAlkZXNjAAAA8AAAACRyWFlaAAABFAAAABRnWFlaAAABKAAAABRiWFlaAAABPAAAABR3dHB0AAABUAAAABRyVFJDAAABZAAAAChnVFJDAAABZAAAAChiVFJDAAABZAAAAChjcHJ0AAABjAAAADxtbHVjAAAAAAAAAAEAAAAMZW5VUwAAAAgAAAAcAHMAUgBHAEJYWVogAAAAAAAAb6IAADj1AAADkFhZWiAAAAAAAABimQAAt4UAABjaWFlaIAAAAAAAACSgAAAPhAAAts9YWVogAAAAAAAA9tYAAQAAAADTLXBhcmEAAAAAAAQAAAACZmYAAPKnAAANWQAAE9AAAApbAAAAAAAAAABtbHVjAAAAAAAAAAEAAAAMZW5VUwAAACAAAAAcAEcAbwBvAGcAbABlACAASQBuAGMALgAgADIAMAAxADZWUDggOgAAABADAJ0BKiAAIAA+bTKWR6QioiEoCACADYllAHYAAICgoAD+6Wkf//SbP+Js/4mz4RX/1DikPAAAAAA=';
    const jobs=Array.from({length:4},(_,i)=>({id:'job-count-'+i,op:'op-count-'+i,filename:'count.png',state:'complete',site:i===0?'reddit':'x',createdAt:T0+10-i,received:100,total:100}));
    const p=await page('quick',{session:[],history:[],local:{uiLanguage:'en'},jobs,thumbnails:Object.fromEntries(jobs.map(j=>[j.id,webp]))});
    const group=p.q('[data-slot="site-group"][data-site="x"]');
    assert(group.querySelector('[data-slot="site-toggle"] [data-slot="stack-count"]').textContent==='3' && group.querySelectorAll('[data-slot="site-toggle"] [data-slot="stack-thumb"]').length===3 && !group.querySelector('[data-slot="site-count"], [data-slot="site-preview-strip"]'),'ui36: a fully cached collapsed group shows three inline previews and the total count without extra preview rows');
    assert(group.querySelector('[data-slot="site-toggle"] [role="status"]').textContent.includes('Files: 3'),'ui36: compact site summary exposes its total to assistive technology too');await p.unmount();
  }
  await transferFreshnessChecks();
  for (const lang of ['en', 'ru']) {
    const r = rec({ state: 'resolving', site: 'konachan', filename: '', filenameKind: '', output: {} });
    const prep = rec({ state: 'resolving', site: 'konachan', filename: '', filenameKind: '', output: {} });
    const state = { session: [r, prep], history: [], local: { uiLanguage: lang }, jobs: [
      { id: 'job-stage', op: r.id, site: 'konachan', filename: 'big-wallpaper.png', state: 'receiving', received: 1024, total: 4096, speed: 512, createdAt: T0 },
      { id: prep.id, op: prep.id, managed: false, site: 'konachan', filename: '', state: 'resolving', received: 0, total: null, speed: 0, createdAt: T0 }] };
    const p = await page('full', state, { hash: '#downloads' });
    const row = p.q('[data-job="job-stage"]'), L = lang === 'en' ? { find: 'Finding source', saving: 'Saving' } : { find: 'Поиск источника', saving: 'Сохранение' };
    assert(row.querySelector('[data-slot="name"]')?.textContent.includes('big-wallpaper.png') && row.querySelector('[data-slot="meta"]').textContent.startsWith(L.saving) && !row.textContent.includes(L.find), `a40-stage1 ${lang}: a job in the byte queue shows its file name and Saving, not a stale pre-queue stage`);
    assert(p.q(`[data-job="${prep.id}"]`).textContent.includes(L.find), `a40-stage2 ${lang}: a preparation that has no queued job keeps its real stage`);
    await p.unmount();
  }
  for (const lang of ['en', 'ru']) {
    const off = await page('full', { session: [], history: [], local: { uiLanguage: lang, historyEnabled: false }, jobs: [] }, { hash: '#history' });
    assert(off.q('[data-slot="local-volume"]').textContent.includes(lang === 'en' ? 'unknown' : 'неизвестен'), `a40-empty0 ${lang}: with recording off, nothing recorded stays unknown, not 0 B`);
    await off.unmount();
    const p = await page('full', { session: [], history: [], local: { uiLanguage: lang, historyEnabled: true }, jobs: [] }, { hash: '#history' });
    const volume = p.q('[data-slot="local-volume"]').textContent, rate = p.q('[data-highlight="rate"]').textContent, pic = p.q('[data-highlight="pic"]').textContent;
    assert(volume.includes(lang === 'en' ? '0 B' : '0 Б') && !volume.includes(lang === 'en' ? 'unknown' : 'неизвестен'), `a40-empty1 ${lang}: no recorded operation is a zero volume, not unknown (unknown outcomes keep unknown: R46q)`);
    assert(rate.includes('—%') && !pic.includes('%'), `a40-empty2 ${lang}: no image share of zero saved files (the unknown rate stays —%)`);
    await p.unmount();
    for (const debugEnabled of [false, true]) {
      const d = await page('full', { session: [], history: [], local: { uiLanguage: lang, debugEnabled }, jobs: [] }, { hash: '#debug' });
      const hint = lang === 'en' ? 'Turn on Record debug events' : 'Включите «Записывать события отладки»';
      await d.settle(6);
      assert(d.q('[data-slot="debug-empty"]')?.textContent.includes(hint) === !debugEnabled, `a40-debug ${lang} ${debugEnabled}: the empty journal names how to start recording only while it is off`);
      const actions=d.qa('[data-slot="debug-actions"] button');
      assert(actions.length===4 && !actions[0].disabled && actions.slice(1).every(button=>button.disabled),`Debug ${lang}: an empty retained journal disables Copy, Download and Clear while Refresh remains available`);
      await d.unmount();
    }
  }
  // UI-ERGONOMICS-44: global search clear/Escape/Enter, Overview's desktop duplicate field, popup search, welcome theme tip.
  for (const lang of ['en', 'ru']) {
    const L = lang === 'en' ? { clear: 'Clear search', failed: 'Failed', tip: 'Tip: Activate the MediaLatch logo inside the extension popup to switch themes.' } : { clear: 'Очистить поиск', failed: 'Ошибки', tip: 'Совет: нажмите на логотип MediaLatch во всплывающем окне расширения, чтобы переключить тему.' };
    const jobs = [['cat.png', 'complete'], ['dog.png', 'complete'], ['clip.mp4', 'complete'], ['bad.png', 'failed']].map(([filename, st], i) => ({ id: 'job-e44-' + i, op: 'op-e44-' + i, site: 'x', filename, state: st, received: 10, total: 10, speed: 0, error: st === 'failed' ? 'NETWORK_FAILED' : '', createdAt: T0 + i }));
    const state = { session: [], history: [], local: { uiLanguage: lang, subfolder: 'Saved' }, jobs };
    const full = await page('full', state, { hash: '#history' });
    const G = () => full.q('#globalSearch'), clearBtn = () => full.q('[data-slot="global-search-clear"]'), sel = () => full.tabs().find((t) => t.getAttribute('aria-selected') === 'true')?.getAttribute('data-section');
    const tab = (name) => full.tabs().find((t) => t.getAttribute('data-section') === name);
    const types = () => full.qa('[data-slot="overview-queue"] [data-slot="queue-type-filter"] button'), rows = () => full.qa('[data-slot="overview-queue"] [data-job]');
    const keyEv = async (el, init) => { let ev; await full.U.act(async () => { ev = new full.win.KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init }); el.dispatchEvent(ev); await sleep(5); }); await full.settle(3); return ev; };
    // F1
    assert(!clearBtn() && !full.q('header kbd'), `ui44-f1a ${lang}: an empty global search has no shortcut hint or clear button`);
    for (const target of [full.doc.body, G()]) for (const init of [{ key: 'k', ctrlKey: true }, { key: 'K', metaKey: true }]) { G().blur(); const e = await keyEv(target, init); assert(!e.defaultPrevented && (target === G() || full.doc.activeElement !== G()), `ui44-f1-key ${lang}: modified K is not intercepted by global search`); }
    await full.click(types()[2]);
    await full.type(G(), 'nomatch');
    assert(clearBtn()?.getAttribute('aria-label') === L.clear && !full.q('header kbd') && rows().length === 0, `ui44-f1b ${lang}: a query shows a localized clear button without a shortcut hint`);
    full.doc.body.focus(); if (clearBtn()) await full.click(clearBtn());
    assert(G().value === '' && full.doc.activeElement === G() && rows().length === 1 && types()[2].getAttribute('aria-pressed') === 'true' && sel() === 'history' && !clearBtn(), `ui44-f1c ${lang}: clear empties only the query, returns focus to the field and keeps the media filter and section`);
    await full.type(G(), 'nomatch'); G().focus();
    const esc = await keyEv(G(), { key: 'Escape' });
    assert(G().value === '' && esc.defaultPrevented && full.doc.activeElement === G() && rows().length === 1 && types()[2].getAttribute('aria-pressed') === 'true' && sel() === 'history', `ui44-f1d ${lang}: Escape in the field clears the query and keeps focus, media filter and section`);
    const sets = full.calls.localSets.length, idle = await keyEv(G(), { key: 'Escape' });
    assert(!idle.defaultPrevented && G().value === '' && full.doc.activeElement === G() && sel() === 'history' && full.calls.localSets.length === sets, `ui44-f1e ${lang}: Escape on an empty field does nothing extra`);
    // F2
    await full.mousedown(tab('saving')); await full.type(full.q('#subfolderInput'), 'Draft44'); G().focus();
    await full.type(G(), 'cat'); const typed = sel();
    await full.type(G(), ''); const deleted = sel();
    await keyEv(G(), { key: 'Enter' }); const emptyEnter = sel();
    await full.type(G(), '   '); await keyEv(G(), { key: 'Enter' }); const blankEnter = sel();
    await full.type(G(), 'cat'); await keyEv(G(), { key: 'Enter', isComposing: true }); await keyEv(G(), { key: 'Enter', keyCode: 229 }); const composing = sel();
    await keyEv(G(), { key: 'Escape' }); const escaped = sel(); await full.type(G(), 'cat');
    assert([typed, deleted, emptyEnter, blankEnter, composing, escaped].every((s) => s === 'saving') && full.q('#subfolderInput').value === 'Draft44', `ui44-f2a ${lang}: typing, deleting, Escape, empty/blank Enter and IME Enter keep Saving and its draft`);
    G().focus(); await keyEv(G(), { key: 'Enter' });
    assert(sel() === 'downloads' && full.doc.activeElement === G() && G().value === 'cat' && full.q('#subfolderInput').value === 'Draft44' && state.local.subfolder === 'Saved' && full.q('[data-slot="dirty-indicator"]'), `ui44-f2b ${lang}: Enter with a query opens Downloads, keeps focus in search and the unsaved draft`);
    await full.mousedown(tab('history')); G().focus(); await keyEv(G(), { key: 'Enter' });
    assert(sel() === 'history', `ui44-f2c ${lang}: Enter on Overview keeps Overview`);
    // F4: one search in the header, with independent media filters in the queue.
    const group = full.q('[data-slot="overview-queue"] [data-slot="queue-type-filter"]');
    assert(group && full.qa('input[type="search"]').length === 1 && G(), `ui44-f4a ${lang}: Overview and Downloads share one search field`);
    await full.type(G(), '');
    const setStatus = async () => { await full.mousedown(tab('downloads')); await full.click(full.q('[data-slot="downloads-failed-filter"]')); await full.mousedown(tab('history')); };
    for (const wide of [true, false]) {
      full.win.matchMedia = (q) => ({ matches: wide && /80rem|1280px/.test(q), addEventListener() {}, removeEventListener() {} });
      await setStatus();
      await full.click(full.q('[data-slot="queue-status-reset"]'));
      assert(!full.q('[data-slot="queue-status-reset"]') && full.doc.activeElement === G() && types()[2].getAttribute('aria-pressed') === 'true' && G().value === '', `ui44-f4b ${lang} ${wide ? 'desktop' : 'narrow'}: status reset changes only status and focuses the visible search`);
    }
    await full.click(types()[0]);
    assert(types()[0].getAttribute('aria-pressed') === 'true' && rows().length === 4, `ui44-f4c ${lang}: All resets the media filter in Overview`);
    await full.unmount();
    // F3
    const quick = await page('quick', { session: [], history: [], local: { uiLanguage: lang }, jobs });
    const qs = quick.q('#quickSearch'), press = (init) => { const e = new quick.win.KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init }); quick.doc.body.dispatchEvent(e); return e; };
    const outcomes = [];
    for (const init of [{ key: 'k', ctrlKey: true }, { key: 'K', metaKey: true }]) { qs.blur(); const e = press(init); outcomes.push(!e.defaultPrevented && quick.doc.activeElement !== qs); const fieldEvent = new quick.win.KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init }); qs.dispatchEvent(fieldEvent); outcomes.push(!fieldEvent.defaultPrevented); }
    qs.blur(); const plain = press({ key: 'k' });
    assert(outcomes.every(Boolean) && !plain.defaultPrevented && quick.doc.activeElement !== qs && quick.calls.localSets.length === 0 && !qs.closest('.xl\\:hidden'), `ui44-f3a ${lang}: modified K and plain K do not trigger popup search`);
    await quick.unmount(() => {
      const after = new quick.win.KeyboardEvent('keydown', { bubbles: true, cancelable: true, key: 'k', ctrlKey: true }); quick.doc.body.dispatchEvent(after);
      assert(!after.defaultPrevented, `ui44-f3b ${lang}: modified K remains untouched after unmount`);
    });
    // F5
    const welcome = await page('full', { session: [], history: [], local: { uiLanguage: lang } }, { search: '?welcome=1' });
    const g = welcome.q('section#onboarding');
    assert(g && welcome.qa('[data-slot="welcome-theme-option"]', g).length === 4 && welcome.qa('ol[aria-label] > li', g).length === 3 && welcome.qa('[data-slot="welcome-actions"] button', g).length === 2, `ui44-f5a ${lang}: the welcome shows live 4-theme controls, three capability cards and two actions`);
    await welcome.unmount();
    const normal = await page('full', { session: [], history: [], local: { uiLanguage: lang } });
    assert(!normal.q('section#onboarding') && !normal.q('[data-slot="welcome-theme-picker"]'), `ui44-f5b ${lang}: no welcome or theme picker without the install URL`);
    await normal.unmount();
  }
  await ui260Checks();
  await ui259Checks();
  await ui258RefinementChecks();
  await ui258NoteChecks();
  await ui258Checks();
  await tg236Checks();
  await ui235Checks();
  await overview252Checks();
  await localData89Checks();
  await svg101Checks();
  await layout102Checks();
  await folderTemplate81Checks();
  await typeFolderNames97Checks();
  await folderAccess84Checks();
  await reference35Checks();
  await profile37Checks();
  await controls41Checks();
  await cloud193Checks();
  await cloud153Checks();
  await ux158Checks();
  await blur84Checks();
  await thumbnail71Checks();
  await popupMount74Checks();
  await overviewPrecisionChecks();
  await overviewCompactChecks();
  await overviewPulseChecks();
  await improve174Checks();
  await animation191Checks();
  await deferredThumbnailChecks();
  await manualPublishChecks();
  await reviewPackageChecks();
  await postingP1Checks();
  await refs212PostingChecks();
  await refs214PostingSelectionChecks();
  await fix219Checks();
  await mass217AddendumChecks();
  await posting198Checks();
  await reference202Checks();
  await ref30PackagesChecks();
  await popup203Checks();await popup206Checks();await refs222Checks();await creator223Checks();await obsidian223Checks();await refs223DownloadSelectionChecks();await refs223RemovalRaceChecks();await argon225Checks();await argon235Checks();await argon237Checks();await refs247SelectedDraftChecks();
  await reference205Checks();await savedDraft205Checks();await review205Checks();
  await vkPostingChecks();
  await dashboardMotionChecks();
  console.log(`\nИТОГИ: ${passed}/${passed + failed} пройдено (${failed} ошибок).`);
  process.exit(failed > 0 ? 1 : 0);
})().catch((err) => {
  console.error('Ошибка в тестовом сценарии:', err);
  process.exit(1);
});
