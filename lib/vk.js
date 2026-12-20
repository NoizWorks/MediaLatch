// VK API 5.199. Credentials stay in the worker; upload URLs carry only VK's upload ticket.
(function(root){
  const VERSION='5.199',CHANNEL=/^vk:-?[1-9][0-9]{0,14}$/;
  const METHODS=new Set(['users.get','groups.get','groups.getById','photos.getWallUploadServer','photos.saveWallPhoto','docs.getWallUploadServer','docs.save','video.save','wall.post','wall.get','wall.getById','wall.edit']);
  const fail=(code,notSent=true)=>Object.assign(Error(code),{notSent});
  const owner=channel=>{if(!CHANNEL.test(channel || ''))throw fail('VK_DESTINATION');const n=Number(channel.slice(3));if(!Number.isSafeInteger(n))throw fail('VK_DESTINATION');return n;};
  const code=n=>[5,27,28,1114,1116,1117,1118,1130].includes(n)?'VK_AUTH':n===6?'VK_RATE_LIMIT':n===14?'VK_CAPTCHA':[7,15,214,200,203].includes(n)?'VK_PERMISSION':'VK_API_ERROR';
  const PRE_PUBLISH=new Set(['wall.get','photos.getWallUploadServer','photos.saveWallPhoto','docs.getWallUploadServer']);
  const BACKOFF=[400,1000],pause=ms=>new Promise(resolve=>setTimeout(resolve,ms));
  async function json(fetch,url,init,timeout=30000){
    const control=new AbortController(),abort=()=>control.abort();init.signal?.addEventListener('abort',abort,{once:true});if(init.signal?.aborted)control.abort();
    const timer=setTimeout(abort,timeout);
    let httpFailure;
    try{
      const r=await fetch(url,{...init,signal:control.signal,redirect:'error',credentials:'omit',cache:'no-store',referrerPolicy:'no-referrer'});
      if(!r.ok){
        httpFailure=Object.assign(fail('VK_UNAVAILABLE',false),{status:r.status,transient:[502,503,504].includes(r.status)});
        if(![400,403].includes(r.status)||!url.startsWith('https://api.vk.ru/method/'))throw httpFailure;
      }
      const reader=r.body?.getReader();if(!reader)throw fail('VK_PROTOCOL',false);
      let size=0;const parts=[];
      for(;;){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>1048576){await reader.cancel();throw fail('VK_PROTOCOL',false);}parts.push(value);}
      const bytes=new Uint8Array(size);let offset=0;for(const part of parts){bytes.set(part,offset);offset+=part.byteLength;}
      const data=JSON.parse(new TextDecoder().decode(bytes));
      if(httpFailure&&code(Number(data?.error?.error_code))!=='VK_AUTH')throw httpFailure;
      return data;
    }catch(e){
      if(httpFailure)throw httpFailure;
      if(/^VK_/.test(e?.message))throw e;
      if(e instanceof SyntaxError)throw fail('VK_PROTOCOL',false);
      const transient=['TypeError','AbortError','TimeoutError','NetworkError'].includes(e?.name)||/ERR_NETWORK_CHANGED/.test(e?.message || '');
      throw Object.assign(fail('VK_UNAVAILABLE',false),{transient});
    }
    finally{clearTimeout(timer);init.signal?.removeEventListener('abort',abort);}
  }
  function api({fetch,now=Date.now,sleep=pause}){
    let queue=Promise.resolve(),next=0;
    return (method,params,token,before)=>{
      if(!METHODS.has(method)||typeof token!=='string'||!token||token.length>4096)return Promise.reject(fail('VK_AUTH'));
      const run=queue.then(async()=>{
        const posting=method==='wall.post',body=new URLSearchParams({...params,access_token:token,v:VERSION});
        const delays=posting&&/^[a-z\d_-]{1,64}$/i.test(body.get('guid') || '')?[500]:PRE_PUBLISH.has(method)?BACKOFF:[];
        let transportRetries=0,rateRetries=0;
        const uncertain=()=>posting&&transportRetries>0;
        for(;;){
          const wait=next-now();
          if(wait>0)await sleep(wait);
          try{if(before)await before();}catch(e){if(uncertain())throw fail(e?.message==='VK_AUTH'?'VK_AUTH':'VK_UNAVAILABLE',false);throw e;}
          next=now()+350;
          let data;
          try{data=await json(fetch,'https://api.vk.ru/method/'+method,{method:'POST',body});}
          catch(e){
            if(e.status===401)throw fail('VK_AUTH',!uncertain());
            if(e.transient&&transportRetries<delays.length){next=now()+delays[transportRetries++];continue;}
            if(uncertain())throw fail('VK_UNAVAILABLE',false);
            if(e.message==='VK_UNAVAILABLE'&&(PRE_PUBLISH.has(method)||method==='docs.save'||method==='video.save'))throw fail('VK_NETWORK');
            throw e;
          }
          if(data?.error){
            const vkErrorCode=data.error.error_code,reason=code(Number(vkErrorCode));
            if(uncertain())throw fail(reason==='VK_AUTH'?'VK_AUTH':'VK_UNAVAILABLE',false);
            if(reason==='VK_RATE_LIMIT'&&rateRetries<3){next=now()+350*++rateRetries;continue;}
            if(reason==='VK_API_ERROR')throw Object.assign(fail(reason),{vkMethod:method,...Number.isInteger(vkErrorCode)?{vkErrorCode}:{}});
            throw fail(reason);
          }
          if(!data||!Object.hasOwn(data,'response'))throw fail('VK_PROTOCOL',false);
          return data.response;
        }
      });queue=run.catch(()=>{});return run;
    };
  }
  function uploadUrl(value){
    try{const u=new URL(value),h=u.hostname;if(u.protocol==='https:'&&!u.username&&!u.password&&!u.port&&(h==='pu.vk.ru'||['vkuserphoto.ru','vkuservideo.net','userapi.com','vk.com'].some(d=>h===d||h.endsWith('.'+d))))return u.href;}catch{}
    throw fail('VK_UPLOAD_HOST');
  }
  const photoUrl=value=>{try{const u=new URL(value);return u.protocol==='https:'&&!u.username&&!u.password&&['userapi.com','vkuserphoto.ru'].some(d=>u.hostname===d||u.hostname.endsWith('.'+d))?u.href:'';}catch{return '';}};
  function attachment(kind,value,id='id'){
    if(!value||!Number.isSafeInteger(value.owner_id)||!value.owner_id||!Number.isSafeInteger(value[id])||value[id]<=0)throw fail('VK_PROTOCOL');
    return kind+value.owner_id+'_'+value[id]+(typeof value.access_key==='string'&&/^[a-zA-Z0-9_-]{1,256}$/.test(value.access_key)?'_'+value.access_key:'');
  }
  function publisher({call,fetch,channel,signal,now=Date.now,sleep=pause}){
    const ownerId=owner(channel),group=ownerId<0?{group_id:-ownerId}:{};
    async function upload(url,field,file){
      const body=new FormData();body.append(field,file.blob,file.name);
      const address=uploadUrl(url),delays=field==='video_file'?[]:BACKOFF;
      for(let attempt=0;;attempt++){
        if(signal?.aborted)throw fail('VK_CANCELLED');
        try{return await json(fetch,address,{method:'POST',body,signal},300000);}
        catch(e){
          if(signal?.aborted)throw fail('VK_CANCELLED');
          if(!e.transient||attempt>=delays.length)throw e.message==='VK_UNAVAILABLE'?fail('VK_NETWORK'):e;
          await sleep(delays[attempt]);
        }
      }
    }
    return {async publish(files,text,mark,options={}){
      if(files.length>10||text.length>15895||(!files.length&&!text))throw fail('POST_TEXT_LIMIT');
      const attachments=[];
      for(const [index,file] of files.entries()){
        if(signal?.aborted)throw fail('VK_CANCELLED');
        if(typeof file.vkAttachment==='string'&&/^(?:photo|doc|video)-?\d+_\d+(?:_[a-zA-Z0-9_-]+)?$/.test(file.vkAttachment)){attachments.push(file.vkAttachment);continue;}
        if(options.delivery==='document'||file.mime==='image/gif'||/\.gif$/i.test(file.name)){
          const server=await call('docs.getWallUploadServer',group),result=await upload(server.upload_url,'file',file);
          if(typeof result.file!=='string'||!result.file||result.file.length>32768)throw fail('VK_PROTOCOL');
          const saved=await call('docs.save',{file:result.file,title:file.name}),doc=saved.doc || (Array.isArray(saved)?saved[0]:null);
          attachments.push(attachment('doc',doc));
        }else if(['image/jpeg','image/png','image/webp'].includes(file.mime)){
          const server=await call('photos.getWallUploadServer',group),result=await upload(server.upload_url,'photo',file);
          if(!Number.isSafeInteger(result.server)||typeof result.photo!=='string'||typeof result.hash!=='string')throw fail('VK_PROTOCOL');
          const saved=await call('photos.saveWallPhoto',{...group,server:result.server,photo:result.photo,hash:result.hash});
          attachments.push(attachment('photo',saved?.[0]));
        }else if(['video/mp4','video/webm','video/quicktime'].includes(file.mime)){
          const saved=await call('video.save',{...group,name:file.name,wallpost:0});
          const result=await upload(saved.upload_url,'video_file',file);if(result.error||result.video_id!==saved.video_id)throw fail('VK_UPLOAD_FAILED');
          attachments.push(attachment('video',saved,'video_id'));
        }else throw fail('POST_FILE_INVALID');
        if(options.onAttachment)await options.onAttachment(index,attachments.at(-1));
      }
      if(options.url){const url=root.MediaLatchPosts.linkUrl(options.url);if(!url)throw fail('POST_INVALID');attachments.push(url);}
      const params={owner_id:ownerId,from_group:ownerId<0?1:0,message:text,attachments:attachments.join(','),signed:ownerId<0&&options.signed?1:0,mute_notifications:options.silent?1:0};
      if(options.closeComments===true)params.close_comments=1;
      params.guid=options.guid || crypto.randomUUID();
      if(options.copyright)params.copyright=options.copyright;
      if(options.publishDate)params.publish_date=options.publishDate;
      if(options.publishDate&&(!Number.isSafeInteger(options.publishDate)||options.publishDate*1000<now()+60000))throw fail('POST_SCHEDULE_INVALID');
      if(signal?.aborted)throw fail('VK_CANCELLED');
      await mark();
      const result=await call('wall.post',params);
      if(!Number.isSafeInteger(result?.post_id)||result.post_id<=0)throw fail('VK_PROTOCOL',false);
      return [result.post_id];
    }};
  }
  root.MediaLatchVK={VERSION,CHANNEL,owner,api,json,publisher,uploadUrl,photoUrl,fail,isMethod:method=>METHODS.has(method)};
})(globalThis);
