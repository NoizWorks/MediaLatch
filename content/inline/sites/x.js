(() => {
  globalThis.__medialatchInlineSites.x = core => {
  const { K, TOP_RIGHT, clipsOf, controlSize, cornerHits, createControl, formatChoice, hashOf, here, mediaCorner, mediaHit, on, preferredCorners, sameChain, watchOwner } = core;


  // ---- X (https://x.com/*, https://twitter.com/*): the media of a post ----
  // One closed shadow host follows the selected media's visible tile and shares the context-menu descriptor builder.
  function xHandler(x) {
    const XI = { ...K, Z: 1, DEPTH: 40, ENUM_NODES: 400, ALBUM_MIN_HEIGHT: K.SIZE };
    const VIDEO_MIN = 100, FRAME_TOL = 8, VIDEO_Z = '2147483647';
    const PLAYER = '[data-testid="videoPlayer"], [data-testid="videoComponent"]';
    const { ownerOf, imageKind, idOf, snapshot, holds, promoted, findMedia, scope } = x;
    const scrollingCarousels = new WeakSet();
    function scrollCarousel(node) {
      if (node?.getAttribute?.('data-testid') === 'ScrollSnap-List') return true;
      if (!(node?.scrollWidth > node?.clientWidth + XI.TOL)) return false;
      const css = window.getComputedStyle(node);
      return /^(?:x|inline|both)(?:\s|$)/.test(css.scrollSnapType) && /^(?:auto|scroll|overlay)$/.test(css.overflowX);
    }
    function carouselOf(el, owner) {
      let depth = 0;
      for (let node = el?.parentElement; node && node !== owner && depth < XI.DEPTH; node = node.parentElement, depth++) {
        if (scrollCarousel(node)) return node;
      }
      return null;
    }
    const kindOf = (el) => (el.tagName === 'VIDEO' ? 'video' : imageKind(el.currentSrc || el.src));
    const matchesFrame = (a, b) => ['left', 'top', 'right', 'bottom'].every(edge => Math.abs(a[edge] - b[edge]) <= FRAME_TOL);
    const positionsHost = css => css.position !== 'static' ||
      [css.transform, css.translate, css.rotate, css.scale, css.filter, css.backdropFilter, css.perspective].some(value => value && value !== 'none') ||
      /\b(layout|paint|strict|content)\b/.test(css.contain);

    function videoCornerHits({ left, top, right, bottom }, accepts) {
      return [[left+2,top+2],[right-2,top+2],[left+2,bottom-2],[right-2,bottom-2],[(left+right)/2,(top+bottom)/2]]
        .every(([x, y]) => accepts(document.elementsFromPoint(x, y).find(hit => !ctl.own(hit))));
    }

    function usableVideo(el) {
      if (el.tagName !== 'VIDEO') return false;
      if (el.closest(PLAYER)) return true;
      const r = el.getBoundingClientRect();
      return r.width >= VIDEO_MIN && r.height >= VIDEO_MIN && window.getComputedStyle(el).visibility !== 'hidden';
    }
    const shiftsSlide = property => property === 'transform' || property === 'translate';
    let movingSlide = null;

    function slideInMotion(owner) {
      if (movingSlide?.owner !== owner) return false;
      const { track } = movingSlide;
      if (track.isConnected && track.getAnimations?.().some(animation =>
        shiftsSlide(animation.transitionProperty) && animation.playState !== 'finished' && animation.playState !== 'idle')) return true;
      movingSlide = null;
      return false;
    }

    function sameOwner(a, b) {
      return a.ownerRef.deref() === b.ownerRef.deref() && a.articleRef.deref() === b.articleRef.deref() && a.isQuote === b.isQuote && a.id === b.id;
    }

    function same(a, b) {
      return a.elRef.deref() === b.elRef.deref() && sameOwner(a, b) && a.tag === b.tag && a.src === b.src && a.kind === b.kind && sameChain(a, b);
    }

    function isPlayerPoster(poster, video, owner) {
      const kind = kindOf(poster);
      if ((kind !== 'video-poster' && kind !== 'gif-poster') || ownerOf(poster)?.owner !== owner) return false;
      const key = slotKey(video);
      if (key) return slotKey(poster) === key;
      const player = video.closest(PLAYER);
      return player ? poster.closest(PLAYER) === player : matchesFrame(poster.getBoundingClientRect(), video.getBoundingClientRect());
    }

    // A hit layer can cover both an X video and its poster, which count as one player.
    function mediaWithin(node, point = null) {
      if (!node) return null;
      if (node.tagName === 'VIDEO') return usableVideo(node) ? node : null;
      if (node.tagName === 'IMG') return node;
      if (typeof node.querySelectorAll !== 'function') return null;
      const nodes = Array.from(node.querySelectorAll('video, img'));
      if (point && nodes.length > XI.ENUM_NODES) return null;
      const list = nodes.filter(m => {
        if (m.tagName === 'VIDEO' && !usableVideo(m)) return false;
        if (!point) return Boolean(kindOf(m));
        if (typeof m.getBoundingClientRect !== 'function') return false;
        const r = m.getBoundingClientRect();
        return r.width > 0 && r.height > 0 && point.x >= r.left && point.x <= r.right && point.y >= r.top && point.y <= r.bottom;
      });
      if (list.length === 1) return kindOf(list[0]) ? list[0] : null;
      const videos = list.filter(m => m.tagName === 'VIDEO');
      if (videos.length !== 1) return null;
      const [video] = videos;
      const owner = ownerOf(video)?.owner;
      return owner && list.every(m => m === video || isPlayerPoster(m, video, owner)) ? video : null;
    }

    const holdsSelection = snap => holds(snap) && (snap.tag === 'VIDEO' || snap.kind === 'photo' || !playerForPoster(snap.elRef.deref()));

    function playerForPoster(poster, point) {
      const owner = ownerOf(poster)?.owner;
      if (!owner) return null;
      const bounds = poster.getBoundingClientRect();
      let depth = 0;
      for (let frame = poster.parentElement; frame && frame !== owner && depth < XI.DEPTH; frame = frame.parentElement, depth++) {
        if (!frame.matches(PLAYER) && !matchesFrame(frame.getBoundingClientRect(), bounds)) continue;
        const video = mediaWithin(frame, point);
        if (video?.tagName === 'VIDEO' && isPlayerPoster(poster, video, owner)) return video;
      }
      return null;
    }

    function refreshVideo(el, before) {
      if (!el || before.kind === 'photo') return null;
      const current = el.tagName === 'VIDEO' && snapshot(el, 'video');
      if (current && sameOwner(current, before) && sameChain(current, before)) return current;

      // Hydration can swap the poster or the video node. Match the surviving player and the same media slot.
      const key = slotKey(el);
      if (!before.id) return null;
      const owner = before.ownerRef.deref();
      for (const ref of before.chain) {
        const frame = ref.deref();
        if (frame === owner) break;
        const target = frame?.isConnected && mediaWithin(frame);
        if (target?.tagName !== 'VIDEO' || (key ? slotKey(target) !== key : frame !== ctl.st.mount)) continue;
        const fresh = snapshot(target, 'video');
        if (fresh && sameOwner(fresh, before)) return fresh;
      }
      return null;
    }

    function candidate(stack, point = { x: ctl.st.x, y: ctl.st.y }) {
      const top = stack.slice(0, XI.MAX_STACK);
      for (const el of top) {
        if (!el || ctl.own(el)) continue;
        if (usableVideo(el)) return { el, kind: 'video' };
        if (el.tagName === 'IMG') {
          const kind = imageKind(el.currentSrc || el.src);
          if (!kind) return null; // the topmost image is an avatar, emoji or card: no button for the media behind it
          if (kind === 'photo') return { el, kind };
          // a poster over its own player: the player is the selected media
          const player = playerForPoster(el, point);
          return player ? { el: player, kind: 'video' } : { el, kind };
        }
      }
      for (const node of top) {
        if (!node || node === document.body || node === document.documentElement || ctl.own(node)) continue;
        if (!node.closest?.(scope)) return null;
        const el = mediaWithin(node, point);
        if (el) return { el, kind: kindOf(el) };
      }
      return null;
    }

    // ---- placement: the visible part of the selected media and a container that clips and moves the control with it ----
    // { vis, host, left, top, sig } or null when no safe place can be proven. `w`/`h` are the control's size.
    function layout(el, owner, w, h, compact = false) {
      try {
        if (!el || !owner || slideInMotion(owner) || typeof el.getBoundingClientRect !== 'function' || typeof window.getComputedStyle !== 'function') return null;
        const carousel = carouselOf(el, owner);
        if (scrollingCarousels.has(carousel)) return null;
        const r = el.getBoundingClientRect();
        const video = el.tagName === 'VIDEO';
        const tile = el.closest?.('[data-testid="tweetPhoto"]');
        let L = r.left, T = r.top, Rt = r.right, B = r.bottom;
        const clip = (b) => { L = Math.max(L, b.left); T = Math.max(T, b.top); Rt = Math.min(Rt, b.right); B = Math.min(B, b.bottom); };
        let tileBox = r;
        let frame = null, container = null, containerAt = -1, clipAt = -1, reached = false;
        let depth = 0, inSlot = video;
        for (let p = el.parentElement; p && depth < XI.DEPTH; p = p.parentElement, depth++) {
          const cs = window.getComputedStyle(p);
          if (!cs) return null;
          const bounds = p.getBoundingClientRect();
          if (p === carousel) inSlot = false;
          if (inSlot && p !== owner && matchesFrame(bounds, r)) frame = p;
          const positioned = video ? positionsHost(cs) : cs.position && cs.position !== 'static';
          if (positioned && (containerAt < 0 || p === frame)) { container = p; containerAt = depth; }
          if (p !== owner && (p === tile || clipsOf(cs))) {
            clip(bounds);
            if (clipAt < 0) clipAt = depth;
          }
          // CSS crops the image to the photo tile before the carousel clips neighbouring slides.
          if (p === tile || p === frame) tileBox = { left: L, top: T, right: Rt, bottom: B };
          if (p === owner) { reached = true; break; }
        }
        // A control inside a positioned ancestor is clipped by that ancestor and everything above it; a clipping ancestor below
        // the container would not clip it, so the nearest clipping ancestor must be the container itself or above it.
        if (!reached || (!video && (!container || (clipAt >= 0 && containerAt > clipAt)))) return null;
        if (frame && !container?.contains(frame)) {
          // A static frame uses the positioning context above it without changing the player's layout.
          container = frame;
          while (container && !positionsHost(window.getComputedStyle(container))) container = container.parentElement;
        }
        const clippedLeft = L, clippedRight = Rt;
        clip(owner.getBoundingClientRect());
        const vw = (typeof window.innerWidth === 'number' && window.innerWidth) || 0;
        const vh = (typeof window.innerHeight === 'number' && window.innerHeight) || 0;
        clip({ left: 0, top: 0, right: vw || Rt, bottom: vh || B });
        if (!(Rt - L >= Math.max(XI.MIN_W, w + 2 * XI.INSET)) || !(B - T >= Math.max(XI.MIN_H, h + 2 * XI.INSET))) return null;
        // Once the track is stationary, a horizontally clipped album tile can use its own visible corner.
        // A standalone player can be taller than the viewport. Its visible media corner still passes the same hit tests.
        if ((compact || kindOf(el)==='photo') && (T - tileBox.top > XI.TOL || tileBox.bottom - B > XI.TOL)) return null;
        if ((L - tileBox.left > XI.TOL || tileBox.right - Rt > XI.TOL) &&
            (!compact || !kindOf(el) || clipAt < 0 || L - clippedLeft > XI.TOL || clippedRight - Rt > XI.TOL)) return null;
        const vis = { left: L, top: T, right: Rt, bottom: B };
        if (covered(owner,vis)) return null;
        let occluded = false;
        const hits = video ? videoCornerHits : cornerHits;
        const box = mediaCorner(tileBox,vis,w,h,XI.INSET,preferredCorners(TOP_RIGHT,ctl,el),b=>
          !occluded && hits(b,hit=>{
            if (ctl.own(hit)) return true;
            if (!hit || !owner.contains(hit)) { occluded = true; return false; }
            return mediaHit(hit,el,owner,ctl.own,node=>x.nativeControl(node,el,frame || container || owner,tileBox));
          }));
        if (!box) return null;
        const cr = container?.getBoundingClientRect();
        // a scaled or rotated container: local pixels no longer equal viewport pixels
        if (container?.offsetWidth > 0 && Math.abs(cr.width - container.offsetWidth) > 2) return null;
        const left = Math.round(box.left - (cr?.left || 0) - (container?.clientLeft || 0) + (container ? container.scrollLeft || 0 : window.scrollX || 0));
        const top = Math.round(box.top - (cr?.top || 0) - (container?.clientTop || 0) + (container ? container.scrollTop || 0 : window.scrollY || 0));
        return { vis, host: frame || container || owner, left, top, w, h, corner:box.corner, sig: [Math.round(box.left),Math.round(box.top),w,h].join(',') };
      } catch (_) {
        return null;
      }
    }

    // Rounded media corners may hit the enclosing card backdrop; accepting it also requires owned control-area hits.
    function covered(owner, vis) {
      if (typeof document === 'undefined' || typeof document.elementFromPoint !== 'function') return false;
      const d = XI.CORNER;
      return [[vis.left+d,vis.top+d],[vis.right-d,vis.top+d],[vis.left+d,vis.bottom-d],[vis.right-d,vis.bottom-d]]
        .some(([x,y])=>{const hit=document.elementFromPoint(x,y);return !hit || !(ctl.own(hit) || owner.contains(hit) || hit.contains?.(owner));});
    }

    // ---- the media a post owns (for the explicit "Save all"): its own photos, videos and GIFs, nothing nested or around it ----
    // The identity of a media slot from X's own thumbnail/media paths, used only to count a player and its poster once.
    function slotKey(el) {
      const srcs = el.tagName === 'VIDEO'
        ? [(el.getAttribute && el.getAttribute('poster')) || el.poster || '', el.currentSrc || el.src || '']
        : [el.currentSrc || el.src || ''];
      for (const s of srcs) {
        let m;
        if (/^https:\/\/pbs\.twimg\.com\//.test(s) && (m = /\/media\/([^/?#.]+)/.exec(s))) return `p:${m[1]}`;
        if ((m = /\/tweet_video(?:_thumb)?\/([^/?#.]+)/.exec(s))) return `g:${m[1]}`;
        if ((m = /\/(?:ext_tw_video|amplify_video)(?:_thumb)?\/(\d+)/.exec(s))) return `v:${m[1]}`;
      }
      return null;
    }

    // [{ el, kind }] in document order: only elements whose own container is this owner (media of a nested quote or article, avatars,
    // emoji, link cards, hidden or zero-size elements and a poster that belongs to a player in the same slot are not counted).
    function enumerate(owner) {
      if (!owner || typeof owner.querySelectorAll !== 'function') return [];
      const out = [];
      const seen = new Map();
      const nodes = Array.from(owner.querySelectorAll('video, img'));
      if (nodes.length > XI.ENUM_NODES) return [];
      for (const el of nodes) {
        const o = ownerOf(el);
        if (!o || o.owner !== owner || typeof el.getBoundingClientRect !== 'function') continue;
        const r = el.getBoundingClientRect();
        if (!(r.width > 0 && r.height > 0)) continue;
        let kind = 'video';
        if (el.tagName !== 'VIDEO') {
          kind = imageKind(el.currentSrc || el.src);
          if (!kind) continue;
          if (kind !== 'photo') {
            if (playerForPoster(el)) continue;
          }
        } else if (!usableVideo(el)) continue;
        const key = slotKey(el);
        if (key && seen.has(key)) {
          const at = seen.get(key);
          if (out[at].el.tagName !== 'VIDEO' && el.tagName === 'VIDEO') out[at] = { el, kind };
          continue;
        }
        if (key) seen.set(key, out.length);
        out.push({ el, kind });
      }
      return out;
    }

    // Keep the same compact buttons on every photo, including wide, fully visible slides.
    function planAlbum(el, snap, n) {
      const { w, h } = controlSize(XI, true, true, formatChoice(snap));
      const lay = layout(el, snap.ownerRef.deref(), w, h, true);
      return lay ? { n, compact: true, stack: true, lay } : null;
    }

    function plan(el, snap) {
      const owner = snap.ownerRef.deref();
      const items = enumerate(owner);
      const n = items.length;
      if (n >= 2 && n <= XI.BATCH_MAX && items.some(item => item.el === el)) return planAlbum(el, snap, n);
      const lay = layout(el, owner, controlSize(XI,false,false,formatChoice(snap)).w, XI.SIZE);
      return lay ? { n: 0, compact: false, lay } : null;
    }

    // The shown control keeps its count without another enumeration.
    function heldPlan(el, snap) {
      const owner = snap.ownerRef.deref(), n = ctl.st.count;
      if (n >= 2) return planAlbum(el, snap, n);
      const s = ctl.size(), lay = layout(el, owner, s.w, s.h, false);
      return lay ? { n: 0, compact: false, lay } : null;
    }

    // One item's descriptor, built with the context-menu builder for the element the snapshot proves.
    function describe(snap) {
      const el = snap.elRef.deref();
      const media = el ? findMedia([el], null) : null;
      if (!media) return { ok: false, reason: 'NO_MEDIA' };
      const expected = snap.kind === 'photo' ? ['image'] : snap.kind === 'gif-poster' ? ['x_tweet_video'] : snap.kind === 'video-poster' ? ['video'] : ['video', 'x_tweet_video'];
      if (!expected.includes(media.type)) return { ok: false, reason: 'KIND_MISMATCH' };
      if (typeof media.x === 'number' || media.isBlobPlayer === true) {
        // a player's recovery looks the post up by point: this element's own centre, never the context-menu cursor (also when no menu was ever opened)
        const r = el.getBoundingClientRect();
        media.x = Math.round(r.left + r.width / 2);
        media.y = Math.round(r.top + r.height / 2);
      }
      return { ok: true, media };
    }

    // The background asks this document to prove the snapshot a second time and to build the descriptor with the context-menu builder.
    function answerOwner(token) {
      const entry = typeof token === 'string' ? ctl.pending.get(token) : null;
      ctl.pending.delete(token);
      if (!entry || Date.now() - entry.at > XI.TOKEN_TTL) return { ok: false, reason: 'NO_TOKEN' };
      if (!holdsSelection(entry.snap)) return { ok: false, reason: 'STALE_OWNER' };
      return describe(entry.snap);
    }

    // The post itself (not the item) still is the one the batch was started for: connected, same permalink, not promoted, same page.
    function ownerHolds(snap, entry) {
      try {
        const owner = snap.ownerRef.deref();
        const article = snap.articleRef.deref();
        return Boolean(owner && article && owner.isConnected !== false && article.isConnected !== false && here() === entry.href && idOf(owner, snap.isQuote) === snap.id && !promoted(article));
      } catch (_) {
        return false;
      }
    }

    // Phase 1 of a batch: every item and the owner's list of media are proven again before any privileged work starts. This is the batch's admission: each slot's descriptor is
    // frozen here (its exact source addresses and post/media identity), so later scrolling, unloading or recycling of the post cannot change, add or drop a slot. A player's page
    // point is dropped: a later recovery finds its post by id, never at a position that scrolling has since given to another post.
    function admit(entry) {
      if (!entry.items.every((it) => ownerHolds(it.snap, entry))) return 'STALE_OWNER';
      if (!entry.items.every((it) => holdsSelection(it.snap))) return 'STALE_ITEM';
      const owner = entry.items[0].snap.ownerRef.deref();
      const now = enumerate(owner);
      if (now.length !== entry.items.length || !now.every((it, i) => it.el === entry.items[i].snap.elRef.deref())) return 'STALE_ITEM';
      entry.frozen = entry.items.map((it) => {
        const d = describe(it.snap);
        if (d.ok) { d.media.x = null; d.media.y = null; }
        return d;
      });
      return null;
    }

    const proofDetail = (m, a) => ({
      index: Number.isInteger(m.index) ? m.index : undefined, count: a && a.count, type: a && a.media && a.media.type, host: a && a.media && a.media.url,
      isQuote: Boolean(a && a.media && a.media.isQuoteTweet), postId: a && a.media ? (a.media.tweetId || undefined) : (a && a.ownerId)
    });

    const ctl = createControl((c) => ({
      name: 'x', K: XI, align: 'flex-end', hideOn: ['scroll', 'wheel', 'resize', 'popstate'], rearmOn: [], batchPostMenu: true, formats: formatChoice,
      css: '.controls button:not([data-count])>svg{width:20px;height:20px}',
      postText: x.postText,
      candidate, snapshot, holds: holdsSelection, plan, heldPlan, admit,
      stylePlacement({ host, el }, lay) {
        const z = el.tagName === 'VIDEO' ? VIDEO_Z : String(XI.Z);
        if (host.style.getPropertyValue('z-index') !== z) host.style.setProperty('z-index', z);
        if (z === VIDEO_Z && host.parentElement === lay.host && lay.host.lastElementChild && lay.host.lastElementChild !== host) lay.host.appendChild(host);
      },
      watch(observer, el, snap) {
        const owner = snap.ownerRef.deref();
        // Observing the owner again with attribute-only options would drop its subtree child-list watch.
        watchOwner(observer, el, { ...snap, chain: snap.chain.filter(ref => ref.deref() !== owner) });
      },
      refresh: refreshVideo,
      focusTarget(t) {
        // a focus anywhere outside a post costs one closest() call, never a subtree query
        if (!t.closest?.(scope)) return null;
        let el = mediaWithin(t);
        if (!el) {
          const r = t.getBoundingClientRect(), x = (r.left + r.right) / 2, y = (r.top + r.bottom) / 2;
          el = candidate(document.elementsFromPoint(x, y), { x, y })?.el;
          if (el?.tagName !== 'VIDEO' || !matchesFrame(r, el.getBoundingClientRect())) return null;
        }
        const kind = el && kindOf(el);
        return kind ? { el, kind } : null;
      },
      showDetail: (el, snap, p) => ({ kind: snap.kind, count: p.n, compact: Boolean(p.compact), isQuote: Boolean(snap.isQuote), postId: snap.id || undefined }),
      prepare(which, shown, cid) {
        const st = c.st;
        const el = shown && shown.elRef.deref();
        const owner = shown && shown.ownerRef.deref();
        const s = c.size();
        // A fresh snapshot of the very element the button belongs to, equal to what the hover showed, still in a provable place.
        // (the journal names the first gate that refused, in the guard's own order and short-circuit)
        const fresh = el ? snapshot(el, shown.kind) : null;
        if (which === 'this') {
          const gate = !shown ? 'NO_CONTROL' : !el ? 'TARGET_GONE' : !fresh ? 'NO_SNAPSHOT' : !same(fresh, shown) ? 'TARGET_CHANGED' : !holdsSelection(shown) ? 'OWNER_NOT_HELD'
            : !layout(el, fresh.ownerRef.deref(), s.w, s.h, st.compact) ? 'LAYOUT_LOST' : '';
          if (gate) return { gate, detail: () => ({ which, kind: shown && shown.kind, isQuote: Boolean(shown && shown.isQuote) }) };
          return { key: `${fresh.id}|${fresh.src}`, store: 'pending', entry: { snap: fresh, cid }, action: 'X_INLINE_SAVE',
            start: () => ({ which, kind: fresh.kind, isQuote: Boolean(fresh.isQuote), postId: fresh.id || undefined }) };
        }
        // "Save all (N)": only on this explicit click. A fresh enumeration must equal what the control showed; every item gets its own fresh snapshot; the background then asks
        // for each item's proof again just before that item is saved.
        const gate = !fresh ? (!shown ? 'NO_CONTROL' : (!el ? 'TARGET_GONE' : 'NO_SNAPSHOT')) : !owner ? 'OWNER_GONE' : st.count < 2 ? 'NOT_A_BATCH'
          : !same(fresh, shown) ? 'TARGET_CHANGED' : !holdsSelection(shown) ? 'OWNER_NOT_HELD' : !layout(el, owner, s.w, s.h, st.compact) ? 'LAYOUT_LOST' : '';
        if (gate) return { gate, detail: { which, count: st.count } };
        const items = enumerate(owner);
        if (items.length !== st.count || items.length > XI.BATCH_MAX || !items.some((i) => i.el === el)) return { gate: 'LIST_CHANGED', detail: { which, count: items.length, n: st.count } };
        const all = c.snapshotAll(items, owner);
        if (!all.snaps) return { gate: 'ITEM_NOT_OWNED', detail: { which, index: all.index } };
        const sig = hashOf(all.snaps.map((v) => `${v.kind}:${v.src}`).join('|'));
        return { key: `all|${fresh.id}|${sig}`, store: 'batches', action: 'X_INLINE_SAVE_ALL',
          entry: { items: all.snaps.map((snap) => ({ snap, used: false })), href: here(), opened: false, sig, ownerId: fresh.id, count: all.snaps.length, cid },
          start: () => ({ which, count: all.snaps.length, postId: fresh.id || undefined }) };
      },
      proof: {
        X_INLINE_OWNER: { phase: 'proof', run: (m) => answerOwner(m.token), detail: proofDetail },
        X_INLINE_BATCH: { phase: 'batch.proof', run: (m) => c.batchOpen(m.token), detail: proofDetail },
        X_INLINE_OWNER_ITEM: { phase: 'item.proof', run: (m) => c.batchItem(m.token, m.index), detail: proofDetail }
      }
    }));
    for (const type of ['loadstart', 'loadedmetadata']) on(document, type, event => {
      if (event.target === ctl.st.el && event.target.tagName === 'VIDEO') ctl.recheck();
    }, true);
    on(document, 'transitionrun', event => {
      if (event.pseudoElement || !shiftsSlide(event.propertyName)) return;
      const track = event.target, { el, snap, count } = ctl.st;
      const owner = snap?.ownerRef.deref();
      if (count < 2 || !el || !owner || track === owner || !owner.contains(track) || !track.contains(el)) return;
      // A transform-driven carousel does not emit scroll. Retire the rail until its visible tile has settled.
      movingSlide = { owner, track };
      ctl.hide(true);
    }, true);
    const settleSlide = event => {
      if (event.pseudoElement || movingSlide?.track !== event.target || !shiftsSlide(event.propertyName)) return;
      if (slideInMotion(movingSlide.owner)) return;
      if (!ctl.st.snap) ctl.evaluate(true);
    };
    on(document, 'transitionend', settleSlide, true);
    on(document, 'transitioncancel', settleSlide, true);
    on(document, 'scroll', event => {
      const carousel = event.target;
      if (!carousel?.closest?.('article') || !scrollCarousel(carousel)) return;
      scrollingCarousels.add(carousel);
      if (carousel.contains(ctl.st.el)) ctl.hide(true);
    }, { capture: true, passive: true });
    on(document, 'scrollend', event => {
      const carousel = event.target;
      if (!scrollingCarousels.delete(carousel) || ctl.st.snap) return;
      const focused = document.activeElement;
      if (focused && carousel.contains(focused)) ctl.showOnFocus(focused);
      if (!ctl.st.snap) ctl.evaluate(true);
    }, { capture: true, passive: true });
    return ctl;
  }
  return xHandler;
  };
})();
