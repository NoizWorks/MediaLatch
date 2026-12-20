// Production archive APIs: no source authority crosses a backup, failed writes retain prior data.
const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
require('../lib/feedback.js');require('../lib/sites.js');require('../worker/statistics.js');require('../worker/download_manager.js');
const idbDouble=require('./helpers/idb.cjs');
const rec=(id,at=1)=>({id:'backup-'+id,createdAt:at,updatedAt:at,state:'complete',site:'x',filename:'private.jpg',output:{type:'pic',ext:'.jpg',mime:'image/jpeg',evidence:'verified_mime',sizeBytes:12,sizeKind:'measured'}});
async function main(){
  let clock=1000,enabled=true;
  const idb=idbDouble(),stats=MediaLatchStatistics.createStatistics({indexedDB:idb,now:()=>clock,legacy:async()=>null,isEnabled:async()=>enabled});
  await stats.record(rec('old'));const backup=JSON.parse(JSON.stringify(await stats.backup()));
  assert.equal(backup.stats.total,1);assert(!/filename|private|postUrl|sourceHost/.test(JSON.stringify(backup)));
  await stats.record(rec('second'));assert.equal((await stats.list()).stats.total,2);
  for(const bad of [null,{...backup,version:2},{...backup,sites:{}},(()=>{const b=structuredClone(backup);b.stats.total=-1;return b})(),(()=>{const b=structuredClone(backup);b.sites.x.types.pic.total=1.5;return b})(),(()=>{const b=structuredClone(backup);b.sites.x.total=4;return b})(),(()=>{const b=structuredClone(backup);b.stats.source='https://secret/';return b})()]){
    await assert.rejects(stats.restore(bad),/BACKUP_INVALID/);assert.equal((await stats.list()).stats.total,2);
  }
  idb.fail=true;await assert.rejects(stats.restore(backup),/IDB_ABORT/);assert.equal((await stats.list()).stats.total,2);
  await stats.restore(backup);await stats.restore(backup);assert.equal((await stats.list()).stats.total,1,'repeat restore replaces, never adds');
  await stats.record(rec('old'));await stats.record(rec('second'));assert.equal((await stats.list()).stats.total,1,'old replay excluded by restoration boundary');
  clock+=10;await stats.record(rec('new',clock));assert.equal((await stats.list()).stats.total,2);
  enabled=false;await stats.restore(backup);await stats.record(rec('disabled',clock+1));assert.equal((await stats.list()).stats.total,1,'restore never enables recording');
  let stored={jobs:[],paused:true,batches:[]},fail=false,sideEffects=0;
  const deps={store:{get:async()=>structuredClone(stored),set:async x=>{if(fail)throw Error('DISK_FULL');stored=structuredClone(x)}},id:()=> 'unused',sleep:async()=>{},export:()=>sideEffects++,stage:()=>sideEffects++,search:()=>sideEffects++,complete:()=>sideEffects++,attach:()=>sideEffects++,failed:()=>sideEffects++};
  let manager=MediaLatchDownloads.createManager(deps);await manager.ready;
  const row={id:'job-backup',filename:'имя файла.jpg',state:'complete',createdAt:10,total:12,site:'x',downloadId:99,source:'https://private/?token=secret',directoryId:'grant',exportUrl:'blob:secret',prepared:true};
  const history={format:'medialatch-history',version:1,jobs:[row,{...row,id:'job-failed',state:'failed'}]};
  for(const bad of [{...history,version:2},{...history,jobs:[{...row,id:['job-backup']}]},{...history,jobs:[{...row,id:{value:'job-backup'}}]},{...history,jobs:[row,{...row,id:'job-bad',filename:'C:/secret.jpg'}]},{...history,jobs:[row,row]},{...history,jobs:[{...row,state:'receiving'}]},{...history,jobs:[{...row,total:Number.MAX_SAFE_INTEGER+1}]}]){
    await assert.rejects(manager.restoreHistory(bad),/BACKUP_INVALID/);assert.equal((await manager.list()).jobs.length,0);
  }
  fail=true;await assert.rejects(manager.restoreHistory(history),/DISK_FULL/);fail=false;assert.equal((await manager.list()).jobs.length,0);
  assert.equal(await manager.restoreHistory(history),2);assert.equal(await manager.restoreHistory(history),0);
  assert.equal((await manager.list()).jobs.length,2);assert.equal(stored.paused,true);
  const exported=JSON.stringify(await manager.backupHistory());assert(!/secret|downloadId|directoryId|exportUrl|prepared|source/.test(exported));
  for(const j of (await manager.list()).jobs){assert(j.archived);assert.equal(j.downloadId,null);assert.equal(j.ready,false)}
  await assert.rejects(manager.command('retry','job-failed'),/INVALID_STATE/);
  manager=MediaLatchDownloads.createManager(deps);await manager.ready;assert.equal((await manager.list()).jobs.length,2);assert.equal(sideEffects,0,'restart never reconciles, fetches or counts archive rows');
  await manager.command('remove','job-backup');assert.equal((await manager.list()).jobs.length,1);
  const {historyWindow,jobActions,createDownloads}=await import(require('node:url').pathToFileURL(require('node:path').resolve('ui/src/core/downloads.js')));
  assert.deepEqual(jobActions((await manager.list()).jobs[0]),[]);
  const large=Array.from({length:5000},(_,n)=>({id:'job-'+n,op:'op-'+n,filename:n+'.jpg',state:'complete',createdAt:n}));large.push({id:'active',state:'receiving',createdAt:-1});
  const window=historyWindow(large,100,'op-0');assert.equal(window.length,102);assert(window.some(j=>j.id==='job-0'));assert(window.some(j=>j.id==='active'));assert(window.some(j=>j.id==='job-4999'));
  const post=Array.from({length:40},(_,n)=>({id:'post-file-'+n,batch:'whole-post',state:'complete',createdAt:50+n}));
  const whole=historyWindow([...post,{id:'single',state:'complete',createdAt:100}],10);
  assert.equal(whole.length,41,'a window boundary never cuts an admitted post in half');
  const originalOrder=[{id:'old',state:'complete',createdAt:1},{id:'new',state:'complete',createdAt:2}];
  assert.deepEqual(historyWindow(originalOrder,100),originalOrder,'windowing preserves producer order and cached preview selection');
  const controller=createDownloads({chrome:{runtime:{sendMessage:async()=>({success:true,jobs:large,paused:false}),onMessage:{addListener(){},removeListener(){}}}}});await controller.load();controller.setFilters({q:'1.jpg'});assert(controller.visible().some(j=>j.filename==='1.jpg'),'filter searches hidden history');controller.dispose();
  // Run the actual message branch: exact extension page, full validation and active-work refusal.
  const source=fs.readFileSync('worker/download_commands.js','utf8'),start=source.indexOf("    if (action === 'DATA_BACKUP'"),end=source.indexOf("    if (action === 'STATISTICS_LIST'",start);assert(start>0 && end>start);
  let listener,active=false;
  const sandbox={TextEncoder,statistics:stats,downloadManager:{...manager,activityCount:()=>active?1:0},feedbackTracker:{list:async()=>[]},FeedbackLib:ImageSaverFeedback,MediaLatchStatistics,MediaLatchDownloads,chrome:{runtime:{id:'test',getURL:p=>'chrome-extension://test/'+p}},setListener:fn=>listener=fn};
  vm.runInNewContext('setListener((message,sender,sendResponse)=>{const action=message.action;'+source.slice(start,end)+'});',sandbox);
  const sender={id:'test',url:'chrome-extension://test/popup/popup.html'},send=(message,from=sender)=>new Promise(resolve=>listener(message,from,resolve));
  assert.equal((await send({action:'DATA_BACKUP',kind:'statistics'},{id:'test',url:'https://x.com/'})).error,'FORBIDDEN');
  assert.equal((await send({action:'DATA_BACKUP',kind:'history'},{id:'test',url:'chrome-extension://test/popup/quick.html'})).error,'FORBIDDEN');
  assert.equal((await send({action:'DATA_VALIDATE',kind:'statistics',text:JSON.stringify(backup)})).count,1);
  assert.equal((await send({action:'DATA_RESTORE',kind:'statistics',text:'{broken'})).error,'BACKUP_INVALID');
  assert.equal((await send({action:'DATA_VALIDATE',kind:'history',text:' '.repeat(32*1024*1024+1)})).error,'BACKUP_INVALID');
  const unicode=JSON.stringify({format:'medialatch-history',version:1,jobs:[],padding:'漢'.repeat(12*1024*1024)});
  assert(unicode.length<32*1024*1024 && Buffer.byteLength(unicode)>32*1024*1024);
  assert.equal((await send({action:'DATA_VALIDATE',kind:'history',text:unicode})).error,'BACKUP_INVALID','file-byte limit also applies to Unicode messages');
  sandbox.downloadManager.backupHistory=async()=>JSON.parse(unicode);
  assert.equal((await send({action:'DATA_BACKUP',kind:'history'})).error,'BACKUP_TOO_LARGE','an exported copy must fit the chooser byte limit');
  active=true;assert.equal((await send({action:'DATA_RESTORE',kind:'statistics',text:JSON.stringify(backup)})).error,'BACKUP_ACTIVE');active=false;
  assert((await send({action:'DATA_RESTORE',kind:'statistics',text:JSON.stringify(backup)})).success);
  const {createStatistics}=await import(require('node:url').pathToFileURL(require('node:path').resolve('ui/src/core/statistics.js')));
  const page=createStatistics({chrome:{runtime:{sendMessage:async m=>m.action==='STATISTICS_LIST'?{success:true,...await stats.list()}:send(m),onMessage:{addListener(){},removeListener(){}}},storage:{local:{get:async()=>({historyEnabled:false})},onChanged:{addListener(){},removeListener(){}}}}});await page.ready;
  await page.prepareRestore('statistics',JSON.stringify(backup));assert.equal(page.store.getState().pendingRestore.count,1);
  active=true;assert.equal(await page.restoreData(),false);assert.equal(page.store.getState().transferError,'data.active');assert(page.store.getState().pendingRestore,'failed restore retains selected backup');active=false;
  assert.equal(await page.restoreData(),true);assert.equal(page.store.getState().pendingRestore,null);assert.equal(page.store.getState().enabled,false);page.dispose();
  console.log('PASS local data: strict validation, atomic aborts, replace/add idempotence, replay fences, archive-only restart, trusted sender, 5000-row window and recovery');
}
main().catch(error=>{console.error(error);process.exitCode=1});
