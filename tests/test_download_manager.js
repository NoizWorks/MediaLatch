// Queue and production disk-transfer regressions; native byte/export evidence is recorded separately.
const assert=require('node:assert/strict');
require('../lib/media_sources.js');require('../lib/sites.js');require('../worker/download_manager.js');require('../offscreen/staging.js');require('../lib/feedback.js');require('../worker/feedback_tracker.js');require('../worker/statistics.js');
const {sniffMediaMagicBytes,isMalformedMediaContainer}=require('../offscreen.js');
const {createManager}=MediaLatchDownloads,{createStaging}=MediaLatchStaging;
const wait=()=>new Promise(r=>setTimeout(r,5));
async function until(fn){for(let i=0;i<1000;i++){if(await fn())return;await wait();}throw Error('TEST_TIMEOUT');}
// MANAGER-BATCH-CANCEL-01 F2: each case reports its own failure and the next one still runs (failing-before evidence lists every case)
const f2=async(name,fn)=>{try{await fn();}catch(x){console.log('FAIL f2 '+name+': '+String(x.message).split(String.fromCharCode(10))[0]);process.exitCode=1;}};

let recoveryPassed=0,recoveryFailed=0;
const recoveryCase=async(name,fn)=>{try{await fn();recoveryPassed++;console.log('PASS recovery '+name);}catch(e){recoveryFailed++;process.exitCode=1;console.error('FAIL recovery '+name+': '+e.message);}};

