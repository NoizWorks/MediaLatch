// content/inline/core.js - INLINE-UNIFIED-01: the inline Save controls of every supported site with site modules (X, Reddit, Pixiv and the RedGIFs own-site player).
// Sites own media selection, placement and descriptors. The shared dock captures a fresh snapshot on a trusted click and sends only its one-shot token.
// The worker asks the same frame and document to prove the snapshot again before building the descriptor.
(() => {
  const DBG = (globalThis.ImageSaverDebug && globalThis.ImageSaverDebug.client('content')) || { log() {}, cid() { return ''; }, enabled() { return false; } };
  // a second injection into this same world (re-injection) replaces the first instance instead of doubling its controls and listeners; it keeps the first one's language subscription
  const prev = globalThis.__medialatchInline;
  if (prev && typeof prev.teardown === 'function') prev.teardown();
  const isI18n = globalThis.ImageSaverI18n;
  let isLabels = (prev && prev.labels) || (isI18n && typeof chrome !== 'undefined' ? isI18n.follow(chrome, typeof navigator !== 'undefined' ? navigator : null, () => {}) : null);
  const isLabel = (element, field, key, fallback, vars) => {
    if(!isLabels && globalThis.ImageSaverI18n && typeof chrome!=='undefined')isLabels=globalThis.ImageSaverI18n.follow(chrome,typeof navigator!=='undefined'?navigator:null,()=>{});
    if (isLabels) isLabels.label(element, field, key, vars, fallback);
    else if (field === 'textContent') element.textContent = fallback;
    else if (fallback === null) element.removeAttribute(field);
    else element.setAttribute(field, fallback);
  };
  const SITE = globalThis.__medialatchSite || {};

  const { makeDock, DOCK_CELL, POST_GAP } = globalThis.MediaLatchInlineDock;
  const STACK_ROW = 24;
  const cloudOn=()=>Boolean(globalThis.MediaLatchCopyKit?.cloudProviders?.().length);
  const postingOn=()=>globalThis.MediaLatchCopyKit?.postingAvailable?.()===true;
  const formatChoice=snap=>Boolean(globalThis.MediaLatchCopyKit?.mp4Choice?.() && ['video','gif-poster','video-poster'].includes(snap?.kind));
  const directFormatChoice=snap=>formatChoice(snap) && snap.src.split('|').some(src=>/^https:\/\//i.test(src) && /\.mp4(?:[?#]|$)|[?&]format=mp4(?:[&#]|$)/i.test(src));
  // Placement and rendering share the action widths. The wide layout reserves room for the MP4 and album labels.
  function controlSize(C, multi = false, stack = false, formats = false) {
    const primaryWidth = formats && !stack ? 2 * DOCK_CELL : DOCK_CELL;
    const albumWidth = multi ? (stack ? DOCK_CELL : 72) : 0;
    const localWidth = primaryWidth + (formats ? DOCK_CELL : 0) + albumWidth;
    const cloud = cloudOn(), posting = postingOn();
    const cloudExtra = cloud && !stack ? (multi ? 60 : 36) : 0;
    const postExtra = posting ? DOCK_CELL + POST_GAP : 0;
    const h = stack ? (cloud ? 2 * STACK_ROW : Math.max(C.ALBUM_MIN_HEIGHT || STACK_ROW, posting ? DOCK_CELL : STACK_ROW)) : C.SIZE;
    return { w: localWidth + cloudExtra + postExtra, h, primaryWidth, localWidth, cloud, posting };
  }
  // The row needs the room of the neighbouring Copy button too (36 px and its 4 px edge): a tile too narrow for both takes the dense box, as before.
  const COPY_ROOM=40;
  function albumPlan(C,n,place,formats=false){
    for(const stack of [false,true]){
      const s=controlSize(C,true,stack,formats),lay=place(s.w,s.h,stack);
      if(lay && (stack || lay.vis.right-lay.vis.left>=s.w+2*C.INSET+COPY_ROOM))return {n,compact:true,stack,lay};
    }
    return null;
  }

  // ---- shared kit ----
  const K = { HOVER_MS: 60, MAX_STACK: 24, MIN_W: 96, MIN_H: 64, TOKEN_TTL: 15000, CLICK_GAP: 1500, INSET: 8, SIZE: DOCK_CELL, SETTLE_MS: 100, SETTLE_MAX: 12, BATCH_MAX: 100, BATCH_TTL: 180000, BATCH_IDLE: 600000, BATCH_LIFE: 3600000,
    MULTI_W: 104, MULTI_H: 60, COMPACT_W: 80, COMPACT_H: 32, CORNER: 3, TOL: 2, MAX_PENDING: 8, MAX_BATCHES: 4 };
  const PRESSES = ['pointerdown', 'pointerup', 'mousedown', 'mouseup', 'dblclick', 'touchstart', 'touchend'];
  const listeners = [];
  const proofs = [];
  const controls = [];
  const on = (target, type, fn, opts) => { target.addEventListener(type, fn, opts); listeners.push([target, type, fn, opts]); };
  // ONE runtime message listener per document answers the worker's proof questions of every control here; each handler answers only its own
  // actions (undefined = not mine). It also serves context-menu account proofs; teardown removes it.
  let proofListener = null;
  function addProof(fn) {
    proofs.push(fn);
    if (proofListener || typeof chrome === 'undefined' || !chrome.runtime?.onMessage) return;
    proofListener = (message, sender, sendResponse) => { for (const handle of proofs) { const r = handle(message, sender, sendResponse); if (r !== undefined) return r; } };
    chrome.runtime.onMessage.addListener(proofListener);
  }
  const here = () => (typeof location !== 'undefined' && location.href) || '';

  // '' when the browser has no random source: nothing is minted without one
  const randomHex = (bytes) => {
    if (typeof crypto === 'undefined' || typeof crypto.getRandomValues !== 'function') return '';
    return Array.from(crypto.getRandomValues(new Uint8Array(bytes)), (b) => b.toString(16).padStart(2, '0')).join('');
  };

  // FNV-1a of a string: the structure signature of a list, never a URL
  function hashOf(s) {
    let h = 0x811c9dc5;
    for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
    return h.toString(16).padStart(8, '0');
  }

  // a media's ancestors up to its owner: the same chain of nodes proves the same place of the tree
  const sameChain = (a, b) => a.chain.length === b.chain.length && a.chain.every((ref, i) => ref.deref() === b.chain[i].deref());
  const clipsOf = (cs) => ['overflow', 'overflowX', 'overflowY'].some((k) => cs[k] && cs[k] !== 'visible');
  const { visibleMedia, cornerBox, fitsCorner, mediaCorner, cornerHits, mediaHit, TOP_RIGHT, TOP_LEFT, BOTTOM_LEFT, NATIVE_CONTROL } = globalThis.MediaLatchInlineGeometry;
  function preferredCorners(order, ctl, el) {
    const corner = ctl?.st.el === el && ctl.st.corner;
    return corner && corner !== order[0] && order.includes(corner) ? [corner,...order.filter(value=>value!==corner)] : order;
  }

  // What can move or replace the shown media: the owner's structure, the media's own source/style and its ancestors up to the owner
  function watchOwner(observer, el, snap) {
    const owner = snap.ownerRef.deref();
    if (!owner) return;
    observer.observe(owner, { childList: true, subtree: true });
    observer.observe(el, { attributes: true, attributeFilter: ['src', 'poster', 'style', 'class'] });
    for (const ref of snap.chain) {
      const node = ref.deref();
      if (node) observer.observe(node, { attributes: true, attributeFilter: ['style', 'class'] });
    }
  }

  // a token store: expired entries go, at most `cap` live ones stay (the oldest is dropped first)
  function stash(map, token, entry, ttl, cap) {
    for (const [t, v] of map) if (entry.at - v.at > ttl) map.delete(t);
    while (map.size >= cap) map.delete(map.keys().next().value);
    map.set(token, entry);
  }

  function placeStatus(holder) {
    const notice = holder.notice;
    if (!notice || notice.hidden || typeof notice.getBoundingClientRect !== 'function') return;
    const width = window.innerWidth || 0, height = window.innerHeight || 0;
    const budget = Math.max(0, Math.min(250, width - 16));
    const rect = notice.getBoundingClientRect(), anchor = holder.noticeButton?.getBoundingClientRect?.();
    if (!rect || !anchor) return;
    notice.style.setProperty('left', `${Math.max(8, Math.min(anchor.left, width - budget - 8))}px`);
    notice.style.setProperty('top', `${Math.max(8, Math.min(anchor.bottom + 4, height - rect.height - 8))}px`);
  }

  function requestStatus(holder, buttons, key) {
    if (key && !holder.notice && buttons[0]?.parentNode) {
      const notice = document.createElement('span');
      notice.setAttribute('role', 'status');
      // The top layer escapes overflow:hidden media tiles without changing their layout or focus.
      if (typeof notice.showPopover === 'function') notice.setAttribute('popover', 'manual');
      for (const [name, value] of [['position','fixed'],['inset','auto'],['margin','0'],['border','0'],['padding','6px 8px'],['box-sizing','border-box'],['border-radius','8px'],['background','#18111f'],['color','#fff'],['font','500 12px/1.4 system-ui'],['width','max-content'],['max-width','min(250px, max(0px, calc(100vw - 16px)))'],['white-space','normal'],['overflow-wrap','anywhere'],['pointer-events','none']]) notice.style.setProperty(name, value);
      buttons[0].parentNode.appendChild(notice); holder.notice = notice;
    }
    if (!holder.notice) return;
    if (key) holder.placeHint?.setStatus(true);
    holder.notice.hidden = !key;
    if (!key) {
      try { holder.notice.hidePopover?.(); } catch (_) {}
      holder.placeHint?.setStatus(false);
      return;
    }
    holder.noticeButton = buttons[0];
    isLabel(holder.notice, 'textContent', key, key);
    try { holder.notice.showPopover?.(); } catch (_) {}
    placeStatus(holder);
  }

  function resetRequest(holder, buttons) {
    if(holder.post && !buttons.includes(holder.post))buttons=[...buttons,holder.post];
    holder.messageToken = null;
    if (holder.busyTimer) { clearTimeout(holder.busyTimer); holder.busyTimer = null; }
    for (const button of buttons) { button?.removeAttribute('aria-busy'); if(button?.hasAttribute('data-cloud-scope') && button.getAttribute('data-save-state')==='saving')saveState(button); }
    requestStatus(holder, buttons, '');
    holder.replaceDialog?.close();
  }

  function confirmReplacement(holder, anchor, onReplace) {
    if (!anchor?.parentNode || typeof HTMLDialogElement === 'undefined') return false;
    const dialog = document.createElement('dialog');
    const style = document.createElement('style');
    style.textContent = `.ml-draft-conflict{box-sizing:border-box;width:min(390px,calc(100% - 32px));max-height:calc(100% - 32px);padding:16px;overflow:auto;border:1px solid #ffffff29;border-radius:12px;background:#19191e;color:#f4f4f6;font:500 13px/1.45 system-ui}.ml-draft-conflict:modal{overscroll-behavior:contain}.ml-draft-conflict::backdrop{background:#0009;overflow:hidden;overscroll-behavior:contain}.ml-draft-conflict h2{margin:0;font:650 16px/1.35 system-ui}.ml-draft-conflict p{margin:8px 0 16px;color:#c4c4ce}.ml-draft-conflict form{display:flex;justify-content:flex-end;flex-wrap:wrap;gap:8px}.ml-draft-conflict button{padding:6px 10px;min-height:32px;border:1px solid #ffffff24;border-radius:7px;background:#ffffff0d;color:inherit;font:inherit;cursor:pointer}.ml-draft-conflict button[value="replace"]{color:#ffdce4;background:#752639}.ml-draft-conflict button:hover{filter:brightness(1.2)}.ml-draft-conflict button:focus-visible{outline:2px solid #f8aec0;outline-offset:2px}`;
    dialog.className = 'ml-draft-conflict';
    dialog.setAttribute('aria-labelledby', 'ml-draft-conflict-title');
    dialog.setAttribute('aria-describedby', 'ml-draft-conflict-description');
    const title = document.createElement('h2'), detail = document.createElement('p'), form = document.createElement('form');
    title.id = 'ml-draft-conflict-title';
    detail.id = 'ml-draft-conflict-description';
    isLabel(title, 'textContent', 'posting.replaceDraftTitle', 'Replace the current draft?');
    isLabel(detail, 'textContent', 'posting.replaceDraftDetail', 'Replace its text and attachments with this post. Channel formatting stays.');
    form.method = 'dialog';
    const keep = document.createElement('button'), replace = document.createElement('button');
    keep.type = 'submit';
    keep.autofocus = true;
    isLabel(keep, 'textContent', 'posting.keepDraft', 'Keep draft');
    replace.type = 'button';
    replace.value = 'replace';
    isLabel(replace, 'textContent', 'posting.replaceDraft', 'Replace draft');
    replace.addEventListener('click', e => {
      if (!e.isTrusted || !dialog.open) return;
      dialog.close();
      onReplace(e);
    });
    dialog.addEventListener('close', () => {
      if (holder.replaceDialog === dialog) holder.replaceDialog = null;
      dialog.remove();
    });
    form.append(keep, replace);
    dialog.append(style, title, detail, form);
    anchor.parentNode.appendChild(dialog);
    try { dialog.showModal(); } catch (_) { dialog.remove(); return false; }
    holder.replaceDialog = dialog;
    return true;
  }

  function dispatch(scope, message, token, map, holder, buttons, retryDraft) {
    if (document.fullscreenElement) { map?.delete(token); return; }
    if(message.saveTarget==='draft'){
      if(globalThis.MediaLatchCopyKit?.copyPostText?.()!==false){
        message.postText=(holder.postText?.() || '').slice(0,10000);
      }
      message.postCount=message.action?.endsWith('_ALL')?holder.count || 1:1;
      message.postSource=location.href;
    }
    const entry = map && map.get(token);
    const cid = entry ? entry.cid : undefined;
    if (cid) message.dbg = cid;
    holder.messageToken = token;
    if(buttons[0])statusTickets.set(buttons[0],token);
    for (const b of buttons) if (b) b.setAttribute('aria-busy', 'true');
    requestStatus(holder, buttons, 'inline.processing');
    if (holder.busyTimer) clearTimeout(holder.busyTimer);
    const finish = key => {
      if (holder.messageToken !== token || buttons[0]?.isConnected === false) return;
      for (const b of buttons) if (b) b.removeAttribute('aria-busy');
      requestStatus(holder, buttons, key);
      holder.busyTimer = setTimeout(() => { holder.busyTimer = null; requestStatus(holder, buttons, ''); }, 5000);
    };
    const failed = () => {
      if (map) map.delete(token);
      let available = false; try { available = Boolean(chrome.runtime.id); } catch (_) {}
      finish(available ? message.saveTarget==='draft'?'posting.error.POST_PREPARE_FAILED':'inline.requestFailed' : 'inline.reloadPage');
      if(holder.messageToken===token)saveState(buttons[0],{state:'failed'});
      DBG.log(scope, 'dispatch', 'failed', available ? 'MESSAGE_FAILED' : 'EXTENSION_CONTEXT_GONE', { action: message.action }, { cid });
    };
    try {
      if (!chrome.runtime.id) { failed(); return; }
      const sent = chrome.runtime.sendMessage(message);
      if (globalThis.MediaLatchCopyKit?.inlineFeedback?.())saveState(buttons[0],{state:'saving',saved:0,total:message.action?.endsWith('_ALL')?holder.count || 1:1});
      if (sent && typeof sent.then === 'function') sent.then(reply => {
        if(holder.messageToken!==token||buttons[0]?.isConnected===false)return;
        if(reply?.replaceTicket&&retryDraft&&confirmReplacement(holder,buttons[0],e=>retryDraft(e,reply.replaceTicket,message.postManager))){
          holder.busyKey = null;
          finish('');
          return;
        }
        if(message.saveTarget==='draft')finish(reply?.received===true?'posting.prepared':'posting.error.'+(reply?.postError || 'POST_PREPARE_FAILED'));
        else finish(reply?.received===false?'inline.requestFailed':'inline.checkDownloads');
        if(reply?.inlineStatus || reply?.received===false || buttons[0]?.hasAttribute('data-cloud-scope'))saveState(buttons[0],reply?.received===false?{state:'failed'}:reply?.inlineStatus);
        if(reply?.received!==false)holder.refreshInlineStatus?.();
      }, failed);
      else finish(message.saveTarget==='draft'?'posting.error.POST_PREPARE_FAILED':'inline.checkDownloads');
      DBG.log(scope, 'dispatch', 'start', undefined, { action: message.action }, { cid });
    } catch (_) {
      failed();
    }
  }

  // Decorative (aria-hidden): the button's own label names it. Nothing in it moves on hover or focus.
  function iconOf(kind='save') {
    try {
      const ns = 'http://www.w3.org/2000/svg';
      const svg = document.createElementNS(ns, 'svg');
      svg.setAttribute('viewBox', '0 0 24 24'); svg.setAttribute('width', '18'); svg.setAttribute('height', '18'); svg.setAttribute('aria-hidden', 'true'); svg.setAttribute('focusable', 'false');
      const paths=kind==='layers'?['m12 3 9 5-9 5-9-5 9-5Z','m3 12 9 5 9-5M3 16l9 5 9-5']:['M12 3v12m0 0l-4.5-4.5M12 15l4.5-4.5', 'M5 20h14'];
      for (const d of paths) {
        const path = document.createElementNS(ns, 'path');
        for (const [k, v] of [['d', d], ['fill', 'none'], ['stroke', 'currentColor'], ['stroke-width', '2'], ['stroke-linecap', 'round'], ['stroke-linejoin', 'round']]) path.setAttribute(k, v);
        svg.appendChild(path);
      }
      return svg;
    } catch (_) { return null; }
  }
  const saveGlyphs=new WeakMap(),statusTickets=new WeakMap();
  function saveState(button,result={state:'unknown'}) {
    if(!button?.hasAttribute('data-save-control'))return;
    const state=['saving','saved','failed'].includes(result?.state)?result.state:'';
    const svg=button.querySelector('svg'),label=button.querySelector('span');
    if(svg){
      if(state && !saveGlyphs.has(svg))saveGlyphs.set(svg,svg.innerHTML);
      const path=state==='saved'?'m5 12 4 4 10-10':state==='saving'?'M20 12a8 8 0 1 1-4-6.9':state==='failed'?'M20 8V3l-3 3a8 8 0 1 0 3 6M20 3h-5':'';
      if(path)svg.innerHTML='<path d="'+path+'" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>';
      else if(saveGlyphs.has(svg))svg.innerHTML=saveGlyphs.get(svg);
    }
    if(label){
      const progress=state==='saving' && result.total>1;
      isLabel(label,'textContent',progress?null:label.saveKey || null,progress?result.saved+'/'+result.total:label.saveText || '',label.saveVars);
    }
    if(state)button.setAttribute('data-save-state',state);else button.removeAttribute('data-save-state');
    if(state==='saving')button.setAttribute('aria-busy','true');else button.removeAttribute('aria-busy');
    if(button.saveAction){
      const key=state==='saved'?'inline.savedAction':state==='failed'?'inline.retryAction':state==='saving'?'inline.savingAction':null;
      const vars={get action(){return globalThis.ImageSaverI18n?.t(isLabels?.current?.(),button.saveKey,button.saveVars) || button.saveAction},n:result.saved || 0,total:result.total || 1};
      isLabel(button,'aria-label',key || button.saveKey,button.saveAction,key?vars:button.saveVars);
    }
  }
  const setHidden = (el, on) => { if (on) el.setAttribute('hidden', ''); else el.removeAttribute('hidden'); };
  // A real <button>: the download icon (none for a count-only button), optionally a label span; no press of it may reach a handler of the page; click and keydown are caught in the capture phase
  function makeButton(onClick, onKey, withLabel = true, withIcon = true, iconKind = 'save') {
    const btn = document.createElement('button');
    btn.setAttribute('type', 'button');
    const icon = withIcon ? iconOf(iconKind) : null;
    if (icon) btn.appendChild(icon);
    let lbl = null;
    if (withLabel) { lbl = document.createElement('span'); btn.appendChild(lbl); }
    for (const type of PRESSES) btn.addEventListener(type, (e) => { if (e && typeof e.stopPropagation === 'function') e.stopPropagation(); });
    btn.addEventListener('click', onClick, true);
    btn.addEventListener('keydown', onKey, true);
    return { btn, lbl, icon };
  }

  // ---- the control: one per site that shows "Save this" / "Save all (N)" over the media it owns ----
  // A viewport placement can scroll with the media when both share a CSS containing block.
  // Keep the fixed fallback across layout boundaries that require viewport coordinates.
  function translationOnly(transform) {
    if (!window.DOMMatrix) return false;
    const matrix = new window.DOMMatrix(transform);
    matrix.m41 = matrix.m42 = matrix.m43 = 0;
    return matrix.isIdentity;
  }

  function findScrollAnchor(el, allowContained = false) {
    const body = document.body;
    if (!el || !body || !window.getComputedStyle || ['fixed','sticky'].includes(window.getComputedStyle(el)?.position)) return null;
    let anchor = null;
    let boundary = false;
    for (let node = el.parentElement; node; node = node.parentElement) {
      const style = window.getComputedStyle(node);
      if (!style) return null;
      const transformed = style.transform && style.transform !== 'none';
      const contained = /\b(?:layout|paint|strict|content)\b/.test(style.contain) || style.contentVisibility === 'auto';
      if ((transformed && !translationOnly(style.transform)) || [style.rotate, style.scale, style.perspective, style.filter, style.backdropFilter, style.offsetPath].some(value => value && value !== 'none') ||
          (style.zoom && style.zoom !== '1' && style.zoom !== 'normal') || (contained && !allowContained) ||
          /\b(?:rotate|scale|perspective|filter|contain)\b/.test(style.willChange) || style.contentVisibility === 'hidden') return null;
      const translated = transformed || style.translate && style.translate !== 'none' || /\b(?:transform|translate)\b/.test(style.willChange);
      if (node === document.documentElement) {
        if (anchor) return { node: anchor, page: false };
        return !boundary && !translated && style.position === 'static' ? { node: body, page: true } : null;
      }
      if (node.matches?.('a[href],button,[role="link"],[role="button"],[contenteditable]:not([contenteditable="false"])')) anchor = null;
      else if (!anchor && !boundary && (contained || translated || style.position && style.position !== 'static') && !['inline','contents'].includes(style.display)) anchor = node;
      const scrollsX = /^(?:auto|scroll|overlay)$/.test(style.overflowX) || style.overflowX === 'hidden' && node.scrollWidth > node.clientWidth;
      const scrollsY = /^(?:auto|scroll|overlay)$/.test(style.overflowY) || style.overflowY === 'hidden' && node.scrollHeight > node.clientHeight;
      if (['fixed','sticky'].includes(style.position) || node !== document.scrollingElement && (scrollsX || scrollsY)) boundary = true;
    }
    return null;
  }

  // The site reads shared control state through ctl and supplies selection, placement and proof rules.
  function createControl(make) {
    const st = { host: null, mount: null, dock: null, cloudGroup: null, sep: null, btn: null, btnAll: null, lblAll: null, count: 0, compact: false, stack: false, snap: null, el: null, observer: null, timer: null, settleTimer: null, settleN: 0,
      rearmTimer: null, viewportFrame: null, rearmN: 0, sig: '', href: '', x: 0, y: 0, busyKey: '', busyAt: 0, busyTimer: null, keyEl: null, dismissed: null };
    const pending = new Map();
    const batches = new Map();
    const query='(prefers-reduced-motion: reduce)', motion=window.matchMedia?.(query);
    const reduced=()=>globalThis.MediaLatchCopyKit?.inlineMotionReduced?.() ?? Boolean(window.matchMedia?.(query)?.matches);
    const reflectMotion=()=>{
      const off=reduced();st.host?.setAttribute('data-motion',off?'reduced':'full');
      if(!off)return;
      st.enter?.cancel();st.enter=null;if(st.fade){st.fade.cancel();st.fade=null;st.host?.remove();}
    };
    const followMotion=()=>globalThis.MediaLatchCopyKit?.watchInlineMotion?.(reflectMotion);
    let stopMotion=followMotion();
    if(!stopMotion)motion?.addEventListener?.('change',reflectMotion);
    const ctl = { st, pending, batches };
    const site = make(ctl);
    const C = site.K;
    const scope = `${site.name}.inline`;
    const [ONE, ALL] = site.modes || ['this', 'all'];
    const formats=()=>Boolean(st.snap && st.snap.formats!==false && site.formats?.(st.snap));
    st.postText=()=>site.postText?.(st.el);
    let statusGeneration=0;
    const statusTimers=new Set();
    const clearStatus=()=>{
      statusGeneration++;
      for(const timer of statusTimers)clearTimeout(timer);
      statusTimers.clear();
      for(const button of [st.btn,st.gif,st.btnAll,st.cloud?.button,st.cloudAll?.button])if(button){statusTickets.delete(button);saveState(button);}
    };
    function probe(which,button,format) {
      if(!button || button.hidden || !st.snap || !site.holds(st.snap))return;
      const prepared=site.prepare(which,st.snap,'');
      if(prepared.gate)return;
      const token=randomHex(16),generation=statusGeneration;
      if(!token)return;
      prepared.entry.at=Date.now();
      const store=prepared.store==='batches'?batches:pending;
      if(store.size>=(store===batches?K.MAX_BATCHES:K.MAX_PENDING)-1)return;
      stash(store,token,prepared.entry,store===batches?C.BATCH_LIFE:C.TOKEN_TTL,store===batches?K.MAX_BATCHES:K.MAX_PENDING);
      statusTickets.set(button,token);
      try{Promise.resolve(chrome.runtime.sendMessage({action:prepared.action,token,saveTarget:'local',inlineStatusOnly:true,...format?{inlineFormat:format}:{}})).then(reply=>{
        if(generation!==statusGeneration || statusTickets.get(button)!==token || !st.snap || !site.holds(st.snap))return;
        saveState(button,reply?.inlineStatus);
        if(reply?.inlineStatus?.state==='saving'){
          const timer=setTimeout(()=>{statusTimers.delete(timer);probe(which,button,format)},900);
          statusTimers.add(timer);
        }
      },()=>{}).finally(()=>store.delete(token));}catch(_){store.delete(token);}
    }
    const refreshStatus=()=>{
      if(!globalThis.MediaLatchCopyKit?.inlineFeedback?.())return;
      probe(ONE,st.btn,formats()?'mp4':undefined);
      if(formats())probe(ONE,st.gif,'gif');
      if(st.count>=2)probe(ALL,st.btnAll);
    };
    st.refreshInlineStatus=refreshStatus;
    const own = (el) => Boolean(st.host && (el === st.host || (typeof st.host.contains === 'function' && st.host.contains(el)) || (el?.closest?.('[data-medialatch-copy-links="' + site.name + '"]') && globalThis.__medialatchCopyLinks?.ownsMedia?.(st.el))));
    const size=()=>controlSize(C,st.count>=2,st.stack,formats());
    const cidOf = (token) => {
      const entry = typeof token === 'string' ? (pending.get(token) || batches.get(token)) : null;
      return entry && entry.cid ? entry.cid : undefined;
    };
    const clearTimer = (k) => { if (st[k]) { clearTimeout(st[k]); st[k] = null; } };
    const unobserve = () => { if (st.observer) { try { st.observer.disconnect(); } catch (_) {} st.observer = null; } };

    // Both destinations render the same batch glyph and use the same count.
    function render(n, compact = false, stack = false) {
      const multi = n >= 2;
      st.count = multi ? n : 0;
      st.compact = multi && compact === true;
      st.stack = stack === true;
      const { btn, btnAll, lblAll, dock } = st;
      if (!btn || !btnAll || !dock) return;
      dock.setAttribute('data-layout', st.stack ? 'stack' : 'wide');
      const hasFormats = formats();
      const { cloud, posting, localWidth, primaryWidth } = controlSize(C, multi, st.stack, hasFormats);
      dock.style.setProperty('--ml-local-width', `${localWidth}px`);
      dock.style.setProperty('--ml-primary-width', `${primaryWidth}px`);
      if(hasFormats && !st.gif)ensureGif();
      dock.setAttribute('data-cloud',String(cloud));
      dock.setAttribute('data-slide',String(multi && !st.stack));
      if(st.gif)setHidden(st.gif,!hasFormats);
      if(st.lblOne){st.lblOne.textContent=hasFormats?'MP4':'';st.lblOne.saveText=st.lblOne.textContent;}
      setHidden(st.cloudGroup, !cloud);
      setHidden(st.sep, !cloud);
      const postHasMenu=multi&&site.batchPostMenu||n>10;
      setHidden(st.postGroup,!posting);if(st.post){st.post.hidden=!posting;st.post.setAttribute('aria-haspopup',postHasMenu?'menu':'dialog');}
      if(st.post)isLabel(st.post,'aria-label',postHasMenu?'posting.inlineChoose':multi?'posting.inlineAlbum':'posting.inline','MediaLatch: Prepare a post',{n});
      isLabel(btn, 'aria-label', hasFormats?'inline.saveMp4':'inline.saveThisAria', 'MediaLatch: Save this media');
      const image = st.snap?.kind ? ['image','photo'].includes(st.snap.kind) : st.el?.tagName === 'IMG';
      isLabel(btn,'data-tip',hasFormats?'inline.saveMp4':image?'inline.saveImage':'inline.saveThis',hasFormats?'Save as MP4':image?'Save image':'Save this');
      btn.saveAction=btn.getAttribute('aria-label');
      btn.saveKey=hasFormats?'inline.saveMp4':'inline.saveThisAria';
      const count = multi ? (n>99?'99+':String(n)) : '';
      lblAll.textContent=lblAll.saveText=count;
      setHidden(btnAll, !multi);
      if (multi) {
        btnAll.setAttribute('data-count',count);
        isLabel(btnAll, 'aria-label', 'inline.saveAllAria', `MediaLatch: Save all ${n} media in this post`, { n });
        isLabel(btnAll,'data-tip','inline.saveAll',`Save all (${n})`,{n});
        btnAll.saveAction=btnAll.getAttribute('aria-label');
        btnAll.saveKey='inline.saveAllAria';btnAll.saveVars={n};
      } else {
        btnAll.removeAttribute('data-count');
        isLabel(btnAll, 'aria-label', null, null);
        isLabel(btnAll,'data-tip',null,null);
      }
      st.cloudAll?.refresh();
      if(st.cloudCount){
        st.cloudCount.textContent=st.cloudCount.saveText=count;
        if(multi)st.cloudAll.button.setAttribute('data-count',count);else st.cloudAll.button.removeAttribute('data-count');
      }
    }

    // Keep Save this as the first keyboard action. Tab continues to the batch and other actions before returning to the page.
    const order = () => [st.btn, formats()?st.gif:null, st.count >= 2 ? st.btnAll : null, ...[st.cloud, st.cloudAll].map((c) => (c && !c.button.hidden ? c.button : null)), postingOn()?st.post:null,st.copy].filter(Boolean);
    function step(from, e) {
      e.preventDefault();
      const list = order(), next = list[list.indexOf(from) + (e.shiftKey ? -1 : 1)];
      if (next) { next.focus(); return; }
      if (!e.shiftKey && globalThis.__medialatchCopyLinks?.focusMedia?.(st.el)) return;
      const back = st.keyEl;
      st.dismissed = back || null;
      hide();
      if (back && typeof back.focus === 'function') back.focus();
    }

    function ensureGif() {
      const gif=makeButton(e=>click(ONE,e,'local',undefined,'gif'),e=>{if(e.key==='Tab')step(st.gif,e);else if(e.key==='Escape')buttonKey(e,ONE);});
      gif.btn.setAttribute('class','format-gif');
      gif.lbl.textContent='GIF';
      gif.lbl.saveText='GIF';
      gif.btn.setAttribute('data-save-control','');
      isLabel(gif.btn,'aria-label','inline.saveGif','MediaLatch: Save this video as GIF');
      gif.btn.saveAction=gif.btn.getAttribute('aria-label');
      gif.btn.saveKey='inline.saveGif';
      st.local.insertBefore(gif.btn,st.btnAll);st.gif=gif.btn;
    }
    function ensureHost() {
      if (st.host) return st.host;
      if(!stopMotion&&(stopMotion=followMotion()))motion?.removeEventListener?.('change',reflectMotion);
      const host = document.createElement('div');
      host.setAttribute('data-image-saver-inline', site.name);
      for (const [k, v] of [['position', site.fixed ? 'fixed' : 'absolute'], ['z-index', String(C.Z)], ['width', `${C.SIZE}px`], ['height', `${C.SIZE}px`], ['margin', '0'], ['padding', '0']]) host.style.setProperty(k, v);
      host.setAttribute('data-motion',reduced()?'reduced':'full');
      if(site.fixed)host.style.setProperty('will-change','transform');
      const root = typeof host.attachShadow === 'function' ? host.attachShadow({ mode: 'closed' }) : host;
      const { dock, local, cloud: cloudGroup, sep,post:postGroup,copy:copySlot,placeHint } = makeDock(root, site.css);
      const one = makeButton((e) => click(ONE, e), (e) => buttonKey(e, ONE));
      const all = makeButton((e) => click(ALL, e), (e) => buttonKey(e, ALL), true, true, 'layers');
      for(const button of [one.btn,all.btn])button.setAttribute('data-save-control','');
      all.lbl.setAttribute('aria-hidden', 'true');
      local.appendChild(one.btn);
      local.appendChild(all.btn);
      Object.assign(st, { host, dock, cloudGroup, postGroup, copySlot, sep, placeHint, btn: one.btn, lblOne:one.lbl,local,btnAll: all.btn, lblAll: all.lbl });
      const copyKit=globalThis.MediaLatchCopyKit;
      if(site.copySource && copyKit){
        const copy=makeButton(async e=>{
          e.preventDefault();e.stopPropagation();const snap=st.snap;
          if(!e.isTrusted || st.copying || host.inert || !snap || !site.holds(snap))return;
          const source=site.copySource(snap),link=globalThis.MediaLatchShareLinks?.sharePostUrl(source,copyKit.sharePreferences()) || source;
          if(!link)return;
          st.copying=true;copy.btn.setAttribute('aria-busy','true');let result;
          try{result=await copyKit.copyText(link);}catch{result={};}finally{st.copying=false;copy.btn.removeAttribute('aria-busy');}
          if(st.snap!==snap)return;
          copy.btn.innerHTML=result?.copied?copyKit.checkIcon():copyKit.errorIcon();
          clearTimeout(st.copyReset);st.copyReset=setTimeout(()=>{copy.btn.innerHTML=copyKit.copyIcon();},2200);
        },e=>{if(e.key==='Tab')step(st.copy,e);else if(e.key==='Escape')hide();},false,false);
        copy.btn.innerHTML=copyKit.copyIcon();isLabel(copy.btn,'aria-label','inline.copyPostAria','Copy post link');
        st.copy=copy.btn;copySlot.appendChild(copy.btn);
      }
      const postPress=e=>!e.altKey&&st.post.getAttribute('aria-haspopup')==='menu'?st.postMenu?.press(e):click(st.count>=2 && !e.altKey?ALL:ONE,e,'draft');
      const post=makeButton(postPress,e=>{if(e.key==='Tab')step(st.post,e);else if(e.key==='Escape'){st.postMenu?.close(true);}else if(e.key==='ArrowDown'){st.postMenu?.press(e);}else if(e.key==='Enter'||e.key===' ')postPress(e);},false,false);
      post.btn.innerHTML='<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round" aria-hidden="true"><path d="m21 3-7 18-4-7-7-4 18-7Z"/><path d="m10 14 6-6"/></svg>';postGroup.appendChild(post.btn);st.post=post.btn;isLabel(post.btn,'data-tip','posting.prepare','Prepare post');
      const kit = globalThis.MediaLatchCopyKit;
      st.postMenu=kit?.postingMenu(post.btn,{count:()=>st.count,choose:(scope,e,index)=>click(scope==='all'?ALL:ONE,e,'draft',index)});
      st.cloud = kit?.cloudSave(one.btn, { flow: true, into: cloudGroup,
        save: (target, scope, e) => click(scope === 'all' ? ALL : ONE, e, target), onTab: (e) => step(st.cloud?.button, e), changed: () => {
          clearStatus();
          if (st.snap && st.el) { const p = site.plan(st.el, st.snap); if (p) { render(p.n, p.compact, p.stack); apply(p.lay); refreshStatus(); } else hide(); }
        } });
      st.cloudAll = kit?.cloudSave(all.btn, { flow: true, into: cloudGroup, iconless: true, scope: 'all', count: () => st.count, available: () => st.count >= 2,
        save: (target, scope, e) => click(ALL, e, target), onTab: (e) => step(st.cloudAll?.button, e) });
      if (st.cloudAll) { st.cloudCount = document.createElement('span'); st.cloudCount.setAttribute('aria-hidden', 'true'); const layers=iconOf('layers'); if(layers)st.cloudAll.button.appendChild(layers); st.cloudAll.button.appendChild(st.cloudCount); }
      for(const cloud of [st.cloud,st.cloudAll])cloud?.button.setAttribute('data-save-control','');
      render(0, false);
      return host;
    }
    function apply(lay, viewport=false) {
      const host = ensureHost();
      st.vis = lay.vis;
      const copyChanged = st.copyFits !== lay.copyFits;
      st.copyFits = lay.copyFits;
      const hidden = lay.hidden || (viewport && st.corner && lay.corner !== st.corner);
      const visibility = hidden ? 'hidden' : '';
      if (host.style.getPropertyValue('visibility') !== visibility) host.style.setProperty('visibility',visibility);
      if (hidden) {
        host.inert=true;host.setAttribute('aria-hidden','true');
        st.placeHint?.(null);
        st.postMenu?.close();st.cloud?.close();st.cloudAll?.close();
        return;
      }
      st.corner = lay.corner;
      const entering=!host.isConnected;
      const shown=st.fade?window.getComputedStyle?.(host):null,interrupted=shown?{opacity:shown.opacity}:null;
      st.fade?.cancel();st.fade=null;host.inert=false;host.removeAttribute('aria-hidden');
      if(viewport){st.enter?.cancel();st.enter=null;}
      host.style.setProperty('pointer-events',st.dock.getAttribute('data-slide')==='true'?'none':'auto');
      site.stylePlacement?.(st,lay);
      if (site.fixed && (st.anchor === undefined || st.anchor && !st.anchor.node.contains(st.el))) st.anchor = findScrollAnchor(st.el, site.allowContainedAnchor);
      const anchor = st.anchor;
      const fixed = site.fixed && !anchor;
      const into = lay.host || anchor?.node || document.body || document.documentElement;
      let left = lay.left, top = lay.top;
      if (anchor) {
        if (anchor.page) {
          left += window.scrollX;
          top += window.scrollY;
        } else {
          const bounds = into.getBoundingClientRect();
          left += into.scrollLeft - bounds.left - into.clientLeft;
          top += into.scrollTop - bounds.top - into.clientTop;
        }
        left = Math.round(left * 64) / 64;
        top = Math.round(top * 64) / 64;
      }
      let moved = entering || host.parentNode !== into || copyChanged;
      if (host.parentNode !== into) into.appendChild(host);
      st.mount = into;
      if(!viewport && (entering || interrupted) && host.animate && !reduced()){st.enter=host.animate([{opacity:interrupted?.opacity ?? 0},{opacity:1}],{duration:180,easing:'ease-out'});}
      const placement = [['width', `${lay.w}px`], ['height', `${lay.h}px`], ['left', `${fixed ? 0 : left}px`], ['top', `${fixed ? 0 : top}px`]];
      if (site.fixed) placement.push(['position', fixed ? 'fixed' : 'absolute'], ['transform', fixed ? `translate3d(${left}px, ${top}px, 0)` : ''], ['will-change', fixed ? 'transform' : '']);
      for (const [key, value] of placement) {
        if (host.style.getPropertyValue?.(key) === value) continue;
        host.style.setProperty(key, value);
        moved = true;
      }
      st.cloud?.place();
      st.cloudAll?.place();
      placeStatus(st);
      st.placeHint?.(lay.vis);
      if (moved && document.dispatchEvent && window.Event) document.dispatchEvent(new window.Event('medialatch:inline-control'));
    }
    function hide(immediate = false) {
      st.placeHint?.(null);
      clearStatus();
      clearTimeout(st.copyReset);if(st.copy)st.copy.innerHTML=globalThis.MediaLatchCopyKit.copyIcon();
      st.postMenu?.close();
      st.cloud?.close();
      st.cloudAll?.close();
      resetRequest(st, [st.btn, st.btnAll,st.cloud?.button,st.cloudAll?.button]);
      if (st.viewportFrame !== null) { window.cancelAnimationFrame(st.viewportFrame); st.viewportFrame = null; }
      if (st.snap) DBG.log(scope, 'hide', 'info', undefined, null, { lvl: 'debug' });
      for (const k of ['timer', 'settleTimer', 'rearmTimer']) clearTimer(k);
      unobserve();
      st.snap = null; st.el = null; st.keyEl = null; st.sig = ''; st.settleN = 0; st.rearmN = 0;
      st.anchor = undefined; st.corner = undefined;
      if (st.host && typeof st.host.remove === 'function') {
        const host=st.host;host.style.setProperty('pointer-events','none');host.inert=true;host.setAttribute('aria-hidden','true');
        if (document.dispatchEvent && window.Event) document.dispatchEvent(new window.Event('medialatch:inline-control'));
        // Viewport rearming must not leave an exit animation floating over a different tile.
        if(immediate === true){st.enter?.cancel();st.enter=null;st.fade?.cancel();st.fade=null;host.remove();return;}
        if(st.fade && host.isConnected && !reduced())return;
        const shown=window.getComputedStyle?.(host),from={opacity:shown?.opacity || 1};
        st.enter?.cancel();st.enter=null;
        if(host.isConnected && host.animate && !reduced()){
          const fade=host.animate([{opacity:from.opacity},{opacity:0}],{duration:120,easing:'ease-in',fill:'forwards'});st.fade=fade;
          // Release the filled exit effect before this host is reused on the next hover.
          fade.onfinish=()=>{if(st.fade===fade){host.remove();fade.cancel();st.fade=null}};
        }else {st.fade?.cancel();st.fade=null;host.remove();}
      }
    }
    // The media is still the owner's own but has no safe visible place (a hidden slide, a half-scrolled tile, covered): hide the whole control now and look again a few times
    // (bounded) from the pointer's place, so it returns by itself once the tile has settled.
    function hideUntilVisible(delay=C.SETTLE_MS,viewport=false) {
      const n = st.rearmN;
      hide(true);
      if (site.retryPlacement === false) return;
      st.rearmN = n;
      if (n >= C.SETTLE_MAX || st.rearmTimer) { if (n >= C.SETTLE_MAX) DBG.log(scope, 'rearm', 'skipped', 'REARM_EXHAUSTED', { attempt: n }, { lvl: 'debug' }); return; }
      st.rearmN = n + 1;
      st.rearmTimer = setTimeout(() => {
        st.rearmTimer = null;
        DBG.log(scope, 'rearm', 'info', undefined, { attempt: n + 1 }, { lvl: 'debug' });
        evaluate(viewport);
      }, delay);
    }

    // Re-prove the shown control: same owner, still a safe visible place, the right actions; follow a moving slide for a bounded time.
    function recheck(viewport=false) {
      st.settleTimer = null;
      if (document.fullscreenElement) { hide(viewport); return; }
      const snap = st.snap;
      if (!snap) return;
      const el = snap.elRef.deref();
      if (!(el && site.holds(snap))) {
        const fresh = site.refresh?.(el, snap);
        const target = fresh?.elRef.deref();
        const next = target && site.plan(target, fresh);
        if (next) { show(target, fresh, next, viewport); return; }
        if(viewport && site.rearmOn.includes('scroll') && !site.keepScrollTarget)hideUntilVisible(45,true);else hide(viewport);
        return;
      }
      // A viewport frame follows the proven media; DOM changes and clicks still recheck the album.
      const plan = viewport && site.heldPlan ? site.heldPlan(el, snap) : site.plan(el, snap);
      if (!plan) { if(viewport && site.keepScrollTarget)hide(true);else hideUntilVisible(viewport?45:C.SETTLE_MS,viewport); return; }
      if (site.stale && site.stale(plan, snap)) { if(viewport && site.rearmOn.includes('scroll'))hideUntilVisible(45,true);else hide(viewport);return; }
      if (plan.n !== st.count || plan.compact !== st.compact || Boolean(plan.stack) !== st.stack) {clearStatus();render(plan.n, plan.compact, plan.stack);refreshStatus();}
      apply(plan.lay,viewport);
      if (st.host.inert) return;
      if (plan.lay.sig !== st.sig) {
        st.sig = plan.lay.sig;
        if (st.settleN < C.SETTLE_MAX) { st.settleN++; st.settleTimer = setTimeout(recheck, C.SETTLE_MS); }
      } else {
        st.settleN = 0;
      }
    }

    function show(el, snap, plan, viewport=false) {
      DBG.log(scope, 'show', 'info', undefined, () => site.showDetail(el, snap, plan), { lvl: 'debug' });
      ensureHost();
      clearStatus();
      resetRequest(st, [st.btn, st.btnAll,st.cloud?.button,st.cloudAll?.button]);
      st.snap = snap;
      st.el = el;
      st.anchor = undefined; st.corner = undefined;
      st.sig = plan.lay.sig;
      st.settleN = 0;
      clearTimer('settleTimer');
      clearTimer('rearmTimer');
      render(plan.n, plan.compact, plan.stack);
      apply(plan.lay,viewport);
      refreshStatus();
      unobserve();
      if (typeof MutationObserver === 'function') {
        let queued = false;
        const host = st.host;
        st.observer = new MutationObserver((records) => {
          if (Array.isArray(records) && records.length && records.every((rec) => rec && rec.target === host)) return;
          if (queued) return;
          queued = true;
          setTimeout(() => {
            queued = false;
            if (st.snap !== snap) return;
            st.anchor = undefined;
            recheck();
          }, C.SETTLE_MS);
        });
        site.watch(st.observer, el, snap);
      }
    }

    function evaluate(viewport=false) {
      st.timer = null;
      try {
        if (document.hidden || document.fullscreenElement) { hide(); return; }
        const href = here();
        if (href !== st.href) { st.href = href; hide(); }
        if (typeof document.elementsFromPoint !== 'function') return;
        const hits=document.elementsFromPoint(st.x,st.y);
        const cand = site.candidate(hits);
        if (!cand) { hide(); return; }
        if (st.dismissed && st.dismissed === cand.el) return;
        const held = st.snap && st.snap.elRef.deref() === cand.el && site.holds(st.snap) ? st.snap : null;
        const snap = held || site.snapshot(cand.el, cand.kind);
        if (!snap) { hide(); return; }
        const plan = held && site.heldPlan ? site.heldPlan(cand.el, snap) : site.plan(cand.el, snap);
        if (!plan) { hideUntilVisible(viewport?45:C.SETTLE_MS,viewport); return; }
        // The pointer must be on the VISIBLE part of this media (a clipped remainder of a raw rectangle is not the media).
        const v = plan.lay.vis;
        if (!(st.x >= v.left - 1 && st.x <= v.right + 1 && st.y >= v.top - 1 && st.y <= v.bottom + 1)) { hide(); return; }
        st.rearmN = 0;
        if (held) { if (plan.compact !== st.compact || Boolean(plan.stack) !== st.stack) render(plan.n, plan.compact, plan.stack); apply(plan.lay,viewport); st.sig = plan.lay.sig; return; }
        show(cand.el, snap, plan,viewport);
      } catch (_) {
        hide();
      }
    }

    function onMove(e) {
      if (!e || (e.pointerType && e.pointerType !== 'mouse')) return;
      if (st.replaceDialog?.open) return;
      st.x = e.clientX;
      st.y = e.clientY;
      if(own(e.target)){clearTimer('timer');recheck();return;}
      st.rearmN = 0;
      if (!st.timer) st.timer = setTimeout(evaluate, C.HOVER_MS);
    }

    // Keyboard: focusing an owned media (or its focusable wrapper) shows the control; Tab then moves to "Save this" and on to "Save all", and Tab or Escape leaves it.
    function showOnFocus(t) {
      try {
        if (document.fullscreenElement) return;
        if (!t || own(t)) return;
        const f = site.focusTarget(t);
        if (!f || st.dismissed === t) return;
        const snap = site.snapshot(f.el, f.kind);
        if (!snap) return;
        const plan = site.plan(f.el, snap);
        if (!plan) return;
        show(f.el, snap, plan);
        st.keyEl = t;
      } catch (_) {}
    }
    const onFocusIn = e => showOnFocus(e?.target);

    function onFocusOut(e) {
      if (e && st.dismissed === e.target) st.dismissed = null;
    }

    function onDocKey(e) {
      if (!e || e.key !== 'Tab' || e.shiftKey || !st.keyEl || !st.btn || st.host?.inert || document.activeElement !== st.keyEl) return;
      if (typeof e.preventDefault === 'function') e.preventDefault();
      if (typeof st.btn.focus === 'function') st.btn.focus();
    }

    // Tab order inside the control (see step): media, Save this, Save all, Cloud this, Cloud all; Escape dismisses it and returns to the media.
    function buttonKey(e, which) {
      if (!e || (e.key !== 'Tab' && e.key !== 'Escape')) return;
      if (e.key === 'Tab') { step(which === ALL ? st.btnAll : st.btn, e); return; }
      const back = st.keyEl;
      st.dismissed = back || null;
      hide();
      if (back && typeof back.focus === 'function') back.focus();
    }

    // "Save this" / "Save all (N)": only a real click. The site proves the control still belongs to a fresh snapshot of the very element it was shown for and still has its place
    // (prepare returns a refusal code, or the key, store, entry and action of the request); the kit does the rest: busy gap, token, message.
    function click(which, e, saveTarget='local',postSelection,inlineFormat,replacement) {
      if (e) {
        if (typeof e.stopPropagation === 'function') e.stopPropagation();
        if (typeof e.preventDefault === 'function') e.preventDefault();
      }
      if (document.fullscreenElement) { hide(); return; }
      if (!e || e.isTrusted !== true) { DBG.log(scope, 'click', 'refused', 'NOT_TRUSTED', { which }); return; }
      if (!st.host || st.host.isConnected === false || st.host.parentNode !== st.mount) {
        DBG.log(scope, 'click', 'refused', 'LAYOUT_LOST', { which }); hide(); return;
      }
      const cid = DBG.cid();
      const r = site.prepare(which, st.snap, cid);
      if (r.gate) { DBG.log(scope, 'click', 'refused', r.gate, r.detail, { cid }); (r.soft ? hideUntilVisible : hide)(); return; }
      const now = Date.now();
      if(saveTarget==='local' && which===ONE && formats())inlineFormat=inlineFormat || 'mp4';
      r.key+=':'+saveTarget+':'+(inlineFormat || '');
      if (!replacement && st.busyKey === r.key && now - st.busyAt < C.CLICK_GAP) { DBG.log(scope, 'click', 'skipped', 'BUSY', { which }, { cid }); return; }
      const token = randomHex(16);
      if (!token) { DBG.log(scope, 'click', 'failed', 'NO_RANDOM', null, { cid }); return; }
      DBG.log(scope, 'click', 'start', undefined, r.start, { cid });
      st.busyKey = r.key;
      st.busyAt = now;
      r.entry.at = now;
      const store = r.store === 'batches' ? batches : pending;
      if (store === batches) for (const t of [...batches.keys()]) batchEntry(t); // an admitted batch outlives BATCH_TTL: prune by its own liveness
      stash(store, token, r.entry, store === batches ? C.BATCH_LIFE : C.TOKEN_TTL, store === batches ? K.MAX_BATCHES : K.MAX_PENDING);
      resetRequest(st,[st.btn,st.btnAll,st.cloud?.button,st.cloudAll?.button,st.post]);
      const pressed=saveTarget==='draft'?st.post:saveTarget==='local'?(which===ALL?st.btnAll:st.btn):(which===ALL?st.cloudAll?.button:st.cloud?.button);
      const button=inlineFormat==='gif'?st.gif:pressed;
      statusTickets.set(button,token);
      dispatch(scope, { action: r.action, token, saveTarget,...inlineFormat?{inlineFormat}:{}, ...(saveTarget==='draft'?{postManager:replacement?.manager??e.shiftKey===true,...Number.isInteger(postSelection)?{postSelection}:{},...replacement?{postReplace:replacement.ticket}:{}}:{}) }, token, store, st, [button || st.btn],(event,ticket,manager)=>click(which,event,saveTarget,postSelection,inlineFormat,{ticket,manager}));
    }

    // One snapshot per listed item, each of them in the same owner: the snapshots, or the index of the item that is not
    function snapshotAll(items, owner) {
      const snaps = [];
      for (const it of items) {
        const snap = site.snapshot(it.el, it.kind);
        if (!snap || snap.ownerRef.deref() !== owner) return { index: snaps.length };
        snaps.push(snap);
      }
      return { snaps };
    }

    // The batch: phase 1 (open) proves the page, the owner and the whole list again and freezes every item's descriptor (site.admit returns a refusal code or null); phase 2 (item)
    // hands out ONE frozen descriptor, once, right before that item is saved. A navigation away from the admitted page still stops the slots that have not started.
    // An unopened authorization lasts BATCH_TTL from the click. An admitted batch lives while verified item handouts keep coming (at most BATCH_IDLE apart), never past BATCH_LIFE.
    function batchEntry(token) {
      const entry = typeof token === 'string' ? batches.get(token) : null;
      const now = Date.now();
      const live = entry && now - entry.at <= C.BATCH_LIFE && (entry.opened ? now - entry.seen <= C.BATCH_IDLE : now - entry.at <= C.BATCH_TTL);
      if (!live) { batches.delete(token); return null; }
      return entry;
    }

    function batchOpen(token) {
      const entry = batchEntry(token);
      if (!entry) return { ok: false, reason: 'NO_TOKEN' };
      if (entry.opened) return { ok: false, reason: 'USED' };
      entry.opened = true;
      const reason = site.admit(entry);
      if (reason) { batches.delete(token); return { ok: false, reason }; }
      entry.seen = Date.now();
      return { ok: true, count: entry.count, ownerId: entry.ownerId, sig: entry.sig };
    }

    function batchItem(token, index) {
      const entry = batchEntry(token);
      if (!entry) return { ok: false, reason: 'NO_TOKEN' };
      const item = Number.isInteger(index) && index >= 0 && index < entry.items.length ? entry.items[index] : null;
      if (!item || !entry.opened) return { ok: false, reason: 'NO_TOKEN' };
      if (item.used) return { ok: false, reason: 'USED' };
      item.used = true;
      if (entry.items.every((it) => it.used)) batches.delete(token);
      if (here() !== entry.href) return { ok: false, reason: 'STALE_OWNER' };
      entry.seen = Date.now(); // only a verified, first handout on the admitted page renews the batch
      return entry.frozen[index];
    }

    // The worker's proof questions (one handler per action): only the extension's own background (not a page, not a content script of another tab) may ask
    function onProof(message, sender, sendResponse) {
      const rule = message && site.proof[message.action];
      if (!rule) return;
      if (!sender || sender.tab || sender.id !== chrome.runtime.id) { DBG.log(scope, 'proof', 'refused', 'FOREIGN_ASKER'); return; }
      const cid = cidOf(message.token);
      const answer = rule.run(message);
      DBG.log(scope, rule.phase, answer && answer.ok ? 'ok' : 'refused', answer && answer.ok ? undefined : (answer && answer.reason) || 'NO_ANSWER', () => rule.detail(message, answer), { cid });
      sendResponse(answer);
      return true;
    }

    // A page that goes into the back/forward cache keeps its world and its listeners: only what is transient goes (the control, the tokens, the timers, the busy state), so the
    // restored page saves again by itself. A real unload (and a re-injection) still ends everything in teardown().
    function suspend() {
      hide();
      pending.clear();
      batches.clear();
      st.busyKey = ''; st.busyAt = 0; st.dismissed = null; st.rearmN = 0;
      clearTimer('busyTimer');
      for (const b of [st.btn, st.btnAll, st.cloud?.button, st.cloudAll?.button]) if (b) b.removeAttribute('aria-busy');
    }

    function teardown() {
      DBG.log(site.name, 'teardown', 'info');
      if(stopMotion)stopMotion();
      else motion?.removeEventListener?.('change',reflectMotion);
      suspend();st.enter?.cancel();st.fade?.cancel();st.enter=null;st.fade=null;
      st.cloud?.destroy();st.cloud=null;st.cloudAll?.destroy();st.cloudAll=null;
      if (st.host && typeof st.host.remove === 'function') st.host.remove();
      Object.assign(st, { host: null, dock: null, cloudGroup: null, sep: null, btn: null, btnAll: null, lblAll: null });
    }

    Object.assign(ctl, { site, scope, own, size, render, ensureHost, apply, hide, hideUntilVisible, recheck, show, evaluate, onMove, showOnFocus, click, snapshotAll, batchOpen, batchItem, suspend, teardown });
    if (typeof document.addEventListener === 'function' && typeof window.addEventListener === 'function') {
      on(document, 'pointermove', onMove, { capture: true, passive: true });
      if (site.onOver) on(document, 'pointerover', site.onOver, { capture: true, passive: true });
      on(document, 'focusin', onFocusIn, true);
      on(document, 'focusout', onFocusOut, true);
      on(document, 'keydown', onDocKey, true);
      on(document, 'visibilitychange', hide, true);
      on(document, 'fullscreenchange', () => { hide(); st.fade?.cancel(); st.fade = null; st.host?.remove(); }, true);
      const menuScroll=e=>['wheel','scroll'].includes(e.type)&&st.postMenu?.ownsEvent(e);
      const viewportEvent=type=>['scroll','wheel','resize'].includes(type);
      for (const type of site.hideOn.filter(type=>!viewportEvent(type))) on(window, type, e=>{if(!menuScroll(e))hide();}, { capture: true, passive: true });
      for (const type of site.rearmOn.filter(type=>!viewportEvent(type))) on(window, type, e => { if(menuScroll(e))return;st.rearmN = 0; hideUntilVisible(); }, { capture: true, passive: true });
      const followEvents=new Set([...(site.followOn || []),...site.hideOn.filter(viewportEvent),...site.rearmOn.filter(viewportEvent)]);
      for (const type of followEvents) on(window, type, e => {
        if(menuScroll(e))return;
        if(e.type==='resize')st.anchor=undefined;
        if(e.type==='wheel'){st.postMenu?.close();st.cloud?.close();st.cloudAll?.close();}
        if (st.viewportFrame === null) st.viewportFrame = window.requestAnimationFrame(() => {
          st.viewportFrame = null;
          if (document.hidden) hide(true);
          else if(!st.snap){if(site.keepScrollTarget && e.type!=='resize')return;st.rearmN=0;clearTimer('timer');clearTimer('rearmTimer');evaluate(true);}
          else {clearTimer('settleTimer');recheck(e.type!=='resize');}
        });
      }, { capture: true, passive: true });
      on(window, 'blur', (e) => { if (e.target === window) hide(); }, true);
    }
    addProof(onProof);
    controls.push(ctl);
    return ctl;
  }

  // ---- start only the handler of the page's own host (every handler is for the top frame) ----
  const api = { get labels(){return isLabels;}, teardown() {} };
  globalThis.__medialatchInlineSites ||= {};
  globalThis.__medialatchInlineCore = {
    BOTTOM_LEFT, COPY_ROOM, DBG, DOCK_CELL, K, NATIVE_CONTROL, PRESSES, SITE, TOP_LEFT, TOP_RIGHT, addProof, albumPlan, api, clipsOf, cloudOn, controlSize, controls, cornerBox, cornerHits, createControl, directFormatChoice, dispatch, fitsCorner, formatChoice, hashOf, here, iconOf, isLabel, listeners, makeButton, makeDock, mediaCorner, mediaHit, on, placeStatus, postingOn, preferredCorners, proofs, randomHex, requestStatus, resetRequest, sameChain, saveState, setHidden, stash, statusTickets, visibleMedia, watchOwner,
    get proofListener(){return proofListener;},
    set proofListener(value){proofListener=value;}
  };
})();
