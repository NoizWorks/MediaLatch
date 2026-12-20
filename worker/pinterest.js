// Same selected pin for native menu and inline controls; no page-wide first-video fallback.
function readPinterestSelection(proof,outboundHref='',pinId='') {
  try {
    const cap=globalThis.__imageSaverContextTarget,el=cap?.ref?.deref();
    if(!cap || cap.proof!==proof || Date.now()-cap.at<0 || Date.now()-cap.at>=30000 || !el || !cap.unchanged(el))return null;
    const P=globalThis.MediaLatchPinterest;
    if(!cap.media && !cap.pinterestCheck && cap.selectable && pinId && P?.page(location.href) && el.closest(P.PIN_CARD)) {
      const pin=P.pin(cap.linkHref);
      if(pin?.id===pinId && el.closest('a[href]')?.href===cap.linkHref)return {id:pin.id,postUrl:pin.url,kind:'pin-link'};
    }
    if(!cap.pinterestCheck?.() || cap.media && !cap.media.check())return null;
    if(outboundHref && cap.linkHref!==outboundHref)return null;
    const media=cap.media?.ref?.deref() || el;
    const s=P?.snapshot(media,location.href);
    return s?{id:s.id,postUrl:s.postUrl,kind:s.kind,src:s.src,poster:s.poster}:null;
  }catch(_){return null;}
}
function pinterestSaveSelection(value) {
  if(value?.kind!=='pin-link')return MediaLatchPinterest.descriptor(value);
  const pin=MediaLatchPinterest.pin(value.postUrl);
  return pin && pin.id===value.id ? {id:pin.id,postUrl:pin.url,kind:'pin-link'} : null;
}
async function pinterestSelection(tab,documentId,proof,outboundHref='',pinId='') {
  if(!tab?.id || !documentId || !proof)return null;
  try { const r=await chrome.scripting.executeScript({target:{tabId:tab.id,documentIds:[documentId]},injectImmediately:true,func:readPinterestSelection,args:[proof,outboundHref,pinId]});return pinterestSaveSelection(r?.[0]?.result); }catch(_){return null;}
}
function pinterestDeclaredMedia(html,selected) {
  const d=pinterestSaveSelection(selected);if(!d)return null;
  const linkOnly=d.kind==='pin-link';
  const pins=MediaLatchPinterest.parsePinHtml(html,d.id),choices=[];
  const key=raw=>{try{return new URL(raw).pathname.match(/([a-f0-9]{32})/i)?.[1]?.toLowerCase() || '';}catch(_){return '';}};
  for(const p of pins) {
    const images=Object.values(p.images || {}).concat(Object.entries(p).filter(([k])=>/^images?_/.test(k)).map(([,v])=>v));
    const imageUrls=images.map(x=>MediaLatchPinterest.mediaUrl(x?.url,'image')).filter(Boolean);
    if(d.kind==='image' && !imageUrls.some(x=>key(x) && key(x)===key(d.src)))continue;
    const lists=[];
    if(p.videos?.video_list || p.videos?.videoList)lists.push(p.videos.video_list || p.videos.videoList);
    const story=p.story_pin_data || p.storyPinData;
    if(linkOnly && (p.carousel_data || p.carouselData || p.carousel_slots || p.carouselSlots ||
        story && (story.pages?.length!==1 || story.pages[0]?.blocks?.length!==1)))return null;
    for(const page of (story?.pages || []).slice(0,100))for(const block of (page.blocks || []).slice(0,100)) {
      const v=block.video || block.videoDataV2;if(v?.video_list || v?.videoList)lists.push(v.video_list || v.videoList);
    }
    if(lists.length) {
      if(linkOnly && lists.length!==1)return null;
      const matching=lists.filter(list=>Object.values(list).some(v=>key(v?.thumbnail) && key(v.thumbnail)===key(d.poster || d.src)));
      const list=matching.length===1?matching[0]:lists.length===1?lists[0]:null;
      if(!list)continue;
      const videos=Object.values(list).map(v=>({url:MediaLatchPinterest.mediaUrl(v?.url,'video'),width:Number(v?.width)||0,height:Number(v?.height)||0})).filter(v=>v.url);
      if(d.kind==='video' && MediaLatchPinterest.mediaUrl(d.src,'video') && !videos.some(v=>key(v.url) && key(v.url)===key(d.src)))continue;
      videos.sort((a,b)=>(Number(/\.mp4(?:\?|$)/i.test(b.url))-Number(/\.mp4(?:\?|$)/i.test(a.url))) || b.width*b.height-a.width*a.height);
      if(videos[0])choices.push({url:videos[0].url,kind:'video',hls:Boolean(MediaLatchPinterest.hlsMaster(videos[0].url)),postUrl:d.postUrl});
    } else if(d.kind==='image' || linkOnly && !p.videos) {
      const orig=MediaLatchPinterest.mediaUrl(p.images?.orig?.url || p.images_orig?.url,'image');
      if(orig && (linkOnly || key(orig)===key(d.src)))choices.push({url:orig,kind:'image',hls:false,postUrl:d.postUrl});
    }
  }
  const unique=[...new Map(choices.map(x=>[x.url,x])).values()];
  return unique.length===1?unique[0]:null;
}
async function resolvePinterestMedia(selected) {
  const d=pinterestSaveSelection(selected);if(!d)return null;
  const html=await fetchResolverMetadata(d.postUrl,{text:true,timeoutMs:8000,credentials:'include'});
  return typeof html==='string'?pinterestDeclaredMedia(html,d):null;
}
