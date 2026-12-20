// Shared DOM renderer for the isolated content script and the extension settings preview.
globalThis.MediaLatchNoticeRenderer ??= function createNoticeRenderer({ reduced, getSourceLink, openNotice, copyText }) {
  let host, shadow, stack, returnFocus, theme = 'obsidian';
  const notices = new Map();
  const GROUP_IDLE_MS = 10000;
  const UPDATE_MS = 500;
  // Post batches (MANAGER-BATCH-NOTICES-01): the worker names the batch; one card per batch, updated in place. Memory is bounded: a few
  // visible batch cards and the batches whose card was closed on this page (their later automatic updates stay silent).
  const MAX_BATCH_CARDS = 4;
  const MAX_SUPPRESSED = 32;
  const suppressed = new Set();
  // an active batch keeps its card while results arrive; a finished one is shown for the usual time
  const noticeLife = n => [0,2000,4000,8000].includes(n.durationMs) ? n.durationMs : n.kind==='error'?12000:6000;
  const batchLife = n => n.final || n.durationMs===0 ? noticeLife(n) : 30000;
  let group = null;
  // The extension pages' layered-surface tokens (ui/src/index.css, DESIGN.md): surface top, foreground, muted text, edge, focus,
  // primary, its text, danger, success, surface bottom, selected surface.
  const palettes = {
    obsidian: ['#161619','#f4f4f5','#a6a6af','#34343b','#fb718b','#df1647','#ffffff','#ffb4b4','#45d6a0','#121215','#302329'],
    sakura: ['#261c22','#f8edf2','#cbb2bf','#594452','#e9bacb','#e9bacb','#251921','#ffa2b1','#bae9bf','#1f171c','#493342'],
    dark: ['#18181c','#f3f3f5','#a5a5b0','#2c2c33','#a5c8ff','#ececef','#18181b','#f87171','#4ade80','#0e0e11','#26262d'],
    light: ['#ffffff','#15121f','#56506a','#d2cde2','#5b2bd1','#5b21b6','#ffffff','#b42318','#067647','#faf9fd','#efe8fd']
  };

  function applyTheme(value) {
    theme = value === 'red' ? 'sakura' : Object.hasOwn(palettes, value) ? value : 'obsidian';
    if (!host) return;
    ['bg','fg','muted','border','ring','primary','on-primary','danger','success','deep','selected'].forEach((name,i)=>host.style.setProperty('--ml-'+name,palettes[theme][i]));
    host.style.setProperty('color-scheme', theme === 'light' ? 'light' : 'dark');
  }

  // The card's corner: the user's choice (sent with each notice), else bottom right. Top corners enter from above.
  const CORNERS = { 'bottom-right': 'auto 16px 16px auto', 'bottom-left': 'auto auto 16px 16px', 'top-right': '16px 16px auto auto', 'top-left': '16px auto auto 16px' };
  function applyCorner(value) {
    if (!host) return;
    const corner = Object.hasOwn(CORNERS, value) ? value : 'bottom-right';
    host.style.setProperty('inset', CORNERS[corner], 'important');
    host.style.setProperty('--ml-enter', corner.startsWith('top') ? '-10px' : '10px');
  }

  function mount() {
    if (host?.isConnected) return;
    returnFocus = document.activeElement;
    if (host) { document.documentElement.append(host); return; }
    host = document.createElement('div');
    host.style.cssText = 'all:initial!important;position:fixed!important;inset:auto 16px 16px auto!important;width:min(372px,calc(100vw - 32px))!important;max-height:calc(100vh - 32px)!important;z-index:2147483647!important;pointer-events:none!important;';
    shadow = host.attachShadow({mode:'closed'});
    const style = document.createElement('style');
    style.textContent = `
      :host{font-family:"Segoe UI Variable Text","Segoe UI",system-ui,-apple-system,sans-serif;font-size:13px;color:var(--ml-fg)}
      *{box-sizing:border-box} .stack{font-family:"Segoe UI Variable Text","Segoe UI",system-ui,-apple-system,sans-serif;font-size:13px;display:flex;flex-direction:column;gap:8px;max-height:calc(100vh - 32px);overflow:auto;overscroll-behavior:contain;padding:6px 16px 22px}
      .notice{position:relative;overflow:hidden;display:flex;align-items:center;gap:12px;background:linear-gradient(180deg,var(--ml-bg),var(--ml-deep,var(--ml-bg)));color:var(--ml-fg);border:1px solid color-mix(in srgb,var(--ml-ring) 32%,var(--ml-border));border-radius:14px;padding:12px;box-shadow:inset 0 1px 0 color-mix(in srgb,var(--ml-ring) 26%,transparent),0 6px 16px rgb(0 0 0 / .28);pointer-events:auto;animation:enter .22s cubic-bezier(.22,1,.36,1);transition:background-color .18s,color .18s,border-color .18s}
      .lifetime{position:absolute;pointer-events:none;left:0;bottom:0;height:2px;width:100%;background:var(--ml-ring);opacity:.45;transform-origin:left;transform:scaleX(var(--remaining,1))}
      .error{border-color:color-mix(in srgb,var(--ml-danger) 45%,var(--ml-border))}
      .notice[data-closing]{pointer-events:none}
      .preview{padding:0;position:relative;display:grid;place-items:center;width:40px;height:40px;flex-shrink:0;border-radius:10px;border:1px solid var(--ml-border);background:var(--ml-selected,color-mix(in srgb,var(--ml-ring) 12%,transparent));color:var(--ml-muted)}
      .preview:disabled{opacity:1;cursor:default}.preview:not(:disabled){cursor:zoom-in}.preview svg{width:22px;height:22px}.preview img{position:absolute;inset:-1px;width:40px;height:40px;object-fit:cover;border-radius:10px}.preview img[hidden]{display:none}.count{position:absolute;right:-3px;bottom:-3px;padding:0 4px;min-width:16px;border:1px solid var(--ml-border);border-radius:5px;background:var(--ml-bg);color:var(--ml-fg);font-size:10px;line-height:15px;font-variant-numeric:tabular-nums}
      .result{min-width:0;flex:1}.head{display:flex;align-items:center;gap:6px}.brand{position:absolute;clip-path:inset(50%);width:1px;height:1px;overflow:hidden}
      .status{flex-shrink:0;color:var(--ml-success);font-size:13px;font-weight:700}.error .status{color:var(--ml-danger)}
      .pending .status{width:12px;height:12px;aspect-ratio:1 / 1;flex:0 0 auto;border:1px solid var(--ml-muted);border-top-color:var(--ml-ring);border-radius:50%;animation:spin 1s linear infinite}
      .title{min-width:0;margin:0;font-size:12px;font-weight:600;line-height:18px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
      .message{margin:2px 0 0;color:var(--ml-muted);font-size:11px;line-height:16px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
      .notice[data-share] .result,.notice[data-share] .preview{cursor:pointer}.copy-result{margin:3px 0 0;font-size:11px;line-height:16px;color:var(--ml-ring)}.copy-result:empty{display:none}.copy{display:grid;place-items:center;width:28px;padding:4px;border:0;background:transparent;color:var(--ml-ring)}.copy[hidden]{display:none}.copy svg{width:16px;height:16px}
      .actions{display:flex;align-items:center;gap:4px;flex-shrink:0}
      button{font:inherit;font-size:12px;cursor:pointer;border-radius:8px;min-height:28px;transition:background-color .12s,color .12s,box-shadow .12s}
      @media(hover:hover) and (pointer:fine){button:hover{background:color-mix(in srgb,var(--ml-ring) 22%,transparent)}}button:active:not(:disabled){background:color-mix(in srgb,var(--ml-ring) 32%,transparent);box-shadow:inset 0 1px 2px rgb(0 0 0/.25)}button:focus-visible{outline:2px solid var(--ml-ring);outline-offset:2px}
      .close{width:28px;padding:0;border:0;background:transparent;color:var(--ml-muted);font-size:20px;line-height:1}
      .open{padding:4px 9px;border:1px solid color-mix(in srgb,var(--ml-ring) 45%,var(--ml-border));background:var(--ml-selected,color-mix(in srgb,var(--ml-ring) 15%,transparent));color:var(--ml-fg);font-weight:600;white-space:nowrap}
      button:disabled{opacity:.6;cursor:wait}@keyframes spin{to{transform:rotate(360deg)}}
      @keyframes enter{from{opacity:0;transform:translateY(var(--ml-enter,10px)) scale(.98)}to{opacity:1;transform:translateY(0) scale(1)}}
      @keyframes preview-ready{from{opacity:.4}to{opacity:1}}
      .preview img[data-ready]{animation:preview-ready .12s cubic-bezier(.16,1,.3,1)}
      :host([data-reduced-motion]) :is(.notice,.pending .status,.preview img[data-ready]){animation:none;transition:none}
      :host([data-reduced-motion]) button{transition:none}
    `;
    stack = document.createElement('div'); stack.className = 'stack';
    host.toggleAttribute('data-reduced-motion',!!reduced());
    shadow.append(style, stack); document.documentElement.append(host); applyTheme(theme);
  }

  function syncFrameLayer(notice) {
    if (!host?.isConnected) return;
    if (!notice?.frameCapture || !document.fullscreenElement || typeof host.showPopover !== 'function') {
      if (host.hasAttribute('popover')) host.removeAttribute('popover');
      return;
    }
    if (host.matches(':popover-open')) return;
    // A popover opened after fullscreen enters the top layer above replaced elements such as <video>.
    host.setAttribute('popover','manual');
    try { host.showPopover(); } catch (_) { host.removeAttribute('popover'); }
  }
  document.addEventListener?.('fullscreenchange', () => syncFrameLayer(group?.entry?.display));

  function lifetime(entry) {
    entry.lifeAnimation?.cancel?.();entry.lifeAnimation=null;
    entry.rail.hidden=entry.life===0;
    if(entry.life===0)return;
    const left=entry.timer?Math.max(0,entry.remaining-(Date.now()-entry.started)):entry.remaining;
    const fraction=Math.max(0,Math.min(1,left/entry.life));entry.rail.style.setProperty('--remaining',String(fraction));
    if(entry.timer && !reduced() && typeof entry.rail.animate==='function') {
      try{entry.lifeAnimation=entry.rail.animate([{transform:`scaleX(${fraction})`},{transform:'scaleX(0)'}],{duration:left,easing:'linear',fill:'forwards'});}catch(_){}
    }
  }
  function pause(entry) {
    if (entry.timer) { clearTimeout(entry.timer); entry.timer = null; entry.remaining = Math.max(0, entry.remaining - (Date.now()-entry.started)); }
    lifetime(entry);
  }
  function resume(entry) {
    if(entry.life===0){lifetime(entry);return;}
    if (entry.timer || document.hidden || entry.hover || entry.node.contains(shadow.activeElement)) { lifetime(entry); return; }
    entry.started = Date.now(); entry.timer = setTimeout(()=>remove(entry.id),entry.remaining);lifetime(entry);
  }
  function remove(id, animate = true, suppress = false) {
    const entry = notices.get(id); if (!entry) return;
    pause(entry);entry.lifeAnimation?.cancel?.();
    if (entry.updateTimer) clearTimeout(entry.updateTimer);
    if (entry.copyTimer) clearTimeout(entry.copyTimer);
    if (group?.entry === entry) { group.entry = null; if (suppress) group.suppressed = true; }
    if (suppress && entry.batch) { suppressed.add(entry.batch); if (suppressed.size > MAX_SUPPRESSED) suppressed.delete(suppressed.values().next().value); }
    const focused = entry.node.contains(shadow.activeElement);
    notices.delete(id); entry.node.inert = true; entry.node.setAttribute('aria-hidden','true'); entry.node.setAttribute('data-closing','');
    if (focused) {
      const next = notices.values().next().value;
      if (next) next.node.querySelector('.close').focus();
      else if (returnFocus?.isConnected) returnFocus.focus();
    }
    const done=()=>{entry.node.remove();if(!stack.childElementCount)host.remove();};
    if(animate && !reduced() && typeof entry.node.animate==='function') {
      try {const shown=window.getComputedStyle(entry.node),from={opacity:shown.opacity,transform:shown.transform},away=host.style.getPropertyValue('--ml-enter').startsWith('-')?'-6px':'6px';entry.node.animate([from,{opacity:0,transform:`translateY(${away}) scale(.98)`}],{duration:160,easing:'cubic-bezier(.4,0,1,1)'}).finished.then(done,done);return;}catch(_){}
    }
    done();
  }

  function showCard(notice) {
    mount(); applyTheme(notice.theme); applyCorner(notice.corner); remove(notice.id,false); mount();
    // A new series retires fading cards before mounting its single result card.
    stack.querySelectorAll('[data-closing]').forEach(node=>node.remove());
    const node=document.createElement('section'); node.className='notice '+notice.kind;
    const media=document.createElement('button');media.type='button';media.className='preview';media.disabled=true;
    const glyph=document.createElementNS('http://www.w3.org/2000/svg','svg');glyph.setAttribute('viewBox','0 0 24 24');glyph.setAttribute('fill','none');glyph.setAttribute('stroke','currentColor');glyph.setAttribute('stroke-width','1.5');
    const path=document.createElementNS('http://www.w3.org/2000/svg','path');glyph.append(path);
    const image=document.createElement('img');image.width=40;image.height=40;image.alt='';image.decoding='async';image.hidden=true;
    image.addEventListener('load',()=>{if(image.getAttribute('src')){image.hidden=false;image.dataset.ready='';glyph.style.display='none';}});
    image.addEventListener('error',()=>{image.hidden=true;glyph.style.display='';});
    const badge=document.createElement('span');badge.className='count';media.append(glyph,image,badge);
    const result=document.createElement('div');result.className='result';result.setAttribute('role',notice.grouped?'status':notice.kind==='error'?'alert':'status');result.setAttribute('aria-atomic','true');
    const head=document.createElement('div');head.className='head';
    const status=document.createElement('span');status.className='status';status.setAttribute('aria-hidden','true');
    const brand=document.createElement('span');brand.className='brand';brand.textContent='MediaLatch';
    const title=document.createElement('p');title.className='title';head.append(status,title);
    const message=document.createElement('p');message.className='message';result.append(brand,head,message);
    const copyResult=document.createElement('p');copyResult.className='copy-result';result.append(copyResult);
    const actions=document.createElement('div');actions.className='actions';
    const copy=document.createElement('button');copy.type='button';copy.className='copy';copy.hidden=true;
    const copyIcon=document.createElementNS('http://www.w3.org/2000/svg','svg');copyIcon.setAttribute('viewBox','0 0 24 24');copyIcon.setAttribute('fill','none');copyIcon.setAttribute('stroke','currentColor');copyIcon.setAttribute('stroke-width','1.8');copyIcon.setAttribute('aria-hidden','true');
    const copyPath=document.createElementNS('http://www.w3.org/2000/svg','path');copyPath.setAttribute('d','M10 13a5 5 0 0 0 7 .2l3-3a5 5 0 0 0-7-7l-2 2M14 11a5 5 0 0 0-7-.2l-3 3a5 5 0 0 0 7 7l2-2');copyIcon.append(copyPath);copy.append(copyIcon);
    async function copySource() {
      if (!entry.display?.canShare || entry.copying) return;
      const op=entry.latestId,n=entry.display;
      entry.copying=true;copy.disabled=true;
      let copied=false,unconfirmed=false;
      try {
        const reply=await getSourceLink(op);
        if (reply?.success && typeof reply.url==='string') {
          const focused=shadow.activeElement;
          const result=await copyText(reply.url);
          copied=result?.copied===true;unconfirmed=result?.unconfirmed===true;
          if(focused?.isConnected && (!document.activeElement || document.activeElement===document.body || document.activeElement===host))focused.focus();
        }
      } catch (_) {}
      if (notices.get(entry.id)!==entry) return;
      entry.copying=false;copy.disabled=false;
      if (entry.latestId!==op) return;
      copyResult.textContent=copied?n.copiedLabel:unconfirmed?n.copyUnconfirmedLabel:n.copyFailedLabel;
      if (entry.copyTimer) clearTimeout(entry.copyTimer);
      entry.copyTimer=setTimeout(()=>{copyResult.textContent='';entry.copyTimer=null;},3000);
    }
    copy.addEventListener('click',()=>void copySource());
    node.addEventListener('click',e=>{
      if (e.composedPath().some(el=>el?.tagName==='BUTTON' || el?.tagName==='A') || window.getSelection?.()?.isCollapsed===false) return;
      void copySource();
    });
    const close=document.createElement('button');close.type='button';close.className='close';close.textContent='×';close.addEventListener('click',()=>remove(notice.id,true,true));
    const open=document.createElement('button');open.type='button';open.className='open';
    open.addEventListener('click',async()=>{
      open.disabled=true;
      // Opening details retires this card; only an explicit dismissal mutes the series.
      try { if ((await openNotice(entry.latestId))?.success) {if(notices.get(entry.id)===entry)remove(entry.id,true);return;} } catch (_) {}
      if(notices.get(entry.id)!==entry)return;
      open.disabled=false;open.focus();
    });
    media.addEventListener('click',async()=>{
      const op=entry.latestId,n=entry.display;if(!n.canPreview)return;media.disabled=true;
      try{if((await openNotice(op, true))?.success){if(notices.get(entry.id)===entry)media.disabled=false;return}}catch(_){}
      if(notices.get(entry.id)===entry){media.disabled=!entry.display.canPreview;if(entry.latestId===op)copyResult.textContent=n.previewFailedLabel;media.focus()}
    });
    const rail=document.createElement('span');rail.className='lifetime';rail.setAttribute('aria-hidden','true');
    actions.append(copy,open,close);node.append(media,result,actions,rail);stack.append(node);
    const life=notice.batch?batchLife(notice):noticeLife(notice);
    const entry={id:notice.id,latestId:notice.id,display:notice,copying:false,copyTimer:null,copy,copyResult,media,node,result,title,message,status,close,open,path,badge,image,glyph,rail,life,lifeAnimation:null,remaining:life,timer:null,updateTimer:null,started:0,hover:false};notices.set(notice.id,entry);paint(entry,notice);
    if(notice.test){open.hidden=true;copy.hidden=true;media.disabled=true;}
    node.addEventListener('mouseenter',()=>{entry.hover=true;pause(entry);});node.addEventListener('mouseleave',()=>{entry.hover=false;resume(entry);});
    node.addEventListener('focusin',e=>{if(e.relatedTarget && e.relatedTarget!==host && !stack.contains(e.relatedTarget))returnFocus=e.relatedTarget;pause(entry);});node.addEventListener('focusout',()=>queueMicrotask(()=>{if(notices.has(entry.id))resume(entry);}));
    node.addEventListener('keydown',e=>{if(e.key==='Escape'){e.stopPropagation();remove(entry.id,true,true);}});
    resume(entry);
    return entry;
  }

  function validPreview(data) {
    if(typeof data!=='string' || data.length>22000 || !/^data:image\/webp;base64,[A-Za-z0-9+/]+={0,2}$/.test(data))return false;
    try {const bytes=atob(data.slice(23));return bytes.slice(0,4)==='RIFF' && bytes.slice(8,12)==='WEBP';}catch{return false;}
  }
  function paintThumbnail(entry, data) {
    const thumbnail=validPreview(data)?data:'';
    if(!thumbnail){entry.image.hidden=true;entry.image.removeAttribute('src');entry.glyph.style.display='';}
    else if(entry.image.getAttribute('src')!==thumbnail){entry.image.hidden=true;entry.glyph.style.display='';entry.image.src=thumbnail;}
  }

  function paint(entry,n) {
    const pending=n.batch && !n.final && n.kind!=='error';
    entry.node.className='notice '+n.kind+(pending?' pending':'');entry.status.textContent=n.kind==='error'?'!':pending?'':'✓';
    entry.title.textContent=n.compactTitle || n.title;entry.title.title=entry.title.textContent;entry.message.textContent=n.compactMessage || n.message;entry.message.title=entry.message.textContent;
    entry.close.setAttribute('aria-label',n.dismissLabel);entry.open.textContent=n.openLabel || n.actionLabel;entry.open.setAttribute('aria-label',n.actionLabel);entry.open.title=n.actionLabel;
    entry.media.disabled=!n.canPreview;entry.media.setAttribute('aria-label',n.previewLabel || n.actionLabel);entry.media.title=n.previewLabel || '';
    entry.badge.textContent=n.badge || '';entry.badge.hidden=!n.badge;
    entry.node.toggleAttribute('data-share',n.canShare===true);entry.copy.hidden=n.canShare!==true;
    const copyLabel=n.grouped || n.batch?n.copyLatestLabel:n.copyLabel;
    entry.copy.setAttribute('aria-label',copyLabel || '');entry.copy.title=copyLabel || '';
    entry.copyResult.textContent='';
    paintThumbnail(entry,n.thumbnail);

    entry.path.setAttribute('d',n.badge?'M4 4h12v12H4zM8 20h12V8':n.mediaType==='video'?'M3 5h18v14H3zM10 8l5 4-5 4z':n.mediaType==='gif'?'M3 3h18v18H3zM7 3v18M17 3v18M3 8h4M3 16h4M17 8h4M17 16h4':'M3 3h18v18H3zM3 17l6-6 4 4 3-3 5 5M8 7h.01');
  }

  // A batch card is keyed by the batch id (its DOM identity, action and focus stay while the text changes); Open manager names the latest
  // finished operation the worker sent. Closing or Escape mutes the batch on this page; expiry or Open manager does not.
  function showBatch(notice) {
    if (notice.dismissBatch) { remove(notice.batch, false); return true; }
    if (suppressed.has(notice.batch)) return true;
    const live = notices.get(notice.batch);
    if (live && live.batch) {
      applyTheme(notice.theme); applyCorner(notice.corner);
      live.latestId = notice.id; live.display = notice;
      pause(live); live.remaining = batchLife(notice);live.life=live.remaining; resume(live);
      // one restrained announcement: the first text and the final result; counts changing in between are not read out
      live.result.setAttribute('aria-live', notice.final ? 'polite' : 'off');
      if (!live.updateTimer) live.updateTimer = setTimeout(() => {
        live.updateTimer = null;
        if (notices.get(live.id) !== live) return;
        const n = live.display;
        paint(live,n);
      }, UPDATE_MS);
      return true;
    }
    if (notice.updateOnly) return true; // Retry progress may update an existing card, never create the first card.
    const cards = [...notices.values()].filter((e) => e.batch);
    while (cards.length >= MAX_BATCH_CARDS) {
      const index = cards.findIndex(e => !e.hover && !e.node.contains(shadow.activeElement));
      if (index < 0) return true; // Never interrupt a card being read to make room for another.
      remove(cards.splice(index, 1)[0].id, false);
    }
    const entry = showCard({ ...notice, id: notice.batch, grouped: true });
    entry.batch = notice.batch; entry.latestId = notice.id; entry.display = notice;
    return true;
  }

  function show(notice) {
    if (notice.batch) return showBatch(notice);
    const now=Date.now();
    if(!group || (now-group.lastAt>=GROUP_IDLE_MS && !group.entry?.hover && !group.entry?.node.contains(shadow?.activeElement))) {
      if(group?.entry)remove(group.entry.id,false);
      group={lastAt:now,saved:0,failed:0,seen:new Set(),entry:null,suppressed:false,omittedSuccesses:false,author:notice.authorLabel || '',site:notice.siteLabel || ''};
    }
    if(group.seen.has(notice.id))return true;
    group.seen.add(notice.id);
    if(group.seen.size>256)group.seen.delete(group.seen.values().next().value);
    group.lastAt=now;
    if(group.site!==(notice.siteLabel || ''))group.site='';
    if(group.author!==(notice.authorLabel || ''))group.author='';
    if(notice.kind==='error')group.failed++;else group.saved++;
    if(!notice.successEnabled)group.omittedSuccesses=true;
    if(group.suppressed)return true;
    const multiple=group.saved+group.failed>1;
    const display=multiple?{...notice,grouped:true,kind:group.failed?'error':'success',badge:String(group.omittedSuccesses?group.failed:group.saved+group.failed),title:(group.failed?notice.summaryTitle:`${notice.savedLabel}: ${group.saved}`)+(group.author?' · '+group.author:''),
      message:notice.frameCapture ? (notice.compactMessage || notice.message) : [group.site || 'MediaLatch',...(group.failed?(group.omittedSuccesses?[]:[`${notice.savedLabel}: ${group.saved}`]).concat(`${notice.failedLabel}: ${group.failed}`):[])].join(' · '),compactTitle:'',compactMessage:''}:notice;
    const created=!group.entry;
    if(created)group.entry=showCard(display);
    const entry=group.entry;
    entry.latestId=notice.id;
    pause(entry);entry.life=entry.remaining=notice.durationMs!==undefined?noticeLife(display):group.failed?12000:multiple?GROUP_IDLE_MS:6000;resume(entry);
    applyTheme(notice.theme); applyCorner(notice.corner);
    entry.display=display;
    syncFrameLayer(display);
    if(!created && !entry.updateTimer)entry.updateTimer=setTimeout(()=>{
      entry.updateTimer=null;
      if(notices.get(entry.id)!==entry)return;
      const n=entry.display;
      paint(entry,n);
      // A series updates one polite live region instead of announcing every file as a new alert.
      entry.result.setAttribute('role',n.grouped?'status':n.kind==='error'?'alert':'status');
    },UPDATE_MS);
    return true;
  }

  function updateThumbnail(id, thumbnail) {
    for(const entry of notices.values()) if(entry.latestId===id) {
      entry.display.thumbnail=thumbnail;
      if(!entry.updateTimer)paintThumbnail(entry,thumbnail);
    }
  }

  const motionChanged=()=>{
    const calm=!!reduced();
    host?.toggleAttribute('data-reduced-motion',calm);
    if(calm)stack?.querySelectorAll('.notice').forEach(node=>node.getAnimations?.().forEach(a=>a.cancel()));
    notices.forEach(lifetime);
  };
  const updatePrefs=changes=>{if(changes.uiTheme)applyTheme(changes.uiTheme.newValue);if(changes.noticeCorner)applyCorner(changes.noticeCorner.newValue);};
  document.addEventListener('visibilitychange',()=>notices.forEach(e=>document.hidden?pause(e):resume(e)));

  const test=options=>{
    if(!options || ![0,2000,4000,8000].includes(options.durationMs) || !['title','message','dismissLabel'].every(key=>typeof options[key]==='string' && options[key].length>0 && options[key].length<=240))return false;
    if(notices.has('notice-test-local'))remove('notice-test-local',false);
    showCard({...options,id:'notice-test-local',kind:'success',test:true,canShare:false,canPreview:false});applyTheme(options.theme);applyCorner(options.corner);return true;
  };
  test.updatePrefs=updatePrefs;
  test.clear=()=>{for(const id of [...notices.keys()])remove(id,false);};
  return { show, validPreview, updateThumbnail, updatePrefs, motionChanged, test };
};
