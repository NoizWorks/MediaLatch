const assert=require('node:assert/strict');
require('../lib/thumbnails.js');require('../offscreen/thumbnails.js');
const {create,valid}=MediaLatchThumbnails;
const webp='data:image/webp;base64,'+Buffer.from('RIFF1234WEBPsample').toString('base64');
async function main(){
  assert(valid(webp));for(const x of ['data:image/svg+xml;base64,aaaa','https://host/preview.webp',webp+'!',webp+'A'.repeat(22000),null])assert(!valid(x));
  let n=0,owners=0,changed=0;const rows=new Map(),live=new Map([['job-a','op-a'],['job-b','op-b']]);
  const store={get:async id=>rows.get(id),put:async row=>rows.set(row.id,row),remove:async id=>rows.delete(id),prune:async jobs=>{for(const [id,row] of rows)if(!jobs.some(j=>j.id===id && j.op===row.op))rows.delete(id);}};
  const d={store,id:()=>String(++n),acquire:()=>{owners++;return n;},release:()=>{owners--;},belongs:async(id,op)=>live.get(id)===op,changed:()=>{changed++;}};
  const p=create(d),token=p.begin('job-a','op-a');assert.equal(owners,1);
  await p.finish('foreign',webp);assert.equal(changed,0);await p.finish(token,webp);assert.equal(owners,0);assert.equal(await p.get('job-a','op-a'),webp);assert.equal(await p.get('job-a','other'),null);
  assert.equal(await p.get('job-a','op-a',true),null,'legacy small preview is not mistaken for gallery quality');
  const high=webp.slice(0,-1)+'A'.repeat(30000)+'=';
  assert(!valid(high)&&valid(high,true),'gallery payload has its own bounded size');
  const highToken=p.begin('job-a','op-a');await p.finish(highToken,webp,high);
  assert.equal(await p.get('job-a','op-a'),webp,'compact readers keep the small payload');assert.equal(await p.get('job-a','op-a',true),high);assert.equal(await p.get('job-a','foreign',true),null);
  const decoderCalls=[],encoded=[];let encode=q=>q>.8?high:webp;
  const painted=MediaLatchThumbnailDecoder.create({document:{createElement(tag){if(tag==='canvas'){const c={width:0,height:0,getContext:()=>({drawImage(){decoderCalls.push([c.width,c.height])}}),toDataURL:(mime,q)=>{encoded.push(q);return encode(q)}};return c;}const image={naturalWidth:1200,naturalHeight:800,removeAttribute(){}};Object.defineProperty(image,'src',{set:()=>queueMicrotask(()=>image.onload())});return image;}},URL:{createObjectURL:()=> 'blob:own',revokeObjectURL(){}}});
  assert.deepEqual(await painted.render(new Blob(['validated']),'image/png',true),{data:webp,large:high});assert.deepEqual(decoderCalls,[[640,427],[128,85]]);assert.deepEqual(encoded,[.86,.65]);
  const oversized=high+'A'.repeat(180000);encoded.length=0;encode=q=>q>.8?oversized:q===.65?webp:high;
  assert.deepEqual(await painted.render(new Blob(['validated']),'image/png',true),{data:webp,large:high});assert.deepEqual(encoded,[.86,.74,.65]);
  encoded.length=0;encode=q=>q===.65?webp:oversized;
  assert.deepEqual(await painted.render(new Blob(['validated']),'image/png',true),{data:webp,large:null});assert.deepEqual(encoded,[.86,.74,.6,.65],'oversized gallery falls back to compact without disrupting export');
  {
    const idb=require('./helpers/idb.cjs')(),db=MediaLatchThumbnails.database(idb),big=webp.slice(0,-1)+'A'.repeat(170000)+'=';
    assert(valid(big,true));
    await db.get('seed');
    const native=await new Promise(resolve=>{const q=idb.open('medialatch-thumbnails',1);q.onsuccess=()=>resolve(q.result)});
    // Seed a pre-existing over-budget cache in one transaction; the next production insert must bound both renditions.
    await new Promise(resolve=>{const t=native.transaction('previews','readwrite');t.oncomplete=resolve;const s=t.objectStore('previews');for(let i=0;i<205;i++)s.put({id:'job-budget-'+i,op:'budget',createdAt:i,data:webp,large:big})});
    await db.put({id:'job-budget-new',op:'budget',createdAt:1000,data:webp,large:big});
    const info=await db.stats();assert.equal(info.count,Math.floor(MediaLatchThumbnails.MAX_BYTES/(webp.length+big.length)));assert(info.bytes<=MediaLatchThumbnails.MAX_BYTES);
    assert.equal(await db.get('job-budget-0'),undefined);assert.equal((await db.get('job-budget-new')).large,big);
    await db.clear();await db.put({id:'job-invalid-large',op:'owned',createdAt:1,data:webp,large:'https://host/not-private'});await db.prune([{id:'job-invalid-large',op:'owned'}]);
    assert.equal((await db.get('job-invalid-large')).data,webp);assert.equal((await db.get('job-invalid-large')).large,undefined);
    console.log('PASS previews: aggregate small+gallery byte budget evicts oldest rows and invalid optional renditions preserve compact previews');
  }
  const old=p.begin('job-a','op-a'),fresh=p.begin('job-a','op-next');live.set('job-a','op-next');
  await p.finish(old,webp);assert.equal(rows.get('job-a').op,'op-a');await p.finish(fresh,webp);assert.equal(rows.get('job-a').op,'op-next');
  const late=p.begin('job-b','op-b');live.delete('job-b');await p.forget('job-b');await p.finish(late,webp);assert(!rows.has('job-b'));assert.equal(owners,0);
  const invalid=p.begin('job-a','op-next');await p.finish(invalid,'data:image/png;base64,no');assert.equal(owners,0);
  const reopened=create(d);assert.equal(await reopened.get('job-a','op-next'),webp);await reopened.prune([]);assert.equal(rows.size,0);
  // Deletion is serialized after an in-flight cache write, so a late result cannot repopulate it.
  let unblock,entered=false;const normalPut=store.put;store.put=async row=>{entered=true;await new Promise(r=>{unblock=r;});return normalPut(row);};
  const race=p.begin('job-a','op-next'),writing=p.finish(race,webp);while(!entered)await new Promise(r=>setTimeout(r,0));
  live.delete('job-a');const deleting=p.forget('job-a');unblock();await Promise.all([writing,deleting]);assert(!rows.has('job-a'));assert.equal(owners,0);
  // Decode exceptions settle locally and never reject into export.
  const decoder=MediaLatchThumbnailDecoder.create({document:{createElement(){throw Error('decoder unavailable');}},URL:{}});
  assert.equal(await decoder.render(new Blob(['x']),'video/mp4'),null);assert.equal(await decoder.render(new Blob(['x']),'text/html'),null);
  // Actual decoder concurrency is bounded; timeout detaches sources and releases slots.
  let created=0,revoked=0,cleared=0;
  const stalled=MediaLatchThumbnailDecoder.create({document:{createElement(){created++;return {removeAttribute(){cleared++;},pause(){},load(){}};}},URL:{createObjectURL:()=> 'blob:decoder-'+created,revokeObjectURL:()=>{revoked++;}}});
  const one=stalled.render(new Blob(['x']),'image/png'),two=stalled.render(new Blob(['x']),'video/mp4');
  assert.equal(await stalled.render(new Blob(['x']),'image/png'),null);assert.equal(created,2);
  assert.deepEqual(await Promise.all([one,two]),[null,null]);assert.equal(revoked,2);assert.equal(cleared,2);
  // Exercise the actual staging File hook with independent URLs and immediate deletion.
  require('../lib/media_sources.js');require('../offscreen/staging.js');
  const file=new Blob(['validated']),files=new Map([['job-a',file]]);let captured,reused=0;
  const dir={getDirectoryHandle:async()=>dir,getFileHandle:async id=>({getFile:async()=>files.get(id)}),removeEntry:async id=>files.delete(id)};
  const s=MediaLatchStaging.createStaging({directory:async()=>dir,url:()=>{reused++;return 'blob:export';},revoke:()=>{}});
  assert.equal(await s.fileUrl('job-a','image/png',f=>{captured=f;return new Promise(()=>{});}), 'blob:export');
  assert.equal(captured,file);await s.fileUrl('job-a','image/png',()=>{throw Error('preview refused');});assert.equal(reused,1);
  await s.remove('job-a');assert.equal(await captured.text(),'validated');
  const fs=require('node:fs'),vm=require('node:vm'),source=fs.readFileSync('worker/download_jobs.js','utf8').replace(/\r\n/g,'\n');
  const start=source.indexOf("if(chrome.runtime?.onMessage?.addListener)chrome.runtime.onMessage.addListener((m,sender,respond)=>{\n  if(m?.action==='THUMBNAIL_RESULT')"),end=source.indexOf('downloadManager?.ready.catch',start);
  assert(start>=0 && end>start);
  let listener,reads=0,finishes=0;
  const sandbox={MediaLatchThumbnails,chrome:{runtime:{id:'extension',getURL:p=>'chrome-extension://extension/'+p,onMessage:{addListener:fn=>{listener=fn;}}}},thumbnailCache:{get:async()=>{reads++;return webp;},finish:async()=>{finishes++;}}};
  vm.runInNewContext(source.slice(start,end),sandbox);
  const call=(m,sender)=>new Promise(resolve=>{if(listener(m,sender,resolve)===false)resolve(null);});
  for(const sender of [{id:'extension',url:'https://x.com',tab:{id:1}},{id:'foreign',url:'chrome-extension://extension/popup/quick.html'},{id:'extension',url:'chrome-extension://extension/offscreen.html'}])assert.equal((await call({action:'THUMBNAIL_GET',id:'job-a',op:'op'},sender)).success,false);
  assert.equal(reads,0);
  for(const page of ['popup/popup.html','popup/quick.html'])assert.equal((await call({action:'THUMBNAIL_GET',id:'job-a',op:'op'},{id:'extension',url:'chrome-extension://extension/'+page})).data,webp);
  await call({action:'THUMBNAIL_RESULT',token:'token',data:webp},{id:'extension',url:'chrome-extension://extension/popup/quick.html'});assert.equal(finishes,0);
  await call({action:'THUMBNAIL_RESULT',token:'token',data:webp},{id:'extension',url:'chrome-extension://extension/offscreen.html'});assert.equal(finishes,1);
  {
    const cacheRows=new Map([['job-gallery',{id:'job-gallery',op:'current',data:webp}]]),liveJobs=new Map([['job-gallery','current']]);let regenerations=0,releaseDecode;
    sandbox.thumbnailCache=create({store:{get:async id=>cacheRows.get(id),put:async row=>cacheRows.set(row.id,row),remove:async id=>cacheRows.delete(id)},id:()=> 'gallery-token',acquire:()=>1,release:()=>{},belongs:async(id,op)=>liveJobs.get(id)===op,changed:()=>{}});
    sandbox.downloadManager={previewOperation:()=> 'original-op'};sandbox.ensureOffscreenDocument=async()=>{};
    sandbox.offscreenRequest=async m=>{assert.deepEqual(JSON.parse(JSON.stringify(m)),{action:'STAGING_THUMBNAIL',id:'job-gallery',op:'original-op'});regenerations++;if(releaseDecode)await releaseDecode;return {success:true,data:webp,large:high};};
    const own={id:'extension',url:'chrome-extension://extension/popup/popup.html'};
    assert.equal((await call({action:'THUMBNAIL_GET',id:'job-gallery',op:'foreign',large:true},own)).data,null);assert.equal(regenerations,0);
    assert.equal((await call({action:'THUMBNAIL_GET',id:'job-gallery',op:'current',large:true},own)).data,high);assert.equal(regenerations,1);
    assert.equal((await call({action:'THUMBNAIL_GET',id:'job-gallery',op:'current'},own)).data,webp);assert.equal(regenerations,1);
    cacheRows.get('job-gallery').large=undefined;
    let unblock;releaseDecode=new Promise(r=>{unblock=r});const pending=call({action:'THUMBNAIL_GET',id:'job-gallery',op:'current',large:true},own);while(regenerations<2)await new Promise(r=>setTimeout(r,0));liveJobs.delete('job-gallery');await sandbox.thumbnailCache.forget('job-gallery');unblock();assert.equal((await pending).data,null);assert(!cacheRows.has('job-gallery'),'late regeneration cannot resurrect a deleted preview');
  }
  {
    const own={id:'extension',url:'chrome-extension://extension/popup/popup.html'},request={action:'THUMBNAIL_GET',id:'job-fallback',op:'fallback',large:true},row={id:request.id,op:request.op,data:webp},followups=[];
    let decoded=0,notices=0,writes=0,releases=0;
    sandbox.thumbnailCache=create({store:{get:async()=>row,put:async()=>{writes++}},id:()=> 'fallback-token',acquire:()=>1,release:()=>{releases++},belongs:async(id,op)=>id===row.id&&op===row.op,changed:()=>{notices++;if(notices<=3)followups.push(call(request,own))}});
    sandbox.downloadManager={previewOperation:()=>request.op};sandbox.offscreenRequest=async()=>{decoded++;return {success:true,data:webp,large:null}};
    assert.equal((await call(request,own)).data,webp);
    for(let i=0;i<followups.length;i++)await followups[i];
    assert.equal(decoded,1,'compact-only Gallery fallback settles without repeated regeneration');assert.equal(notices,0,'failed large generation does not trigger the mounted reader again');assert.equal(writes,0);assert.equal(releases,1,'failed optional generation releases its lifetime token');
  }
  {
  // Exact original bytes survive reopening; wrong attempts, expiry and bounded eviction never fall back to thumbnails.
  const idb=require('./helpers/idb.cjs')(),cache=MediaLatchThumbnails.originals(idb),bytes=new Blob([new Uint8Array([0,255,1,128])]);
  assert.equal(MediaLatchThumbnails.originals(idb),cache);
  assert.equal(await cache.put('job-original','op-original',bytes,'image/png'),true);
  assert.deepEqual(new Uint8Array(await (await cache.get('job-original','op-original')).arrayBuffer()),new Uint8Array([0,255,1,128]));
  assert.equal(await cache.get('job-original','foreign'),null);
  assert.equal(await cache.put('job-svg','op-svg',bytes,'image/svg+xml'),false);
  assert.equal(await cache.put('job-huge','op-huge',{size:MediaLatchThumbnails.ORIGINAL_LIMITS.file+1},'image/png'),false);
  for(let i=0;i<257;i++)await cache.put('job-entry-'+i,'op-entry-'+i,bytes,'image/png');
  assert.equal((await Promise.all([cache.get('job-original','op-original'),...Array.from({length:257},(_,i)=>cache.get('job-entry-'+i,'op-entry-'+i))])).filter(Boolean).length,256);assert(await cache.get('job-entry-256','op-entry-256'));
  const now=Date.now;Date.now=()=>now()+MediaLatchThumbnails.ORIGINAL_LIMITS.age+1;
  try{assert.equal(await cache.get('job-entry-256','op-entry-256'),null);await cache.prune([{id:'job-entry-256',op:'op-entry-256'}])}finally{Date.now=now}
  assert.equal(await cache.get('job-entry-256','op-entry-256'),null);
  await cache.put('job-retry','op-current',bytes,'image/png');await cache.remove('job-retry','op-old');assert(await cache.get('job-retry','op-current'));await cache.remove('job-retry','op-current');assert.equal(await cache.get('job-retry','op-current'),null);
  await cache.put('job-delete','op-delete',bytes,'image/png');await cache.remove('job-delete');assert.equal(await cache.get('job-delete','op-delete'),null);
  // Exercise the production byte-budget branch with small exact blobs, without allocating 640 MiB in a unit suite.
  const budget=MediaLatchThumbnails.ORIGINAL_LIMITS.total,smallCache=MediaLatchThumbnails.originals(require('./helpers/idb.cjs')());
  const budgetClock=Date.now;let budgetTime=budgetClock();Date.now=()=>++budgetTime;
  MediaLatchThumbnails.ORIGINAL_LIMITS.total=8;
  try { for(let i=0;i<3;i++)await smallCache.put('job-budget-'+i,'op-budget-'+i,bytes,'image/png');assert.equal(await smallCache.get('job-budget-0','op-budget-0'),null);assert.equal((await smallCache.get('job-budget-2','op-budget-2')).size,4); }
  finally { MediaLatchThumbnails.ORIGINAL_LIMITS.total=budget;Date.now=budgetClock; }
  // An insert puts only the new row: retained rows are not written back, evicted rows are deleted (entry, size and age bounds).
  {
    const limits=MediaLatchThumbnails.ORIGINAL_LIMITS,puts=[],clock=Date.now,total=limits.total;let tick=clock();Date.now=()=>tick;
    const fresh=()=>{const double=require('./helpers/idb.cjs')();double.onPut=row=>puts.push(row.id);return MediaLatchThumbnails.originals(double)};
    const blob=i=>new Blob([new Uint8Array([i&255,i>>8,7])]),bytesOf=async(store,id,op)=>{const file=await store.get(id,op);return file&&[...new Uint8Array(await file.arrayBuffer())]};
    const put=(store,id,op,file)=>{tick++;return store.put(id,op,file,'image/png')};
    try {
      const full=fresh();
      for(let i=0;i<limits.entries;i++)await put(full,'job-pw-'+i,'op-pw-'+i,blob(i));
      assert.equal(puts.length,limits.entries,'one put per insert while the cache fills');
      puts.length=0;await put(full,'job-pw-new','op-pw-new',blob(999));
      assert.deepEqual(puts,['job-pw-new'],'entry bound: only the new row is put');
      assert.equal(await full.get('job-pw-0','op-pw-0'),null,'entry bound: the oldest row is evicted');
      for(let i=1;i<limits.entries;i++)assert.deepEqual(await bytesOf(full,'job-pw-'+i,'op-pw-'+i),[i&255,i>>8,7],'retained row keeps its bytes and owner');
      assert.deepEqual(await bytesOf(full,'job-pw-new','op-pw-new'),[999&255,999>>8,7]);
      assert.equal(await full.get('job-pw-5','foreign'),null,'ownership check unchanged');
      puts.length=0;await put(full,'job-pw-10','op-pw-10b',blob(5000));
      assert.deepEqual(puts,['job-pw-10'],'replacement: only the replacing row is put');
      assert.equal(await full.get('job-pw-10','op-pw-10'),null);assert.deepEqual(await bytesOf(full,'job-pw-10','op-pw-10b'),[5000&255,5000>>8,7]);
      assert.deepEqual(await bytesOf(full,'job-pw-1','op-pw-1'),[1,0,7],'replacement evicts nothing while the count stays within bounds');
      limits.total=6;const sized=fresh(); // two 3-byte blobs fit exactly
      for(const i of [0,1])await put(sized,'job-sz-'+i,'op-sz-'+i,blob(i));
      puts.length=0;await put(sized,'job-sz-2','op-sz-2',blob(2));
      assert.deepEqual(puts,['job-sz-2'],'size bound: only the new row is put');
      assert.equal(await sized.get('job-sz-0','op-sz-0'),null,'size bound: the oldest row is evicted');
      assert.deepEqual(await bytesOf(sized,'job-sz-1','op-sz-1'),[1,0,7]);assert.deepEqual(await bytesOf(sized,'job-sz-2','op-sz-2'),[2,0,7]);
      limits.total=total;const aged=fresh(),start=++tick;await aged.put('job-age-a','op-age-a',blob(1),'image/png');
      tick=start+limits.age;puts.length=0;await aged.put('job-age-b','op-age-b',blob(2),'image/png');
      assert.deepEqual(puts,['job-age-b']);assert.deepEqual(await bytesOf(aged,'job-age-a','op-age-a'),[1,0,7],'age bound: a row exactly at the limit is retained');
      tick=start+limits.age+1;puts.length=0;await aged.put('job-age-c','op-age-c',blob(3),'image/png');
      assert.deepEqual(puts,['job-age-c'],'age bound: only the new row is put');
      assert.equal(await aged.get('job-age-a','op-age-a'),null);assert.deepEqual(await bytesOf(aged,'job-age-b','op-age-b'),[2,0,7]);
    } finally { limits.total=total;Date.now=clock; }
  }
  // CLAUDE-MEDIA-VIEWER-52: original media = the image types + MP4; thumbnail/image validation stays image-only; bounds unchanged.
  assert.equal(MediaLatchThumbnails.imageMime('video/mp4'),false,'viewer52: image-only gate unchanged');
  assert(typeof MediaLatchThumbnails.originalMime==='function' && MediaLatchThumbnails.originalMime('video/mp4') && MediaLatchThumbnails.originalMime('image/gif') && !MediaLatchThumbnails.originalMime('video/webm') && !MediaLatchThumbnails.originalMime('image/svg+xml') && !MediaLatchThumbnails.originalMime('text/html'),'viewer52: explicit original-media gate');
  assert.deepEqual(MediaLatchThumbnails.ORIGINAL_LIMITS,{file:128*1024*1024,total:512*1024*1024,entries:256,age:30*24*60*60*1000},'storage89: larger bounded original cache');
  {const mp4=new Blob([new Uint8Array([0,0,0,24,102,116,121,112,109,112,52,50])]),gif=new Blob([Buffer.from('GIF89a multi-frame bytes')]);
  assert.equal(await cache.put('job-mp4','op-mp4',mp4,'video/mp4'),true,'viewer52: a completed MP4 original is retained');
  const gotMp4=await cache.get('job-mp4','op-mp4');assert.equal(gotMp4?.type,'video/mp4');assert.deepEqual(new Uint8Array(await gotMp4.arrayBuffer()),new Uint8Array([0,0,0,24,102,116,121,112,109,112,52,50]));
  assert.equal(await cache.put('job-gif','op-gif',gif,'image/gif'),true);const gotGif=await cache.get('job-gif','op-gif');assert.equal(gotGif.type,'image/gif');assert.equal(Buffer.from(await gotGif.arrayBuffer()).toString(),'GIF89a multi-frame bytes','viewer52: GIF original bytes are identical');
  assert.equal(await cache.put('job-webm','op-webm',mp4,'video/webm'),false);assert.equal(await cache.put('job-html','op-html',mp4,'text/html'),false);assert.equal(await cache.get('job-mp4','foreign'),null,'viewer52: a foreign attempt never reads the MP4');}
  idb.fail=true;await assert.rejects(cache.put('job-abort','op-abort',bytes,'image/png'),/IDB_ABORT/);assert.equal(await cache.get('job-abort','op-abort'),null);
  // Worker routing: only a trusted extension page can launch, embedded claims bind to the tab and document.
  const routing=fs.readFileSync('worker/image_viewer.js','utf8');
  const handlers=[],sent=[],opened=[];let active={id:11,url:'https://site.test/gallery'};
  const jobs=[{id:'job-image',op:'op-image',state:'complete',downloadId:42,filename:'original.png'},{id:'job-next',op:'op-next',state:'complete',downloadId:43,filename:'next.png'},{id:'job-video',op:'op-video',state:'complete',downloadId:44},{id:'job-pending',op:'op-pending',state:'exporting',downloadId:45},{id:'job-webm',op:'op-webm',state:'complete',downloadId:46}];
  let viewerStored={};
  let scope={URL,Date,crypto:require('node:crypto').webcrypto,MediaLatchThumbnails,indexedDB:idb,downloadManager:{list:async()=>({jobs}),previewOperation:(id,op)=>{const j=jobs.find(j=>j.id===id && j.op===op);return j?.previewOp || j?.op;},preview:(id,op)=>{const j=jobs.find(j=>j.id===id && j.op===op);return j?{mime:j.downloadId===44?'video/mp4':j.downloadId===46?'video/webm':'image/png',directory:false}:null}},chrome:{storage:{session:{get:async()=>structuredClone(viewerStored),set:async value=>{viewerStored=structuredClone(value)}}},runtime:{id:'extension',getURL:p=>'chrome-extension://extension/'+p,onMessage:{addListener:f=>handlers.push(f)}},tabs:{query:async()=>[active],get:async()=>active,sendMessage:async(id,m)=>{sent.push({id,...m});return {success:true}},create:async o=>opened.push(o)},scripting:{executeScript:async()=>{}}}};
  vm.runInNewContext(routing,scope);
  const route=(m,sender)=>new Promise(resolve=>{let done=false;for(const fn of handlers){const keep=fn(m,sender,r=>{done=true;resolve(r)});if(keep || done)return}resolve(null)});
  const cleanupNotice={action:'ORIGINAL_PREVIEW_STORED',id:'job-cleanup',op:'op-stale'};
  const offscreenSender={id:'extension',url:'chrome-extension://extension/offscreen.html'};
  await cache.put('job-stale','op-current',bytes,'image/png');await cache.put('job-cleanup','op-stale',bytes,'image/png');
  assert.equal(await route(cleanupNotice,{...offscreenSender,tab:{id:11}}),null,'a tab cannot send the offscreen cleanup acknowledgement');
  assert(await cache.get('job-cleanup','op-stale'),'a tab acknowledgement leaves the cache alone');
  assert.equal((await route(cleanupNotice,offscreenSender)).success,true);
  assert.equal(await cache.get('job-cleanup','op-stale'),null,'the offscreen acknowledgement removes the stale original');
  await route({action:'ORIGINAL_PREVIEW_STORED',id:'job-stale',op:'op-stale'},offscreenSender);
  assert(await cache.get('job-stale','op-current'),'the current original survives stale cleanup');
  const own={id:'extension',url:'chrome-extension://extension/popup/quick.html'};
  jobs[0].previewOp='op-exported';await cache.put(jobs[0].id,'op-exported',bytes,'image/png');
  assert.equal((await route({action:'IMAGE_PREVIEW_CHECK',id:jobs[0].id,op:jobs[0].op},own)).previewOp,'op-exported');
  await route({action:'ORIGINAL_PREVIEW_STORED',id:jobs[0].id,op:'op-exported'},{id:'extension',url:'chrome-extension://extension/offscreen.html'});
  assert(await cache.get(jobs[0].id,'op-exported'),'a late stored preview keeps its reconciled export identity');
  assert.equal((await route({action:'IMAGE_PREVIEW_CHECK',id:jobs[0].id,op:'op-exported'},own)).success,false,'storage identity is not a viewer authorization');
  assert.equal((await route({action:'IMAGE_PREVIEW_OPEN',id:'job-image',op:'op-image'},{id:'extension',url:'https://site.test'})).success,false);
  assert.equal((await route({action:'IMAGE_PREVIEW_CHECK',id:'job-image',op:'foreign'},own)).success,false);
  assert.equal((await route({action:'IMAGE_PREVIEW_CHECK',id:'job-video',op:'op-video'},own)).success,true,'viewer52: a completed MP4 is admitted');
  assert.equal((await route({action:'IMAGE_PREVIEW_CHECK',id:'job-webm',op:'op-webm'},own)).success,false,'viewer52: other video containers stay refused');
  assert.equal((await route({action:'IMAGE_PREVIEW_CHECK',id:'job-video',op:'foreign'},own)).success,false,'viewer52: a foreign attempt of the MP4 is refused');
  assert.equal((await route({action:'IMAGE_PREVIEW_CHECK',id:'job-pending',op:'op-pending'},own)).success,false);
  assert.equal((await route({action:'IMAGE_PREVIEW_OPEN',id:'job-image',op:'op-image'},own)).success,true);assert.equal(opened.length,0);
  const token=sent.at(-1).token,frame={id:'extension',url:'chrome-extension://extension/popup/preview.html',tab:{id:11},frameId:2,documentId:'frame-document'};
  assert.equal((await route({action:'IMAGE_PREVIEW_CHECK',token},{...frame,tab:{id:12}})).success,false);
  const checked=await route({action:'IMAGE_PREVIEW_CHECK',token},frame);assert.equal(checked.id,'job-image');assert.equal(checked.directory,false);assert.deepEqual(checked.gallery.map(g=>g.id),['job-image','job-next','job-video'],'viewer52: mixed image/MP4 gallery in list order');
  assert.equal((await route({action:'IMAGE_PREVIEW_CHECK',token},{...frame,documentId:'replaced-frame'})).success,false);
  handlers.length=0;scope={...scope};vm.runInNewContext(routing,scope);assert.equal((await route({action:'IMAGE_PREVIEW_CHECK',token,id:'job-next',op:'op-next'},frame)).success,true,'Gallery session survives worker restart');
  assert.equal((await route({action:'IMAGE_PREVIEW_CHECK',token},{...frame,documentId:'replaced-after-restart'})).success,false);
  assert.equal((await route({action:'IMAGE_PREVIEW_CLOSE',token},frame)).success,true);assert.equal(sent.at(-1).action,'MEDIALATCH_VIEWER_HIDE');
  assert.equal((await route({action:'IMAGE_PREVIEW_CHECK',token},frame)).success,false);
  active={id:11,url:'chrome://settings'};assert.equal((await route({action:'IMAGE_PREVIEW_OPEN',id:'job-image',op:'op-image'},own)).success,true);assert(opened[0].url.includes('popup/popup.html?previewJob=job-image&previewOp=op-image#downloads'));
  // The real public list deliberately hides receipt IDs; preview authority comes from the exact private job.
  require('../worker/download_manager.js');
  const persisted={paused:true,jobs:[{id:'job-folder',op:'op-folder',filename:'folder.png',state:'complete',downloadId:'file:job-folder',directoryId:'directory-selected',mime:'image/png',total:4},{id:'job-null',op:'op-null',filename:'null.mp4',state:'complete',downloadId:null,mime:'video/mp4',total:4}]};
  const actual=MediaLatchDownloads.createManager({store:{get:async()=>structuredClone(persisted),set:async()=>{}},id:()=> 'test',sleep:async()=>{}});await actual.ready;
  assert.equal((await actual.list()).jobs.find(j=>j.id==='job-folder').downloadId,null);
  assert.deepEqual(actual.preview('job-folder','op-folder'),{mime:'image/png',directory:true});assert.equal(actual.preview('job-folder','foreign'),null);
  scope.downloadManager=actual;const folder=await route({action:'IMAGE_PREVIEW_CHECK',id:'job-folder',op:'op-folder'},own);assert.equal(folder.success,true);assert.equal(folder.directory,true);assert.deepEqual(folder.gallery.map(g=>g.id).sort(),['job-folder','job-null'],'viewer52: the completed MP4 joins the gallery (its original may still be unavailable)');
  console.log('PASS originals: byte identity, attempt/expiry/eviction/removal/abort, trusted launch, frame binding, gallery and restricted-page fallback');
  }
  console.log('PASS thumbnails: format bound, token/attempt fencing, removal, restart, optional decode and non-blocking staged File hook');
}
main().catch(e=>{console.error(e);process.exitCode=1;});
