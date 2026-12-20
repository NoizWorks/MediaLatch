(() => {
  globalThis.__medialatchInlineSites.pixiv = core => {
  const { BOTTOM_LEFT, DBG, K, albumPlan, cloudOn, controlSize, cornerHits, createControl, isLabel, mediaCorner, mediaHit, postingOn, preferredCorners, visibleMedia } = core;


  // ---- Pixiv (https://www.pixiv.net/*): the artwork images ----
  // "Save this" (exactly the selected page, a proven page index included) on every artwork image, preview card or opened artwork; "Save all (N)" only when the card or the opened artwork
  // itself shows the artwork's page count (2..100). One host sits at the bottom-left of the image's visible part. A page count shown in the DOM only labels the
  // button: the worker checks the artwork's real list against it and reads the declared originals (never here).
  function pixivHandler() {
    const PX = { ...K, SETTLE_MS: 150, TOL: 1, Z: 2147483000, SCOPE_DEPTH: 6, SCAN_IMGS: 60, SCAN_NODES: 80 };
    const css = `
      :host{--ml-inline-surface:#2a2b2e;--ml-inline-edge:rgba(255,255,255,.22)}
      .copy{left:calc(100% + 4px);right:auto;top:auto;bottom:0}
      :is(.dock,.post){background:var(--ml-inline-surface)}
      :host([data-pixiv-tight]){--ml-inline-square:28px}
      :host([data-pixiv-tight]) .controls{align-items:flex-end;gap:4px}
      :host([data-pixiv-tight]) :is(.dock,.post){box-shadow:inset 0 0 0 1px var(--ml-inline-edge)}
      :host([data-pixiv-tight]) .post{flex-basis:var(--ml-inline-square);height:var(--ml-inline-square)}
      :host([data-pixiv-tight]) :is(.copy,.copy>button){width:var(--ml-inline-square);height:var(--ml-inline-square)}
      @media(forced-colors:active){:host{--ml-inline-surface:ButtonFace;--ml-inline-edge:ButtonText}}
    `;
    const ASSET = /\/(\d{1,12})_p(\d{1,3})_(?:master|square|custom)\d+\.[a-z0-9]+$/i;
    const ARTWORK = /^\/(?:[a-z]{2}\/)?artworks\/(\d{1,12})\/?$/;
    DBG.log('pixiv', 'init', 'info');

    // ---- what an image is: an artwork asset and its owner ----
    function assetOf(img) {
      try {
        const src = img.currentSrc || img.src || '';
        const u = new URL(src);
        if (u.protocol !== 'https:' || u.hostname !== 'i.pximg.net' || u.username || u.password || u.port) return null;
        const m = ASSET.exec(u.pathname);
        return m ? { src, id: m[1], index: Number(m[2]) } : null; // avatars, banners, emoji and everything else are not artwork pages
      } catch (_) { return null; }
    }

    function artworkOf(href) {
      try {
        const u = new URL(href, location.href);
        return u.protocol === 'https:' && u.hostname === 'www.pixiv.net' && !u.username && !u.password && !u.port ? (ARTWORK.exec(u.pathname) || [])[1] || '' : '';
      } catch (_) { return ''; }
    }

    // The original file the opened artwork's own image links to; any other link around an image is not that artwork's.
    function ownOriginalLink(href, id) {
      try {
        const u = new URL(href, location.href);
        return u.protocol === 'https:' && u.hostname === 'i.pximg.net' && new RegExp('/' + id + '_p\\d{1,3}\\.[a-z0-9]+$', 'i').test(u.pathname);
      } catch (_) { return false; }
    }

    // { layout, asset, anchor, link }: a card whose own link names the asset's artwork, or the opened artwork (page URL = asset's artwork). Everything else (another
    // artwork's card, a profile link, a recommended card whose link and asset disagree, a player or canvas) is not an owner and gets no control.
    function ownerOf(img) {
      if (!img || img.tagName !== 'IMG') return null;
      const asset = assetOf(img);
      if (!asset) return null;
      const anchor = typeof img.closest === 'function' ? img.closest('a[href]') : null;
      const wrap = anchor || img.parentElement;
      if (wrap && typeof wrap.querySelector === 'function' && wrap.querySelector('canvas, video')) return null;
      const linked = anchor ? artworkOf(anchor.getAttribute('href')) : '';
      if (linked) return linked === asset.id ? { layout: 'preview', asset, anchor, link: new URL(anchor.getAttribute('href'), location.href).href } : null;
      if (artworkOf(location.href) !== asset.id) return null;
      if (anchor && !ownOriginalLink(anchor.getAttribute('href'), asset.id)) return null;
      return { layout: 'opened', asset, anchor, link: '' };
    }

    // The largest ancestor that shows only this artwork (no other artwork's asset or link): where its own page-count evidence can be.
    function scopeOf(img, id) {
      let best = null;
      for (let p = img.parentElement, depth = 0; p && depth < PX.SCOPE_DEPTH; p = p.parentElement, depth++) {
        const imgs = p.querySelectorAll('img');
        if (imgs.length > PX.SCAN_IMGS) break;
        for (const i of imgs) { const a = assetOf(i); if (a && a.id !== id) return best; }
        for (const a of p.querySelectorAll('a[href]')) { const other = artworkOf(a.getAttribute('href')); if (other && other !== id) return best; }
        best = p;
        if (p === document.body) break;
      }
      return best;
    }

    // A preview count must be an overlay on this thumbnail, never its title or author. The opened artwork's k/N counter can sit beside another page of that artwork.
    // The label only offers the action; the worker still verifies the complete declared list before admitting it.
    function countOf(scope, snap) {
      try {
        if (!scope) return 0;
        const preview = snap.layout === 'preview', img = snap.elRef.deref();
        const box = preview && img ? img.getBoundingClientRect() : null;
        if (preview && !box) return 0;
        const found = new Set();
        for (const el of Array.from(scope.querySelectorAll('span, div')).slice(0, PX.SCAN_NODES)) {
          if (el.children.length > 1) continue;
          const m = (preview ? /^([1-9]\d{0,2})$/ : /^(\d{1,3})\s*\/\s*(\d{1,3})$/).exec(String(el.textContent || '').trim());
          if (!m) continue;
          if (preview) {
            // Also reject a numeric wrapper around a profile link, not only the text node inside that link.
            if ([el.closest('a[href]'), el.querySelector('a[href]')].some((a) => a && artworkOf(a.getAttribute('href')) !== snap.id)) continue;
            const r = el.getBoundingClientRect();
            if (!(r.width > 0 && r.height > 0 && r.left >= box.left - PX.TOL && r.top >= box.top - PX.TOL && r.right <= box.right + PX.TOL && r.bottom <= box.bottom + PX.TOL)) continue;
          }
          found.add(Number(m[preview ? 1 : 2]));
        }
        const n = found.size === 1 ? [...found][0] : 0;
        return n >= 2 && n <= PX.BATCH_MAX ? n : 0;
      } catch (_) { return 0; }
    }

    // The cheap part: which image, which link, which artwork, page and asset (no DOM scan).
    function identityOf(img) {
      if (img?.tagName === 'CANVAS') {
        const id = artworkOf(location.href), figure = img.closest('main figure');
        if (!id || !figure || !img.width || !img.height ||
            figure.querySelector('canvas') !== img || figure.querySelectorAll('canvas').length !== 1 ||
            img.parentElement?.parentElement?.parentElement !== figure ||
            img.parentElement.parentElement.getAttribute('role') !== 'presentation' ||
            !Array.from(img.parentElement.children).some(child => child.tagName === 'BUTTON')) return null;
        return {elRef:new WeakRef(img),layout:'ugoira',kind:'ugoira',id,scopeRef:new WeakRef(figure),count:0};
      }
      const o = ownerOf(img);
      if (!o || typeof img.getBoundingClientRect !== 'function') return null;
      return { elRef: new WeakRef(img), anchorRef: o.anchor ? new WeakRef(o.anchor) : null, layout: o.layout, id: o.asset.id, index: o.asset.index, src: o.asset.src, link: o.link };
    }

    // The whole snapshot: the identity, the artwork's own scope and the page count its label shows (one bounded scan).
    function snapshot(img) {
      const snap = identityOf(img);
      if (!snap || snap.layout === 'ugoira') return snap;
      const scope = scopeOf(img, snap.id);
      snap.scopeRef = scope ? new WeakRef(scope) : null;
      snap.count = countOf(scope, snap);
      return snap;
    }

    // Is this still the same image, in the same place, for the same artwork and asset?
    function same(a, b) {
      return Boolean(a && b) && a.elRef.deref() === b.elRef.deref() && (a.anchorRef ? a.anchorRef.deref() : null) === (b.anchorRef ? b.anchorRef.deref() : null) &&
        a.layout === b.layout && a.id === b.id && a.index === b.index && a.src === b.src && a.link === b.link &&
        (a.layout !== 'ugoira' || a.scopeRef.deref() === b.scopeRef.deref());
    }

    function holds(snap) {
      try {
        const img = snap.elRef.deref();
        if (!img || img.isConnected === false) return false;
        return same(snap, identityOf(img));
      } catch (_) { return false; }
    }

    // ---- placement: a corner of the image, including the Copy button to the right ----
    function placeOf(img, r, w, h, snap, tight = false) {
      try {
        const vis = visibleMedia(img,r);
        const copySize = tight ? 28 : PX.SIZE, copyRoom = copySize + 8;
        if (vis.right-vis.left < PX.MIN_W || vis.bottom-vis.top < PX.MIN_H) return null;
        if (tight && (r.width >= 215 || r.height < 96)) return null;
        const card = snap.scopeRef?.deref() || img.closest('a[href]') || img.parentElement;
        const owned = hit=>ctl.own(hit) || hit===img || card?.contains?.(hit);
        const d = PX.CORNER;
        if (document.elementFromPoint && [[vis.left+d,vis.top+d],[vis.right-d,vis.top+d],[vis.right-d,vis.bottom-d]]
          .some(([x,y])=>!owned(document.elementFromPoint(x,y)))) return null;
        const box = mediaCorner(r,vis,w+copyRoom,h,PX.INSET,preferredCorners(BOTTOM_LEFT,ctl,img),box=>{
          const dock={...box,right:box.left+w};
          const copy={...box,left:dock.right+4,right:dock.right+4+copySize,top:box.bottom-copySize};
          if (snap.layout === 'preview' && r.width < 215 && r.height >= 96 && copy.right > r.right - 48 && copy.bottom > r.bottom - 48) return false;
          if (snap.layout === 'preview' && snap.count && [dock,copy].some(b=>b.right>r.right-40 && b.top<r.top+28)) return false;
          const clear=hit=>mediaHit(hit,img,card,ctl.own);
          return cornerHits(dock,clear) && cornerHits(copy,clear);
        });
        if (!box) return null;
        const left=Math.round(box.left),top=Math.round(box.top);
        return {vis,left,top,w,h,tight,corner:box.corner,sig:[left,top,w,h].join(',')};
      } catch (_) { return null; }
    }

    // The placement the user actually sees is the host's own rectangle. The image must still call for exactly that place (the same corner of its visible part, the same size):
    // the current plan must still agree with the measured control position, including after reflow or a lazy sibling resizing.
    function shownAt() {
      const h = ctl.st.host;
      if (!h || h.isConnected === false || typeof h.getBoundingClientRect !== 'function') return null;
      const r = h.getBoundingClientRect();
      return { left: Math.round(r.left), top: Math.round(r.top), w: Math.round(r.width), h: Math.round(r.height) };
    }
    function atPlace(img, snap, shown) {
      const lay = shown && img ? plan(img, snap)?.lay : null;
      return Boolean(lay) && lay.w === shown.w && lay.h === shown.h && Math.abs(lay.left - shown.left) <= PX.TOL && Math.abs(lay.top - shown.top) <= PX.TOL;
    }

    // The control this image gets: a count shows the wide dock when the visible part can hold it, else the dense one; one button (plus Cloud) otherwise. Nothing when even that does not fit.
    function plan(img, snap) {
      const rect = img.getBoundingClientRect();
      if (snap.count >= 2) {
        const preview = snap.layout === 'preview', draft = postingOn();
        if (preview && draft) {
          const lay = placeOf(img, rect, 92, cloudOn() ? 56 : 28, snap, true);
          if (lay) return {n:snap.count,compact:true,stack:true,lay};
        }
        const normal = albumPlan(PX, snap.count, (w, h) => placeOf(img, rect, w, h, snap));
        if (normal || !preview || draft) return normal;
        const lay = placeOf(img, rect, 60, cloudOn() ? 56 : 28, snap, true);
        return lay ? {n:snap.count,compact:true,stack:true,lay} : null;
      }
      const { w, h } = controlSize(PX,false,false,snap.layout === 'ugoira');
      const lay = placeOf(img, rect, w, h, snap);
      return lay ? { n: 0, compact: false, lay } : null;
    }

    function imageWithin(node) {
      if (!node) return null;
      if (node.tagName === 'IMG') return node;
      if (typeof node.querySelectorAll !== 'function') return null;
      const imgs = Array.from(node.querySelectorAll('img')).filter((i) => assetOf(i));
      return imgs.length === 1 ? imgs[0] : null;
    }

    // The background asks this document to prove the snapshot a second time, for the very action the token was minted for. One shot, whatever the answer.
    function answerOwner(token, mode) {
      const entry = typeof token === 'string' ? ctl.pending.get(token) : null;
      ctl.pending.delete(token);
      if (!entry || Date.now() - entry.at > PX.TOKEN_TTL) return { ok: false, reason: 'NO_TOKEN' };
      if (entry.mode !== mode) return { ok: false, reason: 'MODE_MISMATCH' };
      if (location.href !== entry.href) return { ok: false, reason: 'STALE_OWNER' };
      if (!holds(entry.snap)) return { ok: false, reason: 'STALE_OWNER' };
      const s = entry.snap;
      // and the image still is where the control the user clicked was shown (a move between the click and the proof is a stale owner)
      if (!atPlace(s.elRef.deref(), s, entry.place)) return { ok: false, reason: 'STALE_OWNER' };
      return { ok: true, media: s.layout === 'ugoira' ? {mode,pageUrl:entry.href,id:s.id}
        : {mode,pageUrl:entry.href,src:s.src,link:s.link,count:mode === 'all' ? s.count : 0} };
    }

    const ctl = createControl((c) => ({
      name: 'pixiv', K: PX, fixed: true, align: 'flex-start', modes: ['one', 'all'], hideOn: [], rearmOn: ['scroll', 'wheel', 'resize', 'popstate'],
      css, formats: snap => snap.layout === 'ugoira',
      stylePlacement(st, lay) {
        st.host.toggleAttribute('data-pixiv-tight', Boolean(lay.tight));
        if (st.snap.layout !== 'ugoira') return;
        st.lblOne.textContent = st.lblOne.saveText = 'ZIP';
        for (const [button,key,fallback] of [[st.btn,'inline.ugoiraSaveZip','Save original animation (ZIP)'],[st.gif,'inline.ugoiraSaveGif','Save animation as GIF']]) {
          isLabel(button,'aria-label',key,fallback);
          isLabel(button,'data-tip',key,fallback);
          button.saveKey = key;
          button.saveAction = button.getAttribute('aria-label');
        }
      },
      candidate(stack) {
        for (const el of stack.slice(0, PX.MAX_STACK)) {
          if (!el || c.own(el)) continue;
          if (el.tagName === 'CANVAS' && identityOf(el)) return {el,kind:'ugoira'};
          if (el.tagName === 'IMG') return { el, kind: 'image' }; // the topmost image decides: an avatar or an icon over the artwork gets no control
        }
        return null;
      },
      snapshot, holds, plan,
      stale: (p, snap) => p.n !== snap.count,
      watch(observer, img, snap) {
        // Scoped to the shown image, its link and its parent: a source that changes, a link that changes, the image being removed or replaced.
        observer.observe(img, { attributes: true, attributeFilter: ['src', 'srcset', 'style', 'class'] });
        if (img.parentNode) observer.observe(img.parentNode, { childList: true });
        const a = snap.anchorRef && snap.anchorRef.deref();
        if (a) observer.observe(a, { attributes: true, attributeFilter: ['href'] });
        if (snap.layout === 'ugoira') observer.observe(snap.scopeRef.deref(),{childList:true,subtree:true});
      },
      focusTarget(t) {
        if (typeof t.closest !== 'function') return null;
        const canvas = t.closest('main figure')?.querySelector('canvas');
        if (canvas && (canvas === t || canvas.parentElement.contains(t)) && identityOf(canvas)) return {el:canvas,kind:'ugoira'};
        const img = imageWithin(t.tagName === 'A' ? t : (t.closest('a[href]') || t));
        return img ? { el: img, kind: 'image' } : null;
      },
      showDetail: (img, snap, p) => ({ layout: snap.layout, count: p.n, compact: Boolean(p.compact), artwork: snap.id, index: snap.index }),
      prepare(which, shown, cid) {
        const mode = shown?.layout === 'ugoira' ? 'ugoira' : which;
        const img = shown && shown.elRef.deref();
        const fresh = img ? snapshot(img) : null;
        const at = shownAt();
        const gate = !shown ? 'NO_CONTROL' : !img ? 'TARGET_GONE' : !fresh ? 'NO_SNAPSHOT' : (which === 'all' && (c.st.count < 2 || fresh.count !== c.st.count)) ? 'NOT_A_BATCH'
          : !same(fresh, shown) ? 'TARGET_CHANGED' : !atPlace(img, fresh, at) ? 'LAYOUT_LOST' : '';
        if (gate) return { gate, detail: { which: mode } };
        return {
          key: `${mode}|${fresh.id}|${mode === 'all' ? fresh.count : fresh.index ?? 0}`,
          store: 'pending',
          entry: { mode, snap: fresh, href: location.href, cid, place: at },
          action: mode === 'ugoira' ? 'PIXIV_INLINE_UGOIRA' : mode === 'all' ? 'PIXIV_INLINE_SAVE_ALL' : 'PIXIV_INLINE_SAVE',
          start: () => ({ which: mode, layout: fresh.layout, artwork: fresh.id, index: fresh.index, count: mode === 'all' ? fresh.count : undefined })
        };
      },
      proof: { PIXIV_INLINE_OWNER: { phase: 'proof', run: (m) => answerOwner(m.token, m.mode), detail: (m, a) => ({ mode: m.mode, count: a && a.media && a.media.count || undefined }) } }
    }));
    return ctl;
  }
  return pixivHandler;
  };
})();
