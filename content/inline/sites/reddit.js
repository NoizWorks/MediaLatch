(() => {
  globalThis.__medialatchInlineSites.reddit = core => {
  const { COPY_ROOM, DOCK_CELL, K, TOP_RIGHT, albumPlan, clipsOf, controlSize, cornerHits, createControl, directFormatChoice, hashOf, here, mediaCorner, mediaHit, preferredCorners, sameChain, watchOwner } = core;


  // ---- Reddit (https://*.reddit.com/*): the media of a post ("Save all (N)" only for a post with a complete proven gallery) ----
  // The owner rules (which container owns a node, its post id, a RedGIFs embed) stay in content_reddit.js: the context menu uses them too.
  function redditHandler(r) {
    const RI = { ...K, Z: 10, CHAIN: 14, DEPTH: 40, ENUM_NODES: 400, SLIDE_NODES: 12, BATCH_MIN: 2, EVIDENCE_CONTAINERS: 8, EVIDENCE_PAGERS: 4 };
    const { ownerOf, idOf, authored, attr, embed, isAnimationUrl, isNativeGifUrl, isPreviewVideo, firstMainVideo, declaredStreamOf, playerCandidate, blobFallback } = r;
    const embedHost = embed.host, embedFrame = embed.frame, embedSrc = embed.src, embedOf = embed.of;

    function imageKind(url) {
      if (!url || typeof url !== 'string') return null;
      try {
        const u = new URL(url, 'https://www.reddit.com');
        const path = u.pathname.toLowerCase();
        const host = u.hostname.toLowerCase();

        // Explicitly reject non-content images: avatars, community icons, emojis, badges, awards
        if (path.includes('/avatar/') || path.includes('/avatars/') || path.includes('/styles/profileicon') || path.includes('/profileicon')) return null;
        if (path.includes('/styles/communityicon') || path.includes('/communityicon')) return null;
        if (path.includes('/emojis/') || path.includes('/emoji/')) return null;
        if (path.includes('/badges/') || path.includes('/badge/')) return null;
        if (path.includes('/awards/') || path.includes('/award_images/')) return null;
        if (path.includes('/reactions/')) return null;

        const isReddIt = host === 'redd.it' || host.endsWith('.redd.it');
        const isRedditWrapper = (host === 'reddit.com' || host.endsWith('.reddit.com')) && path === '/media';
        if (isReddIt || isRedditWrapper) {
          if (isAnimationUrl(url)) return 'gif-animation';
          if (isNativeGifUrl(url)) return 'native-gif';
          return 'image';
        }
      } catch (_) {}
      return null;
    }

    // the source of an <img>: a slide that is not near the viewport yet keeps the same address in data-lazy-src until it is swapped into src
    const imgSrc = (el) => el.currentSrc || el.src || attr(el, 'data-lazy-src');
    // The exact source of a media node, kept whole for source continuity at the item proof (never reduced to an identity): every address the
    // node or its player holds, so a changed query, resolution or token is a source change of that slot.
    // A player's source also holds the address the descriptor will pass on, from whichever source it selects (src/stream-url, the open shadow
    // <video> or its <source> nodes, else the file packaged-media-json selects): the proof covers what the descriptor uses, never the raw
    // attribute, so a reformatted declaration or a blob: MediaSource that selects the same address is no change and a different one is.
    const playerOf = (el) => (el.tagName === 'SHREDDIT-PLAYER' ? el : (typeof el.closest === 'function' ? el.closest('shreddit-player') : null));
    // the one shadow <video> the descriptor reads (first <video> of the player's own open shadow root); a replaced node is a changed source
    const shadowVideo = (el) => {
      if (el.tagName === 'SHREDDIT-EMBED') return embedFrame(el);
      const p = playerOf(el);
      const root = p && p.shadowRoot;
      return firstMainVideo(root);
    };
    const srcOf = (el) => {
      const host = embedHost(el);
      if (host) {
        const o = ownerOf(host);
        return ['embed', embedSrc(host), o && o.owner ? attr(o.owner, 'content-href') : ''].join('|');
      }
      if (el.tagName !== 'VIDEO' && el.tagName !== 'SHREDDIT-PLAYER') return imgSrc(el);
      const inner = el.tagName === 'SHREDDIT-PLAYER' ? firstMainVideo(el) : null;
      const player = playerOf(el);
      const declared=player ? playerCandidate(player,null) : null;
      const marker=player?.getAttribute?.('gif');
      return [el.currentSrc || el.src || '', attr(el, 'src'), attr(el, 'stream-url'), inner ? (inner.currentSrc || inner.src || '') : '', attr(el, 'poster') || el.poster || '', declared?.url || ''].join('|')+(marker===null || marker===undefined?'':'|gif:'+marker+':'+attr(player,'post-id'));
    };

    function snapshot(el, kind) {
      const o = ownerOf(el);
      if (!o || !o.owner) return null;
      if (typeof el.getBoundingClientRect !== 'function') return null;
      const idInfo = idOf(o.owner, o.isCrosspost);
      if (!idInfo || !idInfo.ownerId) return null;

      const chain = [];
      for (let p = el.parentElement; p && chain.length < RI.CHAIN; p = p.parentElement) {
        chain.push(new WeakRef(p));
        if (p === o.owner) break;
      }
      return {
        elRef: new WeakRef(el),
        ownerRef: new WeakRef(o.owner),
        isCrosspost: Boolean(o.isCrosspost),
        ownerId: idInfo.ownerId,
        postUrl: idInfo.postUrl,
        tag: el.tagName,
        kind: el.tagName==='IMG' && imageKind(imgSrc(el))==='gif-animation' ? 'video-poster' : kind,
        src: srcOf(el),
        shadow: (() => { const v = shadowVideo(el); return v ? new WeakRef(v) : null; })(),
        chain,
        href: here()
      };
    }

    function holds(s) {
      try {
        const el = s.elRef.deref();
        const owner = s.ownerRef.deref();
        if (!el || !owner || el.isConnected === false || owner.isConnected === false) return false;
        const o = ownerOf(el);
        if (!o || o.owner !== owner || Boolean(o.isCrosspost) !== s.isCrosspost) return false;
        if (el.tagName !== s.tag || srcOf(el) !== s.src) return false;
        if ((shadowVideo(el) || null) !== (s.shadow ? (s.shadow.deref() || null) : null)) return false;
        const idInfo = idOf(owner, s.isCrosspost);
        if (!idInfo || idInfo.ownerId !== s.ownerId) return false;
        let p = el.parentElement;
        for (const ref of s.chain) {
          if (!p || ref.deref() !== p) return false;
          p = p.parentElement;
        }
        return true;
      } catch (_) {
        return false;
      }
    }

    function same(a, b) {
      if (!a || !b) return false;
      return a.elRef?.deref() === b.elRef?.deref() &&
        a.ownerRef?.deref() === b.ownerRef?.deref() &&
        a.isCrosspost === b.isCrosspost &&
        a.ownerId === b.ownerId &&
        a.tag === b.tag &&
        a.src === b.src &&
        (a.shadow ? a.shadow.deref() : null) === (b.shadow ? b.shadow.deref() : null) &&
        a.kind === b.kind &&
        sameChain(a, b);
    }

    function candidate(stack) {
      for (const el of stack.slice(0, RI.MAX_STACK)) {
        if (!el || ctl.own(el)) continue;
        if (el.tagName === 'VIDEO') {
          if (isPreviewVideo(el)) continue; // the scrub preview of a player: the player below it is the candidate
          return { el, kind: 'video' };
        }
        if (el.tagName === 'SHREDDIT-PLAYER') return { el, kind: 'video' };
        if (el.tagName === 'IFRAME' || el.tagName === 'SHREDDIT-EMBED') {
          const e = embedOf(el);
          if (e) return { el: e.host, kind: 'video' };
          continue;
        }
        if (el.tagName === 'IMG') {
          const kind = imageKind(imgSrc(el));
          if (!kind) return null; // fails closed: topmost non-media image means no button behind it
          const player = stack.slice(0, RI.MAX_STACK).find((v) =>
            v && (v.tagName === 'VIDEO' || v.tagName === 'SHREDDIT-PLAYER') &&
            ownerOf(v)?.owner === ownerOf(el)?.owner
          );
          return player ? { el: player, kind: 'video' } : { el, kind: 'image' };
        }
      }
      return null;
    }

    function layout(el, owner, w, h) {
      try {
        if (!el || !owner || typeof el.getBoundingClientRect !== 'function' || typeof window.getComputedStyle !== 'function') return null;
        const rect = el.getBoundingClientRect();
        let L = rect.left, T = rect.top, Rt = rect.right, B = rect.bottom;
        const clip = (b) => { L = Math.max(L, b.left); T = Math.max(T, b.top); Rt = Math.min(Rt, b.right); B = Math.min(B, b.bottom); };
        let container = null, containerAt = -1, clipAt = -1, reached = false;
        let depth = 0;
        for (let p = el.parentElement; p && depth < RI.DEPTH; p = p.parentElement, depth++) {
          const cs = window.getComputedStyle(p);
          if (!cs) return null;
          if (clipsOf(cs)) {
            clip(p.getBoundingClientRect());
            if (clipAt < 0) clipAt = depth;
          }
          if (containerAt < 0 && cs.position && cs.position !== 'static') {
            container = p;
            containerAt = depth;
          }
          if (p === owner) { reached = true; break; }
        }
        if (!reached || !container || (clipAt >= 0 && containerAt > clipAt)) return null;
        clip(owner.getBoundingClientRect());
        const vw = (typeof window.innerWidth === 'number' && window.innerWidth) || 0;
        const vh = (typeof window.innerHeight === 'number' && window.innerHeight) || 0;
        clip({ left: 0, top: 0, right: vw || Rt, bottom: vh || B });
        if (!(Rt - L >= Math.max(RI.MIN_W, w + 2 * RI.INSET)) || !(B - T >= Math.max(RI.MIN_H, h + 2 * RI.INSET))) return null;
        if (L - rect.left > RI.TOL || T - rect.top > RI.TOL || rect.right - Rt > RI.TOL || rect.bottom - B > RI.TOL) return null;
        const vis = { left: L, top: T, right: Rt, bottom: B };
        if (covered(owner,vis)) return null;
        const clear = b=>cornerHits(b,hit=>mediaHit(hit,el,owner,ctl.own));
        const copy = globalThis.__medialatchCopyLinks ? COPY_ROOM : 0;
        const order = preferredCorners(TOP_RIGHT,ctl,el);
        const withCopy = copy && mediaCorner(rect,vis,w+copy,Math.max(h,DOCK_CELL),RI.INSET,order,clear);
        const box = withCopy || mediaCorner(rect,vis,w,h,RI.INSET,order,clear);
        if (!box) return null;
        const cr = container.getBoundingClientRect();
        if (typeof container.offsetWidth === 'number' && container.offsetWidth > 0 && Math.abs(cr.width - container.offsetWidth) > 2) return null;
        const left = Math.round(box.left + (withCopy ? copy : 0) - cr.left - (container.clientLeft || 0) + (container.scrollLeft || 0));
        const top = Math.round(box.top - cr.top - (container.clientTop || 0) + (container.scrollTop || 0));
        return { vis, host: container, left, top, w, h, copyFits:!copy || Boolean(withCopy), corner:box.corner, sig: [left,top,L,T,Rt,B,w,h].map(Math.round).join(',') };
      } catch (_) {
        return null;
      }
    }

    function covered(owner, vis) {
      if (typeof document === 'undefined' || typeof document.elementFromPoint !== 'function') return false;
      const d = RI.CORNER;
      for (const [x, y] of [[vis.left + d, vis.top + d], [vis.right - d, vis.top + d], [vis.left + d, vis.bottom - d], [vis.right - d, vis.bottom - d]]) {
        const t = document.elementFromPoint(x, y);
        if (!t || !(ctl.own(t) || (typeof owner.contains === 'function' && owner.contains(t)))) return true;
      }
      return false;
    }

    // The stable identity of an asset from its Reddit media address: the host family and the asset id, never the query, token, extension or
    // resolution (contract amendment 4: a source-only change of one slot is item-level, not structural). The host is anchored, so a foreign
    // address that merely contains a Reddit host name never gets a Reddit identity.
    function assetId(s) {
      if (!s || typeof s !== 'string') return null;
      // The whole first path segment of an anchored Reddit image host (up to / ? #): preview addresses carry an SEO slug that may be percent-encoded,
      // localised or punctuated, [slug]-v0-[media id].[ext]. The media id is what follows the LAST -v0- and must be a plain id of [A-Za-z0-9_-]; a segment
      // without -v0- must itself be a plain id. Anything else (an encoded segment with no recoverable id, an encoded id) is unidentifiable, never a
      // truncated slug. The address itself is never rewritten.
      let m = s.match(/^(?:https?:)?\/\/(?:i|preview|external-preview)\.redd\.it\/([^/?#]+)/i);
      if (m) {
        const base = m[1].replace(/\.[A-Za-z0-9]{1,5}$/, '');
        const at = base.lastIndexOf('-v0-');
        const id = at >= 0 && at + 4 < base.length ? base.slice(at + 4) : base;
        return /^[A-Za-z0-9_-]+$/.test(id) ? `img:${id}` : null;
      }
      m = s.match(/^(?:https?:)?\/\/v\.redd\.it\/([a-zA-Z0-9_-]+)/i);
      if (m) return `vid:${m[1]}`;
      m = s.match(/^(?:https?:)?\/\/packaged-media\.redd\.it\/([a-zA-Z0-9_-]+)/i);
      if (m) return `pm:${m[1]}`;
      return null;
    }

    function slotKey(el) {
      if (!el) return null;
      const player = el.tagName === 'SHREDDIT-PLAYER' ? el : el.closest?.('shreddit-player');
      if (player) {
        const raw = [player.getAttribute?.('stream-url'), player.getAttribute?.('src')];
        for (const s of raw) { const id = assetId(s); if (id) return id; }
        // an address that carries no recognised asset id keeps its exact string as the identity (never merged with another)
        const pSrc = raw.find(Boolean) || player.getAttribute?.('id') || '';
        if (pSrc) return `sp:${pSrc}`;
      }
      const srcs = el.tagName === 'VIDEO'
        ? [(el.getAttribute && el.getAttribute('poster')) || el.poster || '', el.currentSrc || el.src || '']
        : [imgSrc(el)];
      for (const s of srcs) { const id = assetId(s); if (id) return id; }
      return null;
    }

    // ---- the native gallery (contract amendment 6) ----
    // Observed on www.reddit.com (post page and feed): <gallery-carousel> holds ONE <ul> of <li slot="page-1" ... slot="page-N"> (every slide is in
    // the DOM, laid out side by side; a slide that is not near the viewport keeps its source in data-lazy-src), and its open shadow roots hold a
    // pagination indicator whose `pages` attribute is the gallery's size. A slide holds one decorative backdrop <img alt=""> and the real media.
    const PAGE = /^page-(\d{1,3})$/;
    const isSlide = (li) => Boolean(li) && li.tagName === 'LI' && PAGE.test(attr(li, 'slot'));

    // The owner's native carousel: null when it has none (the generic evidence applies); { bad: true } when its structure is ambiguous (more than
    // one carousel, a carousel bound exceeded, no single <ul>); else { slides } with the <li> children in DOM order.
    function slideCarousel(owner) {
      const found = Array.from(owner.querySelectorAll('gallery-carousel'));
      if (found.length > RI.EVIDENCE_CONTAINERS) return { bad: true };
      const mine = found.filter((c) => { const o = ownerOf(c); return Boolean(o && o.owner === owner); });
      const lists = mine.map((c) => Array.from(c.children || []).filter((k) => k.tagName === 'UL'));
      const native = mine.filter((c, i) => lists[i].length === 1 && Array.from(lists[i][0].children || []).some(isSlide));
      if (native.length === 0) return null;
      if (mine.length !== 1 || native.length !== 1) return { bad: true };
      const ul = lists[0][0];
      return { slides: Array.from(ul.children || []) };
    }

    // One slide is one slot: the slot of its single real media. Decorative images (alt="" or aria-hidden), the poster and inner video of a
    // player and non-Reddit-media images are not media; one slide must not hold two different assets and must hold one.
    function slide(owner, li) {
      const none = { el: li, kind: 'image', key: null, slide: li };
      const nodes = Array.from(li.querySelectorAll('shreddit-player, video, img'));
      if (nodes.length > RI.SLIDE_NODES) return none;
      const media = [];
      for (const el of nodes) {
        const o = ownerOf(el);
        if (!o || o.owner !== owner) continue;
        if (el.tagName !== 'SHREDDIT-PLAYER' && typeof el.closest === 'function' && el.closest('shreddit-player')) continue;
        if (el.tagName === 'IMG') {
          if (el.getAttribute('alt') === '' || el.getAttribute('aria-hidden') === 'true') continue;
          if (!imageKind(imgSrc(el))) continue;
        }
        media.push(el);
      }
      if (media.length === 0) return none;
      const keys = media.map(slotKey);
      if (keys.some((k) => !k) || new Set(keys).size !== 1) return none;
      const sized = (m) => { const rect = typeof m.getBoundingClientRect === 'function' ? m.getBoundingClientRect() : null; return Boolean(rect) && rect.width > 0 && rect.height > 0; };
      const el = media.find((m) => m.tagName !== 'IMG') || media.find(sized) || media[0];
      return { el, kind: el.tagName === 'IMG' ? 'image' : 'video', key: keys[0], slide: li };
    }

    // the list of a post's media: [{ el, kind, key }] plus items/isComplete/keys/sig (the structure of the list: ordered slot identities, never URLs)
    function listOf(out, proof) {
      out.items = out;
      out.isComplete = proof.isComplete;
      out.keys = out.map((i) => i.key);
      out.sig = hashOf(out.keys.join('|'));
      return out;
    }

    function enumerateSlides(owner, sc) {
      const out = [];
      let whole = !sc.bad && sc.slides.length >= RI.BATCH_MIN && sc.slides.length <= RI.BATCH_MAX;
      if (whole) sc.slides.forEach((li, i) => { const m = isSlide(li) ? PAGE.exec(attr(li, 'slot')) : null; if (!m || Number(m[1]) !== i + 1) whole = false; });
      if (whole) for (const li of sc.slides) out.push(slide(owner, li));
      return listOf(out, galleryProof(owner, out, !whole));
    }

    function enumerate(owner) {
      if (!owner || typeof owner.querySelectorAll !== 'function') return [];
      const sc = slideCarousel(owner);
      if (sc) return enumerateSlides(owner, sc);
      const out = [];
      const seen = new Map();
      const all = Array.from(owner.querySelectorAll('shreddit-player, video, img'));
      // a list cut by the node bound can never be proven whole
      const truncated = all.length > RI.ENUM_NODES;
      for (const el of all.slice(0, RI.ENUM_NODES)) {
        const o = ownerOf(el);
        if (!o || o.owner !== owner || typeof el.getBoundingClientRect !== 'function') continue;
        const rect = el.getBoundingClientRect();
        if (!(rect.width > 0 && rect.height > 0)) continue;

        let kind = 'video';
        if (el.tagName === 'IMG') {
          if (!imageKind(el.currentSrc || el.src)) continue;
          kind = 'image';
        }
        const key = slotKey(el);
        if (key && seen.has(key)) {
          const at = seen.get(key);
          if (out[at].el.tagName === 'IMG' && (el.tagName === 'VIDEO' || el.tagName === 'SHREDDIT-PLAYER')) {
            out[at] = { el, kind: 'video', key };
          }
          continue;
        }
        if (key) seen.set(key, out.length);
        out.push({ el, kind, key });
      }
      return listOf(out, galleryProof(owner, out, truncated));
    }

    // Positive same-owner completeness evidence (contract amendment 4): exactly one declared total, read from a gallery container or its
    // pager that belongs to this owner. No declared total, two different totals, or a total of a nested/crossposted owner is no evidence.
    function declaredTotal(owner) {
      if (!owner || typeof owner.querySelectorAll !== 'function') return null;
      const totals = new Set();
      const mine = (n) => { const o = ownerOf(n); return Boolean(o && o.owner === owner); };
      const containers = Array.from(owner.querySelectorAll('gallery-carousel, [data-testid="carousel"], [total-items], [items-count], [data-total-items]'));
      const pagers = Array.from(owner.querySelectorAll('[data-testid="carousel-pager"]'));
      // evidence cut by its own bound can never be unambiguous (a discarded node might say another total): no proof
      if (containers.length > RI.EVIDENCE_CONTAINERS || pagers.length > RI.EVIDENCE_PAGERS) return null;
      for (const c of containers) {
        if (!mine(c)) continue;
        for (const a of ['total-items', 'items-count', 'data-total-items']) {
          const v = typeof c.getAttribute === 'function' ? c.getAttribute(a) : null;
          if (typeof v === 'string' && /^\d{1,3}$/.test(v.trim())) totals.add(parseInt(v, 10));
        }
      }
      // the native gallery states its size in the pagination indicator of its own open shadow roots (pages="N"; the aria-live text is localised, never read)
      for (const c of containers) {
        if (c.tagName !== 'GALLERY-CAROUSEL' || !mine(c)) continue;
        const outer = c.shadowRoot || null;
        const inner = outer && typeof outer.querySelector === 'function' ? (outer.querySelector('faceplate-carousel') || null) : null;
        const indicators = [];
        for (const root of [outer, inner && inner.shadowRoot]) if (root && typeof root.querySelectorAll === 'function') indicators.push(...Array.from(root.querySelectorAll('faceplate-pagination-indicator')));
        if (indicators.length > RI.EVIDENCE_PAGERS) return null;
        for (const ind of indicators) { const v = attr(ind, 'pages'); if (/^\d{1,3}$/.test(v.trim())) totals.add(parseInt(v, 10)); }
      }
      for (const p of pagers) {
        if (!mine(p)) continue;
        const text = String(p.textContent || (typeof p.getAttribute === 'function' ? p.getAttribute('aria-label') : '') || '').trim();
        const m = text.match(/^\d{1,3}\s*(?:\/|of)\s*(\d{1,3})$/i);
        if (m) totals.add(parseInt(m[1], 10));
      }
      return totals.size === 1 ? totals.values().next().value : null;
    }

    // The list is the whole gallery only when the declared total equals the enumerated distinct slots (2..100, every slot identifiable,
    // enumeration not cut). Anything else is Save this only; a count of rendered images is never evidence.
    function galleryProof(owner, items, truncated = false) {
      const n = items ? items.length : 0;
      const declared = declaredTotal(owner);
      const isComplete = !truncated && declared !== null && declared === n && n >= RI.BATCH_MIN && n <= RI.BATCH_MAX && items.every((i) => i.key) &&
        new Set(items.map((i) => i.key)).size === n;
      return { isComplete, count: n, declared };
    }

    // The hovered node is one of the list's slots: the node itself or the player that holds it (a <video> inside its shreddit-player is one slot)
    const has = (items, el) => items.some((i) => i.el === el || (typeof i.el.contains === 'function' && i.el.contains(el)) ||
      (i.slide && typeof i.slide.contains === 'function' && i.slide.contains(el)));

    function countFor(owner, el) {
      const items = enumerate(owner);
      if (!items.isComplete || !has(items, el)) return 0;
      return items.length;
    }

    function plan(el, snap) {
      const owner = snap.ownerRef.deref();
      const n = countFor(owner, el);
      const formats = directFormatChoice(snap);
      if (n >= 2) return albumPlan(RI, n, (w, h) => layout(el, owner, w, h), formats);
      const lay = layout(el, owner, controlSize(RI, false, false, formats).w, RI.SIZE);
      return lay ? { n: 0, compact: false, lay } : null;
    }

    function heldPlan(el, snap) {
      const owner = snap.ownerRef.deref(), n = ctl.st.count;
      if (n >= 2) return albumPlan(RI, n, (w, h) => layout(el, owner, w, h), directFormatChoice(snap));
      const s = ctl.size(), lay = layout(el, owner, s.w, s.h);
      return lay ? { n: 0, compact: false, lay } : null;
    }

    function mediaWithin(node) {
      if (!node) return null;
      if (node.tagName === 'VIDEO' || node.tagName === 'SHREDDIT-PLAYER') return node;
      const e = embedOf(node);
      if (e) return e.host;
      if (node.tagName === 'IMG' && imageKind(imgSrc(node))) return node;
      if (typeof node.querySelectorAll !== 'function') return null;
      const list = Array.from(node.querySelectorAll('shreddit-player, video, img')).filter(
        (m) => m.tagName === 'VIDEO' || m.tagName === 'SHREDDIT-PLAYER' || imageKind(imgSrc(m))
      );
      return list.length === 1 ? list[0] : null;
    }

    function describe(snap, index = null, count = null) {
      if (!snap) return { ok: false, reason: 'NO_MEDIA' };
      const el = snap.elRef ? snap.elRef.deref() : null;
      const owner = snap.ownerRef ? snap.ownerRef.deref() : null;
      if (!el || !owner || el.isConnected === false || owner.isConnected === false) {
        return { ok: false, reason: 'STALE_OWNER' };
      }

      const idInfo = idOf(owner, snap.isCrosspost);
      if (!idInfo || !idInfo.ownerId) return { ok: false, reason: 'STALE_OWNER' };
      const ownerId = idInfo.ownerId;
      const postUrl = idInfo.postUrl || null;

      // a RedGIFs embed: the proven clip, as the canonical embed address; the background finds the frame of that clip and resolves it there
      if (embedHost(el)) {
        const e = embedOf(el);
        if (!e || e.owner !== owner) return { ok: false, reason: 'STALE_OWNER' };
        const media = { kind: 'video', url: `https://www.redgifs.com/ifr/${e.clip}`, ownerId, redgifsEmbed: true };
        if (postUrl) media.postUrl = postUrl;
        return { ok: true, media };
      }

      let url = '';
      let kind = snap.kind === 'video' ? 'video' : 'image';
      let blobPlayer = false;
      let redditGif = false;

      if (snap.kind === 'video' || el.tagName === 'VIDEO' || el.tagName === 'SHREDDIT-PLAYER' || el.closest?.('shreddit-player')) {
        kind = 'video';
        const player = el.tagName === 'SHREDDIT-PLAYER' ? el : el.closest?.('shreddit-player');
        if (player) {
          const found = playerCandidate(player, postUrl);
          if (found && found.url && !found.url.startsWith('blob:')) {
            url = found.url;
            redditGif = found.declaredGif === true;
            blobPlayer = true;
          } else {
            const fallback = blobFallback(player, [player, owner], '');
            if (fallback && fallback.url && !fallback.url.startsWith('blob:')) {
              url = fallback.url;
              redditGif = fallback.declaredGif === true;
              blobPlayer = true;
            } else {
              // No direct file anywhere: the stream the selected player itself declares (frozen here, never looked up again), or a positively
              // identified stream that cannot be saved. A blob with no declaration stays unresolved.
              const stream = declaredStreamOf(player);
              if (stream && stream.saveable && index === null) {
                const media = { kind: 'video', url: stream.url, ownerId, redditHls: true };
                if (postUrl) media.postUrl = postUrl;
                return { ok: true, media };
              }
              return { ok: false, reason: stream ? 'UNSUPPORTED_STREAM' : 'UNRESOLVED_BLOB' };
            }
          }
        } else if (el.tagName === 'VIDEO') {
          const vSrc = el.currentSrc || el.src || '';
          if (vSrc.startsWith('blob:')) {
            const direct = blobFallback(el, [el, owner], vSrc);
            if (direct && direct.url && !direct.url.startsWith('blob:')) {
              url = direct.url;
              blobPlayer = true;
            } else {
              return { ok: false, reason: 'UNRESOLVED_BLOB' };
            }
          } else if (vSrc) {
            url = vSrc;
            blobPlayer = false;
          } else {
            return { ok: false, reason: 'NO_MEDIA' };
          }
        }
      } else {
        kind = 'image';
        url = imgSrc(el);
        if (!url) return { ok: false, reason: 'NO_MEDIA' };
        if (!imageKind(url)) return { ok: false, reason: 'NO_MEDIA' };
        if(snap.kind==='video-poster'){kind='video';redditGif=true;}
      }

      if (!url || typeof url !== 'string' || !url.startsWith('https://') || url.length > 2048) {
        return { ok: false, reason: 'NO_MEDIA' };
      }

      const media = { kind, url, ownerId };
      if(redditGif)media.redditGif=true;
      if (postUrl) media.postUrl = postUrl;
      if (blobPlayer) media.blobPlayer = true;
      if (index !== null && count !== null) {
        media.index = index;
        media.count = count;
      }
      return { ok: true, media };
    }

    function answerOwner(token) {
      const entry = typeof token === 'string' ? ctl.pending.get(token) : null;
      ctl.pending.delete(token);
      if (!entry || Date.now() - entry.at > RI.TOKEN_TTL) return { ok: false, reason: 'NO_TOKEN' };
      const snap = entry.snap;
      if (!holds(snap)) return { ok: false, reason: 'STALE_OWNER' };
      if (here() !== entry.href) return { ok: false, reason: 'STALE_OWNER' };
      const { w, h } = controlSize(RI);
      if (!layout(snap.elRef.deref(), snap.ownerRef.deref(), w, h)) return { ok: false, reason: 'STALE_OWNER' };
      return authored(describe(snap), snap);
    }

    function ownerHolds(snap, entry) {
      try {
        const owner = snap.ownerRef.deref();
        if (!owner || owner.isConnected === false) return false;
        if (here() !== entry.href) return false;
        const idInfo = idOf(owner, snap.isCrosspost);
        return Boolean(idInfo && idInfo.ownerId === snap.ownerId);
      } catch (_) {
        return false;
      }
    }

    // The owner's list as it is now against the one the batch was started for (contract amendment 4): the owner connected, complete again
    // by positive evidence, the same count, the same order and the same slot identities. null means the structure changed.
    function listHolds(entry) {
      const owner = entry.items[0].snap.ownerRef.deref();
      if (!owner || owner.isConnected === false) return null;
      const now = enumerate(owner);
      const ok = now.isComplete && now.length === entry.count && now.every((it, i) => it.key === entry.keys[i]);
      return ok ? now : null;
    }

    // Phase 1 of a batch: the page, the owner and the whole list (completeness, count, order, identities) are proven again and every item is described; a changed structure or an
    // owner mismatch ends the batch, an item that cannot be described fails alone later. The batch's admission: every slot's descriptor (exact address, post id, author) or its own
    // refusal is frozen now, so later scrolling, unloading or recycling of the post cannot change, add or drop a slot; a navigation away still stops the slots that have not started.
    function admit(entry) {
      // ownerHolds also compares the page URL and the owner's id
      if (!entry.items.every((it) => ownerHolds(it.snap, entry))) return 'STALE_OWNER';
      if (!listHolds(entry)) return 'STALE_LIST';
      entry.frozen = entry.items.map((it, i) => {
        if (!holds(it.snap)) return { ok: false, reason: 'STALE_ITEM' };
        const d = authored(describe(it.snap, i, entry.count), it.snap);
        if (d.ok) d.media.sig = entry.sig;
        return d;
      });
      return entry.frozen.some((d) => d.ok) ? null : 'NO_MEDIA';
    }

    const layoutName = (el) => (el ? (embedHost(el) ? 'embed' : String(el.tagName || '').toLowerCase()) : undefined);
    const proofDetail = (m, a) => ({
      index: Number.isInteger(m.index) ? m.index : undefined, count: a && a.count, kind: a && a.media && a.media.kind, host: a && a.media && a.media.url,
      hls: Boolean(a && a.media && a.media.redditHls), ownerId: a && (a.ownerId || (a.media && a.media.ownerId))
    });

    const ctl = createControl((c) => ({
      name: 'reddit', K: RI, align: 'flex-end', hideOn: ['popstate'], rearmOn: ['scroll', 'wheel', 'resize'], formats: directFormatChoice, postText: el => el?.closest('article,shreddit-post')?.querySelector('[data-testid="post-text"]')?.textContent,
      candidate, snapshot, holds, plan, heldPlan, admit,
      watch: watchOwner,
      // A cross-origin iframe (a RedGIFs embed) takes the pointer from this document: no pointermove arrives while it is over the frame, only the entry onto it.
      onOver(e) {
        const t = e && e.target;
        if (t && (t.tagName === 'IFRAME' || t.tagName === 'SHREDDIT-EMBED')) c.onMove(e);
      },
      focusTarget(t) {
        if (typeof t.closest !== 'function' || !t.closest(r.post)) return null;
        const el = mediaWithin(t);
        if (!el) return null;
        const kind = (el.tagName === 'VIDEO' || el.tagName === 'SHREDDIT-PLAYER' || embedHost(el)) ? 'video' : imageKind(imgSrc(el));
        return kind ? { el, kind } : null;
      },
      showDetail: (el, snap, p) => ({ kind: snap.kind, count: p.n, compact: Boolean(p.compact), ownerId: snap.ownerId, layout: layoutName(el) }),
      prepare(which, shown, cid) {
        const st = c.st;
        const el = shown && shown.elRef.deref();
        const owner = shown && shown.ownerRef.deref();
        const s = c.size();
        const fresh = el ? snapshot(el, shown.kind) : null;
        if (which === 'this') {
          // A stale control is refused: nothing is sent. A cross-origin iframe (a RedGIFs embed) gives this document no pointer event to show a control again, so the refusal
          // re-evaluates from the last pointer place with the existing bounded re-arm; only a freshly proven candidate shows one.
          // (The journal names the first gate that refused, in the same order and with the same short-circuit as the guard.)
          const gate = !shown ? 'NO_CONTROL' : !el ? 'TARGET_GONE' : !fresh ? 'NO_SNAPSHOT' : !same(fresh, shown) ? 'TARGET_CHANGED' : !holds(shown) ? 'OWNER_NOT_HELD'
            : !layout(el, fresh.ownerRef.deref(), s.w, s.h) ? 'LAYOUT_LOST' : '';
          if (gate) return { gate, soft: true, detail: () => ({ which, kind: shown && shown.kind, ownerId: shown && shown.ownerId, layout: layoutName(el) }) };
          return { key: `${fresh.ownerId}|${fresh.src}`, store: 'pending', entry: { snap: fresh, href: here(), cid }, action: 'REDDIT_INLINE_SAVE',
            start: () => ({ which, kind: fresh.kind, ownerId: fresh.ownerId, layout: layoutName(el) }) };
        }
        const gate = !fresh ? (!shown ? 'NO_CONTROL' : (!el ? 'TARGET_GONE' : 'NO_SNAPSHOT')) : !owner ? 'OWNER_GONE' : st.count < RI.BATCH_MIN ? 'NOT_A_BATCH'
          : !same(fresh, shown) ? 'TARGET_CHANGED' : !holds(shown) ? 'OWNER_NOT_HELD' : !layout(el, owner, s.w, s.h) ? 'LAYOUT_LOST' : '';
        if (gate) return { gate, detail: { which, count: st.count } };
        const items = enumerate(owner);
        if (!items.isComplete || items.length !== st.count || items.length > RI.BATCH_MAX || !has(items, el)) {
          return { gate: 'LIST_CHANGED', detail: { which, count: items.length, n: st.count, partial: !items.isComplete } };
        }
        const all = c.snapshotAll(items, owner);
        if (!all.snaps) return { gate: 'ITEM_NOT_OWNED', detail: { which, index: all.index } };
        return { key: `all|${fresh.ownerId}|${items.sig}`, store: 'batches', action: 'REDDIT_INLINE_SAVE_ALL',
          entry: { items: all.snaps.map((snap) => ({ snap, used: false })), href: here(), opened: false, sig: items.sig, keys: items.keys.slice(), ownerId: fresh.ownerId, count: all.snaps.length, cid },
          start: () => ({ which, count: all.snaps.length, ownerId: fresh.ownerId }) };
      },
      proof: {
        REDDIT_INLINE_OWNER: { phase: 'proof', run: (m) => answerOwner(m.token), detail: proofDetail },
        REDDIT_INLINE_BATCH: { phase: 'batch.proof', run: (m) => c.batchOpen(m.token), detail: proofDetail },
        REDDIT_INLINE_OWNER_ITEM: { phase: 'item.proof', run: (m) => c.batchItem(m.token, m.index), detail: proofDetail }
      }
    }));
    // what the tests of this handler reach (the same names the page-side code uses)
    ctl.api = { K: RI, state: ctl.st, pending: ctl.pending, batches: ctl.batches, candidate, imageKind, slotKey, assetId, enumerate, galleryProof, declaredTotal, listHolds, countFor, layout, covered, plan,
      snapshot, holds, describe, answerOwner, batchOpen: ctl.batchOpen, batchItem: ctl.batchItem, teardown: ctl.teardown, evaluate: ctl.evaluate, onMove: ctl.onMove,
      onClick: (e) => ctl.click('this', e), onClickAll: (e) => ctl.click('all', e), ensureHost: ctl.ensureHost, hide: ctl.hide };
    return ctl;
  }
  return redditHandler;
  };
})();
