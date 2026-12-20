const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
require('../worker/offscreen.js');

function fixture({unreadable = false, records = {}} = {}) {
  const calls = {created:0, closed:0, revoked:[], tracked:[]};
  const state = {unreadable, records, contexts:[], releaseCreate:null, managerBusy:false, searchUnavailable:false};
  const blobs = new Map(), early = new Map();
  const chrome = {
    runtime: {getContexts:async()=>state.contexts,sendMessage:async()=>({success:true,ready:true})},
    offscreen: {
      createDocument:async options=>{calls.created++; calls.parameters=options; if(state.releaseCreate)await state.releaseCreate; state.contexts=[{}];},
      closeDocument:async()=>{calls.closed++; state.contexts=[];}
    },
    storage: {session:{
      get:async key=>{if(state.unreadable)throw Error('STORAGE_FAILED');return key?{[key]:state.records[key]}:{...state.records};},
      set:async values=>Object.assign(state.records,values),
      remove:async key=>{delete state.records[key];}
    }},
    downloads:{search:(_query, callback)=>{if(state.searchUnavailable)throw Error('SEARCH_FAILED');callback([]);}}
  };
  const controller=globalThis.MediaLatchOffscreen.create({chrome,
    offscreenRequest:async message=>{calls.revoked.push(message.blobUrl);return {success:true};},
    isFileExport:()=>false, activeProtectedBlobsByDownloadId:blobs, earlyTerminalDownloadStates:early,
    addTrackedDownloadId:async id=>calls.tracked.push(id), isManagerBusy:()=>state.managerBusy
  });
  return {controller,calls,state,blobs,early,chrome};
}

