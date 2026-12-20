// Telegram Bot API. Explicit channel destinations and a per-save document/native-media choice.
(function(root){
  const TOKEN=/^[0-9]{5,20}:[A-Za-z0-9_-]{30,100}$/;
  const CHANNEL=root.MediaLatchCloud.CHANNEL;
  const HANDLE=/^@[A-Za-z][A-Za-z0-9_]{4,31}$/;
  const MAX_BYTES=50000000,MAX_CHANNELS=20,MAX_AVATAR_BYTES=65536;
  function cleanToken(v){if(typeof v!=='string' || !TOKEN.test(v))throw Error('CLOUD_TOKEN_INVALID');return v;}
  function cleanChannel(v){if(typeof v!=='string' || !(CHANNEL.test(v) || HANDLE.test(v)))throw Error('CLOUD_CHANNEL_INVALID');return v;}
  function parseChannelInput(value){
    const input=typeof value==='string'?value.trim():'';
    const publicHandle=/^(?:https:\/\/t\.me\/)?([a-z][a-z0-9_]{4,31})\/?$/i.exec(input)?.[1];
    return cleanChannel(publicHandle?'@'+publicHandle:input);
  }
  function avatarData(value){return typeof value==='string' && value.length<=88000 && /^data:image\/(?:jpeg|png|webp);base64,[A-Za-z0-9+/]+={0,2}$/.test(value)?value:'';}
  const username=value=>typeof value==='string' && HANDLE.test('@'+value)?value:'';
  function channels(value,limit=MAX_CHANNELS){return Array.isArray(value)?value.filter(c=>c && typeof c.id==='string' && CHANNEL.test(c.id) && typeof c.label==='string' && c.label.length<=128).slice(0,limit).map(c=>({id:c.id,label:c.label,...username(c.username)?{username:c.username}:{},...avatarData(c.avatar)?{avatar:c.avatar}:{}})):[];}
  const MAX_FILENAME_BYTES=64;
  // Telegram rewrites hyphens and long document names before returning its receipt.
  function telegramFilename(filename){
    const name=filename.toWellFormed().replaceAll('-', '_').trim();
    const encoder=new TextEncoder(), dot=name.lastIndexOf('.');
    const tail=dot>0?name.slice(dot):'';
    const ext=encoder.encode(tail).length<MAX_FILENAME_BYTES?tail:'';
    const space=MAX_FILENAME_BYTES-encoder.encode(ext).length;
    let remaining=space, prefix='';
    const stem=name.slice(0,name.length-ext.length);
    for(const {segment} of new Intl.Segmenter().segment(stem)){
      remaining-=encoder.encode(segment).length;
      if(remaining<0)break;
      prefix+=segment;
    }
    return (prefix.trimEnd() || 'file'.slice(0,space))+ext;
  }
  function createTelegram(d){
    if(d.issuer?.startsWith('mtproto:')){
      const send=async(files,text,before,options={})=>{
        const token=await d.token();
        const check=async()=>{try{if(await d.token()!==token)throw Error('CLOUD_ACCOUNT_CHANGED');}catch(e){e.notSent=true;throw e;}};
        return d.telegram({token,root:d.root,account:d.account,delivery:d.delivery,signal:d.signal,files,text,options,before:async()=>{await check();await before();await check();}});
      };
      const publish=(files,text,before,options)=>send(files.map(f=>({...f,name:telegramFilename(f.name)})),text,before,options);
      return {begin:async()=>{},publish,reconcile:async()=> 'unknown',run:(r,blob,h,parts)=>d.serial('telegram|'+d.account+'|'+d.root,async()=>{
        const name=telegramFilename(parts.at(-1));
        try{const [id]=await send([{blob,name,mime:r.mime || blob.type}],'',async()=>{r.filename=name;r.phase='put';r.maybe=true;await h.save();});r.messageId=id;}
        catch(e){if(e.notSent){r.maybe=false;delete r.phase;}throw e;}
      })};
    }
    async function call(method,body,upload=false){
      if(d.signal?.aborted)throw Object.assign(Error('CANCELLED'),{notSent:true});
      if(!['getMe','getChat','getChatMember','getFile','sendMessage','sendMediaGroup','sendDocument','sendPhoto','sendVideo','sendAnimation'].includes(method))throw Error('CLOUD_PROTOCOL');
      let token;try{token=cleanToken(await d.token());}catch(e){throw Object.assign(Error(root.MediaLatchCloud.code(e,'CLOUD_AUTH_FAILED')),{notSent:true});}
      const timeout=AbortSignal.timeout(upload?900000:15000);
      let response;
      try{response=await d.fetch('https://api.telegram.org/bot'+token+'/'+method,{method:'POST',headers:upload?{}:{'Content-Type':'application/json'},body:upload?body:JSON.stringify(body),credentials:'omit',redirect:'error',cache:'no-store',referrerPolicy:'no-referrer',signal:d.signal?AbortSignal.any([d.signal,timeout]):timeout});}
      catch(_){throw Error(d.signal?.aborted?'CANCELLED':'CLOUD_UNAVAILABLE');}
      let b;try{b=JSON.parse(await d.http.text(response));}catch(_){throw Error('CLOUD_PROTOCOL');}
      if(b?.ok===true && response.ok && b.result)return b.result;
      const status=b?.ok===false && Number.isInteger(b.error_code)?b.error_code:response.status;
      let accountChanged=false;
      if(status===401){try{await d.token(true);}catch(e){accountChanged=e?.message==='CLOUD_ACCOUNT_CHANGED';}}
      const error=Error(accountChanged?'CLOUD_ACCOUNT_CHANGED':status===401?'CLOUD_RECONNECT_REQUIRED':status===403?'CLOUD_CHANNEL_DENIED':status===429?'CLOUD_RATE_LIMIT':status===400?upload?'CLOUD_MEDIA_REJECTED':'CLOUD_CHANNEL_INVALID':'CLOUD_UNAVAILABLE');
      error.notSent=b?.ok===false && [400,401,403,413,429].includes(status);throw error;
    }
    async function identity(){
      const b=await call('getMe',{}),id=String(b.id);
      if(b.is_bot!==true || !Number.isSafeInteger(b.id) || !/^[0-9]{5,20}$/.test(id))throw Error('CLOUD_AUTH_FAILED');
      if(d.account && id!==d.account)throw Error('CLOUD_ACCOUNT_CHANGED');
      return {id,label:typeof b.username==='string'?'@'+b.username:'Telegram bot'};
    }
    async function photo(fileId){
      if(typeof fileId!=='string' || !/^[A-Za-z0-9_-]{1,1024}$/.test(fileId))throw Error('CLOUD_PROTOCOL');
      const file=await call('getFile',{file_id:fileId}),path=file.file_path;
      if(file.file_id!==fileId || typeof path!=='string' || path.length>512 || !/^[A-Za-z0-9_-]+(?:\/[A-Za-z0-9_-]+)*\.(?:jpe?g|png|webp)$/.test(path) || file.file_size!==undefined && (!Number.isSafeInteger(file.file_size) || file.file_size<=0 || file.file_size>MAX_AVATAR_BYTES))throw Error('CLOUD_PROTOCOL');
      const token=cleanToken(await d.token()),timeout=AbortSignal.timeout(15000),signal=d.signal?AbortSignal.any([d.signal,timeout]):timeout;
      const res=await d.fetch('https://api.telegram.org/file/bot'+token+'/'+path,{credentials:'omit',redirect:'error',cache:'no-store',referrerPolicy:'no-referrer',signal});
      if(!res.ok || Number(res.headers.get('content-length'))>MAX_AVATAR_BYTES || !res.body?.getReader){await res.body?.cancel?.();throw Error('CLOUD_PROTOCOL');}
      const reader=res.body.getReader(),chunks=[];let size=0;
      try{while(true){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>MAX_AVATAR_BYTES)throw Error('CLOUD_PROTOCOL');chunks.push(value);}}finally{await reader.cancel().catch(()=>{});}
      const data=new Uint8Array(size);let offset=0;for(const chunk of chunks){data.set(chunk,offset);offset+=chunk.length;}
      const mime=data[0]===255 && data[1]===216 && data[2]===255?'jpeg':data.length>=24 && [137,80,78,71,13,10,26,10].every((v,i)=>data[i]===v)?'png':data.length>=12 && String.fromCharCode(...data.slice(0,4))==='RIFF' && String.fromCharCode(...data.slice(8,12))==='WEBP'?'webp':'';
      if(!mime)throw Error('CLOUD_PROTOCOL');
      // Only bounded raster bytes leave the worker; the Bot API download address contains the credential.
      let binary='';for(const byte of data)binary+=String.fromCharCode(byte);
      return 'data:image/'+mime+';base64,'+btoa(binary);
    }
    async function channel(value,bot,withPhoto=false){
      const c=await call('getChat',{chat_id:cleanChannel(value)}),id=String(c.id);
      if(c.type!=='channel' || !CHANNEL.test(id) || CHANNEL.test(value) && id!==value)throw Error('CLOUD_CHANNEL_INVALID');
      const member=await call('getChatMember',{chat_id:id,user_id:Number(bot)});
      if(String(member.user?.id)!==bot || !(member.status==='creator' || member.status==='administrator' && member.can_post_messages===true))throw Error('CLOUD_CHANNEL_DENIED');
      let image={};if(withPhoto){try{image={avatar:c.photo?await photo(c.photo.small_file_id):''};}catch(_){}}
      return {id,label:String(c.title || c.username || id).slice(0,128),...(withPhoto?{username:username(c.username)}:username(c.username)?{username:c.username}:{}),...image};
    }
    async function run(r,blob,h,parts){
      if(blob.size>MAX_BYTES)throw Error('CLOUD_FILE_TOO_LARGE');
      await channel(d.root,d.account);
      const mime=r.mime || blob.type,media=d.delivery==='media';
      const kind=media && ['image/jpeg','image/png'].includes(mime) && blob.size<=10000000?'photo':media && mime==='video/mp4'?'video':media && mime==='image/gif'?'animation':'document';
      const method={photo:'sendPhoto',video:'sendVideo',animation:'sendAnimation',document:'sendDocument'}[kind];
      const body=new FormData(),name=kind==='document'?telegramFilename(parts.at(-1)):parts.at(-1);body.append('chat_id',d.root);body.append(kind,blob,name);
      if(kind==='document')body.append('disable_content_type_detection','true');
      if(kind==='video')body.append('supports_streaming','true');
      r.filename=name;r.phase='put';r.maybe=true;await h.save();
      let message;
      try{message=await call(method,body,true);}
      catch(e){if(e.notSent)r.maybe=false;throw e;}
      const file=kind==='photo'?message.photo?.at(-1):message[kind];
      // Telegram can recompress photos and convert animations; original byte size/name are only a document guarantee.
      const validFile=kind==='document'?file?.file_size===blob.size && file.file_name===name:
        file && typeof file.file_id==='string' && file.file_id.length>0 && file.file_id.length<=1024 && Number.isSafeInteger(file.width) && file.width>0 && Number.isSafeInteger(file.height) && file.height>0;
      if(String(message.chat?.id)!==d.root || !Number.isSafeInteger(message.message_id) || message.message_id<=0 || !validFile)throw Error('CLOUD_PROTOCOL');
      r.messageId=message.message_id;
    }
    async function publish(files,text,before,options={}){
      if(options.publishDate!==undefined)throw Error('POST_SCHEDULE_INVALID');
      if(!Array.isArray(files) || files.length>10 || typeof text!=='string' || text.length>(files.length?1024:4096) || !files.length && !text)throw Error('POST_INVALID');
      const formatted=typeof options.html==='string'?options.html:text,parse=typeof options.html==='string';
      if(formatted.length>30000)throw Error('POST_INVALID');
      for(const f of files)if(!(f.blob instanceof Blob) || !f.blob.size || f.blob.size>MAX_BYTES || typeof f.name!=='string' || !f.name || /[\\/\x00-\x1f]/.test(f.name))throw Error('POST_INVALID');
      const button=options.button;
      if(button && (typeof button.text!=='string'||!button.text.trim()||button.text.length>64||!root.MediaLatchPosts?.linkUrl(button.url)))throw Error('POST_BUTTON_INVALID');
      if(button && files.length>1)throw Error('POST_BUTTON_ALBUM');
      const markup=button?{inline_keyboard:[[{text:button.text,url:root.MediaLatchPosts.linkUrl(button.url)}]]}:null;
      if(!files.length){const p=options.linkPreview;const linkPreview=p?p.is_disabled===false&&root.MediaLatchPosts?.linkUrl(p.url)?{is_disabled:false,url:p.url,prefer_small_media:p.prefer_small_media===true,prefer_large_media:p.prefer_small_media!==true,show_above_text:p.show_above_text===true}:{is_disabled:true}:{is_disabled:options.hideLinkPreview!==false};await before();const m=await call('sendMessage',{chat_id:d.root,text:formatted,...parse?{parse_mode:'HTML'}:{},disable_notification:options.silent===true,link_preview_options:linkPreview,...markup?{reply_markup:markup}:{}});if(String(m.chat?.id)!==d.root || !Number.isSafeInteger(m.message_id) || m.message_id<=0)throw Error('CLOUD_PROTOCOL');return [m.message_id];}
      const kinds=files.map(f=>d.delivery==='media' && ['image/jpeg','image/png'].includes(f.mime) && f.blob.size<=10000000?'photo':d.delivery==='media' && f.mime==='video/mp4'?'video':d.delivery==='media' && f.mime==='image/gif'?'animation':'document');
      if(files.length>1 && kinds.some(k=>!['photo','video'].includes(k)))kinds.fill('document');
      const names=files.map((f,i)=>kinds[i]==='document'?telegramFilename(f.name):f.name);
      const captionAbove=!!text&&options.captionAbove===true&&kinds[0]!=='document';
      const body=new FormData();body.append('chat_id',d.root);if(options.silent)body.append('disable_notification','true');
      const media=files.map((f,i)=>{const field='file'+i;body.append(field,f.blob,names[i]);return {type:kinds[i],media:'attach://'+field,...i===0&&text?{caption:formatted,...parse?{parse_mode:'HTML'}:{},...captionAbove?{show_caption_above_media:true}:{}}:{},...options.spoiler && kinds[i]!=='document'?{has_spoiler:true}:{},...kinds[i]==='video'?{supports_streaming:true}:{},...kinds[i]==='document'?{disable_content_type_detection:true}:{}};});
      let result;
      if(files.length>1){body.append('media',JSON.stringify(media));await before();result=await call('sendMediaGroup',body,true);}
      else {
        if(markup)body.append('reply_markup',JSON.stringify(markup));
        if(captionAbove)body.append('show_caption_above_media','true');
        const kind=kinds[0],f=files[0];body.delete('file0');body.append(kind,f.blob,names[0]);if(text){body.append('caption',formatted);if(parse)body.append('parse_mode','HTML');}if(options.spoiler && kind!=='document')body.append('has_spoiler','true');if(kind==='video')body.append('supports_streaming','true');if(kind==='document')body.append('disable_content_type_detection','true');
        await before();result=[await call({photo:'sendPhoto',video:'sendVideo',animation:'sendAnimation',document:'sendDocument'}[kind],body,true)];
      }
      if(!Array.isArray(result) || result.length!==files.length)throw Error('CLOUD_PROTOCOL');
      const ids=result.map((m,i)=>{const file=kinds[i]==='photo'?Array.isArray(m.photo)?m.photo.at(-1):null:m[kinds[i]];if(String(m.chat?.id)!==d.root || !Number.isSafeInteger(m.message_id) || m.message_id<=0 || typeof file?.file_id!=='string' || !file.file_id)throw Error('CLOUD_PROTOCOL');return m.message_id;});
      if(new Set(ids).size!==ids.length || result.some((m,i)=>kinds[i]==='document' && (m.document.file_size!==files[i].blob.size || m.document.file_name!==names[i])) || files.length>1 && (!result[0].media_group_id || result.some(m=>m.media_group_id!==result[0].media_group_id)))throw Error('CLOUD_PROTOCOL');return ids;
    }
    return {identity,channel,publish,begin:identity,run:async(...args)=>d.serial('telegram|'+d.account+'|'+d.root,async()=>{try{return await run(...args);}finally{await (d.sleep || (ms=>new Promise(r=>setTimeout(r,ms))))(1000);}}),reconcile:async()=> 'unknown'};
  }
  root.MediaLatchCloudTelegram={createTelegram,cleanToken,cleanChannel,parseChannelInput,channels,CHANNEL,MAX_BYTES,MAX_CHANNELS,MAX_FILENAME_BYTES,telegramFilename};
})(globalThis);
