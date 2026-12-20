// Offscreen disk-backed staging: a bounded chunk is written before the next is read.
(function(root) {
  // Receiving speed is measured over about this many recent milliseconds (not the lifetime average).
  const RATE_WINDOW = 2000;
  const ZIP_MAX = 150 * 1024 ** 2;
  const ZIP_EXPANDED_MAX = 512 * 1024 ** 2;
  const frameName = name => typeof name === 'string' && name.length > 0 && name.length <= 255 && !/[/\\:\p{Cc}]|\.\./u.test(name);

  // Validate classic, single-disk ZIPs without inflating or rewriting any entry.
  async function validateZip(file, names, signal) {
    const invalid = () => { throw Error('INVALID_CONTAINER'); };
    if (!Array.isArray(names) || !names.length || names.length > 600 || !names.every(frameName) ||
        new Set(names).size !== names.length || file.size < 22 || file.size > ZIP_MAX) invalid();
    const expected = new Set(names), ranges = [], entries = new Map();
    const view = async (at, size) => {
      signal?.throwIfAborted();
      if (at < 0 || at + size > file.size) invalid();
      return new DataView(await file.slice(at, at + size).arrayBuffer());
    };
    const u16 = (v, i) => v.getUint16(i, true), u32 = (v, i) => v.getUint32(i, true);
    const checkExtra = async (at, length) => {
      if (!length) return;
      const extra = await view(at,length);
      for (let i=0; i<length;) {
        if (i+4>length) invalid();
        // ZIP64 and alternate path/link records can override fields already checked here.
        if ([0x0001,0x000d,0x7075,0x756e].includes(u16(extra,i))) invalid();
        i += 4+u16(extra,i+2);
        if (i>length) invalid();
      }
    };
    const tailAt = Math.max(0, file.size - 65557);
    const tail = await view(tailAt, file.size - tailAt);
    let end = tail.byteLength - 22;
    for (; end >= 0; end--) {
      if (u32(tail, end) === 0x06054b50 && end + 22 + u16(tail, end + 20) === tail.byteLength) break;
    }
    if (end < 0 || u16(tail, end + 4) || u16(tail, end + 6) ||
        u16(tail, end + 8) !== names.length || u16(tail, end + 10) !== names.length) invalid();
    const central = u32(tail, end + 16), centralEnd = tailAt + end;
    if (central + u32(tail, end + 12) !== centralEnd) invalid();
    let at = central, expanded = 0;
    for (let i = 0; i < names.length; i++) {
      if (at + 46 > centralEnd) invalid();
      const entry = await view(at, 46);
      const flags = u16(entry, 8), method = u16(entry, 10);
      const crc = u32(entry, 16), compressed = u32(entry, 20), size = u32(entry, 24);
      const length = u16(entry, 28), localAt = u32(entry, 42);
      const next = at + 46 + length + u16(entry, 30) + u16(entry, 32);
      expanded += size;
      const attributes = u32(entry, 38), unixType = attributes >>> 16 & 0xf000;
      if (u32(entry, 0) !== 0x02014b50 || u16(entry, 34) || (flags & ~0x080e) ||
          (attributes & 0x18) || (unixType && unixType!==0x8000) ||
          (method !== 0 && method !== 8) || (method === 0 && compressed !== size) ||
          !size || !compressed || expanded > ZIP_EXPANDED_MAX || !length || length > 1020 ||
          next > centralEnd || localAt + 30 + length > central) invalid();
      const raw = new Uint8Array((await view(at + 46, length)).buffer);
      let name;
      try { name = new TextDecoder('utf-8', {fatal:true,ignoreBOM:true}).decode(raw); } catch { invalid(); }
      if (!expected.delete(name)) invalid();
      const local = await view(localAt, 30);
      const dataOffset = localAt + 30 + length + u16(local, 28);
      let dataEnd = dataOffset + compressed;
      if (u32(local, 0) !== 0x04034b50 || u16(local, 6) !== flags || u16(local, 8) !== method ||
          u16(local, 26) !== length || dataEnd > central) invalid();
      const localName = new Uint8Array((await view(localAt + 30, length)).buffer);
      if (raw.some((byte, index) => byte !== localName[index])) invalid();
      await checkExtra(at+46+length,u16(entry,30));
      await checkExtra(localAt+30+length,u16(local,28));
      const matches = (record, offset) => u32(record, offset) === crc &&
        u32(record, offset + 4) === compressed && u32(record, offset + 8) === size;
      if (flags & 8) {
        if (dataEnd + 12 > central) invalid();
        const descriptor = await view(dataEnd, Math.min(16, central - dataEnd));
        if (matches(descriptor, 0)) dataEnd += 12;
        else if (descriptor.byteLength === 16 && u32(descriptor, 0) === 0x08074b50 && matches(descriptor, 4)) dataEnd += 16;
        else invalid();
        if (!(matches(local, 14) || (!u32(local, 14) && !u32(local, 18) && !u32(local, 22)))) invalid();
      } else if (!matches(local, 14)) invalid();
      ranges.push([localAt, dataEnd]);
      entries.set(name,{name,method,dataOffset,compressedSize:compressed,uncompressedSize:size});
      at = next;
    }
    if (at !== centralEnd) invalid();
    let cursor = 0;
    for (const [start, endAt] of ranges.sort((a,b) => a[0] - b[0])) {
      if (start !== cursor) invalid();
      cursor = endAt;
    }
    if (cursor !== central) invalid();
    return entries;
  }
  function createStaging(d) {
    const now = d.now || Date.now;
    const active = new Map(), urls = new Map(), cancelled = new Set();
    const valid = id => {if(typeof id !== 'string' || !/^job-[a-zA-Z0-9-]{1,80}$/.test(id)) throw Error('INVALID_JOB');return id;};
    const directory = async () => (await d.directory()).getDirectoryHandle('medialatch-downloads',{create:true});
    const claim=m=>({ 'image/jpg':'image/jpeg','video/x-m4v':'video/mp4','image/vnd.microsoft.icon':'image/x-icon' }[m] || (/^(image|video|audio)\//.test(m)?m:''));
    const sniff=p=>p[0]===66 && p[1]===77?'image/bmp':p[0]===0 && p[1]===0 && p[2]===1 && p[3]===0?'image/x-icon':String.fromCharCode(...p.subarray(0,4))==='OggS'?'application/ogg':String.fromCharCode(...p.subarray(4,12))==='ftypqt  '?'video/quicktime':d.sniff(p);
    const intact=(prefix,size,mime)=>size>=({ 'image/jpeg':32,'image/png':45,'image/gif':14,'image/webp':20,'video/webm':12,'video/mp4':32,'video/quicktime':32,'image/svg+xml':4,'image/avif':32,'image/bmp':26,'image/x-icon':22,'application/ogg':28 }[mime]||64) && !d.malformed(prefix,size);
    async function removeEntry(name) {
      try{await (await directory()).removeEntry(name);}catch(e){if(e.name !== 'NotFoundError')throw e;}
    }
    async function remove(id, keepFrame = false) {
      valid(id); const url=urls.get(id); if(url){d.revoke(url);urls.delete(id);}
      let failure;for(const name of [id,id+'.image'])try{await removeEntry(name);}catch(e){failure ||= e;}
      if(!keepFrame)try{await root.MediaLatchFrameFiles?.remove(d.directory,id);}catch(e){failure ||= e;}
      if(failure)throw failure;
    }
    async function deliveryFile(id,converted=false) {
      valid(id);return (await (await directory()).getFileHandle(converted?id+'.image':id)).getFile();
    }
    async function fileUrl(id,mime,onFile,converted=false) {
      valid(id); if(urls.has(id) && !onFile)return urls.get(id);
      const file=await deliveryFile(id,converted);
      if(!file.size)throw Error('EMPTY_BODY');
      // A preview is optional and never delays or fails export. It owns a separate local URL.
      try{onFile?.(file);}catch{}
      if(urls.has(id))return urls.get(id);
      const url=d.url(new Blob([file],{type:mime}));urls.set(id,url);return url;
    }
    async function stage(job, progress = () => {}, {signal, zipTable = false} = {}) {
      valid(job.id);
      if(active.has(job.id))throw Error('STAGING_BUSY');
      if(cancelled.has(job.attempt))throw Error('CANCELLED');
      const json = job.artifact?.kind === 'json';
      const frame = root.MediaLatchFrameFiles?.jobId(job.source);
      if (frame && (frame !== job.id || job.expectedMime !== root.MediaLatchFrameFiles.mime(frame) || job.artifact)) throw Error('INVALID_SOURCE');
      const source = json || frame ? null : new URL(job.source);
      const network = source && ['http:','https:'].includes(source.protocol);
      const fallback = job.fallbackUrl;
      if (fallback && (!network || job.artifact || typeof fallback !== 'string' ||
          !root.MediaLatchSources.allows(fallback, job.selectedPage))) throw Error('INVALID_SOURCE');
      if(source){
        if(source.username || source.password || network && !root.MediaLatchSources.allows(job.source, job.selectedPage))throw Error('INVALID_SOURCE');
        if(source.protocol==='blob:' && source.origin !== d.origin)throw Error('FOREIGN_BLOB');
        if(!network && source.protocol!=='blob:' && !/^data:(image|video)\//.test(job.source))throw Error('INVALID_SOURCE');
        if(job.artifact && (!network || job.artifact.kind!=='zip'))throw Error('INVALID_SOURCE');
      }
      const controller=new AbortController();let stopped;const done=new Promise(r=>stopped=r);active.set(job.id,{controller,done});
      const abort = () => controller.abort();
      signal?.addEventListener('abort',abort,{once:true});
      if(signal?.aborted)abort();
      const receive = async () => {
        try { return await stageAttempt(job, progress, controller, network, job.retries > 0, zipTable); }
        catch (error) {
          if (!network || controller.signal.aborted || !error.retryableTransfer) throw error;
        }
        await progress({state:'receiving',received:0,total:null,speed:0,speedAt:null});
        return stageAttempt(job, progress, controller, network, true, zipTable);
      };
      try {
        try { return await receive(); }
        catch (error) {
          if (fallback && fallback !== job.source && !controller.signal.aborted &&
              (error.status === 403 || error.status === 404 || error.message === 'INVALID_MEDIA')) {
            await progress({state:'receiving',received:0,total:null,speed:0,speedAt:null});
            const result = await stageAttempt({...job, source:fallback, fallbackUrl:''}, progress, controller, true, false);
            return {...result, fallbackUsed:true};
          }
          throw error;
        }
      } finally { signal?.removeEventListener('abort',abort);controller.abort();active.delete(job.id);stopped(); }
    }
    async function stageAttempt(job, progress, controller, network, reload, zipTable) {
      let writer, reader, received=0, prefix=new Uint8Array(0), timer, saved=false, timedOut=false, transient=false, touched=false;
      // Phase timings for the opt-in journal (numbers only): the wait for headers, for the first byte, the body transfer and the final checks.
      const t0=Date.now(), timing={};let tBody=t0;
      // An optional per-job body cap (Pixiv: 50 MiB) bounds the bytes actually received, whatever the headers say.
      const configured=Number.isSafeInteger(job.maxBytes) && job.maxBytes>0 ? job.maxBytes : Infinity;
      const zip=job.artifact?.kind==='zip', json=job.artifact?.kind==='json';
      const max=Math.min(configured,zip?ZIP_MAX:json?65536:Infinity);
      const resetTimeout=()=>{clearTimeout(timer);timer=setTimeout(()=>{timedOut=true;controller.abort();},60000);};
      const retryable = code => Object.assign(Error(code), {retryableTransfer:true});
      const transfer = async callback => {
        try { return await callback(); }
        catch (error) { if(network && error?.name==='TypeError')throw retryable(error.message);throw error; }
      };
      try {
        if(controller.signal.aborted)throw Error('CANCELLED');
        resetTimeout();
        if(json && (typeof job.artifact.text!=='string' || job.artifact.text.length>max))throw Error('INVALID_ARTIFACT');
        const frame=root.MediaLatchFrameFiles?.jobId(job.source);
        const response=frame ? new Response(await root.MediaLatchFrameFiles.read(d.directory,job.source,job.id)) : json ? new Response(job.artifact.text) : await transfer(()=>d.fetch(job.source,{
          credentials:'include',redirect:'error',signal:controller.signal,...(reload?{cache:'reload'}:{})
        }));
        timing.headersMs=Date.now()-t0;
        reader=response.body?.getReader();
        if(response.status===429) {
          const retry=response.headers.get('retry-after');
          const delay=/^\d+$/.test(retry||'')?Number(retry)*1000:Date.parse(retry||'')-Date.now();
          throw Object.assign(Error('RATE_LIMIT'), {retryAt:Number.isFinite(delay) && delay>=0?Date.now()+Math.min(delay,86400000):null});
        }
        if(network && [500,502,503,504].includes(response.status))throw retryable('HTTP_ERROR');
        if(!response.ok || response.status===206)throw Object.assign(Error(response.status===403 || response.status===401?'AUTH_REQUIRED':'HTTP_ERROR'), {status:response.status});
        const length=Number(response.headers.get('content-length'));
        const total= !response.headers.get('content-encoding') && Number.isSafeInteger(length) && length>0 ? length : null;
        // Browser estimates may be privacy-padded, not enforced limits. The filesystem's QuotaExceededError remains authoritative.
        if(max && total && total>max)throw Error('SIZE_EXCEEDED');
        const handle=await (await directory()).getFileHandle(job.id,{create:true});
        touched=true;
        writer=await handle.createWritable();
        if(!reader)throw Error('EMPTY_BODY');
        // [time, received] at each notification; the oldest kept one is about RATE_WINDOW old. speedAt is the producer's sample time.
        const samples=[[now(),0]];let notified=0;
        while(true) {
          resetTimeout();const {done,value}=await transfer(()=>reader.read());if(done)break;
          if(timing.firstByteMs===undefined)timing.firstByteMs=Date.now()-t0;
        if(controller.signal.aborted)throw Error(timedOut?'NETWORK_TIMEOUT':'CANCELLED');
          received+=value.byteLength;
          if(max && received>max)throw Error('SIZE_EXCEEDED');
          if(total && received>total)throw Error('INCOMPLETE_BODY');
          if(prefix.length<4096){const n=value.subarray(0,4096-prefix.length), p=new Uint8Array(prefix.length+n.length);p.set(prefix);p.set(n,prefix.length);prefix=p;}
          await writer.write(value);
          const t=now();
          if(t-notified>=250){notified=t;samples.push([t,received]);while(samples.length>2 && t-samples[1][0]>=RATE_WINDOW)samples.shift();
            const [t0,r0]=samples[0];await progress({state:'receiving',received,total,speed:Math.max(0,Math.round((received-r0)*1000/Math.max(1,t-t0))),speedAt:t});}
        }
        clearTimeout(timer);
        tBody=Date.now();timing.bodyMs=tBody-t0-(timing.firstByteMs??timing.headersMs);
        if(controller.signal.aborted)throw Error(timedOut?'NETWORK_TIMEOUT':'CANCELLED');
        if(!received)throw Error('EMPTY_BODY');
        if(total && total!==received)throw network ? retryable('INCOMPLETE_BODY') : Error('INCOMPLETE_BODY');
        await progress({state:'validating',received,total,speed:0});
        if(controller.signal.aborted)throw Error(timedOut?'NETWORK_TIMEOUT':'CANCELLED');
        const detected=job.artifact?'':sniff(prefix), expected=claim(job.expectedMime||'');
        const mime=zip?'application/zip':json?'application/json':detected==='application/ogg' && /^(audio|video)\/ogg$/.test(expected)?expected:detected;
        if(!job.artifact && (!mime || !intact(prefix,received,detected) || (expected && mime!==expected)))throw Error('INVALID_MEDIA');
        await writer.close();writer=null;
        const file=await (await (await directory()).getFileHandle(job.id)).getFile();
        if(file.size!==received)throw Error('INCOMPLETE_BODY');
        const zipEntries = zip ? await validateZip(file,job.artifact.entries,controller.signal) : null;
        if(controller.signal.aborted)throw Error(timedOut?'NETWORK_TIMEOUT':'CANCELLED');
        let delivery={size:received,mime},conversionFallback;
        await removeEntry(job.id+'.image');
        if(!job.artifact && ['auto','png','jpeg'].includes(job.imageConversion) && ['image/webp','image/avif'].includes(mime)){
          let output;
          try{output=await root.MediaLatchImageConvert.convert(new Blob([file],{type:mime}),job.imageConversion);}
          catch(e){conversionFallback=['CONVERT_UNSUPPORTED','CONVERT_INVALID'].includes(e?.message)?e.message:'CONVERT_FAILED';}
          if(controller.signal.aborted)throw Error(timedOut?'NETWORK_TIMEOUT':'CANCELLED');
          if(output){
            let copy;
            try{
              copy=await (await (await directory()).getFileHandle(job.id+'.image',{create:true})).createWritable();
              await copy.write(output);await copy.close();copy=null;
              const stored=await (await (await directory()).getFileHandle(job.id+'.image')).getFile();
              const prefix=new Uint8Array(await stored.slice(0,4096).arrayBuffer()),detected=sniff(prefix);
              if(stored.size!==output.size || detected!==output.type || !intact(prefix,stored.size,detected))throw Error('INVALID_MEDIA');
              delivery={size:stored.size,mime:output.type,converted:true};
            }catch(e){if(copy)await copy.abort().catch(()=>{});await removeEntry(job.id+'.image');if(controller.signal.aborted)throw Error('CANCELLED');conversionFallback='CONVERT_COPY_FAILED';}
          }
        }
        if(controller.signal.aborted)throw Error(timedOut?'NETWORK_TIMEOUT':'CANCELLED');
        // A restaged file replaces the snapshot behind any previously exposed object URL.
        const previous=urls.get(job.id);if(previous){d.revoke(previous);urls.delete(job.id);}
        timing.validateMs=Date.now()-tBody;
        saved=true;return {...delivery,...(conversionFallback?{conversionFallback}:{}),...(zipTable?{zipEntries}:{}),timing};
      }catch(e){
        if(e.name==='QuotaExceededError')throw Error('STORAGE_QUOTA');
        if(controller.signal.aborted)throw Error(timedOut?'NETWORK_TIMEOUT':'CANCELLED');
        transient=!!e.retryableTransfer || Boolean(job.fallbackUrl && (e.status===403 || e.status===404 || e.message==='INVALID_MEDIA'));
        throw e;
      }finally{
        clearTimeout(timer);
        if(reader)await reader.cancel().catch(()=>{});
        if(writer)await writer.abort().catch(()=>{});
        if(!saved && (touched || !transient))await remove(job.id,true).catch(()=>{if(transient)throw Error('STAGING_CLEANUP_FAILED');});
      }
    }
    return {stage,fileUrl,deliveryFile,remove,async verify(id,size,mime,artifact,converted=false){
      let file;
      try {file=await deliveryFile(id,converted);}
      catch(e) {if(e.name==='NotFoundError')return false;throw e;}
      if(file.size!==size)return false;
      if(artifact?.kind==='zip'){
        try{await validateZip(file,artifact.entries);return mime==='application/zip';}
        catch(error){if(error.message==='INVALID_CONTAINER')return false;throw error;}
      }
      if(artifact?.kind==='json')return mime==='application/json' && await file.text()===artifact.text;
      const prefix=new Uint8Array(await file.slice(0,4096).arrayBuffer());
      const detected=sniff(prefix);
      return file.size===size && intact(prefix,size,detected) && (detected===mime || detected==='application/ogg' && /^(audio|video)\/ogg$/.test(mime));
    },async abort(id,attempt){
      valid(id);if(attempt){cancelled.add(attempt);if(cancelled.size>200)cancelled.delete(cancelled.values().next().value);}
      const entry=active.get(id);entry?.controller.abort();await entry?.done;
    }};
  }
  root.MediaLatchStaging={createStaging};
})(globalThis);
