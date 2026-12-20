// Shared Pinterest address and selected-pin proof; page metadata is data, never executable code.
(function(root) {
  const STORY_DRAG='[data-test-id="story-pin-page-drag-surface"][data-pin-drag-id]';
  const STORY_VIDEO='[data-test-id="closeup-body-image-container"] '+STORY_DRAG+' [data-test-id="story-pin-video-block"]';
  const CLOSEUP_MEDIA='[data-test-id="pin-closeup-image"], [data-test-id="pin-closeup-video"], [data-test-id="closeup-body"] [data-test-id="closeup-video-with-visibility"]:has(video), '+STORY_VIDEO;
  const PIN_CARD='[data-test-pin-id], [data-test-id="pin"], [data-test-id="pinWrapper"]';
  const page = raw => {
    try { const u=new URL(raw); return u.protocol==='https:' && !u.username && !u.password && !u.port && (u.hostname==='pinterest.com' || u.hostname.endsWith('.pinterest.com')) ? u : null; } catch (_) { return null; }
  };
  const pin = raw => { const u=page(raw),id=u?.pathname.match(/^\/pin\/(?:[\w-]+--)?(\d{5,30})\/?$/)?.[1]; return id?{id,url:`https://${u.hostname}/pin/${id}/`}:null; };
  function mediaUrl(raw,kind='') {
    if(typeof raw!=='string' || raw.length>4096)return '';
    try { const u=new URL(raw); if(u.protocol!=='https:' || u.username || u.password || u.port || u.hash)return '';
      if(u.hostname==='i.pinimg.com' && /\.(?:jpe?g|png|webp|avif|gif)$/i.test(u.pathname) && kind!=='video')return u.href;
      if(/^v\d*\.pinimg\.com$/.test(u.hostname) && /^\/videos\//.test(u.pathname) && /\.(?:mp4|m3u8)$/i.test(u.pathname) && kind!=='image')return u.href;
    }catch(_){} return '';
  }
  function hlsMaster(raw) {
    const url=mediaUrl(raw,'video'); if(!url)return null;
    const u=new URL(url),m=u.pathname.match(/^(\/videos\/[^?#]*\/)([a-f0-9]{32})\.m3u8$/i);
    return m?{url,assetId:m[2],origin:u.origin,directory:m[1],provider:'pinterest'}:null;
  }
  function descriptor(value) {
    if(!value || !['image','video'].includes(value.kind))return null;
    const post=pin(value.postUrl); if(!post || value.id!==post.id)return null;
    if(value.src!==undefined && typeof value.src!=='string' || value.poster!==undefined && typeof value.poster!=='string')return null;
    const src=value.src || '',poster=mediaUrl(value.poster,'image');
    if(value.kind==='image' && !mediaUrl(src,'image'))return null;
    if(value.kind==='video' && src && !mediaUrl(src,'video') && !src.startsWith('blob:'+new URL(post.url).origin+'/'))return null;
    if(src.length>4096)return null;
    return {id:post.id,postUrl:post.url,kind:value.kind,src,poster};
  }
  const assetKey = raw => {
    const src=mediaUrl(raw,'image');
    if(!src)return '';
    const path=new URL(src).pathname;
    return /\/([a-f0-9]{32})\.[a-z0-9]+$/i.exec(path)?.[1].toLowerCase() || path;
  };
  function matchesMainMedia(el,post) {
    const doc=el.ownerDocument;
    const og=doc.querySelector('meta[property="og:url"]')?.content;
    const canonical=doc.querySelector('link[rel="canonical"]')?.href;
    const ids=[og,canonical].filter(Boolean).map(url=>pin(url)?.id);
    if(!ids.length || ids.some(id=>id!==post.id))return false;
    const key=assetKey(el.tagName==='VIDEO'?el.poster:el.currentSrc || el.src);
    return Boolean(key && key===assetKey(doc.querySelector('meta[property="og:image"]')?.content));
  }
  function snapshot(el,href) {
    if(!el || el.isConnected===false || !['IMG','VIDEO'].includes(el.tagName) || !page(href))return null;
    if(el.tagName==='IMG' && (!el.complete || !el.naturalWidth))return null;
    const widget=el.closest('button,input,select,textarea,[role=button]');
    const card=el.closest(PIN_CARD);
    const anchor=el.closest('a[href*="/pin/"]');
    const links=card?Array.from(card.querySelectorAll('a[href*="/pin/"]')).filter(a=>a.closest(PIN_CARD)===card).map(a=>pin(a.href)).filter(Boolean):[];
    const ownIds=new Set(links.map(p=>p.id));
    if(anchor && anchor.querySelectorAll('img,video').length!==1 || ownIds.size>1)return null;
    const link=anchor?pin(anchor.href):ownIds.size===1?links[0]:null;
    const primary=el.closest(CLOSEUP_MEDIA);
    const closeup=primary || el.closest('[data-test-id="pin-closeup-content"], [data-test-id="pin-closeup-body"], [data-test-id="closeup-body"]');
    const declared=card?.getAttribute('data-test-pin-id');
    let post=link,owner=card || anchor || closeup;
    if(link){if(widget || declared && declared!==link.id)return null;}
    else {
      post=pin(href);
      if(!post || anchor || declared && declared!==post.id)return null;
      if(primary?.matches?.(STORY_VIDEO) && (el.tagName!=='VIDEO' ||
          primary.closest(STORY_DRAG)?.getAttribute('data-pin-drag-id')!==post.id))return null;
      const primaryOnly=primary?.querySelectorAll('img,video').length===1;
      const explicit=primaryOnly || closeup && (!card || declared===post.id);
      // Opened pins can wrap the primary asset in a zoom or play button and omit a pin permalink.
      if(widget && widget.querySelectorAll('img,video').length!==1)return null;
      if(!explicit || widget && !primaryOnly){
        if(card && !closeup && declared!==post.id)return null;
        if(!el.closest('main,[role="main"]') && !closeup && declared!==post.id)return null;
        if(!matchesMainMedia(el,post))return null;
      }
      owner=owner || widget || el.parentElement;
      if(!owner)return null;
    }
    const d=descriptor({id:post.id,postUrl:post.url,kind:el.tagName==='VIDEO'?'video':'image',src:el.currentSrc || el.src || '',poster:el.poster || ''});
    return d?{...d,href,elRef:new WeakRef(el),ownerRef:new WeakRef(owner)}:null;
  }
  const same=(a,b,{allowImageRendition=false}={})=>Boolean(a && b && a.href===b.href && a.id===b.id && a.poster===b.poster && a.kind===b.kind &&
    a.elRef.deref()===b.elRef.deref() && a.ownerRef.deref()===b.ownerRef.deref() &&
    (a.src===b.src || allowImageRendition && a.kind==='image' && /^[a-f0-9]{32}$/.test(assetKey(a.src)) && assetKey(a.src)===assetKey(b.src)));
  function parsePinHtml(html,id) {
    if(typeof html!=='string' || html.length>4*1024*1024 || !/^\d{5,30}$/.test(id))return [];
    const pins=[];let budget=20000;
    function walk(o,depth=0) {
      if(!o || typeof o!=='object' || depth>32 || --budget<0)return;
      if((o.entityId===id || o.id===id) && (o.images || o.images_orig || o.videos || o.story_pin_data || o.storyPinData))pins.push(o);
      for(const v of Object.values(o))walk(v,depth+1);
    }
    for(const m of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)) {
      if(m[2].length>2*1024*1024 || !m[2].includes(id))continue;
      let text=m[2];
      if(!/type\s*=\s*["']application\/json["']/i.test(m[1])) {
        const relay=/^\s*window\.__PWS_RELAY_REGISTER_COMPLETED_REQUEST__\("(?:\\.|[^"\\])*",\s*([\s\S]+)\);\s*$/.exec(text);
        if(!relay)continue;text=relay[1];
      }
      try{walk(JSON.parse(text));}catch(_){}
    }
    return pins;
  }
  root.MediaLatchPinterest=Object.freeze({page,pin,mediaUrl,hlsMaster,descriptor,snapshot,same,parsePinHtml,CLOSEUP_MEDIA,PIN_CARD});
  if (typeof document !== 'undefined') {
    const pinterestCardOf = (media, id) => {
      const card=media.closest('[data-test-pin-id]');
      return card?.getAttribute('data-test-pin-id')===id ? card : null;
    };
    const pinterestMediaAt = (target, x, y, { hitList, holds, mediaOf, httpUrl, overlap, area }) => {
      const P=globalThis.MediaLatchPinterest;
      const control='button,input,select,textarea,[role="button"],[role="menuitem"]';
      if (target.closest(control) || !Number.isFinite(x) || !Number.isFinite(y) || typeof document.elementsFromPoint !== 'function') return null;
      const stack=hitList(target,x,y);
      // The menu event may target the hover container while its gradient is the visible hit.
      if (!stack.length || !target.contains(stack[0])) return null;
      const anchor=target.closest('a[href]');
      const pinLink=anchor && P.pin(anchor.href);
      const surface=target.closest(P.CLOSEUP_MEDIA) || target.closest(P.PIN_CARD) || anchor;
      const children=surface?.querySelectorAll('img,video');
      if (!children?.length || children.length>24) return null;
      const candidates=Array.from(children).filter(el=>{
        if (!holds(el,x,y)) return false;
        const css=window.getComputedStyle(el);
        return css.display!=='none' && css.visibility!=='hidden' && css.opacity!=='0' && el.checkVisibility?.({opacityProperty:true,visibilityProperty:true})!==false;
      });
      if (candidates.length!==1) return null;
      const [el]=candidates,snap=P.snapshot(el,location.href);
      const card=snap && pinterestCardOf(el,snap.id),owner=card || snap?.ownerRef.deref();
      if (!owner?.contains(target) || pinLink && pinLink.id!==snap.id || el.tagName==='IMG' && mediaOf(target)) return null;
      const outbound=anchor && !pinLink ? anchor : null;
      if (outbound) {
        const imageBox=el.getBoundingClientRect(),linkBox=outbound.getBoundingClientRect();
        if (!httpUrl(outbound.href) || P.page(outbound.href) || !card || card!==outbound.closest('[data-test-pin-id]') ||
            overlap(imageBox,linkBox)<0.9*Math.max(area(imageBox),area(linkBox))) return null;
      }
      const index=stack.indexOf(el);
      if (stack.slice(0,index<0?1:index).some(node=>{
        const link=node.closest('a[href]');
        return !owner.contains(node) || node.closest(control) || link && link!==outbound && P.pin(link.href)?.id!==snap.id;
      })) return null;
      const media=mediaOf(el);
      return media ? {el,url:media.url,kind:media.kind} : null;
    };

    function capturePin({ target, ref, media, x, y }, { hitList, findMedia }) {
      const P = root.MediaLatchPinterest;
      const pinSnap=P.snapshot(media?.ref?.deref() || target, location.href);
      const pinOverlay=pinSnap && pinSnap.elRef.deref()!==target;
      const pinLink=pinSnap && target.closest('a[href]')?.href;
      const pinterestCheck=pinSnap ? () => {
        const pressed=ref.deref();
        const selected=pinSnap.elRef.deref();
        if (!P.same(pinSnap,P.snapshot(selected,location.href),{allowImageRendition:true})) return false;
        if (!pinOverlay) return true;
        // Pinterest remounts and moves its hover layer. The pinned media and owned hit still have to agree.
        const owner=pinterestCardOf(selected,pinSnap.id) || pinSnap.ownerRef.deref();
        if (pressed?.isConnected && (!owner?.contains(pressed) || pressed.closest('a[href]')?.href!==pinLink)) return false;
        const hit=hitList(selected,x,y)[0];
        return hit===selected || Boolean(hit && findMedia(hit,x,y)?.el===selected);
      } : null;
      return {
        ref: pinOverlay ? pinSnap.elRef : ref,
        unchanged: pinSnap ? el => el === pinSnap.elRef.deref() && pinterestCheck() : undefined,
        check: pinterestCheck,
        fields: { pinterestCheck }
      };
    }

    (root.__medialatchContextAdapters ||= {}).pinterest = {
      matches: () => Boolean(root.MediaLatchPinterest?.page(location.href)),
      select: pinterestMediaAt,
      capture: capturePin,
      checkMedia({ kind, url, fromOverlay, ref, same, playerSrc, proof }, { mediaOf }) {
        if (kind === 'img') return Boolean(proof?.check?.());
        if (!fromOverlay) return undefined;
        const media = ref.deref();
        if (!media || media.isConnected === false || !same(media)) return false;
        if (kind === 'player' && (media.currentSrc || media.src || '') !== playerSrc) return false;
        // The native menu can remove the pin's hover layer after the gesture.
        const now = mediaOf(media);
        return Boolean(now) && now.url === url && now.kind === kind && Boolean(proof?.check?.());
      }
    };
  }
  if(typeof module!=='undefined' && module.exports)module.exports=root.MediaLatchPinterest;
})(typeof globalThis!=='undefined'?globalThis:self);
