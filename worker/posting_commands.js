const postingEditors=new Map();
function openPostingEditor(id,storage=false){
  const url=chrome.runtime.getURL('popup/popup.html')+(storage?'#storage':'?draft='+encodeURIComponent(id)+'#posting');
  if(postingEditors.has(url))return postingEditors.get(url);
  const pending=(async()=>{
    const tab=(await chrome.tabs.query({})).find(t=>t.url===url);
    if(tab)await chrome.tabs.update(tab.id,{active:true});else await chrome.tabs.create({url});
  })().finally(()=>postingEditors.delete(url));
  postingEditors.set(url,pending);return pending;
}
const postingMimes=new Set(['image/png','image/jpeg','image/gif','image/webp','video/mp4']);
function retainedPostFile(job){
  return {id:job.id,op:job.op,previewOp:job.previewOp,directory:job.location==='directory',mime:job.verifiedMime,name:job.filename?.slice(0,240) || 'media',...(Number.isSafeInteger(job.total)&&job.total>0?{size:job.total}:{})};
}
if(chrome.runtime?.onMessage?.addListener)chrome.runtime.onMessage.addListener((m,sender,respond)=>{
  const actions=['VK_POPUP_PINNED','POSTS_VK_NEW','POSTS_POPUP_DESTINATION','POSTS_FROM_SAVE','POSTS_FROM_SAVES','POSTS_SAVED_ELIGIBLE','POSTS_ATTACH_SAVES','POSTS_PRIOR_PUBLICATION','POSTS_VK_PIN','POSTS_LIST','POSTS_SOURCE_TEXT','POSTS_TIMING','POSTS_NEW','POSTS_SAVE','POSTS_DEFAULTS','POSTS_DEFAULTS_SAVE','POSTS_PRESETS_LIST','POSTS_PRESET_CREATE','POSTS_PRESET_SAVE','POSTS_PRESET_REMOVE','POSTS_PRESET_DEFAULT','POSTS_DROP_ITEM','POSTS_REMOVE','POSTS_PUBLISH','POSTS_VK_EDIT','POSTS_VK_RECONNECT','POSTS_MARK_PUBLISHED','POSTS_SCHEDULE','POSTS_UNSCHEDULE','POSTS_PUBLICATION_HISTORY','POSTS_FILE_BEGIN','POSTS_FILE_COMMIT','POSTS_REORDER','POSTS_COUNT','POSTS_OVERLAY_CLOSE','POSTS_OPEN_MANAGER'];
  if(!actions.includes(m?.action))return false;
function publicPostDraft(draft){
  if(!draft || typeof draft!=='object')return draft;
  const {secondary,secondaryResult,...publicDraft}=draft;
  if(Array.isArray(publicDraft.items))publicDraft.items=publicDraft.items.map(({vkUploaded,...item})=>item);
  if(secondary && MediaLatchPosts.CHANNEL.test(secondary.channel || '') && ['pending','sending','failed','uncertain','published'].includes(secondary.state)){
    const result={channel:secondary.channel,state:secondary.state,error:typeof secondary.error==='string'&&/^(?:[A-Z_]{1,80})?$/.test(secondary.error)?secondary.error:''};
    if(Number.isSafeInteger(secondary.manualPublishedAt))result.manualPublication=true;
    const postId=secondary.messageIds?.[0];
    if(secondary.state==='published'&&secondary.target?.provider==='vk'&&secondary.target.root===secondary.channel&&/^vk:-[1-9][0-9]{0,14}$/.test(secondary.channel)&&Array.isArray(secondary.messageIds)&&secondary.messageIds.length===1&&Number.isSafeInteger(postId)&&postId>0)result.postUrl='https://vk.ru/wall'+secondary.channel.slice(3)+'_'+postId;
    publicDraft.secondaryResult=result;
  }
  return publicDraft;
}
  const reply=respond;respond=value=>reply(value&&typeof value==='object'?{...value,...value.draft?{draft:publicPostDraft(value.draft)}:{},...Array.isArray(value.drafts)?{drafts:value.drafts.map(publicPostDraft)}:{}}:value);
  const own=sender?.id===chrome.runtime.id,url=sender?.url?.split(/[?#]/)[0];
  if(m.action==='POSTS_POPUP_DESTINATION'){
    if(!posts||!own||url!==chrome.runtime.getURL('popup/quick.html')||sender.frameId>0){respond({success:false,error:'FORBIDDEN'});return false;}
    (async()=>{
      if(m.channel===undefined)return {success:true,channel:await preferredPostingChannel()};
      const target=await popupPostingTarget(m.channel);
      await chrome.storage.local.set({[postingDestinationKey]:target});
      return {success:true,channel:target.channel};
    })().then(respond,e=>respond({success:false,error:/^(POST_|VK_|CLOUD_)[A-Z_]+$/.test(e?.message)?e.message:'POST_FAILED'}));
    return true;
  }
  if(['VK_POPUP_PINNED','POSTS_VK_NEW'].includes(m.action) || m.action==='POSTS_VK_PIN' && own && url===chrome.runtime.getURL('popup/quick.html')){
    if(!own || url!==chrome.runtime.getURL('popup/quick.html') || sender.frameId!==undefined && sender.frameId!==0 || !vkAccounts || !posts){respond({success:false,error:'FORBIDDEN'});return false;}
    const projection=async()=>{
      const status=await vkAccounts.status();
      const available=status.state==='connected'?status.channels:[];
      return {state:status.state,channels:available.map(c=>{
        const photo=MediaLatchVK.photoUrl(c.photo);
        return {id:c.id,platform:c.platform,label:c.label,username:c.username,...photo?{photo}:{}};
      }),pins:status.pins.filter(id=>available.some(c=>c.id===id))};
    };
    (async()=>{
      if(m.action==='POSTS_VK_PIN')await vkAccounts.pin(m.channel,m.pinned);
      if(m.action==='POSTS_VK_NEW'){if(typeof m.channel!=='string'||!/^vk:-[1-9][0-9]{0,14}$/.test(m.channel))throw Error('VK_DESTINATION');const issuer=await vkAccounts.pinnedIssuer(m.channel),draft=await posts.begin({workspace:true,channel:m.channel,issuer});await openPostingEditor(draft.id);return {success:true};}
      return {success:true,vk:await projection()};
    })().then(respond,e=>respond({success:false,error:/^(VK_|POST_|STORAGE_)[A-Z_]+$/.test(e?.message)?e.message:'POST_FAILED'}));return true;
  }
  if(['POSTS_FROM_SAVES','POSTS_SAVED_ELIGIBLE','POSTS_ATTACH_SAVES'].includes(m.action)){
    if(!own || url!==chrome.runtime.getURL('popup/popup.html') || !posts || !downloadManager){respond({success:false,error:'FORBIDDEN'});return false;}
    (async()=>{
      if(m.action==='POSTS_SAVED_ELIGIBLE'){
        const limit=24,offset=m.offset ?? 0;
        if(!Number.isSafeInteger(offset)||offset<0)throw Error('POST_INVALID');
        const rows=await downloadManager.retainedOriginals(postingMimes,limit+1,undefined,offset);
        const files=rows.slice(0,limit).map(retainedPostFile);
        return {success:true,files:files.length?await posts.savedEligible(files):[],next:rows.length>limit?offset+limit:null};
      }
      if(m.action==='POSTS_ATTACH_SAVES'&&(!MediaLatchPosts.ID.test(m.id || '')||!Number.isSafeInteger(m.revision)))throw Error('POST_INVALID');
      if(!Array.isArray(m.files) || !m.files.length || m.files.length>MediaLatchPosts.MEDIA)throw Error('POST_LIMIT');
      const invalid=m.files.filter(j=>!j || typeof j.id!=='string' || !/^job-[a-zA-Z0-9-]{1,80}$/.test(j.id) || typeof j.op!=='string' || !/^[A-Za-z0-9_.:-]{1,64}$/.test(j.op));
      if(invalid.length || new Set(m.files.map(j=>j.id)).size!==m.files.length)throw Object.assign(Error('POST_INVALID'),{failedIds:invalid.filter(j=>/^job-[a-zA-Z0-9-]{1,80}$/.test(j?.id || '')).map(j=>j.id)});
      const refs=new Map(m.files.map(ref=>[ref.id,ref.op]));
      const owned=new Map((await downloadManager.retainedOriginals(postingMimes,refs.size,refs)).map(j=>[j.id,j]));
      const jobs=[],files=[],failedIds=[];
      for(const ref of m.files){
        const job=owned.get(ref.id);
        if(!job){failedIds.push(ref.id);continue;}
        const record=await feedbackTracker.get(job.op);
        const post=FeedbackLib.safePostUrl(record?.postUrl);
        if(post)job.postUrl=post;
        if(!job.site&&record?.site)job.site=record.site;
        jobs.push(job);files.push(retainedPostFile(job));
      }
      if(failedIds.length)throw Object.assign(Error('POST_FILE_INVALID'),{failedIds});
      return {success:true,draft:m.action==='POSTS_ATTACH_SAVES'?await posts.appendSaves(m.id,m.revision,jobs,files):await posts.fromSaves(jobs,files)};
    })().then(respond,e=>respond({success:false,error:/^(POST_[A-Z_]+|STORAGE_[A-Z_]+|DIRECTORY_ACCESS_REQUIRED)$/.test(e?.message)?e.message:'POST_FILE_INVALID',failedIds:e.failedIds || (Number.isSafeInteger(e.failedIndex)&&m.files[e.failedIndex]?[m.files[e.failedIndex].id]:[]),.../^post-[a-f0-9-]{36}$/.test(e.draftId || '')?{draftId:e.draftId}:{}}));return true;
  }
  if(m.action==='POSTS_FROM_SAVE'){
    if(!own || !['popup/quick.html','popup/popup.html'].some(p=>url===chrome.runtime.getURL(p)) || !posts || !downloadManager){respond({success:false,error:'FORBIDDEN'});return false;}
    (async()=>{const job=(await downloadManagerSnapshot()).jobs.find(j=>j.id===m.id && j.op===m.op);if(!job || job.state!=='complete' || job.archived)throw Error('POST_FILE_INVALID');const draft=await posts.fromSave(job),preview=downloadManager.preview(job.id,job.op);return {success:true,draft,file:preview && MediaLatchThumbnails.originalMime(preview.mime)?{id:job.id,op:job.op,previewOp:downloadManager.previewOperation(job.id,job.op),directory:preview.directory}:null};})().then(respond,e=>respond({success:false,error:e.message==='POST_LIMIT'?'POST_LIMIT':'POST_FILE_INVALID'}));return true;
  }
  if(m.action==='POSTS_COUNT'){
    const quick=own && url===chrome.runtime.getURL('popup/quick.html');
    if((!quick && (!own || url!==chrome.runtime.getURL('popup/popup.html'))) || !postingStore){respond({success:false});return false;}
    postingStore.all().then(rows=>{
      const drafts=rows.filter(p=>p.state==='draft'),result={success:true,count:drafts.length};
      if(quick){
        result.sources=[...new Set(drafts.map(p=>MediaLatchPosts.source(p.source)).filter(Boolean))];
        result.attachments=drafts.flatMap(p=>(p.items || []).flatMap(item=>{
          const ref=item.savedRef;
          return item.state==='ready' && ref && typeof ref.jobId==='string' && /^job-[a-zA-Z0-9-]{1,80}$/.test(ref.jobId)
            && typeof ref.op==='string' && /^[A-Za-z0-9_.:-]{1,64}$/.test(ref.op) ? [{jobId:ref.jobId,op:ref.op}] : [];
        }));
      }
      respond(result);
    }).catch(()=>respond({success:false}));
    return true;
  }
  const page=own && url===chrome.runtime.getURL('popup/popup.html'),embedded=own && url===chrome.runtime.getURL('')+'popup/preview.html' && /^[a-f0-9-]{36}$/.test(m.token || '');
  if((!page && !embedded) || !posts){respond({success:false,error:'FORBIDDEN'});return false;}
  (async()=>{
    if(m.action==='POSTS_PUBLICATION_HISTORY'){
      if(!page || sender.frameId>0)throw Error('FORBIDDEN');
      const {channel,scheduled,offset,coverIds}=m;
      if(typeof channel!=='string'||!MediaLatchPosts.CHANNEL.test(channel)||typeof scheduled!=='boolean'||!Number.isSafeInteger(offset)||offset<0||offset>0x7fffffff)throw Error('POST_INVALID');
      const vk=channel.startsWith('vk:');
      if(coverIds!==undefined && (vk || !Array.isArray(coverIds) || !coverIds.length || coverIds.length>16 || coverIds.some(id=>!Number.isInteger(id)||id<1||id>0x7fffffff)))throw Error('POST_INVALID');
      const history=vk?await vkAccounts.publicationPage(channel,scheduled,offset):await cloudAccounts.telegramHistory(await cloudAccounts.postingTarget(channel,'media'),scheduled,offset,coverIds);
      return {success:true,...history};
    }
    let scoped='';if(embedded){scoped=await postOverlays.authorize(m,sender);if(m.id!==undefined && m.id!==scoped || ['POSTS_NEW','POSTS_DEFAULTS_SAVE','POSTS_PRESET_SAVE','POSTS_PRESET_REMOVE','POSTS_PRESET_DEFAULT'].includes(m.action))throw Error('FORBIDDEN');}
    const id=scoped || m.id;
    if(m.action==='POSTS_VK_RECONNECT'){
      if(!MediaLatchPosts.ID.test(id||'')||!Number.isSafeInteger(m.revision))throw Error('POST_INVALID');
      const draft=await postingStore.get(id);
      if(draft?.revision!==m.revision)throw Error('POST_CHANGED');
      const allowed=draft.state==='draft'?[draft.channel,draft.secondaryChannel]:draft.state==='published'&&draft.secondary?.state==='failed'?[draft.secondary.channel]:[];
      if(!allowed.includes(m.channel))throw Error('VK_DESTINATION');
      return {success:true,connectionId:await vkAccounts.reconnect(m.channel)};
    }
    if(m.action==='POSTS_PRIOR_PUBLICATION'){
      if(!MediaLatchPosts.ID.test(id || '') || typeof m.channel!=='string' || !MediaLatchPosts.CHANNEL.test(m.channel))throw Error('POST_INVALID');
      const status=await cloudAccounts.status(),tg=status.providers.find(p=>p.id==='telegram'&&p.state==='connected');
      if(m.channel?.startsWith('vk:'))await vkAccounts.target(m.channel,'media');else if(!tg?.channels?.some(ch=>ch.id===m.channel))return {success:true,at:null};
      const draft=await postingStore.get(id);
      return {success:true,at:draft?.source?await postingStore.priorPublication(draft.source,m.channel,Date.now()):null};
    }
    if(m.action==='POSTS_VK_PIN')return {success:true,pins:await vkAccounts.pin(m.channel,m.pinned)};
    if(m.action==='POSTS_SOURCE_TEXT'){
      if(typeof m.enabled!=='boolean')throw Error('POST_INVALID');
      if(id)await posts.rememberSourceCopy(id,m.enabled);
      await chrome.storage.local.set({postingCopySourceText:m.enabled});
      return {success:true};
    }
    if(m.action==='POSTS_TIMING'){if(embedded&&m.channel!==(await postingStore.get(id))?.channel)throw Error('FORBIDDEN');await posts.rememberTiming(m.channel,m.mode);return {success:true};}
    if(m.action==='POSTS_LIST'){
      if(embedded)void chrome.tabs.sendMessage(sender.tab.id,{action:'MEDIALATCH_POST_READY',token:m.token},{frameId:0}).catch(()=>{});
      void cloudAccounts.refreshTelegramChannels().catch(()=>{});
      const [drafts,status,vk,prefs,timing]=await Promise.all([posts.list(),cloudAccounts.status(),vkAccounts.status(),chrome.storage.local.get({postingCopySourceText:true}),posts.timing()]);
      const tg=status.providers.find(p=>p.id==='telegram');
      return {success:true,copySourceText:prefs.postingCopySourceText!==false,timing,drafts:scoped?drafts.filter(p=>p.id===scoped):drafts,telegram:{state:tg?.state || 'disconnected',channels:tg?.channels || [],connectedAt:tg?.connectedAt,supportsUrlButton:tg?.state==='connected'&&tg.method==='token',supportsNativeSchedule:tg?.state==='connected'&&tg.method==='session'},vk};
    }
    if(m.action==='POSTS_VK_EDIT'){if(!page)throw Error('FORBIDDEN');return {success:true,draft:await posts.editPublishedVk(id,m.revision,m.text)};}
    if(m.action==='POSTS_NEW'){
      if(m.channel===undefined)return {success:true,draft:await posts.begin({workspace:true,textOnly:m.textOnly===true})};
      if(typeof m.channel!=='string'||!MediaLatchPosts.CHANNEL.test(m.channel))throw Error('POST_INVALID');
      await postingTarget(m.channel,'media');
      return {success:true,draft:await posts.begin({workspace:true,editorChannel:m.channel})};
    }
    if(m.action==='POSTS_SAVE')return {success:true,draft:await posts.save(id,m.value,m.revision)};
    if(m.action==='POSTS_DEFAULTS'){const status=await cloudAccounts.status(),tg=status.providers.find(p=>p.id==='telegram'&&p.state==='connected');if(m.channel?.startsWith('vk:'))await vkAccounts.target(m.channel,'media');else if(!tg?.channels?.some(ch=>ch.id===m.channel))throw Error('CLOUD_CHANNEL_INVALID');return {success:true,defaults:id?await posts.draftDefaults(m.channel):await posts.defaults(m.channel)};}
    if(m.action==='POSTS_DEFAULTS_SAVE'){await posts.saveDefaults(m.channel,m.value);return {success:true};}
    if(m.action==='POSTS_PRESETS_LIST')return {success:true,presets:await posts.presets()};
    if(m.action==='POSTS_PRESET_CREATE')return {success:true,presets:await posts.savePreset({name:m.name,channel:m.channel,value:m.value,...m.makeDefault!==undefined?{makeDefault:m.makeDefault}:{}},embedded?{id,revision:m.revision}:undefined)};
    if(m.action==='POSTS_PRESET_SAVE')return {success:true,presets:await posts.savePreset({presetId:m.presetId,name:m.name,channel:m.channel,value:m.value})};
    if(m.action==='POSTS_PRESET_REMOVE')return {success:true,presets:await posts.removePreset(m.presetId)};
    if(m.action==='POSTS_PRESET_DEFAULT')return {success:true,presets:await posts.defaultPreset(m.channel,m.presetId)};
    if(m.action==='POSTS_REORDER')return {success:true,draft:await posts.reorder(id,m.items,m.revision)};
    if(m.action==='POSTS_SCHEDULE'){
      const schedule=()=>posts.schedule(id,m.revision,m.mode,m.at);
      return {success:true,draft:await (m.vkConnectionId===undefined?schedule():vkAccounts.withReconnect(m.vkConnectionId,schedule))};
    }
    if(m.action==='POSTS_MARK_PUBLISHED'){
      if(!MediaLatchPosts.ID.test(id || '') || !Number.isSafeInteger(m.revision) || m.revision<1)throw Error('POST_INVALID');
      if(m.leg==='secondary'&&!page)throw Error('FORBIDDEN');
      return {success:true,draft:await posts.markPublished(id,m.revision,m.leg)};
    }
    if(m.action==='POSTS_UNSCHEDULE')return {success:true,draft:await posts.unschedule(id,m.revision)};
    if(m.action==='POSTS_DROP_ITEM')return {success:true,draft:await posts.dropItem(id,m.item,m.revision)};
    if(m.action==='POSTS_FILE_BEGIN' || m.action==='POSTS_FILE_COMMIT'){const owner=acquireOffscreenTask();try{await ensureOffscreenDocument();return await offscreenRequest({action:m.action==='POSTS_FILE_BEGIN'?'STAGING_POST_FILE_BEGIN':'STAGING_POST_FILE_COMMIT',id,file:m.file,revision:m.revision,fileId:m.fileId,cancel:m.cancel===true});}finally{await releaseOffscreenTask(owner);}}
    if(m.action==='POSTS_REMOVE'){
      if(embedded && (m.id!==scoped || !Number.isSafeInteger(m.revision) || m.publishedOnly))throw Error('FORBIDDEN');
      if(!MediaLatchPosts.ID.test(id || '') || !Number.isSafeInteger(m.revision) || m.revision<1)throw Error('POST_INVALID');
      await posts.remove(id,m.revision,embedded?'draft':m.publishedOnly===true?'published':'any');
      return {success:true};
    }
    if(m.action==='POSTS_OPEN_MANAGER'){await openPostingEditor(id,m.section==='storage');return {success:true};}
    if(m.action==='POSTS_OVERLAY_CLOSE'){if(!embedded)throw Error('FORBIDDEN');await postOverlays.close(m.token);return {success:true};}
    const publish=()=>posts.publish(id,m.revision);
    await (m.vkConnectionId===undefined?publish():vkAccounts.withReconnect(m.vkConnectionId,publish));return {success:true};
  })().then(respond,e=>respond({success:false,error:/^(POST_[A-Z_]+|VK_[A-Z_]+|CLOUD_[A-Z_]+|STORAGE_[A-Z_]+|EXPORT_UNCERTAIN|FORBIDDEN)$/.test(e?.message)?e.message:'POST_FAILED'}));return true;
});
