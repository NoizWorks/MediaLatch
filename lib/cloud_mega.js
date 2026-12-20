// Offscreen bridge: one disposable crypto Worker per operation. Termination also stops SDK timers and releases its keys.
(function(root){
  const RECEIPT=['parent','name','filename','marker','hash','phase','maybe'];
  function createBridge(d){
    return function request(action,input,{signal,save,progress}={}){
      if(signal?.aborted)return Promise.reject(Error('CANCELLED'));
      const w=d.worker();
      return new Promise((resolve,reject)=>{
        let done=false;
        const finish=(error,value)=>{if(done)return;done=true;clearTimeout(timer);signal?.removeEventListener('abort',abort);w.terminate();error?reject(error):resolve(value);};
        const abort=()=>finish(Error('CANCELLED'));
        const timer=setTimeout(()=>finish(Error('CLOUD_UNAVAILABLE')),action==='upload'?1800000:action==='login'?120000:60000);
        signal?.addEventListener('abort',abort,{once:true});
        w.onerror=()=>finish(Error('CLOUD_UNAVAILABLE'));
        w.onmessage=async e=>{
          const m=e.data;if(done || !m || typeof m!=='object')return;
          if(m.event==='done')return finish(null,m.result);
          if(m.event==='error')return finish(Error(root.MediaLatchCloud.CODES.includes(m.code)?m.code:'CLOUD_UNAVAILABLE'));
          if(m.event==='progress' && Number.isSafeInteger(m.sent) && m.sent>=0 && m.sent<=input.blob?.size)progress?.(m.sent);
          if(m.event==='save'){
            try{
              const r=m.receipt;
              if(!save || !r || r.id!==input.r?.id || r.size!==input.r.size || typeof r.parent!=='string' || !/^[A-Za-z0-9_-]{8,24}$/.test(r.parent) ||
                typeof r.name!=='string' || !r.name || /[\\/\x00-\x1f]/.test(r.name) || typeof r.filename!=='string' || r.filename.length>240 || r.filename.split('/').at(-1)!==r.name || !/^[0-9a-f-]{36}$/.test(r.marker) || !/^[0-9a-f]{64}$/.test(r.hash) || r.phase!=='put' || r.maybe!==true)throw Error('CLOUD_PROTOCOL');
              await save(Object.fromEntries(RECEIPT.map(k=>[k,r[k]])));
              if(!done)w.postMessage({action:'ack',ok:true});
            }catch(_){if(!done)w.postMessage({action:'ack',ok:false});}
          }
        };
        try{w.postMessage({action,input});}catch(_){finish(Error('CLOUD_PROTOCOL'));}
      });
    };
  }
  function createMega(d){
    const request=async(action,payload={},hooks={})=>{
      try{return await d.mega(action,{session:await d.token(),account:d.account,...payload},{signal:d.signal,...hooks});}
      catch(e){if(e.message==='CLOUD_AUTH_FAILED')await d.token(true);throw e;}
    };
    return {
      begin:async()=>{},
      run:async(r,blob,h,parts)=>d.serial('mega|'+d.cachePrefix,async()=>{
        await request('upload',{r,blob,parts},{save:async delta=>{Object.assign(r,delta);await h.save();},progress:h.progress});
      }),
      reconcile:async r=>(await request('reconcile',{r})).verdict,
      capacity:async()=>{const q=await request('capacity'),C=root.MediaLatchCloud,total=C.byteCount(q.total,'number'),used=C.byteCount(q.used,'number');return total===null || used===null?{state:'unknown'}:{state:'ok',used,total};}
    };
  }
  root.MediaLatchCloudMega={createBridge,createMega};
})(globalThis);