(async()=>{
  const a=fixture(),b=fixture();
  await a.controller.reconcileActiveOffscreenDownloads();
  const key=a.controller.acquireOffscreenTask('old','blob:owned');
  assert.equal(b.controller.state.activeOffscreenOwners.size,0,'Instances must not share ownership');
  a.controller.transferOffscreenTask(key,'new','blob:owned');
  await a.controller.releaseOffscreenTask(key,'blob:owned');
  assert.equal(a.calls.revoked.length,0,'A stale release must not revoke the transferred Blob');
  assert.equal(a.controller.state.activeOffscreenTasks,1);
  a.state.contexts=[{}];
  await a.controller.releaseOffscreenTask('new','blob:owned');
  await a.controller.releaseOffscreenTask('new','blob:owned');
  assert.deepEqual(a.calls.revoked,['blob:owned']);
  assert.equal(a.calls.closed,1,'Only the final owner permits closing');

  const blocked=fixture({unreadable:true});blocked.state.contexts=[{}];
  await blocked.controller.closeOffscreenDocument();
  await blocked.controller.state.offscreenRecoveryPromise;
  assert.equal(blocked.calls.closed,0,'Unreadable persisted ownership must block closing');
  blocked.state.unreadable=false;
  await blocked.controller.reconcileActiveOffscreenDownloads();
  assert.equal(blocked.calls.closed,1,'A deferred close resumes only after ownership is known');

  const concurrent=fixture();let release;
  concurrent.state.releaseCreate=new Promise(resolve=>{release=resolve;});
  const creating=Promise.all([concurrent.controller.ensureOffscreenDocument(),concurrent.controller.ensureOffscreenDocument()]);
  await Promise.resolve();await Promise.resolve();
  assert.equal(concurrent.calls.created,1,'Concurrent acquisition creates one document');
  release();await creating;
  assert.deepEqual(concurrent.calls.parameters.reasons,['BLOBS','WORKERS'],'Offscreen creation declares Blob and dedicated GIF Worker capabilities');

  const cold=fixture();
  let finishCreate,listenerReady=false,pings=0;
  cold.chrome.offscreen.createDocument=()=>{cold.state.contexts=[{}];return new Promise(resolve=>{finishCreate=resolve;});};
  cold.chrome.runtime.sendMessage=async ({action})=>{
    assert.equal(action,'STAGING_READY');
    pings++;
    return listenerReady?{success:true,ready:true}:undefined;
  };
  const first=cold.controller.ensureOffscreenDocument();
  await Promise.resolve();await Promise.resolve();
  let early=false;
  const second=cold.controller.ensureOffscreenDocument().then(()=>{early=true;});
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(early,false,'A visible context must not bypass creation and listener readiness');
  finishCreate();
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(pings,1,'The listener has not yet acknowledged readiness');
  assert.equal(early,false);
  listenerReady=true;
  await Promise.all([first,second]);
  assert.equal(pings,2,'Concurrent callers share the readiness probe and its retry');

  const burst=fixture(),attempts=new Map(),journal=[];
  let finishTelegram,telegramStarted;
  const started=new Promise(resolve=>{telegramStarted=resolve;});
  const telegramReply=new Promise(resolve=>{finishTelegram=resolve;});
  burst.chrome.runtime.sendMessage=async ({action})=>{
    if(action==='STAGING_READY')return {success:true,ready:true};
    const count=(attempts.get(action)||0)+1;attempts.set(action,count);
    if(action==='STAGING_POST_LIST'&&count===1){await new Promise(resolve=>setTimeout(resolve,2));return;}
    if(action==='STAGING_TELEGRAM_ACCOUNT'){
      if(count===1)throw Error('Could not establish connection. Receiving end does not exist.');
      telegramStarted();return telegramReply;
    }
    if(action==='STAGING_POST_LIST')return {success:true,drafts:[{id:'fixture'}]};
    if(action==='STAGING_POST_CAPTURE')return {success:true,fileId:'fixture-file'};
    if(action==='STAGING_POST_PUBLISH')return;
    throw Error(action);
  };
  const {controller}=burst;
  const worker=vm.createContext({chrome:burst.chrome,setTimeout,ensureOffscreenDocument:controller.ensureOffscreenDocument});
  vm.runInContext(fs.readFileSync(require.resolve('../worker/debug_runtime.js'),'utf8'),worker);
  worker.dbg=(...args)=>journal.push(args);
  async function request(action,operation){
    const owner=controller.acquireOffscreenTask();
    try{await controller.ensureOffscreenDocument();return await worker.offscreenRequest({action,operation});}
    finally{await controller.releaseOffscreenTask(owner);}
  }
  await controller.reconcileActiveOffscreenDownloads();
  const telegram=request('STAGING_TELEGRAM_ACCOUNT','channels');
  const [list,capture]=await Promise.all([request('STAGING_POST_LIST'),request('STAGING_POST_CAPTURE')]);
  await started;
  assert.equal(list.drafts[0].id,'fixture');
  assert.equal(capture.fileId,'fixture-file');
  assert.equal(burst.calls.created,1);
  await controller.closeOffscreenDocument();
  assert.equal(burst.calls.closed,0,'A pending Telegram read still owns the document, even after LIST and CAPTURE return');
  finishTelegram({success:false,error:'CLOUD_UNAVAILABLE'});
  assert.equal((await telegram).error,'CLOUD_UNAVAILABLE');
  assert.equal(burst.calls.closed,1);
  assert(!journal.some(entry=>entry[3]==='NO_ANSWER'),'Recovered reads do not log a failed logical request');
  assert.equal(await request('STAGING_POST_PUBLISH'),undefined);
  assert.equal(attempts.get('STAGING_POST_PUBLISH'),1,'Unconfirmed publishing is never replayed');
  assert.equal(attempts.get('STAGING_POST_LIST'),2);
  assert.equal(attempts.get('STAGING_TELEGRAM_ACCOUNT'),2);

  const unknown=fixture({records:{active_dl_blob_7:{downloadId:7,ownerKey:'protected_7',blobUrl:'blob:restart'}}});
  unknown.state.searchUnavailable=true;unknown.state.contexts=[{}];
  await unknown.controller.reconcileActiveOffscreenDownloads();
  await unknown.controller.closeOffscreenDocument();
  assert.equal(unknown.blobs.get(7),'blob:restart');
  assert.equal(unknown.calls.closed,0,'An unavailable browser lookup must preserve the recovered owner');
  assert.equal(unknown.calls.revoked.length,0);

  const terminal=fixture();await terminal.controller.reconcileActiveOffscreenDownloads();
  terminal.early.set(8,'complete');terminal.controller.acquireOffscreenTask('protected_8','blob:early');
  await terminal.controller.trackDownloadProtectedBlob(8,'blob:early');
  assert.equal(terminal.blobs.size,0);assert.equal(terminal.controller.state.activeOffscreenTasks,0);
  assert.deepEqual(terminal.calls.revoked,['blob:early'],'A terminal event before registration releases only its own Blob');
  // Exercise both cleanup/read orders: a delayed snapshot cannot revive a finished owner.
  for (const cleanupFirst of [false,true]) {
    const raced=fixture({records:{
      active_dl_blob_21:{downloadId:21,ownerKey:'protected_21',blobUrl:'blob:finished'},
      active_dl_blob_22:{downloadId:22,ownerKey:'protected_22',blobUrl:'blob:peer'}
    }});
    raced.state.contexts=[{}];
    raced.chrome.downloads.search=({id},cb)=>cb([{id,state:'in_progress'}]);
    const read=raced.chrome.storage.session.get;
    let releaseSnapshot, snapshotStarted;
    const snapshotReady=new Promise(resolve=>{snapshotStarted=resolve;});
    raced.chrome.storage.session.get=async key=>{
      const snapshot=await read(key);
      if(key==='active_dl_blob_21'&&!releaseSnapshot){
        snapshotStarted();
        await new Promise(resolve=>{releaseSnapshot=resolve;});
      }
      return snapshot;
    };
    const first=cleanupFirst?raced.controller.untrackDownloadProtectedBlob(21):raced.controller.reconcileActiveOffscreenDownloads();
    await snapshotReady;
    await (cleanupFirst?raced.controller.reconcileActiveOffscreenDownloads():raced.controller.untrackDownloadProtectedBlob(21));
    releaseSnapshot();await first;
    assert.equal(raced.blobs.has(21),false,'A stale storage snapshot must not resurrect a finished download');
    assert.equal(raced.controller.state.activeOffscreenOwners.has('protected_21'),false);
    assert.deepEqual(raced.calls.tracked,[22],'Only the live peer is restored to native tracking');
    assert.equal(raced.blobs.get(22),'blob:peer');
    assert.equal(raced.calls.closed,0,'Recovery and the live peer block closing');
    assert.deepEqual(raced.calls.revoked,['blob:finished']);
    await raced.controller.untrackDownloadProtectedBlob(22);
    assert.equal(raced.controller.state.activeOffscreenTasks,0);
    assert.equal(raced.calls.closed,1,'The final real owner can close the document');
  }
  console.log('PASS explicit offscreen dependencies: isolation, transfer, recovery, creation and early terminal ownership');
})().then(()=>process.exit(0),error=>{console.error(error);process.exit(1);});
