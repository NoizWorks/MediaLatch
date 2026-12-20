const assert=require('node:assert/strict'),crypto=require('node:crypto');
require('../lib/sites.js');require('../lib/feedback.js');require('../lib/cloud_destination.js');require('../lib/cloud_yandex.js');require('../lib/thumbnails.js');require('../lib/folder_path.js');require('../worker/download_manager.js');
const sha=b=>crypto.createHash('sha256').update(b).digest('hex');
const tick=()=>new Promise(r=>setImmediate(r));
async function until(check){const end=Date.now()+3000;while(!check() && Date.now()<end)await tick();assert(check(),'test operation did not reach its expected state');}
(async()=>{
  const saved=(id,extra={})=>({id,op:'op-'+id,filename:id+'.png',state:'complete',createdAt:1,received:1,total:1,prepared:false,source:'',exportUrl:'',sourceKey:'identity-'+id,...extra});
  const startup=(jobs,overrides={})=>{
    let stored={jobs:structuredClone(jobs),paused:true,batches:[]};const writes=[],notices=[];
    const d={store:{get:async()=>structuredClone(stored),set:async(value,delta)=>{writes.push(structuredClone(delta));stored=structuredClone(value);}},remove:async()=>{},sleep:tick,changed:change=>notices.push(change),...overrides};
    return {d,writes,notices,get stored(){return stored},manager:MediaLatchDownloads.createManager(d)};
  };
  const quiet=startup(Array.from({length:5000},(_,i)=>saved('job-quiet-'+i,{archived:i%2===0})));
  await quiet.manager.ready;await quiet.manager.drain();
  assert.deepEqual(quiet.writes,[{upsert:[]}],'unchanged terminal and archived startup only commits metadata');
  assert.equal(quiet.stored.jobs.length,5000);assert.equal(quiet.stored.jobs.at(-1).id,'job-quiet-4999');
  assert.deepEqual(quiet.notices,[undefined],'startup keeps its full invalidation even with zero changed jobs');
  const obsolete=startup([saved('job-untouched'),saved('job-obsolete',{shareSource:'https://media.test/private?sig=exact'})]);
  await obsolete.manager.ready;await obsolete.manager.drain();
  assert.deepEqual(obsolete.writes[0].upsert.map(j=>j.id),['job-obsolete']);assert(!('shareSource' in obsolete.stored.jobs[1]));
  assert.deepEqual(obsolete.notices,[undefined],'a single reconciled startup job is not a partial initial snapshot');
  let failWrite=true,attached=0,completed=0;const retryWrite=startup([saved('job-recover',{state:'exporting',downloadId:61,exportUrl:'blob:owned'})],{search:async()=>({id:61,state:'complete',filename:'actual.png'}),attach:async()=>attached++,complete:async()=>completed++});
  const persist=retryWrite.d.store.set;retryWrite.d.store.set=async(v,delta)=>{if(failWrite){failWrite=false;throw Error('STORAGE_FAILED')}return persist(v,delta)};
  await assert.rejects(retryWrite.manager.ready,/STORAGE_FAILED/);await retryWrite.manager.ready;await retryWrite.manager.drain();
  assert.equal(attached,1);assert.equal(completed,1);assert.deepEqual(retryWrite.writes[0].upsert.map(j=>j.id),['job-recover']);
  assert.equal(retryWrite.stored.jobs[0].actualFilename,'actual.png');assert.deepEqual(retryWrite.notices,[undefined]);
  let refuse=true;const attempts=[],finished=[];
  const partial=startup([saved('job-first',{state:'exporting',downloadId:71,exportUrl:'blob:first'}),saved('job-second',{state:'exporting',downloadId:72,exportUrl:'blob:second'})],{
    search:async id=>({id,state:'complete',filename:'actual-'+id+'.png'}),recoverAttempt:async j=>{attempts.push(j.id);if(j.id==='job-second' && refuse){refuse=false;throw Error('TEMPORARY')}return 'restored-'+j.id},attach:async()=>{},complete:async j=>finished.push(j.id)
  });
  await assert.rejects(partial.manager.ready,/TEMPORARY/);await partial.manager.ready;await partial.manager.drain();
  assert.deepEqual(partial.writes[0].upsert.map(j=>j.id),['job-first','job-second']);assert.deepEqual(finished,['job-first','job-second']);
  assert.deepEqual(attempts,['job-first','job-second','job-second']);assert.equal(partial.stored.jobs[1].op,'restored-job-second');
  console.log('PASS startup dirty-job persistence, full initial invalidation, final-write and mid-recovery retries');
  for(const size of [0,1,55,56,63,64,65,1048575,1048576,1048577]){
    const data=crypto.randomBytes(size);assert.equal(await MediaLatchCloudYandex.sha256(new Blob([data])),sha(data),'SHA boundary '+size);
  }
  assert.equal(await MediaLatchCloudYandex.sha256(new Blob(['abc'])),'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  const data=Buffer.alloc(33*1048576+57,0xa7),file=new Blob([data]);let largest=0;
  const bounded={size:file.size,arrayBuffer:()=>{throw Error('WHOLE_FILE_READ');},slice:(a,b)=>{largest=Math.max(largest,b-a);return file.slice(a,b);}};
  const hash=sha(data),client=MediaLatchCloudYandex.createYandex({http:{call:async()=>({status:200,body:{type:'file',size:file.size,sha256:hash}})},token:async()=>'',digest:()=>{throw Error('WHOLE_FILE_DIGEST');}});
  assert.equal(await client.reconcile({path:'app:/large.mp4'},bounded),'complete');assert(largest<=1048576);
  const wrong=MediaLatchCloudYandex.createYandex({http:{call:async()=>({status:200,body:{type:'file',size:file.size,sha256:'0'.repeat(64)}})}});
  assert.equal(await wrong.reconcile({path:'app:/large.mp4'},bounded),'unknown');
  const abort=new AbortController();abort.abort();await assert.rejects(MediaLatchCloudYandex.sha256(file,abort.signal),/CANCELLED/);
  console.log('PASS bounded SHA-256: vectors, block/slice boundaries, >32MiB exact and wrong digest, cancellation');

  const base={id:'job-old',op:'old',source:'https://media.test/file.png?sig=exact',selectedPage:'https://x.com',postUrl:'https://x.com/test/status/1000',directoryId:'',createdAt:10,state:'complete',filename:'old.png',prepared:false,received:1,total:1};
  let stored={jobs:[base],batches:[],paused:true},writes=[],id=0;
  const manager=MediaLatchDownloads.createManager({store:{get:async()=>structuredClone(stored),set:async(v,delta)=>{stored=structuredClone(v);writes.push(structuredClone(delta));}},id:()=>String(++id),sleep:tick,remove:async()=>{},failed:async()=>{}});
  await manager.ready;
  const pending=manager.enqueue({url:base.source,filename:'new.png'},{selectedPage:base.selectedPage,postUrl:base.postUrl}).catch(e=>e.message);
  await until(()=>stored.jobs.length>=2);
  const match=(await manager.list()).jobs.find(j=>j.id==='job-1');assert.equal(match.previousSavedAt,10);assert(!('source' in match));assert.equal(writes.at(-1).upsert.length,1);
  await manager.command('cancel','job-1');assert.equal(await pending,'CANCELLED');await manager.drain();
  const other=manager.enqueue({url:base.source,filename:'other.png'},{selectedPage:base.selectedPage,postUrl:'https://x.com/test/status/1001'}).catch(e=>e.message);
  await until(()=>stored.jobs.length>=3);assert.equal((await manager.list()).jobs[0].previousSavedAt,undefined);await manager.command('cancel','job-2');await other;await manager.drain();
  async function advisory(meta,url=base.source){
    const before=stored.jobs.length,task=manager.enqueue({url,filename:'repeat.png'},meta).catch(e=>e.message);
    await until(()=>stored.jobs.length>before);const job=(await manager.list()).jobs[0];
    await manager.command('cancel',job.id);await task;await manager.drain();return job.previousSavedAt;
  }
  assert.equal(await advisory({selectedPage:base.selectedPage,postUrl:base.postUrl},base.source+'-different-signature'),undefined);
  assert.equal(await advisory({selectedPage:base.selectedPage,postUrl:base.postUrl,directoryId:'other-folder'}),undefined);
  assert.equal(await advisory({selectedPage:base.selectedPage}),undefined,'an acquisition origin is not proof of a post');
  const destination={kind:'cloud',provider:'google_drive',account:'account-a',issuer:'client-a',root:'MediaLatch'};
  stored.jobs.push({...base,id:'job-cloud',destination,sourceKey:stored.jobs[0].sourceKey,createdAt:20});
  const cloudManager=MediaLatchDownloads.createManager({store:{get:async()=>structuredClone(stored),set:async v=>{stored=structuredClone(v);}},id:()=>String(++id),sleep:tick,remove:async()=>{},failed:async()=>{}});
  await cloudManager.ready;
  for(const [account,expected] of [['account-a',20],['account-b',undefined]]){
    const before=stored.jobs.length,task=cloudManager.enqueue({url:base.source,filename:'cloud.png'},{selectedPage:base.selectedPage,postUrl:base.postUrl,destination:{...destination,account}}).catch(e=>e.message);
    await until(()=>stored.jobs.length>before);const job=(await cloudManager.list()).jobs[0];assert.equal(job.previousSavedAt,expected);
    await cloudManager.command('cancel',job.id);await task;await cloudManager.drain();
  }
  console.log('PASS exact prior-save advisory, no source leakage, one-job durable delta, repeat remains available');

  const {createDownloads}=await import('../ui/src/core/downloads.js');let listener,calls=0;
  const chrome={runtime:{id:"own",sendMessage:async()=>{calls++;return {success:true,jobs:[{id:'job-a',filename:'a.png',state:'receiving',createdAt:1,received:0}],batches:[],paused:false};},onMessage:{addListener:fn=>listener=fn,removeListener(){}}}};
  const queue=createDownloads({chrome});await queue.load();
  listener({action:'DOWNLOADS_CHANGED',change:{job:{...queue.store.getState().jobs[0],received:99},batches:[],paused:false}},{id:"own"});
  assert.equal(calls,1);assert.equal(queue.store.getState().jobs[0].received,99);
  listener({action:'DOWNLOADS_CHANGED'});await tick();assert.equal(calls,2);queue.dispose();
  const guarded=createDownloads({chrome});await guarded.load();const initial=calls;
  for(const sender of [{id:'foreign'},{id:'own',tab:{id:1}},{id:'own',url:'chrome-extension://own/offscreen.html'}]){
    listener({action:'DOWNLOADS_CHANGED',change:{job:{id:'job-a',received:777},batches:[],paused:false}},sender);await tick();
    assert.notEqual(guarded.store.getState().jobs[0].received,777);
  }
  assert.equal(calls,initial+3);guarded.dispose();
  console.log('PASS committed progress delta avoids full IPC; ordinary invalidation reloads safely');

  const progressFixture=async()=>{
    let receive,reads=0,answer,removeReply;
    const rows=[saved('job-first',{state:'receiving',postUrl:'https://x.com/a/status/123'}),saved('job-removed'),saved('job-last',{state:'receiving'})];
    const controller=createDownloads({chrome:{runtime:{id:'own',getURL:p=>'chrome-extension://own/'+p,sendMessage:async m=>{
      if(m.action==='DOWNLOADS_COMMAND')return new Promise(r=>{removeReply=r});
      reads++;return answer?answer():{success:true,jobs:rows,batches:[],paused:false};
    },onMessage:{addListener:fn=>receive=fn,removeListener:fn=>assert.equal(fn,receive)}}}});
    await controller.load();
    return {controller,rows,get reads(){return reads},set answer(fn){answer=fn},replyRemove:r=>removeReply(r),delta(job,over={},sender={id:'own',url:'chrome-extension://own/background.js'}){receive({action:'DOWNLOADS_CHANGED',change:{job,batches:[],paused:false,...over}},sender)}};
  };
  const delta=await progressFixture(),previous=delta.controller.store.getState().jobs;
  const stableView=delta.controller.view.getState(),otherRow=delta.controller.job('job-last');
  delta.delta({...previous[0],received:9,postUrl:undefined},{transferOnly:true});
  assert.equal(delta.controller.view.getState(),stableView,'a byte-only delta leaves the list and filter snapshot stable');
  assert.equal(delta.controller.job('job-first').received,9,'the active row observes new bytes');
  assert.equal(delta.controller.job('job-last'),otherRow,'other rows keep their identity');
  let latest=delta.controller.store.getState().jobs;
  assert.notEqual(latest,previous);assert.equal(previous[0].received,1,'progress never mutates a previous observable snapshot');
  assert.equal(latest[0].postUrl,previous[0].postUrl,'same operation retains its proven post URL');
  assert.equal(latest[1],previous[1]);assert.equal(latest[2],previous[2]);
  assert.deepEqual(latest.map(j=>j.id),previous.map(j=>j.id),'progress preserves peers and producer order');
  delta.delta({...latest[0],op:'replacement-op',postUrl:undefined});
  assert.equal(delta.controller.store.getState().jobs[0].postUrl,undefined,'a different operation never borrows a previous post URL');
  delta.delta({...latest[0],postUrl:'https://x.com/b/status/456'});
  assert.equal(delta.controller.store.getState().jobs[0].postUrl,'https://x.com/b/status/456');
  assert.equal(delta.reads,1,'known committed progress does not read the full list');
  delta.controller.setFilters({q:'job-last'});assert.deepEqual(delta.controller.visible().map(j=>j.id),['job-last'],'progress does not trim searchable history');
  delta.delta({...latest[0],received:777},{paused:'false'});await tick();assert.equal(delta.reads,2);assert.notEqual(delta.controller.store.getState().jobs[0].received,777);
  delta.delta({id:'unknown',received:777});await tick();assert.equal(delta.reads,3);assert(!delta.controller.store.getState().jobs.some(j=>j.id==='unknown'));
  let releaseRead;delta.answer=()=>new Promise(r=>{releaseRead=r});const pendingSnapshot=delta.controller.load();
  delta.delta({...latest[0],received:777});assert.equal(delta.reads,4,'delta during a pending snapshot queues one reload');
  delta.answer=()=>({success:true,jobs:delta.rows,batches:[],paused:false});releaseRead({success:true,jobs:delta.rows,batches:[],paused:false});await pendingSnapshot;await tick();
  assert.equal(delta.reads,5);assert.notEqual(delta.controller.store.getState().jobs[0].received,777,'in-flight progress cannot overwrite snapshot ordering');delta.controller.dispose();
  for(const success of [true,false]){
    const f=await progressFixture(),clearing=f.controller.command('clearFinished');
    assert.deepEqual(f.controller.store.getState().jobs.map(j=>j.id),['job-first','job-last']);
    f.delta({...f.rows[1],received:8});
    assert(!f.controller.store.getState().jobs.some(j=>j.id==='job-removed'),'progress cannot resurrect a pending removal');
    f.replyRemove({success});await clearing;
    f.delta({...f.rows[0],received:10});
    assert.equal(f.controller.store.getState().jobs.some(j=>j.id==='job-removed'),!success,'acknowledged deletion stays hidden; a refused deletion returns');
    assert.equal(f.controller.store.getState().error,success?'':'downloads.commandFailed');
    if(success){f.rows.splice(1,1);await f.controller.load();assert.equal(f.controller.store.getState().jobs.length,2,'a committed snapshot retires the deletion guard');}
    f.controller.dispose();
  }
  {
    const f=await progressFixture(),stale=f.rows.filter(j=>j.id!=='job-removed');
    let releaseSnapshot;
    f.answer=()=>new Promise(resolve=>{releaseSnapshot=()=>resolve({success:true,jobs:stale,batches:[],paused:false});});
    const clearing=f.controller.command('clearFinished');
    f.replyRemove({success:true});await tick();
    assert.equal(f.reads,2,'bulk clear starts one refresh after the command settles');
    const latest=[{...stale[0],received:88},stale[1]];
    f.answer=()=>({success:true,jobs:latest,batches:[],paused:false});
    f.delta(latest[0]);releaseSnapshot();
    await clearing;await tick();
    assert.equal(f.controller.store.getState().jobs[0].received,88,'progress arriving during the final bulk refresh survives its older snapshot');
    assert.equal(f.reads,3,'only a concurrent change requires a second snapshot');
    f.controller.dispose();
  }
  {
    let receive,rows=[saved('job-ok',{op:'original-ok'}),saved('job-refused',{op:'original-refused'}),saved('job-active',{state:'receiving'})];
    const replies=new Map(),calls=[];
    const controller=createDownloads({chrome:{runtime:{id:'own',sendMessage:async m=>{
      if(m.action==='DOWNLOADS_LIST')return {success:true,jobs:rows,batches:[],paused:false};
      calls.push(m.id);return new Promise(resolve=>replies.set(m.id,resolve));
    },onMessage:{addListener:fn=>receive=fn,removeListener(){}}}}});
    await controller.load();
    const clearing=controller.command('clearFinished');
    assert.deepEqual(controller.store.getState().jobs.map(j=>j.id),['job-active']);
    rows=[{...rows[0],op:'later-ok'},rows[1],rows[2],saved('job-later')];
    receive({action:'DOWNLOADS_CHANGED',change:{job:rows[0],batches:[],paused:false}},{id:'own'});
    replies.get('job-ok')({success:true});await tick();
    assert.deepEqual(controller.store.getState().dismissedIds,['original-ok'],'success immediately dismisses the selected operation');
    assert.deepEqual(controller.store.getState().jobs.map(j=>j.id),['job-active'],'a worker update cannot resurrect pending removals');
    replies.get('job-refused')({success:false});assert.equal(await clearing,false);
    assert.deepEqual(calls,['job-ok','job-refused'],'only the selected snapshot is sent to the worker');
    assert.deepEqual(controller.store.getState().jobs.map(j=>j.id),['job-refused','job-active','job-later']);
    assert.equal(controller.store.getState().error,'downloads.commandFailed');
    const retry=controller.command('clearFinished');
    assert.deepEqual(calls,['job-ok','job-refused','job-refused','job-later']);
    replies.get('job-refused')({success:true});replies.get('job-later')({success:true});assert.equal(await retry,true);
    assert.deepEqual(controller.store.getState().dismissedIds,['original-ok','original-refused','op-job-later']);
    controller.dispose();
  }
  for(const jobs of [undefined,null,{}]){
    const f=await progressFixture(),previous=f.controller.store.getState().jobs;
    f.answer=()=>({success:true,jobs,batches:[],paused:false});await f.controller.load();
    assert.equal(f.controller.store.getState().status,'error','malformed successful snapshots are refused');
    assert.equal(f.controller.store.getState().error,'downloads.unavailable');
    assert.equal(f.controller.store.getState().jobs,previous,'refusal retains the exact valid snapshot');
    assert.equal(previous.length,3);assert.equal(previous[0].id,'job-first');
    assert.doesNotThrow(()=>f.delta({...previous[0],received:42}),'owned progress after a malformed reply retains a valid internal baseline');
    assert.equal(f.controller.store.getState().jobs[0].received,42);assert.equal(previous[0].received,1);
    assert.equal(f.reads,2,'the known owned update uses the last valid snapshot without an unsolicited reload');
    f.answer=()=>({success:true,jobs:f.rows,batches:[],paused:false});await f.controller.load();
    assert.equal(f.controller.store.getState().status,'ready');assert.equal(f.controller.store.getState().error,'');f.controller.dispose();
  }
  console.log('PASS progress snapshots: immutable peers/order, post ownership, searchable history, fallback reads, removal guards and malformed-list recovery');

  const {createSettings}=await import('../ui/src/core/settings.js');let values={},fail=false;
  const api={storage:{local:{get:async d=>({...structuredClone(d),...structuredClone(values)}),set:async p=>{if(fail)throw Error('REFUSED');Object.assign(values,structuredClone(p));}}},runtime:{}};
  const settings=createSettings({chrome:api,FolderPath:ImageSaverFolderPath,setTimeout:()=>0,clearTimeout(){}});await settings.load();
  settings.setField('subfolder','Art');settings.setField('filenameTemplate','date+site');assert(await settings.writePreset('Art collection'));
  assert.equal(values.subfolder,undefined,'preset write does not save form');assert(!JSON.stringify(values).includes('saveDirectoryId'));
  settings.discard();settings.setProfile('google_drive');assert(settings.applyPreset('Art collection'));assert.equal(settings.store.getState().subfolder,'Art');
  assert.equal(values.savingProfileGoogleDrive,undefined);settings.discard();assert(settings.applyPreset('Art collection',true));await settings.save();
  assert.equal(values.subfolder,'Art');assert.equal(values.savingProfileGoogleDrive.subfolder,'Art');assert.equal(values.savingProfileYandexDisk.subfolder,'Art');
  const backup=await settings.exportPortable();assert(backup && JSON.parse(backup).settings.namedSavingPresetsV1.length===1);
  const hostile=JSON.parse(backup);hostile.settings.namedSavingPresetsV1[0].policy.token='secret';assert.equal(await settings.prepareImport(JSON.stringify(hostile)),false);
  const reloaded=createSettings({chrome:api,FolderPath:ImageSaverFolderPath,setTimeout:()=>0,clearTimeout(){}});await reloaded.load();assert.equal(reloaded.store.getState().presets.length,1);
  fail=true;assert.equal(await reloaded.writePreset('New'),false);assert.equal(reloaded.store.getState().presets.length,1);fail=false;
  assert(await reloaded.writePreset('Art collection',true));assert.equal(values.namedSavingPresetsV1.length,0);settings.dispose();reloaded.dispose();
  const boundedPresets=createSettings({chrome:api,FolderPath:ImageSaverFolderPath,setTimeout:()=>0,clearTimeout(){}});await boundedPresets.load();
  for(let n=0;n<12;n++)assert(await boundedPresets.writePreset('Preset '+n));
  assert.equal(await boundedPresets.writePreset('Thirteenth'),false);assert.equal(values.namedSavingPresetsV1.length,12);
  assert.deepEqual(boundedPresets.store.getState().presetError,{key:'saving.presetsFull',vars:{limit:12}},'count limit explains how to recover');
  assert(await boundedPresets.writePreset('PRESET 0'));assert.equal(values.namedSavingPresetsV1.length,12,'case-insensitive replace');
  assert.equal(boundedPresets.store.getState().presetError,'','replacement clears the previous limit error');
  assert.equal(await boundedPresets.writePreset('x'.repeat(49)),false);boundedPresets.dispose();
  const adjusted=createSettings({chrome:api,FolderPath:ImageSaverFolderPath,setTimeout:()=>0,clearTimeout(){}});await adjusted.load();adjusted.setField('subfolder','Art ');
  assert(await adjusted.writePreset('Preset 1'));assert.equal(values.namedSavingPresetsV1.find(p=>p.name==='Preset 1').policy.subfolder,'Art');assert.equal(adjusted.store.getState().subfolder,'Art ','storing a canonical preset leaves the editable draft intact');
  adjusted.setField('subfolder','x'.repeat(300));assert(await adjusted.writePreset('Preset 1',true),'removing a stored preset does not validate an unrelated invalid draft');adjusted.dispose();
  values={};const largePresets=createSettings({chrome:api,FolderPath:ImageSaverFolderPath,setTimeout:()=>0,clearTimeout(){}});await largePresets.load();
  largePresets.setField('subfolder','x'.repeat(120));
  largePresets.setField('siteSubfolderOverrides',Object.fromEntries(Array.from({length:32},(_,n)=>['site'+n,'a'.repeat(40)])));
  let refused=false;
  for(let n=0;n<12;n++){
    const before=JSON.stringify(values.namedSavingPresetsV1 || []);
    if(!await largePresets.writePreset('Large '+n)){assert.equal(largePresets.store.getState().presetError,'saving.presetsTooLarge');assert.equal(JSON.stringify(values.namedSavingPresetsV1),before,'size refusal preserves the saved library');refused=true;break;}
  }
  assert(refused,'valid presets can reach the payload limit before the count limit');
  assert(await largePresets.writePreset('Large 0',true),'removal remains available after a size refusal');largePresets.dispose();
  console.log('PASS named presets: reload, current/all drafts, explicit Save/Discard, portable validation, write refusal, removal');

  const idb=require('./helpers/idb.cjs')(),small=MediaLatchThumbnails.database(idb),originals=MediaLatchThumbnails.originals(idb);
  const webp='data:image/webp;base64,'+Buffer.from('RIFF1234WEBPsample').toString('base64');await small.put({id:'job-a',op:'a',data:webp,createdAt:1});await originals.put('job-a','a',new Blob(['abc']),'image/png');
  assert.equal((await small.stats()).count,1);assert.equal((await originals.stats()).bytes,3);
  idb.fail=true;await assert.rejects(originals.clear(),/IDB_ABORT/);assert.equal((await originals.stats()).bytes,3);
  await Promise.all([small.clear(),originals.clear()]);assert.equal((await small.stats()).count,0);assert.equal((await originals.stats()).count,0);
  console.log('PASS disposable cache counts/bytes and clear transaction refusal');
})().catch(e=>{console.error(e);process.exitCode=1;});
