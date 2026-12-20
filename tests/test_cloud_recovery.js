'use strict';
// Production cloud boundaries under delayed commits, account switches and reordered UI replies. No real credentials or network.
const assert=require('node:assert/strict'),crypto=require('node:crypto');
for(const f of ['folder_path','cloud_destination','cloud_http','cloud_drive','cloud_yandex','cloud_export'])require('../lib/'+f);
require('../worker/cloud_accounts');
require('../worker/download_manager');
const {memoryStore,driveServer,yandexServer,json}=require('./helpers/cloud_fakes.cjs');
const ISSUER='123456-abcdefgh.apps.googleusercontent.com',TOKEN='ya29.test-token-value-0123456789';
const failures=[];
async function test(name,fn){try{await fn();console.log('PASS '+name);}catch(e){failures.push(name);console.error('FAIL '+name+'\n'+e.stack);}}
const tick=()=>new Promise(r=>setTimeout(r,2));
const until=async fn=>{for(let i=0;i<300;i++){const r=await fn();if(r)return r;await tick();}throw Error('Timed out');};
const dest=p=>({kind:'cloud',provider:p,account:p==='google_drive'?'perm-1':'ya-1',issuer:p==='google_drive'?ISSUER:'a'.repeat(32),root:MediaLatchCloud.ROOT[p]});
function rig(provider,store=memoryStore()){
  const server=provider==='google_drive'?driveServer():yandexServer(),blob=new Blob(['validated bytes']);let puts=0;
  const job={id:'job-proof',op:'op-proof',filename:'Images/proof.png',mime:'image/png',total:blob.size,destination:dest(provider)};
  const deps={store,FolderPath:ImageSaverFolderPath,file:async()=>blob,fetch:server.fetch,sleep:async()=>{},token:async()=>provider==='google_drive'?TOKEN:'y0_valid_token_value_1234567890',digest:b=>crypto.subtle.digest('SHA-256',b),put:async()=>{puts++;return {status:503};}};
  return {store,server,blob,job,deps,get puts(){return puts;},exporter:MediaLatchCloudExport.createCloudExporter(deps)};
}
const finish=r=>until(async()=>{const i=await r.exporter.search('cloud:job-proof');return i?.state!=='in_progress'?i:null;});
function accountsRig(){
  const store=memoryStore(),server=driveServer(),state={saveBackend:'local'},revokes=[];
  const chrome={runtime:{getManifest:()=>({oauth2:{client_id:ISSUER,scopes:[MediaLatchCloud.SCOPE.google_drive]}})},storage:{local:{get:async defaults=>({...defaults,...state}),set:async v=>Object.assign(state,v)}},identity:{getAuthToken:async()=>({token:TOKEN,grantedScopes:[MediaLatchCloud.SCOPE.google_drive]}),removeCachedAuthToken:(o,cb)=>cb?.()}};
  const fetch=async(url,o)=>{if(url==='https://oauth2.googleapis.com/revoke')revokes.push(o);return server.fetch(url,o);};
  return {store,server,state,chrome,revokes,accounts:MediaLatchCloudAccounts.create({chrome,store,fetch,sleep:async()=>{}})};
}
(async()=>{
  await test('HTTP refuses an unclassified credential destination before acquiring a token',async()=>{
    let touched=0;const http=MediaLatchCloudHttp.createHttp({fetch:async()=>{touched++;return json(200,{});}});
    await assert.rejects(http.call({url:'https://untrusted.example/',auth:{scheme:'Bearer',token:async()=>{touched++;return TOKEN;}}}),/CLOUD_PROTOCOL/);assert.equal(touched,0);
  });
  for(const failure of [429,503,'network'])await test('HTTP cancellation clears retry backoff: '+failure,async()=>{
    const fs=require('node:fs'),vm=require('node:vm'),{getEventListeners}=require('node:events');
    const timers=new Map();let timer=0,fetches=0,outcome;
    const env={MediaLatchCloud,AbortSignal,TextDecoder,setTimeout:(fn,ms)=>{timers.set(++timer,{fn,ms});return timer;},clearTimeout:id=>timers.delete(id)};
    vm.runInNewContext(fs.readFileSync(require.resolve('../lib/cloud_http'),'utf8'),env);
    const stop=new AbortController(),before=getEventListeners(stop.signal,'abort').length;
    const http=env.MediaLatchCloudHttp.createHttp({fetch:async()=>{fetches++;if(failure==='network')throw Error('offline');return json(failure,{},failure===429?{'retry-after':'30'}:{});}});
    const request=http.call({api:'google_drive',url:'https://www.googleapis.com/drive/v3/about',signal:stop.signal}).then(()=>outcome='success',e=>outcome=e.message);
    try{
      await until(()=>timers.size);assert.equal([...timers.values()][0].ms,failure===429?30000:1000);
      stop.abort(Error('private abort reason'));await tick();
      assert.equal(outcome,'CANCELLED','abort settles before the retry timer is advanced');
      assert.equal(timers.size,0,'the owned timer is cleared');assert.equal(fetches,1,'cancel never starts another request');
      assert.equal(getEventListeners(stop.signal,'abort').length,before,'retry listener is removed');
    }finally{for(const {fn} of timers.values())fn();timers.clear();await request;}
  });
  for(const completion of ['resolve','reject'])await test('HTTP cancellation observes late injected sleep '+completion+' without leaking the abort reason',async()=>{
    const {getEventListeners}=require('node:events');let wake,started,fetches=0,outcome;
    const entered=new Promise(resolve=>started=resolve),stop=new AbortController();
    const http=MediaLatchCloudHttp.createHttp({fetch:async()=>{fetches++;return json(429,{}, {'retry-after':'30'});},sleep:()=>{started();return new Promise((resolve,reject)=>wake=()=>completion==='resolve'?resolve():reject(Error('late sleep failure')));}});
    const request=http.call({api:'google_drive',url:'https://www.googleapis.com/drive/v3/about',signal:stop.signal}).then(()=>outcome='success',e=>outcome=e.message);
    try{await entered;stop.abort(Error('private abort reason'));await tick();assert.equal(outcome,'CANCELLED');assert.equal(getEventListeners(stop.signal,'abort').length,0);assert.equal(fetches,1);}
    finally{wake();await request;await tick();}
    assert.equal(outcome,'CANCELLED');assert.equal(fetches,1);assert.equal(getEventListeners(stop.signal,'abort').length,0);
  });
  await test('HTTP successful retries release listeners and pre-aborted calls start no work',async()=>{
    const {getEventListeners}=require('node:events');let fetches=0,sleeps=0;
    const stop=new AbortController(),http=MediaLatchCloudHttp.createHttp({fetch:async()=>++fetches===1?json(503,{}):json(200,{ok:true}),sleep:async()=>{sleeps++;}});
    assert.equal((await http.call({api:'google_drive',url:'https://www.googleapis.com/drive/v3/about',signal:stop.signal})).body.ok,true);
    assert.equal(getEventListeners(stop.signal,'abort').length,0);assert.equal(fetches,2);assert.equal(sleeps,1);
    stop.abort();await assert.rejects(http.call({api:'google_drive',url:'https://www.googleapis.com/drive/v3/about',signal:stop.signal}),/CANCELLED/);
    assert.equal(fetches,2);assert.equal(sleeps,1);
  });
  for(const provider of ['google_drive','yandex_disk'])await test('cloud abort settles during HTTP backoff without another request: '+provider,async()=>{
    const r=rig(provider);let release,started,cancelled=false,calls=0;
    const entered=new Promise(resolve=>started=resolve);
    const exporter=MediaLatchCloudExport.createCloudExporter({...r.deps,fetch:async()=>{calls++;return json(429,{}, {'retry-after':'30'});},sleep:()=>{started();return new Promise(resolve=>release=resolve);}});
    await exporter.write(r.job,'blob:proof');await entered;
    const stopped=exporter.abort(r.job.id).then(()=>cancelled=true);
    try{
      await until(()=>cancelled);const receipt=await r.store.receipt('cloud:job-proof');
      assert.equal(receipt.state,'cancelled');assert.equal(receipt.cancelRequested,true);assert.equal(receipt.error,'');
      assert.equal(receipt.size,r.blob.size);assert.equal(receipt.jobId,r.job.id);assert(!receipt.maybe);assert.equal(calls,1);assert.equal(r.puts,0);
      assert.equal((await exporter.search(receipt.id)).error,'CANCELLED');
    }finally{release();await stopped;}
    assert.equal(calls,1,'a released stale backoff cannot restart the cancelled upload');
  });
  await test('Yandex 5xx and a later absent file never authorize a second PUT',async()=>{
    const r=rig('yandex_disk');await r.exporter.write(r.job,'blob:proof');
    assert.equal((await finish(r)).state,'unknown');
    const old=await r.store.receipt('cloud:job-proof');old.putAt=1;await r.store.put(old);
    assert.equal((await r.exporter.search(old.id)).state,'unknown');
    await assert.rejects(r.exporter.write(r.job,'blob:retry'),/EXPORT_UNCERTAIN/);assert.equal(r.puts,1);
  });
  await test('a known Google retry retains the original binary ID and lease',async()=>{
    const r=rig('google_drive');let failed=true;
    r.server.hook=async q=>failed && q.method==='POST'&&q.path==='/upload/drive/v3/files'?json(403,{error:{errors:[{reason:'storageQuotaExceeded'}]}}):undefined;
    await r.exporter.write(r.job,'blob:proof');assert.equal((await finish(r)).error,'CLOUD_QUOTA');
    const before=await r.store.receipt('cloud:job-proof');failed=false;
    await r.exporter.write(r.job,'blob:retry');assert.equal((await finish(r)).state,'complete');
    const after=await r.store.receipt(before.id);assert.equal(after.fileId,before.fileId);assert.equal(after.parentId,before.parentId);assert.equal(after.name,before.name);
  });
  await test('status inspection and dormant cancellation never start an upload',async()=>{
    const r=rig('google_drive');const folder=r.server.folder('Images',['root']);
    const old={id:'cloud:job-proof',jobId:r.job.id,op:r.job.op,provider:'google_drive',account:'perm-1',issuer:ISSUER,plan:r.job.filename,filename:r.job.filename,size:r.blob.size,mime:r.job.mime,state:'uploading',sent:0,parentId:folder.id,name:'proof.png',fileId:'fixed-binary-id',createdAt:1};
    await r.store.put(old);await r.exporter.search(old.id);await tick();
    assert(!r.server.log.some(q=>q.method!=='GET'),'inspection performs no remote mutation');
    await r.exporter.abort(r.job.id);const fresh=MediaLatchCloudExport.createCloudExporter(r.deps);
    await fresh.search(old.id);assert.equal((await r.store.receipt(old.id)).cancelRequested,true);
    assert(!r.server.log.some(q=>q.method!=='GET'),'cancel intent survives a new exporter');
  });
  await test('manual Telegram receipt settles only the exact uncertain operation',async()=>{
    const store=memoryStore(),destination={kind:'cloud',provider:'telegram',account:'123',issuer:'botapi:123',root:'-1001234567890',delivery:'document'};
    const id='cloud:job-manual';
    await store.put({id,jobId:'job-manual',op:'op-manual',...destination,state:'uncertain',maybe:true,filename:'proof.png',size:48});
    const exporter=MediaLatchCloudExport.createCloudExporter({store,now:()=>1700000000000,fetch:()=>assert.fail('manual confirmation must not access Telegram')});
    await assert.rejects(exporter.markPublished(id,'other',destination),/INVALID_STATE/);
    await assert.rejects(exporter.markPublished(id,'op-manual',{...destination,root:'-1009999999999'}),/INVALID_STATE/);
    const done=await exporter.markPublished(id,'op-manual',destination);
    assert.equal(done.state,'complete');assert.equal(done.manualPublication,true);
    assert.equal((await store.receipt(id)).messageId,undefined);
    assert.deepEqual(await exporter.search(id),done);
    assert.deepEqual(await exporter.markPublished(id,'op-manual',destination),done);
  });
  await test('a changed browser Google account cannot supply an old job token or be revoked',async()=>{
    const r=accountsRig();await r.accounts.connect('google_drive');r.server.permission='perm-OTHER';
    r.chrome.identity.getAuthToken=async()=>({token:TOKEN+'other'});
    await assert.rejects(r.accounts.token('google_drive','perm-1',ISSUER,false),/CLOUD_ACCOUNT_CHANGED/);
    await r.accounts.disconnect('google_drive');assert.equal(r.revokes.length,0,'do not revoke the unrelated current browser account');
  });
  await test('captured backend is used with its original settings instead of rereading the preference',async()=>{
    const r=accountsRig();await r.accounts.connect('google_drive');r.state.saveBackend='local';
    assert.equal((await r.accounts.capture('google_drive')).provider,'google_drive');assert.equal(await r.accounts.capture('local'),null);
  });
  await test('a delayed UI action cannot overwrite a newer status from another page',async()=>{
    const {createCloud}=await import('../ui/src/core/cloud.js');let release;const listeners=[];
    const answer=backend=>({success:true,backend,providers:[]});
    const chrome={runtime:{id:'extension',getURL:p=>`chrome-extension://extension/${p}`,sendMessage:async m=>m.action==='CLOUD_SELECT'?new Promise(r=>release=()=>r(answer('google_drive'))):answer('local'),onMessage:{addListener:f=>listeners.push(f),removeListener(){}}},storage:{onChanged:{addListener(){},removeListener(){}}}};
    const c=createCloud({chrome});await c.load();const action=c.select('google_drive');await until(()=>release);
    listeners[0]({action:'CLOUD_CHANGED'},{id:chrome.runtime.id,url:chrome.runtime.getURL('background.js')});await c.load();release();await action;await tick();assert.equal(c.store.getState().backend,'local');c.dispose();
  });
  for(const outcome of ['complete','unknown','cancelled'])await test(`recovered manager cancellation preserves the settled ${outcome} cloud receipt`,async()=>{
    const r=rig('google_drive'),rid='cloud:'+r.job.id,url='blob:recovered';
    let reached=false,aborted=false,recoveries=0,releaseRecovery,releaseCommit;
    const recovery=new Promise(resolve=>releaseRecovery=resolve),commit=new Promise(resolve=>releaseCommit=resolve);
    r.server.hook=async(q,handle)=>{
      const upload=q.path==='/upload/drive/v3/files';
      if(upload && q.method===(outcome==='cancelled'?'POST':'PUT')){
        reached=true;
        await new Promise(resolve=>q.signal.addEventListener('abort',()=>{aborted=true;resolve();},{once:true}));
        await commit;
        if(outcome==='complete')handle(); // The remote commit wins the race with the aborted response.
        throw Object.assign(Error('aborted'),{name:'AbortError'});
      }
      if(outcome==='unknown' && aborted && q.method==='GET' && q.path.startsWith('/drive/v3/files/'))return json(503,{});
    };
    await r.exporter.write(r.job,url);await until(()=>reached);
    let saved={paused:true,jobs:[{...r.job,source:'https://media.test/a.png',state:'exporting',downloadId:rid,exportUrl:url,prepared:true,received:r.blob.size,createdAt:1}],batches:[]};
    const calls={complete:[],failed:[],remove:[],cancel:[],confirm:0},errors=[];
    const m=MediaLatchDownloads.createManager({
      store:{get:async()=>structuredClone(saved),set:async value=>{saved=structuredClone(value);}},sleep:tick,
      stage:async()=>{throw Error('unexpected refetch');},verify:async()=>true,fileUrl:async()=>{throw Error('unexpected export');},
      export:async()=>{throw Error('unexpected second upload');},resume:async()=>{throw Error('cancelled recovery resumed');},
      recoverAttempt:async j=>{if(++recoveries===2)await recovery;return j.op;},attach:async()=>{},
      abort:async id=>{releaseRecovery();await r.exporter.abort(id);},
      cancelExport:async id=>{calls.cancel.push(id);releaseCommit();await r.exporter.abort(r.job.id);},
      search:(id,exportUrl)=>r.exporter.search(id,exportUrl),remove:async id=>{calls.remove.push(id);},
      complete:async(j,item)=>{calls.complete.push([j.op,item.id]);},confirm:async()=>{calls.confirm++;return true;},
      failed:async j=>{calls.failed.push([j.state,j.error]);},error:e=>errors.push(e.message)
    });
    let cancelling;
    try{
      await m.ready;await until(()=>recoveries===2);
      cancelling=m.command('cancel',r.job.id);
      await cancelling;await m.drain();
      const row=(await m.list()).jobs[0],receipt=await r.store.receipt(rid);
      assert.equal(receipt.state,outcome==='unknown'?'uncertain':outcome,'the real exporter finished before cancellation returned');
      assert.deepEqual(calls.cancel,[rid],'cancel targets the existing receipt');
      assert.deepEqual(errors,[]);
      assert.equal(row.state,outcome==='unknown'?'failed':outcome,'the settled provider result wins over the earlier cancellation intent');
      assert.equal(row.ready,outcome==='unknown','unproven uploads keep their prepared bytes');
      assert.deepEqual(calls.complete,outcome==='complete'?[[r.job.op,rid]]:[],'completion is reported exactly once');
      assert.equal(calls.remove.length,outcome==='unknown'?0:1,'uncertain bytes remain available for a later exact check');
      assert.equal(r.server.chunks.length,outcome==='complete'?1:0,'no second upload');
      if(outcome==='unknown'){
        await assert.rejects(m.command('retry',r.job.id),/EXPORT_UNCERTAIN/);
        r.server.hook=null;
        r.server.files.set(receipt.fileId,{id:receipt.fileId,parents:[receipt.parentId],mimeType:receipt.mime,size:receipt.size,ownedByMe:true,trashed:false});
        await m.command('checkExport',r.job.id);
        assert.equal((await m.list()).jobs[0].state,'complete');
        assert.deepEqual(calls.complete,[[r.job.op,rid]]);assert.equal(calls.confirm,1);
        assert.equal(r.server.chunks.length,0,'reconciliation never repeats the upload');
      }
    }finally{
      releaseRecovery();releaseCommit();await r.exporter.abort(r.job.id);await cancelling;await m.drain();
    }
  });
  await test('worker feedback restart recovers the cloud receipt under the original operation',async()=>{
    const fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
    const bg=fs.readFileSync(path.join(__dirname,'../worker/download_jobs.js'),'utf8');
    const start=bg.indexOf('async function getFileExportItem(op)'),end=bg.indexOf('\nasync function searchDirectoryExport',start);
    assert(start>0 && end>start);
    let state='in_progress',op='';const receipt={id:'cloud:job-restart',exportUrl:'blob:private',mime:'image/png',size:1234};
    const env={console,setTimeout,clearTimeout,directoryStore:{byOp:async()=>null},cloudStore:{byOp:async id=>id===op?receipt:null},searchCloudExport:async(id,url)=>{assert.equal(id,receipt.id);assert.equal(url,receipt.exportUrl);return {state,filename:'cloud.png',fileSize:1234};}};
    vm.createContext(env);
    vm.runInContext(bg.slice(start,end),env);
    for(const file of ['lib/feedback.js','worker/feedback_tracker.js'])vm.runInContext(fs.readFileSync(path.join(__dirname,'..',file),'utf8'),env);
    const values={},finished=[];let n=0;
    const create=()=>env.ImageSaverFeedbackTracker.createTracker({storage:{get:async k=>values[k],set:async(k,v)=>{values[k]=JSON.parse(JSON.stringify(v));}},genId:()=>`op-restart${++n}`,getFileExportItem:env.getFileExportItem,onFinished:r=>finished.push(r.state),notify:async()=>{},log:()=>{}});
    const first=create();await first.ready();op=await first.begin({site:'pixiv',sourceUrl:'https://i.pximg.net/original.png'});await first.stage(op,'saving');await first.flush();
    const restarted=create();await restarted.ready();assert.equal((await restarted.get(op)).state,'saving');assert.deepEqual(finished,[]);
    state='complete';const completed=create();await completed.ready();const restored=await completed.get(op);
    assert.equal(restored.state,'complete');assert.equal(restored.output.sizeBytes,1234);assert.deepEqual(finished,['complete']);
    assert.equal((await completed.list()).length,1,'no false WORKER_RESTARTED record or replacement operation');
  });
  if(failures.length)process.exitCode=1;
})();
