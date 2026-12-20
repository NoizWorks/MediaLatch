// Yandex Disk client (scope cloud_api:disk.app_folder): app-relative paths (app:/...), create-folder, upload link then one PUT, metadata.
// The documented PUT is not resumable and carries no Authorization. A PUT whose outcome is unknown is reconciled only by an exact
// SHA-256 match: it is never repeated and never counted on size alone.
// Contracts: yandex.com/dev/disk-api/doc/en/{concepts/quickstart,reference/upload,reference/create-folder}.
(function(root){
  const SHA_MAX=32*1048576;
  const emailLabel=v=>typeof v==='string' && v.length<=254 && /^[^\s@]+@[^\s@]+$/.test(v)?v:'';
  const hex=buf=>[...new Uint8Array(buf)].map(b=>b.toString(16).padStart(2,'0')).join('');
  // FIPS 180-4 SHA-256, fed in 1 MiB slices: large reconciliation must not copy the whole video into RAM.
  async function sha256(blob,signal){
    const k=new Uint32Array([0x428a2f98,0x71374491,0xb5c0fbcf,0xe9b5dba5,0x3956c25b,0x59f111f1,0x923f82a4,0xab1c5ed5,0xd807aa98,0x12835b01,0x243185be,0x550c7dc3,0x72be5d74,0x80deb1fe,0x9bdc06a7,0xc19bf174,0xe49b69c1,0xefbe4786,0x0fc19dc6,0x240ca1cc,0x2de92c6f,0x4a7484aa,0x5cb0a9dc,0x76f988da,0x983e5152,0xa831c66d,0xb00327c8,0xbf597fc7,0xc6e00bf3,0xd5a79147,0x06ca6351,0x14292967,0x27b70a85,0x2e1b2138,0x4d2c6dfc,0x53380d13,0x650a7354,0x766a0abb,0x81c2c92e,0x92722c85,0xa2bfe8a1,0xa81a664b,0xc24b8b70,0xc76c51a3,0xd192e819,0xd6990624,0xf40e3585,0x106aa070,0x19a4c116,0x1e376c08,0x2748774c,0x34b0bcb5,0x391c0cb3,0x4ed8aa4a,0x5b9cca4f,0x682e6ff3,0x748f82ee,0x78a5636f,0x84c87814,0x8cc70208,0x90befffa,0xa4506ceb,0xbef9a3f7,0xc67178f2]);
    const h=new Uint32Array([0x6a09e667,0xbb67ae85,0x3c6ef372,0xa54ff53a,0x510e527f,0x9b05688c,0x1f83d9ab,0x5be0cd19]),w=new Uint32Array(64);
    const rot=(x,n)=>(x>>>n)|(x<<(32-n));
    function block(bytes,at){
      for(let i=0;i<16;i++){const n=at+i*4;w[i]=(bytes[n]<<24)|(bytes[n+1]<<16)|(bytes[n+2]<<8)|bytes[n+3];}
      for(let i=16;i<64;i++){const a=w[i-15],b=w[i-2];w[i]=w[i-16]+(rot(a,7)^rot(a,18)^(a>>>3))+w[i-7]+(rot(b,17)^rot(b,19)^(b>>>10));}
      let [a,b,c,d,e,f,g,v]=h;
      for(let i=0;i<64;i++){
        const t1=(v+(rot(e,6)^rot(e,11)^rot(e,25))+((e&f)^(~e&g))+k[i]+w[i])|0,t2=((rot(a,2)^rot(a,13)^rot(a,22))+((a&b)^(a&c)^(b&c)))|0;
        v=g;g=f;f=e;e=(d+t1)|0;d=c;c=b;b=a;a=(t1+t2)|0;
      }
      h[0]+=a;h[1]+=b;h[2]+=c;h[3]+=d;h[4]+=e;h[5]+=f;h[6]+=g;h[7]+=v;
    }
    let tail=new Uint8Array();
    for(let offset=0;offset<blob.size;offset+=1048576){
      if(signal?.aborted)throw Error('CANCELLED');
      const bytes=new Uint8Array(await blob.slice(offset,offset+1048576).arrayBuffer());
      for(let i=0;i+64<=bytes.length;i+=64)block(bytes,i);
      tail=bytes.slice(bytes.length-bytes.length%64);
      await new Promise(resolve=>setTimeout(resolve,0));
    }
    if(signal?.aborted)throw Error('CANCELLED');
    const pad=new Uint8Array(tail.length<56?64:128);pad.set(tail);pad[tail.length]=128;
    const view=new DataView(pad.buffer);view.setUint32(pad.length-8,Math.floor(blob.size/0x20000000));view.setUint32(pad.length-4,(blob.size*8)>>>0);
    for(let i=0;i<pad.length;i+=64)block(pad,i);
    return [...h].map(n=>n.toString(16).padStart(8,'0')).join('');
  }
  function createYandex(d){
    const C=root.MediaLatchCloud,http=d.http,sleep=d.sleep || (ms=>new Promise(r=>setTimeout(r,ms)));
    const auth={scheme:'OAuth',token:force=>d.token(force)};
    const known=path=>d.cachePrefix+path;
    const diskPath=segments=>'app:/'+segments.join('/');
    function fail(res,fallback){
      if(res.status===429)return Error('CLOUD_RATE_LIMIT');
      if(res.status===507)return Error('CLOUD_QUOTA');
      if(res.status===403)return Error('CLOUD_AUTH_FAILED');
      if(res.status>=500)return Error('CLOUD_UNAVAILABLE');
      return Error(fallback);
    }
    const errorName=res=>String(res.body?.error || '');
    const api=(method,path,query)=>http.call({url:'https://cloud-api.yandex.net/v1/disk/'+path+'?'+new URLSearchParams(query),method,api:'yandex_disk',auth,signal:d.signal});
    async function identity(){
      const res=await http.call({url:'https://login.yandex.ru/info?format=json',api:'yandex_login',auth,signal:d.signal});
      const b=res.body;
      if(res.status!==200 || !b || typeof b.id!=='string' || !C.ACCOUNT.test(b.id))throw res.status===200?Error('CLOUD_PROTOCOL'):fail(res,'CLOUD_AUTH_FAILED');
      // The issuing application is part of the identity: its client id must be well-formed and, when one is pinned, exactly that one.
      if(typeof b.client_id!=='string' || !/^[0-9a-f]{32}$/.test(b.client_id) || (d.clientId && b.client_id!==d.clientId))throw Error(d.clientId && d.account?'CLOUD_ACCOUNT_CHANGED':'CLOUD_AUTH_FAILED');
      return {id:b.id,label:emailLabel(b.default_email),clientId:b.client_id};
    }
    /** Read-only: the Disk API accepts the credential and its application folder answers. This proves read access, never write permission. */
    async function probe(){
      const res=await api('GET','resources',{path:'app:/',fields:'path,type'});
      if(res.status===200 || res.status===404)return;
      throw fail(res,'CLOUD_AUTH_FAILED');
    }
    async function begin(){if((await identity()).id!==d.account)throw Error('CLOUD_ACCOUNT_CHANGED');}
    /** Advisory Disk capacity (GET /v1/disk/: total_space, used_space). Whether cloud_api:disk.app_folder may read it is unverified: 403 is "denied", never a lost connection. */
    async function capacity(){
      let res;
      try{res=await http.call({url:'https://cloud-api.yandex.net/v1/disk/',api:'yandex_disk',auth,signal:d.signal,retry:false,timeout:15000});}
      catch(e){if(e.message==='CLOUD_UNAVAILABLE' || e.message==='CLOUD_RATE_LIMIT')return {state:'unavailable'};if(e.message==='CLOUD_PROTOCOL')return {state:'unknown'};throw e;}
      if(res.status===403)return {state:'denied'};
      if(res.status===429 || res.status>=500)return {state:'unavailable'};
      const b=res.status===200?res.body:null,total=b && typeof b==='object'?C.byteCount(b.total_space,'number'):null,used=total===null?null:C.byteCount(b.used_space,'number');
      return used===null?{state:'unknown'}:{state:'ok',used,total};
    }
    /** Creates the missing levels in order; one level at a time per path, remembered per account so a steady state costs no requests. */
    async function folders(segments,fresh){
      for(let i=1;i<=segments.length;i++){
        const path=diskPath(segments.slice(0,i));
        await d.serial(known(path),async()=>{
          if(!fresh && await d.store.folder(known(path)))return;
          const res=await api('PUT','resources',{path});
          if(res.status!==201 && !(res.status===409 && errorName(res)==='DiskPathPointsToExistentDirectoryError'))throw res.status===409?Error('CLOUD_FOLDER_FAILED'):fail(res,'CLOUD_FOLDER_FAILED');
          await d.store.setFolder({key:known(path),id:path});
        });
      }
    }
    /** Upload link of the first free name. overwrite=false makes the provider, not this code, refuse an existing file. */
    async function link(r,parts){
      const dir=parts.slice(0,-1),name=parts.at(-1),dot=name.lastIndexOf('.'),stem=dot>0?name.slice(0,dot):name,ext=dot>0?name.slice(dot):'';
      const units=d.FolderPath.LIMITS.relativePath-dir.join('/').length-(dir.length?1:0);
      for(let n=0;n<50;n++){
        const candidate=d.FolderPath.fitName(stem,n?` (${n})${ext}`:ext,units);if(!candidate)break;
        if(d.claimed(dir.join('/'),candidate))continue;
        const path=diskPath([...dir,candidate]);
        const res=await api('GET','resources/upload',{path,overwrite:'false'});
        if(res.status===409 && errorName(res)==='DiskResourceAlreadyExistsError')continue;
        if(res.status===409 || res.status===404)throw Object.assign(Error('PARENT_MISSING'),{status:res.status});
        const b=res.body;
        if(res.status!==200 || !b || b.method!=='PUT' || b.templated===true || typeof b.href!=='string' || !C.yandexUpload(b.href))throw res.status===200?Error('CLOUD_PROTOCOL'):fail(res,'CLOUD_UPLOAD_FAILED');
        d.claim(dir.join('/'),candidate,r.id);
        r.name=candidate;r.filename=[...dir,candidate].join('/');r.path=path;
        return b.href;
      }
      throw Error('FILENAME_CONFLICT');
    }
    async function meta(path){
      const res=await api('GET','resources',{path,fields:'type,size,sha256,created'});
      if(res.status===404)return null;
      if(res.status!==200 || !res.body)throw fail(res,'CLOUD_UPLOAD_FAILED');
      return res.body;
    }
    /** complete: the exact bytes are there (SHA-256 equal); absent: nothing at the path; unknown: present or unprovable. */
    async function reconcile(r,blob){
      if(!r.path)return 'absent';
      let m;
      try{m=await meta(r.path);}catch(e){if(e.message==='CANCELLED')throw e;return 'unknown';}
      if(!m)return 'absent';
      if(m.type!=='file' || m.size!==blob.size || typeof m.sha256!=='string' || !/^[a-f0-9]{64}$/i.test(m.sha256))return 'unknown';
      const digest=blob.size<=SHA_MAX?hex(await d.digest(await blob.arrayBuffer())):await sha256(blob,d.signal);
      return m.sha256.toLowerCase()===digest?'complete':'unknown';
    }
    /** Resolves the folder levels and a free name, persisted in the receipt, then the single provider-confirmed PUT. */
    async function run(r,blob,h,parts){
      let href='';
      for(let attempt=0;;attempt++){
        try{await folders(parts.slice(0,-1),attempt>0);href=await link(r,parts);break;}
        catch(e){if(e.message!=='PARENT_MISSING' || attempt)throw e.message==='PARENT_MISSING'?Error('CLOUD_FOLDER_FAILED'):e;await d.store.dropFolders(d.cachePrefix);}
      }
      // Persist before dispatch: a crash or cancellation cannot prove that the provider received no bytes.
      r.phase='put';r.maybe=true;await h.save();
      let result;
      try{
        result=await d.put(href,blob,{signal:d.signal,timeout:1500000});
      }catch(e){
        const verdict=await reconcile(r,blob).catch(()=> 'unknown');
        if(verdict==='complete')return;
        throw Error('EXPORT_UNCERTAIN');
      }
      if(result.status===201)return; // Created: the provider's own confirmation
      if(result.status===202){
        // Accepted, not yet on the Disk: wait a bounded time for the file to appear with exactly these bytes.
        for(let i=0;i<10;i++){await sleep(1500);if(d.signal?.aborted)throw Error('EXPORT_UNCERTAIN');if(await reconcile(r,blob)==='complete')return;}
        throw Error('EXPORT_UNCERTAIN');
      }
      // A gateway/server failure can arrive after committing the file. Absence now is not proof of a failed PUT.
      if(result.status>=500 && result.status!==507){if(await reconcile(r,blob)==='complete')return;throw Error('EXPORT_UNCERTAIN');}
      if(result.status<400 || result.status>=500 && result.status!==507)throw Error('EXPORT_UNCERTAIN');
      r.maybe=false;
      if(result.status===412 || result.status===413)throw Error('CLOUD_UPLOAD_FAILED');
      if(result.status===507)throw Error('CLOUD_QUOTA');
      if(result.status===429)throw Error('CLOUD_RATE_LIMIT');
      throw Error(result.status>=500?'CLOUD_UNAVAILABLE':'CLOUD_UPLOAD_FAILED');
    }
    return {begin,identity,probe,capacity,run,reconcile};
  }
  root.MediaLatchCloudYandex={createYandex,emailLabel,sha256};
})(globalThis);
