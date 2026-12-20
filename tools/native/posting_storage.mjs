// Disposable browser fixture: actual IndexedDB and OPFS; no account or Telegram request.
export async function postingStorageCases(){
  const results=[],ok=(v,n)=>{if(!v)throw Error(n);results.push(n);};
  await new Promise((resolve,reject)=>{const r=indexedDB.open('medialatch-posts',1);r.onupgradeneeded=()=>{const s=r.result.createObjectStore('drafts',{keyPath:'id'});s.put({id:'post-00000000-0000-4000-8000-000000000198',text:'legacy source'});};r.onsuccess=()=>{r.result.close();resolve();};r.onerror=()=>reject(r.error);});
  const store=MediaLatchPosts.database(indexedDB),id='post-00000000-0000-4000-8000-000000000198';
  ok((await store.get(id)).text==='legacy source','posting: schema upgrade preserves legacy drafts');
  await store.change(id,()=>({id,state:'draft',collecting:true,text:'local draft',source:'https://x.com/example/status/123',includeSource:true,channel:'-1001234567890',delivery:'document',items:[],revision:1,createdAt:1}));
  const dir=()=>navigator.storage.getDirectory(),staging=MediaLatchStaging.createStaging({directory:dir,fetch:(...a)=>fetch(...a),sniff:p=>p[0]===137&&p[1]===80?'image/png':'',malformed:()=>false,origin:location.origin,url:URL.createObjectURL,revoke:URL.revokeObjectURL});
  const engine=MediaLatchPosting.create({store,stage:j=>staging.stage(j,async()=>{}),stop:id=>staging.abort(id),remove:id=>staging.remove(id),verify:i=>staging.verify(i.id,i.size,i.mime)});
  const file=await engine.prepare(id,{filename:'site/photo.png',source:'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a3ioAAAAASUVORK5CYII=',expectedMime:'image/png'});
  const saved=await store.get(id);ok(saved.items.length===1&&saved.items[0].state==='ready'&&await staging.verify(file,saved.items[0].size,'image/png'),'posting: real staging writes verified bytes to OPFS and private draft metadata to IndexedDB');
  await store.change(id,p=>{p.captureIndex=0;return p});await engine.list([]);
  const recovered=await store.get(id);ok(!recovered.collecting&&recovered.captureIndex===undefined&&recovered.error==='POST_INTERRUPTED'&&MediaLatchPosts.selectedItems(recovered)[0]?.id===file&&await staging.verify(file,saved.items[0].size,'image/png'),'posting214: orphan capture recovery preserves numbered inclusion and real OPFS originals');
  await store.change(id,p=>{p.collecting=false;p.excludedItems=[file];return p});
  ok(MediaLatchPosts.selectedItems(await store.get(id)).length===0,'posting214: exclusion keeps the real staged OPFS bytes and draft item');
  const directory=await(await dir()).getDirectoryHandle('medialatch-downloads'),original=await(await directory.getFileHandle(file)).getFile();
  let replacement=await engine.reserve(id,{name:'translation.png',size:original.size,mime:'image/png',replace:file},(await store.get(id)).revision),handle=await directory.getFileHandle(replacement.upload.id,{create:true}),writer=await handle.createWritable();await writer.write(original);await writer.close();
  replacement=await engine.commit(id,replacement.upload.id);ok(replacement.items[0].name==='translation.png' && replacement.excludedItems[0]===replacement.items[0].id && await staging.verify(replacement.items[0].id,original.size,'image/png'),'posting214: local replacement validates real OPFS bytes and preserves exclusion under the new item id');
  const bad=await engine.reserve(id,{name:'fake.png',size:4,mime:'image/png',replace:replacement.items[0].id},replacement.revision);handle=await directory.getFileHandle(bad.upload.id,{create:true});writer=await handle.createWritable();await writer.write('HTML');await writer.close();let rejected=false;try{await engine.commit(id,bad.upload.id);}catch{rejected=true;}
  ok(rejected && (await store.get(id)).items[0].id===replacement.items[0].id,'posting: spoofed MIME cannot replace a verified original');
  await store.translator('-1001234567890','Private credit');
  let aborted=false;try{await store.change(id,p=>{p.text='must roll back';throw Error('POST_CHANGED')})}catch{aborted=true}
  ok(aborted&&(await store.get(id)).text==='local draft','posting: aborted draft mutation preserves existing description and file references');
  const canvas=new OffscreenCanvas(2,2);canvas.getContext('2d').fillRect(0,0,2,2);const png=await canvas.convertToBlob({type:'image/png'}),large=new Blob([png,new Uint8Array(10000000)],{type:'image/png'}),before=new Uint8Array(await large.arrayBuffer()),copy=await MediaLatchPostPhoto.optimize(large);
  ok(copy?.type==='image/jpeg'&&copy.size<=9500000&&new Uint8Array(await large.arrayBuffer()).every((b,i)=>b===before[i]),'posting212: real bitmap/canvas generates a disposable photo and leaves original bytes intact');
  let seq=900;const target={kind:'cloud',provider:'telegram',account:'123456789',issuer:'botapi:123456789',root:'-1001234567891',delivery:'media'},alarms=[];
  const options={store,now:()=>1800000000000,id:()=> '00000000-0000-4000-8000-'+String(++seq).padStart(12,'0'),status:async()=>({providers:[]}),target:async()=>target,alarms:{create:async(name,value)=>alarms.push(value.when),clear:async()=>{}},request:async()=>{throw Error('native scheduler must not send')}};
  const runtime=MediaLatchPostRuntime.create(options),draft=async()=>{const row=await runtime.begin();return runtime.save(row.id,{...MediaLatchPosts.edits(row),text:'Scheduled native fixture',channel:target.root,publishMode:'text'},row.revision)};
  const a=await draft(),b=await draft(),scheduled=await Promise.all([runtime.schedule(a.id,a.revision,'queue'),runtime.schedule(b.id,b.revision,'queue')]);
  ok(scheduled[0].scheduledAt!==scheduled[1].scheduledAt&&Math.abs(scheduled[0].scheduledAt-scheduled[1].scheduledAt)===7200000,'posting212: concurrent native IndexedDB scheduling reserves distinct two-hour slots');
  const capture={collecting:true,count:2,source:'https://x.com/home',capture:'native-proven-post-123:album'},prepared=await Promise.all(Array.from({length:6},()=>runtime.begin(capture)));
  ok(new Set(prepared.map(p=>p.id)).size===1&&prepared.filter(p=>!p.reused).length===1&&runtime.collecting.has(prepared[0].id),'posting226: native IndexedDB atomically reuses concurrent capture identity without duplicate drafts');
  await store.change(prepared[0].id,p=>{p.collecting=false;p.text='Keep my edits';p.state='uncertain';p.error='EXPORT_UNCERTAIN';p.maybe=true;p.revision++;return p;});
  const preserved=await store.get(prepared[0].id),restarted=MediaLatchPostRuntime.create({...options,status:async()=>{throw Error('offline status must not be needed')}}),reopened=await restarted.begin(capture);
  ok(reopened.id===preserved.id&&reopened.reused&&JSON.stringify(await store.get(preserved.id))===JSON.stringify(preserved)&&/^[a-f0-9]{64}$/.test(preserved.captureKey),'posting226: native restart/offline reuse retains edits and uncertain-send barrier with a private digest');
  await store.change(preserved.id,()=>null);runtime.collecting.delete(preserved.id);
  const namesBefore=[];for await(const name of directory.keys())namesBefore.push(name);
  const originals=MediaLatchThumbnails.originals(indexedDB),savedJobs=[0,1].map(i=>({id:'job-selected-native-'+i,op:'selected-native-'+i,state:'complete',filename:'selected-'+i+'.png',postUrl:''}));
  for(const j of savedJobs)await originals.put(j.id,j.op,png,'image/png');
  const savedChecks=savedJobs.map(j=>({id:j.id,previewOp:j.op,mime:'image/png',name:j.filename}));
  const importer=MediaLatchPosting.create({store,verify:i=>staging.verify(i.id,i.size,i.mime),remove:id=>staging.remove(id),
    original:c=>originals.get(c.id,c.previewOp),write:async(id,blob)=>{const w=await(await directory.getFileHandle(id,{create:true})).createWritable();try{await w.write(blob);await w.close();}catch(e){await w.abort().catch(()=>{});throw e;}}});
  const importing=MediaLatchPostRuntime.create({...options,request:async(action,m)=>{if(action==='STAGING_POST_FROM_SAVES'){await importer.fromSaves(m.id,m.files);return {success:true};}if(action==='STAGING_POST_REMOVE'){await importer.remove(m.id);return {success:true};}throw Error(action);}});
  const imported=await importing.fromSaves(savedJobs,savedChecks);
  ok(imported.items.length===2&&!imported.collecting&&imported.items.every((item,i)=>item.name===savedJobs[i].filename&&item.state==='ready'),'posting247: one draft imports retained originals in selected order using real IndexedDB and OPFS leases');
  for(const item of imported.items)ok(await staging.verify(item.id,png.size,'image/png'),'posting247: imported copy passes production OPFS byte/signature verification');
  ok((await originals.get(savedJobs[0].id,savedJobs[0].op)).size===png.size,'posting247: source original remains intact after copying');
  await importer.remove(imported.id);
  const partial=await importing.begin({collecting:true,count:savedJobs.length,capture:'saved:'+JSON.stringify(savedJobs.map(j=>[j.id,j.op]))});
  const reservedPartial=await importer.reserve(partial.id,{name:savedJobs[0].filename,size:png.size,mime:'image/png'},partial.revision,true);
  const partialWriter=await(await directory.getFileHandle(reservedPartial.upload.id,{create:true})).createWritable();await partialWriter.write(png);await partialWriter.close();await importer.commit(partial.id,reservedPartial.upload.id);
  await importer.list([]);const afterRestart=await store.get(partial.id);
  await importing.save(partial.id,MediaLatchPosts.edits({...afterRestart,text:'Saved recovery edit',savedImportComplete:true}),afterRestart.revision);
  let partialRefused=false;try{await importing.fromSaves(savedJobs,savedChecks);}catch(e){partialRefused=e.message==='POST_INTERRUPTED'&&e.draftId===partial.id;}
  ok(partialRefused&&(await store.get(partial.id)).items.length===1&&(await store.get(partial.id)).text==='Saved recovery edit','posting247: real persisted partial import stays interrupted after saving recovery edits; repeated selection cannot claim a complete album');
  await importer.remove(partial.id);await originals.remove(savedJobs[1].id,savedJobs[1].op);
  const count=(await store.all()).length;let refused=false;
  try{await importing.fromSaves(savedJobs,savedChecks);}catch(e){refused=e.failedIndex===1;}
  ok(refused&&(await store.all()).length===count,'posting247: missing second original rolls back the new private draft');
  const nativeNames=[];for await(const name of directory.keys())nativeNames.push(name);
  ok(JSON.stringify(nativeNames.sort())===JSON.stringify(namesBefore.sort()),'posting247: failed batch import leaves no OPFS upload copies');
  for(const j of savedJobs)await originals.remove(j.id,j.op);
  globalThis.__postingFile=file;return results;
}
export async function postingStorageReadback(){
  const store=MediaLatchPosts.database(indexedDB),rows=await store.all(),scheduled=rows.filter(p=>p.state==='scheduled');
  if(scheduled.length!==2||scheduled.some(p=>!Number.isSafeInteger(p.scheduledAt)||p.scheduleTarget?.account!=='123456789'))throw Error('posting212 reload lost scheduled time or account binding');
  for(const p of scheduled)await store.change(p.id,()=>null);
  const p=rows.find(p=>p.id==='post-00000000-0000-4000-8000-000000000198'),dir=await(await navigator.storage.getDirectory()).getDirectoryHandle('medialatch-downloads'),file=await(await dir.getFileHandle(p.items[0].id)).getFile();
  if(p.text!=='local draft'||p.collecting||p.items[0].state!=='ready'||file.size!==p.items[0].size || MediaLatchPosts.selectedItems(p).length!==0 || await store.translator('-1001234567890')!=='Private credit')throw Error('posting reload lost private draft, selection, credit or bytes');
  const engine=MediaLatchPosting.create({store,remove:id=>dir.removeEntry(id)});await engine.remove(p.id);
  let gone=false;try{await dir.getFileHandle(p.items[0].id)}catch(e){gone=e.name==='NotFoundError'}
  if(!gone||(await store.all()).length)throw Error('posting removal leaked draft or bytes');
  return 'posting212: reload preserves scheduled account/times plus draft and OPFS bytes; explicit deletion removes records/bytes without a network call';
}
