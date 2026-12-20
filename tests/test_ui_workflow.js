// UI-WORKFLOW-12 production controller regressions. No native/browser acceptance is implied.
const assert=require('node:assert/strict'),path=require('node:path'),fs=require('node:fs'),vm=require('node:vm');
const {pathToFileURL}=require('node:url');
const core=n=>import(pathToFileURL(path.join(__dirname,'../ui/src/core',n)).href);
const tick=()=>new Promise(r=>setImmediate(r));
let passed=0,failed=0;
const test=async(name,fn)=>{try{await fn();passed++;console.log('PASS '+name);}catch(e){failed++;console.error('FAIL '+name+': '+e.message);}};
const api=(local={})=>({storage:{local:{get:async defaults=>({...defaults,...local}),set:async p=>Object.assign(local,p)}},runtime:{onMessage:{addListener(){},removeListener(){}},getURL:p=>'chrome-extension://test/'+p},tabs:{create:async()=>{}}});
(async()=>{
 await test('shared count forms preserve English singular and Russian cardinal/fraction cases',async()=>{
  const {I18n,translator}=await core('i18n.js');
  const forms={en:{file:['file','files','files'],operation:['operation','operations','operations'],channel:['channel','channels','channels'],cloud:['cloud','clouds','clouds'],item:['item','items','items'],preset:['preset','presets','presets']},ru:{file:['файл','файла','файлов'],operation:['операция','операции','операций'],channel:['канал','канала','каналов'],cloud:['облако','облака','облаков'],item:['элемент','элемента','элементов'],preset:['пресет','пресета','пресетов']}};
  for(const [lang,nouns] of Object.entries(forms))for(const [key,words] of Object.entries(nouns)){
    const counts=lang==='en'?[[0,1],[1,0],[2,1],[21,1]]:[[0,2],[1,0],[2,1],[5,2],[11,2],[21,0],[22,1],[25,2],[1.5,1]];
    for(const [n,i]of counts)assert.equal(translator(lang).plural('count.'+key,n),n+' '+words[i]);
  }
  assert.equal(I18n.plural('invalid','count.file',1),'1 file');
  assert.equal(translator('en').plural('overview.operations',1,{n:'1',failed:0}),'1 operation · 0 failed');
  assert.equal(translator('ru').plural('overview.operations',22,{n:'22',failed:1}),'22 операции · ошибок: 1');
 });
 await test('saving example captures the current UTC clock once without a timer or settings write',async()=>{
  const {createSettings}=await core('settings.js'),sb={};vm.createContext(sb);vm.runInContext(fs.readFileSync(path.join(__dirname,'../lib/folder_path.js'),'utf8'),sb);
  let now=Date.UTC(2025,10,3,12,34,56),reads=0,writes=0;const chrome=api();chrome.storage.local.set=async()=>writes++;
  const c=createSettings({chrome,FolderPath:sb.ImageSaverFolderPath,now:()=>{reads++;return now}});await c.load();
  c.setField('filenameTemplate','date+time+site+author');c.setField('filenameDateSource','download');
  assert(c.preview('en').text.endsWith('2025-11-03_12-34-56_x_username.jpg'));
  now+=86400000;assert(c.preview('en').text.endsWith('2025-11-03_12-34-56_x_username.jpg'));
  c.setField('filenameDateSource','publication');assert(c.preview('en').text.endsWith('2025-11-02_12-34-56_x_username.jpg'));
  assert.equal(reads,1);assert.equal(writes,0);c.dispose();
 });
 await test('uncertain exports offer a check action without joining ordinary retry batches',async()=>{
  const {createDownloads,jobActions}=await core('downloads.js'),chrome=api(),calls=[];
  const jobs=[{id:'uncertain',state:'failed',error:'EXPORT_UNCERTAIN',ready:true}];
  assert.deepEqual(jobActions(jobs[0]),['checkExport']);assert.deepEqual(jobActions({...jobs[0],archived:true}),[]);assert.deepEqual(jobActions({...jobs[0],managed:false}),[]);
  chrome.runtime.sendMessage=async m=>{calls.push(m);return {success:true,jobs,paused:false};};
  const c=createDownloads({chrome});await c.load();await c.command('checkExport','uncertain');
  assert(calls.some(m=>m.command==='checkExport'&&m.id==='uncertain'));assert(!calls.some(m=>m.command==='retry'));c.dispose();
 });
 await test('discard restores each draft and directory without writing preferences',async()=>{
  const {createSettings}=await core('settings.js'),sb={};vm.createContext(sb);vm.runInContext(fs.readFileSync(path.join(__dirname,'../lib/folder_path.js'),'utf8'),sb);
  const local={subfolder:'Stored',saveDirectoryId:'directory-old',youtubeWatchShareHost:'youtube.com'},chrome=api(local),writes=[];chrome.storage.local.set=async p=>writes.push(p);
  const handle={name:'Old',queryPermission:async()=>'granted'},c=createSettings({chrome,FolderPath:sb.ImageSaverFolderPath,directory:{get:async()=>handle},chooseDirectory:async()=>({name:'New',queryPermission:async()=>'granted',isSameEntry:async()=>false}),id:()=> 'new'});
  await c.load();c.setField('subfolder','Draft');c.setField('youtubeWatchShareHost','yfxtube.com');await c.pickDirectory();
  assert.deepEqual(c.store.getState().dirtySections,['saving','embed']);assert.equal(c.discard(),true);
  assert.equal(c.store.getState().subfolder,'Stored');assert.equal(c.store.getState().directoryName,'Old');assert.equal(c.store.getState().saveDirectoryId,'directory-old');assert.equal(c.store.getState().dirty,false);assert.deepEqual(c.store.getState().dirtySections,[]);assert.equal(writes.length,0);c.dispose();
 });
 await test('clear finished overlaps bounded IPC and retains only refused rows',async()=>{
  const {createDownloads}=await core('downloads.js');let jobs=Array.from({length:9},(_,i)=>({id:'j'+i,op:'o'+i,filename:i+'.jpg',state:'complete'})),inflight=0,max=0;const chrome=api();
  chrome.runtime.sendMessage=async m=>{if(m.action==='DOWNLOADS_COMMAND'){inflight++;max=Math.max(max,inflight);await new Promise(r=>setTimeout(r,5));inflight--;if(m.id==='j2')return {success:false};jobs=jobs.filter(j=>j.id!==m.id);}return {success:true,jobs:jobs.slice(),paused:false};};
  const c=createDownloads({chrome});await c.load();await c.command('clearFinished');
  assert(max>1 && max<=4,'bounded overlapping requests');assert.deepEqual(c.store.getState().jobs.map(j=>j.id),['j2']);assert.equal(new Set(c.store.getState().dismissedIds).size,8);assert.equal(c.store.getState().error,'downloads.commandFailed');assert.equal(c.store.getState().busy,false);c.dispose();
 });
 await test('failed batch retry excludes uncertain exports, unmanaged rows and other batches',async()=>{
  const {createDownloads}=await core('downloads.js'),chrome=api();let calls=[];
  const jobs=[{id:'ok',state:'failed',batch:'b'},{id:'uncertain',state:'failed',error:'EXPORT_UNCERTAIN',batch:'b'},{id:'legacy',state:'failed',managed:false,batch:'b'},{id:'other',state:'failed',batch:'other'},{id:'done',state:'complete',batch:'b'}];
  chrome.runtime.sendMessage=async m=>{if(m.action==='DOWNLOADS_COMMAND')calls.push(m);return {success:true,jobs,paused:false};};
  const c=createDownloads({chrome});await c.load();await c.command('retryBatch','b');assert.deepEqual(calls.map(m=>[m.command,m.id]),[['retry','ok']]);c.dispose();
 });
 await test('controller search filters only presentation and survives queue refresh',async()=>{
  const {createDownloads}=await core('downloads.js'),chrome=api();const jobs=[{id:'a',filename:'Кот.jpg',site:'x',state:'complete',author:{name:'Alice'}},{id:'b',filename:'dog.mp4',site:'vk',state:'failed'}];
  chrome.runtime.sendMessage=async()=>({success:true,jobs,paused:false});const c=createDownloads({chrome});await c.load();c.setFilters({status:'complete',q:'ALICE'});assert.deepEqual(c.visible().map(j=>j.id),['a']);await c.load();assert.equal(c.store.getState().filters.q,'ALICE');c.setFilters({q:'КОТ'});assert.equal(c.visible()[0].id,'a');c.setFilters({status:'bogus'});assert.equal(c.store.getState().filters.status,'complete');assert.equal(c.store.getState().jobs.length,2);c.dispose();
 });
 await test('media filter composes with search, includes GIF, preserves unknowns in All and never changes the queue',async()=>{
  const {createDownloads,downloadMedia}=await core('downloads.js'),chrome=api();
  const jobs=[{id:'pic',filename:'Cat.JPG',site:'x',state:'complete',author:{name:'Alice'}},{id:'gif',filename:'cat.GIF',site:'x',state:'complete'},{id:'vid',filename:'cat.mp4',site:'x',state:'failed'},{id:'unknown',filename:'cat',site:'x',state:'queued'}];
  const before=JSON.stringify(jobs);chrome.runtime.sendMessage=async()=>({success:true,jobs,paused:false});
  const c=createDownloads({chrome});await c.load();c.setFilters({media:'image',q:'CAT'});assert.deepEqual(c.visible().map(j=>j.id),['pic','gif']);
  c.setFilters({media:'video'});assert.deepEqual(c.visible().map(j=>j.id),['vid']);
  c.setFilters({media:'invalid'});assert.equal(c.store.getState().filters.media,'video');await c.load();assert.equal(c.store.getState().filters.media,'video');
  c.setFilters({media:'all',q:'cat'});assert.equal(c.visible().length,4);assert.equal(JSON.stringify(jobs),before);
  assert.equal(downloadMedia({filename:'wrong.jpg',output:{type:'video'}}),'video');assert.equal(downloadMedia({filename:'a',output:{type:'gif'}}),'image');
  c.dispose();
 });
 await test('cached theme is initial hint, authoritative storage wins and failed write cannot poison it',async()=>{
  const {createTheme}=await core('theme.js');let cached='light',resolve;const chrome=api();chrome.storage.local.get=()=>new Promise(r=>resolve=r);
  const localStorage={getItem:()=>cached,setItem:(k,v)=>cached=v},document={defaultView:{localStorage},documentElement:{dataset:{},classList:{toggle(){}}}};
  const c=createTheme({chrome,document});assert.equal(document.documentElement.dataset.theme,'light');assert.equal(c.store.getState().ready,false);resolve({uiTheme:'blue'});await c.ready;assert.equal(cached,'obsidian');chrome.storage.local.set=async()=>{throw Error('quota')};assert.equal(await c.setTheme('dark'),false);assert.equal(cached,'obsidian');c.dispose();
 });
 await test('palette changes flush once without descendant transitions and rejected/duplicate choices do not flush',async()=>{
  const {createTheme}=await core('theme.js'),chrome=api({uiTheme:'light'}),flushes=[];
  const root={dataset:{},classList:{toggle(key,value){this[key]=value;}}};
  Object.defineProperty(root,'offsetWidth',{get(){flushes.push({theme:root.dataset.theme,dark:root.classList.dark,guard:Object.hasOwn(root.dataset,'themeChanging')});return 1440;}});
  const document={documentElement:root,defaultView:{localStorage:{getItem:()=> 'light',setItem(){}}}};
  const c=createTheme({chrome,document});await c.ready;assert.deepEqual(flushes,[]);
  assert(await c.setTheme('sakura'));assert.deepEqual(flushes,[{theme:'sakura',dark:true,guard:true}]);assert(!Object.hasOwn(root.dataset,'themeChanging'));
  assert(await c.setTheme('sakura'));assert.equal(flushes.length,1);
  assert(await c.setTheme('light'));assert.deepEqual(flushes[1],{theme:'light',dark:false,guard:true});assert(!Object.hasOwn(root.dataset,'themeChanging'));
  chrome.storage.local.set=async()=>{throw Error('quota')};assert.equal(await c.setTheme('obsidian'),false);assert.equal(root.dataset.theme,'light');assert.equal(flushes.length,2);c.dispose();
 });
 await test('theme snapshots retain a single palette commit, settle input, and ignore stale or disposed callbacks',async()=>{
  const {createTheme}=await core('theme.js'),local={uiTheme:'light'},chrome=api(local),frames=[],listeners=[];
  chrome.storage.onChanged={addListener:fn=>listeners.push(fn),removeListener:fn=>listeners.splice(listeners.indexOf(fn),1)};
  chrome.storage.local.set=async patch=>{Object.assign(local,patch);for(const fn of listeners)fn({uiTheme:{newValue:patch.uiTheme}},'local')};
  const root={dataset:{},classList:{toggle(){}}};let reduced=false,cached='light';
  const document={documentElement:root,defaultView:{localStorage:{getItem:()=>cached,setItem:(key,value)=>cached=value},matchMedia:()=>({matches:reduced})},hidden:false,startViewTransition(update){
   let resolveUpdate,finish;const f={run:async()=>{await update();resolveUpdate();},finish:()=>finish(),skips:0};
   f.view={ready:Promise.resolve(),updateCallbackDone:new Promise(r=>resolveUpdate=r),finished:new Promise(r=>finish=r),skipTransition(){f.skips++;finish();}};frames.push(f);return f.view;
  }};
  const c=createTheme({chrome,document});await c.ready;assert.equal(frames.length,0,'first paint never snapshots');
  const save=c.setTheme('sakura');await tick();assert.equal(frames.length,1);assert.equal(root.dataset.theme,'light');assert.equal(cached,'sakura','confirmed preference survives closing the popup before snapshot capture');assert(c.store.getState().saving);
  await frames[0].run();assert(await save);assert.equal(root.dataset.theme,'sakura');assert(!c.store.getState().saving);assert(Object.hasOwn(root.dataset,'themeTransition'));
  await chrome.storage.local.set({uiTheme:'blue'});assert.equal(frames[0].skips,1);assert.equal(frames.length,2);await tick();assert(Object.hasOwn(root.dataset,'themeTransition'),'old finish cannot remove the new fade');
  await chrome.storage.local.set({uiTheme:'dark'});assert.equal(frames[1].skips,1);await frames[2].run();await frames[1].run();assert.equal(root.dataset.theme,'dark','older snapshot cannot repaint over the newer preference');
  frames[2].finish();await tick();assert(!Object.hasOwn(root.dataset,'themeTransition'));
  reduced=true;assert(await c.setTheme('light'));assert.equal(frames.length,3);assert.equal(root.dataset.theme,'light');
  reduced=false;document.hidden=true;assert(await c.setTheme('sakura'));assert.equal(frames.length,3);document.hidden=false;
  root.dataset.mediaTransition='next';assert(await c.setTheme('obsidian'));assert.equal(frames.length,3,'media viewer keeps ownership of its transition');delete root.dataset.mediaTransition;
  document.startViewTransition=()=>{throw Error('capture unavailable')};assert(await c.setTheme('light'));assert.equal(root.dataset.theme,'light');assert(!Object.hasOwn(root.dataset,'themeTransition'));
  document.startViewTransition=update=>{let done;const f={run:async()=>{await update();done();}};f.view={ready:Promise.reject(Error('skipped')),updateCallbackDone:new Promise(r=>done=r),finished:Promise.resolve(),skipTransition(){}};frames.push(f);return f.view;};
  await chrome.storage.local.set({uiTheme:'red'});c.dispose();await frames[3].run();await tick();assert.equal(root.dataset.theme,'light');assert(!Object.hasOwn(root.dataset,'themeTransition'));
 });
 await test('Legacy Red resolves to Sakura on cache/reopen and a failed change preserves the saved preference',async()=>{
  const {createTheme,THEMES}=await core('theme.js'),local={uiTheme:'red'},chrome=api(local);let cached='red';
  const favicon={setAttribute(key,value){this[key]=value;}},firstIcon={...favicon};
  const document={querySelector:()=>favicon,defaultView:{localStorage:{getItem:()=>cached,setItem:(k,v)=>cached=v}},documentElement:{dataset:{},classList:{toggle(){}}}};
  const firstPaint={querySelector:()=>firstIcon,documentElement:{dataset:{},classList:{toggle(){}}}};vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../ui/public/assets/theme-init.js'),'utf8'),{localStorage:{getItem:()=>cached},document:firstPaint});assert.equal(firstPaint.documentElement.dataset.theme,'sakura');assert.equal(firstIcon.href,'./assets/sakura-favicon.svg');
  const c=createTheme({chrome,document});assert(THEMES.includes('sakura'));assert.equal(document.documentElement.dataset.theme,'sakura');await c.ready;
  chrome.storage.local.set=async()=>{throw Error('quota')};assert.equal(await c.setTheme('obsidian'),false);assert.equal(cached,'sakura');assert.equal(document.documentElement.dataset.theme,'sakura');assert.equal(favicon.href,'./assets/sakura-favicon.svg');
  c.dispose();const reopened=createTheme({chrome:api(local),document});await reopened.ready;assert.equal(reopened.store.getState().theme,'sakura');assert.equal(await reopened.setTheme('unrecognized'),false);reopened.dispose();
 });
 await test('portable settings transfer normalizes legacy themes while rejecting an unknown theme',async()=>{
  const {createSettings}=await core('settings.js'),sb={};vm.createContext(sb);vm.runInContext(fs.readFileSync(path.join(__dirname,'../lib/folder_path.js'),'utf8'),sb);
  const local={uiTheme:'red',subfolder:'Keep'},chrome=api(local),c=createSettings({chrome,FolderPath:sb.ImageSaverFolderPath});await c.load();
  const exported=await c.exportPortable();assert.equal(JSON.parse(exported).settings.uiTheme,'sakura');
  assert(await c.prepareImport(JSON.stringify({kind:'MediaLatch settings',version:1,settings:{previewCacheLimitMiB:null}})));assert(await c.applyImport());assert.equal(local.previewCacheLimitMiB,null);
  assert.equal(JSON.parse(await c.exportPortable()).settings.previewCacheLimitMiB,null,'unlimited cache survives a portable settings round trip');
  assert.equal(await c.prepareImport(JSON.stringify({kind:'MediaLatch settings',version:1,settings:{previewCacheLimitMiB:777}})),false);
  assert(await c.prepareImport(JSON.stringify({kind:'MediaLatch settings',version:1,settings:{uiTheme:'blue'}})));assert(await c.applyImport());assert.equal(local.uiTheme,'obsidian');
  assert(await c.prepareImport(JSON.stringify({kind:'MediaLatch settings',version:1,settings:{uiTheme:'red'}})));assert(await c.applyImport());assert.equal(local.uiTheme,'sakura');assert.equal(local.subfolder,'Keep');
  assert.equal(await c.prepareImport(JSON.stringify({kind:'MediaLatch settings',version:1,settings:{uiTheme:'unknown'}})),false);assert.equal(local.uiTheme,'sakura');c.dispose();
 });
 await test('quick failure navigation names exact operation and closes only on success',async()=>{
  const {createQuick}=await core('quick.js'),chrome=api();let url='',closed=0;chrome.tabs.create=async o=>url=o.url;const c=createQuick({chrome,window:{close:()=>closed++}});await c.openSettings('downloads','op-123');assert(new URL(url).searchParams.get('op')==='op-123');assert.equal(closed,1);
 });
 await test('discard refuses during save and retains the latest committed directory after a draft reset',async()=>{
  const {createSettings}=await core('settings.js'),sb={};vm.createContext(sb);vm.runInContext(fs.readFileSync(path.join(__dirname,'../lib/folder_path.js'),'utf8'),sb);
  const chrome=api(),c=createSettings({chrome,FolderPath:sb.ImageSaverFolderPath,setTimeout:()=>0,clearTimeout(){}});await c.load();c.setField('subfolder','Commit');let finish;chrome.storage.local.set=()=>new Promise(r=>finish=r);
  const saving=c.save();await tick();assert.equal(c.discard(),false);c.setField('subfolder','Newer draft');finish();await saving;assert.equal(c.store.getState().dirty,true);assert.equal(c.discard(),true);assert.equal(c.store.getState().subfolder,'Commit');assert.equal(c.store.getState().dirty,false);c.dispose();
 });
 await test('late saved-directory inspection cannot replace the newer saved destination display',async()=>{
  const {createSettings}=await core('settings.js'),sb={};vm.createContext(sb);vm.runInContext(fs.readFileSync(path.join(__dirname,'../lib/folder_path.js'),'utf8'),sb);
  let finish;const gate=new Promise(r=>finish=r),old={name:'Old A',queryPermission:()=>gate},next={name:'New B',queryPermission:async()=>'granted',isSameEntry:async()=>false};
  const c=createSettings({chrome:api({saveDirectoryId:'directory-A'}),FolderPath:sb.ImageSaverFolderPath,directory:{get:async()=>old,set:async()=>{}},chooseDirectory:async()=>next,id:()=> 'B',setTimeout:()=>0,clearTimeout(){}});
  const loading=c.load();await tick();await c.pickDirectory();await c.save();finish('denied');await loading;c.setField('subfolder','draft');c.discard();assert.equal(c.store.getState().saveDirectoryId,'directory-B');assert.equal(c.store.getState().directoryName,'New B');assert.equal(c.store.getState().directoryError,'');c.dispose();
 });
 for(const prepared of [false,true])await test('retry write refusal settles its new feedback attempt and retains '+(prepared?'prepared bytes':'source'),async()=>{
  require('../lib/feedback.js');require('../worker/feedback_tracker.js');require('../lib/media_sources.js');require('../lib/sites.js');require('../worker/download_manager.js');
  let seq=0;const local={},finished=[],tracker=ImageSaverFeedbackTracker.createTracker({storage:{get:async k=>local[k],set:async(k,v)=>{local[k]=structuredClone(v)}},genId:()=> 'op-admission-'+(++seq),getDownloadItem:async()=>null,onFinished:r=>finished.push(structuredClone(r))});
  await tracker.ready();const source='https://example.com/exact.png?signature=preserved',old=await tracker.begin({sourceUrl:source});await tracker.fail(old,{stage:'download',code:'NETWORK_FAILED'});await tracker.flush();
  let data={jobs:[{id:'job-admission',op:old,source,filename:'exact.png',state:'failed',error:'NETWORK_FAILED',createdAt:Date.now(),received:prepared?100:0,total:prepared?100:null,speed:0,prepared}],paused:true},refuse=false,fetches=0;
  const storageError=Error('STORAGE_FAILED'),deps={store:{get:async()=>structuredClone(data),set:async value=>{if(refuse && value.jobs.some(j=>j.state==='queued'))throw storageError;data=structuredClone(value)}},sleep:()=>tick(),verify:async()=>true,remove:async()=>{},newAttempt:j=>tracker.begin({sourceUrl:j.source}),failed:j=>tracker.fail(j.op,{stage:j.prepared?'save':'download',code:j.error}),stage:async()=>{fetches++;throw Error('UNEXPECTED_FETCH')},error:()=>{}};
  const c=MediaLatchDownloads.createManager(deps);await c.ready;refuse=true;await assert.rejects(c.command('retry','job-admission'),e=>e===storageError);await tracker.flush();
  assert.equal(data.jobs[0].op,old);assert.equal(data.jobs[0].state,'failed');assert.equal(data.jobs[0].prepared,prepared);assert.equal(data.jobs[0].source,source);assert.equal(fetches,0);
  const records=await tracker.list();assert.equal(records.filter(r=>!ImageSaverFeedback.isTerminal(r.state)).length,0);const attempt=records.find(r=>r.id!==old);assert.equal(attempt.state,'failed');assert.equal(attempt.failure.code,'STORAGE_FAILED');assert.equal((await tracker.get(old)).failure.code,'NETWORK_FAILED');assert.equal(finished.length,2);
  refuse=false;await c.command('retry','job-admission');await c.drain();assert.equal(data.jobs[0].state,'queued');assert.notEqual(data.jobs[0].op,old);assert.equal(fetches,0);await tracker.flush();assert.equal(finished.length,2);
 });
 await test('simultaneous worker retries create one new attempt',async()=>{
  require('../lib/media_sources.js');require('../lib/sites.js');require('../worker/download_manager.js');let attempts=0,release;
  const gate=new Promise(r=>release=r),job={id:'job-r',op:'op-old',source:'https://example.com/a.png',filename:'a.png',createdAt:1,state:'failed',error:'NETWORK_FAILED',received:0,total:null,speed:0,prepared:false};
  const d={store:{get:async()=>({jobs:[job],paused:true}),set:async()=>{}},id:()=> 'new',remove:async()=>{},verify:async()=>true,newAttempt:async()=>{attempts++;await gate;return 'op-new'}};
  const c=MediaLatchDownloads.createManager(d);await c.ready;const a=c.command('retry','job-r'),b=c.command('retry','job-r');await tick();release();await Promise.allSettled([a,b]);assert.equal(attempts,1);assert.equal((await c.list()).jobs[0].op,'op-new');
 });
 await test('Obsidian persists, imports and reuses the crimson favicon while author crumbs keep provenance',async()=>{
  const {createTheme,THEMES}=await core('theme.js'),{createSettings}=await core('settings.js');
  const local={uiTheme:'obsidian'},chrome=api(local),favicon={setAttribute(k,v){this[k]=v}},document={documentElement:{dataset:{},classList:{toggle(){}}},querySelector:()=>favicon};
  const theme=createTheme({chrome,document});await theme.ready;assert(THEMES.includes('obsidian'));assert.equal(theme.store.getState().theme,'obsidian');assert.equal(favicon.href,'../icons/red-32.png');theme.dispose();
  const sb={};vm.createContext(sb);vm.runInContext(fs.readFileSync(path.join(__dirname,'../lib/folder_path.js'),'utf8'),sb);vm.runInContext(fs.readFileSync(path.join(__dirname,'../lib/sites.js'),'utf8'),sb);
  const old=globalThis.MediaLatchSites;globalThis.MediaLatchSites=sb.MediaLatchSites;
  const c=createSettings({chrome,FolderPath:sb.ImageSaverFolderPath});await c.load();
  assert(await c.prepareImport(JSON.stringify({kind:'MediaLatch settings',version:1,settings:{uiTheme:'obsidian'}})));assert(await c.applyImport());assert.equal(local.uiTheme,'obsidian');
  c.setField('folderOrganizationMode','custom');c.setField('customFolderTemplate','username/{author}/{site}/{author}');c.setField('booruAuthorFolders',true);
  const preview=c.preview('en',c.store.getState(),'danbooru');assert.equal(preview.error,false);assert.equal(preview.kinds.filter(k=>k==='author').length,2);assert(preview.text.includes('uploader'));assert.equal(preview.kinds[preview.text.split('/').indexOf('username')],'layout');
  c.dispose();globalThis.MediaLatchSites=old;
 });
 await test('download selection helper preserves stable IDs, displayed Shift ranges, removal admission and Escape boundaries',async()=>{
  require('../lib/feedback.js');
  const {EMPTY_SELECTION,reconcileSelection,toggleSelectionCard,toggleSelectionItem,selectAllMatching,displayedDownloadIds,canRemoveSelectedJob,partitionSelectedForRemoval,selectedSourceOperations,isSelectionEscapeBlocked}=await core('downloadSelection.js');
  const order=['j1','j2','j3','j4'];
  let sel=toggleSelectionItem(EMPTY_SELECTION,'j1',order,false);
  assert.deepEqual([...sel.ids],['j1']);assert.equal(sel.anchorId,'j1');
  sel=toggleSelectionItem(sel,'j3',order,true);
  assert.deepEqual([...sel.ids],['j1','j2','j3'],'Shift-click selects inclusive displayed range without hidden items');
  assert.equal(sel.anchorId,'j1');
  const cards=[['first'],['album-1','album-2'],['last']];
  const first=toggleSelectionCard(EMPTY_SELECTION,'first',cards,false,true);
  const range=toggleSelectionCard(first,'album-1',cards,true);
  assert.deepEqual([...range.ids],['first','album-1','album-2'],'Gallery Shift range selects the whole target album');
  const album=toggleSelectionCard(EMPTY_SELECTION,'album-2',cards,false,true);
  assert.equal(album.anchorId,'album-1','changing the album slide preserves its card anchor');
  assert.deepEqual([...toggleSelectionCard(album,'last',[cards[0],cards[2]],true).ids],['album-1','album-2','last'],'a collapsed site cannot supply a hidden range anchor');
  assert.deepEqual([...toggleSelectionCard(range,'album-2',cards,false,false).ids],['first'],'unchecking an album deselects all its files');
  const reordered=reconcileSelection(sel,['j4','j3','j1']);
  assert.deepEqual([...reordered.ids],['j1','j3'],'removed j2 reconciled out while j1/j3 survive reorder');
  assert.equal(reordered.anchorId,'j1');
  const all=selectAllMatching(Array.from({length:125},(_,i)=>({id:'m'+i})));
  assert.equal(all.ids.size,125);assert.equal(all.anchorId,null);
  const batches=[{id:'b1',site:'x',count:2,saved:2,failed:0,cancelled:0,skipped:0,remaining:0,createdAt:20},{id:'b2',site:'x',count:1,saved:1,failed:0,cancelled:0,skipped:0,remaining:0,createdAt:10}];
  const jobs=[
   {id:'x-single',site:'x',state:'complete',createdAt:25},
   {id:'x-b1-0',site:'x',batch:'b1',batchIndex:0,state:'complete',createdAt:20},
   {id:'x-b1-1',site:'x',batch:'b1',batchIndex:1,state:'complete',createdAt:19},
   {id:'x-b2-0',site:'x',batch:'b2',batchIndex:0,state:'complete',createdAt:10},
   {id:'r-single',site:'reddit',state:'complete',createdAt:5}
  ];
  assert.deepEqual(displayedDownloadIds({jobs,batches,grouping:'site',gallery:false}),['x-single','x-b1-0','x-b1-1'],'collapsed second batch and collapsed second site are excluded by default');
  assert.deepEqual(displayedDownloadIds({jobs,batches,grouping:'site',gallery:false,groupOpen:{'batch:b1':false,'site:reddit':true}}),['x-single','r-single'],'collapsed batch excluded while expanded site included');
  assert.deepEqual(displayedDownloadIds({jobs,batches,grouping:'site',gallery:true}),['x-single','x-b1-0','x-b1-1','x-b2-0','r-single'],'Gallery shows all listed cards');
  assert.deepEqual(displayedDownloadIds({jobs,batches,grouping:'site',gallery:true,groupOpen:{'site:x':false}}),['r-single'],'Gallery excludes the children of a collapsed site');
  const mix=[
   {id:'ok-done',state:'complete'},
   {id:'ok-arch',state:'complete',archived:true},
   {id:'ok-fail',state:'failed',error:'NETWORK_TIMEOUT'},
   {id:'ok-unmanaged',state:'failed',managed:false,error:'NO_MEDIA'},
   {id:'ok-cancel',state:'cancelled',error:'CANCELLED'},
   {id:'keep-active',state:'receiving'},
   {id:'keep-queued',state:'queued'},
   {id:'keep-uncertain',state:'failed',error:'EXPORT_UNCERTAIN',ready:true}
  ];
  for(const j of mix)assert.equal(canRemoveSelectedJob(j),j.id.startsWith('ok-'),j.id);
  const part=partitionSelectedForRemoval(mix,new Set(mix.map(j=>j.id)));
  assert.deepEqual(part.removableIds,['ok-done','ok-arch','ok-fail','ok-unmanaged','ok-cancel']);
  assert.deepEqual(part.retainedIds,['keep-active','keep-queued','keep-uncertain']);
  const ops=selectedSourceOperations(
   [{id:'a',op:'op-shared',postUrl:'https://x.com/u/status/1'},{id:'b',op:'op-shared',postUrl:'https://x.com/u/status/1'},{id:'c',op:'op-bad',postUrl:'javascript:alert(1)'},{id:'d',op:'op-none'}],
   new Set(['a','b','c','d']),
   new Map(),
   globalThis.ImageSaverFeedback.safePostUrl
  );
  assert.deepEqual(ops,{sourceOps:['op-shared'],missingCount:2});
  const el=selMap=>({closest:s=>selMap[s]||null,getAttribute:k=>selMap['attr:'+k]||null});
  assert.equal(isSelectionEscapeBlocked(el({}),{activeElement:el({}),querySelector:()=>null}),false);
  assert.equal(isSelectionEscapeBlocked(el({'input:not([type="checkbox"]):not([type="radio"]):not([type="button"]),textarea,select,[contenteditable="true"],[role="textbox"],[role="searchbox"],[role="combobox"]':true}),null),true);
  assert.equal(isSelectionEscapeBlocked(el({}),{activeElement:el({}),querySelector:()=>({})}),true);
 });
 console.log(`${passed}/${passed+failed} workflow checks passed`);process.exitCode=failed?1:0;
})().catch(e=>{console.error(e);process.exitCode=1});
