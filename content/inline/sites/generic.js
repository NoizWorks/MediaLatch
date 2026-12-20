(() => {
  globalThis.__medialatchInlineSites.eshuushuu = core => {
  const { K, TOP_LEFT, controlSize, cornerHits, createControl, here, mediaCorner, mediaHit, preferredCorners, visibleMedia } = core;


  // e-shuushuu's current image-link/data-image-id cards and opened image use the same one-shot owner proof as existing controls.
  function eshuushuuHandler() {
    const C={...K,Z:2147483000};let ctl;
    function snapshot(img) {
      if(img?.tagName!=='IMG' || img.isConnected===false || !img.complete || !img.naturalWidth)return null;
      try {
        const src=img.currentSrc || img.src,u=new URL(src),m=/^\/(?:thumbs|medium|large|fullsize)\/\d{4}-\d{2}-\d{2}-(\d{1,12})\.(?:jpe?g|png|webp|avif|gif)$/i.exec(u.pathname);
        if(u.protocol!=='https:' || u.hostname!=='cdn.e-shuushuu.net' || u.username || u.password || u.port || !m)return null;
        const anchor=img.closest('a[data-image-id]'),page=new URL(here()),route=anchor?new URL(anchor.href):page;
        const id=/^\/images\/(\d{1,12})\/?$/.exec(route.pathname)?.[1];
        if(!id || id!==m[1] || route.origin!==page.origin || anchor && anchor.getAttribute('data-image-id')!==id)return null;
        return {elRef:new WeakRef(img),ownerRef:new WeakRef(anchor || img.parentElement),id,src,href:here(),kind:'image'};
      }catch(_){return null;}
    }
    const same=(a,b)=>Boolean(a && b && a.id===b.id && a.src===b.src && a.href===b.href && a.elRef.deref()===b.elRef.deref() && a.ownerRef.deref()===b.ownerRef.deref());
    const holds=s=>same(s,snapshot(s?.elRef.deref()));
    function plan(img,snap) {
      if(!holds(snap))return null;
      const r=img.getBoundingClientRect(),vis=visibleMedia(img,r);
      const { w, h } = controlSize(C);
      if(r.width<C.MIN_W || r.height<C.MIN_H)return null;
      const box=mediaCorner(r,vis,w,h,C.INSET,preferredCorners(TOP_LEFT,ctl,img),b=>cornerHits(b,hit=>mediaHit(hit,img,snap.ownerRef.deref(),ctl.own)));
      return box && {n:1,compact:false,lay:{...box,vis,sig:[box.left,box.top,w,h].join(':')}};
    }
    ctl=createControl(c=>({name:'eshuushuu',K:C,fixed:true,align:'flex-start',hideOn:[],rearmOn:['scroll','wheel','resize','popstate'],
      candidate(stack){const el=stack.find(el=>el?.tagName==='IMG' && !c.own(el));return el?{el,kind:'image'}:null;},snapshot,holds,plan,
      focusTarget(t){const img=t?.tagName==='IMG'?t:t?.closest?.('a')?.querySelector('img');return img?{el:img,kind:'image'}:null;},
      showDetail:(_el,snap)=>({postId:snap.id}),
      watch(observer,img,snap){observer.observe(snap.ownerRef.deref(),{subtree:true,childList:true,attributes:true,attributeFilter:['src','srcset','href','data-image-id','class','style']});},
      prepare(_which,shown,cid){const fresh=shown && snapshot(shown.elRef.deref());if(!same(shown,fresh) || !plan(fresh.elRef.deref(),fresh))return {gate:'TARGET_CHANGED'};
        return {key:fresh.id+'|'+fresh.src,store:'pending',entry:{snap:fresh,cid},action:'ESHUUSHUU_INLINE_SAVE',start:()=>({postId:fresh.id})};},
      proof:{ESHUUSHUU_INLINE_OWNER:{phase:'proof',detail:()=>null,run(m){const entry=c.pending.get(m.token);c.pending.delete(m.token);
        if(!entry || Date.now()-entry.at>C.TOKEN_TTL || !holds(entry.snap))return {ok:false,reason:'STALE_OWNER'};
        return {ok:true,media:{id:entry.snap.id,src:entry.snap.src,postUrl:'https://e-shuushuu.net/images/'+entry.snap.id}};
      }}}
    }));return ctl;
  }
  return eshuushuuHandler;
  };
  globalThis.__medialatchInlineSites.generic = core => {
  const { COPY_ROOM, DOCK_CELL, K, TOP_RIGHT, albumPlan, cloudOn, controlSize, cornerHits, createControl, directFormatChoice, hashOf, here, mediaCorner, mediaHit, postingOn, preferredCorners, visibleMedia } = core;


  // A conservative fallback for selected, addressable media on boards/readers without a dedicated handler.
  function genericHandler() {
    const C={...K,Z:2147483000};
    const board=()=>globalThis.MediaLatchBooruInline?.family(location.hostname)||globalThis.MediaLatchSites.SITES?.some(site=>site.booru && site.domains?.some(domain=>location.hostname===domain || location.hostname.endsWith('.'+domain)));
    const sankaku=['chan.sankakucomplex.com','www.sankakucomplex.com','sankakucomplex.com','sankaku.app'].includes(location.hostname);
    const thumbCards='article.post-preview,article.thumbnail,span.thumb,li.thumb,#post-list-posts > li';
    const url=raw=>{try{const u=new URL(raw,document.baseURI);return ['http:','https:'].includes(u.protocol) && !u.username && !u.password ? u.href : '';}catch(_){return '';}};
    const direct=raw=>{const value=url(raw);return value && /\.(?:jpe?g|png|webp|avif|gif|mp4|webm)(?:[?#]|$)/i.test(value)?value:'';};
    const scope=el=>el.closest('blockquote,[role="comment"],.comment') || el.closest('article,.post,.postContainer,[data-post-id]') || el.closest('.post__files,.gallery,.album,.media-group') || el.parentElement;
    function thumbnail(el) {
      if(!board() || el?.tagName!=='IMG')return null;
      const card=el.closest(thumbCards),link=el.closest('a[href]');
      if(!card || !link || !card.contains(link))return null;
      const href=url(link.href);
      if(!href)return null;
      const page=new URL(href);
      if(page.origin!==location.origin || !(globalThis.MediaLatchBooruInline?.postPage(href)||/^\/(?:posts|post\/show)\/\d+\/?$/.test(page.pathname) ||
        (page.pathname==='/index.php' && page.searchParams.get('page')==='post' && page.searchParams.get('s')==='view' && /^\d+$/.test(page.searchParams.get('id') || ''))))return null;
      return href;
    }
    function snapshot(el) {
      if(!el?.isConnected || !['IMG','VIDEO'].includes(el.tagName))return null;
      if(el.tagName==='IMG' && (!el.complete || !el.naturalWidth))return null;
      const src=url(el.currentSrc || el.src || el.querySelector?.('source[src]')?.src || '');
      if(!src || el.tagName==='VIDEO' && !/\.(?:mp4|webm)(?:[?#]|$)/i.test(src))return null;
      let postLink,owner;
      if(sankaku){
        const media=new URL(src);
        if(media.protocol!=='https:' || !/^[sv]\.sankakucomplex\.com$/.test(media.hostname) ||
          !/^\/(?:data\/(?:preview\/|sample\/)?|o\/)[a-f0-9]{2}\/[a-f0-9]{2}\/(?:sample-)?[a-f0-9]{32}\./.test(media.pathname))return null;
        const link=el.closest('a[href]');
        if(link?.origin===location.origin && /^\/(?:[a-z]{2}\/)?posts\/[a-z\d]{1,32}\/?$/i.test(link.pathname)){
          postLink=link.href;owner=link;
        }
      }
      owner ||= scope(el);if(!owner)return null;
      const attrs=['data-file-url','data-original','data-full-url','data-highres','data-large-file-url','data-zoom-src'];
      const dataAttrs=attrs.map(a=>el.getAttribute(a)).filter(Boolean).map(url).filter(Boolean);
      const holder=el.closest('[data-file-url],[data-original],[data-full-url],[data-highres],[data-large-file-url]');
      if(holder && holder!==el && holder.querySelectorAll('img,video').length===1)for(const a of attrs){const value=holder.getAttribute(a);if(value && url(value))dataAttrs.push(url(value));}
      const srcsetList=[el.getAttribute('srcset') || ''];
      for(const source of el.closest('picture')?.querySelectorAll('source[srcset]') || []){
        if(source.media && !window.matchMedia(source.media).matches)continue;
        srcsetList.push(source.getAttribute('srcset'));
      }
      const meta={baseUrl:here(),anchorHref:direct(el.closest('a[href]')?.href || ''),dataAttrs,srcsetList:srcsetList.filter(Boolean)};
      if(el.id==='img' && /(^|\.)(?:e-hentai\.org|exhentai\.org)$/.test(location.hostname) && /^\/s\//.test(location.pathname)){
        const original=document.querySelector('a[href*="fullimg.php"]');if(original && url(original.href))dataAttrs.unshift(url(original.href));
      }
      if(!sankaku)postLink=thumbnail(el);
      const signature=JSON.stringify([src,meta,postLink]);
      return {elRef:new WeakRef(el),ownerRef:new WeakRef(owner),src,kind:el.tagName==='VIDEO'?'video':'image',href:here(),postLink,formats:!(sankaku && postLink),meta,signature,id:hashOf(here()+'|'+signature)};
    }
    const same=(a,b)=>Boolean(a && b && a.href===b.href && a.signature===b.signature && a.elRef.deref()===b.elRef.deref() && a.ownerRef.deref()===b.ownerRef.deref());
    const holds=s=>same(s,snapshot(s?.elRef.deref()));
    function itemsOf(s) {
      if(board())return [s];
      const owner=s.ownerRef.deref();if(!owner)return [];
      const items=Array.from(owner.querySelectorAll('img,video')).filter(el=>{
        if(scope(el)!==owner)return false;
        const r=el.getBoundingClientRect();return r.width>=C.MIN_W && r.height>=C.MIN_H;
      }).map(snapshot).filter(Boolean);
      return items.length<=C.BATCH_MAX ? items : [];
    }
    function thumbnailPlan(el,r) {
      const inset=3;
      const vis=visibleMedia(el,r);
      const {w,h:dockHeight}=controlSize(C);
      for(const booruCompact of [false,true]){
        const h=booruCompact?dockHeight+DOCK_CELL+4:dockHeight;
        const copy=booruCompact?0:COPY_ROOM;
        const box=mediaCorner(r,vis,w+copy,h,inset,preferredCorners(TOP_RIGHT,ctl,el),b=>cornerHits(b,hit=>hit===el || ctl.own(hit)));
        if(!box)continue;
        const left=box.left+copy,top=box.top;
        return {n:1,lay:{left,top,w,h,vis,booruCompact,corner:box.corner,sig:[left,top,w,h,booruCompact].join(':')}};
      }
      return null;
    }
    function sankakuThumbnailPlan(el,s,r) {
      if(r.width<40 || r.height<(r.width<C.MIN_W?90:C.MIN_H))return null;
      const vis=visibleMedia(el,r),inset=3;
      const clear=box=>cornerHits(box,hit=>!hit?.closest?.('svg') && mediaHit(hit,el,s.ownerRef.deref(),ctl.own));
      const corners=preferredCorners(TOP_RIGHT,ctl,el);
      const layouts=[];
      if(r.width>=130)layouts.push({...controlSize(C),copy:COPY_ROOM});
      const cell=28, gap=4, cloud=cloudOn(), posting=postingOn();
      layouts.push(
        {w:cell+(cloud?cell+5:0)+(posting?cell+gap:0),h:cell,copy:cell+gap,dense:'row'},
        {w:cell,h:cell*(2+Number(cloud)+Number(posting))+gap*(1+Number(posting)),copy:0,dense:'stack'}
      );
      for(const {w,h,copy,dense} of layouts){
        const box=mediaCorner(r,vis,w+copy,h,inset,corners,clear);
        if(!box)continue;
        const left=box.left+copy,top=box.top;
        return {n:1,lay:{left,top,w,h,vis,dense,corner:box.corner,sig:[left,top,w,h,dense].join(':')}};
      }
      return null;
    }
    function plan(el,s,knownCount) {
      if(!holds(s))return null;
      const r=el.getBoundingClientRect();
      if(s.postLink)return sankaku?sankakuThumbnailPlan(el,s,r):thumbnailPlan(el,r);
      const n=knownCount || Math.max(1,itemsOf(s).length);
      const vis=visibleMedia(el,r);
      if(r.width<C.MIN_W || r.height<C.MIN_H)return null;
      const place=(w,h)=>{
        const box=mediaCorner(r,vis,w+COPY_ROOM,Math.max(h,DOCK_CELL),C.INSET,preferredCorners(TOP_RIGHT,ctl,el),b=>cornerHits(b,hit=>mediaHit(hit,el,s.ownerRef.deref(),ctl.own)));
        if(!box)return null;
        const left=box.left+COPY_ROOM,top=box.top;
        return {left,top,w,h,vis,corner:box.corner,sig:[left,top,w,h].join(':')};
      };
      const formats=directFormatChoice(s);
      if(n>=2)return albumPlan(C,n,place,formats);
      const lay=place(controlSize(C,false,false,formats).w,C.SIZE);return lay?{n:1,lay}:null;
    }
    const describe=s=>{
      const B=globalThis.MediaLatchBooruInline,engine=B?.family(location.hostname);
      const booru=engine?B.selectedCredit(document,engine,s.href,s.postLink,s.elRef.deref()):undefined;
      return {id:s.id,src:s.src,kind:s.kind,postUrl:s.href,postLink:sankaku?s.postLink:undefined,meta:s.meta,booru};
    };
    const entryHeld=e=>e && e.snaps.every(holds) && itemsOf(e.snaps[0]).length===e.count;
    const css = `
    :host([data-booru-compact]) .dock{height:32px}
    :host([data-booru-compact]) .copy{right:0;top:auto;bottom:0}
    ` + (sankaku ? `
    .controls[data-dense]{--ml-cell:28px;gap:4px}
    .controls[data-dense] :is(.local>button:first-child,.dock[data-cloud="true"] .group.local,.post,.copy,.copy>button){width:var(--ml-cell)}
    .controls[data-dense] :is(.post,.copy,.copy>button){height:var(--ml-cell)}
    .controls[data-dense] .post{flex-basis:var(--ml-cell)}
    .controls[data-dense="stack"]{flex-direction:column}
    .controls[data-dense="stack"] .dock{flex:none;flex-direction:column;width:100%;height:var(--ml-cell)}
    .controls[data-dense="stack"] .dock[data-cloud="true"]{height:calc(2 * var(--ml-cell))}
    .controls[data-dense="stack"] .group{flex:1}
    .controls[data-dense="stack"] .sep{width:100%;height:1px}
    .controls[data-dense="stack"] .copy{right:0;top:auto;bottom:0}
    ` : '');
    const ctl=createControl(c=>({name:'generic',K:C,fixed:true,align:'flex-end',hideOn:[],rearmOn:['scroll','resize','popstate'],retryPlacement:!sankaku,css,formats:directFormatChoice,stylePlacement(st,lay){
        st.host.toggleAttribute('data-booru-compact',Boolean(lay.booruCompact));
        if(lay.dense)st.dock.parentElement?.setAttribute('data-dense',lay.dense);else st.dock.parentElement?.removeAttribute('data-dense');
      },snapshot,holds,plan,heldPlan:(el,s)=>plan(el,s,c.st.count || 1),copySource:s=>s.postLink || s.href,
      postText:el=>el?.closest('article,[data-post-id],.post')?.querySelector('.post__text,.Post-RichTextContainer,.RichText')?.textContent,
      candidate(stack){
        const el=stack.find(n=>['IMG','VIDEO'].includes(n?.tagName) && !c.own(n));
        return el?{el,kind:el.tagName==='VIDEO'?'video':'image'}:null;
      },
      focusTarget(t){const el=['IMG','VIDEO'].includes(t?.tagName)?t:t?.closest?.('a')?.querySelector('img,video');return el?{el,kind:el.tagName==='VIDEO'?'video':'image'}:null;},
      watch(observer,el,s){observer.observe(s.ownerRef.deref(),{subtree:true,childList:true,attributes:true,attributeFilter:['src','srcset','href','data-file-url','data-original','data-full-url','data-highres','data-large-file-url','data-zoom-src']});},
      showDetail:(_el,s)=>({kind:s.kind}),
      prepare(which,s,cid){
        if(!holds(s) || !plan(s.elRef.deref(),s))return {gate:'TARGET_CHANGED'};
        if(which!=='all')return {key:s.id+'|'+s.src,store:'pending',entry:{snap:s,cid},action:'GENERIC_INLINE_SAVE',start:()=>({kind:s.kind})};
        const snaps=itemsOf(s),count=snaps.length,ownerId=hashOf(snaps.map(s=>s.signature).join('\n'));
        if(count<2)return {gate:'TARGET_CHANGED'};
        return {key:ownerId,store:'batches',entry:{snaps,count,ownerId,sig:ownerId,href:here(),items:snaps.map(()=>({used:false})),frozen:snaps.map(s=>({ok:true,media:describe(s)})),cid},action:'GENERIC_INLINE_SAVE_ALL',start:()=>({count})};
      },
      admit:e=>entryHeld(e)?null:'STALE_OWNER',
      proof:{
        GENERIC_INLINE_OWNER:{phase:'proof',detail:()=>null,run(m){const e=c.pending.get(m.token);c.pending.delete(m.token);return e && Date.now()-e.at<C.TOKEN_TTL && holds(e.snap)?{ok:true,media:describe(e.snap)}:{ok:false,reason:'STALE_OWNER'};}},
        GENERIC_INLINE_BATCH:{phase:'batch',detail:()=>null,run:m=>c.batchOpen(m.token)},
        GENERIC_INLINE_ITEM:{phase:'item',detail:()=>null,run(m){const e=c.batches.get(m.token);return entryHeld(e)?c.batchItem(m.token,m.index):{ok:false,reason:'STALE_OWNER'};}}
      }
    }));
    return ctl;
  }
  return genericHandler;
  };
})();
