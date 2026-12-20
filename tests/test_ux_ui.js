// test_ux_ui.js - focused regression tests for the extension pages (UX-05 behavior, UX-08 shadcn/ui migration).
// The behavior of the compact popup and the full page lives in framework-neutral controllers (ui/src/core/*.js); this suite
// runs those production modules in Node with the real lib/feedback.js and lib/folder_path.js and a mocked Chrome, and checks the
// committed build output (popup/*.html) and the UI sources statically. The rendering of the React components (roles, keyboard,
// clipboard, expansion) is covered by test_ui_render.js (jsdom).
// Evidence boundary: Node mocks only - no Chromium, no real layout, no real clipboard or tabs.
const REPO_ROOT = require('node:path').resolve(__dirname, '..');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { pathToFileURL } = require('url');

const ROOT = REPO_ROOT;
const read = (p) => fs.readFileSync(path.resolve(ROOT, p), 'utf8');
const core = (name) => import(pathToFileURL(path.resolve(ROOT, 'ui/src/core', name)).href);

let passed = 0;
let failed = 0;
function assert(cond, name) {
  if (cond) { passed++; console.log(`[PASS] ${name}`); } else { failed++; console.error(`[FAIL] ${name}`); }
}
const tick = () => new Promise((r) => setTimeout(r, 0));
const settle = async (n = 8) => { for (let i = 0; i < n; i++) await tick(); };
const deferred = () => { let resolve; const promise = new Promise((r) => { resolve = r; }); return { promise, resolve }; };

const load = (file) => { const sb = { URL, console }; vm.createContext(sb); vm.runInContext(read(file), sb); return sb; };
const FB = load('lib/feedback.js').ImageSaverFeedback;
const FolderPath = load('lib/folder_path.js').ImageSaverFolderPath;
// UI-LOCALIZATION-01: controllers store catalogue keys; the Russian text is what a Russian interface renders.
const I18n = load('lib/i18n.js').ImageSaverI18n;
const ru = (m) => I18n.message('ru', m);

// ---------------------------------------------------------------------------------------------------
// Records and a message-answering Chrome mock
// ---------------------------------------------------------------------------------------------------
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
    ...over
  });
}
const failure = (stage, category, extra = {}) => ({ stage, category, code: '', status: null, downloadError: '', ...extra });
const unnamedFailure = () => rec({ state: 'failed', filename: '', filenameKind: '', output: {}, failure: failure('resolve', 'unresolved', { code: 'NO_MEDIA' }) });

function makeChrome(state) {
  const calls = { tabsCreate: [], localSets: [], messages: [] };
  const chrome = {
    runtime: {
      id: 'testid',
      getManifest: () => ({ version: '2.0.0' }),
      getURL: (p) => `chrome-extension://testid/${p}`,
      sendMessage: async (msg) => {
        calls.messages.push(msg.action);
        if (state.failMessages) throw new Error('MESSAGING_DOWN');
        if (msg.action === 'FEEDBACK_LIST') {
          const snapshot = state.session.slice().reverse(); // captured when the request is made
          const gate = state.listGates && state.listGates.shift();
          if (gate) await gate;
          return { success: true, records: snapshot };
        }
        if (msg.action === 'FEEDBACK_MARK_SEEN' && state.failMarkSeen) return { success: false };
        if (msg.action === 'FEEDBACK_MARK_SEEN' || msg.action === 'FEEDBACK_CLEAR') return { success: true, records: state.session.slice().reverse() };
        if (msg.action === 'STATISTICS_LIST') return { success: true, stats: { total: 0 } };
        return undefined;
      }
    },
    storage: {
      local: {
        get: async (defaults) => {
          if (state.failGet) throw new Error('UNREADABLE');
          const captured = { ...(defaults || {}), ...state.local }; // the answer is fixed when the request is made
          if (state.getGate) await state.getGate;
          return captured;
        },
        set: async (v) => {
          if (state.failSet) throw new Error('QUOTA');
          calls.localSets.push(JSON.parse(JSON.stringify(v)));
          const changes = {};
          for (const k of Object.keys(v)) changes[k] = { oldValue: state.local[k], newValue: v[k] };
          Object.assign(state.local, v);
          for (const cb of state.changeListeners || []) cb(changes, 'local');
        }
      },
      onChanged: {
        addListener: (cb) => { (state.changeListeners = state.changeListeners || []).push(cb); },
        removeListener: (cb) => { state.changeListeners = (state.changeListeners || []).filter((x) => x !== cb); }
      }
    },
    tabs: { create: async (o) => { if (state.failTabs) throw new Error('TABS'); calls.tabsCreate.push(o.url); return { id: 1 }; } }
  };
  return { chrome, calls };
}

async function supportReminderChecks() {
  const {createSupportReminder,SUPPORT_KEY,SUPPORT_COOLDOWN,supportQueueQuiet}=await core('supportReminder.js');
  const day=86400000;let stamp=Date.UTC(2026,0,1),lockTail=Promise.resolve();
  const locks={async request(name,action){const prior=lockTail;let release;lockTail=new Promise(resolve=>{release=resolve});await prior;try{return await action()}finally{release()}}};
  const state={local:{},session:[],history:[]},made=makeChrome(state);
  const make=()=>createSupportReminder({chrome:made.chrome,locks,now:()=>stamp});
  let a=make(),b=make();
  await Promise.all([a.visit(true),b.visit(true)]);
  assert(state.local[SUPPORT_KEY].days===1&&!a.store.getState().visible&&!b.store.getState().visible,'support: parallel surfaces count the first day once');
  const writes=made.calls.localSets.length;await a.visit(true);
  assert(made.calls.localSets.length===writes,'support: repeated use on the same day does not write again');
  for(let i=1;i<6;i++){stamp+=day;await a.visit(true)}
  assert(state.local[SUPPORT_KEY].days===6&&!a.store.getState().visible,'support: no invitation during the first six usage days');
  stamp+=day;await a.visit(false);
  assert(state.local[SUPPORT_KEY].days===7&&!a.store.getState().visible&&!state.local[SUPPORT_KEY].lastShown,'support: blocked presentation still counts use without claiming a notice');
  await Promise.all([a.visit(true),b.visit(true)]);
  assert([a,b].filter(c=>c.store.getState().visible).length===1&&state.local[SUPPORT_KEY].lastShown===stamp,'support: one same-origin claim is persisted before presentation');
  assert(supportQueueQuiet({status:'ready',jobs:[{state:'complete'}]})&&!supportQueueQuiet({status:'ready',jobs:[{state:'receiving'}]})&&!supportQueueQuiet({status:'ready',jobs:[{state:'queued'}]})&&!supportQueueQuiet({status:'loading',jobs:[]}), 'support: only an idle loaded queue permits a notice');
  a.dispose();b.dispose();a=make();await a.visit(true);
  assert(!a.store.getState().visible,'support: reopening immediately does not repeat the invitation');
  a.dispose();stamp+=SUPPORT_COOLDOWN-1;a=make();await a.visit(true);
  assert(!a.store.getState().visible,'support: still quiet one millisecond before 90 days');
  stamp++;await a.visit(true);
  assert(a.store.getState().visible,'support: a new visit can show the next invitation after 90 days');
  await a.dismiss(false);a.dispose();a=make();await a.visit(true);
  assert(!a.store.getState().visible,'support: Later hides the notice and preserves the cooldown');
  a.dispose();stamp+=SUPPORT_COOLDOWN;a=make();await a.visit(true);await a.dismiss(true);
  assert(state.local[SUPPORT_KEY].disabled===true&&!a.store.getState().visible,'support: Never hides and persists the permanent opt-out');
  a.dispose();stamp+=SUPPORT_COOLDOWN*5;a=make();await a.visit(true);
  assert(!a.store.getState().visible&&state.local[SUPPORT_KEY].days===7,'support: opt-out survives future sessions and stops usage writes');a.dispose();
  const failed={local:{[SUPPORT_KEY]:{days:7,day:'2026-01-01',lastShown:0}},session:[],history:[],failSet:true};
  const f=createSupportReminder({chrome:makeChrome(failed).chrome,locks,now:()=>stamp});await f.visit(true);
  assert(!f.store.getState().visible,'support: a failed frequency write never draws a promotion');f.dispose();
  const badRead={local:{},session:[],history:[],failGet:true};const r=createSupportReminder({chrome:makeChrome(badRead).chrome,locks,now:()=>stamp});await r.visit(true);
  assert(!r.store.getState().visible,'support: unreadable local preferences fail quietly');r.dispose();
  const future={local:{[SUPPORT_KEY]:{days:7,day:'2026-01-01',lastShown:stamp+day}},session:[],history:[]};const c=createSupportReminder({chrome:makeChrome(future).chrome,locks,now:()=>stamp});await c.visit(true);
  assert(!c.store.getState().visible,'support: a backwards clock never bypasses cooldown');c.dispose();
}

