// Own page notices only; no media lookup, page event bridge or desktop notification API.
(function () {
  if (window.top !== window || globalThis.__mediaLatchNotices || !chrome.runtime?.onMessage) return;
  globalThis.__mediaLatchNotices = true;
  const motion=window.matchMedia?.('(prefers-reduced-motion: reduce)');
  let uiMotion, motionReady=false;
  const reduced=()=>{
    return !motionReady || uiMotion==='reduced' || uiMotion!=='full' && window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches;
  };

  const { show, validPreview, updateThumbnail, updatePrefs, motionChanged } = globalThis.MediaLatchNoticeRenderer({
    reduced,
    getSourceLink: op => chrome.runtime.sendMessage({action:'SOURCE_LINK_GET',op,kind:'post'}),
    openNotice: (id, preview) => chrome.runtime.sendMessage({action:'MEDIALATCH_NOTICE_OPEN',id,...(preview ? {preview} : {})}),
    copyText: url => globalThis.MediaLatchCopyKit?.copyText(url),
  });

  chrome.runtime.onMessage.addListener((message,sender,respond)=>{
    if(message?.action==='MEDIALATCH_NOTICE_PREVIEW') {
      if(sender?.id!==chrome.runtime.id || sender.tab || message.origin!==location.origin || typeof message.id!=='string' || !/^[a-z0-9-]{6,48}$/.test(message.id) || !validPreview(message.thumbnail)) {respond({success:false});return false;}
      updateThumbnail(message.id, message.thumbnail);
      respond({success:true});return false;
    }
    if(message?.action!=='MEDIALATCH_NOTICE')return false;
    const n=message.notice;
    if(n && (n.test!==undefined || n.frameCapture!==undefined && n.frameCapture!==true || n.durationMs!==undefined && ![0,2000,4000,8000].includes(n.durationMs))){respond({success:false});return false;}
    if(sender?.id!==chrome.runtime.id || sender.tab || !n || n.origin!==location.origin || typeof n.id!=='string' || !/^[a-z0-9-]{6,48}$/.test(n.id) || (n.canShare!==undefined && typeof n.canShare!=='boolean') || (n.canShare===true && !['copyLabel','copyLatestLabel','copiedLabel','copyFailedLabel','copyUnconfirmedLabel'].every(k=>typeof n[k]==='string' && n[k].length>0 && n[k].length<=120)) || !['success','error'].includes(n.kind) || typeof n.successEnabled!=='boolean' || (n.authorLabel!==undefined && !(typeof n.authorLabel==='string' && n.authorLabel.length>0 && n.authorLabel.length<=80)) || !['title','message','actionLabel','dismissLabel','summaryTitle','savedLabel','failedLabel'].every(k=>typeof n[k]==='string' && n[k].length>0 && n[k].length<=240) || (n.thumbnail!==undefined && !validPreview(n.thumbnail)) || (['compactTitle','compactMessage'].some(k=>n[k]!==undefined && !(typeof n[k]==='string' && n[k].length>0 && n[k].length<=240))) || (n.siteLabel!==undefined && !(typeof n.siteLabel==='string' && n.siteLabel.length>0 && n.siteLabel.length<=80)) || (n.mediaType!==undefined && !['pic','gif','video','unknown'].includes(n.mediaType)) || (n.openLabel!==undefined && !(typeof n.openLabel==='string' && n.openLabel.length>0 && n.openLabel.length<=40)) || (n.badge!==undefined && !(typeof n.badge==='string' && /^[1-9]\d{0,4}$/.test(n.badge))) || (n.batch!==undefined && !(typeof n.batch==='string' && /^[a-z0-9-]{6,64}$/.test(n.batch) && typeof n.final==='boolean')) || (['dismissBatch','updateOnly'].some(k=>n[k]!==undefined && !(n.batch && typeof n[k]==='boolean')))) {respond({success:false});return false;}
    try {
      if(!motionReady && (n.uiMotion==='full' || n.uiMotion==='reduced'))setMotion(n.uiMotion);
      respond({success:show(n)});
    }catch(_){respond({success:false});}
    return false;
  });
  function setMotion(value){
    if(motionReady && uiMotion===value)return;
    motionReady=true;
    uiMotion=value;
    motionChanged();
  }
  motion?.addEventListener?.('change',motionChanged);
  chrome.storage?.onChanged?.addListener((changes,area)=>{
    if(area!=='local')return;
    updatePrefs(changes);
    if(changes.uiMotion)setMotion(changes.uiMotion.newValue);
  });
  chrome.storage?.local?.get?.(['uiMotion'])?.then(prefs=>{if(!motionReady)setMotion(prefs.uiMotion);},()=>{});
})();
