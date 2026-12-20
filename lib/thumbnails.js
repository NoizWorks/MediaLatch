// Private disposable thumbnail and original caches, kept separately from job state and export receipts.
(function(root) {
  const ID=/^job-[a-zA-Z0-9-]{1,80}$/;
  const MAX_CHARS=22000, MAX_ENTRIES=2048, MAX_GALLERY_CHARS=180000, MAX_BYTES=32*1024*1024;
  function valid(data,large=false) {
    if(typeof data!=="string" || data.length>(large===true?MAX_GALLERY_CHARS:MAX_CHARS) || !/^data:image\/webp;base64,[A-Za-z0-9+/]+={0,2}$/.test(data))return false;
    try { const bytes=atob(data.slice(23));return bytes.slice(0,4)==='RIFF' && bytes.slice(8,12)==='WEBP'; } catch{return false;}
  }
  function database(idb) {
    let opened;
    const db=()=>opened || (opened=new Promise((resolve,reject)=>{
      const q=idb.open('medialatch-thumbnails',1);
      q.onupgradeneeded=()=>q.result.createObjectStore('previews',{keyPath:'id'});
      let blocked=false;q.onblocked=()=>{blocked=true;opened=null;reject(Error('PREVIEW_STORAGE_BLOCKED'));};
      q.onsuccess=()=>{if(blocked){q.result.close();return;}q.result.onversionchange=()=>{q.result.close();opened=null;};resolve(q.result);};q.onerror=()=>{opened=null;reject(q.error);};
    }));
    async function transact(mode,work) {
      const b=await db();return new Promise((resolve,reject)=>{
        const t=b.transaction('previews',mode);let value;
        t.oncomplete=()=>resolve(value);t.onabort=t.onerror=()=>reject(t.error || Error('PREVIEW_STORAGE'));
        work(t.objectStore('previews'),v=>{value=v;});
      });
    }
    return {
      get:id=>transact('readonly',(s,done)=>{const q=s.get(id);q.onsuccess=()=>done(q.result);}),
      all:()=>transact('readonly',(s,done)=>{const q=s.getAll();q.onsuccess=()=>done(q.result);}),
      put:entry=>transact('readwrite',s=>{
        s.put(entry);const q=s.getAll();q.onsuccess=()=>{
          const rows=q.result.sort((a,b)=>b.createdAt-a.createdAt || a.id.localeCompare(b.id));
          let bytes=0;for(const [index,row] of rows.entries()){bytes+=(row.data?.length || 0)+(row.large?.length || 0);if(index>=MAX_ENTRIES || bytes>MAX_BYTES)s.delete(row.id);}
        };
      }),
      remove:id=>transact('readwrite',s=>s.delete(id)),
      stats:()=>transact('readonly',(s,done)=>{const q=s.getAll();q.onsuccess=()=>done({count:q.result.length,bytes:q.result.reduce((n,r)=>n+(r.data?.length || 0)+(r.large?.length || 0),0)});}),
      clear:()=>transact('readwrite',s=>s.clear()),
      prune:live=>transact('readwrite',s=>{const owned=new Map(live.map(j=>[j.id,j.op])),q=s.getAll();q.onsuccess=()=>{for(const row of q.result)if(owned.get(row.id)!==row.op || !valid(row.data))s.delete(row.id);else if(row.large && !valid(row.large,true)){delete row.large;s.put(row);}};})
    };
  }
  // Every cache mutation is serialized with deletion, including a late decoder reply.
  function create(d) {
    let chain=Promise.resolve();const pending=new Map();
    const serial=f=>{const p=chain.then(f);chain=p.catch(()=>{});return p;};
    const release=p=>{clearTimeout(p.timer);void Promise.resolve(d.release(p.owner)).catch(()=>{});};
    function cancel(id) {for(const [token,p] of pending)if(p.id===id){pending.delete(token);release(p);}}
    return {
      begin(id,op) {
        if(!ID.test(id) || typeof op!=='string' || !op || pending.size>=4)return '';
        cancel(id);const token=d.id(),owner=d.acquire();
        const p={id,op,owner,timer:setTimeout(()=>{pending.delete(token);release(p);},20000)};
        pending.set(token,p);return token;
      },
      finish(token,data,large,hash) {
        const p=pending.get(token);if(!p)return Promise.resolve();pending.delete(token);clearTimeout(p.timer);
        return serial(async()=>{
          if(valid(data) && await d.belongs(p.id,p.op)){
            const previous=await d.store.get(p.id), fingerprint=/^[0-9a-f]{16}$/.test(hash)?hash:previous?.op===p.op && /^[0-9a-f]{16}$/.test(previous.hash)?previous.hash:null;
            await d.store.put({id:p.id,op:p.op,data,...valid(large,true)?{large}:{},...fingerprint?{hash:fingerprint}:{},createdAt:Date.now()});d.changed(p.id,p.op);
          }
        }).finally(()=>release(p));
      },
      get:(id,op,large=false)=>serial(async()=>{
        if(!ID.test(String(id)) || typeof op!=='string' || !await d.belongs(id,op))return null;
        const row=await d.store.get(id),data=large===true?row?.large:row?.data;return row?.op===op && valid(data,large)?data:null;
      }),
      similar:(id,op,jobs)=>serial(async()=>{
        if(!ID.test(String(id)) || typeof op!=='string' || !Array.isArray(jobs))return [];
        const eligible=jobs.filter(j=>j.state==='complete' && !j.archived), target=eligible.find(j=>j.id===id && j.op===op);
        if(!target || !await d.belongs(id,op))return [];
        const rows=await d.store.all(),source=rows.find(r=>r.id===id && r.op===op);
        if(!/^[0-9a-f]{16}$/.test(source?.hash))return [];
        const owned=new Map(eligible.map(j=>[j.id,j])), nibbles=Array.from(source.hash,c=>parseInt(c,16)), counts=[0,1,1,2,1,2,2,3,1,2,2,3,2,3,3,4], matches=[];
        for(const row of rows){
          const job=owned.get(row.id);if(!job || row.id===id || row.op!==job.op || !/^[0-9a-f]{16}$/.test(row.hash))continue;
          let distance=0;for(let i=0;i<16 && distance<=10;i++)distance+=counts[nibbles[i]^parseInt(row.hash[i],16)];
          if(distance<=10)matches.push({id:job.id,op:job.op,filename:job.filename,distance});
        }
        return matches.sort((a,b)=>a.distance-b.distance || a.id.localeCompare(b.id)).slice(0,20);
      }),
      forget(id) {if(!ID.test(String(id)))return Promise.resolve();cancel(id);return serial(()=>d.store.remove(id));},
      stats:()=>serial(()=>d.store.stats()),
      clear(){for(const p of [...pending.values()])cancel(p.id);return serial(()=>d.store.clear());},
      prune:live=>serial(()=>d.store.prune(live))
    };
  }
  // Exact original bytes (images and MP4); disposable preview data, never an export receipt or download authority.
  const ORIGINAL_LIMITS={file:128*1024*1024,total:512*1024*1024,entries:256,age:30*24*60*60*1000};
  const CACHE_LIMIT_KEY='previewCacheLimitMiB', CACHE_LIMITS=Object.freeze([512,1024,2048,5120,10240,null]);
  async function cacheLimit() {
    const local=root.chrome?.storage?.local;
    if(!local)return {limit:512,bytes:ORIGINAL_LIMITS.total};
    const prefs=await local.get({[CACHE_LIMIT_KEY]:512}),value=prefs[CACHE_LIMIT_KEY];
    const limit=CACHE_LIMITS.includes(value)?value:512;
    return {limit,bytes:limit===null?Infinity:limit*1024*1024};
  }
  const imageMime=mime=>['image/jpeg','image/png','image/gif','image/webp','image/avif','image/bmp'].includes(mime);
  // What the original viewer may show: an image above, or MP4 played by the browser's own <video>. No SVG/HTML or other containers.
  const originalMime=mime=>imageMime(mime) || mime==='video/mp4';
  const originalStores=new WeakMap();
  function originals(idb) {
    if(originalStores.has(idb))return originalStores.get(idb);
    let opened,mutations=Promise.resolve();
    // The worker's prune and the offscreen writer must hold the same origin-wide budget lock.
    const mutate=work=>{const pending=mutations.then(()=>root.navigator?.locks?root.navigator.locks.request('medialatch-original-previews',work):work());mutations=pending.catch(()=>{});return pending};
    const open=()=>opened || (opened=new Promise((resolve,reject)=>{
      const request=idb.open('medialatch-original-previews',1);let failed=false;
      request.onupgradeneeded=()=>request.result.createObjectStore('files',{keyPath:'id'});
      request.onerror=()=>{opened=null;reject(request.error)};
      request.onblocked=()=>{failed=true;opened=null;reject(Error('PREVIEW_STORAGE_BLOCKED'))};
      request.onsuccess=()=>{if(failed){request.result.close();return}request.result.onversionchange=()=>{request.result.close();opened=null};resolve(request.result)};
    }));
    const run=async(mode,work)=>{const db=await open();return new Promise((resolve,reject)=>{
      const tx=db.transaction('files',mode),store=tx.objectStore('files');let value;
      tx.oncomplete=()=>resolve(value);tx.onabort=tx.onerror=()=>reject(tx.error || Error('PREVIEW_STORAGE'));
      work(store,v=>{value=v});
    })};
    const cache={
      async put(id,op,file,mime) {
        if(!ID.test(id) || typeof op!=='string' || !op || !originalMime(mime) || !file?.size || file.size>ORIGINAL_LIMITS.file)return false;
        return mutate(async()=>{const budget=await cacheLimit();
        return run('readwrite',(store,done)=>{
          const now=Date.now(),query=store.getAll();query.onsuccess=()=>{
            const rows=[{id,op,file:file.slice(0,file.size,mime),createdAt:now},...query.result.filter(row=>row.id!==id)].sort((a,b)=>b.createdAt-a.createdAt);
            let total=0,count=0;
            for(const row of rows){total+=row.file.size;if(++count>ORIGINAL_LIMITS.entries || total>budget.bytes || now-row.createdAt>ORIGINAL_LIMITS.age)store.delete(row.id);else if(row.id===id)store.put(row)}
            done(true);
          };
        })});
      },
      get:(id,op)=>run('readonly',(store,done)=>{const query=store.get(id);query.onsuccess=()=>{const row=query.result;done(row?.op===op && originalMime(row.file?.type) && Date.now()-row.createdAt<=ORIGINAL_LIMITS.age?row.file:null)}}),
      remove:(id,op)=>run('readwrite',store=>{if(op===undefined)store.delete(id);else {const query=store.get(id);query.onsuccess=()=>{if(query.result?.op===op)store.delete(id)}}}),
      stats:()=>run('readonly',(store,done)=>{const q=store.getAll();q.onsuccess=()=>done({count:q.result.length,bytes:q.result.reduce((n,r)=>n+(r.file?.size || 0),0)});}),
      clear:()=>run('readwrite',store=>store.clear()),
      async trim() {
        return mutate(async()=>{const budget=await cacheLimit();
        return run('readwrite',store=>{const query=store.getAll();query.onsuccess=()=>{
          const rows=query.result.sort((a,b)=>b.createdAt-a.createdAt);let bytes=0,count=0;
          for(const row of rows){if(Date.now()-row.createdAt>ORIGINAL_LIMITS.age){store.delete(row.id);continue}bytes+=row.file?.size || 0;if(++count>ORIGINAL_LIMITS.entries || bytes>budget.bytes)store.delete(row.id)}
        }})});
      },
      prune:live=>run('readwrite',store=>{const owned=new Map(live.map(j=>[j.id,j.op])),query=store.getAll();query.onsuccess=()=>{for(const row of query.result)if(Date.now()-row.createdAt>ORIGINAL_LIMITS.age || owned.get(row.id)!==row.op)store.delete(row.id)}})
    };
    originalStores.set(idb,cache);return cache;
  }
  root.MediaLatchThumbnails={valid,database,create,MAX_CHARS,MAX_ENTRIES,MAX_GALLERY_CHARS,MAX_BYTES,originals,imageMime,originalMime,ORIGINAL_LIMITS,CACHE_LIMIT_KEY,CACHE_LIMITS,cacheLimit};
})(globalThis);
