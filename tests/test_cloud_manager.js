'use strict';
// The durable download manager with cloud destinations: receipts instead of native ids, real upload stage, retry / uncertainty / cancel / restart,
// and no destination authority in anything the pages or backups can read.
const assert=require('node:assert/strict');
require('../lib/folder_path');require('../lib/cloud_destination');require('../lib/feedback');require('../worker/download_manager');
const GD={kind:'cloud',provider:'google_drive',account:'perm-secret-1',issuer:'123456-abcdefgh.apps.googleusercontent.com',root:'MediaLatch'};
const until=async fn=>{for(let n=0;n<600;n++){const v=await fn();if(v)return v;await new Promise(r=>setTimeout(r,2));}throw Error('timed out');};

function env(over={}){
  const db={value:undefined},calls={stage:0,export:[],complete:[],failed:[],cancel:[],attach:[],remove:[],confirm:0};
  const receipts=new Map();
  const d={store:{get:async()=>db.value && structuredClone(db.value),set:async v=>{db.value=structuredClone(v);}},id:(()=>{let n=0;return()=>'u'+(++n);})(),sleep:async()=>{await new Promise(r=>setTimeout(r,1));},
    stage:async()=>{calls.stage++;return {size:1000,mime:'image/png'};},verify:async()=>true,fileUrl:async id=>'blob:'+id,remove:async id=>{calls.remove.push(id);},
    export:async(url,filename,j)=>{calls.export.push({filename,destination:j.destination});if(over.exportError)throw Error(over.exportError);const id='cloud:'+j.id;receipts.set(id,{id,state:'uploading',url,sent:0});return id;},
    search:async(id,url)=>{const r=id?receipts.get(id):[...receipts.values()].find(x=>x.url===url);if(!r)return null;return r.state==='uploading'?{id:r.id,state:'in_progress',bytesReceived:r.sent,fileSize:1000,filename:'x'}:r.state==='complete'?{id:r.id,state:'complete',filename:'SavedImages/a/photo (1).png',fileSize:1000,bytesReceived:1000}:r.state==='unknown'?{id:r.id,state:'unknown',error:'EXPORT_UNCERTAIN'}:{id:r.id,state:'interrupted',error:r.error||'CANCELLED'};},
    cancelExport:async id=>{calls.cancel.push(id);const r=receipts.get(id);if(r?.state==='uploading'){r.state='cancelled';r.error='CANCELLED';}},
    attach:async(j,id)=>{calls.attach.push(id);},complete:async(j,item)=>{calls.complete.push([j.id,item.id]);},confirm:async()=>{calls.confirm++;return true;},failed:async j=>{calls.failed.push([j.id,j.state,j.error]);},error:()=>{},forget:async()=>{}};
  return {d,db,calls,receipts,manager:()=>MediaLatchDownloads.createManager(d)};
}
const only=async m=>(await m.list()).jobs;

