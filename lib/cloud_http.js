// Bounded HTTP for the cloud providers: credentials omitted, no redirects, per-request timeout, bounded body, bounded transient retry.
// Authorization is attached only to a URL that passes the exact vendor endpoint check; provider text never becomes an error message.
(function(root){
  const MAX_TEXT=262144, MAX_WAIT=30000;
  function createHttp(d){
    async function sleep(ms,signal){
      if(signal?.aborted)throw Error('CANCELLED');
      let timer,onAbort;
      try{await new Promise((resolve,reject)=>{
        onAbort=()=>reject(Error('CANCELLED'));
        signal?.addEventListener('abort',onAbort,{once:true});
        if(d.sleep)Promise.resolve().then(()=>{if(signal?.aborted)throw Error('CANCELLED');return d.sleep(ms,signal);}).then(resolve,reject);
        else timer=setTimeout(resolve,ms);
      });}finally{if(timer!==undefined)clearTimeout(timer);signal?.removeEventListener('abort',onAbort);}
    }
    const wait=attempt=>Math.min(8000,1000*2**attempt);
    async function text(res){
      if(!res.body?.getReader){const t=await res.text();if(t.length>MAX_TEXT)throw Error('CLOUD_PROTOCOL');return t;}
      const reader=res.body.getReader(),decoder=new TextDecoder();let out='',size=0;
      while(true){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>MAX_TEXT){await reader.cancel().catch(()=>{});throw Error('CLOUD_PROTOCOL');}out+=decoder.decode(value,{stream:true});}
      return out+decoder.decode();
    }
    const retryAfter=res=>{const v=res.headers.get('retry-after');if(/^\d{1,6}$/.test(v||''))return Number(v)*1000;const at=Date.parse(v||'');return Number.isFinite(at)?Math.max(0,at-Date.now()):null;};
    /**
     * o: { url, method, headers, body, signal, timeout, retry, auth:{scheme,token(force)}, api, session }
     * Returns { status, headers, body } (body: parsed JSON or null) for every non-retried status; the caller classifies it.
     * Throws a catalogue code: CANCELLED, CLOUD_PROTOCOL, CLOUD_RATE_LIMIT, CLOUD_RECONNECT_REQUIRED, CLOUD_UNAVAILABLE ({network:true}).
     */
    async function call(o){
      const C=root.MediaLatchCloud;let forced=false;
      if(o.session ? !C.driveSession(o.url) : !o.api || !C.apiUrl(o.api,o.url))throw Error('CLOUD_PROTOCOL');
      for(let attempt=0;;attempt++){
        if(o.signal?.aborted)throw Error('CANCELLED');
        const headers={...o.headers};
        if(o.auth)headers.Authorization=o.auth.scheme+' '+await o.auth.token(forced);
        let res;
        try{
          const timeout=AbortSignal.timeout(o.timeout || 30000);
          res=await d.fetch(o.url,{method:o.method || 'GET',headers,body:o.body,credentials:'omit',redirect:'error',cache:'no-store',referrerPolicy:'no-referrer',signal:o.signal?AbortSignal.any([o.signal,timeout]):timeout});
        }catch(_){
          if(o.signal?.aborted)throw Error('CANCELLED');
          if(o.retry!==false && attempt<3){await sleep(wait(attempt),o.signal);continue;}
          throw Object.assign(Error('CLOUD_UNAVAILABLE'),{network:true});
        }
        if(res.status===401 && o.auth){if(!forced){forced=true;attempt--;await res.body?.cancel?.().catch(()=>{});continue;}throw Error('CLOUD_RECONNECT_REQUIRED');}
        if((res.status===429 || res.status===500 || res.status===502 || res.status===503 || res.status===504) && o.retry!==false){
          const after=retryAfter(res);await res.body?.cancel?.().catch(()=>{});
          if(after!==null && after>MAX_WAIT)throw Object.assign(Error('CLOUD_RATE_LIMIT'),{retryAt:Date.now()+Math.min(after,86400000)});
          if(attempt<3){await sleep(after!==null?Math.max(after,500):wait(attempt),o.signal);continue;}
          if(res.status===429)throw Error('CLOUD_RATE_LIMIT');
          return {status:res.status,headers:res.headers,body:null};
        }
        let body=null;
        try{const t=await text(res);if(t)body=JSON.parse(t);}catch(e){if(e.message==='CLOUD_PROTOCOL')throw e;body=null;}
        return {status:res.status,headers:res.headers,body};
      }
    }
    return {call,text};
  }
  root.MediaLatchCloudHttp={createHttp};
})(globalThis);
