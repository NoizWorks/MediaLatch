// Worker-owned draft lifecycle and editor commands. Page data never grants a fetch or a channel credential.
(function(root){
  function create(d){
    const P=root.MediaLatchPosts,collecting=new Set(),editing=new Set(),savedImports=new Map(),channelQueues=new Map(),now=d.now || Date.now;let defaultsReady,arming=Promise.resolve(),listing=Promise.resolve(),running;
    const withListFence=fn=>{const pending=listing.then(fn);listing=pending.catch(()=>{});return pending;};
    const change=(id,fn)=>d.store.change(id,(p,rows,replaceSibling)=>{if(!p)throw Error('POST_MISSING');fn(p,rows,replaceSibling);p.updatedAt=now();p.revision=(p.revision || 0)+1;return p;});
    const emptyDraft=p=>!p.source&&!p.text&&!p.author&&(!p.tags||p.tagsEdited===false)&&!p.fandom&&!p.captureKey&&!p.savedImportComplete&&Array.isArray(p.items)&&!p.items.length&&!p.collecting&&!p.upload&&!p.append&&!p.garbage?.length;
    const defaultsKeys=['postingChannelDefaults','postingTranslatorDefault'];
    function migrateDefaults(){
      if(!d.preferences)return Promise.resolve();
      if(!defaultsReady)defaultsReady=(async()=>{
        const old=(await d.preferences.get(defaultsKeys)) || {};
        if(!defaultsKeys.some(key=>Object.hasOwn(old,key)))return;
        const entries=Object.entries(old.postingChannelDefaults || {}).flatMap(([key,value])=>{
          if(!P.CHANNEL.test(key)||!value||typeof value!=='object')return [];
          try{return [[key,P.defaults(value)]];}catch{return [];}
        }).slice(-20);
        const translator=typeof old.postingTranslatorDefault==='string'?old.postingTranslatorDefault.slice(0,160):'';
        // A committed private record wins if termination interrupted deletion of the old keys.
        await d.store.channelDefaults(current=>current || {channels:Object.fromEntries(entries),translator});
        try{await d.preferences.remove(defaultsKeys);}catch{defaultsReady=null;}
      })().catch(error=>{defaultsReady=null;throw error;});
      return defaultsReady;
    }
    async function writeDefaults(channel,value,translator,preserveTemplate=false){
      await migrateDefaults();
      await d.store.channelDefaults(current=>{
        const entries=Object.entries(current?.channels || {}).filter(([key])=>key!==channel).slice(channel?-19:-20);
        const previous=current?.channels?.[channel];
        const style=preserveTemplate?{...value,sourceTemplate:previous?.sourceTemplate || '',tags:previous?.tags || '',copySourceText:previous?.copySourceText}:value;
        const next={...current,channels:{...Object.fromEntries(entries),...channel?{[channel]:P.defaults(style)}:{}},translator:translator ?? current?.translator ?? ''};
        if(!preserveTemplate&&typeof value.copySourceText==='boolean'&&next.sourceCopy?.channels)next.sourceCopy=withoutSourceCopy(next.sourceCopy,channel);
        return next;
      });
    }
    async function channelPreference(key,channel,value){
      await migrateDefaults();
      return d.store.channelDefaults(current=>{
        const previous=current?.[key];
        const channels=Object.entries(previous?.channels || {}).filter(([id])=>id!==channel).slice(-19);
        return {...current,[key]:{value,channels:{...Object.fromEntries(channels),...channel?{[channel]:value}:{}}}};
      });
    }
    function rememberTiming(channel,mode){
      if(typeof channel!=='string'||channel&&!P.CHANNEL.test(channel)||!['now','queue'].includes(mode))throw Error('POST_INVALID');
      return channelPreference('timing',channel,mode);
    }
    async function rememberSourceCopy(id,enabled){
      const row=await d.store.get(id);
      if(row?.state!=='draft')throw Error('POST_CHANGED');
      if(row.channel)await channelPreference('sourceCopy',row.channel,enabled);
    }
    function withoutSourceCopy(copy,channel){
      return {...copy,channels:Object.fromEntries(Object.entries(copy.channels).filter(([id])=>id!==channel))};
    }
    async function clearPresetSourceCopy(channel,preset){
      if(typeof preset?.format.copySourceText!=='boolean')return;
      if(typeof (await d.store.channelDefaults())?.sourceCopy?.channels?.[channel]!=='boolean')return;
      await d.store.channelDefaults(current=>current?.sourceCopy?.channels?{...current,sourceCopy:withoutSourceCopy(current.sourceCopy,channel)}:current);
    }
    async function defaults(channel,fallback='post'){
      if(channel && !P.CHANNEL.test(channel))throw Error('POST_INVALID');
      await migrateDefaults();const prefs=await d.store.channelDefaults(),saved=channel&&prefs?.channels?.[channel];
      if(saved)return P.defaults(saved);
      const translator=channel&&d.store.translator?await d.store.translator(channel):null;
      return P.defaults({authorLinkTarget:fallback,translator:translator ?? prefs?.translator ?? ''});
    }
    async function selectedPreset(channel){
      if(!channel)return;
      const library=await d.store.presets();
      return library.items.find(p=>p.id===library.defaults[channel]);
    }
    async function draftDefaults(channel){
      const style=await defaults(channel),preset=await selectedPreset(channel);
      const prefs=await d.store.channelDefaults();
      const copySourceText=prefs?.sourceCopy?.channels?.[channel] ?? preset?.format.copySourceText ?? style.copySourceText;
      return preset?P.defaults({...style,...preset.format,copySourceText}):P.defaults({...style,copySourceText});
    }
    async function savePreset({presetId,name,channel,value,makeDefault=false},scope){
      if(typeof makeDefault!=='boolean')throw Error('POST_PRESET_INVALID');
      if(scope){const row=await d.store.get(scope.id);if(!row||row.state!=='draft'||row.revision!==scope.revision)throw Error('POST_CHANGED');if(presetId!==undefined||makeDefault)throw Error('FORBIDDEN');}
      if(presetId!==undefined&&(typeof presetId!=='string'||!P.PRESET_ID.test(presetId)))throw Error('POST_PRESET_INVALID');
      const id=presetId || 'preset-'+(d.id?d.id():crypto.randomUUID()),row=P.presetLibrary({items:[{id,name,channel,format:value}],defaults:{}}).items[0];
      await d.target(row.channel,row.format.delivery);
      const library=await d.store.presets(library=>{
        const index=library.items.findIndex(p=>p.id===id);
        if(presetId&&index<0)throw Error('POST_PRESET_MISSING');
        if(index<0)library.items.push(row);else{if(library.items[index].channel!==channel)for(const [key,target]of Object.entries(library.defaults))if(target===id)delete library.defaults[key];library.items[index]=row;}
        if(makeDefault)library.defaults[channel]=id;
        return library;
      });
      if(library.defaults[channel]===id)await clearPresetSourceCopy(channel,row);
      return library;
    }
    async function removePreset(id){
      if(typeof id!=='string'||!P.PRESET_ID.test(id))throw Error('POST_PRESET_INVALID');
      return d.store.presets(library=>{if(!library.items.some(p=>p.id===id))throw Error('POST_PRESET_MISSING');library.items=library.items.filter(p=>p.id!==id);for(const [channel,target]of Object.entries(library.defaults))if(target===id)delete library.defaults[channel];return library;});
    }
    async function defaultPreset(channel,id){
      if(typeof channel!=='string'||!P.CHANNEL.test(channel)||typeof id!=='string')throw Error('POST_PRESET_INVALID');
      const find=library=>library.items.find(p=>p.id===id&&p.channel===channel);
      const preset=id?find(await d.store.presets()):null;
      if(id&&!preset)throw Error('POST_PRESET_MISSING');
      if(preset)await d.target(channel,preset.format.delivery);
      const library=await d.store.presets(library=>{
        if(preset){
          if(find(library)?.format.delivery!==preset.format.delivery)throw Error('POST_PRESET_MISSING');
          library.defaults[channel]=id;
        }else delete library.defaults[channel];
        return library;
      });
      await clearPresetSourceCopy(channel,preset);
      return library;
    }
    async function shares(source){const prefs=d.preferences?await d.preferences.get(['stripShareTracking','xShareHost','igShareHost','ttShareHost','youtubeShareHost','youtubeWatchShareHost','redditShareHost','pixivShareHost','blueskyShareHost','threadsShareHost','twitchShareHost','tumblrShareHost','bilibiliShareHost']):{};return root.ImageSaverFeedback?.sharePostUrl(source,prefs) || source;}
    function author(meta){const FB=root.ImageSaverFeedback,a=FB?.safeAuthor(meta.site,meta.author);return a?{author:FB.authorLabel(a.site,a),authorProfile:FB.authorProfileUrl(a.site,a)}:{};}
    function credit(p,job){const metadata=author(job);Object.assign(p,metadata);if(!metadata.author){const a=job.author;p.author=typeof a?.name==='string'?a.name.slice(0,128):typeof a?.id==='string'?a.id.slice(0,128):p.author;}if(p.source && p.author)p.creditMode='linked_author';}
    function begin(meta={}){
      return meta.workspace===true?withListFence(()=>beginDraft(meta)):beginDraft(meta);
    }
    async function beginDraft(meta){
      if(meta.count!==undefined && (!Number.isSafeInteger(meta.count) || meta.count<1 || meta.count>P.MEDIA))throw Error('POST_LIMIT');
      if(meta.selectedIndex!==undefined && (!Number.isSafeInteger(meta.selectedIndex)||meta.selectedIndex<0||!meta.count||meta.selectedIndex>=meta.count))throw Error('POST_INVALID');
      if(meta.capture!==undefined && (typeof meta.capture!=='string'||!meta.capture||meta.capture.length>32768))throw Error('POST_INVALID');
      const preferred=meta.collecting&&!meta.channel&&!meta.editorChannel?await d.preferredPostingChannel?.():undefined;
      const captureKey=meta.capture?Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify([meta.capture,meta.count || 0,meta.selectedIndex ?? null])))),b=>b.toString(16).padStart(2,'0')).join(''):'';
      const matching=(rows,channel)=>captureKey&&rows.find(p=>p.captureKey===captureKey&&p.state!=='published'&&(channel===undefined||p.channel===channel));
      const reuse=p=>{if(p.state==='deleting')throw Object.assign(Error('POST_BUSY'),{draftId:p.id});return {...p,reused:true};};
      const retryable=p=>meta.retryEmptyCapture===true&&meta.collecting===true&&p.state==='draft'&&!p.collecting&&!p.upload&&!p.append&&!p.garbage?.length&&p.items.every(item=>item.state==='failed'&&!item.size);
      async function reopen(draft){
        if(!retryable(draft)||collecting.has(draft.id))return reuse(draft);
        collecting.add(draft.id);
        let resumed,current;
        try{
          resumed=await d.store.change(draft.id,p=>{
            if(!p||p.captureKey!==captureKey)throw Error('POST_CHANGED');
            current=p;
            if(!retryable(p))return;
            if(p.items.length)p.garbage=p.items;
            p.items=[];p.excludedItems=[];p.collecting=true;p.expected=meta.count || 0;p.error='';
            if(meta.selectedIndex===undefined)delete p.captureIndex;
            else p.captureIndex=meta.selectedIndex;
            p.updatedAt=now();p.revision++;
            return p;
          });
          return resumed?{...resumed,recaptured:true}:reuse(current);
        }finally{if(!resumed)collecting.delete(draft.id);}
      }
      const workspace=meta.workspace===true;
      const existing=!workspace&&captureKey&&matching(await d.store.all(),preferred);if(existing)return reopen(existing);
      const channel=meta.channel || meta.editorChannel;
      const status=channel?null:await d.status(),telegram=status?.providers?.find(p=>p.id==='telegram'&&p.state==='connected');
      const vkChannel=status?.vk?.state==='connected'?status.vk.channels?.[0]?.id:undefined;
      let tg=channel?{channel}:preferred!==undefined?{channel:preferred,delivery:preferred&&!preferred.startsWith('vk:')?telegram?.delivery:undefined}:telegram || {channel:vkChannel};
      if(meta.autoSelectChannel && !tg.channel){
        const available=telegram?.channel || telegram?.channels?.[0]?.id;
        tg=available?{channel:available,delivery:telegram.delivery}:{channel:vkChannel};
      }
      const destination=tg.channel || '';
      const working=rows=>rows.filter(p=>p.channel===destination&&p.state==='draft').sort((a,b)=>Number(emptyDraft(a))-Number(emptyDraft(b))||b.updatedAt-a.updatedAt)[0];
      const snapshot=workspace?await d.store.all():[];
      const exact=matching(snapshot,destination) || (meta.autoSelectChannel && !preferred && matching(snapshot,''));
      const current=working(snapshot);
      const newCapture=meta.collecting===true;
      const canReplace=p=>p&&!p.collecting&&!p.upload&&!p.append&&!p.garbage?.length&&!p.vkEdit&&!p.maybe&&!p.secondary;
      const conflict=p=>Object.assign(Error('POST_DRAFT_IN_USE'),canReplace(p)?{draftConflict:{id:p.id,revision:p.revision}}:{});
      const replace=meta.replaceDraft;
      const sameDraft=p=>p?.id===replace.id&&p.revision===replace.revision&&canReplace(p);
      const claim=current&&newCapture&&(replace?sameDraft(current):emptyDraft(current))?current:null;
      if(meta.autoSelectChannel && !destination){if(exact)return reuse(exact);throw Error('POST_NO_CHANNEL');}
      if(workspace&&!meta.channel){
        if(exact)return reopen(exact);
        if(current&&!newCapture)return reuse(current);
        if(replace&&!claim)throw Error('POST_CHANGED');
        if(current&&!claim)throw conflict(current);
      }
      const id=claim?.id || 'post-'+(d.id?d.id():crypto.randomUUID());
      const source=P.source(meta.source);let author='';try{const u=new URL(source);if(/^(www\.)?(x|twitter)\.com$/.test(u.hostname))author=/^\/([\w]{1,15})\/status\/\d+(?:\/|$)/.exec(u.pathname)?.[1] || '';}catch{}
      const shareSource=await shares(source);
      const booruAuthor=root.MediaLatchBooruInline?.author(meta.booruAuthor);
      const authorProfile=author&&(!booruAuthor||booruAuthor.toLowerCase()===author.toLowerCase())?'https://x.com/'+author:'';
      author=booruAuthor||author;
      const preset=claim||meta.preparedStyle?null:await selectedPreset(tg?.channel);
      if(preset)await d.target(tg.channel,preset.format.delivery);
      const channelStyle=await defaults(tg?.channel || '',authorProfile?'profile':'post');
      const style=claim?P.presetFormat(claim):meta.preparedStyle || (preset?{...channelStyle,...preset.format}:channelStyle);
      if(meta.textOnly===true)style.publishMode='text';
      const locale=root.ImageSaverI18n,preferences=d.preferences?await d.preferences.get(['uiLanguage','postingCopySourceText']):{};
      const language=locale?.resolve(preferences?.uiLanguage,locale.uiLanguage(root.chrome,root.navigator))==='ru'?'ru':'en';
      const channelCopy=(await d.store.channelDefaults())?.sourceCopy?.channels?.[destination];
      const copySourceText=typeof channelCopy==='boolean'?channelCopy:style.copySourceText ?? (preferences?.postingCopySourceText!==false);
      const originalText=typeof meta.originalText==='string'?meta.originalText.slice(0,10000):undefined;
      const captureTags=P.mergeTags(typeof meta.tags==='string'?meta.tags.slice(0,10000):''),tags=P.mergeTags(style.tags,captureTags);
      if(workspace&&!meta.channel&&!claim&&!current&&!exact&&(meta.keepReceipt||snapshot.length>=P.LIMIT)){
        const settled=snapshot.filter(p=>p.id!==meta.keepReceipt&&p.channel===destination&&P.recyclable(p)).sort((a,b)=>a.updatedAt-b.updatedAt);
        for(const p of meta.keepReceipt?settled:settled.slice(0,1))await d.request('STAGING_POST_REMOVE',{id:p.id,revision:p.revision,expectedState:'settled'}).catch(()=>{});
      }
      // Register before committing so a concurrent editor read cannot recover a live capture as interrupted.
      if(meta.collecting===true)collecting.add(id);
      try{
        let created=false;
        const commit=()=>d.store.change(id,(p,rows)=>{
          const found=matching(rows,workspace?destination:preferred);if(found)return found;
          if(workspace){
            const active=working(rows);
            if(active&&!newCapture)return active;
            if(replace){if(!sameDraft(active))throw Error('POST_CHANGED');}
            else if(claim?active?.id!==id||p.revision!==claim.revision||!emptyDraft(p):active)throw conflict(active);
          }
          if(!claim&&(workspace?rows.length>=P.LIMIT*2||rows.filter(p=>!P.recyclable(p)).length>=P.LIMIT:rows.length>=P.LIMIT))throw Error('POST_LIMIT');
          created=true;
          return {id,state:'draft',collecting:newCapture,expected:meta.count || 0,...workspace?{workspace:true}:{},...captureKey?{captureKey}:{},...meta.selectedIndex!==undefined?{captureIndex:meta.selectedIndex}:{},source,shareSource,authorProfile,text:originalText!==undefined?(copySourceText?originalText:''):typeof meta.text==='string'?meta.text.slice(0,10000):'',textFormat:originalText!==undefined?'plain':'links',author,creditMode:author?'linked_author':'raw_url',authorLinkTarget:authorProfile?'profile':'post',fandom:'',hideLinkPreview:true,spoiler:false,silent:false,language,includeSource:true,vkNativeSource:false,vkSigned:false,...style,tags,tagsEdited:false,...captureTags?{captureTags}:{},...originalText!==undefined?{originalText,sourceTextManaged:true,copySourceText}:typeof channelCopy==='boolean'?{copySourceText}:{},platform:P.platform(destination),channel:destination,delivery:style.delivery || tg?.delivery || 'media',items:[],...replace&&p.items.length?{garbage:p.items}:{},revision:claim?claim.revision+1:1,createdAt:claim?.createdAt ?? now(),updatedAt:now(),error:''};
        });
        const row=meta.channel?await d.withPinned(meta.channel,commit,meta.issuer):await commit();
        if(!created){collecting.delete(id);return reopen(row);}return row;
      }catch(e){collecting.delete(id);throw e;}
    }
    async function renewWorkspace(row){
      if(!row?.workspace||!P.recyclable(row))return;
      // Publication is already committed. A failed local renewal must never report a failed send.
      // The next post keeps the channel formatting, while the spoiler belongs to the previous media.
      try{const {tags}=await draftDefaults(row.channel);await begin({workspace:true,editorChannel:row.channel,preparedStyle:{...P.presetFormat(row),tags,spoiler:false},keepReceipt:row.id});}catch{}
    }
    async function fromSave(job){
      if(!job || job.state!=='complete' || job.archived)throw Error('POST_FILE_INVALID');
      const row=await begin({source:job.postUrl});
      return change(row.id,p=>credit(p,job));
    }
    async function appendSaves(id,revision,jobs,files){
      const source=root.ImageSaverFeedback?.safePostUrl(jobs[0].postUrl);
      const metadata=source && jobs.every(job=>root.ImageSaverFeedback.safePostUrl(job.postUrl)===source)?{source,shareSource:await shares(source)}:null;
      if(metadata)credit(metadata,jobs[0]);
      return (await d.request('STAGING_POST_APPEND_SAVES',{id,revision,files,credit:metadata})).draft;
    }
    function fromSaves(jobs,files){
      const key=JSON.stringify(jobs.map(j=>[j.id,j.op]));
      if(savedImports.has(key))return savedImports.get(key);
      const pending=(async()=>{
        const source=P.source(jobs[0].postUrl),sameSource=source && jobs.every(j=>P.source(j.postUrl)===source);
        const row=await withListFence(()=>begin({source:sameSource?source:'',collecting:true,count:jobs.length,capture:'saved:'+key})).catch(e=>{if(e.message==='POST_BUSY'&&e.draftId)e.message='POST_FAILED';throw e;});
        if(row.reused){if(row.collecting)throw Object.assign(Error('POST_BUSY'),{draftId:row.id});if(!row.savedImportComplete)throw Object.assign(Error('POST_INTERRUPTED'),{draftId:row.id});return row;}
        try{
          if(sameSource)await change(row.id,p=>credit(p,jobs[0]));
          await d.request('STAGING_POST_FROM_SAVES',{id:row.id,files});
          return await finish(row.id,'',true);
        }catch(e){
          try{const failed=await finish(row.id,'POST_INTERRUPTED');await d.request('STAGING_POST_REMOVE',{id:row.id,revision:failed.revision,expectedState:'draft'});}
          catch{e.draftId=row.id;}
          throw e;
        }
      })().finally(()=>savedImports.delete(key));
      savedImports.set(key,pending);return pending;
    }
    async function finish(id,error='',savedImport=false){
      try{
        const current=await d.store.get(id);let shareSource=current?.source || '';
        try{shareSource=await shares(shareSource);}catch{} // Optional mirror preferences must not leave capture stuck.
        return await change(id,p=>{p.collecting=false;p.shareSource=shareSource;if(p.captureIndex!==undefined){p.excludedItems=p.items.filter(i=>i.index!==p.captureIndex).map(i=>i.id);delete p.captureIndex;}if(error || !p.items.length || p.expected && p.items.length!==p.expected || p.items.some(i=>i.state!=='ready')){if(savedImport)throw Error('POST_INTERRUPTED');p.error='POST_INTERRUPTED';}else if(savedImport)p.savedImportComplete=true;});
      }finally{collecting.delete(id);}
    }
    async function list(){
      // Fence the recovery snapshot, so a delayed LIST can never interrupt a newer capture.
      const snapshot=await withListFence(async()=>({live:[...collecting],abandoned:(await d.store.all())
        .filter(p=>p.collecting&&!collecting.has(p.id)).map(p=>[p.id,p.revision])}));
      let timer;
      try{
        const result=await Promise.race([d.request('STAGING_POST_LIST',snapshot),
          new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('POST_FAILED')),2500);})]);
        return result.drafts;
      }finally{clearTimeout(timer);}
    }
    async function save(id,value,revision){
      const clean=P.edits(value);
      const current=await d.store.get(id);if(!current)throw Error('POST_MISSING');const shareSource=await shares(current.source);
      const oldTags=current.workspace&&current.channel&&current.channel!==clean.channel?(await draftDefaults(current.channel)).tags:'';
      const row=await change(id,(p,rows,replaceSibling)=>{
        if(p.state!=='draft'||p.collecting||p.upload||p.revision!==revision)throw Error('POST_CHANGED');
        if(clean.excludedItems.some(id=>!p.items.some(i=>i.id===id)))throw Error('POST_INVALID');
        if(p.channel!==clean.channel){
          if(p.append)throw Error('POST_CHANGED');
          const others=rows.filter(other=>other.state==='draft'&&other.channel===clean.channel&&(p.workspace||other.workspace));
          if(others.length>1||others.some(other=>!emptyDraft(other)))throw Error('POST_DRAFT_IN_USE');
          const empty=others[0];
          if(empty){
            const restore=p.workspace&&p.channel&&!rows.some(other=>other.id!==id&&other.state==='draft'&&other.channel===p.channel);
            const format=restore?P.edits({...P.presetFormat(p),tags:oldTags,tagsEdited:false,channel:p.channel,text:'',textFormat:p.textFormat,language:p.language}):null;
            replaceSibling(empty.id,format?{...format,id:empty.id,state:'draft',workspace:true,source:'',shareSource:'',authorProfile:'',items:[],revision:empty.revision+1,createdAt:now(),updatedAt:now(),error:''}:null);
            p.workspace=true;
          }
        }
        if(typeof p.originalText==='string'&&(clean.sourceTextManaged===false||clean.text!==(clean.copySourceText===false?'':p.originalText)||clean.textFormat!=='plain')){
          delete p.originalText;
          clean.sourceTextManaged=false;
        }
        Object.assign(p,clean,{shareSource});p.error='';
      });
      if(row.channel && d.store.translator)await d.store.translator(row.channel,row.translator).catch(()=>{});
      try{await writeDefaults(row.channel,row,row.translator,true);}catch{row.defaultsError='POST_DEFAULTS_FAILED';}return row;
    }
    async function saveDefaults(channel,value){
      await d.target(channel,'media');
      try{await writeDefaults(channel,value);}catch{throw Error('POST_DEFAULTS_FAILED');}return true;
    }
    async function reorder(id,items,revision){return change(id,p=>{if(p.state!=='draft' || p.collecting || p.upload || p.revision!==revision)throw Error('POST_CHANGED');if(!Array.isArray(items) || items.length!==p.items.length || new Set(items).size!==items.length || items.some(i=>!p.items.some(x=>x.id===i)))throw Error('POST_INVALID');p.items=items.map((id,index)=>({...p.items.find(i=>i.id===id),index}));});}
    async function dropItem(id,item,revision){
      let removed;
      await change(id,p=>{if(p.state!=='draft' || p.collecting || p.upload || p.revision!==revision)throw Error('POST_CHANGED');removed=p.items.find(i=>i.id===item);if(!removed)throw Error('POST_INVALID');removed.state='failed';delete removed.vkUploaded;});
      // Keep the file reference and budget charged until cleanup succeeds; a restart can retry removal.
      await d.request('STAGING_REMOVE',{id:removed.id});
      return change(id,p=>{if(p.state!=='draft' || p.collecting)throw Error('POST_BUSY');p.items=p.items.filter(i=>i.id!==item);p.excludedItems=p.excludedItems?.filter(id=>id!==item) || [];});
    }
    async function publish(id,revision){
      const row=await d.store.get(id);if(!row)throw Error('POST_BUSY');
      if(row.revision!==revision)throw Error('POST_CHANGED');
      const retry=row.state==='published'&&row.secondary&&['pending','failed'].includes(row.secondary.state);
      if((!retry&&row.state!=='draft') || row.collecting || row.vkEdit || editing.has(id))throw Error('POST_BUSY');
      let secondaryTarget;
      if(retry){
        secondaryTarget=await d.target(row.secondary.channel,row.delivery);
        if(!sameTarget(secondaryTarget,row.secondary.target))throw Error('CLOUD_ACCOUNT_CHANGED');
      }else if(row.secondaryChannel){
        P.edits(row);
        secondaryTarget=await d.target(row.secondaryChannel,row.delivery);
      }
      const target=retry?row.target:await d.target(row.channel,row.delivery);
      // The offscreen sender owns the durable result even if the editor closes while awaiting the reply.
      await d.request('STAGING_POST_PUBLISH',{id,target,secondaryTarget,revision:row.revision});
      if(row.workspace)await renewWorkspace(await d.store.get(id).catch(()=>null));
      return true;
    }
    async function editPublishedVk(id,revision,text){
      if(!P.ID.test(id || '')||!Number.isSafeInteger(revision)||revision<1||typeof text!=='string'||text.length>15895)throw Error('POST_INVALID');
      if(editing.has(id))throw Error('POST_BUSY');editing.add(id);
      let row,attempted=false,wasPending=false;
      try{
        row=await change(id,p=>{
          if(p.revision!==revision)throw Error('POST_CHANGED');
          if(p.secondary&&p.secondary.state!=='published')throw Error('POST_BUSY');
          if(p.state!=='published'||p.manualPublishedAt||!p.publishedAt||p.target?.provider!=='vk'||p.target.root!==p.channel||!/^vk:-[1-9][0-9]{0,14}$/.test(p.channel)||typeof p.target.account!=='string'||!Array.isArray(p.messageIds)||p.messageIds.length!==1||!Number.isSafeInteger(p.messageIds[0])||p.messageIds[0]<=0||!Array.isArray(p.items))throw Error('VK_EDIT_UNSUPPORTED');
          if(p.vkEdit&&p.vkEdit.text!==text)throw Error('POST_BUSY');wasPending=!!p.vkEdit;
          const caption=P.vkCaption({...p,text});if(!caption||caption.length>15895)throw Error('POST_TEXT_LIMIT');
          p.vkEdit={text};
        });
        const target=await d.vkEditTarget(row.channel,row.target.account),postId=row.messageIds[0],owner=Number(row.channel.slice(3));
        const result=await d.vkEditCall(target,postId),remote=result?.items;
        if(!Array.isArray(remote)||remote.length!==1||remote[0]?.owner_id!==owner||remote[0]?.id!==postId||typeof remote[0]?.text!=='string')throw Error('VK_PROTOCOL');
        const post=remote[0];
        if(post.copy_history!==undefined&&(!Array.isArray(post.copy_history)||post.copy_history.length)||post.geo||post.post_type&&post.post_type!=='post'||post.carousel_offset||post.donut?.is_donut||post.post_source?.type==='repost'||post.postponed_id||post.marked_as_ads||post.type&&post.type!=='post'||post.is_deleted||post.poster||post.carousel)throw Error('VK_EDIT_UNSUPPORTED');
        const attachments=[];
        const validUrl=value=>{try{const u=new URL(value);return typeof value==='string'&&value.length<=2048&&!/[\s,\x00-\x1f\x7f]/.test(value)&&!u.username&&!u.password&&['http:','https:'].includes(u.protocol);}catch{return false;}};
        if(post.attachments!==undefined&&!Array.isArray(post.attachments))throw Error('VK_EDIT_UNSUPPORTED');
        for(const attachment of post.attachments||[]){
          const type=attachment?.type, value=attachment?.[type];
          if(type==='link'){if(!validUrl(value?.url))throw Error('VK_EDIT_UNSUPPORTED');attachments.push(value.url);continue;}
          if(!['photo','video','doc','audio','poll','album'].includes(type)||!value||!Number.isSafeInteger(value.owner_id)||!value.owner_id||!Number.isSafeInteger(value.id)||value.id<=0||value.access_key!==undefined&&(typeof value.access_key!=='string'||!/^[A-Za-z0-9_-]{1,256}$/.test(value.access_key)))throw Error('VK_EDIT_UNSUPPORTED');
          attachments.push(type+value.owner_id+'_'+value.id+(value.access_key!==undefined?'_'+value.access_key:''));
        }
        if(row.buttonUrl){if(!validUrl(row.buttonUrl))throw Error('VK_EDIT_UNSUPPORTED');if(!attachments.includes(row.buttonUrl))attachments.push(row.buttonUrl);}
        const desired=P.vkCaption({...row,text}),old=P.vkCaption(row);
        if(post.text!==desired){
          if(post.text!==old&&(row.includeSource||post.text!==P.vkCaption({...row,author:''})))throw Error('VK_EDIT_CONFLICT');
          attempted=true;const edited=await d.vkEditCall(target,postId,desired,{attachments:attachments.join(','),signed:row.vkSigned?1:0,copyright:row.vkNativeSource&&(row.includeSource||post.copyright?.link===P.source(row.source))?P.source(row.source):undefined});
          if(edited?.post_id!==postId)throw Error('VK_PROTOCOL');
        }
        return await change(id,p=>{if(p.revision!==row.revision||p.state!=='published'||p.vkEdit?.text!==text)throw Error('POST_CHANGED');p.text=text;delete p.vkEdit;});
      }catch(e){
        if(row&&((!wasPending&&(!attempted||e.notSent===true))||['VK_EDIT_CONFLICT','VK_EDIT_UNSUPPORTED'].includes(e.message)))await change(id,p=>{if(p.revision===row.revision&&p.vkEdit?.text===text)delete p.vkEdit;}).catch(()=>{});
        throw e;
      }finally{editing.delete(id);}
    }
    async function markPublished(id,revision,leg){
      if(leg!==undefined&&leg!=='primary'&&leg!=='secondary')throw Error('POST_INVALID');
      const at=now();
      return d.store.change(id,p=>{
        if(!p || p.revision!==revision)throw Error('POST_CHANGED');
        if(leg==='secondary'){
          const second=p.secondary;
          if(p.state!=='published'||second?.state!=='uncertain'||second.maybe!==true||!['telegram','vk'].includes(second.target?.provider)||second.target.root!==second.channel)throw Error('POST_BUSY');
          second.state='published';second.manualPublishedAt=at;second.error='';
        }else{
          if(p.state!=='uncertain' || p.maybe!==true || !['telegram','vk'].includes(p.target?.provider) || p.target.root!==p.channel)throw Error('POST_BUSY');
          if(p.target.provider==='telegram'&&Number.isSafeInteger(p.scheduledAt))throw Error('POST_BUSY');
          p.state='published';p.manualPublishedAt=at;p.error='';
        }
        p.updatedAt=at;p.revision++;return p;
      },at);
    }
    const sameTarget=(a,b)=>a&&b&&['provider','account','issuer','root','delivery'].every(k=>a[k]===b[k]);
    function arm(){
      const pending=arming.then(async()=>{if(!d.alarms)return;
      const pending=(await d.store.all()).filter(p=>p.state==='scheduled'&&Number.isSafeInteger(p.scheduledAt));
      if(pending.length)await d.alarms.create('medialatch-posts',{when:Math.max(now()+1000,Math.min(...pending.map(p=>p.scheduledAt)))});
      else await d.alarms.clear('medialatch-posts');
      });arming=pending.catch(()=>{});return pending;
    }
    async function schedule(id,revision,mode,at){
      if(!['queue','at'].includes(mode))throw Error('POST_SCHEDULE_INVALID');
      const current=await d.store.get(id);if(!current)throw Error('POST_MISSING');
      if(current.secondaryChannel)throw Error('POST_SCHEDULE_INVALID');
      const target=await d.target(current.channel,current.delivery);
      if(P.serverSchedule(target)){
        const publish=async()=>{
          const draft=await d.store.get(id);
          if(draft?.state!=='draft'||draft.revision!==revision||draft.channel!==current.channel||draft.collecting||draft.upload)throw Error('POST_CHANGED');
          let when=at;
          if(mode==='queue'){
            const slots=target.provider==='telegram'?(await d.telegramQueue(target)).map(post=>post.at):await d.vkScheduledSlots(target);
            when=slots.reduce((latest,slot)=>Math.max(latest,slot),now())+7200000;
          }
          if(!P.scheduleTimeValid(when,now()))throw Error('POST_SCHEDULE_INVALID');
          await d.request('STAGING_POST_PUBLISH',{id,target,revision,publishAt:when});
          const receipt=await d.store.get(id);
          await renewWorkspace(receipt);
          return receipt;
        };
        const pending=(channelQueues.get(current.channel)||Promise.resolve()).catch(()=>{}).then(publish);channelQueues.set(current.channel,pending);
        try{return await pending;}finally{if(channelQueues.get(current.channel)===pending)channelQueues.delete(current.channel);}
      }
      if(!d.alarms)throw Error('POST_SCHEDULE_INVALID');
      const row=await change(id,(p,rows)=>{if(p.state!=='draft'||p.collecting||p.upload||p.revision!==revision)throw Error('POST_CHANGED');
        Object.assign(p,P.edits(p));
        const {error}=P.publication(p,target);if(error)throw Error(error);
        const when=mode==='queue'?Math.max(now(),...rows.filter(r=>r.id!==id&&r.channel===current.channel&&r.state==='scheduled'&&Number.isSafeInteger(r.scheduledAt)).map(r=>r.scheduledAt))+7200000:at;
        if(!P.scheduleTimeValid(when,now()))throw Error('POST_SCHEDULE_INVALID');
        p.state='scheduled';p.scheduleTarget={...target};p.scheduledAt=when;p.error='';
      });
      try{
        await arm();
      }catch(e){await d.store.change(id,p=>{if(p?.state==='scheduled'&&p.revision===row.revision){p.state='draft';delete p.scheduleTarget;delete p.scheduledAt;p.revision++;p.error='POST_SCHEDULE_INVALID';return p;}});throw e;}
      return d.store.get(id);
    }
    async function unschedule(id,revision){const row=await change(id,p=>{if(p.state!=='scheduled'||p.revision!==revision)throw Error('POST_CHANGED');p.state='draft';delete p.scheduleTarget;delete p.scheduledAt;});await arm();return row;}
    function runDue(){
      if(running)return running;
      running=(async()=>{try{for(const row of (await d.store.all()).filter(p=>p.state==='scheduled'&&p.scheduledAt<=now()).sort((a,b)=>a.scheduledAt-b.scheduledAt)){
        try{const target=await d.target(row.channel,row.delivery);if(!sameTarget(target,row.scheduleTarget))throw Error('CLOUD_ACCOUNT_CHANGED');await d.request('STAGING_POST_PUBLISH',{id:row.id,target,revision:row.revision,scheduledAt:row.scheduledAt});if(row.workspace)await renewWorkspace(await d.store.get(row.id).catch(()=>null));}
        catch(e){await d.store.change(row.id,p=>{if(p?.state==='scheduled'&&p.revision===row.revision){p.state='draft';delete p.scheduleTarget;delete p.scheduledAt;p.error=/^(?:CLOUD_|POST_)[A-Z_]+$/.test(e?.message)?e.message:'POST_INTERRUPTED';p.revision++;return p;}});}
      }}finally{await arm();}})().finally(()=>{running=null;});return running;
    }
    return {begin,fromSave,fromSaves,appendSaves,savedEligible:async files=>(await d.request('STAGING_POST_SAVED_ELIGIBLE',{files})).files,finish,list,save,defaults,draftDefaults,saveDefaults,rememberTiming,rememberSourceCopy,timing:async()=>(await d.store.channelDefaults())?.timing,presets:()=>d.store.presets(),savePreset,removePreset,defaultPreset,dropItem,reorder,publish,editPublishedVk,markPublished,schedule,unschedule,runDue,arm,collecting,capture:async(id,job)=>{if(!collecting.has(id))throw Error('POST_CHANGED');const r=await d.request('STAGING_POST_CAPTURE',{id,job});return 'post:'+r.fileId;},migrateDefaults,remove:async(id,revision,expectedState)=>{await d.request('STAGING_POST_REMOVE',{id,revision,expectedState});if(expectedState==='any')await arm();}};
  }
  root.MediaLatchPostRuntime={create};
})(globalThis);

