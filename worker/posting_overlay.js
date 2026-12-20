// Only the random, draft-scoped capability can edit from a web-accessible frame. No account credentials cross it.
(function(root){
  function create(chrome){
    const sessions=new Map(),key='medialatchPostOverlays',ttl=3600000;
    let writes=Promise.resolve();
    const ready=chrome.storage.session.get(key).then(data=>{for(const s of data?.[key] || [])if(/^[a-f0-9-]{36}$/.test(s.token) && /^post-[a-f0-9-]{36}$/.test(s.id) && Number.isSafeInteger(s.tab) && /^https?:\/\//.test(s.origin) && Date.now()-s.created>=0 && Date.now()-s.created<ttl)sessions.set(s.token,s);}).catch(()=>{});
    const persist=()=>{const rows=[...sessions.values()].slice(-8),next=writes.then(()=>chrome.storage.session.set({[key]:rows}));writes=next.catch(()=>{});return next;};
    async function forget(tab){await ready;for(const [t,s] of sessions)if(s.tab===tab)sessions.delete(t);await persist();}
    chrome.tabs.onRemoved?.addListener(tab=>{void forget(tab).catch(()=>{});});
    chrome.tabs.onUpdated?.addListener((tab,change)=>{if(change.status==='loading')void forget(tab).catch(()=>{});});
    async function open(id,sender){
      await ready;if(!sender?.tab?.id || !/^https?:\/\//.test(sender.url || ''))throw Error('POST_OVERLAY_UNAVAILABLE');
      const previous=[...sessions.values()].find(s=>s.id===id&&s.tab===sender.tab.id&&s.origin===new URL(sender.tab.url || sender.url).origin&&Date.now()-s.created>=0&&Date.now()-s.created<ttl);
      if(previous?.presetCreate===true){try{const r=await chrome.tabs.sendMessage(previous.tab,{action:'MEDIALATCH_POST_VERIFY',token:previous.token},{frameId:0});if(r?.success)return;}catch{}}
      const token=crypto.randomUUID(),session={token,id,tab:sender.tab.id,origin:new URL(sender.tab.url || sender.url).origin,created:Date.now(),document:'',presetCreate:true};
      for(const [t,s] of sessions)if(s.tab===session.tab || Date.now()-s.created>=ttl)sessions.delete(t);
      while(sessions.size>=8)sessions.delete(sessions.keys().next().value);
      sessions.set(token,session);
      let reason='OVERLAY_SESSION_FAILED';
      try{
        await persist();
        reason='OVERLAY_INJECTION_FAILED';
        await chrome.scripting.executeScript({target:{tabId:session.tab,frameIds:[0]},files:['content/content_posting.js']});
        reason='OVERLAY_SHOW_FAILED';
        const {uiMotion}=await chrome.storage.local?.get('uiMotion')?.catch(()=>({})) || {};
        const r=await chrome.tabs.sendMessage(session.tab,{action:'MEDIALATCH_POST_SHOW',token,uiMotion:uiMotion==='full'||uiMotion==='reduced'?uiMotion:undefined},{frameId:0});
        if(!r?.success)throw Error(reason);
      }catch{
        sessions.delete(token);
        await persist().catch(()=>{});
        throw Object.assign(Error('POST_OVERLAY_UNAVAILABLE'),{reason});
      }
    }
    async function authorize(m,sender){
      await ready;const s=sessions.get(m.token);
      // Chromium reports the canonical extension origin for a document loaded through a dynamic resource URL.
      if(!s || sender.id!==chrome.runtime.id || sender.url?.split(/[?#]/)[0]!==chrome.runtime.getURL('')+'popup/preview.html' || sender.tab?.id!==s.tab || !(sender.frameId>0) || typeof sender.documentId!=='string' || !sender.documentId || Date.now()-s.created>=ttl || s.document && s.document!==sender.documentId)throw Error('FORBIDDEN');
      if(m.action==='POSTS_PRESET_CREATE'&&s.presetCreate!==true)throw Error('FORBIDDEN');
      const tab=await chrome.tabs.get(s.tab);if(new URL(tab.url).origin!==s.origin)throw Error('FORBIDDEN');
      const proof=await chrome.tabs.sendMessage(s.tab,{action:'MEDIALATCH_POST_VERIFY',token:m.token},{frameId:0});if(!proof?.success)throw Error('FORBIDDEN');
      if(sessions.get(m.token)!==s || Date.now()-s.created>=ttl || s.document && s.document!==sender.documentId)throw Error('FORBIDDEN');
      s.document=sender.documentId;await persist();
      if(sessions.get(m.token)!==s || Date.now()-s.created>=ttl)throw Error('FORBIDDEN');
      return s.id;
    }
    async function close(token){await ready;const s=sessions.get(token);if(s){sessions.delete(token);await persist();await chrome.tabs.sendMessage(s.tab,{action:'MEDIALATCH_POST_HIDE',token},{frameId:0});}}
    return {open,authorize,close};
  }
  root.MediaLatchPostOverlay={create};
})(globalThis);

async function tryInlinePostingEditor(id,message,sender,inPage){
  try{
    if(inPage)await postOverlays.open(id,sender);
    else{await openPostingEditor(id);logInlinePosting(message,sender,'editor','ok');}
    return true;
  }catch(error){
    logInlinePosting(message,sender,inPage?'overlay':'editor','failed',inPage?'OVERLAY_FAILED':'EDITOR_FAILED',
      {error:dbgCode(error?.reason || error?.message)});
    return false;
  }
}
