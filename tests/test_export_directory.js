'use strict';
const assert=require('node:assert/strict'),{createHash}=require('node:crypto');
require('../lib/folder_path');require('../lib/export_directory');require('../worker/download_manager');require('../lib/feedback');require('../worker/feedback_tracker');
const {createExporter}=MediaLatchDirectory;
function fixture(){
 const receipts=new Map(),handles=new Map();let permission='granted',hold=null,aborts=0,writeError=null,closeError=false,abortError=false,removeError=null,clock=1;
 class Handle{constructor(name){this.name=name;this.bytes=Buffer.alloc(0);this.modified=++clock;}async isSameEntry(other){return this.name===other.name;}async getFile(){return new File([this.bytes],this.name,{lastModified:this.modified});}async createWritable(){let chunks=[];return new WritableStream({write:async b=>{if(hold)await hold;if(writeError)throw writeError;chunks.push(Buffer.from(b));},close:()=>{this.bytes=Buffer.concat(chunks);this.modified=++clock;if(closeError)throw Error('close reply lost');},abort:()=>{aborts++;if(abortError)throw Error('abort reply lost');}});}}
 class Directory{constructor(name){this.name=name;this.entries=new Map();}async queryPermission(){return permission;}async getDirectoryHandle(name,o={}){if(!this.entries.has(name)){if(!o.create)throw Object.assign(Error(),{name:'NotFoundError'});this.entries.set(name,new Directory(name));}if(!(this.entries.get(name) instanceof Directory))throw Object.assign(Error(),{name:'TypeMismatchError'});return this.entries.get(name);}async getFileHandle(name,o={}){if(!this.entries.has(name)){if(!o.create)throw Object.assign(Error(),{name:'NotFoundError'});this.entries.set(name,new Handle(name));}if(!(this.entries.get(name) instanceof Handle))throw Object.assign(Error(),{name:'TypeMismatchError'});return this.entries.get(name);}async removeEntry(name){if(removeError)throw removeError;if(!this.entries.delete(name))throw Object.assign(Error(),{name:'NotFoundError'});}}
 const dir=new Directory('Chosen'),source=new File([Buffer.alloc(140001,83)],'staged');handles.set('directory-selected',dir);
 const store={get:async id=>handles.get(id),receipt:async id=>receipts.get(id),put:async r=>receipts.set(r.id,structuredClone(r)),forget:async id=>receipts.delete(id),byUrl:async url=>[...receipts.values()].find(r=>r.exportUrl===url),byOp:async op=>[...receipts.values()].find(r=>r.op===op),orphans:async()=>[...receipts.values()].filter(r=>r.id.startsWith('orphan:'))};
 const deps={store,FolderPath:ImageSaverFolderPath,file:async()=>source};
 return {dir,source,store,receipts,deps,exporter:createExporter(deps),set permission(v){permission=v;},set writeError(e){writeError=e;},set closeError(v){closeError=v;},set abortError(v){abortError=v;},set removeError(e){removeError=e;},hold(){let release;hold=new Promise(r=>release=r);return ()=>{hold=null;release();};},get aborts(){return aborts;}};
}
const job=(id='one')=>({id:'job-'+id,op:'op-'+id,directoryId:'directory-selected',filename:'SavedImages/author/photo.png',total:140001,mime:'image/png'});
const until=async fn=>{for(let n=0;n<100;n++){if(await fn())return;await new Promise(r=>setTimeout(r,2));}throw Error('fixture timed out');};
(async()=>{
 const f=fixture(),j=job(),id=await f.exporter.write(j,'blob:prepared');assert.equal(id,'file:job-one');
 {const c=fixture(),copy=new File(['converted'], 'ready.png'),j={...job('converted'),converted:true,total:copy.size};
  c.deps.file=async(id,converted)=>{assert.equal(id,j.id);return converted?copy:c.source;};
  c.closeError=true;await assert.rejects(c.exporter.write(j,'blob:converted'),/EXPORT_UNCERTAIN/);
  assert.equal(c.receipts.get('file:'+j.id).converted,true);
  assert.equal((await createExporter(c.deps).search('file:'+j.id)).state,'complete','directory crash recovery checks the converted artifact');
  assert.equal(await (await c.exporter.preview('file:'+j.id,j.op)).text(),'converted');}
 const parent=f.dir.entries.get('SavedImages').entries.get('author'),file=await parent.entries.get('photo.png').getFile();assert.deepEqual(Buffer.from(await file.arrayBuffer()),Buffer.from(await f.source.arrayBuffer()));assert.equal((await f.exporter.search(id)).state,'complete');
 await f.exporter.write(job('two'),'blob:second');assert(parent.entries.has('photo (1).png'));assert.equal(parent.entries.get('photo.png').bytes.length,140001,'Existing file remains intact');
 // Receipt-backed media preview keeps exact collision names and read-only permission boundaries.
 { const saved=f.receipts.get('file:job-two'),before=JSON.stringify([...f.receipts]),reopened=createExporter(f.deps);
   assert.equal(saved.sha256,createHash('sha256').update(Buffer.from(await f.source.arrayBuffer())).digest('hex'));
   const collision=parent.entries.get('photo (1).png'),original=collision.bytes;
   collision.bytes=Buffer.alloc(original.length,84);
   const read=collision.getFile.bind(collision);let byteReads=0;
   collision.getFile=async()=>{const file=await read(),buffer=file.arrayBuffer.bind(file);file.arrayBuffer=()=>{byteReads++;return buffer();};return file;};
   assert.deepEqual(await reopened.inspect(saved.id,'op-two'),{size:140001,type:'image/png'},'inspection exposes metadata without claiming current-byte verification');
   assert.equal(byteReads,0,'metadata inspection does not hash or read same-size replacement bytes');
   await assert.rejects(reopened.preview(saved.id,'op-two'),/POST_ORIGINAL_UNVERIFIED/,'same-size replacement cannot be previewed');
   assert.equal(byteReads,1,'only consuming the selected original reads its bytes');
   collision.bytes=original;
   f.receipts.set(saved.id,{...saved,sha256:undefined});
   assert.equal((await reopened.inspect(saved.id,'op-two')).unverified,true,'legacy metadata stays visible as unverified without hashing');
   await assert.rejects(reopened.preview(saved.id,'op-two'),/POST_ORIGINAL_UNVERIFIED/,'legacy completed receipt cannot certify disk bytes');
   f.receipts.set(saved.id,saved);
   assert.equal((await reopened.preview(saved.id,'op-two')).size,140001);assert(!('location' in reopened),'No public folder-browsing API remains');
   await assert.rejects(reopened.inspect(saved.id,'op-foreign'));
   assert.equal(JSON.stringify([...f.receipts]),before,'Preview never changes export receipts or saved bytes');
   await assert.rejects(reopened.preview(saved.id,'op-foreign'));await assert.rejects(reopened.preview('file:job-unknown','op-two'));
   for(const patch of [{state:'writing'},{jobId:'job-foreign'},{directoryId:'../foreign'},{filename:'../outside.png'}]){f.receipts.set(saved.id,{...saved,...patch});await assert.rejects(reopened.preview(saved.id,'op-two'));}
   f.receipts.set(saved.id,saved);f.permission='prompt';await assert.rejects(reopened.preview(saved.id,'op-two'),/DIRECTORY_ACCESS_REQUIRED/);
   f.permission='granted';const file=parent.entries.get('photo (1).png');parent.entries.delete('photo (1).png');await assert.rejects(reopened.preview(saved.id,'op-two'),/PREVIEW_UNAVAILABLE/);parent.entries.set('photo (1).png',file);
   const query=f.dir.queryPermission;f.dir.queryPermission=async({mode})=>mode==='read'?'granted':'denied';assert.equal((await reopened.preview(saved.id,'op-two')).size,140001);await assert.rejects(reopened.write(job('read-only'),'blob:read-only'),/DIRECTORY_ACCESS_REQUIRED/);f.dir.queryPermission=query;
   console.log('PASS exact receipt preview: collision name, restart, denied read, missing file and foreign/traversal refusals');
 }
 // Name collisions are checked on disk even after every receipt/history record was cleared.
 { const previousWorker=global.Worker,previousChrome=global.chrome;let posted=0,terminated=0,holdHash=false,pendingHash,cloneFailure=false;
   global.chrome={runtime:{getURL:file=>file}};
   global.Worker=class{
     constructor(url){assert.equal(url,'offscreen/original_hash.js');}
     postMessage(file){assert(file instanceof Blob);posted++;if(cloneFailure)throw Error('DataCloneError');if(holdHash){pendingHash=this;return;}void file.arrayBuffer().then(b=>crypto.subtle.digest('SHA-256',b)).then(hash=>this.onmessage({data:{hash:Buffer.from(hash).toString('hex')}}));}
     terminate(){terminated++;}
   };
   try{
     const large=fixture(),source=new File([Buffer.alloc(33*1048576,19)],'large.png');large.deps.file=async()=>source;
     const target={...job('large'),total:source.size};await large.exporter.write(target,'blob:large');
     assert.equal((await large.exporter.inspect('file:'+target.id,target.op)).size,source.size);
     assert.equal(posted,1,'metadata does not start another hash worker');
     assert.equal((await large.exporter.preview('file:'+target.id,target.op)).size,source.size);
     assert.equal(posted,2,'large selected original uses a dedicated worker');assert.equal(terminated,posted,'every completed worker is released');
     const worker=global.Worker;delete global.Worker;
     await assert.rejects(large.exporter.preview('file:'+target.id,target.op),/POST_ORIGINAL_UNVERIFIED/,'missing Worker cannot trigger an unbounded in-page hash');
     global.Worker=worker;cloneFailure=true;
     await assert.rejects(large.exporter.preview('file:'+target.id,target.op),/POST_ORIGINAL_UNVERIFIED/);
     assert.equal(terminated,posted,'synchronous postMessage failure releases the worker');cloneFailure=false;
     holdHash=true;const cancelled=fixture();cancelled.deps.file=async()=>source;const cancelJob={...target,id:'job-large-cancel',op:'op-large-cancel'};
     const writing=cancelled.exporter.write(cancelJob,'blob:large-cancel').catch(e=>e.message);
     await until(()=>pendingHash);await cancelled.exporter.abort(cancelJob.id);
     assert.equal(await writing,'CANCELLED');assert.equal(terminated,posted,'cancellation terminates a hashing worker and settles the write');
     const closed=terminated;pendingHash.onerror();pendingHash.onmessage({data:{hash:'0'.repeat(64)}});
     assert.equal(terminated,closed,'late worker events cannot repeat cancellation cleanup');
   }finally{if(previousWorker===undefined)delete global.Worker;else global.Worker=previousWorker;if(previousChrome===undefined)delete global.chrome;else global.chrome=previousChrome;}
   console.log('PASS large original hashes are delegated and metadata inspection reads no bytes');
 }
 { const c=fixture(),first=job('date-first');first.filename='2026-10-21_18-35-12_photo.png';
   await c.exporter.write(first,'blob:first');const original=c.dir.entries.get(first.filename),bytes=Buffer.from(original.bytes);
   c.receipts.clear();const reopened=createExporter(c.deps),second={...first,id:'job-date-second',op:'op-date-second'};
   await reopened.write(second,'blob:second');
   assert.deepEqual(original.bytes,bytes,'cleared history never permits overwriting the existing dated file');
   assert(c.dir.entries.has('2026-10-21_18-35-12_photo (1).png'),'actual files, not remembered latest dates, reserve names');
   assert.equal(c.receipts.get('file:job-date-second').filename,'2026-10-21_18-35-12_photo (1).png');
   console.log('PASS publication57: cleared history and receipts retain existing files and choose numbered names'); }
 // Preview uses the actual collision-resolved receipt, never an arbitrary filename or a new handle.
 assert.equal((await f.exporter.preview(id,j.op)).type,'image/png');
 assert.deepEqual(Buffer.from(await (await f.exporter.preview(id,j.op)).arrayBuffer()),Buffer.from(await f.source.arrayBuffer()));
 assert.equal((await f.exporter.preview('file:job-two','op-two')).size,140001);
 await assert.rejects(f.exporter.preview(id,'foreign'));await assert.rejects(f.exporter.preview('file:job-unknown','op-one'));
 f.permission='denied';await assert.rejects(f.exporter.preview(id,j.op));f.permission='granted';
 const previewBytes=parent.entries.get('photo.png').bytes;parent.entries.get('photo.png').bytes=Buffer.from('changed');await assert.rejects(f.exporter.preview(id,j.op));parent.entries.get('photo.png').bytes=previewBytes;
 // ROADMAP97: a path built with custom per-media-type labels exports into those exact nested folders; the standard names are not created.
 { const t=fixture(),F=ImageSaverFolderPath;
   const dirs=F.resolveFolderSegments({root:'SavedImages',folderOrganizationMode:'by_site_and_type',site:'x',author:'author',type:'video',typeSubfolderOverrides:{video:'Clips'}});
   const tj={...job('typed'),filename:F.joinPath(dirs,'clip.mp4','original',{}),mime:'video/mp4'};assert.equal(tj.filename,'SavedImages/x/author/Clips/clip.mp4');
   await t.exporter.write(tj,'blob:typed');const author=t.dir.entries.get('SavedImages').entries.get('x').entries.get('author');
   assert.deepEqual([...author.entries.keys()],['Clips'],'only the labelled type folder is created');assert.equal(author.entries.get('Clips').entries.get('clip.mp4').bytes.length,140001); }
 // CLAUDE-MEDIA-VIEWER-52: an MP4 receipt previews its exact collision-resolved file read-only; other types and unfinished receipts stay refused.
 { const v=fixture(),vj={...job('video'),filename:'SavedImages/author/clip.mp4',mime:'video/mp4'},vid=await v.exporter.write(vj,'blob:video');
   const clip=await v.exporter.preview(vid,vj.op);assert.equal(clip.type,'video/mp4');assert.deepEqual(Buffer.from(await clip.arrayBuffer()),Buffer.from(await v.source.arrayBuffer()));
   await assert.rejects(v.exporter.preview(vid,'foreign'));const r=v.receipts.get(vid);
   for(const bad of [{mime:'video/webm'},{mime:'image/svg+xml'},{state:'exporting'}]){v.receipts.set(vid,{...r,...bad});await assert.rejects(v.exporter.preview(vid,vj.op),/PREVIEW_UNAVAILABLE/);}
   v.receipts.set(vid,r);console.log('PASS viewer52: MP4 directory receipt preview; foreign/unsupported/unfinished refused'); }
 // A directory named like the output file occupies it: the numbered-name loop goes on to the next free name and never touches the directory.
 { const d=fixture(),stage=await d.dir.getDirectoryHandle('SavedImages',{create:true}),author=await stage.getDirectoryHandle('author',{create:true});await author.getDirectoryHandle('photo.png',{create:true});
   await d.exporter.write(job('dir'),'blob:dir');assert.deepEqual([...author.entries.keys()],['photo.png','photo (1).png']);assert(author.entries.get('photo.png') instanceof author.constructor,'the directory is untouched');assert.equal(author.entries.get('photo (1).png').bytes.length,140001);
   await author.getDirectoryHandle('photo (2).png',{create:true});await d.exporter.write(job('dir2'),'blob:dir2');assert.deepEqual([...author.entries.keys()],['photo.png','photo (1).png','photo (2).png','photo (3).png'],'a second occupying directory is skipped too');assert.equal(d.receipts.get('file:job-dir2').filename,'SavedImages/author/photo (3).png');
   const blocked=fixture(),root=await blocked.dir.getDirectoryHandle('SavedImages',{create:true}),a2=await root.getDirectoryHandle('author',{create:true});for(let n=0;n<1000;n++)await a2.getDirectoryHandle(n?`photo (${n}).png`:'photo.png',{create:true});await assert.rejects(blocked.exporter.write(job('full'),'blob:full'),/FILENAME_CONFLICT/);assert.equal(blocked.receipts.size,0,'no receipt when every candidate is a directory'); }
 const unicode=fixture(),longName='a'+'😀'.repeat(117)+'.png';await unicode.exporter.write({...job('unicode'),filename:longName},'blob:u');await unicode.exporter.write({...job('unicode2'),filename:longName},'blob:u2');const renamed=unicode.receipts.get('file:job-unicode2').filename;assert(renamed.length<=240 && !/[\uD800-\uDBFF] \(1\)/.test(renamed),'Collision truncation keeps surrogate pairs intact');
 const first=unicode.receipts.get('file:job-unicode').filename;assert(Buffer.byteLength(first)<=ImageSaverFolderPath.LIMITS.segmentBytes && Buffer.byteLength(renamed)<=ImageSaverFolderPath.LIMITS.segmentBytes && renamed.endsWith(' (1).png') && first.endsWith('😀.png'),'Export names (numbered ones included) keep the per-name byte budget on whole graphemes');
 { const cjk=fixture(),name='Saved/'+'漢'.repeat(78)+'.png';await cjk.exporter.write({...job('c1'),filename:name},'blob:c1');await cjk.exporter.write({...job('c2'),filename:name},'blob:c2');const second=cjk.receipts.get('file:job-c2').filename.split('/').at(-1);assert(second.endsWith(' (1).png') && Buffer.byteLength(second)<=ImageSaverFolderPath.LIMITS.segmentBytes && Buffer.byteLength(second+'.crswap')<=255,'A numbered CJK name still fits the filesystem with its temporary suffix'); }
 const reopened=createExporter(f.deps);assert.equal((await reopened.search(id)).state,'complete','Receipt survives exporter restart');
 const r=f.receipts.get(id);r.state='writing';f.receipts.set(id,r);assert.equal((await createExporter(f.deps).search(id)).state,'complete','Crash after close reconciles exact staged bytes');
 r.state='writing';f.receipts.set(id,r);parent.entries.get('photo.png').bytes[0]=0;assert.equal((await createExporter(f.deps).search(id)).state,'unknown','Changed destination refuses uncertain duplicate');await assert.rejects(createExporter(f.deps).write(j,'blob:prepared'),/EXPORT_UNCERTAIN/);
 // Exact-byte reconciliation compares 65536-byte chunks: a destination whose first chunk is intact but that differs later (chunk start, middle, last chunk, final byte) stays uncertain and untouched, then reconciles exactly once when the exact bytes return.
 for(const at of [65536,70000,131072,140000]){
   const c=fixture(),lj=job('late'),lid=await c.exporter.write(lj,'blob:late'),author=c.dir.entries.get('SavedImages').entries.get('author'),dest=author.entries.get('photo.png'),exact=Buffer.from(dest.bytes),names=[...author.entries.keys()];
   const staged=[],open=dest.createWritable.bind(dest),putReceipt=c.store.put,source=c.deps.file;let writes=0,completes=0;
   dest.createWritable=async()=>{writes++;return open();};c.store.put=async x=>{if(x.state==='complete')completes++;return putReceipt(x);};c.deps.file=async x=>{staged.push(x);return source(x);};
   const receipt=c.receipts.get(lid);receipt.state='writing';c.receipts.set(lid,receipt);
   dest.bytes[at]^=0xff;assert(dest.bytes.subarray(0,65536).equals(exact.subarray(0,65536)),'the first comparison chunk is unchanged');assert(!dest.bytes.equals(exact));
   const tampered=Buffer.from(dest.bytes),stamp=dest.modified;
   for(const ex of [c.exporter,createExporter(c.deps)]){const s=await ex.search(lid);assert.equal(s.state,'unknown',`byte ${at}: a late mismatch is not complete`);assert.equal(s.error,'EXPORT_UNCERTAIN');await assert.rejects(ex.write(lj,'blob:late'),/EXPORT_UNCERTAIN/);}
   assert.equal(c.receipts.get(lid).state,'writing',`byte ${at}: the uncertain receipt persists`);assert.equal(completes,0,'no false completed receipt');assert.equal(writes,0,'the destination is never reopened for writing');
   assert(dest.bytes.equals(tampered) && dest.modified===stamp,'the mismatching destination is neither overwritten nor repaired');assert.deepEqual([...author.entries.keys()],names,'no numbered duplicate is created');assert(staged.length>0 && staged.every(x=>x===lj.id),'only the exported job is re-read for proof');
   dest.bytes[at]^=0xff;assert(dest.bytes.equals(exact));
   assert.equal((await c.exporter.search(lid)).state,'complete',`byte ${at}: restored exact bytes reconcile`);assert.equal(c.receipts.get(lid).state,'complete');assert.equal(completes,1);
   assert.equal((await createExporter(c.deps).search(lid)).state,'complete');assert.equal(await c.exporter.write(lj,'blob:late'),lid);
   assert.equal(completes,1,'reconciliation is recorded once');assert.equal(writes,0,'a reconciled export is not written again');assert.deepEqual([...author.entries.keys()],names);
 }
 console.log('PASS roadmap135: late-offset mismatches (65536, 70000, 131072, final byte) stay uncertain without rewrite and reconcile once on exact bytes');
 for(const permission of ['denied','prompt']){const denied=fixture();denied.permission=permission;await assert.rejects(denied.exporter.write(job(),'blob:denied'),/DIRECTORY_ACCESS_REQUIRED/);assert.equal(denied.dir.entries.size,0);assert.equal(denied.receipts.size,0);}
 const diskFull=fixture();diskFull.writeError=Object.assign(Error('disk full'),{name:'QuotaExceededError'});await assert.rejects(diskFull.exporter.write(job(),'blob:full'),/DIRECTORY_WRITE_FAILED/);assert.equal(diskFull.receipts.size,0,'Failed before close is retryable');assert.deepEqual([...diskFull.dir.entries.get('SavedImages').entries.get('author').entries.keys()],['photo.png'],'An uncommitted file is kept when ownership cannot be proven');diskFull.writeError=null;await diskFull.exporter.write(job(),'blob:retry');assert.equal((await diskFull.exporter.search('file:job-one')).state,'complete');assert.equal(diskFull.receipts.get('file:job-one').filename,'SavedImages/author/photo (1).png','The retry skips the retained uncommitted name');
 const closeLost=fixture();closeLost.closeError=true;await assert.rejects(closeLost.exporter.write(job(),'blob:lost'),/EXPORT_UNCERTAIN/);assert.equal((await closeLost.exporter.search('file:job-one')).state,'complete','Lost close reply reconciles bytes rather than duplicating file');
 for(const filename of ['../escape.png','a//file.png','a/CON/photo.png','C:\\outside.png'])await assert.rejects(f.exporter.write({...job('invalid'),filename},'blob:invalid'),/INVALID_FILENAME/);
 const cancelled=fixture(),release=cancelled.hold(),pending=cancelled.exporter.write(job(),'blob:cancel');pending.catch(()=>{});await until(()=>cancelled.receipts.size===1);const abort=cancelled.exporter.abort('job-one');release();await assert.rejects(pending,/CANCELLED/);await abort;assert.equal((await cancelled.exporter.search('file:job-one')).state,'interrupted');assert.deepEqual([...cancelled.dir.entries.get('SavedImages').entries.get('author').entries.keys()],['photo.png'],'Cancellation never deletes an unproven chosen-folder target');
 { const queued=fixture(),put=queued.store.put;let releaseClaim;const claimHeld=new Promise(r=>releaseClaim=r);queued.store.put=async r=>{if(r.id==='file:job-first' && r.state==='writing')await claimHeld;return put(r);};
   const first=queued.exporter.write(job('first'),'blob:first'),second=queued.exporter.write(job('second'),'blob:second');second.catch(()=>{});await new Promise(r=>setTimeout(r,5));
   const stopSecond=queued.exporter.abort('job-second');releaseClaim();await first;await assert.rejects(second,/CANCELLED/);await stopSecond;assert(!queued.receipts.has('file:job-second'),'Cancelled queued writer does not create destination');
   assert.deepEqual([...queued.dir.entries.get('SavedImages').entries.get('author').entries.keys()],['photo.png'],'Only the first export claimed a name'); }
 // EXPORT-CLEANUP: unproven picked-folder paths are never removed; native handles do not prove allocation identity.
 { const c=fixture();await c.exporter.write(job('existing'),'blob:existing');const author=c.dir.entries.get('SavedImages').entries.get('author'),before=Buffer.from(author.entries.get('photo.png').bytes);
   const release=c.hold(),pending=c.exporter.write(job('collide'),'blob:collide');pending.catch(()=>{});await until(()=>author.entries.has('photo (1).png'));const stop=c.exporter.abort('job-collide');release();await assert.rejects(pending,/CANCELLED/);await stop;
   assert.deepEqual([...author.entries.keys()],['photo.png','photo (1).png'],'A cancelled numbered allocation stays when ownership cannot be proven');assert(author.entries.get('photo.png').bytes.equals(before),'The existing user file is untouched'); }
 { const c=fixture(),release=c.hold(),pending=c.exporter.write(job(),'blob:replaced');pending.catch(()=>{});await until(()=>c.receipts.size===1);const author=c.dir.entries.get('SavedImages').entries.get('author');
   await until(()=>author.entries.has('photo.png'));const target=author.entries.get('photo.png');target.bytes=Buffer.from('user');target.modified++;const stop=c.exporter.abort('job-one');release();await assert.rejects(pending,/CANCELLED/);await stop;
   assert.equal(author.entries.get('photo.png').bytes.toString(),'user','An externally replaced file is never removed'); }
 { const c=fixture(),release=c.hold(),pending=c.exporter.write(job(),'blob:touched');pending.catch(()=>{});const author=await until(()=>c.dir.entries.get('SavedImages')?.entries.get('author')?.entries.has('photo.png')).then(()=>c.dir.entries.get('SavedImages').entries.get('author'));
   author.entries.get('photo.png').modified++;const stop=c.exporter.abort('job-one');release();await assert.rejects(pending,/CANCELLED/);await stop;assert(author.entries.has('photo.png'),'An empty file another writer touched is not ours to remove (size 0 is not ownership proof)'); }
 { const c=fixture();c.abortError=true;c.deps.file=async()=>({size:c.source.size,stream(){throw Error('READ_FAILED');}});await assert.rejects(c.exporter.write(job(),'blob:abort'),/EXPORT_UNCERTAIN/);
   assert(c.dir.entries.get('SavedImages').entries.get('author').entries.has('photo.png'),'A failed explicit abort keeps the file');assert.equal(c.receipts.get('file:job-one').state,'writing','A failed explicit abort keeps its receipt for reconciliation'); }
 { const c=fixture();c.abortError=true;const release=c.hold(),pending=c.exporter.write(job(),'blob:abort-signal');pending.catch(()=>{});await until(()=>c.receipts.size===1);await new Promise(r=>setTimeout(r,5));const stop=c.exporter.abort('job-one');release();await assert.rejects(pending,/EXPORT_UNCERTAIN/);await stop;
   assert(c.dir.entries.get('SavedImages').entries.get('author').entries.has('photo.png'),'A cancellation whose abort failed keeps the file');assert.equal(c.receipts.get('file:job-one').state,'writing','... and stays uncertain, not cancelled'); }
 { const c=fixture();c.closeError=true;await assert.rejects(c.exporter.write(job(),'blob:close'),/EXPORT_UNCERTAIN/);assert.equal(c.dir.entries.get('SavedImages').entries.get('author').entries.get('photo.png').bytes.length,140001,'An uncertain close keeps the committed bytes'); }
 { const c=fixture();c.removeError=Object.assign(Error('must never delete'),{name:'NoModificationAllowedError'});c.writeError=Object.assign(Error('disk full'),{name:'QuotaExceededError'});await assert.rejects(c.exporter.write(job(),'blob:kept'),/DIRECTORY_WRITE_FAILED/);
   const parent=c.dir.entries.get('SavedImages').entries.get('author');assert(parent.entries.has('photo.png'),'A failed chosen-folder export retains its unproven empty target');assert.equal((await c.store.orphans()).length,0,'No unsafe automatic deletion intent is created');
   c.writeError=null;await createExporter(c.deps).write(job('later'),'blob:later');assert.deepEqual([...parent.entries.keys()],['photo.png','photo (1).png'],'Retry writes to a free name without deleting the retained path'); }
 { const c=fixture(),release=c.hold(),pending=c.exporter.write(job(),'blob:replacement-identity');pending.catch(()=>{});
   await until(()=>c.dir.entries.get('SavedImages')?.entries.get('author')?.entries.has('photo.png'));const parent=c.dir.entries.get('SavedImages').entries.get('author'),old=parent.entries.get('photo.png');
   const replacement=new old.constructor('photo.png');replacement.modified=old.modified;parent.entries.set('photo.png',replacement);
   const stop=c.exporter.abort('job-one');release();await assert.rejects(pending,/CANCELLED/);await stop;
   assert.equal(parent.entries.get('photo.png'),replacement,'A distinct empty file with the same timestamp is never deleted'); }
 // EXPORT-CONCURRENCY: a stalled large write no longer holds back an unrelated export; same-name exports still get distinct names.
 { const c=fixture();let stall;const stalled=new Promise(r=>stall=r);
   c.deps.file=async id=>id!=='job-big'?c.source:Object.assign(new Blob([new Uint8Array(c.source.size)]),{stream:()=>new ReadableStream({async pull(ctl){await stalled;ctl.enqueue(new Uint8Array(c.source.size));ctl.close();}})});
   const exporter=createExporter(c.deps),slow=exporter.write(job('big'),'blob:big'),started=Date.now();await until(()=>c.receipts.has('file:job-big'));
   await exporter.write(job('small'),'blob:small');assert.equal(c.receipts.get('file:job-small').state,'complete','A small export completes while a large one is stalled');
   assert.deepEqual([...c.dir.entries.get('SavedImages').entries.get('author').entries.keys()],['photo.png','photo (1).png'],'Concurrent same-name exports claim distinct names');
   stall();await slow;assert.equal(c.receipts.get('file:job-big').state,'complete');assert(Date.now()-started<2000); }
 let stored={},completed=0;const makeTracker=()=>ImageSaverFeedbackTracker.createTracker({storage:{get:async()=>stored,set:async(k,v)=>stored=structuredClone(v)},genId:()=> 'op-file',getDownloadItem:async()=>null,getFileExportItem:async()=>({state:'complete',filename:'real (1).png',fileSize:140001,output:{mime:'image/png',type:'pic',evidence:'verified_mime'}}),onFinished:()=>completed++,now:()=>Date.now()});
 const tracker=makeTracker();await tracker.ready();const op=await tracker.begin({sourceUrl:'https://example.test/a.png'});await tracker.stage(op,'saving');
 const recovered=makeTracker();await recovered.ready();assert.equal((await recovered.get(op)).state,'complete');assert.equal((await recovered.get(op)).filename,'real (1).png');assert.equal(completed,1);assert.equal(await recovered.completeFile(op,{state:'complete',fileSize:140001},{}),false,'No repeated success/statistics');


 // DIRECTORY-RECOVERY-02: production manager + directory exporter share receipts; only filesystem handles and worker termination are modeled.
 // Jobs and receipts arise from enqueue/write, never seeded expected records. A held old context models one that cannot resume after termination.
 function managed(f, state={value:{jobs:[],paused:false}}, counters={stages:0,completed:[]}, exporter=createExporter(f.deps)){
  let serial=0,stopped=false;
  const deps={store:{get:async()=>structuredClone(state.value),set:async v=>{state.value=structuredClone(v);}},id:()=>`directory-${++serial}`,
   sleep:async()=>stopped?new Promise(()=>{}):new Promise(r=>setTimeout(r,2)),stage:async()=>{counters.stages++;return {size:f.source.size,mime:'image/png'};},verify:async()=>true,
   fileUrl:async id=>'blob:directory/'+id,remove:async id=>{(counters.removed ||= []).push(id);},
   export:(url,filename,j)=>exporter.write(j,url),search:(id,url)=>exporter.search(id,url),abort:id=>exporter.abort(id),cancelExport:id=>exporter.abort(id.slice(5)),
   complete:async(j,item)=>counters.completed.push({id:j.id,filename:item.filename}),error:e=>{throw e;}};
  const manager=MediaLatchDownloads.createManager(deps);
  return {manager,state,counters,exporter,stop(){stopped=true;}};
 }
 const directoryCases=[];
 const checkDirectory=async(name,run)=>{try{await run();directoryCases.push(name);console.log('PASS directory recovery '+name);}catch(e){process.exitCode=1;console.error('FAIL directory recovery '+name+': '+e.message);}};
 const options={url:'https://media.test/chosen.png?signature=EXACT',filename:'SavedImages/author/photo.png'},destination={directoryId:'directory-selected'};
 await checkDirectory('folder79 actual manager snapshot keeps private exact media-preview receipt after restart',async()=>{
   const f=fixture(),live=managed(f),release=f.hold();await live.manager.ready;
   const accepted=live.manager.enqueue(options,{...destination,op:'op-folder79-original'});accepted.catch(()=>{});
   await until(()=>f.receipts.size===1);
   assert(!('directoryOp' in (await live.manager.list()).jobs[0]),'An uncommitted export has no public directory locator');
   release();await accepted;await live.manager.drain();
   const {jobActions}=await import('../ui/src/core/downloads.js');
   const check=async manager=>{
     const j=(await manager.list()).jobs[0];assert.equal(j.downloadId,null,'Private receipt IDs never become public Chrome IDs');
     assert(!('directoryOp' in j));assert.deepEqual(jobActions(j),[]);assert.equal(manager.previewOperation(j.id,j.op),'op-folder79-original');
     assert(!JSON.stringify(j).includes('directory-selected') && !JSON.stringify(j).includes('SavedImages/') && !JSON.stringify(j).includes('signature=EXACT'),'Snapshot reveals no directory handle, ID, path or signed URL');
     assert.equal(manager.routedFolder(j.id,j.op),'SavedImages/author','The exact private job can report its relative folder');
     assert.equal(manager.routedFolder(j.id,'foreign-op'),'','A stale operation cannot get the folder');
     assert.equal((await f.exporter.preview('file:'+j.id,manager.previewOperation(j.id,j.op))).size,140001);return j;
   };
   const fresh=await check(live.manager);assert(!('directoryOp' in live.state.value.jobs[0]),'Capability is derived, not a storage migration');
   const reopened=managed(f,live.state,live.counters);await reopened.manager.ready;await check(reopened.manager);
   // A restored feedback attempt may have a newer op; the receipt still belongs to the original export operation.
   live.state.value.jobs[0].op='op-folder79-recovered';
   const recovered=managed(f,live.state,live.counters);await recovered.manager.ready;const after=await check(recovered.manager);
   assert.equal(after.op,'op-folder79-recovered');assert.equal(recovered.manager.previewOperation(after.id,after.op),'op-folder79-original');
   await assert.rejects(f.exporter.preview('file:'+after.id,after.op),/PREVIEW_UNAVAILABLE/);
 });
 await checkDirectory('restored access after worker restart retries retained bytes into the original folder',async()=>{
  const f=fixture();f.permission='denied';const first=managed(f);await first.manager.ready;
  await assert.rejects(first.manager.enqueue(options,destination),/DIRECTORY_ACCESS_REQUIRED/);await first.manager.drain();
  assert.equal(first.state.value.jobs[0].prepared,true);assert.equal(f.receipts.size,0);assert.equal(f.dir.entries.size,0);
  const next=managed(f,first.state,first.counters);await next.manager.ready;f.permission='granted';
  await next.manager.command('retry',first.state.value.jobs[0].id);await next.manager.drain();
  const j=(await next.manager.list()).jobs[0];assert.equal(j.state,'complete');assert.equal(j.ready,false);assert.equal(next.counters.stages,1);assert.equal(next.counters.completed.length,1);
  assert.equal(next.state.value.jobs[0].directoryId,'directory-selected');assert.equal(f.receipts.size,1);
  const parent=f.dir.entries.get('SavedImages').entries.get('author');assert.deepEqual([...parent.entries.keys()],['photo.png']);assert(parent.entries.get('photo.png').bytes.equals(Buffer.from(await f.source.arrayBuffer())));
 });
 for(const denied of [false,true])await checkDirectory('commit before receipt persistence '+(denied?'retains bytes until access returns':'restores the collision-adjusted filename'),async()=>{
  const f=fixture();await f.exporter.write(job('existing'),'blob:existing');
  const put=f.store.put;let committed=false;f.store.put=async r=>{if(r.id!=='file:job-existing'&&r.state==='complete'){committed=true;await new Promise(()=>{});}return put(r);};
  const first=managed(f);await first.manager.ready;first.manager.enqueue(options,destination).catch(()=>{});await until(()=>committed);first.stop();
  assert.equal(first.state.value.jobs[0].state,'exporting');assert.equal(first.state.value.jobs[0].prepared,true);
  const id=first.state.value.jobs[0].id;assert.equal(f.receipts.get('file:'+id).state,'writing');
  f.store.put=put;if(denied)f.permission='denied';const next=managed(f,first.state,first.counters);await next.manager.ready;
  if(denied){assert.equal((await next.manager.list()).jobs[0].error,'EXPORT_UNCERTAIN');assert.equal((await next.manager.list()).jobs[0].ready,true);await assert.rejects(next.manager.command('retry',id),/EXPORT_UNCERTAIN/);f.permission='granted';await next.manager.command('retry',id);await next.manager.drain();}
  const j=(await next.manager.list()).jobs[0];assert.equal(j.state,'complete');assert.equal(j.filename,'photo (1).png');assert.equal(j.ready,false);
  assert.equal(first.counters.stages,1);assert.deepEqual(first.counters.completed,[{id,filename:'SavedImages/author/photo (1).png'}]);
  const parent=f.dir.entries.get('SavedImages').entries.get('author');assert.deepEqual([...parent.entries.keys()],['photo.png','photo (1).png']);assert(parent.entries.get('photo (1).png').bytes.equals(parent.entries.get('photo.png').bytes));
  const reopened=managed(f,next.state,next.counters);await reopened.manager.ready;assert.equal((await reopened.manager.list()).jobs[0].filename,'photo (1).png');assert.equal(first.counters.completed.length,1,'no repeated terminal success');
 });
 await checkDirectory('interruption before close stays uncertain without refetch or duplicate write',async()=>{
  const f=fixture();f.hold();const first=managed(f);await first.manager.ready;first.manager.enqueue(options,destination).catch(()=>{});
  await until(()=>f.receipts.size===1);first.stop();const next=managed(f,first.state,first.counters);await next.manager.ready;
  const j=(await next.manager.list()).jobs[0];assert.equal(j.error,'EXPORT_UNCERTAIN');assert.equal(j.ready,true);await assert.rejects(next.manager.command('retry',j.id),/EXPORT_UNCERTAIN/);
  assert.equal(first.counters.stages,1);assert.equal(first.counters.completed.length,0);assert.equal(f.receipts.size,1);
  const parent=f.dir.entries.get('SavedImages').entries.get('author');assert.deepEqual([...parent.entries.keys()],['photo.png']);assert.equal(parent.entries.get('photo.png').bytes.length,0);
 });

 await checkDirectory('persisted cancellation before manager settlement remains cancelled after restart',async()=>{
  const f=fixture(),release=f.hold(),exporter=createExporter(f.deps);let cancelled=false;
  const isolated={...exporter,write:async(...args)=>{try{return await exporter.write(...args);}catch(e){if(e.message==='CANCELLED'){cancelled=true;await new Promise(()=>{});}throw e;}}};
  const first=managed(f,undefined,undefined,isolated);await first.manager.ready;first.manager.enqueue(options,destination).catch(()=>{});await until(()=>f.receipts.size===1);
  const id=first.state.value.jobs[0].id,cancelling=first.manager.command('cancel',id);release();await cancelling;await until(()=>cancelled);first.stop();
  assert.equal(first.state.value.jobs[0].state,'exporting');assert.equal(f.receipts.get('file:'+id).state,'cancelled');
  const next=managed(f,first.state,first.counters);await next.manager.ready;
  const j=(await next.manager.list()).jobs[0];assert.equal(j.state,'cancelled');assert.equal(j.error,'CANCELLED');assert.equal(j.ready,false);assert.equal(next.state.value.jobs[0].source,'');
  await assert.rejects(next.manager.command('retry',id),/INVALID_STATE/);assert.equal(first.counters.completed.length,0);assert.equal(first.counters.stages,1);
 });

 console.log('Directory recovery regressions: '+directoryCases.length+'/6');

 console.log('PASS: directory streaming, collision safety, permission refusal, cancellation, uncertain export and feedback restart');
})().catch(e=>{console.error(e);process.exitCode=1;});