function logInlinePosting(message,sender,action,out,code,details){
  dbg('posting.inline',action,out,code,details,{cid:dbgCidOf(message),tab:sender?.tab?.id,frame:sender?.frameId});
}

const INLINE_POST_ERRORS=new Set([
  'POST_NO_CHANNEL','POST_ALBUM_LIMIT','POST_LIMIT','POST_INVALID','POST_DRAFT_IN_USE',
  'POST_CHANGED','POST_BUSY','POST_INTERRUPTED','POST_OVERLAY_UNAVAILABLE','CLOUD_CHANNEL_INVALID',
  'CLOUD_CHANNEL_DENIED','CLOUD_NOT_CONNECTED','VK_DESTINATION','UGOIRA_PIXEL_LIMIT','UGOIRA_GIF_LIMIT','UGOIRA_TIMEOUT'
]);
async function inlinePostingReply(message,sender,handler){
  let failure;
  try{
    const handled=await handler(message,sender);
    if(!postingCaptures.has(message))throw Error(handled===false?'POST_INVALID':'POST_NO_MEDIA');
  }catch(error){failure=error || Error('POST_PREPARE_FAILED');}

  const dest=postingCaptures.get(message);
  if(dest){
    if(!dest.reused)try{
      const row=await posts.finish(dest.draftId,failure?'POST_INTERRUPTED':'');
      if(row?.error && !failure)failure=Error(row.error);
    }catch(error){
      logInlinePosting(message,sender,'finish','failed',dbgCode(error?.message) || 'POST_FINISH_FAILED');
      failure ??= error || Error('POST_FINISH_FAILED');
    }
    if(!dest.editorOpened && (message.postManager===true || !await tryInlinePostingEditor(dest.draftId,message,sender,false))){
      failure ??= Error('POST_OVERLAY_UNAVAILABLE');
    }
  }
  if(!failure){
    logInlinePosting(message,sender,'prepare','ok');
    return {received:true};
  }
  const code=dbgCode(failure.message) || 'POST_PREPARE_FAILED';
  logInlinePosting(message,sender,'prepare','failed',code);
  return {received:false,postError:INLINE_POST_ERRORS.has(code)?code:'POST_PREPARE_FAILED',
    ...(code==='POST_DRAFT_IN_USE'?{replaceTicket:failure.replaceTicket}:{})};
}
