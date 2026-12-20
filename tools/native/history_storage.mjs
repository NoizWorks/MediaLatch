// Real IndexedDB cases, evaluated in the disposable native fixture page by extension_http.mjs.
export async function historyStorageCases(){
const results=[],ok=(v,n)=>{if(!v)throw Error(n);results.push(n);};
const legacy={paused:true,batches:[{id:'legacy-batch',slots:[{s:'saved',job:'job-0'}]}],jobs:Array.from({length:5000},(_,i)=>({id:'job-'+i,op:'op-'+i,state:'complete',filename:'image-'+i+'.png',createdAt:i,received:1,total:1,source:i===0?'https://media.test/exact?sig=private':'',sourceKey:'identity-'+i}))};
const tx=(db,stores,mode,fn)=>new Promise((resolve,reject)=>{const t=db.transaction(stores,mode),r=fn(t);t.oncomplete=()=>resolve(r?.result);t.onabort=t.onerror=()=>reject(Error('ABORT'));});
const interrupted='medialatch-downloads-interrupted',first=await new Promise((resolve,reject)=>{const q=indexedDB.open(interrupted,1);q.onupgradeneeded=()=>q.result.createObjectStore('jobs');q.onsuccess=()=>resolve(q.result);q.onerror=reject;});
await tx(first,'jobs','readwrite',t=>t.objectStore('jobs').put(legacy,'current'));first.close();
const putBeforeUpgrade=IDBObjectStore.prototype.put;
IDBObjectStore.prototype.put=function(value,key){const q=putBeforeUpgrade.call(this,value,key);if(this.name==='jobs' && this.transaction.db.name===interrupted && this.transaction.mode==='versionchange')this.transaction.abort();return q;};
const retry=MediaLatchDownloads.database({open:(_name,version)=>indexedDB.open(interrupted,version)});let upgradeFailed=false;
try{await retry.get();}catch{upgradeFailed=true;}finally{IDBObjectStore.prototype.put=putBeforeUpgrade;}
const retainedLegacy=await new Promise((resolve,reject)=>{const q=indexedDB.open(interrupted);q.onsuccess=()=>resolve(q.result);q.onerror=reject;});
ok(upgradeFailed && retainedLegacy.version===1 && JSON.stringify(await tx(retainedLegacy,'jobs','readonly',t=>t.objectStore('jobs').get('current')))===JSON.stringify(legacy),'aborted schema migration preserves the full v1 database');retainedLegacy.close();
ok((await retry.get()).jobs.length===5000,'schema migration retries successfully after an aborted upgrade');
const fresh=MediaLatchDownloads.database({open:(_name,version)=>indexedDB.open('medialatch-downloads-fresh',version)});ok((await fresh.get()).jobs.length===0,'fresh schema2 opens without legacy metadata');
const old=await new Promise((resolve,reject)=>{const r=indexedDB.open('medialatch-downloads',1);r.onupgradeneeded=()=>r.result.createObjectStore('jobs');r.onsuccess=()=>resolve(r.result);r.onerror=reject;});
await tx(old,'jobs','readwrite',t=>t.objectStore('jobs').put(legacy,'current'));old.close();
const store=MediaLatchDownloads.database(indexedDB),read=await store.get();
ok(read.paused===legacy.paused && JSON.stringify(read.jobs)===JSON.stringify(legacy.jobs) && JSON.stringify(read.batches)===JSON.stringify(legacy.batches),'v1 to v2 preserves 5000 private jobs, ordering, pause and batch state');
const db=await new Promise((resolve,reject)=>{const r=indexedDB.open('medialatch-downloads',2);r.onsuccess=()=>resolve(r.result);r.onerror=reject;});
const metadata=await tx(db,'jobs','readonly',t=>t.objectStore('jobs').get('current'));
ok(!metadata.jobs && metadata.nextOrder===5000,'legacy whole-history value replaced atomically by small metadata');
const originalPut=IDBObjectStore.prototype.put;let puts=[];
IDBObjectStore.prototype.put=function(value,key){puts.push({store:this.name,bytes:JSON.stringify(value).length});return originalPut.call(this,value,key);};
const update={...read.jobs[0],state:'receiving',received:99};read.jobs[0]=update;
try{await store.set(read,{upsert:[update]});}finally{IDBObjectStore.prototype.put=originalPut;}
ok(puts.length===2 && puts.some(p=>p.store==='records') && puts.reduce((n,p)=>n+p.bytes,0)<2000,'one job update writes two small values, independent of 5000-record history');
ok((await store.get()).jobs[0].received===99,'delta survives reopening real IndexedDB');
IDBObjectStore.prototype.put=function(value,key){const r=originalPut.call(this,value,key);if(this.name==='records')this.transaction.abort();return r;};
let rejected=false;
try{await store.set({...read,paused:false},{upsert:[{...update,received:123}]});}catch{rejected=true;}finally{IDBObjectStore.prototype.put=originalPut;}
const retained=await store.get();ok(rejected && retained.paused && retained.jobs[0].received===99,'aborted job update rolls back both bytes and metadata');
await store.set({...retained,jobs:retained.jobs.slice(1)},{remove:['job-0']});
ok((await store.get()).jobs.length===4999 && (await store.get()).jobs[0].id==='job-1','delta removal preserves ordering and all other jobs');
await store.set({...retained,jobs:[...retained.jobs,{id:'job-new',createdAt:9000,state:'complete',filename:'new.png'}]},{upsert:[{id:'job-new',createdAt:9000,state:'complete',filename:'new.png'}]});
ok((await store.get()).jobs.at(-1).id==='job-new','new jobs append after migrated history');
const normalized=await store.get();normalized.batches=[];
for(const job of normalized.jobs)Object.assign(job,{prepared:false,source:'',exportUrl:'',sourceKey:job.sourceKey || ''});
await store.set(normalized);
const startupNotices=[];
const start=()=>MediaLatchDownloads.createManager({store,remove:async()=>{},sleep:ms=>new Promise(r=>setTimeout(r,ms)),changed:change=>startupNotices.push(change)});
puts=[];IDBObjectStore.prototype.put=function(value,key){puts.push({store:this.name,bytes:JSON.stringify(value).length});return originalPut.call(this,value,key);};
try{const manager=start();await manager.ready;await manager.drain();}finally{IDBObjectStore.prototype.put=originalPut;}
ok(puts.length===1 && puts[0].store==='jobs' && puts[0].bytes<2000,'unchanged 5000-job startup writes metadata without rewriting real history records');
ok(startupNotices.length===1 && startupNotices[0]===undefined,'startup sends a full initial invalidation with no changed jobs');
const obsolete={...(await store.get()).jobs[0],shareSource:'https://media.test/private?sig=old'};
await store.set(normalized,{upsert:[obsolete]});
puts=[];IDBObjectStore.prototype.put=function(value,key){puts.push({store:this.name,bytes:JSON.stringify(value).length});return originalPut.call(this,value,key);};
try{const manager=start();await manager.ready;await manager.drain();}finally{IDBObjectStore.prototype.put=originalPut;}
ok(puts.length===2 && puts.filter(p=>p.store==='records').length===1 && !('shareSource' in (await store.get()).jobs[0]),'startup persists its single normalized job in real IndexedDB');
ok(startupNotices.length===2 && startupNotices[1]===undefined,'one dirty startup job still sends a full initial invalidation');
const small=MediaLatchThumbnails.database(indexedDB),large=MediaLatchThumbnails.originals(indexedDB);
await small.put({id:'job-cache',op:'cache',createdAt:1,data:'data:image/webp;base64,UklGRjEyMzRXRUJQc2FtcGxl'});await large.put('job-cache','cache',new Blob(['private-preview']),'image/png');
ok((await small.stats()).count===1 && (await large.stats()).bytes===15,'native cache reports stored thumbnail and original bytes');
await Promise.all([small.clear(),large.clear()]);ok((await small.stats()).count===0 && (await large.stats()).count===0 && (await store.get()).jobs.length===5000,'clearing preview stores leaves private history intact');
// The browser's actual canvas/WebP decoder, not only header and dimension doubles.
const picture=document.createElement('canvas');picture.width=1200;picture.height=800;const paint=picture.getContext('2d');
for(let x=0;x<1200;x+=4){paint.fillStyle=x%8?'#f03c72':'#193d70';paint.fillRect(x,0,4,800)}
paint.fillStyle='#fff';paint.font='22px sans-serif';paint.fillText('Fine local preview details',30,80);
const original=await new Promise(resolve=>picture.toBlob(resolve,'image/png')),pair=await MediaLatchThumbnailDecoder.create().render(original,'image/png',true);
ok(MediaLatchThumbnails.valid(pair?.data) && MediaLatchThumbnails.valid(pair?.large,true),'native renderer returns two bounded local WebP renditions');
const bitmap=async data=>{const raw=atob(data.slice(data.indexOf(',')+1));return createImageBitmap(new Blob([Uint8Array.from(raw,c=>c.charCodeAt(0))],{type:'image/webp'}))};
const compact=await bitmap(pair.data),gallery=await bitmap(pair.large);
ok(compact.width===128 && compact.height===85 && gallery.width===640 && gallery.height===427,'native gallery is 640 pixels while compact preview remains 128 pixels');
const sample=document.createElement('canvas');sample.width=640;sample.height=427;const ctx=sample.getContext('2d',{willReadFrequently:true});
const pixels=image=>{ctx.clearRect(0,0,640,427);ctx.drawImage(image,0,0,640,427);return ctx.getImageData(0,0,640,427).data};
const ideal=pixels(picture),error=image=>{const data=pixels(image);let sum=0;for(let i=0;i<data.length;i++)if(i%4!==3)sum+=(data[i]-ideal[i])**2;return sum/(640*427*3)};
const compactError=error(compact),galleryError=error(gallery);
ok(galleryError<compactError*.75,'native gallery preserves substantially more fine detail than enlarged compact preview');
compact.close();gallery.close();picture.width=picture.height=sample.width=sample.height=0;

const previews=await new Promise((resolve,reject)=>{const q=indexedDB.open('medialatch-thumbnails',1);q.onsuccess=()=>resolve(q.result);q.onerror=reject});
const payload='data:image/webp;base64,'+btoa('RIFF1234WEBP'+'x'.repeat(120000)),count=Math.ceil(MediaLatchThumbnails.MAX_BYTES/(pair.data.length+payload.length))+2;
await tx(previews,'previews','readwrite',t=>{for(let i=0;i<count;i++)t.objectStore('previews').put({id:'job-quality-'+i,op:'quality',createdAt:i,data:pair.data,large:payload})});
await small.put({id:'job-quality-new',op:'quality',createdAt:count,data:pair.data,large:payload});
const cacheInfo=await small.stats();ok(cacheInfo.bytes<=MediaLatchThumbnails.MAX_BYTES && !(await small.get('job-quality-0')) && !!(await small.get('job-quality-new')),'native IndexedDB bounds combined compact/gallery payloads and evicts oldest first');
await small.clear();previews.close();
db.close();return results;
}

export async function historyStorageReadback(){
  const state=await MediaLatchDownloads.database(indexedDB).get();
  if(state.jobs.length!==5000 || state.jobs[0].id!=='job-1' || state.jobs.at(-1).id!=='job-new')throw Error('page reload lost migrated/delta history or ordering');
  return 'page reload preserves all migrated/delta records and order';
}