(async()=>{
  {
    const e=env(),m=e.manager(),destination={kind:'cloud',provider:'telegram',account:'123456789',issuer:'botapi:123456789',root:'-1001234567890'};
    const add=async(op,delivery)=>{const id=await m.enqueue({url:'https://media.test/same.png',filename:'a.png'},{op,postUrl:'https://x.com/owner/status/2116819892573962581',destination:{...destination,...(delivery?{delivery}:{})}});e.receipts.get(id).state='complete';await until(async()=>(await only(m)).find(j=>j.id===id.slice(6))?.state==='complete');return id;};
    await add('doc-first');await add('media-second','media');
    const rows=await only(m);assert(!rows.find(j=>j.op==='media-second').previousSavedAt,'document versus native-media saves are distinct destinations');
    await add('media-again','media');assert((await only(m)).find(j=>j.op==='media-again').previousSavedAt,'same-mode saves still get the existing duplicate advisory');
    assert.deepEqual(e.calls.export.map(q=>q.destination.delivery),[undefined,'media','media']);
    console.log('PASS manager: Telegram delivery choice is pinned and participates in duplicate identity');
  }
  // the happy path: a prompt receipt id, an honest upload stage with progress, completion only on the provider's confirmation
  {
    const e=env(),m=e.manager(),id=await m.enqueue({url:'https://media.test/a.png',filename:'SavedImages/a/photo.png'},{op:'op-1',mime:'image/png',destination:GD,directoryId:'directory-ignored'});
    assert.equal(id,'cloud:job-u1','enqueue returns the private receipt id as soon as the export is accepted, not when the upload ends');
    const mid=await until(async()=>{const j=(await only(m))[0];return j.state==='exporting'?j:null;});
    assert.deepEqual([mid.location,mid.cloud,mid.downloadId],['cloud','google_drive',null],'a cloud receipt is never a native download id');
    assert.equal(mid.uploaded,0);assert(!('directoryId' in mid)&&!('destination' in mid));
    e.receipts.get(id).sent=400;const moving=await until(async()=>{const j=(await only(m))[0];return j.uploaded>=400?j:null;});
    assert.equal(moving.state,'exporting');assert.equal(moving.received,1000,'bytes received from the site and bytes uploaded are separate numbers');assert.equal(e.calls.complete.length,0,'not saved before the cloud confirms the file');
    e.receipts.get(id).state='complete';
    const done=await until(async()=>{const j=(await only(m))[0];return j.state==='complete'?j:null;});
    assert.equal(done.filename,'photo (1).png','the stored name, which may carry a collision suffix');assert.equal(e.calls.complete.length,1,'terminal feedback exactly once');
    assert.equal(e.calls.export[0].destination.account,'perm-secret-1');assert.equal(e.db.value.jobs[0].directoryId,'','a cloud job carries no folder authority');
    const listed=JSON.stringify(await m.list());assert(!listed.includes('perm-secret')&&!listed.includes('123456-abcdefgh'),'neither the account nor the issuing application reaches a page');
    const backup=JSON.stringify(await m.backupHistory());assert(!backup.includes('perm-secret')&&!backup.includes('cloud')&&!backup.includes('destination'),'history backups carry no destination');
    await m.drain();
    // imported history grants nothing: no location, no receipt, no capability
    const target=env(),t=target.manager();await t.restoreHistory(JSON.parse(backup));const rows=await only(t);
    assert.equal(rows.length,1);assert(rows[0].archived&&!rows[0].location&&rows[0].downloadId===null);
    console.log('PASS manager: prompt receipt id, separate upload progress, success only after confirmation, no authority in lists or backups');
  }
  // validation
  {
    const e=env(),m=e.manager();
    for(const bad of [{...GD,root:'x'},{...GD,account:''},{kind:'cloud'},'google_drive',{...GD,kind:'directory'},[]])await assert.rejects(m.enqueue({url:'https://media.test/a.png',filename:'a.png'},{destination:bad}),/INVALID_DESTINATION/);
    assert.equal((await only(m)).length,0,'a refused destination never becomes a job');
    void m.enqueue({url:'https://media.test/a.png',filename:'a.png'},{directoryId:'directory-picked'}).catch(()=>{});
    const row=await until(async()=>(await only(m))[0]);assert.equal(row.location,'directory');assert.equal(e.db.value.jobs[0].destination,undefined,'the chosen-folder route is unchanged');
    await m.command('cancel',row.id);await until(async()=>(await only(m))[0].state==='cancelled'); // this fixture's export never completes: stop its polling
    console.log('PASS manager: malformed destinations refused; the chosen-folder route is unchanged');
  }
  // known failure keeps the prepared bytes and retries without fetching the media again; uncertainty blocks a second upload
  {
    const e=env(),m=e.manager();let id;
    const first=m.enqueue({url:'https://media.test/a.png',filename:'a.png'},{op:'op-2',destination:GD}).then(v=>{id=v;});await first;
    e.receipts.get(id).state='failed';e.receipts.get(id).error='CLOUD_QUOTA';
    const failed=await until(async()=>{const j=(await only(m))[0];return j.state==='failed'?j:null;});
    assert.equal(failed.error,'CLOUD_QUOTA');assert.equal(failed.ready,true,'the validated bytes are retained');assert.equal(e.calls.stage,1);
    await m.command('retry',failed.id);
    const again=await until(async()=>{const j=(await only(m))[0];return j.state==='exporting'&&e.calls.export.length===2?j:null;});
    assert.equal(e.calls.stage,1,'retry exports the retained bytes; the source is not fetched again');assert(again);
    e.receipts.get('cloud:job-u1').state='complete';await until(async()=>(await only(m))[0].state==='complete');
    // uncertain
    const u=env(),um=u.manager();let uid;await um.enqueue({url:'https://media.test/a.png',filename:'a.png'},{op:'op-3',destination:GD}).then(v=>{uid=v;});
    u.receipts.get(uid).state='unknown';
    const unsure=await until(async()=>{const j=(await only(um))[0];return j.state==='failed'?j:null;});assert.equal(unsure.error,'EXPORT_UNCERTAIN');
    await assert.rejects(um.command('retry',unsure.id),/EXPORT_UNCERTAIN/,'no second upload while the first is unproven');assert.equal(u.calls.export.length,1);
    await assert.rejects(um.command('checkExport',unsure.id),/EXPORT_UNCERTAIN/);
    u.receipts.get(uid).state='complete';await um.command('checkExport',unsure.id);
    assert.equal((await only(um))[0].state,'complete');assert.equal(u.calls.confirm,1);assert.equal(u.calls.complete.length,1,'the reconciled outcome is counted exactly once');
    // removing the card removes the job record only; nothing here can reach the cloud file
    await um.command('remove',unsure.id);assert.equal((await only(um)).length,0);
    console.log('PASS manager: known failures retry from retained bytes; uncertain uploads are never repeated and reconcile once');
  }
  // cancel and the disconnect failure
  {
    const e=env(),m=e.manager();let id;await m.enqueue({url:'https://media.test/a.png',filename:'a.png'},{op:'op-4',destination:GD}).then(v=>{id=v;});
    const job=await until(async()=>{const j=(await only(m))[0];return j.state==='exporting'?j:null;});
    await m.command('cancel',job.id);
    await until(()=>e.calls.cancel.length);assert.deepEqual(e.calls.cancel,[id],'the cancel goes to the receipt, never to chrome.downloads');
    const cancelled=await until(async()=>{const j=(await only(m))[0];return j.state==='cancelled'?j:null;});assert.equal(cancelled.error,'CANCELLED');
    const gone=env(),gm=gone.manager();let gid;await gm.enqueue({url:'https://media.test/a.png',filename:'a.png'},{op:'op-5',destination:GD}).then(v=>{gid=v;});
    gone.receipts.get(gid).state='failed';gone.receipts.get(gid).error='CLOUD_NOT_CONNECTED';
    const lost=await until(async()=>{const j=(await only(gm))[0];return j.state==='failed'?j:null;});assert.equal(lost.error,'CLOUD_NOT_CONNECTED','a revoked connection is a real error, not completion');
    // the cloud refuses the export before it starts: the enqueue itself reports it and the bytes stay for an explicit retry
    const refused=env({exportError:'CLOUD_RECONNECT_REQUIRED'}),rm=refused.manager();
    await assert.rejects(rm.enqueue({url:'https://media.test/a.png',filename:'a.png'},{op:'op-6',destination:GD}),/CLOUD_RECONNECT_REQUIRED/);
    const row=(await only(rm))[0];assert.deepEqual([row.state,row.error,row.ready],['failed','CLOUD_RECONNECT_REQUIRED',true]);
    console.log('PASS manager: cancel goes to the receipt; revoked access and refused exports are real errors with retained bytes');
  }
  // a worker restart mid-upload reconciles the exact receipt instead of failing or restarting the job
  {
    let dead=false;const e=env(),m=MediaLatchDownloads.createManager({...e.d,sleep:()=>dead?new Promise(()=>{}):new Promise(r=>setTimeout(r,1))});let id;await m.enqueue({url:'https://media.test/a.png',filename:'a.png'},{op:'op-7',destination:GD}).then(v=>{id=v;});
    await until(async()=>e.db.value?.jobs[0]?.downloadId===id);
    dead=true;await new Promise(r=>setTimeout(r,25)); // the old worker is gone: its pending timers never fire
    const restarted=e.manager();await restarted.ready;
    assert.equal((await only(restarted))[0].state,'exporting','still uploading after the restart');assert.equal(e.calls.export.length,1,'no second export');
    e.receipts.get(id).state='complete';await until(async()=>(await only(restarted))[0].state==='complete');
    assert.equal(e.calls.complete.length,1,'completion is reported once');
    console.log('PASS manager: restart mid-upload follows the existing receipt');
  }
  // A cancellation acknowledgement alone cannot prove that the export stopped without committing.
  for(const outcome of ['missing','in_progress']){
    const e=env(),jid='job-restored',rid='cloud:'+jid;let recoveries=0,release;
    const recovery=new Promise(resolve=>release=resolve);
    e.receipts.set(rid,{id:rid,state:'uploading',url:'blob:restored',sent:0});
    e.db.value={paused:true,jobs:[{id:jid,op:'op-restored',filename:'a.png',source:'https://media.test/a.png',state:'exporting',downloadId:rid,exportUrl:'blob:restored',prepared:true,total:1000,received:1000,mime:'image/png',destination:GD,createdAt:1}],batches:[]};
    e.d.recoverAttempt=async j=>{if(++recoveries===2)await recovery;return j.op;};
    e.d.abort=async()=>release();
    e.d.cancelExport=async id=>{e.calls.cancel.push(id);if(outcome==='missing')e.receipts.delete(id);};
    const m=e.manager();await m.ready;await until(()=>recoveries===2);
    await m.command('cancel',jid);await m.drain();
    const row=(await only(m))[0];
    assert.deepEqual([row.state,row.error,row.ready],['failed','EXPORT_UNCERTAIN',true],outcome+' after cancellation remains unproven');
    assert.deepEqual(e.calls.remove,[]);assert.equal(e.calls.export.length,0);
  }
  console.log('PASS manager: missing or still-active receipts after cancellation retain reconciliation bytes');
  // Restoring a covered export must not invoke the uploader's resume entry, even when the queue itself is paused.
  for(const cancelled of [false,true]){
    const e=env(),jid='job-restored',rid='cloud:'+jid;let resumes=0;
    e.receipts.set(rid,{id:rid,state:'uploading',url:'blob:restored',sent:0});
    e.db.value={paused:true,jobs:[{id:jid,op:'op-restored',filename:'a.png',source:'https://media.test/a.png',state:'exporting',downloadId:rid,exportUrl:'blob:restored',prepared:true,total:1000,received:1000,mime:'image/png',destination:GD,directoryId:'',createdAt:1,batch:{id:'batch-proof',i:0}}],batches:[{id:'batch-proof',site:'x',createdAt:1,...cancelled?{cancel:10}:{},slots:[{s:'active',op:'op-restored',job:jid}]}]};
    e.d.resume=async()=>{resumes++;e.receipts.get(rid).state='complete';};
    const m=e.manager();await m.ready;await m.drain();
    assert.equal(resumes,cancelled?0:1);assert.equal((await only(m))[0].state,cancelled?'cancelled':'complete');
    assert.equal(e.calls.export.length,0,'recovery never starts a new export');
  }
  console.log('PASS manager: explicit recovery resumes once; durable batch cancellation fences recovery before any upload');
})().catch(e=>{console.error(e);process.exit(1);});
