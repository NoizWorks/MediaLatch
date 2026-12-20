'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
require('../lib/feedback');require('../lib/posting_store');require('../lib/posting');require('../worker/posting');
const idb=require('./helpers/idb.cjs');
const uuid=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const jobs=n=>Array.from({length:n},(_,i)=>({id:'job-'+uuid(i+1),op:'operation-'+i,state:'complete',postUrl:'https://x.com/artist/status/123',filename:'photo-'+i+'.png',mime:'image/png'}));
const checks=rows=>rows.map(j=>({id:j.id,op:j.op,previewOp:j.op,directory:false,mime:j.mime,name:j.filename}));
function rig(){
 const db=MediaLatchPosts.database(idb()),files=new Map(),originals=new Map(),calls=[];let seq=100,queue=Promise.resolve(),bad='',writes=0,failCleanup=false,block,originalReads=0;
 const serial=fn=>{const p=queue.then(fn);queue=p.catch(()=>{});return p;};
 const store={change:(...a)=>serial(()=>db.change(...a)),get:id=>serial(()=>db.get(id)),all:()=>serial(()=>db.all()),channelDefaults:(...a)=>serial(()=>db.channelDefaults(...a))};
 const engine=MediaLatchPosting.create({store,id:()=>uuid(++seq),
  original:async c=>{originalReads++;if(block)await block;if(bad==='directory')throw Error('DIRECTORY_ACCESS_REQUIRED');if(bad==='unverified')throw Error('POST_ORIGINAL_UNVERIFIED');if(c.id===bad)return null;return originals.get(c.id);},
  inspectOriginal:async c=>{if(bad==='directory')throw Error('DIRECTORY_ACCESS_REQUIRED');if(bad==='unverified')throw Error('POST_ORIGINAL_UNVERIFIED');if(c.id===bad)return null;return originals.get(c.id);},
  write:async(id,blob)=>{files.set(id,blob);if(bad==='quota-write')throw Object.assign(Error('disk full'),{name:'QuotaExceededError'});if(++writes===2 && bad==='write')throw Error('STORAGE_FAILED');},
  verify:async i=>i.id!==bad && files.get(i.id)?.size===i.size && (await files.get(i.id).text()).startsWith('PNG'),
  remove:async id=>{if(failCleanup)throw Error('STORAGE_FAILED');files.delete(id);},
 });
 const dependencies={store,id:()=>uuid(++seq),status:async()=>({providers:[]}),request:async(action,m)=>{
  calls.push(action);
  if(action==='STAGING_POST_FROM_SAVES'){await engine.fromSaves(m.id,m.files);return {success:true};}
  if(action==='STAGING_POST_APPEND_SAVES')return {success:true,draft:await engine.appendSaves(m.id,m.revision,m.files,m.credit)};
  if(action==='STAGING_POST_SAVED_ELIGIBLE')return {success:true,files:await engine.savedEligible(m.files)};
  if(action==='STAGING_POST_REMOVE'){await engine.remove(m.id);return {success:true};}
  throw Error(action);
 }};
 const runtime=MediaLatchPostRuntime.create(dependencies);
 return {store,engine,runtime,dependencies,files,originals,calls,get originalReads(){return originalReads;},put(rows){for(const j of rows)originals.set(j.id,new Blob(['PNG '+j.id],{type:j.mime}));},set bad(v){bad=v;},set failCleanup(v){failCleanup=v;},set block(v){block=v;}};
}
const deadline=setTimeout(()=>{console.error('FAIL selected draft test did not finish');process.exitCode=1;},10000);
(async()=>{
 {
  const r=rig(),rows=jobs(1);r.put(rows);const draft=await r.runtime.begin(),selected=checks(rows).map(c=>({...c,size:r.originals.get(c.id).size+1}));
  assert.equal((await r.runtime.savedEligible(selected))[0].unverified,true,'metadata size mismatch is visible without reading original bytes');
  assert.equal(r.originalReads,0);
  await assert.rejects(r.runtime.appendSaves(draft.id,draft.revision,rows,selected),/POST_ORIGINAL_UNVERIFIED/);
  assert.equal((await r.store.get(draft.id)).items.length,0,'a changed-size selected original never reaches a draft');
 }
 {
  const r=rig(),rows=jobs(1);r.put(rows);
  const draft=await r.runtime.begin(),change=r.store.change,all=r.store.all;
  let reserved,resumeImport,read,resumeList;
  const atReserve=new Promise(resolve=>{reserved=resolve}),finishImport=new Promise(resolve=>{resumeImport=resolve;});
  const atSnapshot=new Promise(resolve=>{read=resolve}),finishList=new Promise(resolve=>{resumeList=resolve;});
  r.store.change=async(...args)=>{const row=await change(...args);if(row?.append){reserved();await finishImport;}return row;};
  const pending=r.runtime.appendSaves(draft.id,draft.revision,rows,checks(rows));
  await atReserve;
  r.store.all=async()=>{const snapshot=await all();r.store.all=all;read();await finishList;return snapshot;};
  const listing=r.engine.list();
  try{
   await atSnapshot;resumeImport();
   const committed=await pending;resumeList();
   assert.deepEqual((await listing).find(p=>p.id===draft.id),committed);
   assert.equal(await r.files.get(committed.items[0].id)?.text(),await r.originals.get(rows[0].id).text());
  }finally{resumeImport();resumeList();await Promise.allSettled([pending,listing]);}
 }
 console.log('PASS append: list with a stale pending manifest preserves committed references and bytes');
 {
  const r=rig(),rows=jobs(10);r.put(rows);
  const p=await r.runtime.fromSaves(rows.slice(0,1),checks(rows.slice(0,1)));
  const draft=await r.store.change(p.id,row=>({...row,text:'Existing caption',author:'Existing credit',revision:row.revision+1}));
  const next=rows.slice(1,3);
  await assert.rejects(r.runtime.appendSaves(p.id,p.revision,next,checks(next)),/POST_CHANGED/);
  await assert.rejects(r.runtime.appendSaves(p.id,draft.revision,rows,checks(rows)),/POST_LIMIT/);
  r.bad=next[1].id;
  assert.deepEqual((await r.runtime.savedEligible(checks(next))).map(j=>j.id),[next[0].id]);
  const reads=r.originalReads;
  await r.runtime.savedEligible(checks(rows));
  assert.equal(r.originalReads,reads,'listing retained saves never reads or hashes original bytes');
  await assert.rejects(r.runtime.appendSaves(p.id,draft.revision,next,checks(next)),/POST_FILE_INVALID/);
  assert(r.originalReads>reads,'selected attachment still uses verified original retrieval');
  r.bad='write';r.failCleanup=true;
  await assert.rejects(r.runtime.appendSaves(p.id,draft.revision,next,checks(next)),/STORAGE_FAILED/);
  const interrupted=await r.store.get(p.id);
  assert.equal(interrupted.append.length,2);assert.equal(interrupted.revision,draft.revision);assert.deepEqual(interrupted.items,draft.items);
  r.failCleanup=false;r.bad='';
  await r.engine.list();await r.engine.list();
  assert.deepEqual(await r.store.get(p.id),draft);assert.equal(r.files.size,1);
  const result=await r.runtime.appendSaves(p.id,draft.revision,next,checks(next));
  assert.equal(result.id,draft.id);assert.equal(result.revision,draft.revision+1);
  assert.deepEqual(result.items.map(i=>i.name),rows.slice(0,3).map(j=>j.filename));
  assert.deepEqual(result.items.map(i=>i.savedRef),rows.slice(0,3).map(j=>({jobId:j.id,op:j.op})));
  assert.equal(result.text,draft.text);assert.equal(result.author,draft.author);assert.equal(result.channel,draft.channel);
  assert.equal(r.files.size,3);assert.equal(r.originals.size,10);
 }
 console.log('PASS append saved originals: stale revision, item cap, missing bytes, durable cleanup, ordered commit and preserved draft');
 for(const n of [1,2,10]){
  const r=rig(),rows=jobs(n).reverse();r.put(rows);
  const p=await r.runtime.fromSaves(rows,checks(rows));
  assert.equal((await r.store.all()).length,1);assert.equal(p.items.length,n);assert.equal(p.collecting,false);assert.equal(p.error,'');
  assert.deepEqual(p.items.map(i=>i.name),rows.map(j=>j.filename));assert(p.items.every(i=>i.state==='ready'));
  for(let i=0;i<n;i++)assert.equal(await r.files.get(p.items[i].id).text(),await r.originals.get(rows[i].id).text());
  assert.equal(r.originals.size,n);assert.deepEqual(r.calls,['STAGING_POST_FROM_SAVES']);
  await r.store.change(p.id,x=>({...x,text:'Keep my caption',revision:x.revision+1}));
  const reopened=await r.runtime.fromSaves(rows,checks(rows));assert.equal(reopened.id,p.id);assert.equal(reopened.text,'Keep my caption');assert.equal(r.files.size,n);
  const restarted=MediaLatchPostRuntime.create(r.dependencies);assert.equal((await restarted.fromSaves(rows,checks(rows))).id,p.id);
 }
 console.log('PASS selected saves: 1/2/10 originals form one ordered draft; no fetch/send, intact originals, edited draft/restart reuse');
 {
  const r=rig(),rows=jobs(2);r.put(rows);let release;r.block=new Promise(a=>release=a);
  const first=r.runtime.fromSaves(rows,checks(rows)),second=r.runtime.fromSaves(rows,checks(rows));assert.equal(first,second);
  await new Promise(a=>setTimeout(a,10));const [p]=await r.store.all();assert(p.collecting);
  await assert.rejects(r.runtime.save(p.id,MediaLatchPosts.edits(p),p.revision),/POST_CHANGED/);
  await assert.rejects(r.engine.remove(p.id),/POST_BUSY/);
  await r.engine.list([]);assert.equal((await r.store.get(p.id)).collecting,true,'worker restart reads cannot interrupt a live offscreen import');
  await assert.rejects(MediaLatchPostRuntime.create(r.dependencies).fromSaves(rows,checks(rows)),e=>e.message==='POST_BUSY'&&e.draftId===p.id);
  release();assert.equal((await first).id,(await second).id);assert.equal((await r.store.all()).length,1);assert.equal(r.files.size,2);
 }
 console.log('PASS selected saves: concurrent clicks share an import; editing/deletion/recovery cannot race its upload leases');
 {
  const r=rig(),rows=jobs(2);r.put(rows);
  const started=await r.runtime.begin({collecting:true,count:rows.length,capture:'saved:'+JSON.stringify(rows.map(j=>[j.id,j.op]))});
  // Persisted mid-import snapshot: one committed file survived an offscreen/worker restart.
  const fileId='job-post-'+uuid(900);r.files.set(fileId,r.originals.get(rows[0].id));
  await r.store.change(started.id,p=>({...p,items:[{id:fileId,name:rows[0].filename,size:r.files.get(fileId).size,mime:'image/png',state:'ready',index:0}],revision:p.revision+1}));
  await r.engine.list([]);const interrupted=await r.store.get(started.id);assert.equal(interrupted.error,'POST_INTERRUPTED');
  const restarted=MediaLatchPostRuntime.create(r.dependencies);
  await restarted.save(started.id,MediaLatchPosts.edits({...interrupted,text:'Keep this recovery edit',savedImportComplete:true}),interrupted.revision);
  assert.equal((await r.store.get(started.id)).error,'');
  await assert.rejects(restarted.fromSaves(rows,checks(rows)),e=>e.message==='POST_INTERRUPTED'&&e.draftId===started.id);
  assert.equal((await r.store.get(started.id)).items.length,1);assert.equal(r.files.size,1);
 }
 {
  const r=rig(),rows=jobs(2);r.put(rows);const p=await r.runtime.fromSaves(rows,checks(rows));
  await r.store.change(p.id,x=>({...x,items:x.items.slice(0,1),text:'Intentionally edited album',revision:x.revision+1}));
  const reopened=await MediaLatchPostRuntime.create(r.dependencies).fromSaves(rows,checks(rows));
  assert.equal(reopened.id,p.id);assert.equal(reopened.items.length,1);assert.equal(reopened.text,'Intentionally edited album');
 }
 console.log('PASS selected saves: saved recovery edits cannot promote an interrupted album; completed imports retain intentional edits');
 for(const failure of ['missing','write','signature','quota']){
  const r=rig(),rows=jobs(2);r.put(rows);
  if(failure==='missing')r.bad=rows[1].id;
  if(failure==='write')r.bad='write';
  if(failure==='signature')r.originals.set(rows[1].id,new Blob(['HTML'],{type:'image/png'}));
  if(failure==='quota')r.originals.set(rows[1].id,new Blob([new Uint8Array(50000001)],{type:'image/png'}));
  await assert.rejects(r.runtime.fromSaves(rows,checks(rows)),e=>e.failedIndex===1);
  assert.equal((await r.store.all()).length,0);assert.equal(r.files.size,0);assert.equal(r.originals.size,2);assert.equal(r.runtime.collecting.size,0);
 }
 console.log('PASS selected saves: second-file missing/write/signature/size failures roll back the entire draft and staged copies');
 {
  const r=rig(),rows=jobs(2);r.put(rows);const id='post-'+uuid(90),old={id,state:'draft',items:[{id:'job-post-'+uuid(91),state:'ready',size:MediaLatchPosts.BYTES-r.originals.get(rows[0].id).size}],revision:1};
  await r.store.change(id,()=>old);
  await assert.rejects(r.runtime.fromSaves(rows,checks(rows)),e=>e.message==='POST_LIMIT'&&e.failedIndex===1);
  assert.deepEqual(await r.store.all(),[old]);assert.equal(r.files.size,0);assert.equal(r.originals.size,2);
 }
 console.log('PASS selected saves: global draft-byte quota rolls back the new album without touching another draft');
 {
  const r=rig(),rows=jobs(2);r.put(rows);r.bad=rows[1].id;r.failCleanup=true;
  await assert.rejects(r.runtime.fromSaves(rows,checks(rows)),e=>/^post-/.test(e.draftId));
  const [p]=await r.store.all();assert.equal(p.state,'deleting');assert.equal(p.error,'POST_INTERRUPTED');assert.equal(p.collecting,false);assert.equal(p.items.length,1);assert(r.files.has(p.items[0].id));
  await assert.rejects(r.runtime.fromSaves(rows,checks(rows)),e=>e.message==='POST_FAILED'&&e.draftId===p.id);
  r.failCleanup=false;await r.engine.remove(p.id);assert.equal((await r.store.all()).length,0);assert.equal(r.files.size,0);
 }
 {
  const r=rig(),rows=jobs(2);rows[1].postUrl='https://reddit.com/r/art/comments/abc';r.put(rows);
  const p=await r.runtime.fromSaves(rows,checks(rows));assert.equal(p.source,'');assert.equal(p.author,'');
 }
 console.log('PASS selected saves: failed cleanup stays referenced and recoverable; mixed posts do not claim one artist/source');
 {
  const r=rig(),rows=jobs(2);rows.forEach(j=>Object.assign(j,{site:'reddit',postUrl:'https://www.reddit.com/r/art/comments/abc/post/',author:{name:'artist-name'}}));r.put(rows);
  const single=await r.runtime.fromSave(rows[0]),album=await r.runtime.fromSaves(rows,checks(rows));
  assert.equal(album.author,single.author);assert.equal(album.author,'artist-name');assert.equal(album.creditMode,single.creditMode);assert.equal(album.creditMode,'linked_author');
  assert.equal(MediaLatchPosts.caption(album),MediaLatchPosts.caption(single));
 }
 console.log('PASS selected saves: same-source albums preserve the single-save author fallback and caption credit');
 for(const directory of [false,true]){
  const r=rig(),rows=jobs(2),reads=[];r.put(rows);let failWrite=false,aborts=0;
  const dir={getFileHandle:async id=>({getFile:async()=>r.files.get(id),createWritable:async()=>({write:async blob=>{r.files.set(id,blob);if(failWrite)throw Error('STORAGE_FAILED');},close:async()=>{},abort:async()=>{aborts++;}})})};
  const original=async(id,op)=>{reads.push([id,op]);assert.equal(op,rows.find(j=>j.id===id)?.op);return r.originals.get(id);};
  const env={crypto,MediaLatchPosts:{...MediaLatchPosts,database:()=>r.store},MediaLatchPosting,MediaLatchCloudHttp:{createHttp:()=>({})},indexedDB:{},
   telegramAccountPublish:()=>{throw Error('import must never publish');},
   MediaLatchThumbnails:{originals:()=>({get:original})},getDirectoryExporter:()=>({preview:(id,op)=>original(id.slice(5),op)}),
   navigator:{storage:{getDirectory:async()=>({getDirectoryHandle:async name=>{assert.equal(name,'medialatch-downloads');return dir;}})}},
   getStaging:()=>({verify:async(id,size,mime)=>r.files.get(id)?.size===size&&r.files.get(id)?.type===mime&&(await r.files.get(id).text()).startsWith('PNG'),remove:async id=>r.files.delete(id)}),
   fetch:()=>{throw Error('import must never fetch');},chrome:{runtime:{sendMessage:()=>{throw Error('import must not request a credential');}}},MediaLatchPostPhoto:{}};
  vm.createContext(env);vm.runInContext(fs.readFileSync(require.resolve('../offscreen.js'),'utf8').slice(fs.readFileSync(require.resolve('../offscreen.js'),'utf8').indexOf('let postingEngine;')),env);
  const engine=env.getPosting(),runtime=MediaLatchPostRuntime.create({...r.dependencies,request:async(action,m)=>{if(action==='STAGING_POST_FROM_SAVES'){await engine.fromSaves(m.id,m.files);return {success:true};}if(action==='STAGING_POST_REMOVE'){await engine.remove(m.id);return {success:true};}throw Error(action);}});
  const refs=checks(rows).map(c=>({...c,directory})),p=await runtime.fromSaves(rows,refs);
  assert.deepEqual(reads,rows.map(j=>[j.id,j.op]));assert.equal(p.items.length,2);assert.equal(r.files.size,2);assert.equal(r.originals.size,2);
  await engine.remove(p.id);failWrite=true;
  await assert.rejects(runtime.fromSaves(rows,refs),/STORAGE_FAILED/);assert.equal(aborts,1);assert.equal((await r.store.all()).length,0);assert.equal(r.files.size,0);
 }
 console.log('PASS real offscreen adapter: retained cache and granted-directory originals use exact operation refs; OPFS write failure aborts and rolls back');
 {
  const commands=fs.readFileSync(require.resolve('../worker/posting_commands.js'),'utf8'),r=rig(),rows=jobs(2),tabs=[],listeners=[];r.put(rows);
  const chrome={runtime:{id:'test',getURL:p=>'chrome-extension://test/'+p,onMessage:{addListener:fn=>listeners.push(fn)}},tabs:{query:async()=>tabs,create:async t=>{tabs.push({id:tabs.length+1,...t});},update:async()=>{}}};
  const env={chrome,posts:r.runtime,postingStore:r.store,FeedbackLib:ImageSaverFeedback,feedbackTracker:{get:async()=>null},downloadManagerSnapshot:async()=>({jobs:rows}),downloadManager:{retainedOriginals:async(mimes,limit,refs,skip=0)=>rows.filter(j=>j.state==='complete'&&!j.archived&&mimes.has(j.mime)&&(!refs||refs.get(j.id)===j.op)).slice(skip,skip+limit).map(j=>({...j,verifiedMime:j.mime,previewOp:j.op})),preview:(id,op)=>{const j=rows.find(j=>j.id===id&&j.op===op);return j?{mime:j.mime,directory:false}:null;},previewOperation:(id,op)=>op},MediaLatchPosts};
  vm.createContext(env);vm.runInContext(commands,env);
  const send=(m,sender={id:'test',url:chrome.runtime.getURL('popup/popup.html')})=>new Promise(resolve=>listeners[0](m,sender,resolve));
  const request=files=>({action:'POSTS_FROM_SAVES',files});
  for(const count of [0,11])assert.equal((await send(request(checks(jobs(count))))).error,'POST_LIMIT');
  assert.equal((await send(request([checks(rows)[0],checks(rows)[0]]))).error,'POST_INVALID');
  const invalidOp=checks(rows);invalidOp[1].op=null;
  const invalidAnswer=await send(request(invalidOp));assert.equal(invalidAnswer.error,'POST_INVALID');assert.equal(invalidAnswer.failedIds[0],rows[1].id);
  for(const sender of [{id:'foreign',url:chrome.runtime.getURL('popup/popup.html')},{id:'test',url:'https://x.com/'},{id:'test',url:chrome.runtime.getURL('popup/preview.html')},{id:'test',url:chrome.runtime.getURL('popup/quick.html')}])assert.equal((await send(request(checks(rows)),sender)).error,'FORBIDDEN');
  for(const mutation of [j=>j.state='failed',j=>j.archived=true,j=>j.op='replaced']){
   const before={...rows[1]},input=checks(rows);mutation(rows[1]);const answer=await send(request(input));assert.equal(answer.success,false);assert.equal(answer.failedIds[0],rows[1].id);Object.assign(rows[1],before);delete rows[1].archived;
  }
  assert.equal((await r.store.all()).length,0,'invalid admission must not allocate a draft');
  rows.push(...jobs(30).slice(2));
  for(const j of rows)r.put([j]);
  const bounded=await send({action:'POSTS_SAVED_ELIGIBLE'});
  assert.equal(bounded.files.length,24);assert.equal(bounded.next,24);
  const second=await send({action:'POSTS_SAVED_ELIGIBLE',offset:bounded.next});assert.equal(second.files.length,6);assert.equal(second.next,null);
  assert.equal((await send({action:'POSTS_SAVED_ELIGIBLE',offset:-1})).error,'POST_INVALID');
  rows.splice(2);
  r.bad='unverified';
  const unverified=await send({action:'POSTS_SAVED_ELIGIBLE'});
  assert(unverified.files.every(f=>f.unverified));
  r.bad='';
  for(const [fault,code] of [['directory','DIRECTORY_ACCESS_REQUIRED'],['unverified','POST_ORIGINAL_UNVERIFIED'],['quota-write','STORAGE_QUOTA']]){
   r.bad=fault;const answer=await send(request(checks(rows)));assert.equal(answer.error,code);assert.equal(answer.failedIds[0],rows[0].id);assert.equal((await r.store.all()).length,0);assert.equal(r.files.size,0);
  }r.bad='';
  const {draftFromSaves}=await import('../ui/src/core/posts.js');chrome.runtime.sendMessage=send;
  const p=await draftFromSaves(chrome,rows);assert.equal(p.items.length,2);assert.equal(tabs.length,1);
  await Promise.all([draftFromSaves(chrome,rows),draftFromSaves(chrome,rows)]);assert.equal(tabs.length,1);assert.equal((await r.store.all()).length,1);
  const count={action:'POSTS_COUNT'},quick={id:'test',url:chrome.runtime.getURL('popup/quick.html')};
  const published=await r.runtime.begin({source:'https://x.com/artist/status/456'});
  await r.store.change(published.id,d=>({...d,state:'published',items:[{...p.items[0],savedRef:{jobId:'job-published',op:'published'}}]}));
  await r.store.change(p.id,d=>({...d,text:'private caption',items:[...d.items,{id:'private-file',state:'failed',savedRef:{jobId:'job-failed',op:'failed'}}]}));
  assert.deepEqual(JSON.parse(JSON.stringify(await send(count,quick))),{success:true,count:1,sources:[p.source],attachments:rows.map(j=>({jobId:j.id,op:j.op}))});
  assert.deepEqual(JSON.parse(JSON.stringify(await send(count))),{success:true,count:1});
  for(const sender of [{...quick,id:'foreign'},{...quick,url:'https://x.com/'},{...quick,url:chrome.runtime.getURL('popup/preview.html')}])assert.equal((await send(count,sender)).success,false);
  await assert.rejects(draftFromSaves({runtime:{sendMessage:async()=>({success:false,error:'POST_FILE_INVALID',failedIds:['job-a']})}},rows),e=>e.failedIds[0]==='job-a');
  await assert.rejects(draftFromSaves({runtime:{sendMessage:async m=>m.action==='POSTS_FROM_SAVES'?{success:true,draft:p}:{success:false}}},rows),e=>e.message==='POST_EDITOR_UNAVAILABLE'&&e.draftId===p.id);
 }
 console.log('PASS real worker/UI route: 0/11/duplicate/foreign/embedded/failed/archived/changed-op inputs refuse; one editor, selection refs only');
})().catch(e=>{console.error(e);process.exitCode=1}).finally(()=>clearTimeout(deadline));