(async () => {
  await supportReminderChecks();
  if(process.argv.includes('--support-only')){console.log(`Support cadence: ${passed}/${passed+failed}`);process.exit(failed?1:0);}
  // Theme preferences use the production controller, including failed writes and cross-page read races.
  {
    const { createTheme, THEME_KEY } = await core('theme.js');
    const doc = () => {
      const favicon={href:'../icons/32.png',setAttribute(key,value){this[key]=value;}};
      return {favicon,querySelector:()=>favicon,documentElement:{dataset:{theme:'violet'},classList:{toggle(name,value){this[name]=value;}}}};
    };
    const state = { session: [], history: [], local: { [THEME_KEY]: 'light' } };
    const made = makeChrome(state);
    const document = doc();
    const theme = createTheme({ chrome: made.chrome, document });
    await theme.ready;
    assert(theme.store.getState().theme === 'light' && document.documentElement.dataset.theme === 'light' && !document.documentElement.classList.dark,
      'theme1: saved Light applies to the document and disables dark variants');
    assert(document.favicon.href==='../icons/light-32.png','theme-favicon-load: saved Light changes the tab icon');
    assert(await theme.setTheme('dark') && document.documentElement.dataset.theme === 'dark' && document.documentElement.classList.dark,
      'theme2: a successful Dark choice persists and applies');
    state.failSet = true;
    assert(!(await theme.setTheme('sakura')) && theme.store.getState().theme === 'dark' && theme.store.getState().error === 'theme.saveFailed',
      'theme3: a failed write preserves the saved theme and reports failure');
    assert(document.favicon.href==='../icons/dark-32.png','theme-favicon-failure: rejected preference keeps the confirmed tab icon');
    assert(!(await theme.setTheme('other')), 'theme4: unsupported preferences are refused');
    theme.dispose();
    state.failSet = false;
    await made.chrome.storage.local.set({ [THEME_KEY]: 'blue' });
    assert(document.documentElement.dataset.theme === 'dark', 'theme5: disposed pages stop reacting to changes');
    assert(document.favicon.href==='../icons/dark-32.png','theme-favicon-dispose: a disposed page stops changing its icon');
    const sakuraDoc = doc();
    const sakura = createTheme({ chrome: made.chrome, document: sakuraDoc });
    await sakura.ready;
    assert(await sakura.setTheme('sakura') && sakuraDoc.documentElement.dataset.theme === 'sakura' && sakuraDoc.documentElement.classList.dark,
      'theme-sakura-save: Sakura persists and applies dark widget variants');
    sakura.dispose();
    const reopened = createTheme({ chrome: made.chrome, document: doc() });
    await reopened.ready;
    assert(reopened.store.getState().theme === 'sakura', 'theme-sakura-reopen: the stored Sakura preference survives reopening');
    reopened.dispose();
    const invalid = makeChrome({ session: [], history: [], local: { [THEME_KEY]: 'unsupported' } });
    const fallback = createTheme({ chrome: invalid.chrome, document: doc() });
    await fallback.ready;
    assert(fallback.store.getState().theme === 'obsidian' && invalid.calls.localSets.length === 0, 'theme6: invalid saved values use Obsidian without rewriting storage');
    fallback.dispose();
    const unreadable = makeChrome({ session: [], history: [], local: {}, failGet: true });
    const failedRead = createTheme({ chrome: unreadable.chrome, document: doc() });
    await failedRead.ready;
    assert(failedRead.store.getState().theme === 'obsidian' && failedRead.store.getState().error === 'theme.readFailed' && unreadable.calls.localSets.length === 0, 'theme7: read failure shows Obsidian and never writes defaults');
    failedRead.dispose();
    const firstRunChrome = makeChrome({ session: [], history: [], local: {} });
    const firstRun = createTheme({ chrome: firstRunChrome.chrome, document: doc() });
    assert(firstRun.store.getState().theme === 'obsidian', 'theme-default-initial: Obsidian appears before the preference read');
    await firstRun.ready;
    assert(firstRun.store.getState().theme === 'obsidian' && firstRunChrome.calls.localSets.length === 0, 'theme-default-missing: a fresh profile uses Obsidian without writing a preference');
    firstRun.dispose();
    const gate = deferred();
    const slowState = { session: [], history: [], local: { [THEME_KEY]: 'blue' }, getGate: gate.promise };
    const slowMade = makeChrome(slowState);
    const slowDoc=doc(),slow = createTheme({ chrome: slowMade.chrome, document: slowDoc });
    await slowMade.chrome.storage.local.set({ [THEME_KEY]: 'light' });
    gate.resolve();
    await slow.ready;
    assert(slow.store.getState().theme === 'light', 'theme8: a newer cross-page change wins over an older initial read');
    assert(slowDoc.favicon.href==='../icons/light-32.png','theme-favicon-race: stale read cannot replace the newer tab icon');
    slow.dispose();
    const expectedTheme=value=>value==='red'?'sakura':['sakura','dark','light'].includes(value)?value:'obsidian';
    const expectedIcon=theme=>theme==='sakura'?'./assets/sakura-favicon.svg':`../icons/${theme==='obsidian'?'red':theme}-32.png`;
    for(const value of ['violet','blue','dark','light','red','obsidian','sakura','invalid',null]){
      const firstPaint=doc();vm.runInNewContext(read('ui/public/assets/theme-init.js'),{document:firstPaint,localStorage:{getItem:()=>value}});
      const expected=expectedTheme(value);
      assert(firstPaint.favicon.href===expectedIcon(expected) && firstPaint.documentElement.dataset.theme===expected,'theme-favicon-first-paint: cached '+value+' matches the initial document');
    }
    for (const saved of ['full', 'reduced', 'invalid', null]) {
      const firstPaint = doc();
      vm.runInNewContext(read('ui/public/assets/theme-init.js'), {
        document: firstPaint, location: { hash: '#post:fixture' },
        localStorage: { getItem: key => key === 'medialatch.uiMotion' ? saved : null },
        matchMedia: () => ({ matches: true }),
      });
      const data = firstPaint.documentElement.dataset;
      assert(data.motion === (saved === 'full' || saved === 'reduced' ? saved : undefined) && data.systemMotion === 'reduced' && data.embeddedPost === 'true', 'interface motion: first-paint preference and system fallback in the embedded editor (' + saved + ')');
    }
    const {createMotion}=await core('motion.js');
    const motionDoc=new EventTarget(), oldMotion=new Map([['medialatch.uiMotion','full']]);
    motionDoc.documentElement={dataset:{}};
    motionDoc.defaultView={Event,matchMedia:()=>({matches:true}),localStorage:{
      getItem:key=>oldMotion.get(key), setItem:(key,value)=>oldMotion.set(key,value),removeItem:key=>oldMotion.delete(key),
    }};
    const cleared=createMotion({document:motionDoc,chrome:{storage:{local:{get:async()=>({})}}}});
    assert(motionDoc.documentElement.dataset.motion==='full','interface motion: boot uses the cache until Chrome answers');
    await cleared.ready;
    assert(!motionDoc.documentElement.dataset.motion && !oldMotion.size && !cleared.store.getState().checked,'interface motion: an authoritative empty read clears a stale cache and restores system motion');
    cleared.dispose();
    const peerState={session:[],history:[],local:{uiTheme:'violet'}},peerChrome=makeChrome(peerState),peerDoc=doc(),peer=createTheme({chrome:peerChrome.chrome,document:peerDoc});await peer.ready;
    for(const value of ['blue','dark','light','red','obsidian','violet','sakura']){
      await peerChrome.chrome.storage.local.set({uiTheme:value});
      assert(peerDoc.favicon.href===expectedIcon(expectedTheme(value)) && peerDoc.documentElement.dataset.theme===expectedTheme(value),'theme-favicon-peer: saved '+value+' synchronizes the tab icon');
    }
    peer.dispose();
  }
  const { createStore } = await core('store.js');
  const nav = await core('nav.js');
  const { createFeedbackList, browserLabel } = await core('feedbackList.js');
  const { createStatistics, topSites } = await core('statistics.js');
  {
    const rows = topSites({ x: { success: 4 }, reddit: { success: 9 }, pixiv: { success: 4 }, vk: { success: 0 }, other: { success: 2 }, unattributed: { success: 1 }, tiktok: { success: 3 }, broken: {} });
    assert(JSON.stringify(rows) === JSON.stringify([{ id: 'reddit', saved: 9 }, { id: 'pixiv', saved: 4 }, { id: 'x', saved: 4 }, { id: 'tiktok', saved: 3 }, { id: 'other', saved: 2 }]),
      'stats-top1: top sites come from the existing buckets, without zero or unreadable buckets, at most five, ties in id order: ' + JSON.stringify(rows));
    assert(topSites({}).length === 0 && topSites(null).length === 0, 'stats-top2: no buckets give no ranking (the empty state stays the card\'s own)');
    const present0 = await core('present.js'), mk = (success, failed) => ({ total: success + failed, success, failed, cancelled: 0, unknown: 0, types: { pic: { total: success, verified: success, hinted: 0 }, video: { total: 0, verified: 0, hinted: 0 }, gif: { total: 0, verified: 0, hinted: 0 }, unknown: 0 }, size: { knownBytes: 0, measuredCount: 0, estimatedCount: 0, missingCount: success } });
    const rate = (s, f) => present0.statsView(FB, mk(s, f), 'ok', true, 'en').highlights.find((h) => h.key === 'rate').value;
    assert(rate(2000, 1) === 99.9 && rate(5, 0) === 100 && rate(2, 1) === 66.7 && present0.statsView(FB, mk(0, 0), 'ok', true, 'en').highlights.find((h) => h.key === 'rate').value === null, 'stats-rate1: a rate with failures never shows a full 100% (ring); no failures is 100; no saved or failed operation stays unknown');
  }
  const { createQuick } = await core('quick.js');
  const { createSettings, DEFAULTS, ALLOWED_HOSTS, cleanHost, STATUS_MS } = await core('settings.js');
  const present = await core('present.js');
    for (const [seconds, en, ru] of [[0, '0 s', '0 с'], [59, '59 s', '59 с'], [60, '1 min 0 s', '1 мин 0 с'], [263, '4 min 23 s', '4 мин 23 с'], [3600, '1 h 0 min 0 s', '1 ч 0 мин 0 с'], [3661, '1 h 1 min 1 s', '1 ч 1 мин 1 с'], [90061, '25 h 1 min 1 s', '25 ч 1 мин 1 с']]) {
      assert(present.formatDuration(seconds, 'en') === en && present.formatDuration(seconds, 'ru') === ru, `ETA ${seconds}: localized hours/minutes/seconds without wrapping hours`);
    }

  {
    const {downloadSite,groupDownloads}=await core('downloads.js');
    const job=(id,site,createdAt,over={})=>({id,site,createdAt,state:'complete',filename:id+'.png',received:0,total:null,speed:0,error:'',...over});
    assert(['x','x.com','www.twitter.com','pbs.twimg.com'].every(s=>downloadSite(s)==='x') && downloadSite('i.pximg.net')==='pixiv' && downloadSite('reddit.com')==='reddit','SG1: aliases use canonical site catalogue');
    assert(downloadSite('notreddit.com')==='notreddit.com' && downloadSite('reddit.com.example.org')==='reddit.com.example.org','SG2: foreign domain lookalikes stay separate');
    assert([undefined,null,'','unknown-site','https://x.com/file.jpg','<img>'].every(s=>downloadSite(s)==='unknown-site'),'SG3: absent/invalid sites never guess from URLs or filenames');
    const jobs=[job('x1','x',1),job('r1','reddit',2)],batches=[];const order=()=>groupDownloads(jobs,batches).map(g=>g.site).join();
    assert(order()==='reddit,x','SG4: newer site first');jobs.push(job('x2','x.com',3));assert(order()==='x,reddit' && groupDownloads(jobs,batches)[0].jobs.length===2,'SG5: returning to X reuses and promotes its group');
    jobs.push(job('p1','pixiv',4));assert(order()==='pixiv,x,reddit','SG6: a different site becomes most recent');jobs.push(job('r2','reddit.com',5));assert(order()==='reddit,pixiv,x' && groupDownloads(jobs,batches).length===3,'SG7: returning to Reddit does not create a duplicate site');
    const batch={id:'b',site:'x',createdAt:0,count:3,saved:2,failed:0,cancelled:0,skipped:0,remaining:1};batches.push(batch);jobs.push(job('last','x',999,{batch:'b',batchIndex:2}),job('first','x',1000,{batch:'b',batchIndex:0}));
    const before=JSON.stringify({jobs,batches}),groups=groupDownloads(jobs,batches),x=groups.find(g=>g.site==='x');
    assert(order()==='reddit,pixiv,x' && x.entries.find(e=>e.batch).jobs.map(j=>j.id).join()==='first,last','SG8: a late batch member neither promotes an old request nor reverses source slots');
    assert(x.remaining===1 && x.jobs.length===4,'SG9: canonical batch remaining counted once alongside independent files');assert(JSON.stringify({jobs,batches})===before,'SG10: grouping never mutates queue snapshots');
    batch.failed=1;batch.remaining=0;assert(groupDownloads(jobs,batches).find(g=>g.site==='x').failed===1,'SG11: canonical batch failure stays visible after its feedback-only row expires');
    // PERF149: the single-pass batch bucketing keeps membership, ordering and the input untouched.
    const mk=(id,over)=>({id,site:'reddit',createdAt:1,count:2,saved:0,failed:0,cancelled:0,skipped:0,remaining:0,...over});
    const perf=[job('m2','reddit',5,{batch:'b1',batchIndex:1}),job('n0','reddit',6,{batch:'b2',batchIndex:0}),job('m0','reddit',7,{batch:'b1',batchIndex:0}),job('orphan','reddit',8,{batch:'gone'}),job('solo','reddit',9)];
    const perfBatches=[mk('b1'),mk('b2'),mk('empty-done'),mk('empty-live',{remaining:1,createdAt:3}),mk('b1')];
    const perfBefore=JSON.stringify({perf,perfBatches}),entries=groupDownloads(perf,perfBatches).find(g=>g.site==='reddit').entries,byId=id=>entries.find(e=>e.id===id);
    assert(byId('batch-b1').jobs.map(j=>j.id).join()==='m0,m2' && byId('batch-b2').jobs.map(j=>j.id).join()==='n0','SG12: each batch keeps only its own members in source-slot order');
    assert(!byId('batch-empty-done') && byId('batch-empty-live').jobs.length===0 && entries.filter(e=>e.id==='batch-b1').length===1,'SG13: a finished batch with no listed row is dropped, an unfinished one stays, a repeated batch id shows once');
    assert(byId('job-orphan') && byId('job-solo') && !byId('job-m0') && JSON.stringify({perf,perfBatches})===perfBefore,'SG14: a row naming an unknown batch is independent; inputs keep their order');
  }
  {
    const {recordsById,matchingJobs,matchesDownload}=await core('downloads.js');
    const records=[{id:'op-a',output:{type:'video'}},{id:'op-a',output:{type:'pic'}},{id:'job-b',output:{type:'pic'}}];
    const index=recordsById(records);
    assert(index.get('op-a').output.type==='video' && index.size===2 && index.get('missing')===undefined,'SG15: a repeated record id keeps its first record, as a linear find did');
    const jobs=[{id:'job-a',op:'op-a',filename:'clip.bin',state:'complete'},{id:'job-b',filename:'noext',state:'complete'},{id:'job-c',op:'op-c',filename:'c.png',state:'failed'},{id:'job-d',op:'op-d',filename:'d.mp4',state:'complete'}];
    const keep=filters=>matchingJobs(jobs,index,{status:'all',q:'',media:'all',...filters}).map(j=>j.id).join();
    assert(keep({media:'video'})==='job-a,job-d' && keep({media:'image'})==='job-b,job-c','SG16: record output evidence decides the media group; a row without a record uses its file name; the job id is the fallback record key');
    assert(keep({status:'failed'})==='job-c' && keep({})==='job-a,job-b,job-c,job-d' && !('output' in jobs[0]),'SG17: status filter and order are unchanged and the listed rows are not annotated');
    const sites=[{id:'a',site:'x.com',filename:'a.jpg'},{id:'b',site:'pbs.twimg.com',filename:'b.jpg'},{id:'c',site:'reddit',filename:'c.jpg'},{id:'d',site:'',filename:'d.jpg',author:{id:'u1',name:'Alice'}},{id:'e',filename:'e.jpg'}];
    const found=q=>sites.filter(j=>matchesDownload({...j,state:'complete'},{status:'all',q,media:'all'})).map(j=>j.id).join();
    assert(found('twitter.com')==='a,b' && found('REDD.IT')==='c' && found('@alice')==='d' && found(' alice ')==='d' && found('nothing')==='','SG18: search still reaches a service by every domain alias, a row by author handle, ignoring case and padding');
  }
  {
    const {recordsById,matchingJobs,matchesDownload,createDownloads}=await core('downloads.js');
    const jobs=[
      {id:'a',op:'op-a',filename:'Кошка.JPG',state:'complete',site:'x',author:{id:'alice-id',name:'Алиса'},output:{type:'video'}},
      {id:'b',op:'op-b',filename:'clip.bin',state:'receiving',site:'reddit',output:{type:'pic'}},
      {id:'c',op:'op-c',filename:'movie.mp4',state:'failed',site:'pixiv'},
      {id:'d',filename:'İmage.bin',state:'cancelled',site:'',output:{type:'pic'}}
    ];
    for(const j of jobs){if(j.author)Object.freeze(j.author);if(j.output)Object.freeze(j.output);Object.freeze(j);}Object.freeze(jobs);
    const index=recordsById([{id:'op-b',output:{type:'video'}},{id:'op-c',output:{type:'pic'}}]);
    const ids=over=>matchingJobs(jobs,index,Object.freeze({status:'all',q:'',media:'all',...over})).map(j=>j.id).join();
    assert(ids({media:'image'})==='a,c' && ids({media:'video'})==='b','FILTER184: operation evidence overrides extensions; absent evidence ignores a job output hint and falls back to its filename');
    assert(matchesDownload(jobs[0],{status:'all',q:'',media:'video'}) && matchesDownload(jobs[3],{status:'all',q:'',media:'image'}),'FILTER184: direct historical-row predicates retain their own output evidence');
    assert(ids({q:' @АЛИСА '})==='a' && ids({q:'@ALICE-ID'})==='a' && ids({q:'TWITTER.COM'})==='a' && ids({q:'REDD.IT'})==='b','FILTER184: Unicode author, handle/id and domain-alias searches retain case/padding semantics');
    assert(ids({q:'İMAGE'})==='d' && ids({q:'does-not-exist'})==='' && ids({status:'active'})==='b' && ids({status:'failed'})==='c','FILTER184: Unicode filenames, misses and active/failed states retain results');
    index.set('op-b',{id:'op-b',output:{type:'gif'}});assert(ids({media:'image'})==='a,b,c','FILTER184: changed operation evidence is used immediately');
    const renamed=[{...jobs[0],filename:'new.png',site:'pixiv',author:{id:'other',name:'Other'}},...jobs.slice(1)];
    assert(matchingJobs(renamed,index,{status:'all',q:'@alice-id',media:'all'}).length===0 && matchingJobs(renamed,index,{status:'all',q:'@other',media:'all'})[0]===renamed[0],'FILTER184: same-id/state/count metadata changes never leave stale search results');
    let queryReads=0,enumerations=0;
    const filters={status:'all',media:'all',get q(){queryReads++;return ' ';}};
    const tracked=jobs.map(j=>new Proxy(j,{ownKeys(target){enumerations++;return Reflect.ownKeys(target);}}));
    const kept=matchingJobs(tracked,index,filters);
    assert(queryReads===1 && enumerations===0 && kept.every((j,i)=>j===tracked[i]),'FILTER184: bulk filtering normalizes one query, never clones rows and returns original references in order');
    queryReads=0;const c=createDownloads({chrome:{runtime:{onMessage:{addListener(){},removeListener(){}}}}});
    c.store.setState({jobs,filters});const visible=c.visible();c.dispose();
    assert(queryReads===1 && visible.length===jobs.length && visible[0]===jobs[0],'FILTER184: controller-visible filtering also normalizes once without changing row identity');
  }


  // =================================================================================================
  console.log('\n--- 21. Static contract: pages, build output, tabs, permissions ---');
  {
    const manifest = JSON.parse(read('manifest.json'));
    const quickHtml = read('popup/quick.html');
    const fullHtml = read('popup/popup.html');
    assert(manifest.action.default_popup === 'popup/quick.html' && fs.existsSync(path.resolve(ROOT, 'popup/quick.html')) && fs.existsSync(path.resolve(ROOT, 'popup/popup.html')), '21a: the toolbar popup is the compact quick.html; popup.html remains the full page');
    assert(JSON.stringify([...manifest.permissions].sort()) === JSON.stringify(['alarms', 'contextMenus', 'declarativeNetRequest', 'downloads', 'identity', 'offscreen', 'scripting', 'storage']) && JSON.stringify(manifest.host_permissions) === JSON.stringify(['http://*/*', 'https://*/*']), '21b: permissions include cloud sign-in and explicit post scheduling, without desktop notifications');
    assert(manifest.content_security_policy?.extension_pages === "script-src 'self' 'wasm-unsafe-eval'; object-src 'self'" && manifest.content_scripts.some((c) => (c.js || []).includes('content/content_youtube.js')) && !manifest.content_scripts.some((c) => (c.js || []).some((f) => /popup|feedback|history|app\.js|quick|assets/.test(f))), '21c: MV3 allows bundled WebAssembly, restricts script sources to self and keeps extension UI out of injected scripts');
    assert(!/<script(?![^>]*\bsrc=)[^>]*>/i.test(quickHtml + fullHtml) && !/\son\w+=/.test(quickHtml + fullHtml), '21d: no inline script or inline handler on either page (MV3 CSP)');
    assert(!/(?:src|href)="(?:https?:)?\/\//.test(quickHtml + fullHtml), '21e: no remote asset, script or stylesheet on either page');
    const refs = [];
    for (const [file, html] of [['popup/quick.html', quickHtml], ['popup/popup.html', fullHtml]]) {
      for (const m of html.matchAll(/<(?:script|link)\b[^>]*\b(?:src|href)="([^"]+)"/g)) refs.push([file, m[1]]);
    }
    const missing = refs.filter(([file, ref]) => !fs.existsSync(path.resolve(ROOT, path.posix.join(path.posix.dirname(file), ref))));
    assert(refs.length >= 6 && missing.length === 0, `21f: every local script and stylesheet the pages reference exists (${refs.length} references)`);
    const order = (html, a, b) => html.indexOf(a) > -1 && html.indexOf(b) > -1 && html.indexOf(a) < html.indexOf(b);
    assert(order(fullHtml,'../lib/folder_path.js','../lib/export_directory.js') && order(fullHtml,'../lib/export_directory.js','../lib/feedback.js') && /<script src="\.\.\/lib\/feedback\.js"><\/script>/.test(quickHtml) && /type="module"[^>]*src="\.\/assets\//.test(quickHtml + fullHtml), '21g: shared folder, directory and feedback scripts precede the local UI module');
    assert(!fs.existsSync(path.resolve(ROOT, 'popup/popup.js')) && !fs.existsSync(path.resolve(ROOT, 'popup/feedback.js')) && !fs.existsSync(path.resolve(ROOT, 'popup/history.js')) && !fs.existsSync(path.resolve(ROOT, 'popup/app.js')) && !fs.existsSync(path.resolve(ROOT, 'popup/quick.js')) && !fs.existsSync(path.resolve(ROOT, 'popup/details.html')), '21h: the previous hand-written page scripts are gone (one implementation)');
    const built = fs.readdirSync(path.resolve(ROOT, 'popup/assets')).map((f) => read(`popup/assets/${f}`)).join('\n');
    assert(!/\beval\s*\(/.test(built) && !/new Function\s*\(/.test(built) && !/importScripts|https?:\/\/[a-z0-9.-]+\.[a-z]{2,}\/[^"'`\s)]*\.js/i.test(built), '21i: the built bundle has no eval, no new Function and no remote script reference');
    const src = ['ui/src'].flatMap((dir) => { const out = []; const walk = (d) => { for (const e of fs.readdirSync(path.resolve(ROOT, d), { withFileTypes: true })) { const p = `${d}/${e.name}`; if (e.isDirectory()) walk(p); else if (/\.(tsx?|js)$/.test(e.name)) out.push(p); } }; walk(dir); return out; });
    const srcText = src.map((f) => read(f).replace(/\/\/.*$/gm, '')).join('\n');
    const nonUpdateSrc = src.filter((f) => f !== 'ui/src/core/updates.js').map((f) => read(f)).join('\n');
    assert(!/dangerouslySetInnerHTML|innerHTML|insertAdjacentHTML|eval\(|new Function|document\.write|XMLHttpRequest|sendBeacon|WebSocket/.test(srcText) && !/\bfetch\b/.test(nonUpdateSrc), '21j: UI has no HTML injection, eval or telemetry; release-check controller is the only network boundary');
    const full = read('ui/src/components/app/full-app.tsx');
    const pan = read('ui/src/components/app/settings-panels.tsx');
    assert(['history', 'saving', 'notifications', 'embed', 'updates'].map((n) => I18n.t('ru', `tab.${n}`)).join('|') === 'Статистика|Сохранение|Уведомления|Превью ссылок|Обновления'
      && ['history', 'saving', 'notifications', 'embed', 'updates'].map((n) => I18n.t('en', `tab.${n}`)).join('|') === 'Statistics|Saving|Notifications|Link previews|Updates'
      && full.includes("'nav.savingStorage'") && full.includes("'workspace'") && full.includes("'preferences'") && /role|Tabs/.test(full), '21k: the five sections have their names in both languages (Radix Tabs provides the tab/tabpanel roles)');
    const ids = ['subfolderInput', 'folderPreset', 'clearFolderLevels', 'customFolderTemplate', 'xShareHostSelect', 'igShareHostSelect', 'ttShareHostSelect', 'youtubeShareHostSelect', 'saveButton', 'statusMessage', 'folderPreviewPath'];
    assert(ids.every((id) => (pan + read('ui/src/components/app/settings-panels.tsx')).includes(`"${id}"`) || pan.includes(`id="${id}"`)), '21l: every existing settings element ID is preserved on the full page');
    assert(/Копировать ссылку/.test(I18n.t('ru', 'embed.desc')) && /не влияет на скачивание медиа/.test(I18n.t('ru', 'embed.services')) && /Ошибки остаются в менеджере загрузок/.test(I18n.t('ru', 'notify.hintErrors')) && /Применяется сразу/.test(I18n.t('ru', 'notify.hint'))
      && /Copy link/.test(I18n.t('en', 'embed.desc')) && /does not change media downloads/.test(I18n.t('en', 'embed.services')) && ['"embed.desc"', '"embed.services"', '"notify.hintErrors"', '"notify.hint"'].every((k) => pan.includes(k)), '21m: concise Embed copy and disclosure preserve scope; Notifications explain immediate saving and always-visible failures');
    assert(!/gear-button/.test(full) && /openSettingsButton/.test(read('ui/src/components/app/quick-app.tsx')) && !/openSettingsButton/.test(full), '21n: the settings gear exists only in the compact popup');
    const css = read('ui/src/index.css');
    assert(/data-motion="reduced"/.test(css) && /:focus-visible/.test(css), '21o: reduced motion and visible keyboard focus are global rules');
    assert(order(read('ui/popup.html'), '../lib/folder_path.js', '/src/full-main.tsx') && order(read('ui/quick.html'), '../lib/feedback.js', '/src/quick-main.tsx'), '21p: the page sources load the shared libraries before the bundle');
    const quickCss = refs.filter(([file, ref]) => file === 'popup/quick.html' && ref.endsWith('.css'))
      .map(([file, ref]) => read(path.posix.join(path.posix.dirname(file), ref))).join('\n');
    const popupWidthBreakpoints = [...quickCss.matchAll(/@media\s*([^{}]+)\{/g)].flatMap(([, query]) =>
      [...query.matchAll(/\bwidth\s*(?:[:=]|[<>]=?)\s*([\d.]+)(px|rem|em)\b/g)]
        .map(([, value, unit]) => Number(value) * (unit === 'px' ? 1 : 16)));
    assert(quickCss.length > 0 && !popupWidthBreakpoints.some(width => width >= 25 && width <= 424),
      '21q: shipped Popup CSS has no viewport breakpoint between Chromium’s 25px sizing probe and the 424px shell');
    assert(/@keyframes\s+medialatch-quick-route-in/.test(css)
      && /data-slot="quick-route-status"\][^}]*block-size:38px/.test(css)
      && /data-slot="quick-route-status"\] > \*[^}]*animation:medialatch-quick-route-in/.test(css),
      '21r: Popup switches status content within one fixed slot with CSS motion');
    assert(/data-slot="quick-posts"[\s\S]*w-fit[\s\S]*max-w-\[48%\]/.test(read('ui/src/components/app/quick-app.tsx'))
      && /data-slot=["']quick-posts["'][^}]*button-label/.test(css),
      '21s: Popup Drafts keeps a flexible footer width and ellipsizes only its localized label');
  }

  // =================================================================================================
  console.log('\n--- 22. Navigation and deep links (ui/src/core/nav.js) ---');
  {
    const S = nav.sectionFromLocation;
    assert(S({ search: '', hash: '' }) === 'history' && S({ search: '', hash: '#saving' }) === 'saving' && S({ search: '', hash: '#notifications' }) === 'notifications' && S({ search: '', hash: '#embed' }) === 'embed' && S({ search: '', hash: '#about' }) === 'about', '22a: hash selects the section');
    assert(S({ search: '?section=embed', hash: '' }) === 'embed' && S({ search: '?section=embed', hash: '#saving' }) === 'embed' && S({ search: '?section=about', hash: '#saving' }) === 'about', '22b: ?section= selects a section and wins over the hash');
    assert(S({ search: '?op=op-ui-0001', hash: '#embed' }) === 'downloads' && S({ search: '?op=op-ui-0001&section=saving', hash: '' }) === 'downloads', '22c: an operation deep link always opens the history section');
    assert(['#<img src=x onerror=alert(1)>', '#constructor', '#__proto__', '#HISTORY', '#saving%20', '#'].every((h) => S({ search: '', hash: h }) === 'history') && S({ search: '?section=../x', hash: '' }) === 'history' && S(null) === 'history', '22d: unknown or hostile values fall back to the default section');
    assert(JSON.stringify(nav.SECTIONS) === JSON.stringify(['downloads', 'history', 'storage', 'posting', 'saving', 'notifications', 'embed', 'updates', 'debug', 'about']) && JSON.stringify(nav.SETTINGS_SECTIONS) === JSON.stringify(['saving', 'embed']) && nav.DEFAULT_SECTION === 'history', '22e: downloads first, then statistics, storage, preferences, updates and debug; default/deep links remain compatible (Storage applies at once, so it is not a draft section)');
    const chrome = makeChrome({}).chrome;
    assert(nav.pageUrl(chrome, '<script>') === 'chrome-extension://testid/popup/popup.html#history' && nav.pageUrl(chrome, 'saving') === 'chrome-extension://testid/popup/popup.html#saving' && nav.pageUrl(chrome, 'about') === 'chrome-extension://testid/popup/popup.html#about' && nav.pageUrl(chrome, '__proto__') === 'chrome-extension://testid/popup/popup.html#history', '22f: page URLs are built only for known sections');
    assert(nav.operationUrl(chrome, 'op-ui-0001') === 'chrome-extension://testid/popup/popup.html?op=op-ui-0001#downloads' && nav.operationUrl(chrome, 'a&b#c') === 'chrome-extension://testid/popup/popup.html?op=a%26b%23c#downloads', '22g: operation deep links encode the identity');
    assert(nav.focusIdFromLocation({ search: '?op=op-ui-0007' }) === 'op-ui-0007' && nav.focusIdFromLocation({ search: '' }) === '' && nav.focusIdFromLocation(null) === '', '22h: the deep-linked operation id is read from ?op=');
    assert(nav.targetUrlForSection({ search: '?section=about' }, 'updates') === '#updates', '22i: explicit navigation consumes ?section query parameter');
    assert(nav.targetUrlForSection({ search: '?section=about&draft=d-01' }, 'updates') === '?draft=d-01#updates', '22j: explicit navigation preserves unrelated query parameters when consuming ?section');
    assert(nav.targetUrlForSection({ search: '?op=op-001#downloads' }, 'posting') === '#posting', '22k: leaving downloads context consumes one-shot ?op parameter');
    assert(nav.targetUrlForSection({ search: '?op=op-001#downloads' }, 'downloads') === '?op=op-001#downloads', '22l: remaining in downloads context preserves ?op parameter');
    const consumed = nav.targetUrlForSection({ search: '?section=about' }, 'updates');
    assert(S({ search: consumed.split('#')[0], hash: '#' + consumed.split('#')[1] }) === 'updates', '22m: reloaded location after consuming section query resolves to target section');
  }

  // =================================================================================================
  console.log('\n--- 23. Compact popup: five results, filenames, gear navigation ---');
  {
    const session = [];
    for (let i = 1; i <= 7; i++) session.push(rec({ filename: `file-number-${i}.jpg` }));
    session.push(unnamedFailure());
    const state = { session, history: [], local: { historyEnabled: true } };
    const { chrome, calls } = makeChrome(state);
    const list = createFeedbackList({ chrome, FB, navigator: {} }, { limit: 5, openFull: true });
    await list.start();
    const s = list.store.getState();
    assert(s.status === 'ready' && s.records.length === 5, '23a: the compact popup shows exactly five recent results');
    const parts = s.records.map((r) => present.rowParts(FB, r));
    const names = parts.filter((p) => p.name).map((p) => p.name);
    assert(names.length === 4 && names[0] === 'file-number-7.jpg' && names[3] === 'file-number-4.jpg', '23b: results show the sanitized file name as the main text (newest first)');
    assert(/Не удалось определить медиа — example\.com/.test(parts[0].legacy) && parts[0].name === '', '23c: an unnamed failure keeps a useful summary row');
    assert(list.canOpenFull === true && createFeedbackList({ chrome, FB }, {}).canOpenFull === false, '23d: the operation link exists only where the popup asks for it');

    const closed = [];
    const quick = createQuick({ chrome, window: { close: () => closed.push(1) } });
    await quick.ready;
    await quick.openSettings('saving');
    assert(calls.tabsCreate.length === 1 && calls.tabsCreate[0] === 'chrome-extension://testid/popup/popup.html#saving', '23e: the gear opens popup/popup.html#saving');
    assert(closed.length === 1, '23f: the popup closes after the tab was opened');
    state.failTabs = true;
    let threw = false;
    try { await quick.openSettings('saving'); } catch (_) { threw = true; }
    assert(!threw && closed.length === 1 && calls.tabsCreate.length === 1, '23g: a failed tab creation neither throws, opens a tab nor closes the popup');
    state.failTabs = false;
    await list.openFull(s.records[0]);
    assert(calls.tabsCreate[calls.tabsCreate.length - 1] === `chrome-extension://testid/popup/popup.html?op=${encodeURIComponent(session[session.length - 1].id)}#downloads`, '23h: the details action deep-links to that operation');
    state.failTabs = true;
    let threw2 = false;
    try { await list.openFull(s.records[0]); } catch (_) { threw2 = true; }
    assert(!threw2, '23i: a failed deep-link tab creation does not throw');
    assert(browserLabel({ userAgentData: { brands: [{ brand: 'Not A Brand', version: '99' }, { brand: 'Chromium', version: '126' }] } }) === 'Chromium 126' && browserLabel({ userAgentData: { brands: [{ brand: 'Chromium', version: '12<6' }] } }) === '' && browserLabel(null) === '', '23j: only a reliable Chromium major version reaches the report');
  }

  // =================================================================================================
  console.log('\n--- 24. Deep link to an operation; honest NO_MEDIA presentation; long names ---');
  {
    const noMedia = rec({ state: 'failed', filename: '', filenameKind: '', output: {}, site: 'x', failure: failure('resolve', 'unresolved', { code: 'NO_MEDIA' }) });
    const longName = rec({ filename: `${'очень-длинное-имя-'.repeat(20)}.png` });
    const other = rec();
    const state = { session: [other, noMedia, longName], history: [], local: {} };
    const { chrome } = makeChrome(state);
    const list = createFeedbackList({ chrome, FB }, { focusId: noMedia.id });
    await list.start();
    const s = list.store.getState();
    assert(s.focusId === noMedia.id && s.records.some((r) => r.id === noMedia.id) && s.records.length === 3, '24a: ?op= is kept as the operation to expand and scroll to (the row of exactly that record)');
    const lines = FB.summarize(s.records.find((r) => r.id === noMedia.id)).lines.join('\n');
    assert(/HTTP-статус: не наблюдался/.test(lines) && /Код: NO_MEDIA/.test(lines) && /Этап: определение источника/.test(lines), '24b: the X NO_MEDIA failure at resolve shows an unobserved HTTP status, the code and the stage');
    assert(!/HTTP 4\d\d|HTTP 5\d\d|404|подтвердил, что файл отсутствует/.test(lines), '24c: no HTTP status or absence claim is invented for NO_MEDIA');
    const rl = s.records.find((r) => r.id === longName.id);
    assert(rl.filename === longName.filename && longName.filename.length <= 120, '24d: a long file name is bounded to 120 characters');
    assert(present.filenameLine(rl).includes(longName.filename) && /Имя сохранённого файла:/.test(present.filenameLine(rl)) && present.filenameLine(rec({ filename: 'p.jpg', filenameKind: 'intended' })).endsWith('(фактическое имя не подтверждено)') && present.filenameLine(unnamedFailure()) === '', '24e: details carry the complete name and say whether it is confirmed');
    assert(/имя запланировано; фактическое имя не подтверждено/.test(present.rowParts(FB, rec({ filename: 'q.jpg', filenameKind: 'intended' })).meta) && !/запланировано/.test(present.rowParts(FB, rl).meta), '24f: an unconfirmed name is marked in the row, a confirmed one is not');
    const completeIntended = rec({ state: 'complete', filename: 'planned.jpg', filenameKind: 'intended' });
    assert(FB.summarize(completeIntended, 'en').stateLabel === 'Saved' && present.filenameLine(completeIntended, 'en').endsWith('(actual name unconfirmed)') && present.filenameLine(completeIntended, 'ru').endsWith('(фактическое имя не подтверждено)'), '24f2: confirmed completion with an intended filename qualifies only the name, never the save');
    assert(present.hasReport(noMedia) && !present.hasReport(other) && present.hasReport(rec({ state: 'interrupted', output: {}, failure: failure('download', 'download_interrupted') })) && !present.hasReport(rec({ state: 'cancelled', output: {}, failure: failure('save', 'cancelled') })), '24g: only failed and interrupted results offer the retry hint and the report');
    const rep = present.buildReportText(FB, noMedia, 'save fails <b>bold</b> https://x.test/?token=NOTE123', { version: '2.0.0', browser: 'Chromium 126' });
    assert(rep.startsWith('MediaLatch bug report') && /browser: Chromium 126/.test(rep) && /user_notes: save fails/.test(rep) && !/NOTE123|https?:/.test(rep), '24h: the report carries the browser only when reliable and redacts the notes');
    assert(/один раз попытаться возобновить/.test(present.RETRY_HINT) && /не отправляется автоматически/.test(present.REPORT_PRIVACY), '24i: the bounded native resume and the no-submission promise are stated');
    let clip = null;
    await present.copyText('abc', { clipboard: { writeText: async (t) => { clip = t; } } });
    let denied = false;
    try { await present.copyText('abc', { clipboard: { writeText: async () => { throw new Error('DENIED'); } } }); } catch (_) { denied = true; }
    let none = false;
    try { await present.copyText('abc', {}); } catch (_) { none = true; }
    assert(clip === 'abc' && denied && none, '24j: the clipboard is written only through copyText and its failures propagate');
    assert(present.postUrlOf(FB, rec({ postUrl: 'https://x.com/someone/status/1234567890?token=SECRET#frag' })) === 'https://x.com/someone/status/1234567890' && present.postUrlOf(FB, rec({ postUrl: 'javascript:alert(1)' })) === '' && present.postUrlOf(FB, rec({ postUrl: 'https://example.com/p/1' })) === '' && present.postUrlOf(FB, rec({ postUrl: 'https://u:p@x.com/a/status/1' })) === '', '24k: a post link is offered only for a validated X status URL, without query or fragment; anything else is unknown');
  }

  // =================================================================================================
  console.log('\n--- 25. Statistics over retained history (unknown/estimated metadata stays honest) ---');
  {
    const S = FB.computeStats;
    const mixed = [
      rec({ output: { type: 'pic', ext: '.jpg', evidence: 'verified_mime', mime: 'image/jpeg', sizeBytes: 2048, sizeKind: 'measured' } }),
      rec({ output: { type: 'pic', ext: '.png', evidence: 'filename_hint', sizeBytes: 4096, sizeKind: 'estimated' } }),
      rec({ output: { type: 'video', ext: '.mp4', evidence: 'verified_mime', mime: 'video/mp4', sizeBytes: 1000000, sizeKind: 'measured' } }),
      rec({ output: { type: 'gif', ext: '.gif', evidence: 'converted_output', mime: 'image/gif', sizeBytes: 3000, sizeKind: 'measured' } }),
      rec({ output: { type: 'unknown', ext: '', evidence: 'unknown' } }),
      rec({ state: 'failed', output: {}, failure: failure('download', 'network') }),
      rec({ state: 'interrupted', output: {}, failure: failure('download', 'download_interrupted', { downloadError: 'NETWORK_FAILED' }) }),
      rec({ state: 'failed', output: {}, failure: failure('download', 'outcome_unknown', { code: 'DOWNLOAD_OUTCOME_UNKNOWN' }) }),
      rec({ state: 'cancelled', output: {}, failure: failure('save', 'cancelled', { code: 'USER_CANCELED' }) }),
      rec({ state: 'saving', output: {} }),
      { evil: true }, null
    ];
    const s = S(mixed);
    assert(s.total === 9 && s.success === 5 && s.failed === 2 && s.unknown === 1 && s.cancelled === 1, '25a: outcomes are counted separately (success, failure/interruption, unknown, cancelled); non-terminal and malformed records are ignored');
    assert(s.types.pic.total === 2 && s.types.pic.verified === 1 && s.types.pic.hinted === 1 && s.types.video.verified === 1 && s.types.gif.verified === 1 && s.types.unknown === 1, '25b: types carry evidence labels (verified vs filename hint) and unknown stays unknown');
    assert(s.size.knownBytes === 2048 + 1000000 + 3000 && s.size.measuredCount === 3 && s.size.estimatedCount === 1 && s.size.missingCount === 1, '25c: only measured sizes of successful saves are summed; estimated and missing sizes are counted apart');
    assert(S([rec({ state: 'failed', output: { sizeBytes: 5000, sizeKind: 'measured' }, failure: failure('download', 'network') })]).size.knownBytes === 0, '25d: a failed record never contributes size');
    assert(S([]).total === 0 && S(null).total === 0 && S('x').success === 0, '25e: empty or invalid input yields empty statistics');

    const retained = mixed.filter((r) => r && r.state);
    const v = present.statsView(FB, retained, 'ok', true);
    const tile = (view, key) => view.tiles.find((t) => t.key === key);
    assert(/Итоги с начала учёта или последней очистки/.test(v.note) && /без ограничения по сроку и числу операций/.test(v.note), '25f: the scope note states all-time totals since recording began or the last clear, without an entry or time limit');
    assert(tile(v, 'success').value === 5 && tile(v, 'failed').value === 2 && tile(v, 'cancelled').value === 1 && tile(v, 'unknown').value === 1 && /Результат неизвестен/.test(tile(v, 'unknown').label) && tile(v, 'total').value === 9, '25g: outcome counters are distinct');
    const pic = v.types.find((t) => t.key === 'pic');
    assert(pic.label === 'Изображения' && pic.value === 2 && pic.detail === 'тип подтверждён: 1; тип по имени файла: 1' && v.types.find((t) => t.key === 'unknown').value === 1, '25h: type counters show the evidence split');
    assert(/не менее 1,0\u00a0МБ/.test(v.sizeText) && /измерен у 3 из 5 успешных сохранений/.test(v.sizeText) && /оценки по заголовкам \(1\) не суммируются/.test(v.sizeText) && /размер неизвестен у 1/.test(v.sizeText), '25i: the known total size states its coverage, excluded estimates and unknown sizes');
    const none = present.statsView(FB, [rec({ output: { type: 'pic', ext: '.jpg', evidence: 'filename_hint' } })], 'ok', true);
    assert(/Известный суммарный размер: неизвестен/.test(none.sizeText) && /измерен у 0 из 1/.test(none.sizeText), '25j: with no measured size the total is "unknown", never zero');
    const off = present.statsView(FB, [rec()], 'ok', false);
    assert(/Учёт выключен. Накопленные итоги сохранены/.test(off.disabledNote) && tile(off, 'total').value === 1, '25k: with recording disabled the existing totals are still shown and the behavior is explained');
    const eOff = present.statsView(FB, [], 'ok', false);
    const eOn = present.statsView(FB, [], 'ok', true);
    const ld = present.statsView(FB, null, 'loading', true);
    const er = present.statsView(FB, null, 'error', true);
    assert(eOff.state === 'empty' && /Учтённых операций пока нет/.test(eOn.message) && eOff.message === eOn.message && /Учёт выключен/.test(eOff.disabledNote) && !eOn.disabledNote && ld.state === 'loading' && /Загрузка статистики/.test(ld.message) && er.state === 'error' && /Не удалось загрузить статистику/.test(er.message), '25l: empty, disabled, loading and error states are distinct');

  }

  // =================================================================================================
  console.log('\n--- 26. Settings: persistence and isolation (ui/src/core/settings.js, statistics.js) ---');
  {
    const DEFAULTS_KEYS = ['askMp4Format','imageConversion','stripShareTracking','customFolderTemplate','siteSubfolderOverrides','typeSubfolderOverrides','booruAuthorFolders','filenameTemplate','filenameServices','filenameDateSource', 'subfolder', 'folderOrganizationMode', 'saveDirectoryId', 'xAuthorFolders', 'redditAuthorFolders', 'pixivAuthorFolders', 'vkAuthorFolders', 'redgifsAuthorFolders', 'instagramAuthorFolders', 'tiktokAuthorFolders', 'xShareHost', 'igShareHost', 'ttShareHost', 'youtubeShareHost', 'youtubeWatchShareHost', 'redditShareHost', 'pixivShareHost', 'blueskyShareHost', 'threadsShareHost', 'twitchShareHost', 'tumblrShareHost', 'bilibiliShareHost'];
    const timers = [];
    const mountSettings = async (stateOver = {}, deps = {}) => {
      const state = { session: [], history: [], local: { notifySuccess: false, historyEnabled: true, unrelatedKey: 'keep-me', ...stateOver } };
      const { chrome, calls } = makeChrome(state);
      const settings = createSettings({ chrome, FolderPath, setTimeout: (fn, ms) => { timers.push({ fn, ms }); return timers.length; }, clearTimeout: () => {}, ...deps });
      await settings.load();
      return { state, calls, settings, chrome, st: () => settings.store.getState() };
    };

    const a = await mountSettings({ askEveryTime: true });
    const handles=new Map(),handle={name:'My media',queryPermission:async()=> 'granted',isSameEntry:async old=>old===handle};
    let cancelPick=false;
    const dirDeps={directory:{get:async id=>handles.get(id),set:async(id,h)=>handles.set(id,h)},chooseDirectory:async()=>{if(cancelPick)throw Object.assign(Error(),{name:'AbortError'});return handle;},id:()=> 'chosen'};
    const picked=await mountSettings({},dirDeps);assert(await picked.settings.pickDirectory() && picked.calls.localSets.length===0 && handles.size===0,'26folder1: picker changes only draft, not persisted destination');
    picked.settings.setField('xAuthorFolders',true);assert(picked.settings.preview('en').text==='My media/SavedImages/username/photo.jpg','26folder2: custom base and author preview compose');
    assert(await picked.settings.save() && picked.state.local.saveDirectoryId==='directory-chosen' && handles.get('directory-chosen')===handle && picked.state.local.xAuthorFolders===true,'26folder3: explicit Save stores handle, folder and author preference');
    const reopen=await mountSettings(picked.state.local,dirDeps);assert(reopen.st().directoryName==='My media' && reopen.st().xAuthorFolders===true,'26folder4: reopen restores destination and author preference');
    cancelPick=true;assert(!await reopen.settings.pickDirectory() && reopen.st().saveDirectoryId==='directory-chosen' && !reopen.st().directoryError,'26folder5: cancellation preserves selected destination');
    reopen.settings.resetDirectory();assert(reopen.calls.localSets.length===0 && reopen.st().saveDirectoryId==='' && reopen.state.local.saveDirectoryId==='directory-chosen','26folder6: reset is a draft until Save');
    assert(await reopen.settings.save() && reopen.state.local.saveDirectoryId==='','26folder7: explicit reset restores standard downloads');
    for(const permission of ['granted','prompt','denied','missing','read-failure','query-failure']){
      let requests=0;
      const savedHandle={name:'Content',queryPermission:async()=>{if(permission==='query-failure')throw Error('QUERY');return permission;},requestPermission:()=>{requests++;return Promise.resolve('granted');}};
      const access=await mountSettings({saveDirectoryId:'directory-content',subfolder:'Keep'}, {directory:{get:async()=>{if(permission==='read-failure')throw Error('IDB');return permission==='missing'?null:savedHandle;},set:async()=>{throw Error('UNEXPECTED_WRITE');}}});
      assert(access.st().saveDirectoryId==='directory-content' && access.st().subfolder==='Keep' && !access.st().dirty && requests===0 && access.calls.localSets.length===0,`access84-load ${permission}: loading preserves destination and never requests access or writes settings`);
      assert(access.st().directoryPermission===(['granted','prompt','denied'].includes(permission)?permission:'unavailable') && access.st().directoryError===(permission==='denied'?'saving.directoryPermissionDenied':['granted','prompt'].includes(permission)?'':'saving.directoryAccess'),`access84-state ${permission}: prompt, denial and missing/unreadable handle are distinct`);
      assert(access.st().directoryName===(['missing','read-failure'].includes(permission)?'':'Content') && !Object.values(access.st()).includes(savedHandle),`access84-private ${permission}: available name stays visible and the handle stays private`);
      access.settings.dispose();
    }
    {
      let reads=0,requests=0,release,outcome='pending';
      const permissionGate=new Promise(r=>{release=r;});
      const savedHandle={name:'Content',queryPermission:async()=> 'prompt',requestPermission:options=>{requests++;assert(options.mode==='readwrite','access84-gesture: exact write permission requested synchronously');if(outcome==='throw')throw Error('BROWSER');return outcome==='pending'?permissionGate:Promise.resolve(outcome);}};
      const dependencies={directory:{get:async()=>{reads++;return savedHandle;},set:async()=>{throw Error('UNEXPECTED_WRITE');}}};
      const access=await mountSettings({saveDirectoryId:'directory-content'},dependencies);access.settings.setField('subfolder','Draft');
      const restoring=access.settings.restoreDirectoryAccess();
      assert(requests===1 && reads===1 && access.st().requestingDirectory && access.calls.localSets.length===0,'access84-request: explicit action calls cached handle before any awaited read and shows busy without persistence');
      assert(!await access.settings.restoreDirectoryAccess() && requests===1 && !await access.settings.pickDirectory() && !await access.settings.save(),'access84-busy: concurrent request, picker and Save cannot overlap permission restoration');
      release('denied');assert(!await restoring && access.st().directoryPermission==='denied' && access.st().directoryError==='saving.directoryPermissionDenied' && access.st().subfolder==='Draft' && access.st().dirty,'access84-denial: browser denial keeps the destination and unsaved draft with retry');
      outcome='throw';assert(!await access.settings.restoreDirectoryAccess() && access.st().directoryError==='saving.directoryPermissionFailed' && !access.st().requestingDirectory,'access84-throw: synchronous browser failure is reported and retry is released');
      outcome='granted';assert(await access.settings.restoreDirectoryAccess() && access.st().directoryPermission==='granted' && !access.st().directoryError && access.st().dirty && access.st().subfolder==='Draft' && access.state.local.saveDirectoryId==='directory-content' && access.calls.localSets.length===0 && reads===1,'access84-grant: confirmed grant ends the warning without saving, replacing destination, or losing draft');
      access.settings.discard();assert(access.st().directoryPermission==='granted' && access.st().subfolder==='SavedImages' && !access.st().dirty,'access84-discard: reverting an unrelated draft keeps the restored grant');
      const restarted=await mountSettings(access.state.local,dependencies);assert(restarted.st().directoryName==='Content' && restarted.st().directoryPermission==='prompt' && !restarted.st().directoryError && await restarted.settings.restoreDirectoryAccess(),'access84-restart: stored handle survives a fresh controller with a new browser prompt and can be restored directly');
      access.settings.dispose();restarted.settings.dispose();
    }
    for(const ending of ['reset','change','dispose']){
      let release;const gate=new Promise(r=>{release=r;});
      const access=await mountSettings({saveDirectoryId:'directory-content'},{directory:{get:async()=>({name:'Content',queryPermission:async()=> 'prompt',requestPermission:()=>gate}),set:async()=>{throw Error('UNEXPECTED_WRITE');}}});
      const restoring=access.settings.restoreDirectoryAccess();if(ending==='reset')access.settings.resetDirectory();else if(ending==='change')access.settings.setField('saveDirectoryId','directory-new');else access.settings.dispose();
      const before=JSON.stringify(access.st());release('granted');assert(!await restoring && JSON.stringify(access.st())===before && access.calls.localSets.length===0,`access84-late ${ending}: late permission result cannot update a different destination or disposed page`);access.settings.dispose();
    }
    {
      let release;const gate=new Promise(r=>{release=r;});const state={session:[],history:[],local:{saveDirectoryId:'directory-old'}},made=makeChrome(state);
      const access=createSettings({chrome:made.chrome,FolderPath,directory:{get:async()=>({name:'Old',queryPermission:()=>gate,requestPermission:async()=> 'granted'})},setTimeout:()=>0,clearTimeout(){}}),loading=access.load();
      await new Promise(r=>setTimeout(r,0));access.resetDirectory();release('prompt');await loading;
      assert(access.store.getState().saveDirectoryId==='' && access.store.getState().directoryPermission==='' && access.store.getState().directoryName==='' && !await access.restoreDirectoryAccess(),'access84-inspect-race: a late stored-handle inspection cannot restore a cleared destination');access.dispose();
    }
    {
      let release;const gate=new Promise(r=>{release=r;}),made=makeChrome({session:[],history:[],local:{saveDirectoryId:'directory-content'}});
      const access=createSettings({chrome:made.chrome,FolderPath,directory:{get:async()=>({name:'Content',queryPermission:()=>gate,requestPermission:async()=> 'granted'})},setTimeout:()=>0,clearTimeout(){}}),loading=access.load();
      await new Promise(r=>setTimeout(r,0));access.setField('subfolder','Draft');access.discard();release('prompt');await loading;
      assert(access.store.getState().directoryName==='Content' && access.store.getState().directoryPermission==='prompt' && !access.store.getState().dirty && await access.restoreDirectoryAccess(),'access84-discard-inspect: discarding an unrelated draft does not cancel the stored-handle inspection or recovery');access.dispose();
    }
    {
      const queries=[],made=makeChrome({session:[],history:[],local:{saveDirectoryId:'directory-content'}});
      let requests=0;
      const access=createSettings({chrome:made.chrome,FolderPath,directory:{get:async()=>({name:'Content',queryPermission:()=>new Promise(resolve=>queries.push(resolve)),requestPermission:async()=>{requests++;return 'granted';}}),set:async()=>{throw Error('UNEXPECTED_WRITE');}},setTimeout:()=>0,clearTimeout(){}}),loading=access.load();
      await tick();access.resetDirectory();access.discard();await tick();
      assert(queries.length===2 && access.store.getState().saveDirectoryId==='directory-content','access84-discard-reset: reverting a cleared destination starts a fresh stored-handle inspection');
      queries[0]('denied');await loading;
      assert(access.store.getState().directoryPermission==='' && requests===0,'access84-discard-stale: the original slow inspection cannot replace the restored destination state or request permission');
      if(queries[1])queries[1]('prompt');await tick();
      assert(access.store.getState().directoryName==='Content' && access.store.getState().directoryPermission==='prompt' && !access.store.getState().dirty,'access84-discard-fresh: the replacement inspection restores the saved name and neutral access action');
      access.setField('subfolder','Draft');access.discard();
      assert(access.store.getState().directoryName==='Content' && access.store.getState().directoryPermission==='prompt' && await access.restoreDirectoryAccess() && requests===1 && made.calls.localSets.length===0,'access84-discard-snapshot: later draft discard keeps the fresh access snapshot and explicit recovery writes no preferences');access.dispose();
    }
    const st = a.st;
    assert(st().subfolder === 'SavedImages' && st().folderOrganizationMode === 'single' && !('askEveryTime' in st()) && st().xShareHost === 'fixupx.com' && st().igShareHost === 'oginstagram.com' && st().ttShareHost === 'tnktok.com' && st().youtubeShareHost === 'koutube.com' && st().youtubeWatchShareHost === 'yfxtube.com' && st().loaded === true, '26a: preview defaults are loaded on the full page');
    assert(JSON.stringify(Object.keys(DEFAULTS).sort()) === JSON.stringify([...DEFAULTS_KEYS].sort()) && JSON.stringify(DEFAULTS) === JSON.stringify({ askMp4Format:true, imageConversion:'original', stripShareTracking:true, subfolder: 'SavedImages', filenameTemplate:'original', filenameServices:'all', filenameDateSource:'publication', folderOrganizationMode: 'single', customFolderTemplate:'',siteSubfolderOverrides:{},typeSubfolderOverrides:{},booruAuthorFolders:false,saveDirectoryId: '', xAuthorFolders: false, redditAuthorFolders: false, pixivAuthorFolders: false, vkAuthorFolders:false, redgifsAuthorFolders:false, instagramAuthorFolders:false, tiktokAuthorFolders:false, xShareHost: 'fixupx.com', igShareHost: 'oginstagram.com', ttShareHost: 'tnktok.com', youtubeShareHost: 'koutube.com', youtubeWatchShareHost: 'yfxtube.com', redditShareHost:'vxreddit.com', pixivShareHost:'phixiv.net', blueskyShareHost:'fxbsky.app', threadsShareHost:'fzthreads.com', twitchShareHost:'fxtwitch.seria.moe', tumblrShareHost:'tpmblr.com', bilibiliShareHost:'vxbilibili.com' }), '26a2: saving defaults include original image format and no Save As prompt');
    assert(st().notify.checked === false && st().notify.error === '', '26b: the Notifications section reflects the stored notifySuccess preference');
    assert(a.calls.localSets.length === 0, '26b2: loading and editing write nothing');

    const originals = { xShareHost: 'x.com', igShareHost: 'instagram.com', ttShareHost: 'tiktok.com', youtubeShareHost: 'youtube.com', youtubeWatchShareHost: 'koutube.com' };
    const explicit = await mountSettings(originals);
    assert(Object.entries(originals).every(([key, value]) => explicit.st()[key] === value) && explicit.calls.localSets.length === 0, '26b2a: loading retains explicit original choices without migrating or overwriting them');
    assert(await explicit.settings.save() && Object.entries(originals).every(([key, value]) => explicit.state.local[key] === value), '26b2b: explicit originals remain saved after the preview defaults change');

    a.settings.setField('subfolder', '  My/Pics  ');
    a.settings.setField('folderOrganizationMode', 'by_site_and_type');
    a.settings.setField('askEveryTime', true);
    a.settings.setField('xShareHost', 'fixupx.com');
    a.settings.setField('youtubeShareHost', 'koutube.com');
    a.settings.setField('notAKey', 'x');
    assert(a.calls.localSets.length === 0 && a.state.local.subfolder === undefined && !('notAKey' in st()) && !('askEveryTime' in st()), '26b3: edits stay in the form until the explicit save; unknown keys are ignored');
    assert(a.settings.preview().text === 'Загрузки/My/Pics/x/Image/photo.jpg' && a.settings.preview().error === false, '26b4: the example path follows the folder and the organization mode');
    assert(await a.settings.save() === true);
    const saved = a.calls.localSets[a.calls.localSets.length - 1];
    // a save writes only what this page changed (a second tab's newer values are never put back); every key written is a Saving/Embed key with an allowlisted value
    // the first policy save also seeds the two cloud profiles from the pre-edit PC policy (UX158), as complete objects of policy fields only
    assert(Object.keys(saved).every((k) => DEFAULTS_KEYS.includes(k) || /^savingProfile(GoogleDrive|YandexDisk|Mega|Telegram)$/.test(k)) && saved.savingProfileGoogleDrive.subfolder === 'SavedImages' && !('saveDirectoryId' in saved.savingProfileGoogleDrive) && saved.subfolder === 'My/Pics' && saved.folderOrganizationMode === 'by_site_and_type' && !('askEveryTime' in saved) && !('xShareHost' in saved) && !('youtubeShareHost' in saved) && !('igShareHost' in saved) && !('ttShareHost' in saved), '26c: "Сохранить настройки" writes only the changed Saving/Embed keys; unchanged defaults are not rewritten');
    assert(a.state.local.notifySuccess === false && a.state.local.historyEnabled === true && a.state.local.unrelatedKey === 'keep-me', '26d: saving settings leaves notifySuccess, historyEnabled and unrelated values untouched');
    assert(st().subfolder === 'My/Pics' && /Настройки сохранены/.test(ru(st().status.message)) && st().status.type === 'success' && timers.pop().ms === STATUS_MS, '26d2: the form shows the sanitized value and a success message that clears itself');

    a.settings.setField('subfolder', 'a:b/c');
    await a.settings.save();
    assert(/Подпапка исправлена: ab\/c/.test(ru(st().status.message)), '26d3: a corrected folder is reported');

    const before = a.calls.localSets.length;
    await a.settings.setNotifySuccess(true);
    const notifySet = a.calls.localSets[a.calls.localSets.length - 1];
    assert(a.calls.localSets.length === before + 1 && JSON.stringify(notifySet) === JSON.stringify({ notifySuccess: true }) && st().notify.checked === true, '26e: the notification preference saves immediately and writes only notifySuccess');
    assert(a.state.local.subfolder === 'ab/c', '26f: the folder setting is unaffected by the notification change');

    // the statistics recording switch (ui/src/core/statistics.js) is the page's only writer of historyEnabled
    const stats = createStatistics({ chrome: a.chrome });
    await stats.ready;
    const before2 = a.calls.localSets.length;
    await stats.setEnabled(false);
    assert(a.calls.localSets.length === before2 + 1 && JSON.stringify(a.calls.localSets[a.calls.localSets.length - 1]) === JSON.stringify({ historyEnabled: false }), '26g: the recording switch writes only historyEnabled');

    a.state.failSet = true;
    await a.settings.setNotifySuccess(false);
    assert(st().notify.checked === true && /Не удалось сохранить настройку уведомлений/.test(ru(st().notify.error)) && a.state.local.notifySuccess === true, '26h: a storage failure reverts the notification preference and says so');
    await stats.setEnabled(true);
    assert(stats.store.getState().enabled === false && /Не удалось сохранить настройку учёта/.test(ru(stats.store.getState().error)) && a.state.local.historyEnabled === false, '26h2: a storage failure keeps the recording switch off and says so');
    stats.dispose();
    a.settings.setField('subfolder', 'x'.repeat(300));
    const setsBefore = a.calls.localSets.length;
    assert(await a.settings.save() === false);
    a.state.failSet = false;
    assert(a.calls.localSets.length === setsBefore && /Слишком|максимум/.test(ru(st().status.message)) && st().status.type === 'error' && st().subfolder === 'x'.repeat(300) && a.settings.preview().error === true, '26i: an invalid root is rejected explicitly, nothing is written and the input is not silently shortened');
    a.settings.setField('subfolder', 'a/b/c/d/e/f/g/h/i/j/k');
    await a.settings.save();
    assert(/Слишком много вложенных папок \(максимум 10\)/.test(ru(st().status.message)), '26i2: too many nested folders are rejected with the limit');
    a.settings.setField('subfolder', 'ok');
    a.state.failSet = true;
    assert(await a.settings.save() === false && /Не удалось сохранить настройки/.test(ru(st().status.message)) && st().saving === false, '26i3: a storage failure on save is reported and releases the button');
    a.state.failSet = false;

    const unreadableState = { session: [], history: [], local: { subfolder: 'MyMedia', xShareHost: 'fixupx.com' }, failGet: true };
    const unreadableApi = makeChrome(unreadableState);
    const unreadable = createSettings({ chrome: unreadableApi.chrome, FolderPath, setTimeout: () => 0, clearTimeout() {} });
    const origErr = console.error; console.error = () => {};
    await unreadable.load();
    console.error = origErr;
    assert(unreadable.store.getState().notify.checked === true && /показано значение по умолчанию/.test(ru(unreadable.store.getState().notify.error)) && /Не удалось загрузить настройки/.test(ru(unreadable.store.getState().status.message)) && unreadable.store.getState().loaded === false, '26j: unreadable settings keep the form disabled and explain the failure');
    assert(await unreadable.save() === false && unreadableApi.calls.localSets.length === 0 && unreadableState.local.subfolder === 'MyMedia', '26j2: a failed read cannot overwrite existing preferences with defaults');
    unreadableState.failGet = false;
    await unreadable.load();
    assert(unreadable.store.getState().loaded && unreadable.store.getState().subfolder === 'MyMedia' && unreadable.store.getState().xShareHost === 'fixupx.com' && await unreadable.save(), '26j3: successful reloading restores existing settings and permits saving');
    // UI-COMPLETION-01: unsaved / saving / saved / failed lifecycle of the explicit-Save draft
    {
      const local = { subfolder: 'Stored', xShareHost: 'x.com' };
      let gate = null, failSet = false, failGet = false;
      const sets = [];
      const chromeLife = { storage: { local: {
        get: async (d) => { if (failGet) throw Error('UNREADABLE'); return { ...d, ...local }; },
        set: async (v) => { if (gate) await gate; if (failSet) throw Error('QUOTA'); sets.push(v); Object.assign(local, v); },
      } } };
      const lifeTimers = [];
      const handles = new Map(), handle = { name: 'Media', queryPermission: async () => 'granted', isSameEntry: async (o) => o === handle };
      const L = createSettings({ chrome: chromeLife, FolderPath, setTimeout: (fn, ms) => { lifeTimers.push(ms); return lifeTimers.length; }, clearTimeout() {},
        directory: { get: async (id) => handles.get(id), set: async (id, h) => { handles.set(id, h); } }, chooseDirectory: async () => handle, id: () => 'same' });
      const ls = () => L.store.getState();
      assert(ls().loaded === false && ls().dirty === false, 'life1: before the read nothing is loaded or dirty');
      await L.load();
      assert(ls().loaded && !ls().dirty, 'life2: freshly loaded values are not dirty');
      L.setField('subfolder', 'Other');
      assert(ls().dirty && sets.length === 0, 'life3: an edit marks the draft dirty and writes nothing');
      L.setField('subfolder', 'Stored');
      assert(!ls().dirty, 'life4: returning to the stored value clears the dirty mark');
      L.setField('xShareHost', 'fixupx.com');
      let release; gate = new Promise((r) => { release = r; });
      const saving = L.save();
      await Promise.resolve();
      assert(ls().saving && ls().dirty, 'life5: while the write is awaited the draft is still unsaved');
      L.setField('subfolder', 'Edited during save');
      release(); gate = null;
      assert(await saving === true && local.xShareHost === 'fixupx.com' && local.subfolder === 'Stored', 'life6: the awaited write stores the values it started with');
      assert(ls().subfolder === 'Edited during save' && ls().dirty && !ls().saving, 'life7: an edit made during the save is kept and stays unsaved');
      L.setField('subfolder', 'Stored');
      assert(!ls().dirty, 'life8: the saved values are the new reference');
      L.setField('subfolder', 'Will fail');
      failSet = true;
      const timersBeforeFail = lifeTimers.length;
      assert(await L.save() === false && ls().dirty && ls().status.type === 'error' && ls().subfolder === 'Will fail', 'life9: a failed write keeps the draft unsaved with an error');
      const timersAfterFail = lifeTimers.length;
      assert(timersAfterFail === timersBeforeFail && ls().status.message === 'settings.saveFailed', 'life10: the failure does not clear itself');
      failSet = false;
      assert(await L.save() === true && !ls().dirty && ls().status.type === 'success' && lifeTimers.length === timersAfterFail + 1, 'life11: the retry saves, clears dirty and shows a transient success');
      // a reselected directory keeps its ID but still needs Save
      L.setField('saveDirectoryId', 'directory-same'); await L.save();
      assert(!ls().dirty && local.saveDirectoryId === 'directory-same', 'life12: setup of a stored directory');
      handles.set('directory-same', handle);
      assert(await L.pickDirectory() && ls().saveDirectoryId === 'directory-same' && ls().dirty, 'life13: reselecting the same folder keeps its ID and still requires Save');
      L.resetDirectory();
      assert(ls().dirty && ls().saveDirectoryId === '', 'life14: switching back to the browser folder is unsaved');
      await L.pickDirectory();
      assert(ls().dirty && ls().saveDirectoryId === 'directory-same', 'life15: reverting the ID with a pending handle stays dirty');
      assert(await L.save() && !ls().dirty, 'life16: Save writes the pending handle and clears dirty');
      // load never runs over a dirty draft; a failed read is retried through load()
      L.setField('subfolder', 'Draft');
      await L.load();
      assert(ls().subfolder === 'Draft' && ls().dirty && ls().loaded, 'life17: reloading cannot overwrite a loaded draft');
      const R = createSettings({ chrome: chromeLife, FolderPath, setTimeout: () => 0, clearTimeout() {} });
      failGet = true;
      const quiet = console.error; console.error = () => {};
      await R.load();
      console.error = quiet;
      assert(!R.store.getState().loaded && R.store.getState().status.message === 'settings.error.load' && !R.store.getState().dirty && await R.save() === false, 'life18: a failed read stays visible and blocks saving defaults');
      failGet = false;
      await R.load();
      assert(R.store.getState().loaded && R.store.getState().status.message === '' && R.store.getState().subfolder === local.subfolder, 'life19: the retry reads the stored values and clears the error');
      L.dispose(); R.dispose();
    }
    const e3 = createStatistics({ chrome: makeChrome({ session: [], history: [], local: { historyEnabled: 'true' } }).chrome });
    await e3.ready;
    assert(e3.store.getState().enabled === false, '26k: a malformed recording preference is shown as off (opt-in preserved)');
    const e4 = createStatistics({ chrome: makeChrome({ session: [], history: [], local: {}, failGet: true }).chrome });
    await e4.ready;
    assert(e4.store.getState().enabled === false && /остаётся выключенным/.test(ru(e4.store.getState().error)), '26l: an unreadable recording preference is off and says so');
    e3.dispose(); e4.dispose();
    assert(cleanHost('xShareHost', 'evil.example') === 'fixupx.com' && cleanHost('igShareHost', 'kirkstagram.com') === 'kirkstagram.com' && cleanHost('ttShareHost', '__proto__') === 'tnktok.com' && cleanHost('youtubeShareHost', 'koutube.com') === 'koutube.com' && JSON.stringify(ALLOWED_HOSTS.xShareHost) === JSON.stringify(['x.com','fixupx.com','cunnyx.com','fxtwitter.com','d.fixupx.com','g.fixupx.com','m.fixupx.com','d.fxtwitter.com','g.fxtwitter.com','m.fxtwitter.com']), '26m: a share host outside its allow-list falls back to the preview default');
    const mal = await mountSettings({ xShareHost: 'evil.example', folderOrganizationMode: 'bogus', askEveryTime: 'yes', subfolder: 42 });
    assert(mal.st().xShareHost === 'fixupx.com' && mal.st().folderOrganizationMode === 'single' && !('askEveryTime' in mal.st()) && mal.st().subfolder === 'SavedImages', '26n: malformed values are normalized and the removed preference is ignored');
  }

  // =================================================================================================
  console.log('\n--- 27. Manager controller: storage-independent visibility and truthful actions ---');
  {
    const {createDownloads}=await core('downloads.js');
    const listeners=[];let replies={success:true,jobs:[{id:'job-test',filename:'file.png',state:'receiving',received:5,total:null}],paused:false},fail=false,calls=[];
    const chrome={runtime:{onMessage:{addListener:cb=>listeners.push(cb),removeListener:cb=>listeners.splice(listeners.indexOf(cb),1)},sendMessage:async m=>{calls.push(m);if(fail)throw Error('FAILED');return replies;}}};
    const c=createDownloads({chrome});await c.load();
    assert(c.store.getState().jobs.length===1 && c.store.getState().jobs[0].total===null,'manager-ui-1: operational jobs visible without a statistics preference');
    replies={success:true,jobs:[],paused:true};listeners[0]({action:'DOWNLOADS_CHANGED'});await settle();
    assert(c.store.getState().paused && !c.store.getState().jobs.length,'manager-ui-2: worker events refresh queue');
    await c.command('retry','job-test');assert(calls.some(m=>m.action==='DOWNLOADS_COMMAND' && m.command==='retry' && m.id==='job-test'),'manager-ui-3: retry sends exactly the selected job');
    fail=true;await c.command('pause');assert(c.store.getState().error==='downloads.commandFailed' && !c.store.getState().busy,'manager-ui-4: a refused action is truthful and releases buttons');
    fail=false;listeners[0]({action:'DOWNLOADS_CHANGED'});await settle();
    // MANAGER-BATCH-CANCEL-01: the controller sends the exact batch id once, shows the pending state and a batch-specific error, and keeps nothing after it
    {
      const seen=[];let gate=null,mode='ok';
      const ch={runtime:{onMessage:{addListener(){},removeListener(){}},sendMessage:async m=>{seen.push(m);if(m.command==='cancelBatch'){if(gate)await gate;if(mode==='refuse'||mode==='stored')return {success:false,error:'STORAGE_FAILED'};}return {success:true,jobs:[],paused:false,batches:[{id:'batch-1',site:'x',count:2,saved:0,failed:0,cancelled:0,skipped:0,remaining:2,createdAt:1,...(mode==='ok'&&seen.some(x=>x.command==='cancelBatch')?{cancelRequested:true}:{}),...(mode==='stored'?{cancelRequested:true,cancelling:true}:{})}]};}}};
      const cc=createDownloads({chrome:ch});await cc.load();
      let release;gate=new Promise(r=>{release=r;});const first=cc.command('cancelBatch','batch-1');await settle();
      assert(cc.store.getState().pendingBatch==='batch-1' && cc.store.getState().busy,'manager-ui-cb1: the pending batch is visible');
      await cc.command('cancelBatch','batch-1');assert(seen.filter(m=>m.command==='cancelBatch').length===1 && seen.find(m=>m.command==='cancelBatch').id==='batch-1' && seen.find(m=>m.command==='cancelBatch').action==='DOWNLOADS_COMMAND','manager-ui-cb2: one exact command; a click while pending is ignored');
      release();await first;const after=cc.store.getState();
      assert(after.pendingBatch==='' && !after.busy && after.error==='' && after.batches[0].cancelRequested===true,'manager-ui-cb3: the accepted cancellation is read back from the worker');
      mode='refuse';gate=null;await cc.command('cancelBatch','batch-1');
      assert(cc.store.getState().error==='downloads.batchCancelFailed' && cc.store.getState().pendingBatch==='' && !cc.store.getState().busy,'manager-ui-cb4: a refused cancellation is its own error and releases the buttons');
      mode='ok';await cc.command('pause');assert(cc.store.getState().error==='','manager-ui-cb5: the next action clears it');
      // F1: a click that failed after the intent was stored still shows the committed state, and the action can be repeated
      mode='stored';const sent=seen.filter(m=>m.command==='cancelBatch').length;await cc.command('cancelBatch','batch-1');const st=cc.store.getState();
      assert(st.error==='downloads.batchCancelFailed' && st.batches[0].cancelRequested===true && st.batches[0].cancelling===true && !st.busy && st.pendingBatch==='','manager-ui-cb6: a refused click that had stored the intent shows the committed state read back, with the error');
      await cc.command('cancelBatch','batch-1');assert(seen.filter(m=>m.command==='cancelBatch').length===sent+2,'manager-ui-cb7: the action is available again after the failure: a repeated click is sent');
      cc.dispose();
    }
    // RETRY-ALL-01: Retry all failed sends one validated retry per retryable failed job (never an uncertain export, an active or a finished job)
    // and reports how many the worker accepted and refused; the list is read again either way.
    {
      const seen=[];const jobs=[{id:'j1',state:'failed',error:'HTTP_ERROR'},{id:'j2',state:'failed',error:'EXPORT_UNCERTAIN'},{id:'j3',state:'failed',error:'NETWORK_FAILED'},{id:'j4',state:'complete'},{id:'j5',state:'receiving'},{id:'j6',state:'failed',error:'STORAGE_FAILED'}];
      const ch={runtime:{onMessage:{addListener(){},removeListener(){}},sendMessage:async m=>{seen.push(m);if(m.action==='DOWNLOADS_COMMAND')return m.id==='j3'?{success:false,error:'INVALID_STATE'}:{success:true};return {success:true,jobs,paused:false,batches:[]};}}};
      const cr=createDownloads({chrome:ch});await cr.load();
      await cr.command('retryFailed');
      const sent=seen.filter(m=>m.action==='DOWNLOADS_COMMAND');
      assert(JSON.stringify(sent.map(m=>[m.command,m.id]))===JSON.stringify([['retry','j1'],['retry','j3'],['retry','j6']]),'manager-ui-ra1: one retry command per retryable failed job only: '+JSON.stringify(sent));
      const st=cr.store.getState();
      assert(st.retryOutcome && st.retryOutcome.retried===2 && st.retryOutcome.refused===1 && !st.busy && seen.at(-1).action==='DOWNLOADS_LIST','manager-ui-ra2: per-item outcomes are counted and the list is read again');
      await cr.command('pause');assert(cr.store.getState().retryOutcome===null,'manager-ui-ra3: the next action clears the outcome');
      cr.dispose();
    }
    // MANAGER-BATCH-PROGRESS-01: batch summaries come from the worker snapshot; an older worker or storage has none
    {
      const kept=replies,cb=createDownloads({chrome});
      const batch={id:'batch-1',site:'x',count:3,saved:1,failed:1,cancelled:0,skipped:0,remaining:1,createdAt:5};
      replies={success:true,jobs:[{id:'j1',filename:'a.png',state:'complete',received:1,total:1,batch:'batch-1'},{id:'j2',filename:'b.png',state:'failed',received:0,total:null,batch:'batch-1',error:'X'},{id:'j3',filename:'c.png',state:'complete',received:1,total:1}],paused:false,batches:[batch]};
      await cb.load();
      assert(cb.store.getState().batches.length===1 && cb.store.getState().batches[0].remaining===1 && cb.store.getState().jobs[0].batch==='batch-1' && cb.store.getState().jobs[2].batch===undefined,'manager-batch-1: the controller keeps the batch summaries and each job\'s batch id');
      replies={success:true,jobs:[{id:'old',filename:'old.png',state:'complete',received:1,total:1}],paused:false};await cb.load();
      assert(Array.isArray(cb.store.getState().batches) && cb.store.getState().batches.length===0,'manager-batch-2: an older worker reply without batches loads as none');
      replies={success:true,jobs:[],paused:false,batches:'junk'};await cb.load();assert(cb.store.getState().batches.length===0,'manager-batch-3: a malformed batch list is ignored');
      replies={success:true,jobs:[{id:'j1',filename:'a.png',state:'complete',received:1,total:1,batch:'batch-1'}],paused:false,batches:[{...batch,remaining:0,saved:3,failed:0}]};await cb.load();
      await cb.command('clearFinished');
      assert(calls.filter(m=>m.action==='DOWNLOADS_COMMAND' && m.command==='remove' && m.id==='j1').length===1 && !calls.some(m=>m.id==='batch-1'),'manager-batch-4: clearing sends the existing per-job remove only, never a batch command');
      cb.dispose();replies=kept;
    }
    // UI-COMPLETION-01 follow-up: a load() during an automatic read waits for the queued read it caused, not the old one
    {
      let gates=[];const ov={runtime:{onMessage:{addListener(){},removeListener(){}},sendMessage:async m=>{const g=gates.shift();const r=g?await g:'ok';if(r==='fail')throw Error('DOWN');return {success:true,jobs:[],paused:false};}}};
      const d=createDownloads({chrome:ov});let finishAuto;gates=[Promise.resolve('fail')];await d.load();
      assert(d.store.getState().status==='error','manager-ui-overlap-0: setup: the list is unavailable');
      gates=[new Promise(r=>{finishAuto=r;}),Promise.resolve('ok')];
      const auto=d.load();let retried=false;const retry=d.load().then(()=>{retried=true;});const third=d.load();
      await settle();assert(!retried,'manager-ui-overlap-1: a load during an in-flight read does not resolve early');
      finishAuto('fail');await auto;assert(d.store.getState().status==='error' && !retried,'manager-ui-overlap-2: the older read finishing does not resolve the queued caller');
      await retry;await third;assert(d.store.getState().status==='ready','manager-ui-overlap-3: the queued read is shared and resolves with its own result');
      d.dispose();
    }
    assert(c.store.getState().error==='downloads.commandFailed','manager-ui-4a: automatic progress does not erase a refused action');
    await c.command('pause');assert(!c.store.getState().error,'manager-ui-4b: the next successful explicit action clears the error');
    replies={success:true,jobs:[{id:'done',state:'complete'},{id:'bad',state:'failed'},{id:'stopped',state:'cancelled'},{id:'uncertain',state:'failed',error:'EXPORT_UNCERTAIN',ready:true},{id:'live',state:'receiving'},{id:'waiting',state:'queued'}],paused:false};
    const terminalFixture=replies.jobs.slice();chrome.runtime.sendMessage=async m=>{calls.push(m);if(m.action==='DOWNLOADS_COMMAND')replies.jobs=replies.jobs.filter(j=>j.id!==m.id);return replies;};
    await c.load();calls=[];await c.command('clearFinished');
    assert(calls.filter(m=>m.action==='DOWNLOADS_COMMAND').map(m=>m.id).join(',')==='done,bad,stopped' && calls.filter(m=>m.action==='DOWNLOADS_COMMAND').every(m=>m.command==='remove'),'manager-ui-clear: bulk clear protects an unresolved export');
    assert(calls.filter(m=>m.action==='DOWNLOADS_LIST').length===1&&c.store.getState().jobs.some(j=>j.id==='uncertain'&&j.ready),'manager-ui-clear: one final snapshot retains the uncertain row and its ready flag');
    replies.jobs=terminalFixture;await c.load();const selected=[];chrome.runtime.sendMessage=async m=>{if(m.action==='DOWNLOADS_COMMAND'){selected.push(m.id);return {success:m.id!=='bad'};}return {...replies,jobs:replies.jobs.filter(j=>j.id!=='done')};};
    await c.command('clearFinished');
    assert(selected.join(',')==='done,bad,stopped' && c.store.getState().error==='downloads.commandFailed' && !c.store.getState().busy && !c.store.getState().jobs.some(j=>j.id==='done') && c.store.getState().jobs.some(j=>j.id==='bad'),'manager-ui-clear-failure: partial clear settles every selected row, refreshes survivors and exposes refusal');
    replies={success:true,jobs:[{id:'first',op:'op-first',state:'complete'},{id:'second',state:'failed'},{id:'active',state:'receiving'}],paused:false};
    let release;const pending=new Promise(resolve=>release=resolve);
    chrome.runtime.sendMessage=async m=>{if(m.action==='DOWNLOADS_COMMAND'){if(m.id==='first'){await pending;replies.jobs=replies.jobs.filter(j=>j.id!=='first');return {success:true};}return {success:false};}return replies;};
    await c.load();const clearing=c.command('clearFinished');
    assert(c.store.getState().jobs.map(j=>j.id).join(',')==='active' && c.store.getState().busy && c.store.getState().removingIds.includes('op-first'),'manager-ui-clear-instant: every terminal card and its focused detail disappear before the first durable reply');
    listeners[0]({action:'DOWNLOADS_CHANGED'});await settle();
    assert(c.store.getState().jobs.map(j=>j.id).join(',')==='active','manager-ui-clear-refresh: pending cards stay hidden during progress updates');
    release();await clearing;
    assert(c.store.getState().jobs.map(j=>j.id).join(',')==='second,active' && c.store.getState().error==='downloads.commandFailed' && !c.store.getState().removingIds.length && !c.store.getState().busy,'manager-ui-clear-rollback: refused survivor returns, confirmed removal stays gone and active job remains');
    assert(c.store.getState().dismissedIds.includes('op-first') && !c.store.getState().dismissedIds.includes('second'),'manager-ui-clear-focus: confirmed removed details stay hidden even if feedback is stale; refused details remain available');
    let complete;const held=new Promise(resolve=>complete=resolve);chrome.runtime.sendMessage=async m=>{if(m.action==='DOWNLOADS_COMMAND'){await held;return {success:false};}throw Error('UNAVAILABLE');};
    const refusedClear=c.command('clearFinished');assert(c.store.getState().jobs.map(j=>j.id).join(',')==='active','manager-ui-clear-hide-second-attempt: survivors hide immediately on retry');complete();await refusedClear;
    assert(c.store.getState().jobs.some(j=>j.id==='second') && c.store.getState().error==='downloads.commandFailed','manager-ui-clear-read-failure: failed removal is restored even if subsequent list read fails');
    c.dispose();assert(!listeners.length,'manager-ui-5: closed pages remove subscriptions');
    await c.load();assert(!listeners.length,'manager-ui-6: disposed controller is inert');
  }

  console.log('\n--- 29. Full page: failures are acknowledged only when the History panel is displayed ---');
  {
    const mountFull = async (visible, over = {}) => {
      const state = { session: [rec({ filename: 'ok-before.jpg' }), unnamedFailure()], history: [], local: {}, ...over };
      const { chrome, calls } = makeChrome(state);
      const list = createFeedbackList({ chrome, FB }, { visible });
      const started = list.start();
      return { state, calls, list, started, seen: () => calls.messages.filter((m) => m === 'FEEDBACK_MARK_SEEN').length, rows: () => list.store.getState().records.length };
    };
    assert(/visible=\{section === "downloads" && !welcome\}/.test(read('ui/src/components/app/full-app.tsx')) && /forceMount/.test(read('ui/src/components/app/full-app.tsx')), '29a0: the full-page results list is told whether the History panel is displayed, and the panels stay mounted');

    // hidden panel: a pending response arrives while another section is displayed
    const gate = deferred();
    const q = await mountFull(false, { listGates: [gate.promise] });
    await settle();
    assert(q.calls.messages.includes('FEEDBACK_LIST') && q.seen() === 0, '29a: setup - the list request is pending while the History panel is hidden');
    gate.resolve();
    await q.started;
    await settle();
    assert(q.seen() === 0, '29b: a hidden History panel does not acknowledge the unread failure');
    assert(q.rows() === 2 && q.list.store.getState().unreadIds.length === 1, '29c: the results were still rendered (ready when the user opens History)');
    q.list.setVisible(true);
    await settle();
    assert(q.seen() === 1, '29d: opening History acknowledges the displayed failure exactly once');
    q.list.setVisible(false); q.list.setVisible(true);
    await settle();
    assert(q.seen() === 1, '29e: switching away and back does not acknowledge again');

    // switching into History while the response is still pending
    const gP = deferred();
    const pending = await mountFull(false, { listGates: [gP.promise] });
    pending.list.setVisible(true);
    await settle();
    assert(pending.seen() === 0, '29f: setup - History opened while the response is pending; nothing acknowledged yet');
    gP.resolve();
    await pending.started;
    await settle();
    assert(pending.seen() === 1 && pending.rows() === 2, '29g: the response arriving while History is displayed shows the results and acknowledges them once');

    // switching away during a pending response
    const gA = deferred();
    const away = await mountFull(true, { listGates: [gA.promise] });
    await settle();
    away.list.setVisible(false);
    gA.resolve();
    await away.started;
    await settle();
    assert(away.seen() === 0 && away.rows() === 2, '29i: switching away before the response arrives leaves the failure unacknowledged');
    away.list.setVisible(true);
    await settle();
    assert(away.seen() === 1, '29j: returning to History acknowledges it');

    // controls
    const control = await mountFull(true);
    await control.started;
    assert(control.seen() === 1 && control.rows() === 2, '29k: control - a displayed History panel acknowledges the displayed errors');
    const deep = createFeedbackList({ chrome: makeChrome({ session: [rec(), unnamedFailure()], history: [], local: {} }).chrome, FB }, { visible: true, focusId: 'op-ui-0001' });
    await deep.start();
    assert(deep.store.getState().focusId === 'op-ui-0001', '29l: an operation deep link keeps its focus id');
    const clean = await mountFull(false, { session: [rec({ filename: 'only-ok.jpg' })] });
    await clean.started;
    clean.list.setVisible(true);
    await settle();
    assert(clean.seen() === 0, '29m: with no unread failures nothing is ever acknowledged');

    // a failed acknowledgement is retried the next time History is displayed
    const flaky = await mountFull(false, { failMarkSeen: true });
    await flaky.started;
    flaky.list.setVisible(true);
    await settle();
    assert(flaky.seen() === 1 && /Не удалось загрузить результаты сохранения/.test(ru(flaky.list.store.getState().error)), '29n: a failed acknowledgement is reported');
    flaky.state.failMarkSeen = false;
    flaky.list.setVisible(false); flaky.list.setVisible(true);
    await settle();
    assert(flaky.seen() === 2 && flaky.list.store.getState().error === '', '29o: the pending acknowledgement is retried when History is shown again, then completes');
    flaky.list.setVisible(false); flaky.list.setVisible(true);
    await settle();
    assert(flaky.seen() === 2, '29p: and is not repeated afterwards');
    const disposed = await mountFull(true, { listGates: [(() => { const d = deferred(); setTimeout(d.resolve, 5); return d.promise; })()] });
    disposed.list.dispose();
    await disposed.started;
    await settle();
    assert(disposed.seen() === 0 && disposed.rows() === 0, '29q: a disposed list neither renders nor acknowledges');

    // clearing completed results
    const clr = await mountFull(true);
    await clr.started;
    clr.state.session.length = 0;
    await clr.list.clear();
    assert(clr.list.store.getState().records.length === 0 && clr.list.store.getState().unreadIds.length === 0 && clr.list.store.getState().focusId === '' && clr.list.store.getState().clearing === false, '29r: clearing empties the list and the unread markers');
    const bad = await mountFull(true);
    await bad.started;
    bad.state.failMessages = true;
    await bad.list.clear();
    assert(bad.list.store.getState().records.length === 2 && /Не удалось загрузить результаты сохранения/.test(ru(bad.list.store.getState().error)) && bad.list.store.getState().clearing === false, '29s: a failed clear keeps the list and says so');
    const broken = createFeedbackList({ chrome: makeChrome({ session: [], history: [], local: {}, failMessages: true }).chrome, FB }, {});
    await broken.start();
    assert(broken.store.getState().status === 'error' && /Не удалось загрузить результаты/.test(ru(broken.store.getState().error)), '29t: a messaging failure is shown as text, the page keeps working');
    const s2 = createStore({ n: 0 });
    let calls2 = 0;
    const un = s2.subscribe(() => { calls2++; });
    s2.setState({ n: 1 }); s2.setState((s) => ({ n: s.n + 1 })); un(); s2.setState({ n: 9 });
    assert(calls2 === 2 && s2.getState().n === 9, '29u: the observable store notifies subscribers until they unsubscribe');
  }

  // =================================================================================================
  console.log('\n--- 30. Design tokens: text contrast (WCAG 2.x) and motion ---');
  {
    const css = read('ui/src/index.css');
    const rootBlock = /:root\s*\{([^}]*)\}/.exec(css)[1];
    const tok = {};
    for (const m of rootBlock.matchAll(/--([a-z-]+):\s*(#[0-9a-fA-F]{6})\s*;/g)) tok[m[1]] = m[2];
    const lin = (c) => { const v = c / 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
    const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
    const lum = ([r, g, b]) => 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
    const contrast = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
    const over = (fg, alpha, bg) => fg.map((c, i) => Math.round(c * alpha + bg[i] * (1 - alpha)));
    const C = (a, b) => contrast(rgb(tok[a]), rgb(tok[b]));
    const body = [['foreground', 'background'], ['foreground', 'card'], ['foreground', 'popover'], ['foreground', 'accent'], ['foreground', 'muted'], ['card-foreground', 'card'], ['popover-foreground', 'popover'], ['secondary-foreground', 'secondary'], ['accent-foreground', 'accent']];
    assert(body.every(([a, b]) => C(a, b) >= 7), `30a: body text on every surface has contrast >= 7:1 (min ${Math.min(...body.map(([a, b]) => C(a, b))).toFixed(2)})`);
    const secondary = [['muted-foreground', 'background'], ['muted-foreground', 'card'], ['muted-foreground', 'muted'], ['muted-foreground', 'popover'], ['muted-foreground', 'accent']];
    assert(secondary.every(([a, b]) => C(a, b) >= 4.5), `30b: secondary text on every surface has contrast >= 4.5:1 (min ${Math.min(...secondary.map(([a, b]) => C(a, b))).toFixed(2)})`);
    assert(C('loop-text','card') >= 4.5,'ui35-loop-blue: GIF label has accessible text contrast');
    assert(C('primary-foreground', 'primary') >= 4.5, `30c: button text on the primary colour has contrast >= 4.5:1 (${C('primary-foreground', 'primary').toFixed(2)})`);
    const status = ['danger', 'success', 'warning', 'ring'];
    const surfaces = ['background', 'card', 'popover'];
    assert(status.every((s) => surfaces.every((b) => C(s, b) >= 4.5)), '30d: status text and link colours (danger, success, warning, link) have contrast >= 4.5:1 on every surface');
    assert(contrast([255, 255, 255], over(rgb(tok.destructive), 0.6, rgb(tok.card))) >= 4.5 && C('primary-foreground', 'destructive') >= 4.5, '30e: white text on the destructive badge/button (also at 60% opacity over a card) has contrast >= 4.5:1');
    assert(C('border', 'background') >= 1.3 && C('ring', 'background') >= 3, `30f: borders are visible and the focus ring has contrast >= 3:1 against the page (${C('ring', 'background').toFixed(2)})`);
    for (const theme of ['dark', 'light', 'sakura']) {
      const palette = { ...tok };
      const block = new RegExp(':root\\[data-theme="' + theme + '"\\]\\s*\\{([^}]*)\\}').exec(css)[1];
      for (const m of block.matchAll(/--([a-z-]+):\s*(#[0-9a-fA-F]{6})\s*;/g)) palette[m[1]] = m[2];
      const ratio = (a, b) => contrast(rgb(palette[a]), rgb(palette[b]));
      assert(['card','surface-from','surface-to'].filter(k=>palette[k]).every(k=>ratio('loop-text',k)>=4.5),`ui35-loop-${theme}: GIF label retains at least4.5:1 contrast across its surfaces`);
      assert(body.every(([a,b]) => ratio(a,b) >= 7) && secondary.every(([a,b]) => ratio(a,b) >= 4.5), `theme9-${theme}: body and secondary text retain accessible contrast on every surface`);
      assert(status.every(s => surfaces.every(b => ratio(s,b) >= 4.5)) && ratio('primary-foreground','primary') >= 4.5 && ratio('ring','background') >= 3,
        `theme10-${theme}: status text, links, primary buttons and keyboard focus retain contrast`);
      assert(['primary-from','primary-to'].every(k=>ratio('primary-foreground',k)>=4.5),'theme-gradient: small button labels retain contrast at both ends');
    }
    assert(/--danger/.test(css) && !/text-red-|text-destructive/.test(['quick-app', 'full-app', 'result-row', 'result-details', 'stats-card', 'settings-panels', 'statistics-panel', 'downloads-panel', 'debug-panel', 'about-panel'].map((n) => read(`ui/src/components/app/${n}.tsx`)).join('\n') + read('ui/src/components/ui/alert.tsx')), '30g: error text uses the checked danger colour, not the darker destructive fill');
    assert(!/text-(?:amber|emerald)-/.test(read('ui/src/components/app/debug-panel.tsx')) && !/text-foreground\/60/.test(read('ui/src/components/ui/tabs.tsx')), 'theme11: Debug status and inactive tab text use checked semantic theme colours');
    assert(/@scope [^\n]*data-motion="reduced"[^\n]*\{\s*\*,[\s\S]*?animation: none !important;\s*transition: none !important/.test(css) && /@custom-variant motion-reduce.*data-motion="reduced"/.test(css) && !/animate-|transition-/.test(read('ui/src/components/ui/tooltip.tsx')), '30h: reduced-motion rules cover animated controls; the tooltip has no motion');
    const motionBlocks = [...css.matchAll(/^@scope [^\n]*data-motion="full"[^\n]*\{\r?\n[\s\S]*?\r?\n\}/gm)].map(match=>match[0]);
    const motionOn = motionBlocks.join('\n'), motionOff = motionBlocks.reduce((text,block)=>text.replace(block,''),css), buttonSrc = read('ui/src/components/ui/button.tsx');
    assert(!/transition-all/.test(buttonSrc) && /transition-\[[^\]]*box-shadow[^\]]*opacity[^\]]*\]/.test(buttonSrc) && !/transition-\[[^\]]*filter/.test(buttonSrc), '30j: the shared Button names paint-safe properties and avoids filter transitions');
    assert(/::before\s*\{[^}]*pointer-events:\s*none/.test(motionOn) && /@media \(hover: hover\) and \(pointer: fine\) \{\s*:is\([^{]*::before\s*\{\s*opacity:/.test(motionOn) && !/\[data-variant\]\[data-size\][^{]*::before\s*\{[^}]*(?:content|opacity)/.test(motionOff) && /forced-colors: active\) \{[^}]*::before[^}]*display:\s*none/.test(css), '30k: the control response layer is decorative and pointer-transparent, hover-only, absent under reduced motion and hidden in forced colours');
    assert(!/medialatch-popup-(?:in|edge)/.test(css) && !/\[data-popup="full"\]:has\(/.test(css) && !/\[data-slot="saving"\]:has\(/.test(css) && /\[data-popup="full"\]\[data-tablist-input="keyboard"\][^{]*\{\s*animation:\s*none/.test(motionOn), '30l: the toolbar popup has no arrival animation; keyboard navigation latches section/icon entry suppression on the root without :has()');
    assert(/color-scheme:\s*dark/.test(css) && /@custom-variant dark/.test(css) && /<html lang="en" class="dark" data-theme="obsidian">/.test(read('ui/popup.html')) && /<html lang="en" class="dark" data-theme="obsidian" data-quick-document>/.test(read('ui/quick.html')) && /documentElement\.lang = value\.lang/.test(read('ui/src/hooks/use-i18n.tsx')), '30i: both pages initially use Obsidian; the static lang is replaced at runtime by the interface language');
    assert(
      /:root\[data-theme="light"\]\s*:is\([^)]*\[data-output-kind="author"\]/.test(css) &&
      /\[data-theme="light"\]\)\s*:is\([^)]*\.ml-post-timing-menu/.test(css) &&
      /:root\[data-theme="light"\]\s*\.ml-about-route-card\[data-route="telegram"\]/.test(css) &&
      /:root\[data-theme="light"\]\s*\[data-slot="about-link"\]\[data-brand="boosty"\]/.test(css) &&
      /:root\[data-theme="light"\]\s*\[data-state-check\]\s*\{\s*color:\s*#ffffff/.test(css) &&
      /data-slot="name-services-toggle"[^>]*whitespace-normal/.test(read('ui/src/components/app/settings-panels.tsx')),
      'theme-light-audit: Light author crumbs, floating menus, about icons, state checkmark, and wrapping name-services toggle stay readable and contained',
    );
  }

  // =================================================================================================
  console.log('\n--- 31. UX-06: results and history refresh while the page stays open (storage events, no polling) ---');
  {
    const keys = await core('keys.js');
    const emit = (state, changes, area = 'session') => { for (const cb of (state.changeListeners || []).slice()) cb(changes, area); };
    const FEED = { [keys.FEEDBACK_KEY]: { newValue: {} } };
    const mount = async (over = {}, options = {}) => {
      const state = { session: [rec({ filename: 'first.jpg' })], history: [], local: { historyEnabled: true }, ...over };
      const made = makeChrome(state);
      const list = createFeedbackList({ chrome: made.chrome, FB }, { limit: 5, ...options });
      await list.start();
      return { state, ...made, list, rows: () => list.store.getState().records, count: (a) => made.calls.messages.filter((m) => m === a).length };
    };

    // the keys are the persistence keys of the tracker and of the history store
    const trackerLib = (() => { const sb = { URL, console }; vm.createContext(sb); vm.runInContext(read('lib/feedback.js'), sb); vm.runInContext(read('worker/feedback_tracker.js'), sb); return sb; })();
    assert(keys.FEEDBACK_KEY === trackerLib.ImageSaverFeedbackTracker.STORAGE_KEY && read('worker/download_jobs.js').includes(`(await chrome.storage.local.get('${keys.HISTORY_ENABLED_KEY}')).${keys.HISTORY_ENABLED_KEY} === true`), '31a: the watched keys are the tracker persistence key and the recording preference the worker reads');

    // a new result, a transition, a failure and a cancellation appear without reopening
    const a = await mount();
    assert(a.rows().length === 1 && a.count('FEEDBACK_LIST') === 1 && (a.state.changeListeners || []).length === 1, '31b: one list request and exactly one storage subscription after the page started');
    a.state.session.push(rec({ state: 'saving', filename: 'second.jpg', filenameKind: 'intended', output: {} }));
    emit(a.state, FEED);
    await settle();
    assert(a.rows().length === 2 && a.rows()[0].filename === 'second.jpg' && a.rows()[0].state === 'saving' && a.count('FEEDBACK_LIST') === 2, '31c: a new in-progress result appears when the tracker storage changes');
    a.state.session[a.state.session.length - 1] = { ...a.state.session[a.state.session.length - 1], state: 'complete', updatedAt: Date.now() };
    emit(a.state, FEED);
    await settle();
    assert(a.rows()[0].state === 'complete' && a.count('FEEDBACK_LIST') === 3, '31d: the completion updates the same result in place');
    a.state.session.push(unnamedFailure());
    emit(a.state, FEED);
    await settle();
    const failedId = a.rows()[0].id;
    assert(a.rows()[0].state === 'failed' && a.list.store.getState().unreadIds.includes(failedId) && a.count('FEEDBACK_MARK_SEEN') === 1, '31e: a failure appears marked as new and, the list being visible, is acknowledged once');
    const failedIndex = a.state.session.length - 1;
    a.state.session[failedIndex] = { ...a.state.session[failedIndex], seen: true };
    emit(a.state, FEED);
    await settle();
    assert(a.count('FEEDBACK_MARK_SEEN') === 1 && a.list.store.getState().unreadIds.includes(failedId), '31f: the refresh caused by the acknowledgement does not acknowledge again and keeps the "new" mark of this session');
    a.state.session.push(rec({ state: 'cancelled', filename: 'cancelled.jpg', output: {}, failure: failure('save', 'cancelled') }));
    emit(a.state, FEED);
    await settle();
    assert(a.rows()[0].state === 'cancelled' && a.rows().length === 4, '31g: a cancellation appears');
    a.state.session.length = 0;
    emit(a.state, FEED);
    await settle();
    assert(a.rows().length === 0 && a.list.store.getState().status === 'ready' && a.list.store.getState().unreadIds.length === 0, '31h: a clear elsewhere empties the open list and its marks');

    // other changes are ignored
    const n0 = a.count('FEEDBACK_LIST');
    emit(a.state, { imageSaverHistoryV1: {} }, 'local');
    emit(a.state, { notifySuccess: { newValue: false } }, 'local');
    emit(a.state, FEED, 'sync');
    emit(a.state, FEED, 'managed');
    emit(a.state, null);
    await settle();
    assert(a.count('FEEDBACK_LIST') === n0, '31i: another key, the history key, other storage areas and malformed events do not refresh the results');
    a.state.session.push(rec({ filename: 'local-fallback.jpg' }));
    emit(a.state, FEED, 'local');
    await settle();
    assert(a.rows().length === 1 && a.count('FEEDBACK_LIST') === n0 + 1, '31j: the tracker\'s local-storage fallback is watched too');

    // a hidden list renders but does not acknowledge; showing it does
    const hidden = await mount({ session: [rec()] }, { visible: false });
    hidden.state.session.push(unnamedFailure());
    emit(hidden.state, FEED);
    await settle();
    assert(hidden.rows().length === 2 && hidden.count('FEEDBACK_MARK_SEEN') === 0, '31k: a failure that arrives while the panel is hidden is shown and stays unacknowledged');
    hidden.list.setVisible(true);
    await settle();
    assert(hidden.count('FEEDBACK_MARK_SEEN') === 1, '31l: showing the panel acknowledges it once');

    // coalescing: never two requests at once, the newest answer wins
    const g0 = deferred();
    const g1 = deferred();
    const cState = { session: [rec({ filename: 'c-0.jpg' })], history: [], local: {}, listGates: [g0.promise, g1.promise] };
    const cMade = makeChrome(cState);
    let inFlight = 0;
    let peak = 0;
    const baseSend = cMade.chrome.runtime.sendMessage;
    cMade.chrome.runtime.sendMessage = async (m) => {
      if (m.action !== 'FEEDBACK_LIST') return baseSend(m);
      inFlight++; peak = Math.max(peak, inFlight);
      try { return await baseSend(m); } finally { inFlight--; }
    };
    const cList = createFeedbackList({ chrome: cMade.chrome, FB }, { limit: 5 });
    const started = cList.start();
    await settle();
    for (let i = 0; i < 5; i++) emit(cState, FEED); // five changes while the first request is pending
    cState.session.push(rec({ filename: 'c-1.jpg' }));
    g0.resolve();
    await settle();
    for (let i = 0; i < 3; i++) emit(cState, FEED); // three more while the second one is pending
    cState.session.push(rec({ filename: 'c-2.jpg' }));
    g1.resolve();
    await started;
    await settle();
    const reqC = cMade.calls.messages.filter((m) => m === 'FEEDBACK_LIST').length;
    assert(peak === 1 && reqC === 3 && cList.store.getState().records[0].filename === 'c-2.jpg', `31m: eight changes during two requests make ${reqC} requests in total, never two at once, and the newest answer is shown`);
    cList.dispose();

    // subscriptions: one per controller, removed on dispose, nothing after
    const sState = { session: [rec()], history: [], local: {} };
    const sMade = makeChrome(sState);
    const l1 = createFeedbackList({ chrome: sMade.chrome, FB }, { limit: 5 });
    await l1.start();
    await l1.start();
    assert((sState.changeListeners || []).length === 1, '31n: starting a controller twice does not add a second subscription');
    const l2 = createFeedbackList({ chrome: sMade.chrome, FB }, { limit: 5 });
    await l2.start();
    assert((sState.changeListeners || []).length === 2, '31o: two lists on two pages hold one subscription each');
    l1.dispose();
    assert((sState.changeListeners || []).length === 1, '31p: dispose removes the subscription');
    const before = sMade.calls.messages.length;
    sState.session.push(rec());
    emit(sState, FEED);
    await settle();
    assert(sMade.calls.messages.length === before + 1 && l2.store.getState().records.length === 2 && l1.store.getState().records.length === 1, '31q: only the living list is refreshed; the disposed one neither requests nor renders');
    l2.dispose();
    assert((sState.changeListeners || []).length === 0, '31r: no subscription is left');

    // a request in flight when the page goes away, and a superseded mount
    const gd = deferred();
    const dState = { session: [rec()], history: [], local: {}, listGates: [] };
    const dMade = makeChrome(dState);
    const dList = createFeedbackList({ chrome: dMade.chrome, FB }, { limit: 5 });
    await dList.start();
    dState.listGates.push(gd.promise);
    dState.session.push(unnamedFailure());
    emit(dState, FEED);
    await settle();
    dList.dispose();
    gd.resolve();
    await settle();
    assert(dList.store.getState().records.length === 1 && !dMade.calls.messages.includes('FEEDBACK_MARK_SEEN'), '31s: an answer that arrives after dispose is not rendered and acknowledges nothing');
    let activeNow = true;
    const eState = { session: [rec()], history: [], local: {} };
    const eMade = makeChrome(eState);
    const eList = createFeedbackList({ chrome: eMade.chrome, FB }, { limit: 5, isActive: () => activeNow });
    await eList.start();
    activeNow = false;
    eState.session.push(unnamedFailure());
    emit(eState, FEED);
    await settle();
    assert(eList.store.getState().records.length === 1 && !eMade.calls.messages.includes('FEEDBACK_MARK_SEEN'), '31t: a superseded mount neither renders a refresh nor acknowledges it');
    eList.dispose();

    // failing refreshes keep the page working
    const f = await mount();
    f.state.failMessages = true;
    emit(f.state, FEED);
    await settle();
    assert(f.rows().length === 1 && /Не удалось загрузить результаты/.test(ru(f.list.store.getState().error)) && f.list.store.getState().status === 'ready', '31u: a failed refresh keeps the shown list and says so');
    f.state.failMessages = false;
    f.state.session.push(rec({ filename: 'after-failure.jpg' }));
    emit(f.state, FEED);
    await settle();
    assert(f.rows().length === 2 && f.list.store.getState().error === '', '31v: the next successful refresh recovers');
    const earlyState = { session: [rec({ filename: 'late.jpg' })], history: [], local: {}, failMessages: true };
    const earlyMade = makeChrome(earlyState);
    const eList2 = createFeedbackList({ chrome: earlyMade.chrome, FB }, { limit: 5 });
    await eList2.start();
    assert(eList2.store.getState().status === 'error' && eList2.store.getState().records.length === 0, '31w: when the first load fails the page shows the error and no list');
    earlyState.failMessages = false;
    emit(earlyState, FEED);
    await settle();
    assert(eList2.store.getState().status === 'ready' && eList2.store.getState().records.length === 1 && eList2.store.getState().error === '', '31wa: the next change recovers the list without reopening the page');
    eList2.dispose();

    // the statistics page follows a recording change made elsewhere and removes its one subscription
    const hState = { session: [], history: [], local: { historyEnabled: true } };
    const hist = createStatistics({ chrome: makeChrome(hState).chrome });
    await hist.ready;
    assert(hist.store.getState().enabled === true && (hState.changeListeners || []).length === 1, '31x: the statistics page starts with one subscription');
    emit(hState, { historyEnabled: { newValue: false, oldValue: true } }, 'local');
    assert(hist.store.getState().enabled === false, '31za: switching recording elsewhere updates the switch');
    hist.dispose();
    assert((hState.changeListeners || []).length === 0, '31zc: the statistics page removes its subscription');

    // no polling anywhere in the refresh code
    const refreshSrc = ['feedbackList.js', 'statistics.js', 'keys.js'].map((n) => read(`ui/src/core/${n}`).replace(/\/\/.*$/gm, '')).join('\n');
    assert(!/setInterval|setTimeout|requestAnimationFrame|MutationObserver|IntersectionObserver/.test(refreshSrc), '31zd: no timer, animation frame or observer in the refresh code: events only');
  }

  // ---------------------------------------------------------------------------------------------------
  // 32. Regressions: settings lifecycle, path limits, failure inspectability, stats honest counting, nav fallbacks
  // ---------------------------------------------------------------------------------------------------
  console.log('\n--- 32. Regressions: settings lifecycle, path limits, failure inspectability, stats honest counting, nav fallbacks ---');
  {
    // 32a: createSettings.dispose() clears statusTimer and suppresses post-dispose state modifications
    let timerCleared = false;
    let scheduledCb = null;
    const fakeSetTimeout = (cb, ms) => { scheduledCb = cb; return 999; };
    const fakeClearTimeout = (id) => { if (id === 999) timerCleared = true; };
    const setDeps = {
      chrome: makeChrome({ local: {} }).chrome,
      FolderPath,
      setTimeout: fakeSetTimeout,
      clearTimeout: fakeClearTimeout
    };
    const sCtrl = createSettings(setDeps);
    await sCtrl.load();
    await sCtrl.save();
    assert(scheduledCb !== null, '32a: showMessage scheduled status auto-clear timer');
    sCtrl.dispose();
    assert(timerCleared, '32b: dispose immediately cleared status auto-clear timer');
    scheduledCb();
    assert(sCtrl.store.getState().status.message !== '', '32c: post-disposal timer callback leaves state untouched');

    // 32d: Subfolder path sanitization edge case: whitespace/slashes only -> root: '', changed: true
    const sState = { local: {} };
    const sMade = makeChrome(sState);
    const sEdge = createSettings({ chrome: sMade.chrome, FolderPath });
    await sEdge.load();
    sEdge.setField('subfolder', '   ///   ');
    const saveRes = await sEdge.save();
    assert(saveRes === true, '32d: saving whitespace/slashes root succeeds');
    assert(sState.local.subfolder === '', '32e: root normalized to empty string');
    assert(
      ru(sEdge.store.getState().status.message).includes('Подпапка сброшена; файлы сохраняются в папку назначения'),
      '32f: status says the cleared subfolder uses the chosen destination'
    );

    // 32g: Path limit rejections: excessive depth (>8) and excessive length (>120) fail closed without writing storage
    sEdge.setField('subfolder', '1/2/3/4/5/6/7/8/9/10/11');
    assert(sEdge.preview().error === true, '32g: preview flags 9-folder depth as error');
    assert(
      sEdge.preview().text.includes('Слишком много вложенных папок'),
      '32h: preview explains depth limit'
    );
    const writeCallsBefore = sMade.calls.localSets.length;
    const saveDepthFail = await sEdge.save();
    assert(saveDepthFail === false, '32i: saving excessive depth rejected');
    assert(sMade.calls.localSets.length === writeCallsBefore, '32j: storage.local.set not called when depth rejected');

    sEdge.setField('subfolder', 'Фото/' + '漢'.repeat(80));
    assert(sEdge.preview().error === true && sEdge.preview().text.includes('Имя одной из папок слишком длинное') && sEdge.preview('en').text.includes('One folder name is too long'),
      '32k0: a folder name over the per-name byte budget is explained in Russian and English, not as a character count');
    sEdge.setField('subfolder', 'a'.repeat(121));
    assert(sEdge.preview().error === true, '32k: preview flags >120 chars as error');
    assert(
      sEdge.preview().text.includes('Слишком длинный путь'),
      '32l: preview explains length limit'
    );
    const saveLenFail = await sEdge.save();
    assert(saveLenFail === false, '32m: saving excessive length rejected');
    assert(sMade.calls.localSets.length === writeCallsBefore, '32n: storage.local.set not called when length rejected');

    // 32o: Preview path generation with empty root across organization modes
    sEdge.setField('subfolder', '');
    sEdge.setField('folderOrganizationMode', 'single');
    assert(sEdge.preview().text === 'Загрузки/photo.jpg', '32o: empty subfolder in single mode shows Загрузки/photo.jpg');
    sEdge.setField('folderOrganizationMode', 'by_site_and_type');
    assert(sEdge.preview().text === 'Загрузки/x/Image/photo.jpg', '32p: empty subfolder in by_site_and_type mode shows Загрузки/x/Image/photo.jpg');

    // 32q: setNotifySuccess recovery from storage errors
    const notifyState = { local: {}, failSet: true };
    const notifyMade = makeChrome(notifyState);
    const notifyCtrl = createSettings({ chrome: notifyMade.chrome, FolderPath });
    await notifyCtrl.load();
    await notifyCtrl.setNotifySuccess(false);
    assert(notifyCtrl.store.getState().notify.checked === true, '32q: failed notify toggle reverts checkbox state');
    assert(
      ru(notifyCtrl.store.getState().notify.error).includes('Не удалось сохранить настройку'),
      '32r: failed notify toggle shows Russian error message'
    );
    notifyState.failSet = false;
    await notifyCtrl.setNotifySuccess(false);
    assert(notifyCtrl.store.getState().notify.checked === false, '32s: subsequent successful notify toggle updates state');
    assert(notifyCtrl.store.getState().notify.error === '', '32t: subsequent success clears error message');

    // 32u (NOTIFY-SYNC-01): two settings pages share notifySuccess. An external write updates the other page, becomes its rollback value
    // for a later failed write and outdates an older pending read; a disposed page stops listening.
    {
      const shared = { local: { notifySuccess: true } };
      const madeShared = makeChrome(shared);
      const pageA = createSettings({ chrome: madeShared.chrome, FolderPath }), pageB = createSettings({ chrome: madeShared.chrome, FolderPath });
      await pageA.load(); await pageB.load();
      await pageA.setNotifySuccess(false);
      assert(pageB.store.getState().notify.checked === false, '32u1: a choice in one page is shown in the other page');
      shared.failSet = true; await pageB.setNotifySuccess(true); shared.failSet = false;
      assert(pageB.store.getState().notify.checked === false && pageB.store.getState().notify.error, '32u2: a failed write reverts to the value the other page stored, with its error');
      let release; shared.getGate = new Promise((r) => { release = r; });
      const reload = pageB.load(); await new Promise((r) => setTimeout(r, 5));
      shared.getGate = null; await pageA.setNotifySuccess(true); release(); await reload;
      assert(pageB.store.getState().notify.checked === true, '32u3: a read that started before an external change does not override it');
      pageB.dispose(); const listeners = (shared.changeListeners || []).length;
      await pageA.setNotifySuccess(false);
      assert(pageB.store.getState().notify.checked === true && listeners === 1, '32u4: a disposed page unsubscribes and stops changing');
      pageA.dispose();
    }

    // PROJECT-AUDIT-20261019 (packet C): two settings tabs share one storage; a save writes only what its page changed.
    {
      const shared = { session: [], history: [], local: { subfolder: 'SavedImages', saveDirectoryId: 'directory-old' } };
      const handles = new Map([['directory-old', { name: 'Old', queryPermission: async () => 'granted', isSameEntry: async () => false }], ['directory-new', { name: 'New', queryPermission: async () => 'granted', isSameEntry: async () => false }]]);
      const open = () => createSettings({ chrome: makeChrome(shared).chrome, FolderPath, setTimeout: () => 0, clearTimeout() {}, directory: { get: async (id) => handles.get(id), set: async (id, h) => handles.set(id, h) } });
      const tabA = open(), tabB = open(); await tabA.load(); await tabB.load();
      tabA.setField('subfolder', 'NewDestination'); tabA.setField('saveDirectoryId', 'directory-new'); assert(await tabA.save(), '32pa1: the first tab saves its new destination');
      tabB.setField('xShareHost', 'x.com'); assert(await tabB.save(), '32pa2: the stale tab saves an unrelated preview host');
      assert(shared.local.subfolder === 'NewDestination' && shared.local.saveDirectoryId === 'directory-new' && shared.local.xShareHost === 'x.com', '32pa3: the stale tab did not put back the other tab\'s subfolder or folder');
      // its own unsaved edits stay drafts and are written when it saves them
      tabB.setField('subfolder', 'MineB'); assert(tabB.store.getState().dirty && tabB.store.getState().subfolder === 'MineB', '32pa4: a local draft survives');
      assert(await tabB.save() && shared.local.subfolder === 'MineB' && shared.local.saveDirectoryId === 'directory-new', '32pa5: only the field this tab edited is written; the other tab\'s folder stays');
    }
    // the saved folder cannot be read: preferences are loaded, the warning is directory-specific and every recovery action stays usable
    {
      const handle = { name: 'Picked', queryPermission: async () => 'granted', isSameEntry: async () => false };
      let phase = 'reject', pick = 'ok';
      const chosen = async () => { if (pick === 'cancel') throw Object.assign(new Error(), { name: 'AbortError' }); if (pick === 'fail') throw new Error('PICKER'); return handle; };
      const dir = { get: async () => { if (phase === 'reject') throw new Error('IDB_UNREADABLE'); return phase === 'denied' ? { name: 'Saved', queryPermission: async () => 'denied' } : undefined; }, set: async () => {} };
      for (const kind of ['reject', 'denied', 'missing']) {
        phase = kind === 'missing' ? 'missing' : kind;
        const state = { session: [], history: [], local: { subfolder: 'Kept', saveDirectoryId: 'directory-gone', xShareHost: 'x.com' } };
        const ctl = createSettings({ chrome: makeChrome(state).chrome, FolderPath, setTimeout: () => 0, clearTimeout() {}, directory: dir, chooseDirectory: chosen, id: () => 'fresh' });
        await ctl.load(); const st = () => ctl.store.getState();
        assert(st().loaded && st().subfolder === 'Kept' && st().xShareHost === 'x.com' && st().directoryError === 'saving.directoryAccess' && st().saveDirectoryId === 'directory-gone', `32pd1 ${kind}: valid preferences load; only the folder warns`);
        pick = 'cancel'; assert(!await ctl.pickDirectory() && st().directoryError === 'saving.directoryAccess' && st().saveDirectoryId === 'directory-gone' && !st().picking, `32pd2 ${kind}: cancelling the picker keeps the still-valid access warning and the saved folder`);
        pick = 'fail'; await ctl.pickDirectory(); assert(st().directoryError === 'saving.directoryPickFailed', `32pd3 ${kind}: a real picker failure says so`);
        pick = 'ok'; assert(await ctl.pickDirectory() && st().saveDirectoryId === 'directory-fresh' && st().directoryError === '' && st().dirty, `32pd4 ${kind}: choosing another folder works and ends the warning`);
        ctl.setField('xShareHost', 'fixupx.com'); assert(await ctl.save() && state.local.saveDirectoryId === 'directory-fresh' && state.local.xShareHost === 'fixupx.com', `32pd5 ${kind}: Save works with the new folder`);
        const reset = createSettings({ chrome: makeChrome({ session: [], history: [], local: { saveDirectoryId: 'directory-gone' } }).chrome, FolderPath, setTimeout: () => 0, clearTimeout() {}, directory: dir });
        await reset.load(); reset.resetDirectory(); assert(reset.store.getState().directoryError === '' && reset.store.getState().saveDirectoryId === '' && reset.store.getState().dirty, `32pd6 ${kind}: falling back to Downloads is available`);
      }
    }
    // an old notification read or write completion never overrides a newer choice; a failed newest write returns to what storage holds
    {
      let release; const gate = new Promise((r) => { release = r; }), state = { session: [], history: [], local: {} }, made1 = makeChrome(state), realGet = made1.chrome.storage.local.get;
      let reads = 0; made1.chrome.storage.local.get = async (d) => { const answer = await realGet(d); if (++reads === 2) await gate; return answer; }; // the notification read: its answer is fixed now, delivered late
      const ctl = createSettings({ chrome: made1.chrome, FolderPath, setTimeout: () => 0, clearTimeout() {} });
      const loading = ctl.load(); await new Promise((r) => setTimeout(r, 10)); await ctl.setNotifySuccess(false); release(); await loading;
      assert(ctl.store.getState().notify.checked === false && ctl.store.getState().notify.error === '' && state.local.notifySuccess === false, '32pn1: a read that finished after the user\'s choice does not put the old value back');
      for (const outcomes of [[true, true], [true, false], [false, false], [false, true]]) {
        const state2 = { session: [], history: [], local: { notifySuccess: true } }, made = makeChrome(state2), gates = [];
        const realSet = made.chrome.storage.local.set;
        made.chrome.storage.local.set = (v) => new Promise((resolve, reject) => gates.push({ value: v.notifySuccess, done: false, finish() { this.done = true; if (outcomes[this.value ? 1 : 0]) realSet(v).then(resolve, reject); else reject(new Error('QUOTA')); } }));
        const c2 = createSettings({ chrome: made.chrome, FolderPath, setTimeout: () => 0, clearTimeout() {} }); await c2.load();
        const first = c2.setNotifySuccess(false), second = c2.setNotifySuccess(true);
        // An adversarial storage backend completes the newest pending write first whenever writes overlap.
        for (let n = 0; n < 2; n++) { await tick(); gates.filter(g => !g.done).at(-1).finish(); await tick(); }
        await Promise.all([first, second]);
        const expected = outcomes[1] || !outcomes[0];
        assert(state2.local.notifySuccess === expected && c2.store.getState().notify.checked === expected, `32pn2 ${outcomes}: the final checkbox and stored preference agree with the newest successful choice`);
        assert(c2.store.getState().notify.error === (outcomes[1] ? '' : 'notify.error.save'), `32pn3 ${outcomes}: only the newest choice's failure is shown`);
        const reopened = createSettings({ chrome: made.chrome, FolderPath, setTimeout: () => 0, clearTimeout() {} }); await reopened.load();
        assert(reopened.store.getState().notify.checked === expected, `32pn4 ${outcomes}: reopening reads the same settled preference`);
      }
      const slowState = { session: [], history: [], local: { notifySuccess: true } }, slow = makeChrome(slowState), initialRead = deferred(), write = deferred();
      const get0 = slow.chrome.storage.local.get, set0 = slow.chrome.storage.local.set;
      let firstRead = true;
      slow.chrome.storage.local.get = async d => { const answer = await get0(d); if (firstRead) { firstRead = false; await initialRead.promise; } return answer; };
      slow.chrome.storage.local.set = async v => { await write.promise; await set0(v); };
      const early = createSettings({ chrome: slow.chrome, FolderPath, setTimeout: () => 0, clearTimeout() {} });
      const earlyLoad = early.load(); await tick(); const choice = early.setNotifySuccess(false); initialRead.resolve(); await earlyLoad;
      assert(early.store.getState().notify.checked === false, '32pn5: a choice during the first settings read stays visible while its write is pending');
      write.resolve(); await choice;
      assert(slowState.local.notifySuccess === false && early.store.getState().notify.checked === false, '32pn6: the pending choice is persisted after loading');
    }

    // 32u: Disallowed share host normalization on load and save
    const hostState = {
      local: {
        xShareHost: 'evil-x.com',
        igShareHost: 'bad-instagram.com',
        ttShareHost: 'malicious-tiktok.com',
        youtubeShareHost: 'attacker-youtube.com'
      }
    };
    const hostMade = makeChrome(hostState);
    const hostCtrl = createSettings({ chrome: hostMade.chrome, FolderPath });
    await hostCtrl.load();
    assert(hostCtrl.store.getState().xShareHost === 'fixupx.com', '32u: load normalizes invalid xShareHost to default');
    assert(hostCtrl.store.getState().igShareHost === 'oginstagram.com', '32v: load normalizes invalid igShareHost to default');
    assert(hostCtrl.store.getState().ttShareHost === 'tnktok.com', '32w: load normalizes invalid ttShareHost to default');
    assert(hostCtrl.store.getState().youtubeShareHost === 'koutube.com', '32x: load normalizes invalid youtubeShareHost to default');

    hostCtrl.setField('youtubeShareHost', 'hacker.org');
    await hostCtrl.save();
    assert(hostState.local.youtubeShareHost === 'koutube.com', '32y: save sanitizes unapproved youtube share host to default');

    // 32z: Inspectable failure details across stages (download error, convert error code)
    const downloadFailRec = rec({
      state: 'failed',
      site: 'youtube.com',
      filename: 'short.mp4',
      failure: failure('download', 'download_interrupted', { downloadError: 'SERVER_BAD_CONTENT' })
    });
    assert(present.hasReport(downloadFailRec) === true, '32z: failed record offers bug report');
    const dlReport = present.buildReportText(FB, downloadFailRec, 'User note', { version: '2.0.0', browser: 'Chromium' });
    assert(dlReport.includes('SERVER_BAD_CONTENT'), '32za: report text preserves specific downloadError code');
    assert(dlReport.includes('download_interrupted'), '32zb: report text preserves failure category');

    const convertFailRec = rec({
      state: 'failed',
      site: 'reddit.com',
      failure: failure('convert', 'conversion_failed', { code: 'FFMPEG_TIMEOUT' })
    });
    const convReport = present.buildReportText(FB, convertFailRec, '', { version: '2.0.0', browser: 'Chromium' });
    assert(convReport.includes('FFMPEG_TIMEOUT'), '32zc: report text preserves conversion failure code');

    // 32zd: hasReport rejects complete and cancelled records
    const completeRec = rec({ state: 'complete' });
    const cancelledRec = rec({ state: 'cancelled' });
    assert(present.hasReport(completeRec) === false, '32zd: complete record has no bug report');
    assert(present.hasReport(cancelledRec) === false, '32ze: cancelled record has no bug report');

    // 32zf: Honest stats counting with zero sizeBytes, estimated sizes, and missing sizes
    const zeroSizeRec = rec({
      state: 'complete',
      output: { type: 'pic', ext: '.jpg', evidence: 'verified_mime', sizeBytes: 0, sizeKind: 'measured' }
    });
    const estSizeRec = rec({
      state: 'complete',
      output: { type: 'pic', ext: '.jpg', evidence: 'verified_mime', sizeBytes: 50000, sizeKind: 'estimated' }
    });
    const missingSizeRec = rec({
      state: 'complete',
      output: { type: 'pic', ext: '.jpg', evidence: 'verified_mime', sizeBytes: null, sizeKind: 'none' }
    });
    const statsMixed = FB.computeStats([zeroSizeRec, estSizeRec, missingSizeRec]);
    assert(statsMixed.total === 3, '32zf: stats total is 3');
    assert(statsMixed.success === 3, '32zg: stats success count is 3');
    assert(statsMixed.size.measuredCount === 1, '32zh: exactly 1 measured size (zero size included)');
    assert(statsMixed.size.knownBytes === 0, '32zi: knownBytes is 0');
    assert(statsMixed.size.estimatedCount === 1, '32zj: exactly 1 estimated size');
    assert(statsMixed.size.missingCount === 1, '32zk: exactly 1 missing size');

    const mixedView = present.statsView(FB, [zeroSizeRec, estSizeRec, missingSizeRec], 'ok', true);
    assert(mixedView.sizeText.includes('не менее 0\u00a0Б'), '32zl: statsView formats zero measured size truthfully');
    assert(mixedView.sizeText.includes('оценки по заголовкам (1) не суммируются'), '32zm: statsView notes estimated exclusion');
    assert(mixedView.sizeText.includes('размер неизвестен у 1'), '32zn: statsView notes missing count');

    // 32zo: All successful saves missing size -> sizeText is 'неизвестен'
    const missingOnlyView = present.statsView(FB, [missingSizeRec], 'ok', true);
    assert(missingOnlyView.sizeText.includes('неизвестен'), '32zo: missing sizes only reports unknown summary size');

    // 32zp: Navigation deep link resolution and parameter precedence
    assert(
      nav.sectionFromLocation({ search: '?op=op-999&section=saving', hash: '#embed' }) === 'downloads',
      '32zp: ?op= query overrides ?section= and hash'
    );
    assert(
      nav.sectionFromLocation({ search: '?section=embed', hash: '#saving' }) === 'embed',
      '32zq: ?section= query overrides hash'
    );
    assert(
      nav.sectionFromLocation({ hash: '#notifications' }) === 'notifications',
      '32zr: valid hash selects section'
    );
    assert(
      nav.sectionFromLocation({ search: '?section=nonexistent', hash: '#unknown' }) === 'history',
      '32zs: unknown section and hash falls back to default history'
    );
    assert(
      nav.focusIdFromLocation({ search: '?op=op%2Fwith%20spaces%23hash' }) === 'op/with spaces#hash',
      '32zt: focusIdFromLocation correctly decodes URI components'
    );
    assert(
      nav.pageUrl(makeChrome({}).chrome, 'nonexistent').endsWith('#history'),
      '32zu: pageUrl with invalid section falls back to #history'
    );
    assert(
      nav.operationUrl(makeChrome({}).chrome, 'op/with spaces').includes('op=op%2Fwith%20spaces'),
      '32zv: operationUrl encodes special characters in id'
    );
  }

  // ---------------------------------------------------------------------------------------------------
  console.log('\n--- 33. UI-LOCALIZATION-01: shared catalogue, language preference and translated views ---');
  {
    const { createLanguage, LANGUAGE_KEY } = await core('language.js');
    const placeholders = (s) => (s.match(/\{[A-Za-z0-9_]+\}|\$\d+|\$[A-Z_]+\$/g) || []).sort().join(',');
    const enKeys = Object.keys(I18n.STRINGS.en).sort();
    const ruKeys = Object.keys(I18n.STRINGS.ru).sort();
    const compact = { en:['This PC','All','Img','Vid'], ru:['Этот ПК','Все','Фото','Видео'], ja:['このPC','すべて','画像','動画'], 'zh-CN':['此电脑','全部','图片','视频'], ko:['내 PC','전체','이미지','영상'], es:['Este PC','Todo','Img','Vid'], 'pt-BR':['Este PC','Tudo','Img','Vid'] };
    assert(JSON.stringify(I18n.LANGS) === JSON.stringify(Object.keys(compact)), '33-locales: seven supported locale IDs in menu order');
    for (const [lang, labels] of Object.entries(compact)) {
      const table = I18n.STRINGS[lang];
      assert(JSON.stringify(Object.keys(table).sort()) === JSON.stringify(enKeys), `33-locales: ${lang} catalogue has all ${enKeys.length} keys`);
      assert(enKeys.every(k => table[k].trim() && !/<[a-z/!]/i.test(table[k]) && placeholders(table[k]) === placeholders(I18n.STRINGS.en[k])), `33-locales: ${lang} has valid plain text and exact placeholders`);
      assert(JSON.stringify(['quick.pc','queue.short.all','queue.short.image','queue.short.video'].map(key => I18n.t(lang,key))) === JSON.stringify(labels), `33-locales: ${lang} uses compact popup labels`);
    }
    assert(I18n.resolve('zh_CN','ru') === 'zh-CN' && I18n.resolve('pt','en') === 'pt-BR' && I18n.resolve('pt_BR','ja') === 'pt-BR', '33-locales: saved aliases resolve to canonical locale IDs');
    assert(I18n.browserDefault('zh-Hans') === 'zh-CN' && I18n.browserDefault('zh-TW') === 'en' && I18n.browserDefault('ja-JP') === 'ja' && I18n.browserDefault('es-MX') === 'es' && I18n.browserDefault('ko-KR') === 'ko' && I18n.browserDefault('pt-BR') === 'pt-BR', '33-locales: supported browser variants resolve without changing Traditional Chinese to Simplified');
    assert(I18n.plural('es','count.file',1_000_000).includes('1000000') && !I18n.plural('es','count.file',1_000_000).startsWith('count.'), '33-locales: locale plural rules use a translated form');
    assert(JSON.stringify(enKeys) === JSON.stringify(ruKeys) && enKeys.length > 150, `33a: both languages define exactly the same ${enKeys.length} keys`);
    assert(enKeys.every((k) => placeholders(I18n.STRINGS.en[k]) === placeholders(I18n.STRINGS.ru[k])), '33b: every key has the same placeholders in both languages');
    assert(enKeys.every((k) => I18n.STRINGS.en[k].trim() && I18n.STRINGS.ru[k].trim() && !/<[a-z/!]/i.test(I18n.STRINGS.en[k] + I18n.STRINGS.ru[k])), '33c: no empty text and no markup in the catalogue (texts are rendered as text)');
    const same = enKeys.filter((k) => I18n.STRINGS.en[k] === I18n.STRINGS.ru[k]);
    assert(JSON.stringify(same) === JSON.stringify(['about.status.manifestV3', 'cloud.name.google_drive', 'cloud.name.mega', 'cloud.root.google_drive', 'cloud.root.mega', 'cloud.short.google_drive', 'cloud.telegram.rule.photo', 'cloud.telegram.rule.video', 'downloads.batch.site.pawchive', 'downloads.batch.site.pixiv', 'downloads.batch.site.reddit', 'downloads.batch.site.vk', 'downloads.batch.site.x', 'downloads.stackMore', 'embed.bilibili.label', 'embed.bluesky.label', 'embed.ig.label', 'embed.pixiv.label', 'embed.reddit.label', 'embed.threads.label', 'embed.tt.label', 'embed.tumblr.label', 'embed.x.label', 'embed.yt.label', 'embed.yt.shorts', 'posting.linkPreset.stars', 'posting.placeholder.author', 'posting.placeholder.tags', 'posting.vk.preset.web', 'saving.booruGroup', 'saving.typeName.gif', 'statistics.site.anime-pictures', 'statistics.site.curveybooru', 'statistics.site.danbooru', 'statistics.site.e-shuushuu', 'statistics.site.e621', 'statistics.site.gelbooru', 'statistics.site.giphy', 'statistics.site.hypnohub', 'statistics.site.inkbooru', 'statistics.site.instagram', 'statistics.site.konachan', 'statistics.site.mspabooru', 'statistics.site.pawchive', 'statistics.site.pinterest', 'statistics.site.pixiv', 'statistics.site.realbooru', 'statistics.site.reddit', 'statistics.site.redgifs', 'statistics.site.rule34', 'statistics.site.safebooru', 'statistics.site.sankaku', 'statistics.site.scatbooru', 'statistics.site.tbib', 'statistics.site.tenor', 'statistics.site.tiktok', 'statistics.site.vk', 'statistics.site.wikimedia', 'statistics.site.x', 'statistics.site.xbooru', 'statistics.site.yakui', 'statistics.site.yande.re', 'statistics.site.zerochan', 'stats.type.gif', 'type.gif', 'updates.step1.title']), '33d: shared names and literal examples are the only equal EN/RU values: ' + same.join(', '));
    assert(I18n.MENU_TITLE === 'MediaLatch: Save media' && !enKeys.some((k) => /Save (image|video|GIF)\b/.test(I18n.STRINGS.en[k]) && /^menu/.test(k)), '33e: the native menu title is the fixed "MediaLatch: Save media" in both languages (no per-type titles)');
    // keys used by the sources exist in the catalogue
    const uiSrc = ['ui/src/components/app', 'ui/src/core', 'ui/src/hooks'].flatMap((d) => fs.readdirSync(path.resolve(ROOT, d)).map((f) => read(`${d}/${f}`))).join('\n')
      + [...require('./helpers/inline.cjs').files('all'), 'content/content_copy_kit.js', 'content/content_x.js', 'content/content_reddit.js', 'content/content_redgifs.js', 'content/content_instagram.js', 'content/content_tiktok.js', 'content/content_youtube.js', 'worker/feedback_tracker.js'].map(read).join('\n');
    const used = new Set([...uiSrc.matchAll(/\b(?:t|isText|tr\.t|text)\(\s*["'`]([a-z][A-Za-z0-9]*(?:\.[A-Za-z0-9]+)+)["'`]/g)].map((m) => m[1]));
    // every quoted key-shaped string whose first segment is a catalogue prefix (stored messages, EMBED_FIELDS labels, status keys)
    const prefixes = new Set(enKeys.map((k) => k.split('.')[0]));
    const stored = new Set([...uiSrc.matchAll(/["'`]([a-z]+(?:\.[A-Za-z0-9]+)+)["'`]/g)].map((m) => m[1]).filter((k) => prefixes.has(k.split('.')[0]) && !/\.(js|mjs|tsx?|json|html|com|pw|cr|png|jpg)$/.test(k)));
    const pluralFamilies = new Set([...uiSrc.matchAll(/\bplural\(\s*["']([a-z]+(?:\.[A-Za-z0-9]+)+)["']/g)].map(m=>m[1]));
    const missing = [...used, ...stored].filter((k) => !Object.prototype.hasOwnProperty.call(I18n.STRINGS.en, k) && !(pluralFamilies.has(k) && ['one','other'].every(form=>Object.prototype.hasOwnProperty.call(I18n.STRINGS.en,k+'.'+form))) && !/^(tab|embed)\.\$/.test(k));
    assert(used.size > 60 && stored.size > 100 && missing.length === 0, `33f: every catalogue key used in the sources exists (${used.size} direct uses, ${stored.size} key strings): ${missing.slice(0, 8).join(', ')}`);

    // interpolation and fallbacks
    assert(I18n.t('en', 'updates.installed', { version: '2.0.0.25' }) === 'Installed version: 2.0.0.25' && I18n.t('ru', 'updates.installed', { version: '2.0.0.25' }) === 'Установленная версия: 2.0.0.25', '33g: placeholders are substituted in both languages');
    assert(I18n.t('en', 'filename.actual', { name: '{name} <b>x</b> $& $1' }) === 'Saved filename: {name} <b>x</b> $& $1', '33h: a substituted value is inserted literally (no second substitution, no $-patterns, no markup interpretation)');
    assert(I18n.t('en', 'updates.installed') === 'Installed version: {version}' && I18n.t('de', 'results.error') === 'Could not load the save results.' && I18n.t('ru', 'no.such.key') === 'no.such.key', '33i: a missing value keeps its placeholder; an unknown language uses English; an unknown key is shown as itself');
    assert(I18n.message('en', '') === '' && I18n.message('en', 'statistics.cleared') === 'Statistics cleared for all sites.' && I18n.message('ru', { key: 'settings.error.tooDeep', vars: { max: 8 } }) === 'Слишком много вложенных папок (максимум 8)', '33j: stored messages (key or { key, vars }) render in the requested language');

    // the default rule: a valid saved choice wins; otherwise Russian only for a Russian browser
    assert(['ru', 'ru-RU', 'RU', 'ru_RU'].every((u) => I18n.browserDefault(u) === 'ru') && ['en', 'en-US', 'de-DE', 'uk', 'rus', '', undefined, null].every((u) => I18n.browserDefault(u) === 'en'), '33k: Russian browser -> ru, every other or unknown browser language -> en');
    assert(I18n.resolve('en', 'ru') === 'en' && I18n.resolve('ru', 'en-US') === 'ru' && ['EN', 'de', 1, null, undefined, {}, ''].every((v) => I18n.resolve(v, 'ru-RU') === 'ru' && I18n.resolve(v, 'fr') === 'en'), '33l: a saved valid choice wins; an invalid saved value is ignored');
    assert(I18n.locale('ru') === 'ru-RU' && I18n.locale('en') === 'en-US', '33m: dates and numbers use the locale of the language');

    // Inline text and accessible names stay current even inside closed shadow roots. Narrow/hidden actions must stay narrow/hidden.
    const inlineListeners = [];
    const labels = I18n.follow({
      i18n: { getUILanguage: () => 'en' },
      storage: { onChanged: { addListener: (cb) => inlineListeners.push(cb) } }
    }, null, () => {});
    const inlineNode = { textContent: '', attrs: {}, setAttribute(k, v) { this.attrs[k] = v; }, removeAttribute(k) { delete this.attrs[k]; } };
    const inlineChange = (lang) => inlineListeners.forEach((cb) => cb({ uiLanguage: { newValue: lang } }, 'local'));
    labels.label(inlineNode, 'textContent', null, null, '2');
    labels.label(inlineNode, 'data-tip', 'inline.saveAll', { n: 2 });
    labels.label(inlineNode, 'aria-label', 'inline.saveAllAria', { n: 2 });
    inlineChange('ru');
    assert(inlineNode.textContent === '2' && inlineNode.attrs['data-tip'] === 'Сохранить все (2)' && inlineNode.attrs['aria-label'].includes('(2)') && inlineNode.attrs['aria-label'].endsWith('на компьютер'), '33inline-a: the HUD and accessible name switch language while the compact count stays stable');
    labels.label(inlineNode, 'data-tip', 'inline.saveAll', { n: 5 });
    inlineChange('en');
    assert(inlineNode.attrs['data-tip'] === 'Save all (5)', '33inline-b: relabelling uses the latest media count');
    labels.label(inlineNode, 'textContent', null, null, '5');
    labels.label(inlineNode, 'data-tip', null, null, null);
    inlineChange('ru');
    assert(inlineNode.textContent === '5' && !('data-tip' in inlineNode.attrs) && !('title' in inlineNode.attrs), '33inline-c: a switch preserves compact counts and removed HUD labels');
    labels.label(inlineNode, 'title', 'inline.copied');
    inlineChange('en');
    assert(inlineNode.attrs.title === 'Link copied', '33inline-d: a switch keeps the current success state instead of restoring the idle label');

    // the language controller
    const langPage = (local, extra = {}) => {
      const state = { local: { ...local }, ...extra };
      const made = makeChrome(state);
      made.chrome.i18n = { getUILanguage: () => (extra.ui === undefined ? 'ru-RU' : extra.ui) };
      return { state, made, lang: createLanguage({ chrome: made.chrome }) };
    };
    let L = langPage({});
    await L.lang.ready;
    assert(L.lang.store.getState().lang === 'ru' && L.lang.store.getState().error === '' && L.made.calls.localSets.length === 0, '33n: no saved choice and a Russian browser -> Russian, nothing is written');
    L = langPage({}, { ui: 'en-GB' });
    await L.lang.ready;
    assert(L.lang.store.getState().lang === 'en', '33o: no saved choice and a non-Russian browser -> English');
    L = langPage({ [LANGUAGE_KEY]: 'en' });
    await L.lang.ready;
    assert(LANGUAGE_KEY === 'uiLanguage' && L.lang.store.getState().lang === 'en', '33p: a saved English choice wins over a Russian browser');
    L = langPage({ [LANGUAGE_KEY]: 'fr' });
    await L.lang.ready;
    assert(L.lang.store.getState().lang === 'ru' && L.state.local.uiLanguage === 'fr' && L.made.calls.localSets.length === 0, '33q: an invalid saved value is ignored and not rewritten');
    L = langPage({ [LANGUAGE_KEY]: 'en' }, { failGet: true });
    await L.lang.ready;
    assert(L.lang.store.getState().lang === 'ru' && L.lang.store.getState().error === 'lang.readFailed' && L.made.calls.localSets.length === 0 && L.state.local.uiLanguage === 'en', '33r: an unreadable preference shows the browser language, says so and writes nothing (the saved value is kept)');
    // en -> ru -> en with persistence
    L = langPage({}, { ui: 'en-US' });
    await L.lang.ready;
    assert(await L.lang.setLanguage('ru') === true && L.lang.store.getState().lang === 'ru' && L.state.local.uiLanguage === 'ru', '33s: en -> ru: saved, then shown');
    assert(await L.lang.setLanguage('en') === true && L.lang.store.getState().lang === 'en' && L.state.local.uiLanguage === 'en' && JSON.stringify(L.made.calls.localSets) === JSON.stringify([{ uiLanguage: 'ru' }, { uiLanguage: 'en' }]), '33t: ru -> en: saved, then shown; only the language key is written');
    const reopened = createLanguage({ chrome: L.made.chrome });
    await reopened.ready;
    assert(reopened.store.getState().lang === 'en', '33u: a reopened page (or a restarted browser) reads the saved choice');
    assert(await L.lang.setLanguage('de') === false && L.made.calls.localSets.length === 2, '33v: an unsupported language is refused without a write');
    // a failed write keeps the previous language and reports it, never a success state
    L.state.failSet = true;
    assert(await L.lang.setLanguage('ru') === false && L.lang.store.getState().lang === 'en' && L.lang.store.getState().error === 'lang.saveFailed' && L.lang.store.getState().saving === false && L.state.local.uiLanguage === 'en', '33w: a failed write keeps the previous language, reports the failure and leaves the stored value intact');
    L.state.failSet = false;
    assert(await L.lang.setLanguage('ru') === true && L.lang.store.getState().error === '', '33x: a later successful write clears the failure');
    // a change on another extension page applies live; an older read never overrides it
    const other = createLanguage({ chrome: L.made.chrome });
    await other.ready;
    await L.made.chrome.storage.local.set({ uiLanguage: 'en' });
    assert(other.store.getState().lang === 'en' && L.lang.store.getState().lang === 'en', '33y: a change made on another page applies to every open page');
    await L.made.chrome.storage.local.set({ uiLanguage: 'ru' });
    await L.made.chrome.storage.local.set({ uiLanguage: 'xx' });
    assert(other.store.getState().lang === 'en', '33z: an invalid value written elsewhere falls back to the browser language (English here)');
    const gateState = { local: { uiLanguage: 'ru' } };
    let releaseGate;
    gateState.getGate = new Promise((r) => { releaseGate = r; });
    const gm = makeChrome(gateState);
    gm.chrome.i18n = { getUILanguage: () => 'en' };
    const slow = createLanguage({ chrome: gm.chrome });
    delete gateState.getGate;
    await gm.chrome.storage.local.set({ uiLanguage: 'en' });
    releaseGate();
    await slow.ready;
    assert(slow.store.getState().lang === 'en', '33za: an older, slower read does not override a newer change');
    const concurrent = langPage({ uiLanguage: 'en' });
    await concurrent.lang.ready;
    const commitLanguage = concurrent.made.chrome.storage.local.set;
    let finishLanguageWrite;
    const writeCompletion = new Promise((r) => { finishLanguageWrite = r; });
    concurrent.made.chrome.storage.local.set = async (value) => { await commitLanguage(value); await writeCompletion; };
    const olderWrite = concurrent.lang.setLanguage('ru');
    await new Promise(setImmediate);
    await commitLanguage({ uiLanguage: 'en' }); // another page committed a newer choice before the older completion arrived
    finishLanguageWrite();
    await olderWrite;
    assert(concurrent.lang.store.getState().lang === 'en' && concurrent.state.local.uiLanguage === 'en' && concurrent.lang.store.getState().saving === false, '33race: an older write completion cannot override a newer language change from another page');
    concurrent.lang.dispose();
    other.dispose();
    const before = (L.state.changeListeners || []).length;
    reopened.dispose();
    assert((L.state.changeListeners || []).length === before - 1, '33zb: dispose removes the storage subscription');

    // a language switch does not touch unsaved settings edits
    const sState = { local: {} };
    const sm = makeChrome(sState);
    sm.chrome.i18n = { getUILanguage: () => 'en' };
    const sCtl = createSettings({ chrome: sm.chrome, FolderPath });
    const sLang = createLanguage({ chrome: sm.chrome });
    await sCtl.load();
    await sLang.ready;
    sCtl.setField('subfolder', 'Unsaved/Edit');
    sCtl.setField('xShareHost', 'fixupx.com');
    await sLang.setLanguage('ru');
    await sLang.setLanguage('en');
    assert(sCtl.store.getState().subfolder === 'Unsaved/Edit' && sCtl.store.getState().xShareHost === 'fixupx.com' && JSON.stringify(sm.calls.localSets) === JSON.stringify([{ uiLanguage: 'ru' }, { uiLanguage: 'en' }]), '33zc: switching the language keeps unsaved settings edits and writes only the language');
    assert(sCtl.preview('en').text === 'Downloads/Unsaved/Edit/photo.jpg' && sCtl.preview('ru').text === 'Загрузки/Unsaved/Edit/photo.jpg', '33zd: the example path follows the language; the folder name stays as typed');
    sCtl.setField('subfolder', '1/2/3/4/5/6/7/8/9/10/11');
    assert(sCtl.preview('en').text === 'Too many nested folders (maximum 10)' && sCtl.preview('ru').text === 'Слишком много вложенных папок (максимум 10)', '33ze: validation messages are translated with their limits');

    // translated views of the same structured record (persisted records hold no text)
    const okRec = rec({ filename: 'Фото «оригинал».jpg', output: { type: 'pic', ext: '.jpg', evidence: 'verified_mime', mime: 'image/jpeg', sizeBytes: 1004544, sizeKind: 'measured' } });
    const failRec = rec({ state: 'failed', filename: '', filenameKind: '', output: {}, failure: failure('verify', 'server_error', { status: 500, code: 'HTTP_500' }) });
    const enRow = present.rowParts(FB, okRec, 'en');
    const ruRow = present.rowParts(FB, okRec, 'ru');
    assert(enRow.name === 'Фото «оригинал».jpg' && ruRow.name === enRow.name && enRow.meta === 'Saved — example.com · image .jpg' && ruRow.meta === 'Сохранено — example.com · изображение .jpg', '33zf: a row is presented in the selected language; the original file name is kept as it is');
    const enSum = FB.summarize(failRec, 'en');
    assert(enSum.title === 'Server error' && /HTTP error 500/.test(enSum.explanation) && enSum.lines.includes('Stage: checking the content') && enSum.lines.includes('HTTP status: 500') && enSum.lines.includes('Code: HTTP_500') && FB.summarize(failRec).title === 'Ошибка сервера', '33zg: failure details translate while diagnostic codes and statuses stay intact');
    assert(FB.formatSize(1004544, 'en') === '981 KiB' && FB.formatSize(1004544, 'ru') === '981 КиБ' && FB.formatSize(1536, 'en') === '1.5 KiB' && FB.formatSize(1536, 'ru') === '1,5 КиБ' && FB.formatSize(1536) === '1,5 КиБ', '33zh: sizes use the unit and decimal mark of the language');
    assert(present.filenameLine(okRec, 'en') === 'Saved filename: Фото «оригинал».jpg', '33zi: the file-name line is translated around the unchanged name');
    const enStats = present.statsView(FB, [okRec, failRec], 'ok', true, 'en');
    assert(enStats.tiles[0].label === 'Operations' && enStats.volumePartial === false && /^Known total size: 1\.0\u00a0MB\. Size measured for 1 of 1 successful saves\.$/.test(enStats.sizeText) && /no time or entry limit/.test(enStats.note), '33zj: statistics are presented in English without false partial prefix at 100% coverage');
    assert(present.formatBytes(NaN, 'en') === 'unknown' && present.formatBytes(-5, 'ru') === 'неизвестен', '33zj2: non-finite or negative byte counts fall back to unknown');
    assert(FB.buildReport(failRec, { env: { version: '2.0.0' }, now: 1700000000000 }) === FB.buildReport(failRec, { env: { version: '2.0.0' }, now: 1700000000000 }) && /^MediaLatch bug report\n/.test(FB.buildReport(failRec, { env: { version: '2.0.0' } })) && /http_status: 500/.test(FB.buildReport(failRec, { env: { version: '2.0.0' } })), '33zk: the copied bug report keeps its single format');
    const t0 = Date.UTC(2026, 9, 10, 15, 5);
    assert(present.formatDateTime(t0, 'en-US') !== present.formatDateTime(t0, 'ru-RU') && /\d/.test(present.formatTime(t0, 'en-US')), '33zl: dates are formatted with the locale of the language');

    // notifications follow the saved language (service worker notifier)
    const trackerCtx = (() => { const sb = { URL, console }; vm.createContext(sb); for (const f of ['lib/i18n.js', 'lib/feedback.js', 'worker/feedback_tracker.js']) vm.runInContext(read(f), sb); return sb; })();
    const notifyWith = async (deps) => {
      const sink = [];
      const notify = trackerCtx.ImageSaverFeedbackTracker.createNotifier({ getPrefs: async () => ({ notifySuccess: true }), deliver: async (rec, o) => { sink.push(o); return true; }, ...deps });
      await notify(trackerCtx.ImageSaverFeedback.sanitizeRecord(JSON.parse(JSON.stringify(failRec))));
      await notify(trackerCtx.ImageSaverFeedback.sanitizeRecord(JSON.parse(JSON.stringify(okRec))));
      return sink;
    };
    let n = await notifyWith({ getLang: async () => 'en' });
    assert(n[0].title === 'MediaLatch: Server error' && n[0].contextMessage === 'Click to open the details' && n[1].title === 'example.com: saved' && !/Resource/.test(n[1].message), '33zm: a saved English choice gives English notifications');
    n = await notifyWith({ getLang: async () => 'ru' });
    assert(n[0].title === 'MediaLatch: Ошибка сервера' && n[0].contextMessage === 'Нажмите, чтобы открыть подробности' && n[1].title === 'example.com: сохранено' && !/Ресурс/.test(n[1].message), '33zn: a saved Russian choice gives Russian notifications');
    n = await notifyWith({ getLang: async () => { throw new Error('UNREADABLE'); } });
    assert(n[0].title === 'MediaLatch: Server error', '33zo: an unreadable choice falls back to the browser rule (no Russian browser here -> English) and the notification is still shown');
    n = await notifyWith({ getLang: async () => 'de' });
    assert(n.length === 2 && n[1].title === 'example.com: saved', '33zp: an invalid saved value falls back to the browser rule');
    // MANAGER-BATCH-PROGRESS-02: the batch notice names each service correctly and a partly imported post never claims that all files were saved
    {
      const batchNotice = async (lang, batch, prefs = { notifySuccess: true }) => {
        const sink = [];
        const notify = trackerCtx.ImageSaverFeedbackTracker.createNotifier({ getPrefs: async () => prefs, getLang: async () => lang, deliver: async (rec, o) => { sink.push(o); return true; } });
        await notify.batch(batch, { id: 'op-notice', state: 'complete', noticeTarget: { tabId: 7, origin: 'https://example.com' } });
        return sink[0];
      };
      const done = (site, extra = {}) => ({ id: 'batch-' + site, site, count: 3, saved: 3, failed: 0, cancelled: 0, skipped: 0, remaining: 0, createdAt: 1, ...extra });
      const titles = { en: { x: 'x.com post', reddit: 'Reddit post', pixiv: 'Pixiv post', pawchive: 'Pawchive post' }, ru: { x: 'Пост x.com', reddit: 'Пост Reddit', pixiv: 'Пост Pixiv', pawchive: 'Пост Pawchive' } };
      let ok = true;
      for (const lang of ['en', 'ru']) for (const site of ['x', 'reddit', 'pixiv', 'pawchive']) {
        const o = await batchNotice(lang, done(site));
        ok = ok && o.title === titles[lang][site] && o.message === (lang === 'en' ? 'All 3 files saved' : 'Все файлы сохранены (3)') && o.final === true && o.kind === 'success';
      }
      assert(ok, '33zq: the batch notice names X, Reddit, Pixiv and Pawchive correctly in both languages (no service is shown as x.com by default)');
      const partialEn = await batchNotice('en', done('pawchive', { partial: true })), partialRu = await batchNotice('ru', done('pawchive', { partial: true }));
      assert(partialEn.message === 'Saved 3 of 3 · some originals are not available on the site' && partialRu.message === 'Сохранено 3 из 3 · часть оригиналов недоступна на сайте' && partialEn.kind === 'success' && partialEn.final === true, '33zr: a partly imported Pawchive post is qualified and never says all files were saved');
      const running = await batchNotice('en', done('pawchive', { partial: true, saved: 1, remaining: 2 }));
      assert(running.message === 'Saved 1 of 3 · 2 remaining · some originals are not available on the site' && running.final === false, '33zs: a running partial post keeps the qualifier and its canonical counts');
      const mixed = await batchNotice('en', done('pixiv', { saved: 1, failed: 1, skipped: 1 }));
      assert(mixed.kind === 'error' && mixed.message === 'Saved 1 of 3 · 1 failed · 1 skipped', '33zt: a mixed Pixiv result is an error notice with the committed counts');
      const quiet = await batchNotice('en', done('pawchive', { partial: true }), { notifySuccess: false });
      assert(quiet.dismissBatch === true && !/Saved|saved/.test(quiet.message) && quiet.kind === 'success', '33zu: with success notices off an all-saved partial group creates no success card (the diagnostic keeps its own error notice)');
      assert(JSON.stringify(Object.keys(partialEn).sort()) === JSON.stringify(Object.keys(await batchNotice('en', done('x'))).sort()), '33zv: the payload keys are the same for every service: no file name, URL or missing-file count is added');
    }
  }

  // BULK30 completion: preferences, portable settings, local-only preview data and grouping.
  {
    const {createSettings}=await core('settings.js'),state={session:[],history:[],local:{subfolder:'Keep'}};
    const made=makeChrome(state),ctrl=createSettings({chrome:made.chrome,FolderPath,now:()=>Date.UTC(2026,9,22,9,5,3)});await ctrl.load();
    assert(ctrl.store.getState().filenameTemplate==='original','bulk30-name1: existing settings keep original names');
    ctrl.setField('filenameTemplate','author-original');assert(ctrl.store.getState().dirty && !state.local.filenameTemplate,'bulk30-name2: template is a draft until explicit Save');
    assert(ctrl.preview('en').text.endsWith('username.jpg'),'bulk30-name3: shared example follows the selected naming preset');
    await ctrl.save();assert(state.local.filenameTemplate==='author-original','bulk30-name4: template saves through existing settings action');
    assert(FolderPath.templateName('photo.jpg','author-original',{})==='photo.jpg' && FolderPath.templateName('photo.jpg','author-original',{author:'artist'})==='artist.jpg','bulk30-name5: absent confirmed metadata falls back to the original name');
    ctrl.setField('filenameTemplate','publication-datetime');
    assert(ctrl.preview().text.includes('2026-10-21_09-05-03.jpg'),'publication57-settings: draft has a fixed UTC example');
    await ctrl.save();
    const datePeer=createSettings({chrome:made.chrome,FolderPath});await datePeer.load();
    assert(datePeer.store.getState().filenameTemplate==='publication-datetime','publication57-settings: explicit save survives reopening');
    datePeer.dispose();
    // FILENAME-MULTI-TOKENS-01: composite selections draft/save/reopen, normalize aliases, refuse malformed imports, keep legacy backups.
    ctrl.setField('filenameTemplate','date+time+site+author');
    assert(ctrl.preview('en').text.endsWith('2026-10-21_09-05-03_x_username.jpg') && ctrl.store.getState().dirty && state.local.filenameTemplate==='publication-datetime','tokens60-settings1: the draft example follows the fixed order while the saved value is untouched');
    await ctrl.save();const tokensPeer=createSettings({chrome:made.chrome,FolderPath});await tokensPeer.load();
    assert(state.local.filenameTemplate==='date+time+site+author' && tokensPeer.store.getState().filenameTemplate==='date+time+site+author' && !tokensPeer.store.getState().dirty,'tokens60-settings2: the composite saves and survives reopening without a dirty draft');
    await made.chrome.storage.local.set({filenameTemplate:'author+site'});await tokensPeer.load();
    assert(tokensPeer.store.getState().filenameTemplate==='site+author' && !tokensPeer.store.getState().dirty,'tokens60-settings3: another tab\'s alternate spelling is read in canonical form without a phantom draft');
    const aliasState={session:[],history:[],local:{subfolder:'Keep',filenameTemplate:'author+site'}},aliasMade=makeChrome(aliasState);
    const aliasCtrl=createSettings({chrome:aliasMade.chrome,FolderPath});await aliasCtrl.load();
    aliasCtrl.setField('subfolder','Changed');await aliasMade.chrome.storage.local.set({filenameTemplate:'publication-date'});
    await aliasCtrl.save();
    assert(aliasState.local.subfolder==='Changed' && aliasState.local.filenameTemplate==='publication-date' && !Object.hasOwn(aliasMade.calls.localSets.at(-1),'filenameTemplate'),'tokens60-alias-save: a canonicalized alias is not an edit and cannot overwrite another tab\'s newer filename choice');
    await aliasMade.chrome.storage.local.set({filenameTemplate:'time'});await aliasCtrl.load();aliasCtrl.setField('subfolder','Repaired');await aliasCtrl.save();
    assert(aliasState.local.filenameTemplate==='original','tokens60-invalid-save: an invalid raw selection still gets repaired on explicit save');aliasCtrl.dispose();
    await made.chrome.storage.local.set({filenameTemplate:'time'});const invalidPeer=createSettings({chrome:made.chrome,FolderPath});await invalidPeer.load();
    assert(invalidPeer.store.getState().filenameTemplate==='original','tokens60-settings4: an invalid stored value (time without date) loads as the original name');invalidPeer.dispose();tokensPeer.dispose();
    ctrl.setField('filenameTemplate','author-original');await ctrl.save();
    const peer=createSettings({chrome:made.chrome,FolderPath});await peer.load();await ctrl.setNoticeCorner('top-left');
    assert(state.local.noticeCorner==='top-left' && peer.store.getState().corner.value==='top-left','bulk30-corner1: choice persists and updates another settings tab');
    state.failSet=true;await ctrl.setNoticeCorner('bottom-left');state.failSet=false;
    assert(ctrl.store.getState().corner.value==='top-left' && ctrl.store.getState().corner.error==='notify.error.save','bulk30-corner2: failed write rolls back to last confirmed corner');
    const {createLanguage}=await import(pathToFileURL(path.resolve(ROOT,'ui/src/core/language.js')).href);
    const ruState={session:[],history:[],local:{}},ruMade=makeChrome(ruState);
    ruMade.chrome.i18n={getUILanguage:()=> 'ru-RU'};
    const ruCtrl=createSettings({chrome:ruMade.chrome,FolderPath}),language=createLanguage({chrome:ruMade.chrome});await ruCtrl.load();await language.ready;
    const portable=await ruCtrl.exportPortable();
    assert(!Object.hasOwn(JSON.parse(portable).settings,'uiLanguage'),'bulk30-transfer-language1: export preserves an unset browser-language preference');
    await ruCtrl.prepareImport(portable);await ruCtrl.applyImport();
    assert(!Object.hasOwn(ruState.local,'uiLanguage') && language.store.getState().lang==='ru','bulk30-transfer-language2: a default Russian profile stays Russian after roundtrip');language.dispose();ruCtrl.dispose();
    const text=await ctrl.exportPortable(),doc=JSON.parse(text);
    assert(doc.kind==='MediaLatch settings' && !('saveDirectoryId' in doc.settings) && !('trustedEmbedOrigins' in doc.settings),'bulk30-transfer1: exported allowlist excludes privileges and folder grants');
    const file=JSON.stringify({kind:'MediaLatch settings',version:1,settings:{subfolder:'Imported',filenameTemplate:'site-original'}});
    assert(await ctrl.prepareImport(file) && state.local.subfolder==='Keep' && ctrl.store.getState().transfer.preview.changes.length===2,'bulk30-transfer2: import previews actual changes without applying');
    assert(await ctrl.applyImport() && state.local.subfolder==='Imported' && state.local.filenameTemplate==='site-original','bulk30-transfer3: explicit apply persists validated settings');
    const before=JSON.stringify(state.local);
    for(const filenameTemplate of ['time','date+date','site+','+site','original+site','unknown',42,['site'],null,'']) assert(!await ctrl.prepareImport(JSON.stringify({kind:'MediaLatch settings',version:1,settings:{filenameTemplate}})) && JSON.stringify(state.local)===before,'tokens60-import1: malformed filename selection is refused: '+JSON.stringify(filenameTemplate));
    assert(await ctrl.prepareImport(JSON.stringify({kind:'MediaLatch settings',version:1,settings:{filenameTemplate:'author+date'}})) && ctrl.store.getState().transfer.preview.changes.some(c=>c.key==='filenameTemplate' && c.after==='date+author'),'tokens60-import2: an alternate valid spelling imports in canonical form');
    for(const settings of [{trustedEmbedOrigins:['https://evil.test']},{saveDirectoryId:'directory-foreign'},{xShareHost:'evil.test'},{subfolder:'../escape'},{notifySuccess:'yes'}]) {
      assert(!await ctrl.prepareImport(JSON.stringify({kind:'MediaLatch settings',version:1,settings})) && JSON.stringify(state.local)===before,'bulk30-transfer4: invalid or privileged import is refused: '+Object.keys(settings)[0]);
    }
    await ctrl.prepareImport(file);await made.chrome.storage.local.set({subfolder:'Other tab'});
    assert(!await ctrl.applyImport() && state.local.subfolder==='Other tab','bulk30-transfer5: a newer tab value invalidates the import preview');
    await ctrl.load();ctrl.setField('subfolder','Unsaved');
    assert(!await ctrl.prepareImport(file) && ctrl.store.getState().subfolder==='Unsaved','bulk30-transfer6: import cannot overwrite an unsaved draft');ctrl.discard();
    await ctrl.prepareImport(file);const set=made.chrome.storage.local.set;let failOnce=true;
    made.chrome.storage.local.set=async values=>{await set(values);if(failOnce){failOnce=false;throw Error('reply lost')}};
    assert(!await ctrl.applyImport() && state.local.subfolder==='Other tab' && state.local.filenameTemplate==='site-original','bulk30-transfer7: partial write failure restores previous values');
    made.chrome.storage.local.set=set;
    await ctrl.prepareImport(JSON.stringify({kind:'MediaLatch settings',version:1,settings:{uiTheme:'dark'}}));
    made.chrome.storage.local.remove=async keys=>{for(const key of keys)delete state.local[key]};failOnce=true;
    made.chrome.storage.local.set=async values=>{await set(values);if(failOnce){failOnce=false;throw Error('reply lost')}};
    assert(!await ctrl.applyImport() && !Object.hasOwn(state.local,'uiTheme'),'bulk30-transfer8: rollback removes a preference that did not previously exist');
    made.chrome.storage.local.set=set;ctrl.dispose();peer.dispose();
    const earlyState={session:[],history:[],local:{}},early=makeChrome(earlyState),commit=early.chrome.storage.local.set,gate=deferred();
    early.chrome.storage.local.set=async v=>{await gate.promise;await commit(v)};
    const loadingCorner=createSettings({chrome:early.chrome,FolderPath}),loading=loadingCorner.load(),choice=loadingCorner.setNoticeCorner('top-right');
    await loading;assert(loadingCorner.store.getState().corner.value==='top-right','bulk30-corner3: a choice made during initial loading wins over its later preference read');
    gate.resolve();await choice;loadingCorner.dispose();
    const {groupEvents}=await core('debug.js'),events=[{op:'same',cid:'a'},{cid:'same'},{op:'same',cid:'b'},{}],groups=groupEvents(events);
    assert(groups.length===3 && groups[0].key==='op:same' && groups[0].events.length===2 && groups[1].key==='click:same','bulk30-debug1: grouping preserves event membership and separates op/click namespaces');
    const {preparedStorage}=await core('downloads.js'),usage=preparedStorage([{ready:true,total:1234},{ready:false,total:99999},{ready:true,total:null}]);
    assert(usage.count===2 && usage.bytes===1234 && usage.unknown===1,'bulk30-storage1: only measured complete retained files count; unknown stays distinct');
  }

  {
    const {createSettings}=await core('settings.js'),state={session:[],history:[],local:{noticeDurationMs:8000}},a=makeChrome(state),b=makeChrome(state),first=createSettings({chrome:a.chrome,FolderPath}),peer=createSettings({chrome:b.chrome,FolderPath});
    await Promise.all([first.load(),peer.load()]);assert(first.store.getState().duration.value===8000,'notice102: persisted duration loads');
    await first.setNoticeDuration(2000);assert(peer.store.getState().duration.value===2000 && !first.store.getState().dirty && JSON.stringify(a.calls.localSets.at(-1))==='{"noticeDurationMs":2000}','notice102: immediate duration synchronizes peers and writes only its preference');
    state.failSet=true;await first.setNoticeDuration(8000);assert(first.store.getState().duration.value===2000 && first.store.getState().duration.error==='notify.error.save','notice102: failed preference write restores last stored duration');state.failSet=false;
    await first.setNoticeDuration(0);await first.setNoticeDuration('4000');assert(first.store.getState().duration.value===0 && state.local.noticeDurationMs===0,'notice102: until dismissed persists; invalid string cannot change it');
    const exported=JSON.parse(await first.exportPortable());assert(exported.settings.noticeDurationMs===0,'notice102: duration travels in validated portable settings');
    assert(await first.prepareImport(JSON.stringify({kind:'MediaLatch settings',version:1,settings:{noticeDurationMs:123}}))===false,'notice102: arbitrary imported timer rejected');
    assert(await first.prepareImport(JSON.stringify({kind:'MediaLatch settings',version:1,settings:{noticeDurationMs:4000}})) && await first.applyImport() && first.store.getState().duration.value===4000,'notice102: imported valid timer applies and reloads');first.dispose();peer.dispose();
    const early=makeChrome({session:[],history:[],local:{noticeDurationMs:8000}}),baseGet=early.chrome.storage.local.get,gate=deferred();early.chrome.storage.local.get=async defaults=>{const snapshot=await baseGet(defaults);if(defaults?.noticeDurationMs===4000)await gate.promise;return snapshot};
    const delayed=createSettings({chrome:early.chrome,FolderPath}),loading=delayed.load();await settle();await delayed.setNoticeDuration(2000);gate.resolve();await loading;assert(delayed.store.getState().duration.value===2000,'notice102: stale initial duration read cannot overwrite newer selection');delayed.dispose();
  }
  {
    const {folderLocation,showDownloadInFolder}=await core('downloads.js'),job={id:'job-native',state:'complete',downloadId:0},calls=[],api={runtime:{id:'self'},downloads:{search:async query=>{calls.push(query);return [{id:0,state:'complete',exists:true,byExtensionId:'self'}]},show:async id=>calls.push(id)}};
    await showDownloadInFolder(job,api);assert(JSON.stringify(calls)==='[{"id":0},0]','folder102: native zero ID is searched and shown exactly, without paths');
    for(const change of [{id:1},{exists:false},{state:'in_progress'},{byExtensionId:'other'}]){api.downloads.search=async()=>[{id:0,state:'complete',exists:true,byExtensionId:'self',...change}];let refused=false;try{await showDownloadInFolder(job,api)}catch{refused=true}assert(refused,'folder102: missing/foreign/incomplete native result refused '+JSON.stringify(change));}
    for(const patch of [{archived:true},{location:'directory'},{state:'failed'},{downloadId:null},{downloadId:-1}]){let accessed=false;api.downloads.search=async()=>{accessed=true;return []};try{await showDownloadInFolder({...job,...patch},api)}catch{}assert(!accessed,'folder102: non-native authority never calls browser filesystem API '+JSON.stringify(patch));}
    assert(folderLocation({...job,location:'directory'})==='directory' && folderLocation({...job,archived:true,location:'directory'})===null,'folder102: directory explanation follows actual job, archive carries no location capability');
  }
  console.log(`\nИТОГИ: ${passed}/${passed + failed} пройдено (${failed} ошибок).`);
  process.exit(failed > 0 ? 1 : 0);
})().catch((err) => {
  console.error('Ошибка в тестовом сценарии:', err);
  process.exit(1);
});
