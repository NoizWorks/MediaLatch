(() => {
  globalThis.__medialatchInlineSites.redgifs = core => {
  const { DBG, K, TOP_RIGHT, accountSnapshot, controlSize, controls, cornerHits, dispatch, fitsCorner, isLabel, makeButton, makeDock, mediaCorner, mediaHit, on, placeStatus, postingOn, randomHex, requestStatus, resetRequest, saveState, setHidden, stash, statusTickets, visibleMedia } = core;


  // ---- RedGIFs (https://www.redgifs.com/*, the top document of the provider's own site): the players ----
  // Every eligible `.Player` (it owns exactly one video) gets its own real <button> as its last child, so keyboard users reach it in the native tab order (after the player's own
  // focusable children) without hovering first. The button is hidden (transparent, no pointer events, but focusable) until the pointer rests on its player or it takes the focus; it
  // never covers anything while hidden. No Reddit document and no embedded /ifr/ player is eligible. Mounting, hovering and focusing do no provider or background work. A trusted
  // activation stores a one-shot target for the live player (node, source and poster evidence, document location) in the store content_redgifs.js owns and sends only its token and
  // the player's own key; the worker then asks this same document to resolve THAT player (RESOLVE_FRAME_MEDIA with inlineToken), so the context-menu capture is neither read nor
  // written and the player must survive every asynchronous step unchanged. Not a hover control of the other sites: it has no "Save all" and one button per player.
  function redgifsHandler(r) {
    const RG = { ...K, Z: 2147483000, POLL_MS: 250, SCAN_MS: 100, TOKEN_TTL: r.ttl, MAX_ITEMS: 100 };
    const { allowed, playerOf, holds, evidenceOf, sameEvidence, connected } = r;
    const inl = { items: new Map(), active: null, timer: null, scanTimer: null, poll: null, observer: null, x: 0, y: 0, moved: false, watch: false, frame: null, pending: r.pending };

    // The eligible player under a point. Whatever lies above it must belong to its own card (.GifPreview or .TapTracker, else the Player itself; a
    // generic parent proves nothing): an unrelated dialog, menu or navigation layer over the player owns the point, and the hidden player behind it
    // is never selected. `occluded` tells such a player apart from an empty point
    function playerAt(x, y) {
      const stack = Array.from(document.elementsFromPoint(x, y)).slice(0, RG.MAX_STACK);
      for (let i = 0; i < stack.length; i++) {
        const player = playerOf(stack[i]);
        if (!player) continue;
        const card = player.owner.closest('.GifPreview') || player.owner.closest('.TapTracker') || player.owner;
        const owned = stack.slice(0, i).every((el) => typeof card.contains === 'function' && card.contains(el));
        return { player: owned ? player : null, occluded: !owned };
      }
      return { player: null, occluded: false };
    }

    // The refresh interval lives only while a control is visible or a player waits behind a layer
    function settle() {
      if (inl.active || inl.watch) return;
      if (inl.poll) { clearInterval(inl.poll); inl.poll = null; }
      if (inl.frame) { (typeof cancelAnimationFrame === 'function' ? cancelAnimationFrame : clearTimeout)(inl.frame); inl.frame = null; }
    }

    // A short opacity transition on the host's own style (none with reduced motion, rechecked at every change)
    const fadeTo = (item, value, ms, easing) => {
      item.host.style.setProperty('--ml-redgifs-fade', `opacity ${ms}ms ${easing}`);
      item.host.style.setProperty('opacity', value);
    };
    // Hidden = transparent and not hit-testable, still focusable
    function conceal(item) {
      clearTimeout(item.statusTimer);
      if (item.proofFrame != null) { cancelAnimationFrame(item.proofFrame); item.proofFrame = null; }
      statusTickets.delete(item.btn);
      saveState(item.btn); saveState(item.cloud?.button); item.placeHint?.(null);
      item.cloud?.close();
      resetRequest(item, [item.btn, item.cloud?.button]);
      item.shown = null;
      item.exposed = item.interactive = item.refreshStatus = false;
      fadeTo(item, '0', 120, 'ease-in');
      item.host.style.setProperty('pointer-events', 'none');
      if (inl.active === item) inl.active = null;
      settle();
    }

    function drop(item) {
      conceal(item);item.cloud?.destroy();
      if (typeof item.host.remove === 'function') item.host.remove();
      inl.items.delete(item.owner);
    }

    function expose(item, vis) {
      placeStatus(item); item.placeHint?.(vis);
      if (item.cloud?.button.getAttribute('aria-expanded') === 'true') item.cloud.place();
      if (!item.exposed) fadeTo(item, '1', 180, 'cubic-bezier(.22,1,.36,1)');
      if (!item.interactive) item.host.style.setProperty('pointer-events', 'auto');
      item.exposed = item.interactive = true;
      if (item.refreshStatus) { item.refreshStatus = false; item.refreshInlineStatus?.(); }
    }

    // Read the positioned host at its last local offset before moving it.
    function place(item, video = item.shown?.video) {
      if (item.proofFrame != null) return true;
      const rect = item.owner.getBoundingClientRect?.();
      if (!rect || !(rect.width >= 80 && rect.height >= 60)) return false;
      const vis = visibleMedia(item.owner, rect), host = item.host;
      const current = host.getBoundingClientRect(), prev = item.placement;
      const scaleX = current.width / prev.width, scaleY = current.height / prev.height;
      if (!(scaleX > 0 && scaleY > 0)) return false;
      const { w, h } = controlSize(RG);
      const viewport = window.innerWidth + ':' + window.innerHeight;
      const order = item.corner && item.viewport === viewport ? [item.corner] : TOP_RIGHT;
      const clear = (box, video) => cornerHits(box, hit => mediaHit(hit, video, item.owner, node => host.contains(node)));
      const box = mediaCorner(rect, vis, w * scaleX, h * scaleY, RG.INSET, order, b => clear(b, video));
      if (!box) return false;
      const next = { width:w, height:h, left:prev.left+(box.left-current.left)/scaleX, top:prev.top+(box.top-current.top)/scaleY };
      item.corner = box.corner;
      item.viewport = viewport;
      item.bounds = vis;
      if (Object.keys(next).every(key => Math.abs(prev[key] - next[key]) < 1/64)) return fitsCorner(current, vis, -2);

      if (item.interactive) host.style.setProperty('pointer-events', 'none');
      item.interactive = false;
      for (const [key, value] of Object.entries(next)) host.style.setProperty(key, value + 'px');
      item.placement = next;
      // Page transforms or CSS can change the result. Prove the rendered box next frame before enabling activation.
      item.proofFrame = requestAnimationFrame(() => {
        item.proofFrame = null;
        const shown = item.shown;
        if (document.hidden || document.fullscreenElement || !shown || !holds(shown)) { conceal(item); return; }
        const bounds = visibleMedia(item.owner, item.owner.getBoundingClientRect());
        const actual = host.getBoundingClientRect();
        if (!(actual.width > 0 && actual.height > 0 && fitsCorner(actual, bounds, -2) && clear(actual, shown.video))) {
          inl.watch = true; conceal(item); return;
        }
        expose(item, bounds);
      });
      return true;
    }

    // The one bounded refresh (every 250 ms, only while a control is visible or a player waits behind a layer): a changed or moved player is dropped,
    // and the pointer's place is judged again, so a layer that appears, goes or changes visibility under a stationary pointer is noticed. The control
    // the keyboard is on is never taken away by the pointer
    function follow() {
      const item = inl.active;
      if (!item) return;
      if (document.hidden || document.fullscreenElement || !item.shown || !holds(item.shown)) { conceal(item); return; }
      if (!place(item)) { inl.watch = true; conceal(item); return; }
      if (item.proofFrame == null) expose(item, item.bounds);
    }

    function tick() {
      if (inl.active?.proofFrame != null) return;
      if (inl.active?.focused) follow();
      else evaluate();
    }

    // A scroll or resize places the visible control again, at most once per frame, and only while one is visible or a player waits behind a layer
    function onViewport() {
      if ((!inl.active && !inl.watch) || inl.frame || inl.active?.proofFrame != null) return;
      const run = () => { inl.frame = null; if(inl.active)follow();else if(inl.watch)evaluate(); };
      inl.frame = typeof requestAnimationFrame === 'function' ? requestAnimationFrame(run) : setTimeout(run, 16);
    }

    // Show the control of one player (hover or focus); at most one control is visible
    function reveal(item) {
      if (document.fullscreenElement) { conceal(item); return; }
      const player = playerOf(item.owner);
      if (!player) { drop(item); return; }
      // A selection generation is the player with the source and poster it shows now. A changed one (the same node recycled to another clip) is a
      // request of its own: fresh throttle and duplicate key. The same one, however often the control is hidden and shown, keeps both
      const evidence = evidenceOf(player.video);
      const fresh = !(item.gen && item.gen.video === player.video && sameEvidence(item.gen.evidence, evidence));
      if (fresh) item.corner = undefined;
      const placed = place(item, player.video);
      if (inl.active && inl.active !== item) conceal(inl.active);
      if (!placed) { inl.watch = true; conceal(item); return; }
      if (fresh) {
        resetRequest(item, [item.btn, item.cloud?.button]);
        item.gen = { video: player.video, evidence };
        item.id = randomHex(8);
        item.busyAt = 0;
      }
      const changed=!(item.shown && item.shown.video === player.video && holds(item.shown));
      if (changed) {
        saveState(item.btn);
        item.shown = { video: player.video, owner: item.owner, evidence, href: window.location.href };
      }
      inl.active = item;
      if (changed) item.refreshStatus = true;
      if (item.proofFrame == null) expose(item, item.bounds);
      if (!inl.poll) inl.poll = setInterval(tick, RG.POLL_MS);
      return true;
    }

    function mount(owner) {
      let item = inl.items.get(owner);
      if (item) return item;
      if (inl.items.size >= RG.MAX_ITEMS || !randomHex(1)) return null;
      const host = document.createElement('div');
      host.setAttribute('data-image-saver-inline', 'redgifs');
      for (const [k, v] of [['position', 'absolute'], ['z-index', String(RG.Z)], ['margin', '0'], ['padding', '0'], ['opacity', '0'], ['pointer-events', 'none']]) host.style.setProperty(k, v);
      const {w, h} = controlSize(RG);
      const placement = {width:w,height:h,left:0,top:0};
      for (const [key,value] of Object.entries(placement)) host.style.setProperty(key, value+'px');
      const root = typeof host.attachShadow === 'function' ? host.attachShadow({ mode: 'closed' }) : host;
      item = { owner, host, placement, btn: null, id: randomHex(8), shown: null, focused: false, busyAt: 0, busyTimer: null };
      // the same download icon and single-button look as the other inline controls, as a 32 px round button
      const { btn, icon } = makeButton((e) => onClick(item, e), (e) => onButtonKey(item, e), false);
      item.btn = btn;
      btn.setAttribute('data-save-control','');
      isLabel(btn, 'aria-label', 'inline.saveClipAria', 'MediaLatch: Save this clip');
      btn.saveAction=btn.getAttribute('aria-label');
      btn.saveKey='inline.saveClipAria';
      item.refreshInlineStatus=()=>{
        clearTimeout(item.statusTimer);
        if(!globalThis.MediaLatchCopyKit?.inlineFeedback?.() || !item.shown || !holds(item.shown) || inl.pending.size>=RG.MAX_PENDING-1)return;
        const shown=item.shown,token=randomHex(16);
        if(!token)return;
        stash(inl.pending,token,{...shown,at:Date.now()},RG.TOKEN_TTL,RG.MAX_PENDING);
        statusTickets.set(btn,token);
        try{Promise.resolve(chrome.runtime.sendMessage({action:'REDGIFS_INLINE_SAVE',token,player:item.id,saveTarget:'local',inlineStatusOnly:true})).then(reply=>{
          if(item.shown!==shown || statusTickets.get(btn)!==token || !holds(shown))return;
          saveState(btn,reply?.inlineStatus);
          if(reply?.inlineStatus?.state==='saving')item.statusTimer=setTimeout(item.refreshInlineStatus,900);
        },()=>{}).finally(()=>inl.pending.delete(token));}catch(_){inl.pending.delete(token);}
      };
      if (!icon) isLabel(btn, 'textContent', 'inline.save', 'Save');
      // the shared dock draws the keyboard ring (:focus-visible); the control follows the focus
      root.addEventListener('focusin', () => {
        item.focused = true;
        if(item.shown){if(!holds(item.shown))conceal(item);}else reveal(item);
      });
      root.addEventListener('focusout', (e) => {
        if(root.contains?.(e.relatedTarget))return;
        item.focused = false;
        if (!inl.timer) inl.timer = setTimeout(hoverTimer, RG.HOVER_MS);
      });
      const { dock,local, cloud: cloudGroup, sep,post:postGroup,placeHint } = makeDock(root);
      item.placeHint = placeHint;
      const motionStyle=document.createElement('style');
      motionStyle.textContent=':host([data-motion="full"]){transition:var(--ml-redgifs-fade)}@media(prefers-reduced-motion:no-preference){:host(:not([data-motion])){transition:var(--ml-redgifs-fade)}}';
      root.appendChild(motionStyle);
      local.appendChild(btn);
      const post=makeButton(e=>onClick(item,e,'draft'),e=>{if(e.key==='Enter'||e.key===' ')onClick(item,e,'draft');},false,false);
      post.btn.innerHTML='<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true"><path d="m21 3-7 18-4-7-7-4 18-7Z"/><path d="m10 14 6-6"/></svg>';post.btn.hidden=!postingOn();postGroup.appendChild(post.btn);item.post=post.btn;
      isLabel(item.post,'data-tip','posting.prepare','Prepare post');isLabel(item.post,'aria-label','posting.inline','MediaLatch: Prepare a post');

      // Cloud joins the same dock after the separator; its arrival or departure changes the host width, so an active control is placed again
      item.cloud = globalThis.MediaLatchCopyKit?.cloudSave(btn, { flow: true, into: cloudGroup, save: (target, scope, e) => onClick(item, e, target),
        changed: (visible) => { dock.setAttribute('data-cloud',String(visible));setHidden(cloudGroup, !visible); setHidden(sep, !visible);setHidden(postGroup,!postingOn());if(item.post)item.post.hidden=!postingOn(); if (inl.active === item) {onViewport();item.refreshInlineStatus();} } });
      item.cloud?.button.setAttribute('data-save-control','');
      owner.appendChild(host);
      inl.items.set(owner, item);
      return item;
    }

    // Every eligible player has its control; a recycled, removed or no longer eligible player loses it
    function scan() {
      inl.scanTimer = null;
      try {
        if (!allowed()) return;
        for (const [owner, item] of Array.from(inl.items)) if (!connected(owner) || !playerOf(owner)) drop(item);
        for (const owner of Array.from(document.querySelectorAll('.Player')).slice(0, RG.MAX_ITEMS)) if (playerOf(owner)) mount(owner);
        // a page change under a resting pointer (a layer opening or closing, a recycled player) is judged against the pointer's last place
        if (inl.moved && (!inl.active || !inl.active.focused)) evaluate();
      } catch (_) {}
    }

    const scheduleScan = () => { if (!inl.scanTimer) inl.scanTimer = setTimeout(scan, RG.SCAN_MS); };

    function evaluate() {
      try {
        if (document.hidden || !allowed() || typeof document.elementsFromPoint !== 'function') {
          inl.watch = false;
          if (inl.active && !inl.active.focused) conceal(inl.active);
          return;
        }
        const at = playerAt(inl.x, inl.y);
        const item = at.player ? mount(at.player.owner) : null;
        inl.watch = at.occluded; // a player behind a layer is watched until the layer goes
        if (inl.active && inl.active.focused && inl.active !== item) return; // the control the keyboard is on stays
        if (item) reveal(item);
        else if (inl.active && !inl.active.focused) conceal(inl.active);
        if (inl.watch && !inl.poll) inl.poll = setInterval(tick, RG.POLL_MS);
      } catch (_) {
        inl.watch = false;
        if (inl.active && !inl.active.focused) conceal(inl.active);
      } finally {
        settle(); // every exit: early returns and exceptions included
      }
    }

    function hoverTimer() {
      inl.timer = null;
      evaluate();
    }

    function onMove(e) {
      if (!e || (e.pointerType && e.pointerType !== 'mouse') || !allowed()) return;
      inl.x = e.clientX;
      inl.y = e.clientY;
      inl.moved = true;
      if (!inl.timer) inl.timer = setTimeout(hoverTimer, RG.HOVER_MS);
    }

    // Escape hides the control and leaves it: the focus is released in place, so the next Tab continues from there
    function onButtonKey(item, e) {
      if (!e || e.key !== 'Escape') return;
      if (typeof e.preventDefault === 'function') e.preventDefault();
      conceal(item);
      if (typeof item.btn.blur === 'function') item.btn.blur();
    }

    function onClick(item, e, saveTarget='local') {
      if (e) {
        if (typeof e.stopPropagation === 'function') e.stopPropagation();
        if (typeof e.preventDefault === 'function') e.preventDefault();
      }
      // only a genuine mouse or keyboard activation of the control; a click the page dispatches sends nothing
      if (!e || e.isTrusted !== true) { DBG.log('redgifs.inline', 'click', 'refused', 'NOT_TRUSTED'); return; }
      if (item.proofFrame != null) return;
      const cid = DBG.cid();
      const s = item.shown;
      if (!s || !holds(s)) {
        DBG.log('redgifs.inline', 'click', 'refused', s ? 'OWNER_NOT_HELD' : 'NO_CONTROL', null, { cid });
        // This refused click never saves a replacement player; re-prove it only for recovery feedback.
        if (reveal(item)) requestStatus(item, [item.btn], 'inline.selectionChanged');
        else conceal(item);
        return;
      }
      // a repeated activation of the SAME player inside the gap is one request; another player is a request of its own
      const now = Date.now();
      if (item.saveTarget===saveTarget && now - item.busyAt < RG.CLICK_GAP) { DBG.log('redgifs.inline', 'click', 'skipped', 'BUSY', null, { cid }); return; }
      const token = randomHex(16);
      if (!token) { DBG.log('redgifs.inline', 'click', 'failed', 'NO_RANDOM', null, { cid }); return; }
      DBG.log('redgifs.inline', 'click', 'start', undefined, null, { cid });
      item.busyAt = now;item.saveTarget=saveTarget;
      stash(inl.pending, token, { video: s.video, owner: s.owner, evidence: s.evidence, href: s.href, at: now, cid, account: accountSnapshot(s.video) }, RG.TOKEN_TTL, RG.MAX_PENDING);
      resetRequest(item, [item.btn, item.cloud?.button]);
      dispatch('redgifs.inline', { action: 'REDGIFS_INLINE_SAVE', token, player: item.id, saveTarget }, token, inl.pending, item, [saveTarget === 'draft'?item.post:saveTarget === 'local' ? item.btn : item.cloud?.button || item.btn]);
    }

    function suspend() {
      if (inl.active) conceal(inl.active);
      inl.pending.clear();
      for (const k of ['timer', 'scanTimer']) if (inl[k]) { clearTimeout(inl[k]); inl[k] = null; }
      inl.watch = false;
      settle();
    }

    function teardown() {
      suspend();
      for (const item of Array.from(inl.items.values())) {
        if (item.busyTimer) { clearTimeout(item.busyTimer); item.busyTimer = null; }
        drop(item);
      }
      if (inl.observer) { try { inl.observer.disconnect(); } catch (_) {} inl.observer = null; }
    }

    // Own site, top document only: nothing at all is registered on a Reddit document or an embedded player
    try {
      if (allowed() && typeof window.addEventListener === 'function') {
        on(window, 'pointermove', onMove, { capture: true, passive: true });
        on(window, 'scroll', onViewport, { capture: true, passive: true }); // capture: a scroller inside the page counts too
        on(window, 'resize', onViewport, { passive: true });
        if (typeof document.addEventListener === 'function') on(document, 'fullscreenchange', () => { if (inl.active) conceal(inl.active); }, true);
        if (typeof MutationObserver === 'function' && typeof document !== 'undefined' && document.documentElement) {
          inl.observer = new MutationObserver(scheduleScan);
          inl.observer.observe(document.documentElement, { childList: true, subtree: true });
        }
        scheduleScan();
      }
    } catch (_) {}
    function resume() {
      if (document.hidden || !allowed()) return;
      // BFCache may retain keyboard focus without another focus event. Re-prove the live player before revealing it.
      for (const item of Array.from(inl.items.values())) if (item.focused) { reveal(item); break; }
      scan();
    }
    const ctl = { st: {}, suspend, resume, teardown, state: inl };
    controls.push(ctl);
    return ctl;
  }
  return redgifsHandler;
  };
})();