const png=require('node:fs').readFileSync('icons/128.png');
function disk(fetcher,quota=1e8){
  const files=new Map(), writes=[], revoked=[];let fetches=0,objects=[];
  const dir={getDirectoryHandle:async()=>dir,getFileHandle:async(id,{create}={})=>{
    if(!files.has(id)){if(!create)throw Object.assign(Error('missing'),{name:'NotFoundError'});files.set(id,new Blob());}
    return {createWritable:async()=>{let chunks=[];return {write:async x=>{writes.push(x.length);chunks.push(x)},close:async()=>files.set(id,new Blob(chunks)),abort:async()=>{}};},getFile:async()=>files.get(id)};
  },removeEntry:async id=>{files.delete(id)}};
  const d={directory:async()=>dir,estimate:async()=>({quota,usage:0}),origin:'chrome-extension://test',fetch:async(...args)=>{fetches++;return fetcher(...args)},sniff:sniffMediaMagicBytes,malformed:isMalformedMediaContainer,url:file=>{objects.push(file);return 'blob:chrome-extension://test/local-'+objects.length},revoke:url=>revoked.push(url)};
  const s=createStaging(d);
  return {s,d,dir,files,writes,objects,revoked,get fetches(){return fetches}};
}
function env(stored={jobs:[],paused:false}) {
  let data=structuredClone(stored),next=1,stages=0,exports=0,removed=[],failWrite=null,autoComplete=true;
  const native=new Map();
  const d={store:{get:async()=>structuredClone(data),set:async x=>{if(failWrite?.(x))throw Error('STORAGE_FAILED');data=structuredClone(x)}},
    id:()=>String(next++),sleep:async()=>wait(),stage:async(j,signal,p)=>{stages++;assert(!signal.aborted);await p({received:png.length,total:png.length,speed:5});return {size:png.length,mime:'image/png'};},
    verify:async()=>true,fileUrl:async id=>'blob:chrome-extension://test/'+id,remove:async id=>removed.push(id),abort:async()=>{},stop:async()=>{},
    export:async(url,filename)=>{exports++;const id=100+exports;native.set(id,{id,url,filename,state:'in_progress'});if(autoComplete)setTimeout(()=>native.get(id).state='complete',20);return id;},
    search:async(id,url)=>Number.isInteger(id)?native.get(id):[...native.values()].find(x=>x.url===url),cancelExport:async id=>{native.get(id).state='interrupted'},error:()=>{}};
  return {d,native,get stages(){return stages},get exports(){return exports},get data(){return data},removed,set failWrite(fn){failWrite=fn},set autoComplete(v){autoComplete=v}};
}
(async()=>{
  {
    const key='a'.repeat(64),attempt='b'.repeat(32),base={filename:'inline.png',mime:'image/png',total:png.length,received:png.length,createdAt:1,inlineKey:key,inlineAttempt:attempt,inlineTotal:2};
    const e=env({jobs:[{...base,id:'job-inline-saved',op:'op-inline-saved',state:'complete'},{...base,id:'job-inline-uncertain',op:'op-inline-uncertain',state:'failed',error:'EXPORT_UNCERTAIN',prepared:true}],paused:true}),m=createManager(e.d);
    await m.ready;const state=await m.inlineStatus(key,attempt);assert.equal(state.saved,1);assert.equal(state.state,'unknown','uncertain export never advertises a safe retry or complete album');assert.equal(await m.inlineStatus('c'.repeat(64),attempt),null);assert.equal(e.exports,0);
    console.log('PASS inline feedback: durable receipts only; uncertain export stays unknown without repeating publication');
  }
  // The durable intent is visible before removing bytes and survives failure to finalize.
  {
    const base={filename:'saved.png',state:'failed',prepared:true,mime:'image/png',total:png.length,createdAt:1};
    const doomed={...base,id:'job-delete',op:'op-delete',error:'STORAGE_FAILED'};
    const uncertain={...base,id:'job-check',op:'op-check',error:'EXPORT_UNCERTAIN',exportUrl:'blob:owned'};
    const e=env({jobs:[doomed,uncertain],paused:true}),m=createManager(e.d);
    await m.ready;
    const remove=e.d.remove;
    e.d.remove=async id=>{assert(e.data.jobs.find(j=>j.id===id).deleting);return remove(id);};
    await assert.rejects(m.command('remove',uncertain.id),/INVALID_STATE/);
    assert.deepEqual(e.removed,[]);
    e.failWrite=x=>x.jobs.some(j=>j.deleting);
    await assert.rejects(m.command('remove',doomed.id),/STORAGE_FAILED/);
    assert.deepEqual(e.removed,[]);
    assert.equal((await m.list()).jobs.find(j=>j.id===doomed.id).error,'STORAGE_FAILED');
    e.failWrite=x=>!x.jobs.some(j=>j.id===doomed.id);
    await assert.rejects(m.command('remove',doomed.id),/STORAGE_FAILED/);
    assert.deepEqual(e.removed,[doomed.id]);
    assert.equal((await m.list()).jobs.find(j=>j.id===doomed.id).error,'DELETE_PENDING');
    await assert.rejects(m.command('retry',doomed.id),/INVALID_STATE/);
    const recovered=env(e.data),restarted=createManager(recovered.d);
    assert.deepEqual((await restarted.list()).jobs.map(j=>[j.id,j.error,j.ready]),[[uncertain.id,'EXPORT_UNCERTAIN',true]]);
    assert.deepEqual(recovered.removed,[doomed.id]);assert.equal(recovered.exports,0);
    console.log('PASS package A deletion: intent abort, finalization abort, restart and protected uncertain export');
  }
  {
    const target={provider:'telegram',kind:'cloud',account:'123',issuer:'botapi:123',root:'-1001234567890'};
    const job={id:'job-manual',op:'op-manual',state:'failed',error:'EXPORT_UNCERTAIN',prepared:true,filename:'manual.png',total:png.length,createdAt:1,destination:target};
    const e=env({jobs:[job],paused:true});let marks=0,confirmed=0;
    e.d.markPublished=async j=>{assert.equal(j.op,job.op);marks++;return {id:'cloud:'+j.id,state:'complete',filename:j.filename,manualPublication:true};};
    e.d.confirm=async()=>{confirmed++;return true;};
    const m=createManager(e.d);await m.ready;
    await assert.rejects(m.command('markPublished',job.id,'stale'),/INVALID_STATE/);
    await m.command('markPublished',job.id,job.op);
    await assert.rejects(m.command('markPublished',job.id,job.op),/INVALID_STATE/);
    const [row]=(await m.list()).jobs;
    assert.equal(row.state,'complete');assert.equal(row.manualPublication,true);assert.equal(row.telegramChannel,undefined);
    assert.deepEqual([marks,confirmed,e.exports,e.removed.length],[1,1,0,1]);
    console.log('PASS manual Telegram export: exact operation, one committed completion, zero uploads');
  }
  // A verified staging MIME survives byte cleanup; acquisition hints and imported history are never verification evidence.
  {
    const jobs=[{id:'job-mime',filename:'saved.png',state:'complete',mime:'image/png',prepared:false,total:4,source:'',exportUrl:''},
      {id:'job-hint',filename:'pending.mp4',state:'queued',mime:'image/png',expectedMime:'video/mp4',prepared:false,source:'https://media.test/pending'},
      {id:'job-archive',filename:'imported.png',state:'complete',archived:true,mime:'image/png',prepared:false,source:'',exportUrl:''}];
    jobs.forEach(j=>j.createdAt=1);
    const e=env({jobs,paused:true}),m=createManager(e.d);await m.ready;const list=(await m.list()).jobs;
    assert.equal(list.find(j=>j.id==='job-mime').verifiedMime,'image/png');
    assert.equal(list.find(j=>j.id==='job-hint').verifiedMime,undefined);
    assert.equal(list.find(j=>j.id==='job-archive').verifiedMime,undefined);
    assert((await m.backupHistory()).jobs.every(j=>!Object.hasOwn(j,'verifiedMime')));
  }
  // Rechecking an uncertain owned export never downloads or exports again, even with two callers.
  {
    const initial={id:'job-recheck',op:'op-recheck',filename:'intended.png',state:'failed',error:'EXPORT_UNCERTAIN',prepared:true,total:png.length,mime:'image/png',source:'https://media.test/owned',exportUrl:'blob:owned',downloadId:51};
    const e=env({jobs:[initial],paused:true});let item=null,completed=0;
    e.d.search=async()=>item;e.d.complete=async()=>{completed++;};
    const m=createManager(e.d);await m.ready;
    for(const result of [null,{id:51,state:'unknown'},{id:51,state:'interrupted'},{id:51,state:'in_progress'}]) {
      item=result;await assert.rejects(m.command('checkExport',initial.id),/EXPORT_UNCERTAIN/);
      assert.equal((await m.list()).jobs[0].state,'failed');assert.equal(e.removed.length,0);
    }
    item={id:51,state:'complete',filename:'actual (1).png'};
    const results=await Promise.allSettled([m.command('checkExport',initial.id),m.command('checkExport',initial.id)]);
    assert.equal(results.filter(r=>r.status==='fulfilled').length,1);assert.equal(completed,1);
    const j=(await m.list()).jobs[0];assert.equal(j.state,'complete');assert.equal(j.filename,item.filename);assert.equal(j.ready,false);
    assert.equal(e.exports,0);assert.equal(e.stages,0);assert.deepEqual(e.removed,[initial.id]);
    for(const job of [{...initial,archived:true},{...initial,state:'complete'},{...initial,error:'NETWORK_FAILED'}]) {
      const refused=env({jobs:[job],paused:true});let searched=0;refused.d.search=async()=>{searched++;return item;};
      const manager=createManager(refused.d);await manager.ready;const before=searched;
      await assert.rejects(manager.command('checkExport',job.id),/INVALID_STATE/);assert.equal(searched,before);
    }
  }
  // Stops or writes refused between proof and acknowledgement must leave a repeatable recheck after manager recreation.
  {
    const initial={id:'job-confirm-stop',op:'op-confirm-stop',filename:'proof.png',state:'failed',error:'EXPORT_UNCERTAIN',prepared:true,total:png.length,mime:'image/png',source:'https://media.test/owned',exportUrl:'blob:owned',downloadId:51};
    const e=env({jobs:[initial],paused:true}),item={id:51,state:'complete',filename:'proof.png',fileSize:png.length};
    e.d.search=async()=>item;e.d.confirm=async()=>{assert.equal(e.data.jobs[0].state,'failed');throw Error('CONFIRM_STOP');};
    const m=createManager(e.d);await m.ready;await assert.rejects(m.command('checkExport',initial.id),/CONFIRM_STOP/);assert.equal(e.data.jobs[0].state,'failed');
    e.d.confirm=async()=>false;await assert.rejects(m.command('checkExport',initial.id),/EXPORT_UNCERTAIN/);
    e.d.confirm=async()=>true;e.failWrite=value=>value.jobs.some(j=>j.state==='complete');
    await assert.rejects(m.command('checkExport',initial.id),/STORAGE_FAILED/);assert.equal(e.data.jobs[0].state,'failed');
    const restored=env(e.data);restored.d.search=async()=>item;restored.d.confirm=async()=>true;
    const next=createManager(restored.d);await next.ready;await next.command('checkExport',initial.id);assert.equal((await next.list()).jobs[0].state,'complete');
    assert.equal(e.exports+restored.exports,0);assert.equal(e.stages+restored.stages,0);
  }
  // The window between proof and acknowledgement is a command boundary: while the first confirmation is held, a second same-job checkExport and a queued retry/remove neither search, complete nor clean up.
  for(const queued of ['retry','remove'])for(const verdict of [true,false]) {
    const initial={id:'job-barrier',op:'op-barrier',filename:'barrier.png',state:'failed',error:'EXPORT_UNCERTAIN',prepared:true,total:png.length,mime:'image/png',source:'https://media.test/owned',exportUrl:'blob:owned',downloadId:51};
    const e=env({jobs:[initial],paused:true}),item={id:51,state:'complete',filename:'barrier (1).png',fileSize:png.length},events=[],outcome={},removeJob=e.d.remove;
    let confirms=0,open;const barrier=new Promise(r=>open=r),turn=()=>new Promise(r=>setImmediate(r));
    e.d.search=async()=>{events.push('search');return item;};
    e.d.confirm=async(j,seen)=>{const n=++confirms;events.push(`confirm:${n}:${j.op}:${seen.id}`);if(n===1)await barrier;events.push(`verdict:${n}:${verdict}`);return verdict;};
    e.d.complete=async(j,seen)=>{events.push(`complete:${j.op}:${seen.filename}`);};
    e.d.remove=async id=>{events.push('remove:'+id);return removeJob(id);};
    e.d.newAttempt=async()=>{events.push('newAttempt');return 'op-new';};
    const m=createManager(e.d);await m.ready;
    const issue=(name,action)=>m.command(action,initial.id).then(()=>{outcome[name]='ok';},x=>{outcome[name]=x.message;});
    const all=[issue('first','checkExport'),issue('second','checkExport'),issue('queued',queued)];
    await until(()=>confirms===1);await turn();await turn();
    assert.deepEqual(events,['search','confirm:1:op-barrier:51'],`${queued}/${verdict}: only the first proof reached its held confirmation`);
    assert.deepEqual(outcome,{},`${queued}/${verdict}: no command settled while the confirmation is held`);
    assert.equal(e.data.jobs[0].state,'failed');assert.equal(e.data.jobs[0].error,'EXPORT_UNCERTAIN');assert.deepEqual(e.removed,[]);
    open();await Promise.all(all);
    if(verdict) {
      assert.deepEqual(outcome,{first:'ok',second:'INVALID_STATE',queued:queued==='retry'?'INVALID_STATE':'ok'});
      assert.deepEqual(events,['search','confirm:1:op-barrier:51','verdict:1:true','complete:op-barrier:barrier (1).png','remove:job-barrier'],`${queued}: exactly one accepted completion for the proven operation`);
      const rows=(await m.list()).jobs;assert.equal(rows.length,queued==='retry'?1:0);
      if(queued==='retry'){assert.equal(rows[0].state,'complete');assert.equal(rows[0].filename,item.filename);}
    } else {
      assert.equal(outcome.first,'EXPORT_UNCERTAIN');assert.equal(outcome.second,'EXPORT_UNCERTAIN');assert.equal(outcome.queued,queued==='retry'?'EXPORT_UNCERTAIN':'INVALID_STATE');
      assert.deepEqual(events.slice(0,6),['search','confirm:1:op-barrier:51','verdict:1:false','search','confirm:2:op-barrier:51','verdict:2:false'],`${queued}: the queued second proof ran only after the first refusal`);
      if(queued==='remove') {
        assert.deepEqual(events.slice(6),[],'removal cannot discard an unresolved export');assert.equal((await m.list()).jobs[0].error,'EXPORT_UNCERTAIN');assert.equal((await m.list()).jobs[0].ready,true);
      } else {
        assert.deepEqual(events.slice(6),['search','confirm:3:op-barrier:51','verdict:3:false'],'retry preserves the same confirmation boundary');await m.drain();
        const row=(await m.list()).jobs[0];assert.equal(row.state,'failed');assert.equal(row.error,'EXPORT_UNCERTAIN');assert.equal(row.op,initial.op);assert.equal(row.ready,true);
        const restored=env(e.data);let accepted=0;restored.d.search=async()=>item;restored.d.confirm=async()=>true;restored.d.complete=async j=>{assert.equal(j.op,initial.op);accepted++;};
        const again=createManager(restored.d);await again.ready;await again.command('checkExport',initial.id);assert.equal((await again.list()).jobs[0].state,'complete');assert.equal(accepted,1);
        await assert.rejects(again.command('checkExport',initial.id),/INVALID_STATE/);assert.equal(accepted,1);assert.equal(restored.stages,0);assert.equal(restored.exports,0);
      }
      assert(!events.includes('newAttempt'),'a refused proof never starts a new attempt');
      assert.equal(events.filter(x=>x.startsWith('complete:')).length,0,'a refused confirmation never records success');
    }
    assert.equal(e.exports,0);assert.equal(e.stages,0);
    console.log(`PASS roadmap135: confirmation barrier (${queued}, ${verdict?'accepted':'refused'}) serializes same-job commands`);
  }
  // A visible failed row must finish its old cleanup before retry or removal can reuse the job.
  for(const action of ['retry','remove']) {
    const e=env(),failed=[],completed=[];let release,attempts=0;
    const cleanup=new Promise(resolve=>{release=resolve;});
    e.d.stage=async()=>{if(!attempts)throw Error('DOWNLOAD_FAILED');return {size:png.length,mime:'image/png'};};
    e.d.remove=async()=>{await cleanup;};e.d.failed=async j=>failed.push(j.op);
    e.d.newAttempt=async()=>{attempts++;return 'op-retry';};e.d.complete=async j=>completed.push(j.op);
    const m=createManager(e.d);await m.ready;
    const first=m.enqueue({url:'https://media.test/retry.png',filename:'retry.png'},{op:'op-old'}).catch(()=>{});
    await until(()=>e.data.jobs[0]?.state==='failed');
    let done=false;const command=m.command(action,e.data.jobs[0].id).then(()=>{done=true;});
    await wait();assert.equal(done,false);assert.equal(attempts,0);
    release();await Promise.all([first,command]);await m.drain();
    assert.deepEqual(failed,['op-old']);assert.deepEqual(completed,action==='retry'?['op-retry']:[]);
    assert.equal((await m.list()).jobs.length,action==='retry'?1:0);
    console.log('PASS release265: '+action+' waits for prior cleanup and feedback');
  }
  // Removing direct-media sharing clears old metadata without dropping the completed download.
  {
    const signed='https://media.test/file.png?sig=old-private-source',e=env({jobs:[{id:'old-sharing',op:'op-old-sharing',filename:'saved.png',state:'complete',createdAt:1,source:'',shareSource:signed}]}),m=createManager(e.d);
    await m.ready;
    assert.equal(e.data.jobs.length,1);assert.equal(e.data.jobs[0].filename,'saved.png');
    assert(!Object.hasOwn(e.data.jobs[0],'shareSource'),'old sharing metadata is removed on reopen');
    assert(!JSON.stringify(await m.list()).includes('sig=') && !Object.hasOwn((await m.list()).jobs[0],'canShareMedia'),'no direct-media sharing capability is exposed');
  }
  // A generic original upgrade has one sender-bound fallback, after the failed stream is fully removed.
  for (const status of [403,404,200]) {
    const primary='https://media.test/original.png?sig=A%2Fb+z&x=2&x=1',fallback='https://media.test/preview.png?sig=keep%2F+exact';
    const calls=[];
    const x=disk(async(url,options)=>{
      calls.push([url,options]);
      if(url===primary)return new Response(status===200?'<html>not media</html>':'no',{status});
      assert.equal(url,fallback);assert.equal(x.files.size,0,'primary staging removed before fallback fetch');
      return new Response(png);
    });
    const result=await x.s.stage({id:'job-fallback',source:primary,fallbackUrl:fallback,expectedMime:'image/png'});
    assert.equal(result.fallbackUsed,true);assert.equal(calls.length,2);assert.equal(calls[0][0],primary);
    assert(Buffer.from(await x.files.get('job-fallback').arrayBuffer()).equals(png));
  }
  for (const status of [401,429,500]) {
    const calls=[],x=disk(async(url)=>{calls.push(url);return new Response('no',{status})});
    await assert.rejects(x.s.stage({id:'job-no-fallback',source:'https://media.test/original.png',fallbackUrl:'https://media.test/preview.png'}));
    assert(calls.every(url=>url.endsWith('/original.png')),'auth, cooldown and exhausted network retry never choose a preview');
  }
  {
    const x=disk(async()=>new Response(png));
    for(const fallbackUrl of ['http://127.0.0.1/internal.png','http://[::1]/internal.png','javascript:alert(1)','https://user:pass@media.test/a.png']) {
      await assert.rejects(x.s.stage({id:'job-unsafe-fallback',source:'https://media.test/a.png',fallbackUrl,selectedPage:'https://public.test/'}),/INVALID_SOURCE/);
    }
    assert.equal(x.fetches,0);
  }
  {
    const x=disk(async()=>new Response('no',{status:403}));
    await assert.rejects(x.s.stage({id:'job-fallback-once',source:'https://media.test/a.png',fallbackUrl:'https://media.test/b.png'}),/AUTH_REQUIRED/);
    assert.equal(x.fetches,2);assert.equal(x.files.size,0,'a failed fallback has no recursive attempt or partial file');
  }
  {
    const x=disk(async()=>new Response('no',{status:404}));let cancelled=false;
    await assert.rejects(x.s.stage({id:'job-cancel-fallback',attempt:'cancel-fallback',source:'https://media.test/a.png',fallbackUrl:'https://media.test/b.png'},()=>{
      if(!cancelled){cancelled=true;void x.s.abort('job-cancel-fallback','cancel-fallback');}
    }),/CANCELLED/);
    assert.equal(x.fetches,1);assert.equal(x.files.size,0);
  }
  // Production streaming code: known/unknown lengths, typed local file, privacy and refusal before export.
  for(const known of [true,false]) {
    const x=disk(async()=>new Response(png,{headers:known?{'content-length':String(png.length)}:{}})),events=[];
    const j={id:'job-stream',source:'https://media.test/image.png?token=exact',expectedMime:'image/png'};
    const r=await x.s.stage(j,p=>events.push(p));assert.equal(r.mime,'image/png');assert.equal(r.size,png.length);
    // Journal-only phase timings: whole milliseconds, nothing else (no address, header or path).
    assert.deepEqual(Object.keys(r.timing).sort(),['bodyMs','firstByteMs','headersMs','validateMs']);assert(Object.values(r.timing).every(v=>Number.isInteger(v)&&v>=0)&&r.timing.firstByteMs>=r.timing.headersMs);
    assert.equal(events[0].total,known?png.length:null);assert(events.some(x=>x.state==='validating'));
    await x.s.fileUrl(j.id,r.mime);assert.equal(x.objects[0].type,'image/png');assert(Buffer.from(await x.objects[0].arrayBuffer()).equals(png));
    assert.equal(x.fetches,1);assert(await x.s.verify(j.id,png.length,'image/png'));await x.s.remove(j.id);assert.equal(x.files.size,0);
  }
  for(const [body,headers,expected] of [[Buffer.alloc(0),{},'EMPTY_BODY'],[png,{'content-length':String(png.length+1)},'INCOMPLETE_BODY'],[Buffer.from('<html>error</html>'),{},'INVALID_MEDIA'],[png.subarray(0,8),{},'INVALID_MEDIA'],[Buffer.from([255,216,255,0]),{},'INVALID_MEDIA']]) {
    const x=disk(async()=>new Response(body,{headers}));await assert.rejects(x.s.stage({id:'job-bad',source:'https://media.test/x',expectedMime:'image/png'},async()=>{}),new RegExp(expected));assert.equal(x.files.size,0);
  }
  // CONTAINER-CLASS-01: a real Matroska recording (and a HEIC header) is refused before any export; a real WebM recording is staged as video/webm.
  {
    const fx=n=>require('node:fs').readFileSync('tests/fixtures/containers/'+n);
    const mkv=disk(async()=>new Response(fx('matroska-avc1.mkv')));await assert.rejects(mkv.s.stage({id:'job-mkv',source:'https://media.test/v.mkv'},async()=>{}),/INVALID_MEDIA/);assert.equal(mkv.files.size,0,'no Matroska bytes stay staged');
    const heic=Buffer.alloc(256);heic.writeUInt32BE(24,0);heic.write('ftypheic',4);heic.write('mif1heic',16);
    const hx=disk(async()=>new Response(heic));await assert.rejects(hx.s.stage({id:'job-heic',source:'https://media.test/p.heic'},async()=>{}),/INVALID_MEDIA/);
    const webm=disk(async()=>new Response(fx('webm-vp8.webm')));const staged=await webm.s.stage({id:'job-webm',source:'https://media.test/v.webm'},async()=>{});
    assert.equal(staged.mime,'video/webm');assert.equal(staged.size,fx('webm-vp8.webm').length);
  }
  const iso=Buffer.alloc(64);iso.writeUInt32BE(128,0);iso.write('ftypisom',4);
  const malformed=disk(async()=>new Response(iso));await assert.rejects(malformed.s.stage({id:'job-iso',source:'https://media.test/video'},async()=>{}),/INVALID_MEDIA/);
  const quota=disk(async()=>new Response(png,{headers:{'content-length':String(png.length)}}),100);assert.equal((await quota.s.stage({id:'job-quota',source:'https://media.test/x'},async()=>{})).size,png.length,'An advisory underestimate cannot reject bytes the filesystem accepts');
  const binary=disk(async()=>new Response(png));assert.equal((await binary.s.stage({id:'job-binary',source:'https://media.test/x',expectedMime:'application/octet-stream'},async()=>{})).mime,'image/png');
  const cancelled=disk(async()=>new Response(png));await cancelled.s.abort('job-cancel','attempt-1');await assert.rejects(cancelled.s.stage({id:'job-cancel',attempt:'attempt-1',source:'https://media.test/x'},async()=>{}),/CANCELLED/);assert.equal(cancelled.fetches,0);
  // STAGING-LIFECYCLE-01: observable cancellation/byte identity/quota results at the production staging API.
  const stagingCase=async(name,fn)=>{try{await fn();console.log('PASS staging '+name);}catch(e){process.exitCode=1;console.error('FAIL staging '+name+': '+e.message);}};
  await stagingCase('cancel while validating removes the file and settles abort; a fresh attempt can proceed',async()=>{
    const x=disk(async()=>new Response(png)),job={id:'job-late-cancel',attempt:'late-1',source:'https://media.test/a'};let stopped;
    await assert.rejects(x.s.stage(job,async p=>{if(p.state==='validating')stopped=x.s.abort(job.id,job.attempt);}),/CANCELLED/);
    await stopped;assert.equal(x.files.size,0);
    assert.equal((await x.s.stage({...job,attempt:'late-2'},async()=>{})).size,png.length);
  });
  await stagingCase('cancel during writable close removes committed bytes instead of returning success',async()=>{
    const x=disk(async()=>new Response(png)),job={id:'job-close-cancel',attempt:'close-1',source:'https://media.test/a'};let stopped;
    const get=x.dir.getFileHandle;
    x.dir.getFileHandle=async(...args)=>{const h=await get(...args),open=h.createWritable;h.createWritable=async()=>{const w=await open(),close=w.close;w.close=async()=>{stopped=x.s.abort(job.id,job.attempt);await close();};return w;};return h;};
    await assert.rejects(x.s.stage(job,async()=>{}),/CANCELLED/);await stopped;assert.equal(x.files.size,0);
  });
  await stagingCase('restaging a job invalidates its old URL and exposes the new exact bytes',async()=>{
    const second=require('node:fs').readFileSync('icons/48.png');let body=png;
    const x=disk(async()=>new Response(body)),job={id:'job-restage',source:'https://media.test/a'};
    await x.s.stage(job,async()=>{});const first=await x.s.fileUrl(job.id,'image/png');
    body=second;await x.s.stage({...job,source:'https://media.test/b'},async()=>{});const next=await x.s.fileUrl(job.id,'image/png');
    assert.notEqual(next,first);assert(x.revoked.includes(first));assert(Buffer.from(await x.objects.at(-1).arrayBuffer()).equals(second));
    assert.equal(await x.s.fileUrl(job.id,'image/png'),next,'unchanged prepared bytes retain one cached URL');
  });
  for(const known of [true,false])await stagingCase('an exhausted advisory estimate still permits '+(known?'known':'unknown')+' length when the filesystem accepts the file',async()=>{
    const x=disk(async()=>new Response(png,{headers:known?{'content-length':String(png.length)}:{}}));x.d.estimate=async()=>({quota:100,usage:100});
    assert.equal((await x.s.stage({id:'job-full-quota',source:'https://media.test/a'},async()=>{})).size,png.length);
    assert(x.writes.length>0);assert.equal(x.files.size,1);
  });
  await stagingCase('quota refusal aborts the fetch even before a body reader was opened',async()=>{
    let signal;const x=disk(async(_url,options)=>{signal=options.signal;return new Response(png,{headers:{'content-length':String(png.length)}});},100);
    x.dir.getFileHandle=async()=>{throw new DOMException('full','QuotaExceededError');}; // actual filesystem refusal, not an estimate
    await assert.rejects(x.s.stage({id:'job-quota-body',source:'https://media.test/a'},async()=>{}),/STORAGE_QUOTA/);
    assert.equal(signal.aborted,true,'the rejected network body must not remain in flight');assert.equal(x.writes.length,0);
  });
  await stagingCase('missing quota estimates are unknown rather than zero capacity',async()=>{
    const x=disk(async()=>new Response(png));x.d.estimate=async()=>({});
    assert.equal((await x.s.stage({id:'job-unknown-quota',source:'https://media.test/a'},async()=>{})).size,png.length);
  });
  for(const phase of ['write','close'])await stagingCase('native quota failure during '+phase+' remains retryable and removes partial bytes',async()=>{
    const x=disk(async()=>new Response(png)),get=x.dir.getFileHandle;
    x.dir.getFileHandle=async(...args)=>{const h=await get(...args),open=h.createWritable;h.createWritable=async()=>{const w=await open();w[phase]=async()=>{throw new DOMException('full','QuotaExceededError');};return w;};return h;};
    await assert.rejects(x.s.stage({id:'job-native-quota',source:'https://media.test/a'},async()=>{}),/STORAGE_QUOTA/);assert.equal(x.files.size,0);
  });
  await stagingCase('recreating the staging controller recovers complete local bytes without refetching',async()=>{
    const x=disk(async()=>new Response(png)),job={id:'job-reload-ready',source:'https://media.test/a'};
    await x.s.stage(job,async()=>{});const restarted=createStaging(x.d);
    assert(await restarted.verify(job.id,png.length,'image/png'));await restarted.fileUrl(job.id,'image/png');
    assert(Buffer.from(await x.objects.at(-1).arrayBuffer()).equals(png));assert.equal(x.fetches,1);
  });

  // Independent exports overlap; ready is not synonymous with saved.
  const e=env();e.autoComplete=false;const m=createManager(e.d);await m.ready;
  const a=m.enqueue({url:'https://media.test/a?signature=preserve',filename:'folder/a.png'},{mime:'image/png'});
  const b=m.enqueue({url:'https://media.test/b',filename:'b.png'});await Promise.all([a,b]);assert.equal(e.stages,2);assert.equal((await m.list()).jobs.find(x=>x.filename==='a.png').state,'exporting');
  assert.deepEqual(m.output(101),{mime:'image/png',evidence:'verified_mime',type:'pic',sizeBytes:png.length,sizeKind:'measured'});
  assert(!JSON.stringify(await m.list()).includes('signature=') && !JSON.stringify(await m.list()).includes('folder/'));
  e.native.get(101).state='complete';await b;assert.equal(e.stages,2);e.native.get(102).state='complete';await m.drain();assert((await m.list()).jobs.every(x=>x.state==='complete' && x.location==='browser'));
  // Journal-only phase timings: the admission wait and the export wait are reported per job as numbers; a failing reporter never changes the job.
  {const t=env(),seen=[];t.d.timing=(j,x)=>{seen.push([j.id,x]);throw Error('reporter failure');};const tm=createManager(t.d);await tm.ready;await tm.enqueue({url:'https://media.test/t',filename:'t.png'});await tm.drain();
   assert.equal((await tm.list()).jobs[0].state,'complete','a failing timing reporter changes nothing');
   assert.deepEqual(seen.flatMap(([,x])=>Object.keys(x)).sort(),['exportMs','queueMs']);assert(seen.every(([id,x])=>/^job-/.test(id)&&Object.values(x).every(v=>Number.isInteger(v)&&v>=0)));}
  // A stalled origin cannot monopolize all three slots; only two jobs from one origin run.
  {
  const parallel=env({jobs:[],paused:true}),holds=new Map(),started=[];
  parallel.d.stage=async(j,signal)=>{started.push(j.source);return new Promise((resolve,reject)=>{holds.set(j.id,()=>resolve({size:png.length,mime:'image/png'}));signal.addEventListener('abort',()=>reject(Error('CANCELLED')),{once:true});});};
  const pm3=createManager(parallel.d);await pm3.ready;
  const responses=['https://a.test/one','https://a.test/two','https://a.test/three','https://b.test/one','https://c.test/one'].map((url,i)=>pm3.enqueue({url,filename:'parallel-'+i+'.png'}).catch(e=>e.message));
  await until(async()=> (await pm3.list()).jobs.length===5);await pm3.command('pause');await until(()=>started.length===3);
  assert.deepEqual(started,['https://a.test/one','https://a.test/two','https://b.test/one']);
  const activeJobs=(await pm3.list()).jobs.filter(j=>j.state==='receiving');assert.equal(activeJobs.length,3);
  await pm3.command('pause');const bjob=activeJobs.find(j=>j.filename==='parallel-3.png');holds.get(bjob.id)();await until(async()=> (await pm3.list()).jobs.find(j=>j.id===bjob.id).state==='complete');
  assert.equal(started.length,3,'Pause keeps queued transfers waiting while active transfers complete');
  await pm3.command('cancel',activeJobs.find(j=>j.filename==='parallel-0.png').id);await until(async()=> (await pm3.list()).jobs.some(j=>j.state==='cancelled'));
  assert((await pm3.list()).jobs.some(j=>j.filename==='parallel-1.png' && j.state==='receiving'),'Cancelling one active transfer keeps its peer alive');
  await pm3.command('pause');await until(()=>started.length===5);for(const finish of holds.values())finish();await Promise.all(responses);await pm3.drain();
  assert.equal((await pm3.list()).jobs.filter(j=>j.state==='complete').length,4);
  // A 429 blocks that source origin while another origin can still finish.
  const limited=env({jobs:[],paused:true});let attempts=0;
  const fastStage=limited.d.stage;limited.d.stage=async(j,...args)=>{if(j.filename==='limit.png' && !attempts++)throw Object.assign(Error('RATE_LIMIT'),{retryAt:Date.now()+150});return fastStage(j,...args);};
  const lm=createManager(limited.d);await lm.ready;
  const waits=['https://limited.test/a','https://limited.test/b','https://other.test/c'].map((url,i)=>lm.enqueue({url,filename:i===0?'limit.png':i===1?'peer.png':'other.png'}));
  await until(async()=> (await lm.list()).jobs.length===3);await lm.command('pause');await until(async()=> (await lm.list()).jobs.some(j=>j.filename==='other.png' && j.state==='complete'));
  assert.equal((await lm.list()).jobs.find(j=>j.filename==='peer.png').state,'queued');await Promise.all(waits);await lm.drain();
  }
  // Local export failure retains full bytes. Explicit retry does not receive remotely again.
  {
    const fs=env({jobs:[],paused:true}),exports=new Map();let finish;
    fs.d.export=async(url,filename,j)=>{assert.equal(j.directoryId,'directory-chosen');const id='file:'+j.id;exports.set(id,{id,url,filename,state:'in_progress',fileSize:png.length});await new Promise(r=>finish=r);exports.get(id).state='complete';return id;};
    fs.d.search=async(id,url)=>exports.get(id) || [...exports.values()].find(x=>x.url===url);
    const manager=createManager(fs.d);await manager.ready;let settled=false;
    const result=manager.enqueue({url:'https://media.test/custom',filename:'folder/custom.png'},{directoryId:'directory-chosen'}).then(id=>{settled=true;return id;});
    await until(()=>fs.data.jobs.length===1);assert.equal(fs.data.jobs[0].directoryId,'directory-chosen');await manager.command('pause');await until(()=>Boolean(finish));
    assert(!settled,'Directory export does not signal success before atomic close');finish();assert.equal(await result,'file:job-1');await manager.drain();
    assert.equal((await manager.list()).jobs[0].state,'complete');assert.equal((await manager.list()).jobs[0].downloadId,null,'Directory receipt never becomes public Chrome ID');assert.equal((await manager.list()).jobs[0].location,'directory','Only the backend kind reaches UI, without a path or handle');assert(fs.removed.includes('job-1'));
    const lostReply=env();let receipt,searches=0;lostReply.d.export=async(url,filename,j)=>{receipt={id:'file:'+j.id,url,filename:'actual (1).png',state:'complete'};return receipt.id;};lostReply.d.search=async()=>{if(++searches===1)throw Error('lookup reply lost');return receipt;};
    const committed=createManager(lostReply.d);await committed.ready;assert.equal(await committed.enqueue({url:'https://media.test/lost-reply',filename:'intended.png'},{directoryId:'directory-chosen'}),'file:job-1');await committed.drain();assert(lostReply.removed.includes('job-1'));assert(!(await committed.list()).jobs[0].ready && (await committed.list()).jobs[0].filename==='actual (1).png','Committed export after lost reply cleans staging and keeps actual name');
    const lost=env({jobs:[{id:'job-lost-file',state:'exporting',directoryId:'directory-chosen',filename:'a.png',downloadId:null,exportUrl:'blob:lost',prepared:true,total:png.length,mime:'image/png'}],paused:false});
    lost.d.search=async()=>({id:'file:job-lost-file',state:'unknown',error:'EXPORT_UNCERTAIN'});
    const restarted=createManager(lost.d);await restarted.ready;assert.equal((await restarted.list()).jobs[0].error,'EXPORT_UNCERTAIN');await assert.rejects(restarted.command('retry','job-lost-file'),/EXPORT_UNCERTAIN/);assert.equal(lost.exports,0,'Uncertain file export never retries blindly');
    exports.clear();const denied=env();let allow=false;denied.d.export=async(url,filename,j)=>{if(!allow)throw Error('DIRECTORY_ACCESS_REQUIRED');exports.set('file:'+j.id,{id:'file:'+j.id,url,filename,state:'complete'});return 'file:'+j.id;};denied.d.search=fs.d.search;
    const retry=createManager(denied.d);await retry.ready;await assert.rejects(retry.enqueue({url:'https://media.test/denied',filename:'denied.png'},{directoryId:'directory-chosen'}),/DIRECTORY_ACCESS_REQUIRED/);await retry.drain();assert((await retry.list()).jobs[0].ready);allow=true;await retry.command('retry',(await retry.list()).jobs[0].id);await retry.drain();assert.equal(denied.stages,1,'Restored access exports retained bytes');
  }
  const f=env();const exportFile=f.d.export;let fail=true;f.d.export=async(...args)=>{if(fail)throw Error('EXPORT_FAILED');return exportFile(...args)};
  const fm=createManager(f.d);await fm.ready;await assert.rejects(fm.enqueue({url:'https://media.test/retry',filename:'retry.png'}),/EXPORT_FAILED/);await fm.drain();
  let j=(await fm.list()).jobs[0];assert(j.ready && j.state==='failed');fail=false;await fm.command('retry',j.id);await fm.drain();assert.equal(f.stages,1);assert.equal((await fm.list()).jobs[0].state,'complete');
  // Accepted export + failed ID journal write + subsequent native interruption stays retryable and does not stop next job.
  const g=env();g.autoComplete=false;let failed=false;g.failWrite=x=>{if(!failed && x.jobs.some(j=>j.downloadId===101)){failed=true;return true}return false};
  const ge=g.d.export;g.d.export=async(...args)=>{const id=await ge(...args);setTimeout(()=>g.native.get(id).state=id===101?'interrupted':'complete',10);return id;};
  const gm=createManager(g.d);await gm.ready;const ga=gm.enqueue({url:'https://media.test/g',filename:'g.png'}),gb=gm.enqueue({url:'https://media.test/g2',filename:'g2.png'});await ga;await gb;await gm.drain();
  assert.equal((await gm.list()).jobs.find(x=>x.filename==='g.png').state,'failed');assert((await gm.list()).jobs.find(x=>x.filename==='g.png').ready);assert.equal((await gm.list()).jobs.find(x=>x.filename==='g2.png').state,'complete');assert.equal(g.exports,2);
  // A failed prepared flag does not authorize exporting lost or changed bytes.
  const lost=env({jobs:[{id:'job-lost',filename:'lost.png',state:'failed',prepared:true,source:'https://media.test/original',mime:'image/png',total:png.length}],paused:false});lost.d.verify=async()=>false;
  const lm=createManager(lost.d);await lm.ready;await assert.rejects(lm.command('retry','job-lost'),/PREPARED_FILE_MISSING/);assert.equal(lost.exports,0);assert(!(await lm.list()).jobs[0].ready);
  await lm.command('retry','job-lost');await lm.drain();assert.equal(lost.stages,1);assert.equal(lost.exports,1);
  // Crash after terminal journal commit still cleans the owned staging file on the next start; no new export.
  const h=env({jobs:[{id:'job-old',filename:'old.png',state:'complete',prepared:true,source:'https://media.test/x',exportUrl:'blob:old'}],paused:false});const hm=createManager(h.d);await hm.ready;assert.deepEqual(h.removed,['job-old']);assert.equal(h.exports,0);assert(!(await hm.list()).jobs[0].ready);
  // Exact persisted local export identity is recovered without a second export.
  const k=env({jobs:[{id:'job-recover',filename:'r.png',state:'exporting',prepared:true,mime:'image/png',total:png.length,exportUrl:'blob:owned',createdAt:Date.now()}],paused:false});k.native.set(123,{id:123,url:'blob:owned',state:'complete'});const km=createManager(k.d);await km.ready;assert.equal(k.exports,0);assert.equal((await km.list()).jobs[0].state,'complete');
  const missing=env({jobs:[{id:'job-missing',filename:'m.png',state:'exporting',prepared:true,exportUrl:'blob:missing',createdAt:Date.now()}],paused:false});missing.d.verify=async()=>false;missing.native.set(456,{id:456,url:'blob:missing',state:'complete'});
  const mm=createManager(missing.d);await mm.ready;assert.equal((await mm.list()).jobs[0].state,'complete');assert.equal(missing.exports,0);
  const paused=env({jobs:[{id:'job-paused',filename:'p.png',state:'exporting',prepared:true,exportUrl:'blob:paused',createdAt:Date.now()}],paused:true});paused.native.set(789,{id:789,url:'blob:paused',state:'in_progress'});
  const pm=createManager(paused.d);await pm.ready;await pm.command('cancel','job-paused');await pm.drain();assert.equal((await pm.list()).jobs[0].state,'cancelled');assert.equal(paused.native.get(789).state,'interrupted');assert.equal(paused.exports,0);
  // A queued failed/missing feedback attempt gets a new owned attempt on recovery; explicit retries count actual new attempts.
  const session={};let seq=0;const idb=require('./helpers/idb.cjs')();
  const stats=MediaLatchStatistics.createStatistics({indexedDB:idb,legacy:async()=>null,isEnabled:async()=>true});
  const t=ImageSaverFeedbackTracker.createTracker({storage:{get:async key=>session[key],set:async(key,val)=>{session[key]=structuredClone(val)}},genId:()=>`op-manager-${++seq}`,getDownloadItem:async id=>q.native.get(id),onFinished:r=>stats.record(r)});
  const old=await t.begin({sourceUrl:'https://media.test/x'});await t.fail(old,{stage:'download',code:'NETWORK_ERROR'});
  const q=env();q.d.newAttempt=j=>t.begin({sourceUrl:j.source});q.d.attach=(j,id)=>t.attachDownload(j.op,id,{filename:j.filename,output:{type:'pic',mime:j.mime,evidence:'verified_mime',sizeBytes:j.total,sizeKind:'measured'}});q.d.complete=j=>t.downloadTerminal(j.downloadId,'complete');q.d.failed=j=>t.fail(j.op,{stage:'download',code:j.error});
  let once=true;const exp=q.d.export;q.d.export=async(...args)=>{if(once){once=false;throw Error('EXPORT_FAILED')}return exp(...args)};
  const qm=createManager(q.d);await qm.ready;await assert.rejects(qm.enqueue({url:'https://media.test/x',filename:'q.png'},{op:old}),/EXPORT_FAILED/);await qm.drain();await qm.command('retry',(await qm.list()).jobs[0].id);await qm.drain();await until(async()=> (await stats.list()).stats.success===1);
  assert.equal((await stats.list()).stats.failed,1);assert.equal((await stats.list()).stats.total,2);
  // Removing a download row never changes statistics: the totals and every site bucket stay as they were.
  {const before=JSON.stringify(await stats.list());const done=(await qm.list()).jobs.find(j=>j.state==='complete');assert(done);await qm.command('remove',done.id);assert.equal((await qm.list()).jobs.some(j=>j.id===done.id),false);assert.equal(JSON.stringify(await stats.list()),before);}
  // Recover an accepted export before its ID attachment, including an old terminal feedback attempt.
  for(const sameWorker of [false,true]) {
    const storage={},native=env();native.autoComplete=false;let n=0;
    const aggregate=MediaLatchStatistics.createStatistics({indexedDB:require('./helpers/idb.cjs')(),legacy:async()=>null,isEnabled:async()=>true});
    const tracker=ImageSaverFeedbackTracker.createTracker({storage:{get:async key=>storage[key],set:async(key,val)=>{storage[key]=structuredClone(val)}},genId:()=>`op-recovery-${sameWorker}-${++n}`,getDownloadItem:async id=>native.native.get(id),onFinished:r=>aggregate.record(r)});
    const oldOp=await tracker.begin({sourceUrl:'https://media.test/original'});await tracker.fail(oldOp,{stage:'download',code:'WORKER_RESTARTED'});
    const job={id:'job-window',op:oldOp,filename:'window.png',state:'exporting',prepared:true,mime:'image/png',total:png.length,exportUrl:'blob:owned-window',source:'https://media.test/original',createdAt:Date.now()};
    native.d.store.get=async()=>({jobs:[job],paused:sameWorker});
    native.native.set(321,{id:321,url:job.exportUrl,filename:'window.png',state:'in_progress'});
    native.d.recoverAttempt=async j=>{const r=await tracker.get(j.op);return r && !ImageSaverFeedback.isTerminal(r.state)?j.op:tracker.begin({sourceUrl:j.source})};
    native.d.attach=(j,id)=>tracker.attachDownload(j.op,id,{filename:j.filename,output:{type:'pic',mime:j.mime,evidence:'verified_mime',sizeBytes:j.total,sizeKind:'measured'}});
    native.d.complete=j=>tracker.downloadTerminal(j.downloadId,'complete');
    // Hold the recovered poll before it rechecks feedback, rather than using queue pause to freeze an accepted export.
    let releasePoll;const pollGate=new Promise(resolve=>{releasePoll=resolve;});
    if(sameWorker){let lookups=0;const search=native.d.search;native.d.search=async(...args)=>{const item=await search(...args);if(++lookups===2)await pollGate;return item;};}
    const rm=createManager(native.d);await rm.ready;
    if(sameWorker) {
      const current=await tracker.get(job.op);await tracker.fail(current.id,{stage:'download',code:'NETWORK_ERROR',force:true});assert.equal((await tracker.get(current.id)).state,'failed');
      await rm.command('pause');releasePoll();
    }
    await until(async()=>{const current=(await rm.list()).jobs[0];const r=await tracker.get(current.op);return r?.state==='saving' && r.downloadId===321});
    native.native.get(321).state='complete';await rm.drain();await until(async()=> (await aggregate.list()).stats.success===1);
    assert.equal(native.exports,0);assert.equal((await rm.list()).jobs[0].state,'complete');assert.equal((await aggregate.list()).stats.success,1);
  }
  // MANAGER-RECOVERY-01 regressions:
  // 1. Interrupted reception: restart leaves op failed in hydrated tracker, 1 failed in statistics; explicit retry re-stages and succeeds (total 2).
  {
    const storage={}, native=env(); let n=0;
    const stats=MediaLatchStatistics.createStatistics({indexedDB:require('./helpers/idb.cjs')(),legacy:async()=>null,isEnabled:async()=>true});
    const tracker1=ImageSaverFeedbackTracker.createTracker({storage:{get:async key=>storage[key],set:async(key,val)=>{storage[key]=structuredClone(val)}},genId:()=>'op-interrupt-' + (++n),getDownloadItem:async id=>native.native.get(id),onFinished:r=>stats.record(r)});
    await tracker1.ready();
    const initOp=await tracker1.begin({sourceUrl:'https://media.test/interrupted'});
    const job={id:'job-interrupted',op:initOp,filename:'interrupted.png',source:'https://media.test/interrupted',state:'receiving',received:100,total:png.length,prepared:false,error:'',createdAt:Date.now()};
    native.d.store.get=async()=>({jobs:[job],paused:false});

    // Worker restarts: both feedbackTracker and downloadManager hydrate from durable storage
    const tracker2=ImageSaverFeedbackTracker.createTracker({storage:{get:async key=>storage[key],set:async(key,val)=>{storage[key]=structuredClone(val)}},genId:()=>'op-interrupt-' + (++n),getDownloadItem:async id=>native.native.get(id),onFinished:r=>stats.record(r)});
    await tracker2.ready();

    native.d.newAttempt=j=>tracker2.begin({sourceUrl:j.source});
    native.d.attach=(j,id)=>tracker2.attachDownload(j.op,id,{filename:j.filename,output:{type:'pic',mime:j.mime,evidence:'verified_mime',sizeBytes:j.total,sizeKind:'measured'}});
    native.d.complete=j=>tracker2.downloadTerminal(j.downloadId,'complete');

    const im=createManager(native.d);await im.ready;
    assert.equal((await im.list()).jobs[0].state,'failed');
    assert.equal((await im.list()).jobs[0].error,'WORKER_RESTARTED');
    assert.deepEqual(native.removed,['job-interrupted']);
    await until(async()=>(await stats.list()).stats.failed===1);
    assert.equal((await stats.list()).stats.failed,1);
    assert.equal((await stats.list()).stats.total,1);
    await im.command('retry','job-interrupted');await im.drain();
    assert.equal((await im.list()).jobs[0].state,'complete');
    assert.equal(native.stages,1);assert.equal(native.exports,1);
    await until(async()=>(await stats.list()).stats.success===1);
    assert.equal((await stats.list()).stats.failed,1);
    assert.equal((await stats.list()).stats.success,1);
    assert.equal((await stats.list()).stats.total,2);
  }
  // 2. Restart after preparation before native export: retains validated bytes, retry exports without second GET.
  {
    const native=env();let stages=0;
    const job={id:'job-prep-restart',filename:'prep.png',source:'https://media.test/prep',state:'ready',received:png.length,total:png.length,mime:'image/png',prepared:true,error:'',createdAt:Date.now()};
    native.d.store.get=async()=>({jobs:[job],paused:false});
    native.d.stage=async()=>{stages++;return {size:png.length,mime:'image/png'};};
    const pm=createManager(native.d);await pm.ready;
    assert.equal((await pm.list()).jobs[0].state,'failed');
    assert.equal((await pm.list()).jobs[0].ready,true);
    await pm.command('retry','job-prep-restart');await pm.drain();
    assert.equal((await pm.list()).jobs[0].state,'complete');
    assert.equal(stages,0);
    assert.equal(native.exports,1);
  }
  // 3. Prepared bytes corrupted or truncated before export: refuses corrupt export at run-time wasPrepared check (download_manager.js:93), marks PREPARED_FILE_MISSING, retry re-fetches.
  {
    let valid=true, stages=0;
    const native=env();
    native.d.verify=async()=>valid;
    native.d.stage=async()=>{stages++;valid=true;return {size:png.length,mime:'image/png'};};
    // Start with paused manager and queued prepared job
    const job={id:'job-trunc',filename:'trunc.png',source:'https://media.test/trunc',state:'queued',received:png.length,total:png.length,mime:'image/png',prepared:true,error:'',createdAt:Date.now()};
    native.d.store.get=async()=>({jobs:[job],paused:true});
    const tm=createManager(native.d);await tm.ready;
    // Passes ready hydration because valid is true
    assert.equal((await tm.list()).jobs[0].state,'queued');
    assert.equal((await tm.list()).jobs[0].ready,true);
    // Invalidate bytes on disk AFTER ready but BEFORE run(j) executes
    valid=false;
    // Unpause queue to trigger run(j)
    await tm.command('pause');await tm.drain();
    // On base 99e20412, run(j) lacked run-time verify check and exported corrupt file (native.exports === 1).
    // On fixed download_manager.js:93, wasPrepared check catches invalid bytes, throws PREPARED_FILE_MISSING, refuses export (native.exports === 0).
    assert.equal(native.exports,0);
    assert.equal((await tm.list()).jobs[0].state,'failed');
    assert.equal((await tm.list()).jobs[0].error,'PREPARED_FILE_MISSING');
    assert.equal((await tm.list()).jobs[0].ready,false);
    await tm.command('retry','job-trunc');await tm.drain();
    assert.equal((await tm.list()).jobs[0].state,'complete');
    assert.equal(stages,1);assert.equal(native.exports,1);
  }
  // 4. Injected storage-quota failure: partial bytes cleaned, no success increment, next job proceeds.
  {
    const storage={}, native=env(); let n=0;
    const stats=MediaLatchStatistics.createStatistics({indexedDB:require('./helpers/idb.cjs')(),legacy:async()=>null,isEnabled:async()=>true});
    const tracker=ImageSaverFeedbackTracker.createTracker({storage:{get:async key=>storage[key],set:async(key,val)=>{storage[key]=structuredClone(val)}},genId:()=>'op-quota-' + (++n),getDownloadItem:async id=>native.native.get(id),onFinished:r=>stats.record(r)});
    native.d.newAttempt=j=>tracker.begin({sourceUrl:j.source});
    native.d.attach=(j,id)=>tracker.attachDownload(j.op,id,{filename:j.filename,output:{type:'pic',mime:j.mime,evidence:'verified_mime',sizeBytes:j.total,sizeKind:'measured'}});
    native.d.complete=j=>tracker.downloadTerminal(j.downloadId,'complete');
    native.d.failed=j=>tracker.fail(j.op,{stage:j.prepared?'save':'download',code:j.error});
    let failQuota=true;
    const oldStage=native.d.stage;
    native.d.stage=async(j,signal,p)=>{if(failQuota && j.filename==='quota.png')throw Error('STORAGE_QUOTA');return oldStage(j,signal,p);};
    const qm=createManager(native.d);await qm.ready;
    const opA=await tracker.begin({sourceUrl:'https://media.test/quota'});
    const opB=await tracker.begin({sourceUrl:'https://media.test/next'});
    const qa=qm.enqueue({url:'https://media.test/quota',filename:'quota.png'},{op:opA});
    const qb=qm.enqueue({url:'https://media.test/next',filename:'next.png'},{op:opB});
    await assert.rejects(qa,/STORAGE_QUOTA/);
    await qb;await qm.drain();
    assert.equal((await qm.list()).jobs.find(j=>j.filename==='quota.png').state,'failed');
    assert.equal((await qm.list()).jobs.find(j=>j.filename==='next.png').state,'complete');
    assert(native.removed.some(id=>id==='job-1' || id.startsWith('job-')));
    await until(async()=>(await stats.list()).stats.success===1);
    assert.equal((await stats.list()).stats.failed,1);
    assert.equal((await stats.list()).stats.success,1);
    assert.equal((await stats.list()).stats.total,2);
  }
  // 5. Staging error preservation: secondary removeEntry rejection does not mask primary staging error (staging.js:79).
  {
    const s = createStaging({
      directory: async () => ({
        getDirectoryHandle: async () => ({
          getFileHandle: async () => { throw Error('STORAGE_QUOTA'); },
          removeEntry: async () => { throw Error('DISK_REMOVE_REJECTED'); }
        })
      }),
      fetch: async () => ({
        ok: true, status: 200, headers: new Map([['content-length', '100']]),
        body: { getReader: () => ({ read: async () => ({ done: false, value: new Uint8Array(10) }), cancel: async () => {} }) }
      }),
      estimate: async () => ({ quota: 1000, usage: 0 }),
      origin: 'chrome-extension://test',
      sniff: () => 'image/png',
      malformed: () => false
    });
    // On base staging.js, removeEntry rejection masked STORAGE_QUOTA with DISK_REMOVE_REJECTED.
    // On fixed staging.js:79, primary STORAGE_QUOTA is preserved.
    await assert.rejects(s.stage({ id: 'job-stage-err', source: 'https://media.test/pic.png' }), /STORAGE_QUOTA/);
  }
  // 6. Manager secondary remove rejection: does not strand enqueue promise, reports failure, unblocks queue (download_manager.js:125).
  {
    const native = env();
    native.d.stage = async () => { throw Error('STORAGE_QUOTA'); };
    native.d.remove = async () => { throw Error('DISK_REMOVE_REJECTED'); };
    let failedReported = false;
    native.d.failed = async j => { if (j.error === 'STORAGE_QUOTA') failedReported = true; };
    const dm = createManager(native.d);
    await dm.ready;
    const p = dm.enqueue({ url: 'https://media.test/quota', filename: 'quota.png' });
    const race = Promise.race([
      p.then(() => 'resolved', err => err.message),
      new Promise(r => setTimeout(() => r('TIMEOUT_STRANDED'), 1000))
    ]);
    const outcome = await race;
    // On base download_manager.js, d.remove rejection bypassed settle(), stranding enqueue promise indefinitely (TIMEOUT_STRANDED).
    // On fixed download_manager.js:125, enqueue rejects with STORAGE_QUOTA, d.failed is called, and promise settles.
    assert.equal(outcome, 'STORAGE_QUOTA');
    assert.equal(failedReported, true);
    assert.equal((await dm.list()).jobs[0].state, 'failed');
  }
  // 6a. A transient removal failure of temporary bytes stays a durable cleanup obligation: a restart removes them without refetch,
  // export or a change of the terminal result, and the obligation is never mistaken for prepared bytes.
  for (const how of ['failed', 'cancelled']) {
    const e = env(); let refuse = true; const removed = [];
    e.d.remove = async id => { if (refuse) throw Error('DISK_REMOVE_REJECTED'); removed.push(id); };
    if (how === 'failed') e.d.stage = async () => { throw Error('HTTP_ERROR'); };
    else e.d.stage = (j, signal) => new Promise((_, reject) => signal.addEventListener('abort', () => reject(Error('CANCELLED'))));
    const first = createManager(e.d); await first.ready;
    const p = first.enqueue({ url: 'https://media.test/cleanup.png', filename: 'cleanup.png' }); p.catch(() => {});
    if (how === 'cancelled') { await until(async () => (await first.list()).jobs[0]?.state === 'receiving'); await first.command('cancel', (await first.list()).jobs[0].id); }
    await assert.rejects(p); await first.drain();
    const stored = e.data.jobs[0];
    assert.equal(stored.state, how); assert.equal(stored.cleanup, true, how + ': the failed removal is persisted as a cleanup obligation'); assert.equal(stored.prepared, false, how + ': the obligation is not prepared bytes');
    refuse = false; let stages = 0, exports = 0; e.d.stage = async () => { stages++; throw Error('UNEXPECTED_REFETCH'); }; e.d.export = async () => { exports++; return 1; };
    const restarted = createManager(e.d); await restarted.ready; await restarted.drain();
    assert.deepEqual(removed, [stored.id], how + ': the restart removes the temporary bytes once');
    assert.equal(e.data.jobs[0].state, how); assert.equal(e.data.jobs[0].error, stored.error); assert(!e.data.jobs[0].cleanup, how + ': the obligation is cleared after removal');
    assert.equal(stages + exports, 0, how + ': no refetch or export');
  }
  // 6c. Exhausted RATE_LIMIT retries fail only that job: no automatic global pause, another origin continues, the user's pause still holds
  // new acquisition while an accepted export reconciles, and a stored backoff deadline survives a restart.
  {
    const e = env(); let limitedCalls = 0; const stage = e.d.stage;
    e.d.stage = async (j, ...a) => { if (j.source.includes('limited.test')) { limitedCalls++; throw Object.assign(Error('RATE_LIMIT'), {retryAt: Date.now() + 5}); } return stage(j, ...a); };
    const m = createManager(e.d); await m.ready;
    const limited = m.enqueue({url: 'https://limited.test/a', filename: 'limited.png'}).catch(x => x.message);
    const other = m.enqueue({url: 'https://other.test/b', filename: 'other.png'}).catch(x => x.message);
    assert.equal(await limited, 'RATE_LIMIT'); assert.notEqual(await Promise.race([other, new Promise(r => setTimeout(() => r('STRANDED'), 2000))]), 'STRANDED', 'another origin is not stranded by the exhausted job'); await m.drain();
    let l = await m.list();
    assert.equal(limitedCalls, 4, 'one attempt and three bounded retries'); assert.equal(l.jobs.find(j => j.filename === 'limited.png').state, 'failed');
    assert.equal(l.paused, false, 'exhausted retries do not pause unrelated acquisition'); assert.equal(l.jobs.find(j => j.filename === 'other.png').state, 'complete');
    assert.equal(await m.enqueue({url: 'https://third.test/c', filename: 'third.png'}).then(() => 'ok'), 'ok', 'later work still starts without a manual resume');
    // the user's own pause: new work waits, an accepted export still reconciles
    await m.command('pause'); e.autoComplete = false;
    const held = m.enqueue({url: 'https://third.test/d', filename: 'held.png'}); held.catch(() => {});
    await until(async () => (await m.list()).jobs.some(j => j.filename === 'held.png'));
    await new Promise(r => setTimeout(r, 30)); assert.equal((await m.list()).jobs.find(j => j.filename === 'held.png').state, 'queued', 'a manual pause keeps new acquisition waiting');
  }
  {
    const e = env({paused: true, jobs: [{id: 'job-accepted', filename: 'accepted.png', state: 'exporting', prepared: true, mime: 'image/png', total: png.length, exportUrl: 'blob:accepted', downloadId: 900, createdAt: Date.now()}]});
    e.native.set(900, {id: 900, url: 'blob:accepted', state: 'in_progress'}); setTimeout(() => { e.native.get(900).state = 'complete'; }, 30);
    const m = createManager(e.d); await m.ready; await until(async () => (await m.list()).jobs[0].state === 'complete');
    assert.equal((await m.list()).paused, true, 'an accepted export reconciles during a manual pause'); assert.equal(e.exports, 0);
  }
  {
    const deadline = Date.now() + 120, e = env({paused: false, jobs: [{id: 'job-backoff', op: 'op-backoff', source: 'https://limited.test/x', filename: 'backoff.png', state: 'queued', createdAt: 1, received: 0, total: null, speed: 0, prepared: false, error: 'RATE_LIMIT', retries: 2, retryAt: deadline}]});
    const starts = []; const stage = e.d.stage; e.d.stage = async (j, ...a) => { starts.push(Date.now()); return stage(j, ...a); };
    const m = createManager(e.d); await m.ready; await until(async () => (await m.list()).jobs[0].state === 'complete');
    assert(starts.length === 1 && starts[0] >= deadline, 'a restart during backoff waits for the stored deadline'); assert.equal(e.data.jobs[0].retries, 2, 'the bounded retry count is kept across the restart');
  }
  for(const restart of [false,true]) {
    const deadline=Date.now()+450;
    const record=(id,url,extra={})=>({id,op:'op-'+id,filename:id+'.png',source:url,state:'queued',createdAt:1,received:0,total:null,speed:0,prepared:false,...extra});
    const e=env({paused:true,jobs:[record('final','https://limited.test/final',{retries:3}),record('peer','https://limited.test/peer'),record('other','https://other.test/ok')]});
    const starts=[],stage=e.d.stage;
    e.d.stage=async(j,...args)=>{starts.push({id:j.id,at:Date.now()});if(j.id==='final')throw Object.assign(Error('RATE_LIMIT'),{retryAt:deadline});return stage(j,...args);};
    const m=createManager(e.d);await m.ready;await m.command('pause');
    await until(()=>e.data.jobs.find(j=>j.id==='final').state==='failed');
    assert.equal(e.data.jobs.find(j=>j.id==='final').retryAt,deadline,'the last Retry-After survives exhaustion');
    assert.equal(e.data.jobs.find(j=>j.id==='final').retries,4,'final retry count is durable');
    await until(()=>e.data.jobs.find(j=>j.id==='other').state==='complete');
    assert(!starts.some(j=>j.id==='peer'),'the same origin waits while the other origin finishes');
    if(restart){
      await m.command('pause');const snapshot=structuredClone(e.data);snapshot.paused=false;
      const restored=env(snapshot),stage=restored.d.stage;
      restored.d.stage=async(j,...args)=>{starts.push({id:j.id,at:Date.now()});return stage(j,...args);};
      const reopened=createManager(restored.d);await reopened.ready;await reopened.drain();
      assert.equal(restored.data.jobs.find(j=>j.id==='peer').state,'complete');
    }else await m.drain();
    assert(starts.find(j=>j.id==='peer').at>=deadline,'a final Retry-After blocks the same origin'+(restart?' across restart':''));
    console.log('PASS exhausted-rate-limit-cooldown'+(restart?'-restart':''));
  }
  {
    const name='medialatch-download-retry', deadline=Date.now()+60000;
    const stored={jobs:[{id:'job-alarm',op:'op-alarm',source:'https://limited.test/x',filename:'alarm.png',state:'queued',createdAt:1,received:0,total:null,speed:0,prepared:false,error:'RATE_LIMIT',retryAt:deadline}]};
    let listener,alarm;
    const alarms={
      onAlarm:{addListener:f=>{listener=f;}},
      create:async(key,{when})=>{assert.equal(key,name);alarm=when;},
      clear:async key=>{assert.equal(key,name);alarm=undefined;}
    };
    const initial=env(stored),manager=createManager({...initial.d,alarms});
    await manager.ready;await until(()=>alarm===deadline);assert.equal(initial.stages,0);
    await manager.command('cancel','job-alarm');await manager.drain();assert.equal(alarm,undefined);

    const restored=env({jobs:[{...stored.jobs[0],retryAt:Date.now()-1}]});
    let reads=0;
    const store={...restored.d.store,get:async()=>{if(++reads===1)throw Error('TRANSIENT_READ');return restored.d.store.get();}};
    const wake=createManager({...restored.d,store,alarms});
    await assert.rejects(wake.ready,/TRANSIENT_READ/);
    listener({name:'another-alarm'});await wait();assert.equal(reads,1);
    listener({name});await until(()=>restored.data.jobs[0].state==='complete');await wake.drain();
    assert.equal(reads,2);assert.equal(restored.stages,1);assert.equal(alarm,undefined);
    console.log('PASS delayed downloads arm MV3 wakeup, resume on cold alarm and clear on cancellation');
  }
  // 6b. Post batches (MANAGER-BATCH-PROGRESS-01): one slot per proven item; only a finished export is saved; every event is idempotent.
  {
    const counts=b=>({saved:b.saved,failed:b.failed,cancelled:b.cancelled,skipped:b.skipped,remaining:b.remaining});
    const only=async m=>{const l=await m.list();assert.equal(l.batches.length,1);return l.batches[0];};
    const item=async(m,ref,op,url,name)=>{await m.bindSlot(ref,op);return m.enqueue({url,filename:name},{op,mime:'image/png'});};
    // mixed outcomes: saved, failed, cancelled (still queued), refused before any job, duplicate, and an item that never started
    {
      const e=env({jobs:[],paused:true});e.d.stage=async j=>{if(j.source.endsWith('/bad'))throw Error('INVALID_MEDIA');return {size:png.length,mime:'image/png'};};
      const m=createManager(e.d);await m.ready;
      const id=await m.openBatch('x',6);const ref=i=>({id,i});
      let b=await only(m);assert.deepEqual(counts(b),{saved:0,failed:0,cancelled:0,skipped:0,remaining:6},'every proven item starts as a remaining slot, none is saved by admission');
      assert.equal(b.count,6);assert.equal(b.site,'x');
      await m.bindSlot(ref(2),'op-q');const queued=m.enqueue({url:'https://media.test/q',filename:'q.png'},{op:'op-q'}).catch(x=>x.message);
      await until(async()=>(await m.list()).jobs.length===1);
      assert.deepEqual(counts(await only(m)),{saved:0,failed:0,cancelled:0,skipped:0,remaining:6},'a queued job is not saved');
      await m.command('cancel',(await m.list()).jobs[0].id);assert.equal(await queued,'CANCELLED');
      await m.settleSlot(ref(3),'failed');await m.settleSlot(ref(4),'skipped');
      await m.command('pause');
      await item(m,ref(0),'op-a','https://media.test/a','a.png');
      await m.bindSlot(ref(1),'op-b');await assert.rejects(m.enqueue({url:'https://media.test/bad',filename:'b.png'},{op:'op-b'}),/INVALID_MEDIA/);
      await m.drain();
      b=await only(m);assert.deepEqual(counts(b),{saved:1,failed:2,cancelled:1,skipped:1,remaining:1},'saved, failed (job and refusal), cancelled and skipped are distinct; slot 5 never started');
      assert.equal(b.saved+b.failed+b.cancelled+b.skipped+b.remaining,b.count,'every proven item is counted exactly once');
      await m.closeBatch(id);assert.deepEqual(counts(await only(m)),{saved:1,failed:2,cancelled:1,skipped:2,remaining:0},'a slot that never started ends as skipped, not as saved');
      const jobs=(await m.list()).jobs;assert.deepEqual(jobs.map(j=>j.state).sort(),['cancelled','complete','failed']);assert(jobs.every(j=>j.batch===id));
    }
    // saved needs the confirmed export; received bytes and a finished transfer are not saved
    {
      const e=env({jobs:[],paused:false});e.autoComplete=false;const m=createManager(e.d);await m.ready;
      const id=await m.openBatch('reddit',2);const first=item(m,{id,i:0},'op-1','https://media.test/1','1.png');await first;
      let b=await only(m);assert.deepEqual(counts(b),{saved:0,failed:0,cancelled:0,skipped:0,remaining:2},'bytes prepared and export accepted, but the browser has not finished the file: not saved');
      assert((await m.list()).jobs[0].state==='exporting');
      e.native.get(101).state='complete';await m.drain();
      b=await only(m);assert.deepEqual(counts(b),{saved:1,failed:0,cancelled:0,skipped:0,remaining:1},'the finished export is the only thing that counts as saved');
      // repeated events and repeated writes never count a slot twice
      await m.settleSlot({id,i:0},'failed');await m.settleSlot({id,i:0},'saved');await m.bindSlot({id,i:0},'op-other');await m.command('pause');await m.command('pause');
      assert.deepEqual(counts(await only(m)),{saved:1,failed:0,cancelled:0,skipped:0,remaining:1},'settle/bind/pause repeats cannot change a slot that a job decided');
      await m.settleSlot({id,i:1},'skipped');await m.settleSlot({id,i:1},'failed');await m.settleSlot({id:'batch-missing',i:0},'failed');await m.settleSlot({id,i:9},'failed');await assert.rejects(m.openBatch('x',101),/INVALID_BATCH/);await assert.rejects(m.openBatch('redgifs',2),/INVALID_BATCH/);
      assert.deepEqual(counts(await only(m)),{saved:1,failed:0,cancelled:0,skipped:1,remaining:0},'a settled slot is final; unknown batches and slots are ignored');
    }
    // VK-INLINE-01: a VK post is a batch service of its own (the registry is finite and appended)
    {const e=env();const m=createManager(e.d);await m.ready;const id=await m.openBatch('vk',3);assert.match(id,/^batch-/);assert.equal((await m.list()).batches[0].site,'vk');assert.equal((await m.list()).batches[0].count,3);}
    // retry updates the same slot: failed -> active -> saved, never a second success
    {
      const e=env({jobs:[],paused:false});let fail=true;const stage=e.d.stage;e.d.stage=async(...a)=>{if(fail)throw Error('NETWORK_FAILED');return stage(...a);};
      e.d.newAttempt=async()=>'op-retry';
      const m=createManager(e.d);await m.ready;const id=await m.openBatch('x',2);
      await assert.rejects(item(m,{id,i:0},'op-1','https://media.test/r','r.png'),/NETWORK_FAILED/);
      let b=await only(m);assert.deepEqual(counts(b),{saved:0,failed:1,cancelled:0,skipped:0,remaining:1});
      fail=false;const job=(await m.list()).jobs[0];await m.command('retry',job.id);
      await until(async()=>(await only(m)).saved===1);await m.drain();
      b=await only(m);assert.deepEqual(counts(b),{saved:1,failed:0,cancelled:0,skipped:0,remaining:1},'the retry saved the same slot once');
      assert.equal((await m.list()).jobs.length,1,'a retry is not another job');
    }
    // two batches stay separate
    {
      const e=env({jobs:[],paused:false});e.autoComplete=false;const m=createManager(e.d);await m.ready;
      const a=await m.openBatch('x',2),b2=await m.openBatch('reddit',3);
      await item(m,{id:a,i:0},'op-a0','https://media.test/a0','a0.png');await m.settleSlot({id:b2,i:0},'failed');await m.settleSlot({id:b2,i:1},'skipped');
      const l=await m.list();const A=l.batches.find(x=>x.id===a),B=l.batches.find(x=>x.id===b2);
      assert.deepEqual([counts(A),A.site],[{saved:0,failed:0,cancelled:0,skipped:0,remaining:2},'x']);assert.deepEqual([counts(B),B.site],[{saved:0,failed:1,cancelled:0,skipped:1,remaining:1},'reddit']);
      assert.deepEqual(l.jobs.map(j=>j.batch),[a],'a job names only its own batch');
      e.native.get(101).state='complete';await m.drain();
      assert.deepEqual(counts((await m.list()).batches.find(x=>x.id===b2)),{saved:0,failed:1,cancelled:0,skipped:1,remaining:1},'the other batch is untouched');
    }
    // MANAGER-BATCH-CANCEL-01: "Cancel remaining" persists its intent first, settles the unstarted slots, refuses late enqueues, and cancels the batch's own jobs through the per-job path
    {
      const e=env({jobs:[],paused:false});const failed=[];e.d.failed=async j=>{failed.push([j.op,j.state]);};
      const holds=new Map(),stage=e.d.stage;
      e.d.stage=async(j,signal)=>j.source.includes('/h')?new Promise((resolve,reject)=>{holds.set(j.id,()=>resolve({size:png.length,mime:'image/png'}));signal.addEventListener('abort',()=>reject(Error('CANCELLED')),{once:true});}):stage(j,signal,async()=>{});
      const m=createManager(e.d);await m.ready;
      const id=await m.openBatch('x',6),ref=i=>({id,i});
      const other=await m.openBatch('reddit',2);
      await item(m,ref(0),'op-0','https://media.test/0','0.png');await m.drain();
      const held=[1,2,3].map(i=>item(m,ref(i),'op-'+i,'https://h.test/h'+i,i+'.png').catch(x=>x.message));
      await until(()=>holds.size===2);await m.bindSlot(ref(4),'op-4');
      await item(m,{id:other,i:0},'op-o0','https://other.test/0','o0.png');const single=m.enqueue({url:'https://single.test/s',filename:'s.png'},{op:'op-single'});await until(async()=>(await m.list()).jobs.some(x=>x.filename==='o0.png'&&x.state==='complete'));
      let b=(await m.list()).batches.find(x=>x.id===id);assert.deepEqual(counts(b),{saved:1,failed:0,cancelled:0,skipped:0,remaining:5},'before: one saved; two receiving, one queued, one preparing, one unstarted');assert.equal(b.cancelRequested,undefined);
      const stagesBefore=e.stages,jobsBefore=(await m.list()).jobs.length;
      await m.command('cancelBatch',id);
      assert(Number.isFinite(e.data.batches.find(x=>x.id===id).cancel),'the intent is persisted');assert.equal(e.data.batches.find(x=>x.id===id).slots[5].s,'cancelled','the unstarted slot is settled by the same write');
      await until(async()=>counts((await m.list()).batches.find(x=>x.id===id)).cancelled===4);
      b=(await m.list()).batches.find(x=>x.id===id);assert.deepEqual(counts(b),{saved:1,failed:0,cancelled:4,skipped:0,remaining:1},'the two receiving jobs are aborted, the queued one and the unstarted slot cancelled; the preparing one is still open');assert.equal(b.cancelRequested,true);
      assert.deepEqual(await Promise.all(held),['CANCELLED','CANCELLED','CANCELLED'],'the waiting producers see the cancellation');
      assert((await m.list()).jobs.find(x=>x.filename==='0.png').state==='complete','the saved file stays saved');
      await m.command('cancelBatch',id);assert.deepEqual(counts((await m.list()).batches.find(x=>x.id===id)),{saved:1,failed:0,cancelled:4,skipped:0,remaining:1},'a repeated click changes nothing');
      await Promise.all([m.command('cancelBatch',id),m.command('cancelBatch',id)]);
      // the preparation that was still running when the cancellation was accepted never becomes a job or an export
      await assert.rejects(m.enqueue({url:'https://media.test/4',filename:'4.png'},{op:'op-4'}),/CANCELLED/);
      assert.equal(e.stages,stagesBefore,'nothing was staged');assert.equal((await m.list()).jobs.length,jobsBefore,'no job was created');assert(failed.some(x=>x[0]==='op-4'&&x[1]==='cancelled'),'its operation ends cancelled, not failed');
      await m.settleSlot(ref(4),'cancelled');assert.deepEqual(counts((await m.list()).batches.find(x=>x.id===id)),{saved:1,failed:0,cancelled:5,skipped:0,remaining:0});
      assert(!failed.some(x=>x[0]==='op-5'),'the unstarted slot has no operation and never becomes one');
      await m.command('cancelBatch',id);assert.deepEqual(counts((await m.list()).batches.find(x=>x.id===id)),{saved:1,failed:0,cancelled:5,skipped:0,remaining:0},'nothing left to cancel: the click is a harmless no-op');
      // an operation that begins after the acceptance cannot bind and cannot enqueue
      await m.bindSlot(ref(5),'op-late');await assert.rejects(m.enqueue({url:'https://media.test/late',filename:'late.png'},{op:'op-late'}),/CANCELLED/);assert(failed.some(x=>x[0]==='op-late'));
      assert.equal(await m.stopped(ref(2)),true);assert.equal(await m.stopped({id:other,i:0}),false);assert.equal(await m.stopped({id:'batch-none',i:0}),false);
      // other batches and single saves are untouched
      await single;await until(async()=>(await m.list()).jobs.find(x=>x.filename==='s.png')?.state==='complete');const l=await m.list();
      assert.deepEqual(counts(l.batches.find(x=>x.id===other)),{saved:1,failed:0,cancelled:0,skipped:0,remaining:1});assert.equal(l.batches.find(x=>x.id===other).cancelRequested,undefined);
      assert(l.jobs.find(x=>x.filename==='s.png').state==='complete'&&l.jobs.find(x=>x.filename==='o0.png').state==='complete','a single save and another batch continue');
      assert.equal(e.exports,3,'only the three unrelated or already finished files were exported');
      // reopen: the accepted cancellation and its outcomes are kept
      const again=createManager({...e.d});await again.ready;const rb=(await again.list()).batches.find(x=>x.id===id);assert.deepEqual(counts(rb),{saved:1,failed:0,cancelled:5,skipped:0,remaining:0});assert.equal(rb.cancelRequested,true);
    }
    // a refused write: nothing is cancelled, nothing is fenced, and the click can be repeated
    {
      const e=env({jobs:[],paused:true});const failed=[];e.d.failed=async j=>{failed.push([j.op,j.state]);};
      const m=createManager(e.d);await m.ready;const id=await m.openBatch('pixiv',3),ref=i=>({id,i});
      const queued=item(m,ref(0),'op-0','https://media.test/0','0.png').catch(x=>x.message);await until(async()=>(await m.list()).jobs.length===1);await m.bindSlot(ref(1),'op-1');
      e.failWrite=x=>x.batches.some(b=>b.cancel);await assert.rejects(m.command('cancelBatch',id),/STORAGE_FAILED/);e.failWrite=null;
      let b=(await m.list()).batches[0];assert.deepEqual(counts(b),{saved:0,failed:0,cancelled:0,skipped:0,remaining:3},'a refused write does not show a cancellation');assert.equal(b.cancelRequested,undefined);assert.equal(e.data.batches[0].cancel,undefined);
      assert.equal((await m.list()).jobs[0].state,'queued','the queue was not touched');
      const late=m.enqueue({url:'https://media.test/1',filename:'1.png'},{op:'op-1'}).catch(x=>x.message);await until(async()=>(await m.list()).jobs.length===2);assert.equal((await m.list()).jobs.length,2,'the preparing slot was not fenced by the failed attempt');
      // global pause does not stop a cancellation from applying to queued work, and is not changed by it
      await m.command('cancelBatch',id);assert.equal((await m.list()).paused,true);b=(await m.list()).batches[0];assert.deepEqual(counts(b),{saved:0,failed:0,cancelled:3,skipped:0,remaining:0},'queued jobs and the unstarted slot are cancelled while the queue is paused');
      assert.equal(await queued,'CANCELLED');assert.equal(await late,'CANCELLED');assert(failed.some(x=>x[0]==='op-0')&&failed.some(x=>x[0]==='op-1'));
    }
    // intent persisted, a job write refused: the click is repeatable and finishes the cancellation
    {
      const e=env({jobs:[],paused:true});const m=createManager(e.d);await m.ready;const id=await m.openBatch('x',2),ref=i=>({id,i});
      const q=item(m,ref(0),'op-0','https://media.test/0','0.png').catch(x=>x.message);await until(async()=>(await m.list()).jobs.length===1);
      e.failWrite=x=>x.jobs.some(j=>j.state==='cancelled');await assert.rejects(m.command('cancelBatch',id),/STORAGE_FAILED/);e.failWrite=null;
      assert(Number.isFinite(e.data.batches[0].cancel),'the accepted intent is kept');assert.equal((await m.list()).jobs[0].state,'queued');assert.equal((await m.list()).batches[0].cancelRequested,true,'the summary says that it is cancelling');
      await m.command('cancelBatch',id);assert.deepEqual(counts((await m.list()).batches[0]),{saved:0,failed:0,cancelled:2,skipped:0,remaining:0});assert.equal(await q,'CANCELLED');
    }
    // a completed export wins; an export still in progress is cancelled; an uncertain export is reported as such, never as cancelled
    {
      const e=env({jobs:[],paused:false});e.autoComplete=false;const m=createManager(e.d);await m.ready;const id=await m.openBatch('reddit',4),ref=i=>({id,i});
      await item(m,ref(0),'op-0','https://a.test/0','0.png');await item(m,ref(1),'op-1','https://b.test/1','1.png');await item(m,ref(2),'op-2','https://c.test/2','2.png');
      e.native.get(101).state='complete';e.native.get(102).state='unknown';
      await m.command('cancelBatch',id);await m.drain();
      const jobs=(await m.list()).jobs,state=f=>jobs.find(x=>x.filename===f).state;
      assert.equal(state('0.png'),'complete','a finished export stays saved even though the cancellation arrived');assert.equal(state('1.png'),'failed','an uncertain export is reported as uncertain');assert.equal(jobs.find(x=>x.filename==='1.png').error,'EXPORT_UNCERTAIN');assert.equal(state('2.png'),'cancelled');assert.equal(e.native.get(103).state,'interrupted','the browser download that was still in progress was cancelled');
      assert.deepEqual(counts((await m.list()).batches[0]),{saved:1,failed:1,cancelled:2,skipped:0,remaining:0},'saved, failed (uncertain), cancelled (the running export and the unstarted slot)');
    }
    // explicit per-file retry after a cancellation: the same slot, no restart of the cancelled producer, no other slot
    {
      const e=env({jobs:[],paused:false});let fail=true;const stage=e.d.stage;e.d.stage=async(...a)=>{if(fail)throw Error('NETWORK_FAILED');return stage(...a);};e.d.newAttempt=async()=>'op-retry';
      const m=createManager(e.d);await m.ready;const id=await m.openBatch('x',3),ref=i=>({id,i});
      await assert.rejects(item(m,ref(0),'op-0','https://media.test/0','0.png'),/NETWORK_FAILED/);await m.bindSlot(ref(1),'op-1');
      await m.command('cancelBatch',id);assert.deepEqual(counts((await m.list()).batches[0]),{saved:0,failed:1,cancelled:1,skipped:0,remaining:1});
      fail=false;await m.command('retry',(await m.list()).jobs[0].id);await until(async()=>(await m.list()).batches[0].saved===1);await m.drain();
      assert.deepEqual(counts((await m.list()).batches[0]),{saved:1,failed:0,cancelled:1,skipped:0,remaining:1},'the retry saved its own slot; the cancelled slot stayed cancelled; the preparing one is still fenced');
      await assert.rejects(m.enqueue({url:'https://media.test/1',filename:'1.png'},{op:'op-1'}),/CANCELLED/);assert.equal((await m.list()).jobs.length,1);
    }
    // restart: an accepted cancellation is honoured, a user's later retry is not undone, an older record without the field loads
    {
      const stored={jobs:[
        {id:'job-q',op:'op-q',source:'https://media.test/q',filename:'q.png',createdAt:1,state:'queued',received:0,total:null,speed:0,prepared:false,error:'',batch:{id:'batch-c',i:1}},
        {id:'job-r',op:'op-r',source:'https://media.test/r',filename:'r.png',createdAt:1,state:'queued',received:0,total:null,speed:0,prepared:false,error:'',retriedAt:200,batch:{id:'batch-c',i:2}},
        {id:'job-e',op:'op-e',source:'',filename:'e.png',createdAt:1,state:'exporting',received:2,total:2,speed:0,prepared:true,mime:'image/png',exportUrl:'blob:owned-e',downloadId:501,error:'',batch:{id:'batch-c',i:3}},
        {id:'job-d',op:'op-d',source:'',filename:'d.png',createdAt:1,state:'exporting',received:2,total:2,speed:0,prepared:true,mime:'image/png',exportUrl:'blob:owned-d',downloadId:502,error:'',batch:{id:'batch-c',i:4}}],paused:false,
        batches:[{id:'batch-c',site:'pixiv',createdAt:1,cancel:100,slots:[{s:'saved',op:'op-0'},{s:'active',op:'op-q',job:'job-q'},{s:'active',op:'op-r',job:'job-r'},{s:'active',op:'op-e',job:'job-e'},{s:'active',op:'op-d',job:'job-d'},{s:'pending'},{s:'active',op:'op-prep'}]},
          {id:'batch-old',site:'x',createdAt:2,slots:[{s:'pending'},{s:'saved',op:'op-9'}]}]};
      const e=env(stored);const failed=[];e.d.failed=async j=>{failed.push([j.op,j.state]);};e.d.attach=async()=>{};e.native.set(501,{id:501,url:'blob:owned-e',state:'in_progress'});e.native.set(502,{id:502,url:'blob:owned-d',state:'complete'});
      const m=createManager(e.d);await m.ready;await m.drain();
      const l=await m.list(),st=f=>l.jobs.find(x=>x.filename===f).state;
      assert.equal(st('q.png'),'cancelled','a queued job of a cancelled batch is not revived');assert.equal(st('r.png'),'complete','a job the user retried after the cancellation runs');assert.equal(e.stages,1,'only the retried job was staged');assert(e.removed.includes('job-q'));assert(failed.some(x=>x[0]==='op-q'&&x[1]==='cancelled'));
      assert.equal(st('e.png'),'cancelled','an export still in progress is cancelled at startup');assert.equal(e.native.get(501).state,'interrupted');assert.equal(st('d.png'),'complete','an export the browser had finished is reconciled as saved');
      const c=l.batches.find(x=>x.id==='batch-c');assert.deepEqual(counts(c),{saved:3,failed:1,cancelled:3,skipped:0,remaining:0},'saved (0, retried, finished), the interrupted preparation failed, cancelled (queued, exporting, unstarted)');assert.equal(c.cancelRequested,true);
      const old=l.batches.find(x=>x.id==='batch-old');assert.deepEqual(counts(old),{saved:1,failed:0,cancelled:0,skipped:1,remaining:0},'an older record keeps its restart rule');assert.equal(old.cancelRequested,undefined);
    }
    // forged, unknown and malformed ids
    {
      const e=env({jobs:[],paused:false});const m=createManager(e.d);await m.ready;const id=await m.openBatch('x',2);await item(m,{id,i:0},'op-0','https://media.test/0','0.png');await until(async()=>(await m.list()).batches[0].saved===1);
      for(const bad of ['batch-missing','',null,undefined,42,{},'../x','job-1'])await assert.rejects(m.command('cancelBatch',bad),/BATCH_NOT_FOUND/);
      assert.deepEqual(counts((await m.list()).batches[0]),{saved:1,failed:0,cancelled:0,skipped:0,remaining:1},'nothing changed');assert.equal(e.data.batches[0].cancel,undefined);
      await assert.rejects(m.command('cancel',id),/JOB_NOT_FOUND/,'a batch id is not a job id');
    }
    // MANAGER-BATCH-CANCEL-01 F1: the committed cancellation is enforced where a queued job would start, not by the order of the cleanups
    {
      // a first cleanup reply that is held must not let a covered queued job start (3 same-origin files: two receiving, one queued)
      const e=env({jobs:[],paused:false});const started=[],signalled=[];let release;const gate=new Promise(r=>{release=r;});
      e.d.stage=async(j,signal)=>{started.push(j.filename);if(j.filename==='2.png')return{size:png.length,mime:'image/png'};return new Promise((resolve,reject)=>signal.addEventListener('abort',()=>{signalled.push(j.filename);reject(Error('CANCELLED'));},{once:true}));};
      e.d.abort=async()=>{await gate;};const failed=[];e.d.failed=async j=>{failed.push([j.op,j.state]);};
      const m=createManager(e.d);await m.ready;const id=await m.openBatch('x',3),ref=i=>({id,i});
      const results=[0,1,2].map(i=>item(m,ref(i),'op-'+i,'https://same.test/'+i,i+'.png').catch(x=>x.message));
      await until(()=>started.length===2);assert.equal((await m.list()).jobs.find(x=>x.filename==='2.png').state,'queued');
      const cancelling=m.command('cancelBatch',id);
      await until(async()=>(await m.list()).batches[0].cancelRequested===true);await wait();await wait();
      try{
        assert.deepEqual(started,['0.png','1.png'],'the queued file did not start although the capacity of the cancelled ones was free');assert.equal(e.exports,0,'nothing was exported while the first cleanup reply was held');
        assert.equal((await m.list()).jobs.find(x=>x.filename==='2.png').state,'cancelled','the queued file is cancelled at once, without waiting for the cleanup of the running ones');
        assert.deepEqual([...signalled].sort(),['0.png','1.png'],'both running files were signalled although the first cleanup reply was held');
      }catch(x){release();throw x;}
      release();await cancelling;await Promise.all(results);await m.drain();
      assert.deepEqual(started,['0.png','1.png']);assert.equal(e.exports,0);assert.deepEqual(counts((await m.list()).batches[0]),{saved:0,failed:0,cancelled:3,skipped:0,remaining:0},'all three are cancelled');assert(failed.some(x=>x[0]==='op-2'&&x[1]==='cancelled'));
    }
    {
      // intent accepted, the cancelled-state write of the queued job refused: Resume must not start it; the repeated click finishes the cancellation
      const e=env({jobs:[],paused:true});const m=createManager(e.d);await m.ready;const id=await m.openBatch('x',2),ref=i=>({id,i});
      const q=item(m,ref(0),'op-0','https://media.test/0','0.png').catch(x=>x.message);await until(async()=>(await m.list()).jobs.length===1);
      e.failWrite=x=>x.jobs.some(j=>j.state==='cancelled');await assert.rejects(m.command('cancelBatch',id),/STORAGE_FAILED/);e.failWrite=null;
      await m.command('pause');await wait();await wait();await wait();
      assert.equal(e.exports,0,'Resume does not start a file of a cancelled batch');assert.equal(e.stages,0);let l=await m.list();assert.equal(l.jobs[0].state,'queued');assert.equal(l.batches[0].cancelRequested,true);assert.equal(l.batches[0].cancelling,true);
      await m.command('cancelBatch',id);l=await m.list();assert.equal(l.jobs[0].state,'cancelled');assert.equal(await q,'CANCELLED');assert.equal(e.exports,0);assert.equal(l.batches[0].cancelling,undefined);assert.deepEqual(counts(l.batches[0]),{saved:0,failed:0,cancelled:2,skipped:0,remaining:0});
    }
    {
      // a refused binding write must not lose the batch: the late preparation of a cancelled batch is refused, and one that is not cancelled joins its slot
      for(const cancel of [true,false])await f2('refused-bind-keeps-association-'+(cancel?'cancelled':'not-cancelled'),async()=>{
        const e=env({jobs:[],paused:false});const failed=[];e.d.failed=async j=>{failed.push([j.op,j.state]);};
        const m=createManager(e.d);await m.ready;const id=await m.openBatch('pixiv',2),ref=i=>({id,i});
        let refuse=true;e.failWrite=x=>refuse&&x.batches.some(b=>b.slots.some(s=>s.op==='op-prep'));
        await assert.rejects(m.bindSlot(ref(0),'op-prep'),/STORAGE_FAILED/);refuse=false;e.failWrite=null;
        assert.deepEqual(m.slotInfo(ref(0)),{state:'active',op:'op-prep',job:undefined},'F2: the refused write stored nothing, but the association is kept');assert(m.isBatchOp('op-prep'));
        if(cancel){
          await m.command('cancelBatch',id);
          await assert.rejects(m.enqueue({url:'https://media.test/late',filename:'late.png'},{op:'op-prep'}),/CANCELLED/);
          assert.equal(e.exports,0,'no ungrouped export');assert.equal((await m.list()).jobs.length,0,'no ungrouped job');assert(failed.some(x=>x[0]==='op-prep'&&x[1]==='cancelled'),'its operation ends cancelled');
          assert.deepEqual(counts((await m.list()).batches[0]),{saved:0,failed:0,cancelled:1,skipped:0,remaining:1},'its slot stays open until the worker settles it, like any preparation');
          await m.settleSlot(ref(0),'cancelled');assert.deepEqual(counts((await m.list()).batches[0]),{saved:0,failed:0,cancelled:2,skipped:0,remaining:0});
        }else{
          await m.enqueue({url:'https://media.test/late',filename:'late.png'},{op:'op-prep'});await m.drain();
          const l=await m.list();assert.equal(l.jobs[0].batch,id,'the job joined its slot although the binding write was refused');await until(async()=>(await m.list()).batches[0].saved===1);assert.deepEqual(counts((await m.list()).batches[0]),{saved:1,failed:0,cancelled:0,skipped:0,remaining:1});
          await m.enqueue({url:'https://media.test/x',filename:'x.png'},{op:'op-x'});assert.equal((await m.list()).jobs.find(x=>x.filename==='x.png').batch,undefined,'an operation that never bound is an ordinary save');
        }
      });
    }
    {
      // a file the user retried after the cancellation is not "Cancelling"; a repeated click covers it
      const e=env({jobs:[],paused:false});let fail=true;const stage=e.d.stage;let release;const gate=new Promise(r=>{release=r;});
      e.d.stage=async(j,signal)=>{if(fail)throw Error('NETWORK_FAILED');await Promise.race([gate,new Promise((_,reject)=>signal.addEventListener('abort',()=>reject(Error('CANCELLED')),{once:true}))]);return stage(j,signal,async()=>{});};e.d.newAttempt=async()=>'op-retry';
      const m=createManager(e.d);await m.ready;const id=await m.openBatch('x',3),ref=i=>({id,i});
      await assert.rejects(item(m,ref(0),'op-0','https://media.test/0','0.png'),/NETWORK_FAILED/);await m.bindSlot(ref(1),'op-1');
      await m.command('cancelBatch',id);fail=false;await m.command('retry',(await m.list()).jobs[0].id);await until(async()=>(await m.list()).jobs[0].state==='receiving');
      let b=(await m.list()).batches[0];assert.equal(b.cancelRequested,true);assert.equal(b.cancelling,true,'the preparation of slot 1 is still covered');
      await m.settleSlot(ref(1),'cancelled');b=(await m.list()).batches[0];assert.equal(b.cancelRequested,true);assert.equal(b.cancelling,undefined,'only the retried, running file is left: that is not a cancellation in progress');assert.deepEqual(counts(b),{saved:0,failed:0,cancelled:2,skipped:0,remaining:1});
      await m.command('cancelBatch',id);await until(async()=>(await m.list()).jobs[0].state==='cancelled');assert.deepEqual(counts((await m.list()).batches[0]),{saved:0,failed:0,cancelled:3,skipped:0,remaining:0},'the repeated click covers the retried file');release();
    }
    // MANAGER-BATCH-CANCEL-01 F2: admission sees committed intent only (a rejected write must not hide eligible work), and a preparation keeps its slot when its binding write was refused
    for(const commit of [false,true])await f2('rejected-intent-'+(commit?'accepted':'refused'),async()=>{
      // a rate-limited queued job's deadline arrives while the cancellation intent is still being written; the write is then refused (or accepted)
      let wake,finishWrite,intent=false,first=true;const pumpGate=new Promise(r=>{wake=r;}),writeGate=new Promise(r=>{finishWrite=r;});
      const stored={paused:false,jobs:[{id:'job-q',op:'op-q',source:'https://x.test/q',filename:'q.png',state:'queued',createdAt:1,received:0,total:null,speed:0,prepared:false,error:'RATE_LIMIT',retryAt:Date.now()+250,batch:{id:'batch-q',i:0}}],batches:[{id:'batch-q',site:'x',createdAt:1,slots:[{s:'active',op:'op-q',job:'job-q'}]}]};
      const e=env(stored),set=e.d.store.set,failed=[];e.d.failed=async j=>{failed.push([j.op,j.state]);};
      e.d.store.set=async v=>{if(v.batches.some(b=>b.cancel)){intent=true;await writeGate;if(!commit)throw Error('STORAGE_FAILED');}return set(v);};
      e.d.sleep=async()=>{if(first){first=false;return pumpGate;}return wait();};
      const m=createManager(e.d);await m.ready;
      const result=m.command('cancelBatch','batch-q').then(()=>'ok',x=>x.message);
      await until(()=>intent);await new Promise(r=>setTimeout(r,300));       // the deadline passes while the intent is tentative
      wake();await wait();await wait();await wait();
      assert.equal(e.stages,0,'nothing is admitted on the tentative intent');
      finishWrite();assert.equal(await result,commit?'ok':'STORAGE_FAILED');
      if(commit){
        await wait();await wait();assert.equal(e.stages,0);assert.equal(e.exports,0);const l=await m.list();assert.equal(l.jobs[0].state,'cancelled','an accepted intent is honoured');assert.equal(l.batches[0].cancelRequested,true);
      }else{
        // no Pause/Resume, no second save, no new enqueue: the pump goes on by itself
        await until(async()=>(await m.list()).jobs[0].state==='complete');const l=await m.list();
        assert.equal(l.paused,false);assert.equal(e.exports,1,'the eligible file was exported');assert.equal(l.batches[0].cancelRequested,undefined,'the refused intent is gone');assert.deepEqual(failed,[]);
      }
    });
    await f2('refused-bind-survives-pruning',async()=>{
      // a refused binding write keeps the association through the normal snapshot pruning; the late preparation of the cancelled batch is refused
      const e=env({jobs:[],paused:true}),set=e.d.store.set,failed=[];e.d.failed=async j=>{failed.push([j.op,j.state]);};
      const m=createManager(e.d);await m.ready;const id=await m.openBatch('pixiv',2),ref=i=>({id,i});
      let refuse=true;e.failWrite=x=>refuse&&x.batches.some(b=>b.slots.some(s=>s.op==='op-preparing'));
      await assert.rejects(m.bindSlot(ref(0),'op-preparing'),/STORAGE_FAILED/);refuse=false;e.failWrite=null;
      await m.command('cancelBatch',id);
      // the pruning of background.downloadManagerSnapshot: feedback-only preparations give their operation ids
      let pruned=await m.pruneBatches(new Set(['op-preparing']));assert.equal(pruned.length,1,'the batch survives pruning while its preparation is unfinished');assert.deepEqual(counts(pruned[0]),{saved:0,failed:0,cancelled:1,skipped:0,remaining:1});assert.equal(pruned[0].cancelling,true);
      pruned=await m.pruneBatches(new Set());assert.equal(pruned.length,1,'also when the snapshot has no row for it');
      await assert.rejects(m.enqueue({url:'https://media.test/late',filename:'late.png'},{op:'op-preparing'}),/CANCELLED/);
      assert.equal(e.exports,0);assert.equal((await m.list()).jobs.length,0,'no ungrouped job');assert(failed.some(x=>x[0]==='op-preparing'&&x[1]==='cancelled'));
      await m.settleSlot(ref(0),'cancelled');assert.equal((await m.pruneBatches(new Set())).length,0,'a finished batch without rows is pruned as before');
    });
    await f2('refused-write-stored-by-next-save',async()=>{
      // the refused write stores nothing; the next save stores the kept association together with whatever it saves
      const e=env({jobs:[],paused:true}),m=createManager(e.d);await m.ready;const id=await m.openBatch('pixiv',1);
      e.failWrite=()=>true;await assert.rejects(m.bindSlot({id,i:0},'op-a'),/STORAGE_FAILED/);e.failWrite=null;
      assert.equal(e.data.batches[0].slots[0].s,'pending','the refused write stored nothing');
      await m.settleSlot({id,i:0},'failed');assert.equal(e.data.batches[0].slots[0].s,'failed');assert.equal(e.data.batches[0].slots[0].op,'op-a','the next save stores the kept association with the result');
    });
    await f2('keepSlot',async()=>{
      // keepSlot: the caller's bindSlot call failed without reaching the write (any other reason); the same step is applied (repeating it changes nothing) and never over a cancelled batch
      const e=env({jobs:[],paused:true}),m=createManager(e.d);await m.ready;const id=await m.openBatch('pixiv',2),ref=i=>({id,i});
      await m.keepSlot(ref(0),'op-k');assert.deepEqual(m.slotInfo(ref(0)),{state:'active',op:'op-k',job:undefined});assert(m.isBatchOp('op-k'));
      await m.keepSlot(ref(0),'op-k');assert.deepEqual(m.slotInfo(ref(0)),{state:'active',op:'op-k',job:undefined},'repeating it changes nothing');
      await m.command('cancelBatch',id);await m.keepSlot(ref(1),'op-late');assert.equal(m.slotInfo(ref(1)).op,undefined,'nothing binds to a cancelled batch');assert.equal(m.isBatchOp('op-late'),false);
      await assert.rejects(m.enqueue({url:'https://media.test/l',filename:'l.png'},{op:'op-late'}),/CANCELLED/);
    });
    // MANAGER-BATCH-PROGRESS-02: Pixiv and Pawchive groups use the same slots; "partial" (Pawchive) is only the boolean true, never a count of missing files
    {
      const e=env({jobs:[],paused:false});e.autoComplete=false;const m=createManager(e.d);await m.ready;
      const p=await m.openBatch('pixiv',3),w=await m.openBatch('pawchive',2,true),w2=await m.openBatch('pawchive',2,'yes'),w3=await m.openBatch('pawchive',2);
      const l=await m.list();const by=(list,id)=>list.batches.find(x=>x.id===id);
      assert.deepEqual([by(l,p).site,by(l,w).site,by(l,p).partial,by(l,w).partial,by(l,w2).partial,by(l,w3).partial],['pixiv','pawchive',undefined,true,undefined,undefined],'partial exists only as the boolean true');
      assert.equal(by(l,w).count,2,'the count is the proven downloadable items; missing originals add no slot');
      for(const bad of ['example','redgifs','','X',null,undefined])await assert.rejects(m.openBatch(bad,2),/INVALID_BATCH/,'only x, reddit, pixiv and pawchive can open a batch');
      await item(m,{id:p,i:0},'op-p0','https://media.test/p0','p0.png');e.native.get(101).state='complete';await m.drain();
      await m.settleSlot({id:w,i:0},'failed');
      assert.deepEqual(counts(by(await m.list(),p)),{saved:1,failed:0,cancelled:0,skipped:0,remaining:2},'a Pixiv group counts like any other');
      assert.deepEqual(counts(by(await m.list(),w)),{saved:0,failed:1,cancelled:0,skipped:0,remaining:1});
      assert(!JSON.stringify(e.data.batches).includes('media.test'),'no address in the batch record');
      const reopened=createManager({...e.d});await reopened.ready;const after=(await reopened.list()).batches;
      assert.deepEqual(after.map(b=>[b.site,b.partial===true]).sort(),[['pawchive',false],['pawchive',false],['pawchive',true],['pixiv',false]],'reopen keeps both new sites and the flag');
      assert.deepEqual(counts(by(await reopened.list(),p)),{saved:1,failed:0,cancelled:0,skipped:2,remaining:0},'a restart skips the never-started slots of a Pixiv group');
      // a failed write is not a group
      e.failWrite=()=>true;await assert.rejects(m.openBatch('pawchive',2,true),/STORAGE_FAILED/);e.failWrite=null;assert.equal((await m.list()).batches.length,4,'a rejected open leaves no group and no flag behind');
      // legacy x/reddit records still load; junk partial values and unknown sites do not
      const old=env({jobs:[],paused:false,batches:[{id:'batch-lx',site:'x',createdAt:1,slots:[{s:'saved',op:'op-1'},{s:'saved',op:'op-2'}]},{id:'batch-lr',site:'reddit',createdAt:2,slots:[{s:'failed',op:'op-3'},{s:'saved',op:'op-4'}]},
        {id:'batch-pt',site:'pawchive',createdAt:3,partial:true,slots:[{s:'saved',op:'op-5'},{s:'saved',op:'op-6'}]},{id:'batch-ps',site:'pawchive',createdAt:4,partial:'true',slots:[{s:'saved',op:'op-7'},{s:'saved',op:'op-8'}]},
        {id:'batch-pn',site:'pawchive',createdAt:5,partial:1,slots:[{s:'saved',op:'op-9'},{s:'saved',op:'op-0'}]},{id:'batch-pp',site:'pixiv',createdAt:6,slots:[{s:'saved',op:'op-a'},{s:'saved',op:'op-b'}]},{id:'batch-no',site:'redgifs',createdAt:7,slots:[{s:'saved'}]}]});
      const om=createManager(old.d);await om.ready;const ol=(await om.list()).batches;
      assert.deepEqual(ol.map(b=>[b.id,b.site,b.partial===true]),[['batch-lx','x',false],['batch-lr','reddit',false],['batch-pt','pawchive',true],['batch-ps','pawchive',false],['batch-pn','pawchive',false],['batch-pp','pixiv',false]],'legacy x/reddit batches load unchanged; only a boolean true survives; an unknown site is dropped');
    }
    // reopen: a new manager over the same record shows the same batch; an older record without batches loads
    {
      const e=env({jobs:[],paused:false});const m=createManager(e.d);await m.ready;
      const id=await m.openBatch('x',3);await item(m,{id,i:0},'op-1','https://media.test/1','1.png');await m.drain();await m.settleSlot({id,i:1},'failed');
      const before=await m.list();assert.deepEqual(counts(before.batches[0]),{saved:1,failed:1,cancelled:0,skipped:0,remaining:1});
      assert(!JSON.stringify(e.data.batches).includes('media.test'),'batch data holds no source address');
      const reopened=createManager({...e.d});await reopened.ready;
      const after=await reopened.list();assert.deepEqual(after.batches,before.batches.map(b=>({...b,remaining:0,skipped:1})),'after a restart the never-started slot is skipped, the rest is unchanged');
      assert.deepEqual(after.jobs,before.jobs);
      const legacy=env({jobs:[],paused:false});const lm=createManager(legacy.d);await lm.ready;assert.deepEqual((await lm.list()).batches,[]);
      await lm.enqueue({url:'https://media.test/old',filename:'old.png'});await lm.drain();assert.deepEqual((await lm.list()).batches,[]);assert.deepEqual(legacy.data.batches,[]);
      const junk=env({jobs:[],paused:false,batches:[null,{id:'x'},{id:'batch-ok',site:'redgifs',createdAt:1,slots:[{s:'pending'}]},{id:'b'.repeat(80),site:'x',createdAt:1,slots:[{s:'pending'}]},{id:'batch-big',site:'x',createdAt:1,slots:Array.from({length:101},()=>({s:'pending'}))},{id:'batch-good',site:'x',createdAt:5,slots:[{s:'weird',op:'op ok'},{s:'saved',op:'op-9'}]}]});
      const jm=createManager(junk.d);await jm.ready;const jl=(await jm.list()).batches;assert.equal(jl.length,1);assert.equal(jl[0].id,'batch-good');assert.equal(jl[0].failed,1,'an unknown slot state is not a success');assert.equal(jl[0].saved,1);
    }
    // worker restart: unfinished preparations end as failed, never-started slots as skipped, nothing is resumed or re-fetched
    {
      const stored={jobs:[{id:'job-live',op:'op-live',source:'https://media.test/live',filename:'live.png',createdAt:1,state:'receiving',received:5,total:10,speed:1,prepared:false,error:'',batch:{id:'batch-r',i:2}}],paused:false,
        batches:[{id:'batch-r',site:'reddit',createdAt:1,slots:[{s:'saved',op:'op-0'},{s:'active',op:'op-prep'},{s:'active',op:'op-live',job:'job-live'},{s:'pending'},{s:'pending'},{s:'failed',op:'op-5'}]}]};
      const e=env(stored);const m=createManager(e.d);await m.ready;await m.drain();
      const l=await m.list();assert.deepEqual(counts(l.batches[0]),{saved:1,failed:3,cancelled:0,skipped:2,remaining:0},'the preparation, the interrupted transfer and the failed slot are failed; the unstarted two are skipped');
      assert.equal(l.jobs[0].state,'failed');assert.equal(l.jobs[0].error,'WORKER_RESTARTED');assert.equal(e.stages,0,'nothing was resumed');assert.equal(e.exports,0);
    }
    // clear/removal: no orphan summary, no resurrected row
    {
      const e=env({jobs:[],paused:false});const m=createManager(e.d);await m.ready;
      const id=await m.openBatch('x',3);await item(m,{id,i:0},'op-1','https://media.test/1','1.png');await item(m,{id,i:1},'op-2','https://media.test/2','2.png');await m.bindSlot({id,i:2},'op-never');await m.settleSlot({id,i:2},'failed');await m.drain();
      assert.equal((await m.pruneBatches(new Set())).length,1,'rows still exist');
      const jobs=(await m.list()).jobs;assert.deepEqual(jobs.map(j=>j.batch),[id,id]);
      await m.command('remove',jobs[0].id);assert.equal((await m.pruneBatches(new Set())).length,1,'one member row remains');
      assert.equal((await m.list()).jobs.length,1);await m.command('remove',jobs[1].id);
      assert.equal((await m.pruneBatches(new Set(['op-never']))).length,1,'a listed failed-preparation row keeps the summary');
      assert.deepEqual(await m.pruneBatches(new Set()),[],'no row left: the summary is deleted');
      assert.deepEqual(e.data.batches,[],'and removed from the stored record');
      assert.deepEqual((await createManager(e.d).list()).batches,[]);
      const open=await m.openBatch('reddit',2);assert.equal((await m.pruneBatches(new Set())).length,1,'a batch with an unfinished slot is never pruned');void open;
      for(let i=0;i<25;i++){const b=await m.openBatch('x',1);await m.settleSlot({id:b,i:0},'skipped');}assert((await m.list()).batches.length<=21,'finished batches are bounded');
    }
    // a failed write leaves the previous state
    {
      const e=env({jobs:[],paused:false});const m=createManager(e.d);await m.ready;const id=await m.openBatch('x',2);
      e.failWrite=()=>true;await assert.rejects(m.settleSlot({id,i:0},'failed'),/STORAGE_FAILED/);await assert.rejects(m.openBatch('x',2),/STORAGE_FAILED/);e.failWrite=null;
      const b=(await m.list()).batches;assert.equal(b.length,1);assert.deepEqual(counts(b[0]),{saved:0,failed:0,cancelled:0,skipped:0,remaining:2},'a rejected write is not reported as a result');
    }
    // A rejected job patch must restore its batch slot as well as the row, both now and on the next successful write.
    for (const [action,state,slotState] of [['retry','failed','failed'],['cancel','queued','active']]) {
      const id='batch-rollback', jobId='job-rollback';
      const e=env({paused:true,jobs:[{id:jobId,op:'op-rollback',source:'https://media.test/rollback.png',filename:'rollback.png',state,received:0,total:null,speed:0,prepared:false,error:state==='failed'?'DOWNLOAD_FAILED':'',batch:{id,i:0}}],batches:[{id,site:'x',createdAt:1,slots:[{s:slotState,op:'op-rollback',job:jobId}]}]});
      e.d.newAttempt=async()=> 'op-retry';
      const m=createManager(e.d);await m.ready;const before=await m.list();
      e.failWrite=()=>true;await assert.rejects(m.command(action,jobId),/STORAGE_FAILED/);
      const rejected=await m.list();
      assert.equal(rejected.jobs[0].state,state,'a rejected '+action+' restores the file state');
      assert.equal(rejected.jobs[0].op,'op-rollback','a rejected retry restores the operation');
      assert.deepEqual(rejected.batches,before.batches,'a rejected '+action+' restores the summary');
      e.failWrite=null;await m.openBatch('reddit',1);
      assert.equal(e.data.jobs[0].state,state);
      assert.deepEqual(e.data.batches.find(b=>b.id===id).slots,[{s:slotState,op:'op-rollback',job:jobId}],'a later write must not persist a rejected '+action);
    }
    // Two batch item workers: failed binding replaces batches, then a failed enqueue must restore the live slot, not a stale object.
    {
      const e=env({jobs:[],paused:true}),m=createManager(e.d);await m.ready;const id=await m.openBatch('x',2);
      await m.bindSlot({id,i:0},'op-zero');let rejectWrites=2;e.failWrite=()=>rejectWrites-->0;
      const rejected=await Promise.allSettled([m.bindSlot({id,i:1},'op-one'),m.enqueue({url:'https://media.test/ghost.png',filename:'ghost.png'},{op:'op-zero'})]);
      assert(rejected.every(r=>r.status==='rejected' && r.reason.message==='STORAGE_FAILED'));
      e.failWrite=null;await m.settleSlot({id,i:0},'failed');await m.settleSlot({id,i:1},'failed');await m.closeBatch(id);
      const snapshot=await m.list();assert.deepEqual(snapshot.jobs,[]);
      assert.deepEqual(counts(snapshot.batches[0]),{saved:0,failed:2,cancelled:0,skipped:0,remaining:0},'failed concurrent writes cannot leave a nonexistent active job');
      assert(e.data.batches[0].slots.every(s=>!s.job),'the durable record must contain no ghost job');
      assert.deepEqual(await m.pruneBatches(new Set()),[],'the finished batch can be removed without restarting');
      assert.deepEqual(e.data.batches,[]);
    }
  }
  // Read-only post grouping metadata follows declared slots, never concurrent enqueue order.
  {
    const e=env({jobs:[],paused:false});const m=createManager(e.d);await m.ready;
    const id=await m.openBatch('pixiv',3);
    await m.bindSlot({id,i:2},'op-last');await m.bindSlot({id,i:0},'op-first');await m.bindSlot({id,i:1},'op-preparing');
    await m.enqueue({url:'https://media.test/last',filename:'last.png'},{op:'op-last',site:'pixiv'});
    await m.enqueue({url:'https://media.test/first',filename:'first.png'},{op:'op-first',site:'pixiv'});
    const l=await m.list();
    assert.deepEqual(l.jobs.map(j=>[j.filename,j.batch,j.batchIndex,j.site]),[['first.png',id,0,'pixiv'],['last.png',id,2,'pixiv']]);
    assert.deepEqual(m.batchPosition('op-preparing'),{batch:id,batchIndex:1});
    assert.equal(m.batchOf('op-preparing'),id,'existing caller API is preserved');
    assert.equal(m.batchPosition('op-unknown'),null);
    const again=createManager(e.d);await again.ready;
    assert.deepEqual((await again.list()).jobs.map(j=>[j.filename,j.batchIndex,j.site]),l.jobs.map(j=>[j.filename,j.batchIndex,j.site]),'reopen retains metadata without schema migration');
  }

  // Original request time is durable even when automatic recovery replaces the operation record.
  {
    const e=env({jobs:[],paused:true}),m=createManager(e.d);await m.ready;
    void m.enqueue({url:'https://media.test/slow',filename:'slow.png'},{op:'op-original',site:'x',createdAt:10}).catch(()=>{});
    await until(async()=>(await m.list()).jobs.length===1);assert.equal((await m.list()).jobs[0].createdAt,10,'enqueue keeps original user request time, not queue admission time');
    const restarted=env(e.data);let recovered=0;restarted.d.recoverAttempt=async()=>{recovered++;return 'op-recovered-at-'+Date.now();};
    const again=createManager(restarted.d);await again.ready;const row=(await again.list()).jobs[0];
    assert.equal(recovered,1);assert.match(row.op,/^op-recovered-at-/);assert.equal(row.createdAt,10,'new recovery operation cannot promote old site activity');
    await again.command('cancel',row.id);await m.command('cancel',row.id);
  }

  // 6c. Batch change announcements (MANAGER-BATCH-NOTICES-01): one call per saved change of a batch's canonical counts, nothing else.
  {
    const key=b=>[b.saved,b.failed,b.cancelled,b.skipped,b.remaining].join('/');
    const seen=[];const e=env({jobs:[],paused:false});e.d.batchChanged=b=>seen.push(key(b));e.d.newAttempt=async()=>'op-retry-1';
    let fail=true;const stage=e.d.stage;e.d.stage=async(...a)=>{if(fail)throw Error('NETWORK_FAILED');return stage(...a);};
    const m=createManager(e.d);await m.ready;assert.deepEqual(seen,[],'a manager with no batches announces nothing');
    const id=await m.openBatch('x',4);assert.deepEqual(seen,['0/0/0/0/4'],'a new batch is announced once with every slot remaining');
    await m.bindSlot({id,i:0},'op-0');assert.deepEqual(seen,['0/0/0/0/4'],'binding an operation does not change the counts: no announcement');
    await assert.rejects(m.enqueue({url:'https://media.test/0',filename:'0.png'},{op:'op-0'}),/NETWORK_FAILED/);
    assert.deepEqual(seen.slice(1),['0/1/0/0/3'],'a failed job is announced once (queued, receiving and failed saves around it do not repeat the same counts)');
    await m.settleSlot({id,i:1},'skipped');await m.settleSlot({id,i:1},'skipped');await m.settleSlot({id,i:1},'failed');
    assert.deepEqual(seen.slice(2),['0/1/0/1/2'],'a settled slot announces once; repeated or conflicting settles announce nothing');
    await m.command('pause');await m.command('pause');assert.equal(seen.length,3,'saves that do not change the counts announce nothing');
    const sum=await m.batchSummary(id);assert.deepEqual([key(sum),sum.ops],['0/1/0/1/2',['op-0']],'batchSummary is the canonical view: counts and the operations that have a result');
    assert.equal(await m.batchSummary('batch-missing'),null);
    // the retry gives the slot a newer operation: still the batch's, and the failure becomes active, then saved
    fail=false;const job=(await m.list()).jobs[0];await m.command('retry',job.id);await m.drain();
    assert.deepEqual(seen.slice(3),['0/0/0/1/3','1/0/0/1/2'],'the retry is announced as active again and then as saved, never as a second success');
    assert(m.isBatchOp('op-0') && m.isBatchOp('op-retry-1') && !m.isBatchOp('op-unrelated') && !m.isBatchOp(undefined),'an operation that served a slot stays a batch member after the slot got a newer one');
    // a failed write is not announced
    const before=seen.length;e.failWrite=()=>true;await assert.rejects(m.settleSlot({id,i:2},'failed'),/STORAGE_FAILED/);e.failWrite=null;assert.equal(seen.length,before,'a rejected write announces nothing');
    await m.settleSlot({id,i:2},'failed');await m.closeBatch(id);assert.deepEqual(seen.slice(before),['1/1/0/1/1','1/1/0/2/0'],'close ends the never-started slot as skipped, announced once');
    // a throwing hook never breaks the queue
    const bad=env({jobs:[],paused:false});bad.d.batchChanged=()=>{throw Error('HOOK');};const bm=createManager(bad.d);await bm.ready;await bm.openBatch('x',2);await bm.enqueue({url:'https://media.test/h',filename:'h.png'});await bm.drain();assert.equal((await bm.list()).jobs[0].state,'complete','a failing hook does not touch a save');
    // a new manager over the same record: unchanged batches are not announced again; a restart announces only what its reconciliation changed
    const again=[];const r=createManager({...e.d,batchChanged:b=>again.push(key(b))});await r.ready;assert.deepEqual(again,[],'reopening finished batches announces nothing');
    const stored={jobs:[],paused:false,batches:[{id:'batch-r1',site:'x',createdAt:1,slots:[{s:'saved',op:'op-a'},{s:'active',op:'op-b'},{s:'pending'}]},{id:'batch-r2',site:'reddit',createdAt:2,slots:[{s:'saved',op:'op-c'},{s:'skipped'}]}]};
    const restart=[];const rm=createManager({...env(stored).d,batchChanged:b=>restart.push([b.id,key(b)])});await rm.ready;
    assert.deepEqual(restart,[['batch-r1','1/1/0/1/0']],'a restart announces the batch it changed (the dead preparation failed, the unstarted slot skipped), not the finished one');
    assert(rm.isBatchOp('op-a') && rm.isBatchOp('op-b') && rm.isBatchOp('op-c'),'restored slot operations are batch members before any reconciliation can replace them');
  }
  // Notice snapshots and membership must describe committed batch state even while a write is pending or rejected.
  {
    const e=env({jobs:[],paused:true}),m=createManager(e.d);await m.ready;const id=await m.openBatch('x',2);
    e.failWrite=()=>true;await assert.rejects(m.bindSlot({id,i:0},'op-uncommitted'),/STORAGE_FAILED/);e.failWrite=null;
    // F2: the operation keeps its slot although the write was refused: its result counts in the batch, whose card announces it (an ordinary notice would duplicate that card)
    assert.equal(m.batchOf('op-uncommitted'),id);
    assert.equal(m.isBatchOp('op-uncommitted'),true,'a rejected binding keeps the operation a batch member');
    const store=e.d.store.set;let entered,release;const writing=new Promise(r=>entered=r),gate=new Promise(r=>release=r);
    e.d.store.set=async value=>{entered();await gate;throw Error('STORAGE_FAILED');};
    const change=m.settleSlot({id,i:0},'failed').catch(e=>e.message);await writing;
    let readFinished=false;const reading=Promise.resolve(m.batchSummary(id)).then(value=>{readFinished=true;return value;});
    await wait();const readBeforeCommit=readFinished;release();assert.equal(await change,'STORAGE_FAILED');
    const summary=await reading;
    assert.equal(readBeforeCommit,false,'a notification snapshot must wait for the pending write');
    assert.equal(summary.failed,0,'a rejected result cannot enter a notification');assert.equal(summary.remaining,2);
    e.d.store.set=store;
  }
  // The admitted site label survives converted blobs; the public view exposes only that label, never media addresses.
  {
    const e=env({jobs:[],paused:true}),m=createManager(e.d);await m.ready;
    void m.enqueue({url:'blob:chrome-extension://test/converted',filename:'converted.gif'},{op:'op-retained-site',site:'reddit',mime:'image/gif'}).catch(()=>{});
    await wait();const raw=e.data;
    assert.equal(raw.jobs[0].site,'reddit','converted output keeps its admitted owning site on disk');
    const view=(await m.list()).jobs[0];assert.equal(view.site,'reddit','the public card can label the owning site');
    assert.equal(view.source,undefined);assert.equal(view.selectedPage,undefined);assert(!JSON.stringify(view).includes('blob:'),'private media addresses are not exposed');
    const restarted=env(raw),m2=createManager(restarted.d);await m2.ready;
    assert.equal(restarted.data.jobs[0].site,'reddit','worker hydration retains the admitted site');
    await m.command('cancel',raw.jobs[0].id);
  }
  // MANUAL-ACCEPTANCE-32: clean terminal records need no offscreen restart; retained bytes still require acknowledged cleanup.
  for(const state of ['complete','cancelled','failed']) {
    const e=env({paused:false,jobs:[{id:'job-clean',op:'op-clean',filename:'clean.png',source:'',exportUrl:'',state,prepared:false,createdAt:1}]}),m=createManager(e.d);await m.ready;
    let removals=0;e.d.remove=async()=>{removals++;throw Error('OFFSCREEN_CLOSED');};
    await m.command('remove','job-clean');
    assert.equal((await m.list()).jobs.length,0,'already-clean '+state+' card clears on first click');assert.equal(removals,0,'no redundant offscreen cleanup');
  }
  {
    const e=env({paused:true,jobs:[]}),m=createManager(e.d);await m.ready;
    void m.enqueue({url:'https://media.test/owned.png?signature=EXACT',filename:'owned.png'},{op:'op-source',site:'x',postUrl:'https://x.com/owner/status/123/photo/2?private=discard'}).catch(()=>{});
    await until(()=>e.data.jobs.length===1);
    assert.equal((await m.list()).jobs[0].postUrl,'https://x.com/owner/status/123','canonical source link is persisted with the durable job');
    const restored=createManager(env(e.data).d);await restored.ready;
    assert.equal((await restored.list()).jobs[0].postUrl,'https://x.com/owner/status/123','source link survives worker restart and feedback-history eviction');
    assert(!JSON.stringify(await restored.list()).includes('signature=') && !JSON.stringify(await restored.list()).includes('private='),'media credentials and post queries stay private');
  }
  // 7. Background adapter expectedMime fallback: executes actual background.js adapter for newAttempt AND recoverAttempt (background.js:9411-9419).
  {
    const vm = require('node:vm');
    const bgCode = require('node:fs').readFileSync('background.js', 'utf8');
    let listCalls = 0; const ownership = []; let capturedAdapter = null;
    const listeners=[], commands=[], persisted={};
    let failSessionWrite=false;
    const directoryFixture={byUrl:async()=>null,byOp:async()=>null};
    const area={get:async()=>structuredClone(persisted),set:async value=>{if(failSessionWrite)throw Error('STORAGE_FAILED');Object.assign(persisted,structuredClone(value));},remove:async key=>{delete persisted[key];}};
    const chrome = {
      runtime: { id: 'testid', lastError: null, getURL: p => 'chrome-extension://testid/' + p, getManifest: () => ({ version: '2.0.0' }), onInstalled: { addListener() {} }, onStartup: { addListener() {} }, onMessage: { addListener(fn) { listeners.push(fn); } }, getContexts: async () => [], sendMessage: async m => m.action==='STAGING_READY'?{success:true,ready:true}:null },
      storage: { local: area, session: area },
      declarativeNetRequest: { getDynamicRules: async () => [], updateDynamicRules: async () => {} },
      contextMenus: { removeAll: cb => cb && cb(), create() {}, update: (id, p, cb) => cb && cb(), refresh() {}, onClicked: { addListener() {} }, onShown: { addListener() {} } },
      tabs: { onActivated: { addListener() {} }, onUpdated: { addListener() {} }, query: async () => [], sendMessage: async () => {} },
      action: { setBadgeText() {}, setBadgeBackgroundColor() {} },
      notifications: { create: async () => '1', clear: () => {}, onClicked: { addListener() {} } },
      downloads: { search: async () => [], download: async () => 1, cancel: async () => {}, onChanged: { addListener() {} } },
      commands: { onCommand: { addListener() {} } },
      offscreen: { createDocument: async () => {}, closeDocument: async () => {} }
    };
    const sandbox = {
      chrome, URL, indexedDB: {}, crypto: { randomUUID: () => 'uuid' }, console: { log() {}, warn() {}, error() {} },
      setTimeout, clearTimeout, fetch: async () => ({ ok: true, status: 200, headers: new Map() }), importScripts: file => { if (/^(?:lib\/(?:i18n|media_sources|media_guard|sites)|worker\/(?:debug_runtime|inline_save|selected_save|download_commands|download_jobs|dnr_rules|context_menu|media_search|media_format|download_paths|candidates|site_resolvers|booru_resolvers|page_selection|x_recovery|toolbar_badge|offscreen|providers|pipeline|animation))\.js$/.test(file)) vm.runInContext(require('node:fs').readFileSync(file,'utf8'),sandbox); },
      MediaLatchDirectory:{database:()=>directoryFixture,isExportId:id=>typeof id==='string' && /^file:job-[a-zA-Z0-9-]{1,80}$/.test(id)},
      ImageSaverFeedback: globalThis.ImageSaverFeedback,
      ImageSaverFeedbackTracker: globalThis.ImageSaverFeedbackTracker,
      MediaLatchDownloads: {
        createManager: adapter => { capturedAdapter = adapter; return { ready: Promise.resolve().then(()=>adapter.initialized?.()), drain: async () => {}, command:async(action)=>{if(action==='remove')throw Error('JOB_NOT_FOUND');commands.push(action);}, output:()=>null, list: async () => { listCalls++; return { jobs: [], paused: false }; }, ownsPreview: async (id, op) => { ownership.push([id, op]); return id === 'job-owned' && op === 'op-owned'; } }; },
        database: () => ({ get: async () => ({ jobs: [], paused: false }), set: async () => {} })
      }
    };
    vm.createContext(sandbox);
    vm.runInContext(bgCode, sandbox);
    assert(capturedAdapter && typeof capturedAdapter.newAttempt === 'function');
    assert(capturedAdapter && typeof capturedAdapter.recoverAttempt === 'function');
    // Native admission context reaches delayed staging as an origin, never a full page address.
    const admitted=[];sandbox.captureEnqueue=(options,meta)=>{admitted.push({options,meta});return 123;};
    vm.runInContext('downloadManager.enqueue=async(options,meta)=>globalThis.captureEnqueue(options,meta)',sandbox);
    await sandbox.managedDownload({url:'http://192.168.1.2/selected.png',filename:'selected.png'},null,'image/png',0,'http://192.168.1.2/gallery?private=path');
    assert.equal(admitted[0].meta.selectedPage,'http://192.168.1.2');
    await assert.rejects(sandbox.managedDownload({url:'http://127.0.0.1/private.png',filename:'private.png'},null,'',0,'https://public.example/post'),/^Error: INVALID_SOURCE$/);
    assert.equal(admitted.length,1,'public page cannot enqueue literal local-network transfer');
    // UNIV152: thumbnail ownership uses the manager's boolean predicate, not a full public list per request.
    {
      const listsBefore=listCalls;
      assert.equal(await sandbox.managedPreviewJob('job-owned','op-owned'),true);assert.equal(await sandbox.managedPreviewJob('job-owned','op-other'),false);
      assert.deepEqual(ownership,[['job-owned','op-owned'],['job-owned','op-other']]);assert.equal(listCalls,listsBefore,'no public list is built for a preview ownership check');
    }


    // The media-plan acknowledgment belongs to this export, never another queued transfer.
    let drainCalls=0;
    vm.runInContext('downloadManager.drain=async()=>{globalThis.fixtureDrain();}',sandbox);
    sandbox.fixtureDrain=()=>{drainCalls++;};
    const actualExecute=sandbox.executeMediaPlanImpl;
    sandbox.executeMediaPlanImpl=async()=>({success:true,downloadId:123});
    assert.equal((await sandbox.executeMediaPlan({})).downloadId,123);
    assert.equal(drainCalls,0,'unrelated queue drain is not awaited');
    sandbox.executeMediaPlanImpl=actualExecute;

    const origBegin = sandbox.feedbackTracker.begin.bind(sandbox.feedbackTracker);
    let beginCalls = [];
    sandbox.feedbackTracker.begin = async opts => { beginCalls.push(opts); return origBegin(opts); };

    // 7a. newAttempt: absent staged mime with expected video preserves video classification
    const opVid = await capturedAdapter.newAttempt({ id: 'job-vid', source: 'https://media.test/vid.mp4', expectedMime: 'video/mp4', mime: '' });
    assert.equal(beginCalls.at(-1).expectedType, 'video');

    // 7b. newAttempt: absent staged mime with expected GIF preserves GIF classification
    const opGif = await capturedAdapter.newAttempt({ id: 'job-gif', source: 'https://media.test/anim.gif', expectedMime: 'image/gif', mime: '' });
    assert.equal(beginCalls.at(-1).expectedType, 'gif');

    // 7c. recoverAttempt: retains existing active non-terminal operation
    const opActive = await sandbox.feedbackTracker.begin({ sourceUrl: 'https://media.test/active.mp4', expectedType: 'video' });
    const retained = await capturedAdapter.recoverAttempt({ id: 'job-active', op: opActive, source: 'https://media.test/active.mp4', expectedMime: 'video/mp4', mime: '' });
    assert.equal(retained, opActive);

    // 7d. recoverAttempt: terminal failed operation triggers re-attempt preserving video classification
    await sandbox.feedbackTracker.fail(opActive, { stage: 'download', code: 'NET_ERROR' });
    const recVid = await capturedAdapter.recoverAttempt({ id: 'job-failed-vid', op: opActive, source: 'https://media.test/active.mp4', expectedMime: 'video/mp4', mime: '' });
    assert.notEqual(recVid, opActive);
    assert.equal(beginCalls.at(-1).expectedType, 'video');

    // 7e. recoverAttempt: missing operation triggers re-attempt preserving GIF classification
    const recGif = await capturedAdapter.recoverAttempt({ id: 'job-missing-gif', op: 'op-missing-404', source: 'https://media.test/anim2.gif', expectedMime: 'image/gif', mime: '' });
    assert.equal(beginCalls.at(-1).expectedType, 'gif');

    // Feedback-only removal invokes the real authenticated worker handler and persisted tracker.
    const handler=listeners.find(fn=>fn.toString().includes("m?.action!=='DOWNLOADS_LIST'"));
    const sender={id:'testid',url:chrome.runtime.getURL('popup/popup.html')};
    for(const action of ['DOWNLOADS_LOCATION','DIRECTORY_NATIVE_LINK'])assert.equal(handler({action,id:'saved',directoryId:'directory-test'},sender,()=>{throw Error('Removed action must not run');}),false,'Retired location/link messages are no longer admitted');
    const command=(id,from=sender)=>new Promise(resolve=>handler({action:'DOWNLOADS_COMMAND',command:'remove',id},from,resolve));
    const failed=await sandbox.feedbackTracker.begin({sourceUrl:'https://media.test/failure.png'});
    await sandbox.feedbackTracker.fail(failed,{code:'NO_MEDIA'});await sandbox.feedbackTracker.flush();
    assert((await sandbox.downloadManagerSnapshot()).jobs.some(j=>j.id===failed && j.managed===false));
    {
      // PERF149: the record lookup is indexed; the first record of a repeated id still decides site and post link, a job's own site wins, and a job without an operation matches nothing.
      const listJobs=sandbox.feedbackTracker.list;
      vm.runInContext("globalThis.__listJobs=downloadManager.list;downloadManager.list=async()=>({jobs:[{id:'job-1',op:'op-dup',createdAt:3,state:'complete'},{id:'job-2',op:'op-site',site:'pixiv',createdAt:2,state:'complete'},{id:'job-3',op:'',createdAt:1,state:'complete'}],paused:false,batches:[]})",sandbox);
      sandbox.feedbackTracker.list=async()=>[{id:'op-dup',state:'complete',site:'x',postUrl:'https://x.com/a/status/1'},{id:'op-dup',state:'complete',site:'reddit',postUrl:'https://www.reddit.com/r/a/comments/2/'},{id:'op-site',state:'complete',site:'x'},{id:'unrelated',state:'complete',site:'vk'}];
      try {
        const snapshot=await sandbox.downloadManagerSnapshot();
        assert.equal(JSON.stringify(snapshot.jobs.map(j=>[j.id,j.site||''])),'[["job-1","x"],["job-2","pixiv"],["job-3",""]]');
        assert.equal(snapshot.jobs[0].postUrl,'https://x.com/a/status/1');assert(!snapshot.jobs[1].postUrl);assert(snapshot.jobs.every(j=>j.managed!==false),'owned records never become feedback-only rows');
      } finally { sandbox.feedbackTracker.list=listJobs;vm.runInContext('downloadManager.list=globalThis.__listJobs',sandbox); }
    }
    const before=structuredClone(persisted);
    assert.equal((await command(failed,{id:'testid',url:'https://media.test/'})).error,'FORBIDDEN');
    assert.deepEqual(persisted,before,'untrusted sender does not mutate storage');
    assert.equal((await command(recVid)).error,'INVALID_STATE','active feedback cannot be dismissed');
    const pendingExport=await sandbox.feedbackTracker.begin({sourceUrl:'https://media.test/uncertain.png'});
    await sandbox.feedbackTracker.fail(pendingExport,{code:'EXPORT_UNCERTAIN'});
    assert.equal((await command(pendingExport)).error,'INVALID_STATE');
    assert((await sandbox.feedbackTracker.get(pendingExport)));
    assert.equal((await command('missing-record')).error,'INVALID_STATE');
    failSessionWrite=true;
    assert.equal((await command(failed)).success,false,'failed removal remains visible');
    assert(await sandbox.feedbackTracker.get(failed));
    failSessionWrite=false;
    const snapshotsBefore=listCalls,result=await command(failed);
    assert.equal(JSON.stringify(result),'{"success":true}');assert.equal(listCalls,snapshotsBefore,'commands do not construct an IPC snapshot');
    assert.equal(await sandbox.feedbackTracker.get(failed),null);
    assert(!persisted[ImageSaverFeedbackTracker.STORAGE_KEY].ops.some(r=>r.id===failed),'removal persisted');
    assert.deepEqual(commands,[],'feedback dismissal never invokes managed transport');

    let closed=0;
    chrome.runtime.getContexts=async()=>[{contextType:'OFFSCREEN_DOCUMENT'}];
    chrome.offscreen.closeDocument=async()=>{closed++;};
    vm.runInContext('offscreenState.offscreenOwnershipKnown=true',sandbox);
    capturedAdapter.activity(true);
    await sandbox.closeOffscreenDocument();assert.equal(closed,0,'busy manager owns the document');
    capturedAdapter.activity(false);await wait();assert.equal(closed,1,'manager idle closes unused document');
    const owner=sandbox.acquireOffscreenTask('fixture-conversion');
    capturedAdapter.activity(false);await wait();assert.equal(closed,1,'active conversion survives idle callback');
    await sandbox.releaseOffscreenTask(owner);assert.equal(closed,2,'last conversion release closes document');
    vm.runInContext("activeProtectedBlobsByDownloadId.set(123,'blob:fixture')",sandbox);
    capturedAdapter.activity(false);await wait();assert.equal(closed,2,'protected download survives idle callback');
    vm.runInContext('activeProtectedBlobsByDownloadId.clear()',sandbox);
    let finishLookup;
    chrome.runtime.getContexts=()=>new Promise(resolve=>{finishLookup=resolve;});
    capturedAdapter.activity(false);await until(()=>Boolean(finishLookup));
    capturedAdapter.activity(true);finishLookup([{}]);await wait();
    assert.equal(closed,2,'new manager work during context lookup prevents closure');
    chrome.runtime.getContexts=async()=>[{}];
    for(const action of ['STAGING_VERIFY','STAGING_REMOVE']) {
      let finishRequest;
      sandbox.offscreenRequest=message=>{assert.equal(message.action,action);return new Promise(resolve=>{finishRequest=resolve;});};
      const work=action==='STAGING_VERIFY'?capturedAdapter.verify({id:'fixture-prepared',total:png.length,mime:'image/png'}):capturedAdapter.remove('fixture-prepared');
      await until(()=>Boolean(finishRequest));
      const beforeClose=closed;
      capturedAdapter.activity(false);await wait();
      assert.equal(closed,beforeClose,'pending '+action+' owns offscreen across pump idle');
      finishRequest({success:true,valid:true});
      const result=await work;
      if(action==='STAGING_VERIFY')assert.equal(result,true);
      assert.equal(closed,beforeClose+1,'completed '+action+' releases its last owner');
      assert.equal(vm.runInContext('offscreenState.activeOffscreenTasks',sandbox),0);
    }
    for(const response of [null,{success:false,error:'STORAGE_FAILED'},{success:true,valid:null}])await recoveryCase('worker adapter rejects unknown verification '+JSON.stringify(response),async()=>{
      sandbox.offscreenRequest=async message=>{assert.equal(message.action,'STAGING_VERIFY');return response;};
      await assert.rejects(capturedAdapter.verify({id:'job-retained',total:png.length,mime:'image/png'}),/STAGING_FAILED|STORAGE_FAILED/);
      assert.equal(vm.runInContext('offscreenState.activeOffscreenTasks',sandbox),0);
    });
    await recoveryCase('worker adapter retains explicit invalid result without leaking ownership',async()=>{
      sandbox.offscreenRequest=async()=>({success:true,valid:false});
      assert.equal(await capturedAdapter.verify({id:'job-retained',total:png.length,mime:'image/png'}),false);
      assert.equal(vm.runInContext('offscreenState.activeOffscreenTasks',sandbox),0);
    });


    // An exact Chrome ID selects its own backend even when the unrelated folder-receipt store is unreadable.
    await recoveryCase('native IDs reconcile independently of unavailable directory receipts',async()=>{
      const originalSearch=chrome.downloads.search,originalDirectorySearch=sandbox.searchDirectoryExport,originalByUrl=directoryFixture.byUrl;
      let receiptReads=0,nativeReads=0;const queries=[],directoryQueries=[];
      try{
        directoryFixture.byUrl=async()=>{receiptReads++;throw Error('STORAGE_FAILED');};
        chrome.downloads.search=async query=>{nativeReads++;queries.push(query);return [{id:query.id,url:'blob:own',filename:'recovered.png',state:'complete',byExtensionId:chrome.runtime.id}];};
        for(const id of [0,73])assert.equal((await capturedAdapter.search(id,'blob:own')).id,id);
        assert.equal(receiptReads,0);assert.deepEqual(queries.map(q=>({...q})),[{id:0},{id:73}]);
        const e=env({jobs:[{id:'job-native-store-fault',filename:'recovered.png',state:'exporting',downloadId:73,exportUrl:'blob:own',prepared:true,total:png.length,mime:'image/png'}],paused:true});
        e.d.search=capturedAdapter.search;const m=createManager(e.d);await m.ready;await m.drain();
        assert.equal((await m.list()).jobs[0].state,'complete');assert.equal((await m.list()).jobs[0].ready,false);assert.equal(e.exports,0);assert.equal(e.stages,0);assert.equal(receiptReads,0);
        chrome.downloads.search=async()=>{throw Error('NATIVE_LOOKUP_FAILED');};
        await assert.rejects(capturedAdapter.search(73,'blob:own'),/NATIVE_LOOKUP_FAILED/);
        const reads=nativeReads;
        await assert.rejects(capturedAdapter.search(null,'blob:unknown'),/STORAGE_FAILED/);assert.equal(nativeReads,reads,'unknown backend remains fail-closed');
        sandbox.searchDirectoryExport=async(id,url)=>{directoryQueries.push([id,url]);return {id:'file:job-folder',state:'complete'};};
        assert.equal((await capturedAdapter.search('file:job-folder','blob:folder')).id,'file:job-folder');assert.equal(receiptReads,1,'known directory ID also bypasses URL classification');
        directoryFixture.byUrl=async()=>({id:'file:job-folder'});
        assert.equal((await capturedAdapter.search(null,'blob:folder')).id,'file:job-folder');assert.deepEqual(directoryQueries,[[ 'file:job-folder','blob:folder' ],[null,'blob:folder']]);
        directoryFixture.byUrl=async()=>null;
        chrome.downloads.search=async query=>{assert.equal(query.url,'blob:own');return [{id:81,url:'blob:own',byExtensionId:'other-extension'},{id:82,url:'blob:own',byExtensionId:chrome.runtime.id}];};
        assert.equal((await capturedAdapter.search(null,'blob:own')).id,82,'lost-ID lookup still proves extension and exact URL');
      }finally{chrome.downloads.search=originalSearch;sandbox.searchDirectoryExport=originalDirectorySearch;directoryFixture.byUrl=originalByUrl;}
    });

    vm.runInContext(require('node:fs').readFileSync('lib/export_directory.js','utf8'),sandbox);
    // DIRECTORY-RECOVERY-02: real background attempt/attach callbacks must not turn an uncertain file receipt into a permanent saving operation.
    for(const state of ['unknown','interrupted','cancelled'])await recoveryCase('directory startup '+state+' keeps failed feedback until explicit retry',async()=>{
      const previous=sandbox.feedbackTracker;let saved={},serial=0,finished=0;
      let item={id:'file:job-directory-feedback',state:state==='cancelled'?'interrupted':state,error:state==='unknown'?'EXPORT_UNCERTAIN':state==='cancelled'?'CANCELLED':'DIRECTORY_WRITE_FAILED',filename:'chosen (1).png',fileSize:png.length};
      const trackerDeps={storage:{get:async()=>structuredClone(saved),set:async(k,v)=>{saved=structuredClone(v);}},genId:()=>`op-directory-${++serial}`,getDownloadItem:async()=>null,getFileExportItem:async()=>item,onFinished:()=>finished++};
      try{
        const old=ImageSaverFeedbackTracker.createTracker(trackerDeps);await old.ready();const op=await old.begin({sourceUrl:'https://media.test/chosen.png'});await old.stage(op,'saving');await old.flush();
        const terminalState=state==='cancelled'?'cancelled':'failed';
        const restored=ImageSaverFeedbackTracker.createTracker(trackerDeps);await restored.ready();assert.equal((await restored.get(op)).state,terminalState);sandbox.feedbackTracker=restored;
        const e=env({jobs:[{id:'job-directory-feedback',op,source:'https://media.test/chosen.png',filename:'chosen.png',directoryId:'directory-selected',state:'exporting',prepared:true,total:png.length,mime:'image/png',downloadId:item.id,exportUrl:'blob:owned-directory'}],paused:false});
        Object.assign(e.d,{search:async()=>item,recoverAttempt:capturedAdapter.recoverAttempt,newAttempt:capturedAdapter.newAttempt,attach:capturedAdapter.attach,failed:capturedAdapter.failed,confirm:capturedAdapter.confirm,complete:capturedAdapter.complete});
        const m=createManager(e.d);await m.ready;await m.drain();
        assert.equal((await m.list()).jobs[0].state,terminalState);assert.equal((await m.list()).jobs[0].ready,state!=='cancelled');
        assert.equal((await restored.list()).length,1,'startup must not create a saving retry for a failed directory job');assert.equal((await restored.get(op)).state,terminalState);assert.equal(e.data.jobs[0].op,op);
        if(state==='cancelled'){await assert.rejects(m.command('retry','job-directory-feedback'),/INVALID_STATE/);assert.equal(finished,1);return;}
        if(state==='unknown')await assert.rejects(m.command('retry','job-directory-feedback'),/EXPORT_UNCERTAIN/);
        assert.equal(e.exports,0);assert.equal(e.stages,0);assert.equal(finished,1,'no duplicate failure notification/statistics');
        item={...item,state:'complete',error:''};await m.command('retry','job-directory-feedback');await m.drain();
        const current=(await m.list()).jobs[0];if(state==='unknown')assert.equal(current.op,op,'uncertain output reconciles the original operation');else assert.notEqual(current.op,op);
        assert.equal(m.previewOperation(current.id,current.op),op,'reconciled bytes keep their original receipt/cache operation');
        if(state!=='unknown')assert.equal(m.previewOperation(current.id,op),null,'the previous feedback operation cannot authorize a viewer');
        const reopened=createManager(env(e.data).d);await reopened.ready;
        assert.equal(reopened.previewOperation(current.id,current.op),op,'preview identity survives another worker restart');
        const records=await restored.list();assert.equal(records.length,state==='unknown'?1:2);assert.equal(records.filter(r=>r.state==='complete').length,1,'explicit retry reconciles completed bytes');assert.equal(records.filter(r=>r.state==='saving').length,0);assert.equal(e.exports,0);assert.equal(e.stages,0);
      }finally{sandbox.feedbackTracker=previous;}
    });

  }
  // Account metadata survives completion/restart independently of ephemeral feedback and remains provider-scoped.
  {
    const e=env(),m=createManager(e.d),author={site:'x',id:'PostOwner',name:'PostOwner'};
    await m.ready;const work=m.enqueue({url:'https://media.test/a.png',filename:'a.png'},{site:'x',author,op:'op-author-1'});
    await until(async()=> (await m.list()).jobs.length===1);
    assert.equal((await m.list()).jobs[0].author.id,'postowner');
    await work;await until(async()=> (await m.list()).jobs[0].state==='complete');
    const restored=createManager(env(e.data).d);await restored.ready;
    assert.equal((await restored.list()).jobs[0].author.id,'postowner');
    const bad=createManager(env({jobs:[{...e.data.jobs[0],site:'reddit'}],batches:[],paused:false}).d);await bad.ready;
    assert.equal((await bad.list()).jobs[0].author,undefined,'a stored account cannot cross providers');
    const id=await m.openBatch('x',2);await m.bindSlot({id,i:0},'op-author-2');await m.setAuthor('op-author-2',author);
    assert.equal((await m.batchSummary(id)).author.id,'postowner');
    e.failWrite=()=>true;await assert.rejects(m.setAuthor('op-author-2',{site:'x',id:'WrongOwner'}));e.failWrite=null;
    assert.equal((await m.batchSummary(id)).author.id,'postowner','failed metadata persistence rolls back');
    await m.bindSlot({id,i:1},'op-author-3');await m.setAuthor('op-author-3',{site:'x',id:'OtherOwner'});
    assert.equal((await m.batchSummary(id)).author,undefined,'conflicting owners never produce a false post label');
    const again=createManager(env(e.data).d);await again.ready;
    assert.equal((await again.batchSummary(id)).author,undefined,'conflict remains unlabelled after restart');
    console.log('PASS: account attribution persistence, provider boundaries, batch agreement and failed-write rollback');
  }

  // MV3-PREPARED-RECOVERY-01: an unreadable file is not a proven missing file.
  await recoveryCase('staging reports an absent prepared file as invalid',async()=>{
    const x=disk(async()=>new Response(png));
    assert.equal(await x.s.verify('job-absent',png.length,'image/png'),false);
  });
  await recoveryCase('staging propagates temporary read errors and preserves exact bytes',async()=>{
    const x=disk(async()=>new Response(png)),job={id:'job-read-error',source:'https://media.test/retained'};
    await x.s.stage(job,async()=>{});const original=x.dir.getFileHandle;
    x.dir.getFileHandle=async()=>{throw new DOMException('READ_UNAVAILABLE','UnknownError');};
    await assert.rejects(x.s.verify(job.id,png.length,'image/png'),/READ_UNAVAILABLE/);
    assert.equal(x.files.size,1);assert(Buffer.from(await x.files.get(job.id).arrayBuffer()).equals(png));
    x.dir.getFileHandle=original;assert.equal(await x.s.verify(job.id,png.length,'image/png'),true);assert.equal(x.fetches,1);
  });
  const prepared=state=>({id:'job-retained',op:'op-retained',filename:'retained.png',source:'https://media.test/retained?signature=EXACT%2BKEEP',state,prepared:true,total:png.length,received:png.length,mime:'image/png',error:state==='failed'?'WORKER_RESTARTED':'',createdAt:Date.now()});
  await recoveryCase('startup verification error retains bytes and retries locally',async()=>{
    const e=env({jobs:[prepared('ready')],paused:true});let unavailable=true;
    e.d.verify=async()=>{if(unavailable)throw Error('STORAGE_FAILED');return true;};
    const m=createManager(e.d);await m.ready;const j=(await m.list()).jobs[0];
    assert.equal(j.state,'failed');assert.equal(j.error,'STORAGE_FAILED');assert.equal(j.ready,true);assert.deepEqual(e.removed,[]);assert.equal(e.stages,0);assert.equal(e.exports,0);
    assert.equal(e.data.jobs[0].source,'https://media.test/retained?signature=EXACT%2BKEEP');
    unavailable=false;await m.command('retry',j.id);await m.command('pause');await m.drain();
    assert.equal((await m.list()).jobs[0].state,'complete');assert.equal(e.stages,0);assert.equal(e.exports,1);
  });
  await recoveryCase('explicit retry verification error leaves complete local bytes retryable',async()=>{
    const e=env({jobs:[prepared('failed')],paused:true}),m=createManager(e.d);await m.ready;let unavailable=true;
    e.d.verify=async()=>{if(unavailable)throw Error('STORAGE_FAILED');return true;};
    await assert.rejects(m.command('retry','job-retained'),/STORAGE_FAILED/);
    assert.equal((await m.list()).jobs[0].ready,true);assert.deepEqual(e.removed,[]);assert.equal(e.stages,0);assert.equal(e.exports,0);
    unavailable=false;await m.command('retry','job-retained');await m.command('pause');await m.drain();
    assert.equal((await m.list()).jobs[0].state,'complete');assert.equal(e.stages,0);assert.equal(e.exports,1);
  });
  await recoveryCase('last pre-export verification error never reacquires the source',async()=>{
    const e=env({jobs:[prepared('queued')],paused:true});let checks=0;
    e.d.verify=async()=>{if(++checks===2)throw Error('STORAGE_FAILED');return true;};
    const m=createManager(e.d);await m.ready;await m.command('pause');await m.drain();
    const j=(await m.list()).jobs[0];assert.equal(j.state,'failed');assert.equal(j.error,'STORAGE_FAILED');assert.equal(j.ready,true);assert.deepEqual(e.removed,[]);assert.equal(e.exports,0);
    await m.command('retry',j.id);await m.drain();assert.equal((await m.list()).jobs[0].state,'complete');assert.equal(e.stages,0);assert.equal(e.exports,1);
  });
  for(const state of ['ready','failed'])await recoveryCase('proven invalid bytes still refuse export from '+state,async()=>{
    const e=env({jobs:[prepared(state)],paused:true});e.d.verify=async()=>false;const m=createManager(e.d);await m.ready;
    if(state==='failed')await assert.rejects(m.command('retry','job-retained'),/PREPARED_FILE_MISSING/);
    const j=(await m.list()).jobs[0];assert.equal(j.state,'failed');assert.equal(j.error,'PREPARED_FILE_MISSING');assert.equal(j.ready,false);assert.equal(e.exports,0);assert.equal(e.stages,0);assert(e.removed.includes('job-retained'));
  });
  // MV3-RECOVERY-01: pausing new work or backing off a source must not stop reconciliation of an accepted export.
  for(const paused of [true,false])for(const backend of ['browser','directory'])await recoveryCase('accepted '+backend+' export completes after restart with '+(paused?'queue paused':'same-origin source backoff'),async()=>{
    const id=backend==='browser'?1701:'file:job-export-restored',url='blob:owned-restored';
    const active={id:'job-export-restored',filename:'restored.png',source:'https://media.test/original?signature=EXACT',state:'exporting',prepared:true,total:png.length,mime:'image/png',exportUrl:url,downloadId:id,createdAt:10,...backend==='directory'?{directoryId:'directory-chosen'}:{}};
    const queued={id:'job-waiting',filename:'later.png',source:'https://media.test/later',state:'queued',prepared:false,createdAt:11,...!paused?{retryAt:Date.now()+60000}:{}};
    const e=env({jobs:[active,queued],paused});e.native.set(id,{id,url,filename:'actual-restored.png',state:'in_progress'});
    let completed=0;e.d.complete=async()=>{completed++;};const m=createManager(e.d);await m.ready;
    try{
      e.native.get(id).state='complete';
      for(let n=0;n<40&&(await m.list()).jobs.some(j=>j.id===active.id&&(j.state!=='complete'||j.ready));n++)await wait();
      const l=await m.list(),j=l.jobs.find(j=>j.id===active.id);
      assert.equal(j.state,'complete','accepted export must finish reconciliation without resuming queued acquisition');
      assert.equal(e.data.jobs.find(j=>j.id===active.id).downloadId,id);assert.equal(j.downloadId,backend==='browser'?id:null);assert.equal(j.ready,false);assert.equal(j.filename,'actual-restored.png');
      assert.equal(l.jobs.find(j=>j.id===queued.id).state,'queued');assert.equal(l.paused,paused);
      assert.equal(e.stages,0);assert.equal(e.exports,0);assert.equal(completed,1);assert(e.removed.includes(active.id));
    }finally{if(!(await m.list()).paused)await m.command('pause');await m.drain();}
  });

  // TERMINAL-CLEANUP-03: cleanup is retriable maintenance after a confirmed terminal result, never admission for another export.
  const directoryBackend=e=>{
    e.autoComplete=false;const nativeExport=e.d.export;
    e.d.export=async(url,filename,j)=>{const n=await nativeExport(url,filename),item=e.native.get(n);e.native.delete(n);item.id='file:'+j.id;item.state='complete';e.native.set(item.id,item);return item.id;};
  };
  for(const backend of ['browser','directory'])await recoveryCase('terminal '+backend+' cleanup failure does not disable restarted queue',async()=>{
    const old=env();let completions=0;
    old.d.complete=async()=>{completions++;};old.d.remove=async()=>{throw Error('CLEANUP_UNAVAILABLE');};
    if(backend==='directory')directoryBackend(old);
    const original=createManager(old.d);await original.ready;
    await original.enqueue({url:'https://media.test/saved.png',filename:'saved.png'},backend==='directory'?{directoryId:'directory-chosen'}:{});await original.drain();
    const before=old.data.jobs[0];assert.equal(before.state,'complete');assert.equal(before.prepared,true);assert(before.source&&before.exportUrl);assert.equal(completions,1);
    const e=env(old.data);let denied=true,reported=0;const remove=e.d.remove;
    e.d.remove=async id=>{if(denied)throw Error('CLEANUP_UNAVAILABLE');return remove(id);};e.d.error=()=>{reported++;};e.d.complete=async()=>{completions++;};
    const restarted=createManager(e.d);await restarted.ready;
    assert.equal((await restarted.list()).jobs[0].state,'complete');assert.equal((await restarted.list()).jobs[0].ready,true);assert.equal(e.data.jobs[0].source,before.source);assert.equal(e.data.jobs[0].exportUrl,before.exportUrl);assert(reported>0);
    await restarted.enqueue({url:'https://media.test/peer.png',filename:'peer.png'});await restarted.drain();
    assert.equal((await restarted.list()).jobs.length,2);assert.equal(e.stages,1);assert.equal(e.exports,1);assert.equal(completions,2,'cleanup does not repeat the saved file result');
    await assert.rejects(restarted.command('remove',before.id),/CLEANUP_UNAVAILABLE/);assert.equal((await restarted.list()).jobs.length,2,'failed explicit removal stays visible');
    denied=false;await restarted.command('remove',before.id);assert.equal((await restarted.list()).jobs.length,1);
    const next=env(e.data);next.d.complete=async()=>{completions++;};const again=createManager(next.d);await again.ready;
    assert.equal((await again.list()).jobs[0].state,'complete');assert.equal((await again.list()).jobs[0].ready,false);assert.equal(next.data.jobs[0].source,'');assert.equal(next.exports,0);assert.equal(next.stages,0);assert.equal(completions,2);
  });
  for(const outcome of ['complete','cancelled'])await recoveryCase('reconciled directory '+outcome+' remains terminal when cleanup is unavailable',async()=>{
    const old=env();directoryBackend(old);const directoryExport=old.d.export;old.d.export=async(...a)=>{const id=await directoryExport(...a);old.native.get(id).state='in_progress';return id;};const original=createManager(old.d);await original.ready;
    void original.enqueue({url:'https://media.test/receipt.png',filename:'receipt.png'},{directoryId:'directory-chosen'}).catch(()=>{});
    await until(()=>old.data.jobs[0]?.downloadId!=null);const snapshot=structuredClone(old.data),before=snapshot.jobs[0];old.d.sleep=async()=>new Promise(()=>{});
    const e=env(snapshot);e.native.set(before.downloadId,{id:before.downloadId,url:before.exportUrl,filename:'receipt (1).png',state:outcome==='complete'?'complete':'interrupted',error:outcome==='cancelled'?'CANCELLED':''});
    let denied=true,completed=0,cancelled=0;const remove=e.d.remove;e.d.remove=async id=>{if(denied)throw Error('CLEANUP_UNAVAILABLE');return remove(id);};e.d.complete=async()=>{completed++;};e.d.failed=async j=>{if(j.state==='cancelled')cancelled++;};
    const restarted=createManager(e.d);await restarted.ready;await restarted.drain();
    const j=(await restarted.list()).jobs[0];assert.equal(j.state,outcome);assert.equal(j.ready,true);assert.equal(e.data.jobs[0].source,before.source);assert.equal(e.data.jobs[0].exportUrl,before.exportUrl);
    assert.equal(completed,outcome==='complete'?1:0);assert.equal(cancelled,outcome==='cancelled'?1:0);assert.equal(e.stages,0);assert.equal(e.exports,0);
    denied=false;const next=env(e.data);next.d.complete=e.d.complete;next.d.failed=e.d.failed;const again=createManager(next.d);await again.ready;
    assert.equal((await again.list()).jobs[0].state,outcome);assert.equal((await again.list()).jobs[0].ready,false);assert.equal(next.data.jobs[0].source,'');assert.equal(next.data.jobs[0].exportUrl,'');assert.equal(next.exports,0);
    assert.equal(completed,outcome==='complete'?1:0);assert.equal(cancelled,outcome==='cancelled'?1:0);
  });


  // CLEANUP-OUTCOMES-05: maintenance refusal cannot disable unrelated jobs or suppress an accepted cancellation.
  for(const state of ['receiving','queued'])await recoveryCase('startup '+state+' cleanup refusal does not disable unrelated queue work',async()=>{
    const old=env({jobs:[],paused:state==='queued'});let snapshot;
    if(state==='receiving'){
      old.d.stage=async()=>new Promise(()=>{});const original=createManager(old.d);await original.ready;
      void original.enqueue({url:'https://media.test/interrupted.png',filename:'interrupted.png'}).catch(()=>{});
      await until(()=>old.data.jobs[0]?.state==='receiving');snapshot=structuredClone(old.data);old.d.sleep=async()=>new Promise(()=>{});
    }else{
      old.d.export=async()=>{throw Error('EXPORT_FAILED');};const original=createManager(old.d);await original.ready;
      const work=original.enqueue({url:'https://media.test/invalid.png',filename:'invalid.png'}).catch(e=>e.message);
      await until(()=>old.data.jobs.length===1);await original.command('pause');assert.equal(await work,'EXPORT_FAILED');await original.drain();
      await original.command('pause');await original.command('retry',old.data.jobs[0].id);snapshot=structuredClone(old.data);
      assert.equal(snapshot.jobs[0].state,'queued');assert.equal(snapshot.jobs[0].prepared,true);
    }
    const e=env(snapshot);let reported=0;e.d.remove=async()=>{throw Error('CLEANUP_UNAVAILABLE');};e.d.error=()=>{reported++;};e.d.verify=async()=>false;
    const restarted=createManager(e.d);await restarted.ready;const restored=(await restarted.list()).jobs[0];
    assert.equal(restored.state,'failed');assert.equal(restored.ready,false);assert.equal(restored.error,state==='queued'?'PREPARED_FILE_MISSING':'WORKER_RESTARTED');assert(reported>0);assert.equal(e.stages,0);assert.equal(e.exports,0);
    const peer=restarted.enqueue({url:'https://other.test/peer.png',filename:'peer.png'});await until(()=>e.data.jobs.length===2);if((await restarted.list()).paused)await restarted.command('pause');await peer;await restarted.drain();
    assert.equal((await restarted.list()).jobs.find(j=>j.filename==='peer.png').state,'complete');assert.equal(e.stages,1);assert.equal(e.exports,1);
    await assert.rejects(restarted.command('remove',restored.id),/CLEANUP_UNAVAILABLE/);assert.equal((await restarted.list()).jobs.length,2);
  });
  for(const mode of ['fresh-refused','prepared-refused','prepared-cleaned'])await recoveryCase('queued cancellation '+mode+' settles feedback and retains truthful byte state',async()=>{
    let storage={},serial=0,finished=0;const tracker=ImageSaverFeedbackTracker.createTracker({storage:{get:async()=>structuredClone(storage),set:async(k,v)=>{storage=structuredClone(v);}},genId:()=>`op-cancel-cleanup-${++serial}`,getDownloadItem:async()=>null,onFinished:()=>finished++});
    await tracker.ready();const e=env({jobs:[],paused:mode==='fresh-refused'});e.d.failed=j=>j.state==='cancelled'?tracker.cancel(j.op):tracker.fail(j.op,{stage:'save',code:j.error});e.d.newAttempt=j=>tracker.begin({sourceUrl:j.source});e.d.export=async()=>{throw Error('EXPORT_FAILED');};
    const m=createManager(e.d);await m.ready;const op=await tracker.begin({sourceUrl:'https://media.test/cancelled.png'}),work=m.enqueue({url:'https://media.test/cancelled.png',filename:'cancelled.png'},{op}).catch(e=>e.message);
    await until(()=>e.data.jobs.length===1);const id=e.data.jobs[0].id;
    if(mode!=='fresh-refused'){assert.equal(await work,'EXPORT_FAILED');await m.drain();await m.command('pause');await m.command('retry',id);}
    const currentOp=e.data.jobs[0].op;assert.equal((await tracker.get(currentOp)).state,'resolving');const terminalBefore=finished,cleanupDenied=mode!=='prepared-cleaned',remove=e.d.remove;
    e.d.remove=async id=>{if(cleanupDenied)throw Error('CLEANUP_UNAVAILABLE');return remove(id);};
    if(cleanupDenied)await assert.rejects(m.command('cancel',id),/CLEANUP_UNAVAILABLE/);else await m.command('cancel',id);
    const cancelled=(await m.list()).jobs[0];assert.equal(cancelled.state,'cancelled');assert.equal(cancelled.ready,mode==='prepared-refused','only successfully removed bytes lose their prepared flag');
    await tracker.flush();assert.equal((await tracker.get(currentOp)).state,'cancelled');assert.equal(finished,terminalBefore+1);if(mode==='fresh-refused')assert.equal(await work,'CANCELLED');
    const next=env(e.data);next.d.failed=e.d.failed;const again=createManager(next.d);await again.ready;
    assert.equal((await again.list()).jobs[0].state,'cancelled');assert.equal((await again.list()).jobs[0].ready,false);assert.equal(next.stages,0);assert.equal(next.exports,0);await tracker.flush();assert.equal(finished,terminalBefore+1);
  });

  console.log('Prepared recovery regressions: '+recoveryPassed+' passed, '+recoveryFailed+' failed');

  // CLAUDE-COMBINED-48: receiving speed is a recent-window rate (about 2 s) with the producer's sample time, not a lifetime average.
  {
    let clock=1_000_000;const schedule=[];
    for(let i=0;i<20;i++)schedule.push([100,10_000]);   // steady: 100 kB/s for 2 s
    for(let i=0;i<6;i++)schedule.push([500,1_000]);     // sharply slower: 2 kB/s for 3 s
    schedule.push([1000,50_000]);                        // a burst after a pause
    const total=schedule.reduce((n,[,b])=>n+b,0);let step=0;
    const x=disk(async()=>({ok:true,status:200,headers:new Map([['content-length',String(total)]]),body:{getReader:()=>({read:async()=>{if(step>=schedule.length)return {done:true};const [dt,bytes]=schedule[step++];clock+=dt;return {done:false,value:new Uint8Array(bytes)};},cancel:async()=>{}})}}));
    const s=createStaging({...x.d,now:()=>clock}),seen=[];
    await s.stage({id:'job-rate48',source:'https://media.test/rate.bin'},async p=>{seen.push({...p,clockAt:clock});}).catch(()=>{});
    const receiving=seen.filter(p=>p.state==='receiving');
    assert(receiving.length>=10 && receiving.every(p=>Number.isFinite(p.speed) && p.speed>=0 && p.speedAt===p.clockAt),'rate48-producer: every receiving sample has a finite nonnegative rate and its own sample time');
    const steady=receiving.filter(p=>p.received<=200_000).pop(),slow=receiving.filter(p=>p.received<=206_000 && p.received>200_000).pop(),burst=receiving[receiving.length-1];
    assert(Math.abs(steady.speed-100_000)<=10_000,'rate48-steady: a steady stream measures about its real rate ('+steady.speed+')');
    assert(slow.speed<=6_000,'rate48-slower: two seconds after slowing down the rate follows the recent bytes, not the lifetime average ('+slow.speed+')');
    assert(burst.speed>slow.speed && burst.speed<=60_000,'rate48-burst: a burst after a pause raises the recent rate within bounds ('+burst.speed+')');
    const tail=seen.filter(p=>p.state!=='receiving');
    assert(tail.every(p=>p.speed===0 && p.speedAt===undefined),'rate48-validate: validation carries no acquisition speed');
    console.log('PASS rate48 producer: steady/slower/burst recent-window rates with sample time');
  }
  // UNIV152: ownsPreview is the thumbnail ownership predicate of list().jobs.some(...) without building every public job.
  {
    const old=async(m,id,op)=>(await m.list()).jobs.some(j=>j.id===id && j.op===op && ['ready','exporting','complete'].includes(j.state));
    const base={filename:'p.png',createdAt:1700000000000,total:png.length,mime:'image/png'};
    const stored={paused:true,jobs:[
      {...base,id:'job-complete',op:'op-complete',state:'complete',downloadId:51,source:'https://media.test/secret?token=SOURCE'},
      {...base,id:'job-exporting',op:'op-exporting',state:'exporting',prepared:true,downloadId:53,exportUrl:'blob:chrome-extension://test/job-exporting'},
      {...base,id:'job-dup',op:'op-dup-a',state:'failed',error:'NETWORK_FAILED'},
      {...base,id:'job-dup',op:'op-dup-b',state:'complete',downloadId:52},
      {...base,id:'job-failed',op:'op-failed',state:'failed',error:'NETWORK_FAILED'},
      {...base,id:'job-cancelled',op:'op-cancelled',state:'cancelled',error:'CANCELLED'},
      {...base,id:'job-queued',op:'op-queued',state:'queued',source:'https://media.test/queued'},
      {id:'job-imported',state:'complete',archived:true,filename:'old.png',createdAt:1700000000000,total:png.length},
      {...base,id:'job-null-op',op:null,state:'complete',downloadId:54}
    ]};
    const e=env(stored);e.d.search=async id=>({id,state:id===53?'in_progress':'complete'});
    const m=createManager(e.d);await m.ready;
    try {
    const ids=[...new Set([...stored.jobs.map(j=>j.id),'job-missing','job-Complete','']),undefined,null];
    const ops=[...new Set([...stored.jobs.map(j=>j.op),'op-foreign','op-Complete','op-exporting ','']),undefined];
    let trues=0,checked=0;
    for(const id of ids)for(const op of ops){
      const answer=await m.ownsPreview(id,op);assert.equal(typeof answer,'boolean','ownership is only a boolean');
      assert.equal(answer,await old(m,id,op),'ownsPreview matches the list predicate for '+String(id)+'/'+String(op));trues+=answer?1:0;checked++;
    }
    assert(trues>=3 && checked>100,'the matrix exercised allowed answers and many refusals');
    for(const [id,op,want] of [['job-complete','op-complete',true],['job-exporting','op-exporting',true],['job-dup','op-dup-b',true],['job-dup','op-dup-a',false],['job-failed','op-failed',false],['job-cancelled','op-cancelled',false],['job-queued','op-queued',false],['job-complete','op-exporting',false],['job-complete','op-foreign',false],['job-imported','op-imported',false],['job-imported',undefined,true],['job-null-op',null,true],['job-missing','op-complete',false]])
      assert.equal(await m.ownsPreview(id,op),want,'ownership '+id+'/'+op);
    // Legacy missing/null operations match the old predicate; the cache separately requires a nonempty string operation.
    await m.restoreHistory({format:'medialatch-history',version:1,jobs:[{id:'job-restored',filename:'restored.png',state:'complete',createdAt:1700000000000,total:png.length}]});
    const restored=(await m.list()).jobs.find(j=>j.id==='job-restored');
    assert.equal(await m.ownsPreview(restored.id,'op-original-file'),false);
    assert.equal(await m.ownsPreview(restored.id,restored.op),await old(m,restored.id,restored.op));
    assert.equal(restored.downloadId,null);assert.equal(restored.location,undefined);assert.equal(m.preview(restored.id,restored.op)?.mime,undefined,'imported membership grants no original file');
    // authority stays with the private job: the answer carries no source, file or receipt data
    assert.equal(JSON.stringify(await m.ownsPreview('job-complete','op-complete')),'true');
    assert.equal(Object.keys(m).some(k=>/^(?:getJob|jobFor|privateJob)/i.test(k)),false,'no private job getter is exposed');
    } finally {
      e.d.search=async id=>({id,state:'complete',fileSize:png.length,bytesReceived:png.length});
      await until(async()=>(await m.list()).jobs.find(j=>j.id==='job-exporting')?.state==='complete');
    }
  }
  // The same readiness and write barriers as list(): a gated first read, a failed first read and a queued mutation.
  {
    const png2=png.length;
    const e=env({paused:true,jobs:[{id:'job-gate',op:'op-gate',filename:'g.png',createdAt:1700000000000,total:png2,mime:'image/png',state:'complete',downloadId:61}]});
    const read=e.d.store.get;let openRead,failRead=true;const gate=new Promise(r=>openRead=r);
    e.d.store.get=async()=>{await gate;if(failRead){failRead=false;throw Error('STORAGE_FAILED');}return read();};
    const m=createManager(e.d);m.ready.catch(()=>{});
    let settled=0;const pending=m.ownsPreview('job-gate','op-gate').then(x=>{settled=1;return x;},x=>{settled=2;throw x;});
    pending.catch(()=>{});
    await wait();assert.equal(settled,0,'ownership waits for initialization');
    openRead();await assert.rejects(pending,/STORAGE_FAILED/);
    assert.equal(await m.ownsPreview('job-gate','op-gate'),true,'a failed first read does not poison later ownership answers');
    // a mutation queued before the question is committed (or rolled back) before it is answered
    const set=e.d.store.set;let openWrite;const writeGate=new Promise(r=>openWrite=r);let hold=true;
    e.d.store.set=async x=>{if(hold){await writeGate;}return set(x);};
    const removing=m.command('remove','job-gate');removing.catch(()=>{});
    await wait();
    let newDone=false,oldDone=false;const asked=m.ownsPreview('job-gate','op-gate').then(x=>{newDone=true;return x;}),legacy=old2(m).then(x=>{oldDone=true;return x;});
    function old2(mm){return mm.list().then(s=>s.jobs.some(j=>j.id==='job-gate' && j.op==='op-gate' && ['ready','exporting','complete'].includes(j.state)));}
    await wait();await wait();assert.equal(newDone,false,'ownership waits for the queued write');assert.equal(oldDone,false,'list waited as well');
    hold=false;openWrite();await removing;
    assert.deepEqual([await asked,await legacy],[false,false],'a removed job has no preview ownership once its removal commits');
    assert.equal(await m.ownsPreview('job-gate','op-gate'),false);
  }
  // A job is owned while it is only prepared ('ready'), and not while it is still receiving or queued.
  {
    const e=env({paused:false,jobs:[]});let openUrl,openStage;const urlGate=new Promise(r=>openUrl=r),stageGate=new Promise(r=>openStage=r);
    const stage=e.d.stage;e.d.stage=async(j,signal,p)=>{await stageGate;return stage(j,signal,p);};e.d.fileUrl=async id=>{await urlGate;return 'blob:chrome-extension://test/'+id;};
    const m=createManager(e.d);await m.ready;
    const queued=m.enqueue({url:'https://media.test/ready.png',filename:'ready.png'},{op:'op-ready'});queued.catch(()=>{});
    const job=async()=>(await m.list()).jobs.find(j=>j.op==='op-ready');
    await until(async()=>(await job())?.state==='receiving');
    const jid=(await job()).id;assert.equal(await m.ownsPreview(jid,'op-ready'),false,'a transfer in progress has no preview');
    openStage();await until(async()=>(await job())?.state==='ready');
    assert.equal(await m.ownsPreview(jid,'op-ready'),true,'a prepared file is owned');assert.equal(await m.ownsPreview(jid,'op-foreign'),false);
    openUrl();await until(async()=>['exporting','complete'].includes((await job())?.state));assert.equal(await m.ownsPreview(jid,'op-ready'),true);await queued.catch(()=>{});
  }
  console.log('PASS: production stream validation, byte identity, queue/export boundary, local retry, cancellation, journal failure, recovery and statistics');
})().catch(e=>{console.error(e);process.exitCode=1;});
