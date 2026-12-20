// Cloud export of an already validated staged file (offscreen document). write() records a durable private receipt and returns its own id at
// once; the upload then runs detached and is reported through search(), the same contract the manager polls for browser and folder exports,
// so a long upload never depends on one runtime message staying open. Receipt states:
//   uploading | complete | failed (known, nothing stored: retry is safe) | cancelled | uncertain (the outcome could not be proven)
(function(root){
  function createCloudExporter(d){
    const C=root.MediaLatchCloud,active=new Map(),chains=new Map(),claims=new Map();
    const http=root.MediaLatchCloudHttp.createHttp({fetch:d.fetch,sleep:d.sleep});
    const now=d.now || Date.now;
    const serial=(key,fn)=>{const p=(chains.get(key) || Promise.resolve()).then(fn);const tail=p.catch(()=>{});chains.set(key,tail);tail.then(()=>{if(chains.get(key)===tail)chains.delete(key);});return p;};
    const release=id=>{for(const [k,v] of claims)if(v===id)claims.delete(k);};
    const item=(r,state)=>({id:r.id,state:state || (r.state==='complete'?'complete':r.state==='cancelled' || r.state==='failed'?'interrupted':'unknown'),error:state==='in_progress' || r.state==='complete'?'':r.state==='cancelled'?'CANCELLED':r.state==='failed'?(r.error || 'CLOUD_UPLOAD_FAILED'):'EXPORT_UNCERTAIN',filename:r.filename,fileSize:r.size,bytesReceived:r.state==='complete'?r.size:Math.min(r.size,r.sent || 0),...(Number.isSafeInteger(r.manualPublishedAt)?{manualPublication:true}:{})});
    function client(r,signal){
      const prefix=C.cachePrefix(r.provider,r.issuer,r.account),key=(parent,name)=>prefix+parent+'\u0000'+name;
      const base={http,store:d.store,FolderPath:d.FolderPath,sleep:d.sleep,signal,account:r.account,root:r.root,cachePrefix:prefix,token:force=>d.token(r.provider,r.account,r.issuer,force),serial,
        claim:(parent,name,id)=>claims.set(key(parent,name),id),claimed:(parent,name)=>claims.has(key(parent,name)),delivery:r.delivery};
      if(r.provider==='mega')return root.MediaLatchCloudMega.createMega({...base,mega:d.mega});
      if(r.provider==='telegram')return root.MediaLatchCloudTelegram.createTelegram({...base,issuer:r.issuer,fetch:d.fetch,telegram:d.telegram});
      return r.provider==='google_drive'?root.MediaLatchCloudDrive.createDrive(base):root.MediaLatchCloudYandex.createYandex({...base,clientId:r.issuer,put:d.put,digest:d.digest});
    }
    async function save(r){await d.store.put({...r});}
    // The detached upload. Every exit writes the receipt's outcome; nothing here can throw into the caller.
    function start(r){
      if(active.has(r.id))return;
      const control=new AbortController();let stopped;const done=new Promise(resolve=>stopped=resolve);
      const entry={control,done,revoked:'',r};active.set(r.id,entry);
      void (async()=>{
        try{
          const blob=await d.file(r.jobId,r.converted===true);
          if(blob.size!==r.size || blob.size<=0)throw Error('PREPARED_FILE_MISSING');
          const c=client(r,control.signal);
          await c.begin();
          await c.run(r,blob,{save:()=>save(r),progress:n=>{r.sent=n;}},C.parts(r.plan,d.FolderPath));
          r.state='complete';r.sent=r.size;r.error='';
        }catch(e){
          const code=entry.revoked || C.code(e,'CLOUD_UPLOAD_FAILED');
          r.state=code==='EXPORT_UNCERTAIN'?'uncertain':control.signal.aborted && !entry.revoked?'cancelled':'failed';
          r.error=r.state==='failed'?code:'';
          // A request may have committed before it failed or was cancelled (r.maybe): the provider is asked about the exact object before anything
          // else is reported. A confirmed file stays saved; an unprovable one is uncertain; nothing there leaves the failure or cancellation as it is.
          if(r.maybe && r.state!=='uncertain'){
            try{
              const verdict=await client(r,AbortSignal.timeout(30000)).reconcile(r,await d.file(r.jobId,r.converted===true));
              if(verdict==='complete'){r.state='complete';r.sent=r.size;r.error='';}else if(verdict==='unknown' || r.provider!=='google_drive')r.state='uncertain',r.error='';
            }catch(_){r.state='uncertain';r.error='';}
          }
        }
        try{await save(r);}catch(_){/* the next search() reads the receipt as it was last stored */}
      })().finally(()=>{active.delete(r.id);release(r.id);stopped();});
    }
    async function receiptOf(id,url){return C.isCloudId(id)?d.store.receipt(id):url?d.store.byUrl(url):null;}
    // Inspection may reconcile a result, but never starts or resumes an upload (including during cancellation or Check export).
    async function inspect(r){
      if(r.state==='uploading'){
        if(r.provider!=='google_drive' && r.phase!=='put')return;
        try{if(await client(r,AbortSignal.timeout(60000)).reconcile(r,await d.file(r.jobId,r.converted===true))==='complete'){r.state='complete';r.sent=r.size;r.error='';await save(r);return;}}catch(_){}
        if(r.provider==='google_drive' && !r.cancelRequested)return;
        r.state=r.maybe || r.phase==='put'?'uncertain':'cancelled';await save(r);return;
      }
      if(r.state==='uncertain'){
        // Only a positive match settles Yandex. Drive may retry with its SAME preallocated file id.
        try{
          const verdict=await client(r,AbortSignal.timeout(60000)).reconcile(r,await d.file(r.jobId,r.converted===true));
          if(verdict==='complete'){r.state='complete';r.sent=r.size;r.error='';await save(r);}
          else if(verdict==='absent' && r.provider==='google_drive'){r.state='failed';r.error='CLOUD_UPLOAD_FAILED';await save(r);}
        }catch(_){/* still unproven */}
      }
    }
    async function search(id,url){
      const found=await receiptOf(id,url);if(!found)return null;
      if(active.has(found.id))return item(active.get(found.id).r,'in_progress');
      const inspectReceipt=async r=>{
        if(!r)return null;
        if(active.has(r.id))return item(active.get(r.id).r,'in_progress');
        if(r.state==='uploading' || r.state==='uncertain')await inspect(r);
        return item(r,r.state==='uploading'?'in_progress':undefined);
      };
      return found.provider==='telegram'?serial('receipt|'+found.id,async()=>inspectReceipt(await d.store.receipt(found.id))):inspectReceipt(found);
    }
    async function markPublished(id,op,destination){
      if(!C.isCloudId(id) || !C.validDestination(destination) || destination.provider!=='telegram')throw Error('INVALID_DESTINATION');
      return serial('receipt|'+id,async()=>{
        const r=await d.store.receipt(id);
        if(!r || r.jobId!==id.slice(6) || !op || r.op!==op || r.provider!=='telegram' || ['account','issuer','root'].some(key=>r[key]!==destination[key]) ||
          r.delivery!==(destination.delivery || 'document') || active.has(id))throw Error('INVALID_STATE');
        if(r.state==='complete')return item(r);
        if(r.state!=='uncertain' || r.maybe!==true || !r.filename)throw Error('INVALID_STATE');
        r.state='complete';r.sent=r.size;r.error='';r.manualPublishedAt=now();
        await save(r);return item(r);
      });
    }
    async function resume(id,url){
      return serial('receipt|'+id,async()=>{
        const r=await receiptOf(id,url);if(!r || active.has(r.id))return;
        if(r.state==='uploading' && !r.cancelRequested){if(r.provider==='google_drive' || r.phase!=='put')start(r);}
      });
    }
    async function write(job,url){return serial('receipt|cloud:'+job.id,async()=>{
      const id='cloud:'+job.id;
      if(!C.isCloudId(id) || !C.validDestination(job.destination))throw Error('INVALID_DESTINATION');
      if(active.has(id))throw Error('EXPORT_BUSY');
      const old=await d.store.receipt(id);
      if(old){
        if(old.provider!==job.destination.provider || old.account!==job.destination.account || old.issuer!==job.destination.issuer || (old.root ?? C.ROOT[old.provider])!==job.destination.root || (old.delivery || 'document')!==(job.destination.delivery || 'document') || old.plan!==job.filename || old.size!==job.total || old.mime!==job.mime || (old.converted===true)!==(job.converted===true))throw Error('INVALID_DESTINATION');
        if(old.state==='complete')return id;
        // Only a receipt that proves nothing was stored may be replaced; anything unproven keeps blocking a second upload.
        if(old.state!=='failed' && old.state!=='cancelled')throw Error('EXPORT_UNCERTAIN');
      }
      C.parts(job.filename,d.FolderPath);
      const source=await d.file(job.id,job.converted===true);
      if(source.size!==job.total || source.size<=0)throw Error('PREPARED_FILE_MISSING');
      const r={...(old?.provider==='google_drive'?old:{}),id,op:job.op,jobId:job.id,provider:job.destination.provider,account:job.destination.account,issuer:job.destination.issuer,root:job.destination.root,...(job.destination.provider==='telegram'?{delivery:job.destination.delivery || 'document'}:{}),plan:job.filename,filename:old?.provider==='google_drive'?old.filename:job.filename,exportUrl:url,size:source.size,mime:job.mime,...(job.converted===true?{converted:true}:{}),state:'uploading',sent:0,createdAt:old?.createdAt || now(),cancelRequested:false};
      await d.store.put(r);
      start(r);
      return id;
    });}
    async function abort(jobId){return serial('receipt|cloud:'+jobId,async()=>{
      const id='cloud:'+jobId,e=active.get(id),r=e?.r || await d.store.receipt(id);
      if(r && r.state!=='complete'){r.cancelRequested=true;await save(r);}
      e?.control.abort();await e?.done;
      if(!e && r?.state==='uploading'){
        r.state=r.maybe || r.phase==='put'?'uncertain':'cancelled';await save(r);
      }
    });}
    /** Disconnect stops active uploads; a proven remote commit still wins, an unproven write remains uncertain. */
    async function revoke(provider,code='CLOUD_NOT_CONNECTED'){
      const waits=[];
      for(const [id,e] of active){const r=await d.store.receipt(id).catch(()=>null);if(r?.provider===provider){e.revoked=code;e.control.abort();waits.push(e.done);}}
      await Promise.all(waits);
    }
    return {write,search,markPublished,resume,abort,revoke};
  }
  root.MediaLatchCloudExport={createCloudExporter};
})(globalThis);
