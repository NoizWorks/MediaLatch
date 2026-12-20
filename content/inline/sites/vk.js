(() => {
  globalThis.__medialatchInlineSites.vk = core => {
  const { ACCOUNT_LINK, DBG, K, PRESSES, TOP_LEFT, TOP_RIGHT, albumPlan, cloudOn, controlSize, cornerHits, createControl, dispatch, hashOf, here, iconOf, isLabel, mediaCorner, mediaHit, on, postAuthorOf, preferredCorners, randomHex, stash, visibleMedia } = core;


  // ---- VK (https://vk.ru/*, https://vk.com/*): photos, videos and clips ----
  // The control is X/Reddit-shaped: one host attached INSIDE the selected media's own positioned container at a constant offset from the upper-right corner of the media's frame (a slide,
  // a tile), so scrolling moves it with its media; it is hidden, never clamped to the viewport, when that corner is not visible. Batches are X/Reddit-shaped too (every item of
  // "Save all" is frozen at admission and proven again right before it runs). What is selected: a loaded photo <img> on a VK photo CDN host, or an opened <video> whose own source is a
  // direct file; its EXACT address travels, the worker validates the host again and the generic context-menu pipeline resolves and saves it (no VK downloader, no rewritten address, no
  // size guess). The owner of a list is the post box that names itself with an intrinsic, exact identity (data-post-id; never the page address, so feeds and opened posts alike); an
  // attachment is a link of the /photo-, /video-, /clip- OWNER_ID route that wraps exactly one media element. A list is offered only when the post's attachments are exactly the members
  // of ONE group the page itself declares: a carousel whose every slide is labelled "k of N" (N slides rendered, the badge agreeing) or a media-grid of tiles with no overflow tile.
  // Anything else (a lazy slide, a "+N" tile, loose attachments, a repeated attachment, media no link claims, a nested post, over the cap) offers no "Save all"; the journal says which.
  // A video or clip tile whose source the DOM does not declare as a direct file is a failed item of the batch (never omitted, never its poster); a blob, a manifest or an unlisted host
  // gets no control at all. The wall owner of the URL is never an author.
  function vkHandler() {
    const VK = { ...K, SETTLE_MS: 150, TOL: 1, Z: 10, DEPTH: 60, ANCHORS: 400, TIGHT: 4, COUNT_MS: 120 };
    const PHOTO_HOST = /(?:^|\.)(?:vkuserphoto\.ru|userapi\.com)$/;
    // the media hosts the page's own CSP names (not checked against the three example posts): a video from any other host gets no control
    const VIDEO_HOST = /(?:^|\.)(?:vkvideo\.ru|userapi\.com|vkuser\.net|okcdn\.ru|mycdn\.me|cdn-vk\.ru|vk\.com|vk\.ru)$/;
    const SITE_HOST = /^(?:vk\.ru|vk\.com)$/;
    const MENU_ONLY = location.hostname === 'vkvideo.ru'; // standalone VK Video: the browser menu's selection proof (VKVIDEO-CONTEXT-01); inline controls only where named below
    // An opened vkvideo.ru/video page also gets the inline Download, for its one proven player only (never a card, a thumbnail or a photo).
    const playerPage = () => MENU_ONLY && /^\/video-?\d{1,12}_\d{1,12}\/?$/.test(location.pathname);
    // VK Clips (vkvideo.ru/clip<owner>_<id>): the direct parent's data-snap-key names the centered item; the address can lag it and VK can move a pooled video to another wrapper.
    const CLIP_PAGE = /^\/clip(-?\d{1,12})_(\d{1,12})\/?$/, CLIP_ITEM = '[data-testid="clips-carousel-vertical-item"]';
    // vkvideo.ru video cards (home, Continue watching): the observed shape is a card layout holding one thumbnail link (its own image, a hover preview player) and a title link to the same video.
    const CARD = '[data-testid="video_card_layout"]', THUMB = 'a[data-testid="video_card_thumb"]', CARD_VIDEO = /^\/(video-?\d{1,12}_\d{1,12})\/?$/, ACCESS = /^[0-9a-f]{8,32}$/i;
    const ATTACHMENT = /^\/(photo|video|clip)(-?\d{1,12})_(\d{1,12})\/?$/;
    const FILE = /\.(?:mp4|webm|ogv|mov|m4v)$/i;
    const SLIDE = /^carousel-slide-(\d{1,3})$/;
    const POSITION = /(\d{1,3})\D{1,24}?(\d{1,3})\s*$/; // "2 of 5", "2 из 5", "2/5": the position and the total
    const NO_OWNER = { deref: () => null };
    const MODAL = 'dialog, [role="dialog"], [aria-modal="true"]';
    const noted = new WeakSet();
    DBG.log('vk', 'init', 'info', undefined, { route: 'vk08' });

    const urlOf = (raw) => { try { const u = new URL(raw, location.href); return u.protocol === 'https:' && !u.username && !u.password && !u.port ? u : null; } catch (_) { return null; } };
    const listNote = (el, code, n) => { if (!noted.has(el)) { noted.add(el); DBG.log('vk.inline', 'list', 'refused', code, { count: n }, { lvl: 'debug' }); } };
    const note = (el, reason, transport) => { if (el && !noted.has(el)) { noted.add(el); DBG.log('vk.inline', 'candidate', 'refused', reason, { kind: 'video', transport, host: String(el.currentSrc || el.src || '') }, { lvl: 'debug' }); } };

    // ---- what a media element is ----
    // Live VK grids use 90px thumbnails; only linked photo tiles may use the smaller width.
    function minWidthOf(el) {
      const tile = el.closest('[data-testid="media-grid-item"]');
      return el.tagName === 'IMG' && routeOf(anchorOf(el))?.kind === 'photo' && tile?.closest('[data-testid="media-grid"]') ? VK.MIN_H : VK.MIN_W;
    }
    function photoDeclared(img) {
      try {
        const u = urlOf(img.currentSrc || img.src || '');
        if (!u || !PHOTO_HOST.test(u.hostname)) return false;
        if (/blur/.test(window.getComputedStyle(img).filter || '')) return false; // a blurred layer is decoration, never the media
        const a = anchorOf(img);
        if (a && !routeOf(a)) {
          const linked = urlOf(a.getAttribute('href') || '');
          if (!linked || !PHOTO_HOST.test(linked.hostname)) return false;
        }
        const r = img.getBoundingClientRect();
        return r.width >= minWidthOf(img) && r.height >= VK.MIN_H; // an avatar, an emoji or a badge is smaller than a media tile
      } catch (_) { return false; }
    }
    // Offscreen lazy slides declare sources before decoding; only pointer/focus selection needs loaded pixels.
    const photoOk = (img) => img.complete && img.naturalWidth > 0 && photoDeclared(img);
    // the source of an opened <video> that the browser itself plays: a direct https file on a VK media host (never blob:, a manifest, a poster or another host)
    function directVideo(v) {
      // Clips resolve VK's native Download action even when playback uses a direct file.
      if (MENU_ONLY && CLIP_PAGE.test(location.pathname)) return false;
      const u = urlOf(v.currentSrc || v.src || '');
      return Boolean(u && VIDEO_HOST.test(u.hostname) && FILE.test(u.pathname));
    }
    function routeOf(a) {
      const u = a && typeof a.getAttribute === 'function' ? urlOf(a.getAttribute('href') || '') : null;
      const m = u && SITE_HOST.test(u.hostname) ? ATTACHMENT.exec(u.pathname) : null;
      return m ? { kind: m[1], id: `${m[1]}${m[2]}_${m[3]}` } : null;
    }
    const anchorOf = (el) => (el && typeof el.closest === 'function' ? el.closest('a[href]') : null);
    // VK-VIDEO-04: the playing player keeps its <video> in a shadow root (observed open: <vk-video-player> > div.shadow-root-container, beside the hidden declaring
    // a[data-video]). The composed parent crosses that boundary; a readable root comes from the extension API (closed roots too) or the open shadowRoot.
    const up = (el) => el.parentElement || (el.parentNode && el.parentNode.nodeType === 11 && el.parentNode.host) || null;
    const enclosingLink = (el) => { for (let p = el, n = 0; p && n < 2 * VK.DEPTH; p = up(p), n++) if (p.tagName === 'A' && p.hasAttribute('href')) return p; return null; };
    const rootOf = (el) => { try { const r = chrome.dom.openOrClosedShadowRoot(el); if (r) return r; } catch (_) {} return (el && el.shadowRoot) || null; };
    const within = (outer, el) => { for (let p = el, n = 0; p && n < 2 * VK.DEPTH; p = up(p), n++) if (p === outer) return true; return false; };
    // the nearest dialog over a node across shadow boundaries (closest() stops at its root)
    const modalOf = (el) => { for (let p = el, n = 0; p && n < 2 * VK.DEPTH; p = up(p), n++) if (typeof p.matches === 'function' && p.matches(MODAL)) return p; return null; };
    // the document-tree host a shadow-contained node is shown through (the node itself in the document tree); null = deeper than four roots
    const lightOf = (el) => { for (let n = el, i = 0; n && i < 5; i++) { const r = n.getRootNode(); if (r.nodeType !== 11 || !r.host) return n; n = r.host; } return null; };
    // a hit stack continued through readable roots, inner nodes in place of their host as the browser hit them (four roots at most); this extension's own control
    // (its closed root is readable through the API) is never entered, so the pointer can move onto the control without losing the media under it
    function deepStack(stack, x, y) {
      let out = stack;
      for (let i = 0; i < 4; i++) {
        const k = out.findIndex((e) => e && !ctl.own(e)), r = k >= 0 ? rootOf(out[k]) : null;
        const inner = r && typeof r.elementsFromPoint === 'function' ? r.elementsFromPoint(x, y).filter((e) => e.getRootNode() === r) : [];
        if (!inner.length) break;
        out = [...out.slice(0, k), ...inner, ...out.slice(k)];
      }
      return out.slice(0, VK.MAX_STACK);
    }
    const deepAt = (x, y) => { const top = document.elementFromPoint(x, y); return top ? deepStack([top], x, y)[0] : null; };
    // The same inert ad classification must decide counting, hover and the actual right-click target.
    const emptyAdVideo = v => v?.tagName === 'VIDEO' && Boolean(v.closest('[data-testid="ad-container"]')?.closest('.ads-container.hidden')) &&
      !(v.currentSrc || v.getAttribute('src') || v.srcObject || v.querySelector('source[src]'));
    // The centered clip item: exactly one item covers the viewport's middle, its wrapper's data-snap-key is unique and names the clip, and the wrapper holds one video.
    function activeClip() {
      if (!MENU_ONLY || !CLIP_PAGE.test(location.pathname)) return null;
      const all = Array.from(document.querySelectorAll(CLIP_ITEM)), mid = window.innerHeight / 2;
      const items = all.filter((i) => { const r = i.getBoundingClientRect(); return r.height > 0 && r.top <= mid && r.bottom >= mid; });
      if (items.length !== 1) return null;
      const item = items[0], wrapper = item.parentElement, key = wrapper?.getAttribute('data-snap-key') || '';
      if (!/^-?\d{1,12}_\d{1,12}$/.test(key) || wrapper.querySelectorAll(CLIP_ITEM).length !== 1 ||
          all.filter((i) => i.parentElement?.getAttribute('data-snap-key') === key).length !== 1) return null;
      const videos = Array.from(wrapper.querySelectorAll('video')).filter((v) => !emptyAdVideo(v));
      return videos.length === 1 && item.contains(videos[0]) && videos[0].closest('[data-snap-key]') === wrapper
        ? { item, wrapper, video: videos[0], route: `clip${key}` } : null;
    }
    function clipVisible(c) {
      if (!c || document.hidden) return false;
      const r = visibleOf(c.video), top = r && deepAt((r.left + r.right) / 2, (r.top + r.bottom) / 2);
      return Boolean(top && c.item.contains(top) && !modalOf(top));
    }
    // The video card a node belongs to, or null: the nearest thumbnail link above it (the hover preview player is inside that link, a neighbour, the channel avatar and the title are not), whose
    // address is this origin's /video-OID_VID with at most one access value, in a card layout that has exactly this one thumbnail link and no other video address, no live badge and one image.
    function cardOf(el) {
      if (!MENU_ONLY) return null;
      let a = null;
      for (let p = el, n = 0; p && n < 2 * VK.DEPTH; p = up(p), n++) if (p.tagName === 'A' && p.getAttribute('data-testid') === 'video_card_thumb') { a = p; break; }
      const layout = a && a.closest(CARD), u = a && urlOf(a.getAttribute('href') || ''), m = u && u.hostname === location.hostname ? CARD_VIDEO.exec(u.pathname) : null;
      if (!layout || !m || modalOf(a) || layout.querySelectorAll(THUMB).length !== 1 || layout.querySelector('[data-testid="icon_live_badge"]')) return null;
      const keys = [...u.searchParams.keys()];
      if (keys.length > 1 || (keys.length === 1 && (keys[0] !== 'list' || !ACCESS.test(u.searchParams.get('list') || '')))) return null;
      for (const l of layout.querySelectorAll('a[href]')) { const v = urlOf(l.getAttribute('href') || ''), id = v && v.hostname === location.hostname ? CARD_VIDEO.exec(v.pathname) : null; if (id && id[1] !== m[1]) return null; }
      const imgs = a.querySelectorAll('img');
      return imgs.length === 1 ? { layout, anchor: a, img: imgs[0], id: m[1], link: a.getAttribute('href') } : null;
    }
    function cardSnapshot(el) {
      const c = el && el.tagName === 'IMG' ? cardOf(el) : null;
      if (!c || c.img !== el) return null;
      return { elRef: new WeakRef(el), anchorRef: new WeakRef(c.anchor), kind: 'card', src: String(el.currentSrc || el.src || ''), route: c.id, link: c.link, chain: [], key: '', ownerRef: new WeakRef(c.layout), href: location.href, count: 0, author: null };
    }
    // Optional posting account for author folders; description links can name other accounts or page routes.
    function clipAuthor(item) {
      const ids = new Map();
      for (const a of item.querySelectorAll('a[href]')) {
        if (a.closest('[data-testid="showmoretext"]')) continue;
        let p = '';
        try { const u = new URL(a.getAttribute('href'), location.href); if (u.hostname === location.hostname) p = u.pathname.replace(/^\/@/, '/'); } catch (_) {}
        const acc = p && ACCOUNT_LINK.vk(p, a);
        if (acc && (!ids.has(acc.id) || acc.name.length > ids.get(acc.id).name.length)) ids.set(acc.id, acc);
      }
      return ids.size === 1 ? [...ids.values()][0] : null;
    }
    // every <video> of a subtree, including those in readable roots of its elements (three levels); null = too many nodes or deeper roots
    function playersIn(node) {
      const out = [], scan = (n, depth) => {
        const all = n.querySelectorAll('*');
        if (all.length > 4000) return false;
        const own = n.nodeType === 1 ? rootOf(n) : null;
        if (own && (depth >= 2 || !scan(own, depth + 1))) return false;
        for (const el of all) {
          if (el.tagName === 'VIDEO' && !emptyAdVideo(el)) out.push(el);
          const r = rootOf(el);
          if (r && (depth >= 2 || !scan(r, depth + 1))) return false;
        }
        return true;
      };
      return scan(node, 0) ? out : null;
    }
    // VK-VIDEO-02: the video identities an element itself declares (its data-video value, or its own /video link), never digits found elsewhere
    function declaredVideos(el) {
      const ids = new Set(), dv = /^(-?\d{1,12})_(\d{1,12})$/.exec(el.getAttribute('data-video') || ''), r = el.tagName === 'A' ? routeOf(el) : null;
      if (dv) ids.add(`video${dv[1]}_${dv[2]}`);
      if (r && r.kind === 'video') ids.add(r.id);
      return ids;
    }
    // The video a blob/MSE player of this page shows: the identity its nearest declaring ancestor names (within its post), else the one video its post owns when the post holds exactly
    // this one player, else (no post: an opened video) the video the page address names when the page holds exactly one player. Two identities, a repost or a comment: none.
    // VK-VIDEO-04: { route, link, container } or null. Inside a post the nearest composed ancestor that declares a video (its own data-video, or owned declaring elements in it,
    // such as the hidden poster link beside the player) decides: exactly one identity and exactly this one player, and every declaring link of it with the same address (its access
    // context). The link is kept so the worker asks for that video with the link's own access context.
    const routeFailures = new WeakMap();
    function playerRoute(v) {
      const found = ownerOf(v), root = found && !otherPost(v, found.root, found.key) && !inComment(v, found.root, found.key) ? found.root : null;
      let depth = 0;
      const refuse = (reason, count = 0, items = 0) => {
        if (routeFailures.get(v) !== reason) { routeFailures.set(v, reason); DBG.log('vk.inline', 'identity', 'refused', reason, { depth, count, items, linked: !!root }, { lvl: 'debug' }); }
        return null;
      };
      if (found && !root) return refuse('OWNER');
      if (MENU_ONLY && CLIP_PAGE.test(location.pathname)) { const c = activeClip(); return c && c.video === v && clipVisible(c) ? { route: c.route, link: null, container: c.wrapper } : refuse('CLIP'); }
      let pageContainer = null;
      if (playerPage()) {
        // A lone recommendation can be the only video while the main player loads; count alone cannot lend it the page identity.
        let container = false, controls = false;
        for (let p = v, n = 0; p && p !== document.body && n < 2 * VK.DEPTH; p = up(p), n++) {
          if (p.matches(`${CARD}, ${THUMB}, .ads-container, [data-testid="ad-container"]`)) return refuse('PAGE_PLAYER_OWNER');
          if (p.matches('.video-container')) container = true;
          if (p.matches('.keyboard-controls')) controls = true;
          if (!pageContainer && p.tagName === 'VK-VIDEO-PLAYER') pageContainer = p;
        }
        if (!v.matches('video.player-media') || !pageContainer || !container || !controls) return refuse('PAGE_PLAYER_STRUCTURE');
      }
      // A rejected post (repost or ambiguous identity) cannot borrow the opened page's identity.
      if (!found) for (let p = up(v), n = 0; p && p !== document.body && n < VK.DEPTH; p = up(p), n++) if (postIdentity(p)) return refuse('OWNER');
      let selected = null;
      for (let p = up(v), n = 0; p && p !== document.body && n < VK.DEPTH; p = up(p), n++) {
        depth = n + 1;
        const ids = declaredVideos(p), links = p.tagName === 'A' && routeOf(p)?.kind === 'video' ? [p] : []; // a declaring link may wrap the player itself
        if (root) for (const d of p.querySelectorAll('[data-video], a[href]')) {
          const o = ownerOf(d);
          if (!o || o.root !== root || otherPost(d, root, found.key) || inComment(d, root, found.key)) continue;
          for (const id of declaredVideos(d)) ids.add(id);
          if (d.tagName === 'A' && routeOf(d)?.kind === 'video') links.push(d);
        }
        if (!ids.size) { if (p === root) break; continue; }
        const players = playersIn(p);
        if (!players) return refuse('TREE_BUDGET', 0, ids.size);
        if (new Set(links.filter((a) => !selected || routeOf(a)?.id === selected.route).map((a) => a.getAttribute('href'))).size > 1) return refuse('ACCESS_CONFLICT', players.length, ids.size);
        if (ids.size !== 1 || players.length !== 1 || players[0] !== v) {
          if (selected && !links.some((a) => routeOf(a)?.id === selected.route)) break;
          return refuse(ids.size !== 1 ? 'MULTIPLE_IDS' : 'PLAYER_COUNT', players.length, ids.size);
        }
        const route = [...ids][0];
        if (selected && selected.route !== route) return refuse('IDENTITY_CHANGED', players.length, ids.size);
        // A nearer data-video proves identity, but its enclosing attachment may hold the selected link's required access context.
        if (links.length) { routeFailures.delete(v); return { route, link: links[0], container: p }; }
        if (!selected) selected = { route, link: null, container: p };
        if (p === root) break;
      }
      if (selected) { routeFailures.delete(v); return selected; }
      if (root) return refuse('NO_DECLARATION');
      const z = new URLSearchParams(location.search).get('z') || '', m = ATTACHMENT.exec(location.pathname) || /^(video)(-?\d{1,12})_(\d{1,12})(?:\/|$)/.exec(z);
      if (!m || m[1] !== 'video') return refuse('NO_DECLARATION');
      const players = playersIn(document.body);
      if (!players) return refuse('TREE_BUDGET');
      if (players.length !== 1 || players[0] !== v) return refuse('PLAYER_COUNT', players.length);
      routeFailures.delete(v);
      return { route: `video${m[2]}_${m[3]}`, link: null, container: pageContainer };
    }
    // what a media element is for a control: a direct file, a proven player, a poster in a /video link (its tile), a photo; '' = nothing
    function kindOf(el) {
      if (el.tagName === 'VIDEO') return directVideo(el) ? 'video' : (playerRoute(el) ? 'player' : '');
      if (el.tagName !== 'IMG') return '';
      const r = routeOf(anchorOf(el));
      if (r && r.kind === 'video') { const b = el.getBoundingClientRect(); return b.width >= VK.MIN_W && b.height >= VK.MIN_H ? 'tile' : ''; }
      return photoOk(el) && (!r || r.kind === 'photo') ? 'photo' : '';
    }
    // kindOf for the inline controls: on the opened vkvideo.ru page a direct progressive file is still that page's player (snapshot proves it with playerRoute, saved by the page identity like before).
    // The browser menu keeps kindOf: it reads that file as a direct video and leaves it to the ordinary menu path.
    const inlineKind = (el) => { const kind = kindOf(el); return kind === 'video' && playerPage() ? 'player' : kind; };

    // ---- the post: an exact identity the page itself declares on the post box (never the page address) ----
    function postIdentity(el) {
      const ids = new Set();
      for (const name of ['id', 'data-post-id', 'data-post', 'data-wall-post-id']) {
        const m = /^(?:wall|post)?(-?\d{1,12}_\d{1,12})$/.exec(el.getAttribute(name) || '');
        if (m) ids.add(m[1]);
      }
      return ids.size === 1 ? [...ids][0] : (ids.size ? 'ambiguous' : '');
    }
    // { root, key } of the post a media element belongs to, or null. The nearest identity decides: a post nested in a post (a repost, nesting level above 0) and an ambiguous identity own
    // nothing here. VK repeats the key on inner elements of the same post, so the owner is the highest unbroken ancestor that names the same key.
    function ownerOf(el) {
      let key = '', root = null;
      for (let p = up(el), n = 0; p && p !== document.body && p !== document.documentElement && n < VK.DEPTH; p = up(p), n++) {
        const id = postIdentity(p);
        if (!id) continue;
        if (id === 'ambiguous') return null;
        if (root && id !== key) break;
        if ((p.getAttribute('data-post-nesting-lvl') || '0') !== '0') return null;
        if (!root) key = id;
        root = p;
      }
      return root ? { root, key } : null;
    }
    // a comment or reply of this post (an id that extends the post key, key_COMMENT): its attachments are not the post's
    function inComment(el, root, key) {
      const re = new RegExp('(?<![0-9-])' + key + '_[0-9]');
      for (let p = el; p && p.nodeType === 1; p = up(p)) {
        for (const name of p.getAttributeNames()) { const v = p.getAttribute(name) || ''; if (v.length <= 600 && re.test(v)) return true; }
        if (p === root) break;
      }
      return false;
    }
    // another post nested in the owner (a repost): an attribute value that names a post other than this one
    const OTHER_POST = /(?:wall|post)(-?\d{1,12})_(\d{1,12})/g;
    function otherPost(el, root, key) {
      for (let p = el; p && p.nodeType === 1; p = up(p)) {
        for (const name of p.getAttributeNames()) {
          const v = p.getAttribute(name) || '';
          if (v.length > 600) continue;
          for (const m of v.matchAll(OTHER_POST)) if (`${m[1]}_${m[2]}` !== key) return true;
          const exact = /post|copy/i.test(name) && /^(-?\d{1,12})_(\d{1,12})$/.exec(v); // a whole value that is an id, never digits found inside a tracking code
          if (exact && v !== key) return true;
        }
        if (p === root) break;
      }
      return false;
    }

    // ---- the list of the post: what is proven, never guessed ----
    // the list of the click that is being prepared (one synchronous pass): every item is snapshotted against the same enumeration
    let session = null;
    let why = { code: '', n: 0 };
    const refuse = (code, n = 0) => { why = { code, n }; return null; };
    // a short-lived memo for the plans of a shown control (a structure change is seen within COUNT_MS); a click or an admission always scans afresh
    const memo = new WeakMap();
    function listOf(root, key) {
      if (session && session.root === root && session.key === key) return session.items;
      const m = memo.get(root), now = Date.now();
      if (m && m.key === key && now - m.at < VK.COUNT_MS) { why = m.why; return m.items; }
      const items = scan(root, key);
      memo.set(root, { key, at: now, items, why });
      return items;
    }
    const countOf = (el, snap) => {
      const root = snap.ownerRef.deref(), items = root && snap.key ? listOf(root, snap.key) : null;
      return items && items.length >= 2 && items.some((i) => i.el === el) ? items.length : 0;
    };

    // [{ el, kind: 'photo'|'video'|'tile', id, link }] in the order the page declares, or null when the list cannot be proven (the reason is in `why`)
    function scan(root, key) {
      if (!root || typeof root.querySelectorAll !== 'function') return refuse('NO_ROOT');
      const anchors = Array.from(root.querySelectorAll('a[href]'));
      if (anchors.length > VK.ANCHORS) return refuse('TOO_MANY_LINKS', anchors.length);
      // this post's own: its nearest identity is this root (not a repost), and it is neither a comment nor named for another post
      const owned = (n) => { const o = ownerOf(n); return Boolean(o) && o.root === root && !otherPost(n, root, key) && !inComment(n, root, key); };
      const items = [], seen = new Set(), claimed = new Set();
      for (const a of anchors) {
        const r = routeOf(a), media = r ? Array.from(a.querySelectorAll('img, video')) : [];
        if (!r || !media.length || !owned(a)) continue; // a text link is no attachment; a nested post's or a comment's media is not this post's
        if (/(?:^|\s)\+\d{1,3}(?:\s|$)/.test(a.textContent || '')) return refuse('OVERFLOW_TILE'); // a "+N" tile hides more attachments
        const videos = media.filter((m) => m.tagName === 'VIDEO'), imgs = media.filter((m) => m.tagName === 'IMG');
        let el = null, kind = 'photo';
        if (r.kind === 'photo') {
          if (videos.length || imgs.length !== 1 || !photoDeclared(imgs[0])) return refuse('PHOTO_TILE', items.length);
          el = imgs[0];
        } else {
          el = videos.length === 1 ? videos[0] : (!videos.length && imgs.length === 1 ? imgs[0] : null);
          if (!el) return refuse('TILE_STRUCTURE', items.length);
          kind = el.tagName === 'VIDEO' && directVideo(el) ? 'video' : 'tile';
        }
        if (seen.has(r.id)) return refuse('DUPLICATE', items.length); // the same attachment twice: the structure is not understood
        seen.add(r.id);
        for (const m of media) claimed.add(m);
        items.push({ el, kind, id: r.id, link: a });
      }
      for (const m of root.querySelectorAll('img, video')) { // media that no attachment link claims: unknown structure, never a guess
        if (claimed.has(m) || !owned(m)) continue;
        if (m.tagName === 'VIDEO' || photoDeclared(m)) return refuse('UNCLAIMED_MEDIA', items.length);
      }
      if (items.length > VK.BATCH_MAX) return refuse('OVER_CAP', items.length);
      if (!items.length) return refuse('NO_ATTACHMENT');
      // Completeness: the attachments must be exactly the members of ONE declared group. Rendered thumbnails or a visible "1/N" badge alone are not a list.
      const outer = (list) => list.filter((n) => owned(n) && !list.some((o) => o !== n && o.contains(n)));
      const carousels = outer(Array.from(root.querySelectorAll('.attachmentCarousel, [data-testid="gallery"]')));
      const tiles = Array.from(root.querySelectorAll('[data-testid="media-grid-item"]')).filter(owned);
      if (carousels.length + (tiles.length ? 1 : 0) > 1) return refuse('MULTIPLE_GROUPS', items.length);
      if (carousels.length) return carouselList(carousels[0], items);
      if (tiles.length) return gridList(tiles, items);
      return items.length === 1 ? items : refuse('LOOSE_ATTACHMENT', items.length);
    }
    // a carousel proves its list when every slide says "k of N" (the same N, in order), exactly N slides are rendered and each holds one attachment; a badge may only agree
    function carouselList(carousel, items) {
      const slides = Array.from(carousel.querySelectorAll('[data-testid^="carousel-slide-"]')).filter((s) => SLIDE.test(s.getAttribute('data-testid')));
      if (!slides.length) return refuse('LAZY_SLIDES', 0);
      let total = 0;
      for (const [k, s] of slides.entries()) {
        const index = Number(SLIDE.exec(s.getAttribute('data-testid'))[1]), pos = POSITION.exec((s.getAttribute('aria-label') || '').trim());
        if (index !== k) return refuse('SLIDE_ORDER', slides.length);
        if (!pos || Number(pos[1]) !== index + 1 || (s.hasAttribute('data-index') && s.getAttribute('data-index') !== String(index))) return refuse('SLIDE_LABEL', slides.length);
        if (total && Number(pos[2]) !== total) return refuse('COUNT_MISMATCH', slides.length);
        total = Number(pos[2]);
      }
      if (slides.length !== total) return refuse('LAZY_SLIDES', slides.length); // fewer slides rendered than the carousel declares
      const badge = carousel.querySelector('[data-testid="carousel-counter"]'), shown = badge ? POSITION.exec((badge.textContent || '').trim()) : null;
      if (shown && Number(shown[2]) !== total) return refuse('COUNT_MISMATCH', slides.length);
      const out = [];
      for (const [k, s] of slides.entries()) {
        const mine = items.filter((i) => s.contains(i.link));
        if (mine.length !== 1) return refuse(mine.length ? 'SLIDE_STRUCTURE' : 'LAZY_SLIDE', k); // an empty slide is a slide the page has not rendered yet
        out.push(mine[0]);
      }
      return out.length === items.length ? out : refuse('LOOSE_ATTACHMENT', items.length);
    }
    // a media grid proves its list when it is the only grid and every tile holds one attachment (a tile with none, for instance a "+N" tile, is an unknown remainder)
    function gridList(tiles, items) {
      const grids = new Set(tiles.map((t) => t.closest('[data-testid="media-grid"]')));
      if (grids.size !== 1 || grids.has(null)) return refuse('MULTIPLE_GROUPS', items.length);
      const out = [];
      for (const [k, t] of tiles.entries()) {
        if (/\+\d/.test(t.textContent || '')) return refuse('OVERFLOW_TILE', k);
        const mine = items.filter((i) => t.contains(i.link));
        if (mine.length !== 1) return refuse('GRID_ITEM', k);
        out.push(mine[0]);
      }
      return out.length === items.length ? out : refuse('LOOSE_ATTACHMENT', items.length);
    }

    // ---- identity ----
    // { elRef, anchorRef, kind, src, route, key, ownerRef, href, count }; `counted` false builds only the identity (the cheap part)
    function snapshot(el, kind, counted = true) {
      try {
        if (!el || typeof el.getBoundingClientRect !== 'function') return null;
        if (kind === 'card') return cardSnapshot(el);
        const anchor = anchorOf(el), route = anchor ? routeOf(anchor) : null;
        if (kind === 'photo') { if (el.tagName !== 'IMG' || !photoDeclared(el) || (route && route.kind !== 'photo')) return null; }
        else if (kind === 'video') { if (el.tagName !== 'VIDEO' || !directVideo(el)) return null; }
        else if (kind === 'tile') { if (!route || route.kind === 'photo' || (el.tagName !== 'IMG' && el.tagName !== 'VIDEO')) return null; } // a list item, or a poster in a /video link
        else if (kind === 'player') { if (el.tagName !== 'VIDEO' || (directVideo(el) && !playerPage())) return null; } // the opened vkvideo.ru page may show its proven player from a direct file
        else return null;
        const player = kind === 'player' ? playerRoute(el) : null;
        if (kind === 'player' && !player) return null;
        const found = ownerOf(el), root = found && !otherPost(el, found.root, found.key) && !inComment(el, found.root, found.key) ? found.root : null;
        // the link that declares the selected attachment; a shadow-contained player's author is read through its own poster image in the post
        const declaring = player ? player.link : anchor, chain = [];
        if (player && player.container) for (let p = el; p && p !== player.container; p = up(p)) { if (chain.length === 2 * VK.DEPTH) return null; chain.push(new WeakRef(p)); }
        const authorOf = player && player.link && player.link.querySelectorAll('img').length === 1 ? player.link.querySelector('img') : el;
        const clipOwner = player && player.route.startsWith('clip') ? player.container : null; // a clip's owner is its wrapper, not a post
        const snap = { elRef: new WeakRef(el), anchorRef: declaring ? new WeakRef(declaring) : null, kind, src: String(el.currentSrc || el.src || ''), route: player ? player.route : (route ? route.id : ''), link: declaring && (kind === 'tile' || kind === 'player') ? String(declaring.getAttribute('href') || '') : '', chain, key: root ? found.key : '', ownerRef: clipOwner || root ? new WeakRef(clipOwner || root) : NO_OWNER, href: location.href, count: 0, author: clipOwner ? clipAuthor(clipOwner) : (root ? postAuthorOf(authorOf, root) : null) };
        if (counted && !root) listNote(el, 'NO_ROOT', 0);
        if (counted && root && kind !== 'tile') {
          const items = listOf(root, snap.key);
          if (!items) listNote(el, why.code || 'NO_LIST', why.n);
          snap.count = items && items.length >= 2 && items.some((i) => i.el === el) ? items.length : 0;
        }
        return snap;
      } catch (_) { return null; }
    }
    function same(a, b) {
      return Boolean(a && b) && a.elRef.deref() === b.elRef.deref() && (a.anchorRef ? a.anchorRef.deref() : null) === (b.anchorRef ? b.anchorRef.deref() : null) && a.kind === b.kind && a.src === b.src &&
        a.route === b.route && a.link === b.link && a.chain.length === b.chain.length && a.chain.every((r, i) => r.deref() === b.chain[i].deref()) &&
        a.key === b.key && a.ownerRef.deref() === b.ownerRef.deref() && a.href === b.href && JSON.stringify(a.author) === JSON.stringify(b.author);
    }
    function holds(snap) {
      try {
        const el = snap.elRef.deref();
        if (!el || el.isConnected === false || (snap.ownerRef.deref() && snap.ownerRef.deref().isConnected === false)) return false;
        return same(snap, snapshot(el, snap.kind, false));
      } catch (_) { return false; }
    }

    function visibleOf(el) {
      try {
        const r = el.getBoundingClientRect();
        let left = Math.max(r.left, 0), top = Math.max(r.top, 0), right = Math.min(r.right, window.innerWidth), bottom = Math.min(r.bottom, window.innerHeight), clip = null, reached = false;
        for (let p = el, n = 0; p && n < VK.DEPTH; p = up(p), n++) {
          const cs = window.getComputedStyle(p);
          if (cs.display === 'none' || cs.visibility === 'hidden' || cs.visibility === 'collapse' || cs.opacity === '0') return null;
          if (p !== el) {
            const x = /^(?:hidden|clip|auto|scroll|overlay)$/.test(cs.overflow) || /^(?:hidden|clip|auto|scroll|overlay)$/.test(cs.overflowX);
            const y = /^(?:hidden|clip|auto|scroll|overlay)$/.test(cs.overflow) || /^(?:hidden|clip|auto|scroll|overlay)$/.test(cs.overflowY);
            if (x || y) {
              const box = p.getBoundingClientRect(); clip ||= p;
              if (x) { left = Math.max(left, box.left); right = Math.min(right, box.right); }
              if (y) { top = Math.max(top, box.top); bottom = Math.min(bottom, box.bottom); }
            }
          }
          if (p === document.body || p === document.documentElement) { reached = true; break; }
        }
        return reached && right > left && bottom > top ? { left, top, right, bottom, clip } : null;
      } catch (_) { return null; }
    }

    // ---- placement: a corner of the media's own frame, clear of gallery controls ----
    // The frame is the nearest ancestor that clips its content (a slide, a tile); a scroller or the page is not a frame. The corner of the frame must be visible: scrolled out of the viewport,
    // clipped by a scroller or a carousel, under a site header or covered by anything that is not the post's own means no control, never a control shifted to a visible edge.
    function frameOf(el) {
      for (let p = el.parentElement, n = 0; p && p !== document.body && p !== document.documentElement && n < VK.DEPTH; p = p.parentElement, n++) {
        const cs = window.getComputedStyle(p);
        if (/^(?:hidden|clip)$/.test(cs.overflow) || /^(?:hidden|clip)$/.test(cs.overflowX) || /^(?:hidden|clip)$/.test(cs.overflowY)) return p;
      }
      return null;
    }
    const scrolls = (cs) => /(?:^|\s)(?:auto|scroll|overlay)(?:\s|$)/.test(`${cs.overflow} ${cs.overflowX} ${cs.overflowY}`);
    // The container: the group's own root (a carousel, a media grid) when it is positioned and holds the control's box, else the nearest positioned ancestor that is not a link, is not
    // inside one and holds the box, no further than the post. The group root comes first because the carousel's arrow layers are its children while a sliding track is a stacking context of
    // its own: only a control in the root's context is above the layers. A scroller between the media and its container would not move the control with the media. Without such a
    // container the page itself is the container, when nothing scrolls on the way up. `unreachable` holds containers in which the control was found under another layer of the post.
    const unreachable = new WeakSet();
    function containerOf(el, scope, box) {
      const fit = (p) => {
        if (unreachable.has(p) || p.closest('a')) return null;
        const cs = window.getComputedStyle(p);
        if (!cs.position || cs.position === 'static') return null;
        const cr = p.getBoundingClientRect();
        if (!(cr.width > 0 && cr.height > 0 && cr.left <= box.left + VK.TOL && cr.top <= box.top + VK.TOL && cr.right >= box.right - VK.TOL && cr.bottom >= box.bottom - VK.TOL)) return null;
        // a scaled or rotated container: local pixels no longer equal viewport pixels
        if (typeof p.offsetWidth === 'number' && p.offsetWidth > 0 && Math.abs(cr.width - p.offsetWidth) > 2) return null;
        return { host: p, left: Math.round(box.left - cr.left - (p.clientLeft || 0) + (p.scrollLeft || 0)), top: Math.round(box.top - cr.top - (p.clientTop || 0) + (p.scrollTop || 0)) };
      };
      const group = el.closest('.attachmentCarousel, [data-testid="gallery"], [data-testid="media-grid"]');
      if (group && group !== scope && scope && scope.contains(group)) {
        let clear = true;
        for (let q = el.parentElement, n = 0; q && q !== group && n < VK.DEPTH; q = q.parentElement, n++) if (scrolls(window.getComputedStyle(q))) { clear = false; break; }
        const spot = clear ? fit(group) : null;
        if (spot) return spot;
      }
      let p = el.parentElement;
      for (let n = 0; p && n < VK.DEPTH; p = p.parentElement, n++) {
        if (p === document.body || p === document.documentElement) break;
        const spot = fit(p);
        if (spot) return spot;
        if (scrolls(window.getComputedStyle(p))) return null;
        if (p === scope) break;
      }
      for (; p && p !== document.documentElement; p = p.parentElement) if (scrolls(window.getComputedStyle(p))) return null;
      const body = document.body || document.documentElement, at = window.getComputedStyle(body).position;
      if (at && at !== 'static') { const br = body.getBoundingClientRect(); return { host: body, left: Math.round(box.left - br.left - (body.clientLeft || 0)), top: Math.round(box.top - br.top - (body.clientTop || 0)) }; }
      return { host: body, left: Math.round(box.left + (window.scrollX || 0)), top: Math.round(box.top + (window.scrollY || 0)) };
    }
    // { vis, at, host, left, top, w, h, sig } or null when no safe place can be proven. `at` is where the control is on the page, `left`/`top` its offset inside `host`.
    function placeOf(el, w, h, scope, inset = VK.INSET) {
      try {
        const vis = visibleOf(el);
        if (!vis) return null;
        const r = el.getBoundingClientRect(), frame = frameOf(el), f = frame ? frame.getBoundingClientRect() : null;
        const L = f ? Math.max(r.left, f.left) : r.left, T = f ? Math.max(r.top, f.top) : r.top;
        const rightEdge = f ? Math.min(r.right, f.right) : r.right, bottomEdge = f ? Math.min(r.bottom, f.bottom) : r.bottom, R = Math.min(rightEdge, vis.right), B = Math.min(bottomEdge, vis.bottom);
        if (vis.right < rightEdge - VK.TOL || vis.top > T + VK.TOL) return null; // the corner itself is not visible
        if (!(R - L >= Math.max(minWidthOf(el), w + 2 * inset)) || !(B - T >= Math.max(VK.MIN_H, h + 2 * inset))) return null;
        const gallery = el.closest('.attachmentCarousel, [data-testid="gallery"]');
        let rightLimit = rightEdge;
        if (gallery && (!scope || scope.contains(gallery))) {
          // The counter can mount after the media.
          rightLimit -= 48;
          const overlays = gallery.querySelectorAll('[data-testid="carousel-counter"], [aria-live], span, button, [role="button"]');
          for (let i = 0; i < Math.min(overlays.length, VK.ANCHORS); i++) {
            const node = overlays[i];
            if (node.closest('.attachmentCarousel, [data-testid="gallery"]') !== gallery ||
                (!node.matches('[data-testid="carousel-counter"], button, [role="button"]') && !/^\d{1,3}\s*(?:\/|из|of)\s*\d{1,3}$/.test((node.textContent || '').trim()))) continue;
            const b = node.getBoundingClientRect();
            if (!(b.width > 0 && b.width <= (rightEdge - L) / 2 && b.height > 0 && b.height <= 64 && b.left >= L && b.right <= rightEdge + VK.TOL && b.top >= T - VK.TOL && b.top < T + h + 2 * inset)) continue;
            if (b.right > rightLimit - w - 2*inset) rightLimit = Math.min(rightLimit, b.left - inset);
          }
        }
        const tile = el.closest('[data-testid="primary-attachment-photo"], [data-testid="media-grid-item"]');
        const c = VK.CORNER, card = scope || (tile && tile.closest('.attachmentCarousel')) || tile || anchorOf(el) || vis.clip || el.parentElement;
        if (typeof document.elementFromPoint === 'function') {
          // VK's zero-size photo link excludes the carousel's full-height navigation layers: they and the post's other layers are its own, a foreign layer or dialog is not.
          for (const [px, py] of [[L + c, T + c], [R - c, T + c], [R - c, B - c]]) {
            const t = document.elementFromPoint(px, py);
            if (!t || (t.closest(MODAL) && !t.closest(MODAL).contains(el))) return null;
            // the standalone player's rounded corner shows the page behind it (signed-in check 2026-10-19): an ancestor there covers nothing
            if (ctl.own(t) || t === el || (card && typeof card.contains === 'function' && card.contains(t)) || (playerPage() && t.contains(el))) continue;
            return null;
          }
        }
        const box = mediaCorner({left:L,top:T,right:rightEdge,bottom:bottomEdge},vis,w,h,inset,preferredCorners(TOP_RIGHT,ctl,el),b=>
          (b.top !== T + inset || b.right <= rightLimit) && cornerHits(b,hit=>{
            if (mediaHit(hit,el,card,ctl.own)) return true;
            const arrow = hit?.closest?.('[data-testid="carousel-arrow-prev"],[data-testid="carousel-arrow-next"]');
            if (!gallery || !arrow || !gallery.contains(arrow)) return false;
            const area = arrow.getBoundingClientRect(), center = area.top + area.height / 2;
            return area.height > 64 && (b.bottom <= center - 24 || b.top >= center + 24);
          }));
        if (!box) return null;
        const {left,top} = box;
        let spot = containerOf(el, scope, box);
        // The control is attached where it is proven: if any corner or its centre then hits another layer of the post, nobody can click it there. That container is not used again for this page; a layer
        // that is not the post's own (a dialog, a header) just hides the control.
        const under = (s) => {
          const mine = ctl.st.host;
          if (!s || !mine || mine.isConnected === false || mine.parentElement !== s.host || typeof document.elementFromPoint !== 'function') return null;
          if (Math.abs(parseFloat(mine.style.left) - s.left) > VK.TOL || Math.abs(parseFloat(mine.style.top) - s.top) > VK.TOL) return null; // it is not there yet: nothing to test
          for (const [px, py] of [[left + VK.CORNER, top + VK.CORNER], [left + w - VK.CORNER, top + VK.CORNER], [left + VK.CORNER, top + h - VK.CORNER], [left + w - VK.CORNER, top + h - VK.CORNER], [left + w / 2, top + h / 2]]) {
            const hit = document.elementFromPoint(px, py);
            if (hit && !ctl.own(hit)) return hit;
          }
          return null;
        };
        const hit = under(spot);
        if (hit) {
          if (!(scope && scope.contains(hit))) return null;
          unreachable.add(spot.host);
          spot = containerOf(el, scope, box);
        }
        if (!spot) return null;
        // what can move or resize the place without a scroll: the corner's distance to every clip, the frame's size and the offset; a scroll changes none of it
        const sig = [vis.left - L, vis.top - T, vis.right - rightEdge, vis.bottom - bottomEdge, rightEdge - L, bottomEdge - T, spot.left, spot.top, w, h].map(Math.round).join(',');
        return { vis, at: { left, top }, host: spot.host, left: spot.left, top: spot.top, w, h, corner:box.corner, sig };
      } catch (_) { return null; }
    }
    // where the shown control is, inside its container
    function shownAt() {
      const h = ctl.st.host;
      if (!h || h.isConnected === false || !h.parentElement) return null;
      return { host: h.parentElement, left: parseFloat(h.style.left), top: parseFloat(h.style.top), w: parseFloat(h.style.width), h: parseFloat(h.style.height) };
    }
    // the media still is where the control was shown: the same container and the same offset in it (a scroll moves both, so it never counts as a move)
    function atPlace(el, snap, shown) {
      if (!shown || !el) return false;
      return [VK.INSET, VK.TIGHT].some((inset) => {
        const lay = placeOf(lightOf(el), shown.w, shown.h, snap.ownerRef.deref(), inset);
        return Boolean(lay) && lay.host === shown.host && Math.abs(lay.left - shown.left) <= VK.TOL && Math.abs(lay.top - shown.top) <= VK.TOL;
      });
    }
    // A post with several proven attachments always keeps both explicit actions: the labelled pair, else two icons (the count on the second), else the icons with a tighter inset (a 90px
    // thumbnail); a tile that cannot hold even that keeps the single "Save this".
    function plan(el, snap, n = countOf(el, snap)) {
      const scope = snap.ownerRef.deref(), at = lightOf(el); // a shadow-contained player is placed over its document-tree host
      if (n >= 2) {
        const album = albumPlan(VK, n, (w, h) => placeOf(at, w, h, scope) || placeOf(at, w, h, scope, VK.TIGHT));
        if (album) return album;
      }
      const { w, h } = controlSize(VK);
      const lay = placeOf(at, w, h, scope);
      return lay ? { n: 0, compact: false, lay } : null;
    }

    // ---- descriptors and proofs ----
    // Linked video tiles pass their exact page identity; the worker resolves and verifies the file separately.
    function describe(snap, bind) {
      if (snap.kind === 'card') { // the card's own link as frozen (its access value included): the video is resolved from its address, the thumbnail is never saved
        const page = urlOf(snap.link);
        if (!page || page.hostname !== location.hostname || page.pathname.replace(/\/$/, '') !== '/' + snap.route) return { ok: false, reason: 'UNSUPPORTED_SOURCE' };
        return { ok: true, media: { kind: 'video-page', url: page.href, id: snap.route, author: null } };
      }
      // a poster or a player: the declaring link as frozen (its access context included), else the bare page address of the proven video; never the blob
      if (snap.kind === 'tile' || (snap.kind === 'player' && snap.link)) {
        const page = urlOf(snap.link);
        if (!snap.route.startsWith('video') || !page || page.pathname.replace(/\/$/, '') !== '/' + snap.route) return { ok: false, reason: 'UNSUPPORTED_SOURCE' };
        const media = { kind: 'video-page', url: page.href, id: snap.route, author:snap.author };
        return { ok: true, media: bind ? { ...media, ...bind } : media };
      }
      if (snap.kind === 'player') {
        const opened = urlOf(snap.href);
        const media = { kind: 'video-page', url: opened && opened.pathname.replace(/\/$/, '') === '/' + snap.route ? opened.href : `${location.origin}/${snap.route}`, id: snap.route, author:snap.author };
        return { ok: true, media: bind ? { ...media, ...bind } : media };
      }
      const media = { kind: snap.kind, url: snap.src, id: snap.route, author:snap.author };
      if (snap.kind === 'photo' && snap.key) media.postUrl = `${location.origin}/wall${snap.key}`;
      return { ok: true, media: bind ? { ...media, ...bind } : media };
    }
    // The browser menu (VK-VIDEO-02). At a real contextmenu event (the right-click or the keyboard menu key) this document freezes which video the pressed node selects: the player
    // itself, a poster in a /video link, or a layer that covers the one player of its post (a box no larger than that player). When the worker asks (VK_MENU_VIDEO, once), the same
    // video must still be there: same node, same identity, same source, same post and page. 'NOT_VIDEO' leaves the click to the ordinary menu path (a photo, a direct file, anything
    // else); a stale, changed or unproven selection is refused.
    let menuPick = null, menuStart = null;
    // The same trusted start stamp as the worker's existing context-target routing, never a second gesture ID.
    on(window, 'mousedown', e => {
      if (!e.isTrusted || e.button !== 2) return;
      menuStart = { at: Date.now(), stamp: e.timeStamp, captured: true };
      captureMenu(e, menuStart.stamp);
    }, true);
    on(window, 'keydown', e => { if (e.isTrusted && (e.key === 'ContextMenu' || (e.key === 'F10' && e.shiftKey))) menuStart = { at: Date.now(), stamp: e.timeStamp }; }, true);
    const menuPath = el => {
      const path = [];
      for (let p = el; p; p = up(p)) { if (path.length === 2 * VK.DEPTH) return null; path.push(new WeakRef(p)); }
      return path;
    };
    const menuPathHolds = (el, path) => {
      if (!path) return false;
      let p = el;
      for (const ref of path) { if (!p || ref.deref() !== p) return false; p = up(p); }
      return !p;
    };
    function menuProof(el, media, event) {
      const pressed = new WeakRef(el), mref = new WeakRef(media), path = menuPath(el), mpath = menuPath(media);
      const focus = event.button === -1 || event.pointerType === '', x = event.clientX, y = event.clientY;
      return () => {
        const t = pressed.deref(), v = mref.deref(), visible = v && visibleOf(v);
        if (!t?.isConnected || !v?.isConnected || !visible || !menuPathHolds(t, path) || !menuPathHolds(v, mpath)) return false;
        const surface = modalOf(t);
        if (surface && !within(surface, v)) return false;
        if (focus) {
          if (document.activeElement !== t) return false;
          const top = deepAt((visible.left + visible.right) / 2, (visible.top + visible.bottom) / 2);
          const modal = top && modalOf(top);
          return Boolean(top && (!modal || within(modal, v)) && (within(t, top) || within(v, top) || playerUnder(top) === v));
        }
        if (!Number.isFinite(x) || !Number.isFinite(y) || x < visible.left || x > visible.right || y < visible.top || y > visible.bottom) return false;
        const top = deepAt(x, y);
        const modal = top && modalOf(top);
        return Boolean(top && (!modal || within(modal, v)) && within(t, top));
      };
    }
    function pickVideo(el, event) {
      // A video card: the press on its thumbnail, its hover preview or that preview's overlay selects the card's own video. The proof is bound to the thumbnail link (the preview player may be
      // replaced while the menu is open); the pressed node still has to match the browser's source and link claims in menuVideo.
      const card = cardOf(el);
      if (card) { const proof = menuProof(card.anchor, card.img, event); return { snap: proof() ? snapshot(card.img, 'card', false) : null, proof, pressed: new WeakRef(el) }; }
      let target = emptyAdVideo(el) ? playerUnder(el) : (el.tagName === 'VIDEO' ? el : null);
      if (!target) {
        const a = anchorOf(el), r = routeOf(a);
        if (r && r.kind === 'video') { const imgs = a.querySelectorAll('img'); target = el.tagName === 'IMG' ? el : (imgs.length === 1 ? imgs[0] : null); }
        else if (!r) target = playerUnder(el);
      }
      const kind = target ? kindOf(target) : '';
      if (!target || kind === 'video' || kind === 'photo') return { none: true };
      const proof = target && menuProof(el, target, event);
      return { snap: kind && proof() ? snapshot(target, kind, false) : null, proof, pressed: new WeakRef(el) };
    }
    function captureMenu(e, startAt) {
      const path = typeof e.composedPath === 'function' ? e.composedPath() : [], t = path[0] || e.target;
      try { menuPick = { at: Date.now(), startAt, href: location.href, ...(t && t.nodeType === 1 ? pickVideo(t, e) : { none: true }) }; } catch (_) { menuPick = null; }
      DBG.log('vk.menu', 'capture', menuPick?.snap ? 'ok' : 'refused', menuPick?.snap ? undefined : menuPick?.none ? 'NOT_VIDEO' : 'NO_SNAPSHOT',
        { phase: e.type === 'mousedown' ? 'down' : 'menu', kind: menuPick?.snap?.kind });
      // Pin the selected command separately from cursor hints; report nonvideo gestures too, to replace any older selection.
      try {
        const sent = chrome.runtime.sendMessage({ action: 'VK_MENU_CAPTURE', gestureAt: startAt, selected: Boolean(menuPick?.snap) });
        if (sent?.catch) sent.catch(() => {});
      } catch (_) {}
    }
    on(window, 'contextmenu', (e) => {
      if (!e || !e.isTrusted) return;
      const start = menuStart && Date.now() - menuStart.at < 30000 ? menuStart : null;
      menuStart = null;
      // Some native menus never deliver contextmenu here; a later event must not replace the right-press selection.
      if (!start?.captured) captureMenu(e, start ? start.stamp : e.timeStamp);
    }, true);
    function menuVideo(expect) {
      const pick = menuPick;
      menuPick = null; // one answer per gesture
      if (!pick || !(Date.now() - pick.at >= 0 && Date.now() - pick.at < 30000)) return { ok: false, reason: 'NO_GESTURE' };
      if (!expect || expect.gestureAt !== pick.startAt || expect.pageUrl !== pick.href) return { ok: false, reason: 'STALE_OWNER' };
      if (pick.none) return { ok: false, reason: 'NOT_VIDEO' };
      if (!pick.snap) return { ok: false, reason: 'UNSUPPORTED_SOURCE' };
      const pressed = pick.pressed.deref(), link = pressed && enclosingLink(pressed);
      // A card's hover preview keeps its <video> in a closed shadow root (observed 2026-10-19): the pressed node is then the player's host and the browser's claim is that video's blob. The card is
      // proven by the thumbnail link and the pointer's place in it, never by that blob.
      const previewBlob = pick.snap.kind === 'card' && /^blob:/.test(expect.srcUrl || '');
      if ((expect.srcUrl && !previewBlob && ![pressed?.currentSrc, pressed?.src, pick.snap.src].includes(expect.srcUrl)) || (expect.linkUrl && link?.href !== expect.linkUrl)) return { ok: false, reason: 'STALE_OWNER' };
      if (location.href !== pick.href || !holds(pick.snap) || !pick.proof()) return { ok: false, reason: 'STALE_OWNER' };
      return describe(pick.snap);
    }
    function playerUnder(el) {
      // a press on the active clip's own layers (VK's overlays sit above its video) selects that clip; a link keeps the ordinary menu (vkMenuVideo)
      const clip = activeClip();
      if (clip) return clip.item.contains(el) ? clip.video : null;
      const found = ownerOf(el), root = found ? found.root : null, list = root ? playersIn(root) : null;
      if (!list || list.length !== 1) return null;
      const v = list[0], vr = v.getBoundingClientRect(), area = (r) => Math.max(0, r.width) * Math.max(0, r.height);
      for (let p = el; p && p !== root; p = up(p)) {
        if (!within(p, v)) continue;
        const pr = p.getBoundingClientRect();
        return area(vr) > 0 && area(pr) <= 1.25 * area(vr) && pr.left >= vr.left - VK.TOL && pr.top >= vr.top - VK.TOL ? v : null;
      }
      return null;
    }
    // The background asks this document to prove the snapshot a second time, for the very action the token was minted for. One shot, whatever the answer.
    function answerOwner(token) {
      const entry = typeof token === 'string' ? ctl.pending.get(token) : null;
      ctl.pending.delete(token);
      if (!entry || Date.now() - entry.at > VK.TOKEN_TTL) return { ok: false, reason: 'NO_TOKEN' };
      if (location.href !== entry.href || !holds(entry.snap)) return { ok: false, reason: 'STALE_OWNER' };
      const s = entry.snap;
      if (!entry.rail && !atPlace(s.elRef.deref(), s, entry.place)) return { ok: false, reason: 'STALE_OWNER' }; // the media moved between the click and the proof (a rail target: holds() proved it is still the selected one)
      return describe(s);
    }
    // Phase 1 of a batch: the page, the owner and the whole list are proven again and every item's descriptor is frozen (its exact source, its attachment id, its place in the list).
    function admit(entry) {
      const first = entry.items[0].snap, root = first.ownerRef.deref(), el = first.elRef.deref(), owner = el ? ownerOf(el) : null;
      if (!root || root.isConnected === false || here() !== entry.href || !owner || owner.root !== root || owner.key !== entry.ownerId) return 'STALE_OWNER';
      if (!entry.items.every((it) => holds(it.snap))) return 'STALE_ITEM';
      const now = scan(root, entry.ownerId);
      if (!now || now.length !== entry.items.length || !now.every((it, i) => it.el === entry.items[i].snap.elRef.deref())) return 'STALE_ITEM';
      entry.frozen = entry.items.map((it, index) => describe(it.snap, { ownerId: entry.ownerId, index, count: entry.count, sig: entry.sig }));
      return null;
    }

    function candidate(stack) {
      if (MENU_ONLY && !playerPage()) return null;
      // The hovered control can cover the player's entire hit surface; retain only its still-proven selection.
      if (ctl.own(stack[0]) && ctl.st.snap && holds(ctl.st.snap)) return { el: ctl.st.snap.elRef.deref(), kind: ctl.st.snap.kind };
      const top = deepStack(stack.slice(0, VK.MAX_STACK), ctl.st.x, ctl.st.y), first = top.find(el => el && !ctl.own(el));
      const modal = first && modalOf(first);
      for (const el of top) {
        if (modal && (el?.tagName === 'IMG' || el?.tagName === 'VIDEO') && !within(modal, el)) return null;
        if (!el || ctl.own(el)) continue;
        if (el.tagName === 'IMG' && top.some((v) => v && v.tagName === 'VIDEO')) return null; // an image overlay does not prove the player underneath is its own media
        if (el.tagName === 'VIDEO') {
          const v = emptyAdVideo(el) ? playerUnder(el) : el;
          if (!v || (modal && !within(modal, v))) return null;
          const kind = inlineKind(v);
          if (!kind) { const src = v.currentSrc || v.getAttribute('src') || '', u = src && urlOf(src); note(v, 'VIDEO_TRANSPORT', !src ? 'missing' : src.startsWith('blob:') ? 'blob' : !u ? 'other' : !VIDEO_HOST.test(u.hostname) ? 'host' : /\.(?:m3u8|mpd)\/?$/i.test(u.pathname) ? 'manifest' : 'unclassified'); return null; }
          return MENU_ONLY && kind !== 'player' ? null : { el: v, kind }; // vkvideo.ru: only the opened page's proven player
        }
        if (el.tagName === 'IMG') { const kind = !MENU_ONLY && kindOf(el); return kind ? { el, kind } : null; } // the topmost image decides; a poster is its video's tile, never a photo
      }
      // A carousel image may use pointer-events:none. Recover only within the top hit's local post layers.
      if (MENU_ONLY || !first || first === document.body || first === document.documentElement || typeof first.closest !== 'function' ||
          first.closest('button, input, select, textarea, [role="button"]')) return null;
      let boundary = null;
      for (let p = first, n = 0; p && p !== document.body && n < VK.DEPTH; p = p.parentElement, n++) {
        if (postIdentity(p)) { boundary = p; break; }
      }
      for (let node = first, n = 0; node && node !== boundary && node !== document.body && node !== document.documentElement && n < VK.DEPTH; node = node.parentElement, n++) {
        const el = mediaWithin(node, { x: ctl.st.x, y: ctl.st.y });
        if (el) return el.tagName === 'IMG' && photoOk(el) && !(routeOf(anchorOf(el)) && routeOf(anchorOf(el)).kind !== 'photo') ? { el, kind: 'photo' } : null;
        if (!boundary || node.matches(MODAL)) break;
      }
      return null;
    }
    function mediaWithin(node, point = null) {
      if (!node || typeof node.querySelectorAll !== 'function') return null;
      if (node.tagName === 'IMG' || node.tagName === 'VIDEO') return node;
      const found = [], walker = document.createTreeWalker(node, 1);
      for (let el, n = 0; (el = walker.nextNode());) {
        if (++n > VK.ANCHORS) return null;
        if (el.tagName !== 'IMG' && el.tagName !== 'VIDEO') continue;
        const box = visibleOf(el);
        if (!box || (point && !(point.x >= box.left && point.x <= box.right && point.y >= box.top && point.y <= box.bottom))) continue;
        found.push(el);
        if (found.length > 1) return null;
      }
      return found.length === 1 ? found[0] : null;
    }

    const ctl = createControl((c) => ({
      name: 'vk', K: VK, align: 'flex-start', modes: ['one', 'all'], hideOn: ['popstate'], rearmOn: [], followOn: ['scroll', 'resize'], postText: el => el?.closest('article,[data-post-id],.post')?.querySelector('.post__text,.Post-RichTextContainer,.RichText')?.textContent,
      candidate, snapshot, holds, plan, heldPlan: (el, snap) => plan(el, snap, c.st.count), admit,
      watch(observer, el, snap) {
        // the shown media, its link, its parent and the post: a source that changes, a link that changes, the media removed or replaced, an attachment added, removed or labelled again
        observer.observe(el, { attributes: true, attributeFilter: ['src', 'srcset', 'poster', 'style', 'class'] });
        if (el.parentNode) observer.observe(el.parentNode, { childList: true });
        const a = snap.anchorRef && snap.anchorRef.deref();
        if (a) observer.observe(a, { attributes: true, attributeFilter: ['href'] });
        const root = snap.ownerRef.deref();
        for (let p = el.parentElement, n = 0; p && p !== document.body && n < VK.DEPTH; p = p.parentElement, n++) {
          observer.observe(p, { attributes: true, attributeFilter: ['style', 'class', 'hidden'], childList: true });
          if (p === root) break;
        }
        if (root) observer.observe(root, { childList: true, subtree: true, attributes: true, attributeFilter: ['src', 'srcset', 'href', 'aria-label', 'data-index', 'data-post-id'] });
        // once the control is attached its reach can be tested (a layer of the post may sit above it): one look shortly after every show
        window.setTimeout(() => { if (ctl.st.snap === snap && ctl.st.host && ctl.st.host.isConnected) ctl.recheck(); }, VK.SETTLE_MS);
      },
      focusTarget(t) {
        if ((MENU_ONLY && !playerPage()) || typeof t.closest !== 'function') return null;
        const inner = rootOf(t) ? playersIn(rootOf(t)) : null; // focus inside a player's root is reported at its host
        const el = mediaWithin(t.tagName === 'A' ? t : (anchorOf(t) || t)) || (inner && inner.length === 1 ? inner[0] : null);
        const kind = el && inlineKind(el);
        return kind && (!MENU_ONLY || kind === 'player') ? { el, kind } : null;
      },
      showDetail: (el, snap, p) => ({ kind: snap.kind, count: p.n, compact: Boolean(p.compact), route: 'vk08' }),
      prepare(which, shown, cid) {
        const el = shown && shown.elRef.deref(), root = shown && shown.ownerRef.deref(), fresh = el ? snapshot(el, shown.kind) : null, at = shownAt();
        const base = !shown ? 'NO_CONTROL' : !el ? 'TARGET_GONE' : !fresh ? 'NO_SNAPSHOT' : (which === 'all' && (!root || c.st.count < 2 || fresh.count !== c.st.count)) ? 'NOT_A_BATCH'
          : !same(fresh, shown) ? 'TARGET_CHANGED' : !atPlace(el, fresh, at) ? 'LAYOUT_LOST' : '';
        if (base) return { gate: base, detail: { which } };
        if (which === 'one') {
          return { key: `one|${fresh.src}`, store: 'pending', entry: { snap: fresh, href: location.href, cid, place: at }, action: 'VK_INLINE_SAVE', start: () => ({ which, kind: fresh.kind }) };
        }
        // "Save all (N)": only on this explicit click. A fresh enumeration must equal what the control showed; every item gets its own snapshot; the background proves each again before it runs.
        const items = scan(root, fresh.key);
        if (!items || items.length !== c.st.count || !items.some((i) => i.el === el)) return { gate: 'LIST_CHANGED', detail: { which, count: items ? items.length : 0, n: c.st.count } };
        session = { root, key: fresh.key, items };
        let all;
        try { all = c.snapshotAll(items.map((i) => ({ el: i.el, kind: i.kind })), root); } finally { session = null; }
        if (!all.snaps) return { gate: 'ITEM_NOT_OWNED', detail: { which, index: all.index } };
        const sig = hashOf(all.snaps.map((s) => `${s.kind}:${s.route}:${s.src}`).join('|'));
        return { key: `all|${fresh.key}|${sig}`, store: 'batches', action: 'VK_INLINE_SAVE_ALL',
          entry: { items: all.snaps.map((snap) => ({ snap, used: false })), href: location.href, opened: false, sig, ownerId: fresh.key, count: all.snaps.length, cid },
          start: () => ({ which, count: all.snaps.length }) };
      },
      proof: {
        VK_INLINE_OWNER: { phase: 'proof', run: (m) => answerOwner(m.token), detail: (m, a) => ({ kind: a && a.media && a.media.kind }) },
        VK_INLINE_BATCH: { phase: 'batch.proof', run: (m) => c.batchOpen(m.token), detail: (m, a) => ({ count: a && a.count }) },
        VK_INLINE_OWNER_ITEM: { phase: 'item.proof', run: (m) => c.batchItem(m.token, m.index), detail: (m, a) => ({ index: Number.isInteger(m.index) ? m.index : undefined, kind: a && a.media && a.media.kind }) },
        VK_MENU_VIDEO: { phase: 'menu.proof', run: (m) => menuVideo(m), detail: (m, a) => ({ kind: a && a.media && a.media.kind }) }
      }
    }));
    ctl.authorRoot = el => { const found=ownerOf(el);return found && !otherPost(el,found.root,found.key) && !inComment(el,found.root,found.key)?found.root:null; };
    if (MENU_ONLY) { vkRail(clipSpec()); vkRail(cardSpec()); }
    return ctl;

    // The vkvideo.ru rails share one implementation: Copy link above Download on ONE proven target, shown on hover or keyboard focus. A target is { route, el, owner, box, kind, host, visible }:
    // the clip the centered item's wrapper key names, or the video a thumbnail card's own link names. Both actions find the target again at the click and require it to be the one shown;
    // Download then uses the inline VK token, the document proof and the resolver (background.js vkInlineRun). Neither rail follows the pointer to a neighbour: no target, no rail.
    function clipSpec() {
      return {
        cls: 'ml-vkclip', size: 32, icon: 17, inset: 8, gap: 4, column: true, hoverCss: true, saveKey: 'inline.saveClipAria', saveFallback: 'MediaLatch: Save this clip',
        find() {
          const c = activeClip();
          return c && { route: c.route, el: c.video, owner: c.wrapper, box: c.item, kind: 'player', host: c.video.closest('[data-testid="clipcontainer-video"]')?.parentElement, visible: clipVisible(c) };
        }
      };
    }
    // A video card of the vkvideo.ru home, Continue watching and any list with the same observed shape (signed-in and guest check 2026-10-19): the thumbnail link, its own image, one video address
    // shared by every video link of the card, no live badge. The hover preview player is a child of that link, so the rail lives inside the link too.
    function cardSpec() {
      let hot = null; // the thumbnail link the pointer or the keyboard focus is on
      const inside = (n) => Boolean(hot && n && (n === hot || within(hot, n)));
      const hovered = () => { try { return Boolean(hot && hot.matches(':hover')); } catch (_) { return false; } };
      return {
        cls: 'ml-vkcard', size: 28, icon: 16, inset: 6, gap: 6, column: false, hoverCss: false, saveKey: 'inline.saveThisAria', saveFallback: 'MediaLatch: Save selected media',
        find() {
          const c = hot && hot.isConnected ? cardOf(hot) : null;
          if (!c) return null;
          const r = visibleOf(c.img), top = r && deepAt((r.left + r.right) / 2, (r.top + r.bottom) / 2);
          return { route: c.id, el: c.img, owner: c.layout, box: c.anchor, kind: 'card', host: c.anchor, visible: Boolean(top && within(c.anchor, top) && !modalOf(top) && !document.hidden) }; // the hit can be the preview's <video> in its closed shadow root: within() crosses it
        },
        start(sync) {
          const to = (e) => { const a = e.target && e.target.nodeType === 1 ? cardOf(e.target)?.anchor : null; if (a && a !== hot) { hot = a; sync(); } };
          // leaving the link (not into the rail inside it) drops the target, unless the keyboard focus or the pointer still holds it
          const from = (e) => { if (hot && !inside(e.relatedTarget) && !inside(document.activeElement) && (e.type === 'pointerout' || !hovered())) { hot = null; sync(); } };
          for (const type of ['pointerover', 'focusin']) on(window, type, to, { capture: true, passive: true });
          for (const type of ['pointerout', 'focusout']) on(window, type, from, { capture: true, passive: true });
        },
        stop() { hot = null; }
      };
    }
    function vkRail(spec) {
      const rail = { wrap: null, route: '', busyTimer: null }, c = spec.cls;
      let kit = null, copy = null, save = null, poll = null, frame = null, suspended = false, ended = false;
      const feedbackTimers = new Set();
      const later = (fn) => { const timer = setTimeout(() => { feedbackTimers.delete(timer); fn(); }, 1600); feedbackTimers.add(timer); };
      const remove = () => { rail.placeHint?.(null); rail.wrap?.parentElement?.classList.remove(`${c}-host`); rail.wrap?.remove(); rail.route = ''; };
      const style = document.createElement('style');
      // the host can be VKUI's AspectRatio, whose own rule stretches every child to the full width from the left edge (signed-in check 2026-10-19)
      style.textContent = (globalThis.MediaLatchCopyKit?.inlineHintStyle || '') + `.${c}-rail{position:absolute!important;inset:var(--ml-top) auto auto var(--ml-left)!important;width:auto!important;height:auto!important;z-index:20;display:flex;flex-direction:${spec.column ? 'column' : 'row'};gap:${spec.gap}px}` +
        `.${c}-rail button{all:initial;box-sizing:border-box;display:flex;align-items:center;justify-content:center;width:${spec.size}px;height:${spec.size}px;border-radius:8px;background:rgba(24,24,28,.88);color:#fff;cursor:pointer}` +
        `.${c}-rail[data-motion="full"]{transition:opacity .18s ease-out}.${c}-rail[data-motion="full"] button{transition:background-color .2s,opacity .2s}` +
        `.${c}-rail button:hover{background:rgba(24,24,28,.98)}.${c}-rail button:focus-visible{outline:2px solid #fff;outline-offset:2px}` +
        `.${c}-rail button[aria-busy="true"]{opacity:.55;cursor:progress}.${c}-rail .is-ok{color:#22c55e}.${c}-rail .is-error{color:#ef4444}` +
        `.${c}-rail svg{width:${spec.icon}px;height:${spec.icon}px;pointer-events:none}` +
        (spec.hoverCss ? `@media (hover:hover){.${c}-host:not(:hover):not(:focus-within)>.${c}-rail{opacity:0;pointer-events:none}.${c}-host:not(:hover):not(:focus-within)>.${c}-rail[data-motion="full"]{transition-duration:.12s}}` : '');
      const button = (key, fallback, icon, act) => {
        const b = document.createElement('button');
        b.type = 'button'; b.innerHTML = icon;
        isLabel(b, 'aria-label', key, fallback);
        for (const type of PRESSES) b.addEventListener(type, (e) => e.stopPropagation());
        b.addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); if (e.isTrusted) act(b); }, true);
        return b;
      };
      const flash = (b, cls) => { if (suspended || ended) return; b.classList.add(cls); later(() => b.classList.remove(cls)); };
      // The rail still belongs to the target it was shown for; every action finds the target again.
      const current = () => { const t = !suspended && !ended && !document.fullscreenElement ? spec.find() : null; return t && t.visible && t.route === rail.route && rail.wrap && t.box.contains(rail.wrap) ? t : null; };
      const build = () => {
        copy = button('inline.copyVideoAria', 'Copy video link', kit.copyIcon(), async (b) => {
          const t = current();
          if (!t) { flash(b, 'is-error'); DBG.log('vk.clip', 'copy', 'refused', 'STALE_OWNER'); return; }
          const { copied, unconfirmed } = await kit.copyText(t.kind === 'card' ? t.host.href : `${location.origin}/${t.route}`);
          const fresh = current();
          if (!fresh || fresh.el !== t.el || fresh.owner !== t.owner || fresh.route !== t.route) return;
          flash(b, copied ? 'is-ok' : 'is-error');
          isLabel(b, 'data-tip', copied ? 'inline.copied' : unconfirmed ? 'inline.copyUnconfirmed' : 'inline.clipboardFailed', copied ? 'Link copied' : unconfirmed ? 'Copy could not be confirmed. Check the clipboard or try again' : 'Could not copy the link');
          later(() => isLabel(b, 'data-tip', null, null));
          b.setAttribute('data-diagnostic-clipboard', copied ? 'success' : unconfirmed ? 'unconfirmed' : 'failure');
          DBG.log('vk.clip', 'copy', copied ? 'ok' : unconfirmed ? 'refused' : 'failed', copied ? undefined : unconfirmed ? 'CLIPBOARD_UNCONFIRMED' : 'CLIPBOARD');
        });
        const saveTo = (b,saveTarget='local') => {
          if (b.getAttribute('aria-busy') === 'true' && rail.saveTarget===saveTarget) return;
          rail.saveTarget=saveTarget;
          const t = current(), snap = t && snapshot(t.el, t.kind, false), token = snap && snap.route === rail.route ? randomHex(16) : '';
          if (!token) { flash(b, 'is-error'); DBG.log('vk.clip', 'click', 'refused', snap ? 'NO_RANDOM' : 'STALE_OWNER'); return; }
          const cid = DBG.cid();
          stash(ctl.pending, token, { snap, href: location.href, cid, rail: true, at: Date.now() }, VK.TOKEN_TTL, VK.MAX_PENDING);
          dispatch('vk.inline', { action: 'VK_INLINE_SAVE', token, saveTarget }, token, ctl.pending, rail, [b]);
        };
        save=button(spec.saveKey,spec.saveFallback,(iconOf() || {outerHTML:''}).outerHTML,b=>saveTo(b));
        rail.cloudSave=target=>saveTo(save,target);
      };
      const sync = () => {
        if (suspended || ended) return;
        if (document.fullscreenElement) { remove(); return; }
        if (!kit) { kit = globalThis.MediaLatchCopyKit || null; if (!kit) return; build(); }
        const t = spec.find();
        if (!t || !t.host || !t.visible) { remove(); return; }
        const rect = t.el.getBoundingClientRect(), vis = visibleMedia(t.el,rect), host = t.host.getBoundingClientRect();
        const pair = 2 * spec.size + spec.gap;
        const w = (spec.column ? spec.size : pair) + (cloudOn() ? 36 : 0), h = spec.column ? pair : spec.size;
        const box = mediaCorner(rect,vis,w,h,spec.inset,TOP_LEFT,b=>cornerHits(b,hit=>mediaHit(hit,t.el,t.host,node=>rail.wrap?.contains(node))));
        if (!box) { remove(); return; }
        if (!rail.wrap) { rail.wrap = document.createElement('div'); rail.wrap.className = `${c}-rail`; rail.wrap.setAttribute('data-medialatch-inline', ''); kit.bindInlineMotion?.(rail.wrap); rail.wrap.append(copy, save);rail.cloud=kit.cloudSave(save,{hint:true,save:target=>rail.cloudSave(target),changed:visible=>rail.wrap.style.paddingRight=visible?'36px':'0'}); rail.placeHint=kit.inlineHint?.(rail.wrap); }
        rail.wrap.style.setProperty('--ml-left',`${box.left-host.left-(t.host.clientLeft || 0)+(t.host.scrollLeft || 0)}px`);
        rail.wrap.style.setProperty('--ml-top',`${box.top-host.top-(t.host.clientTop || 0)+(t.host.scrollTop || 0)}px`);
        if (!style.isConnected) (document.head || document.documentElement).appendChild(style);
        if (rail.wrap.parentElement !== t.host) { rail.wrap.parentElement?.classList.remove(`${c}-host`); t.host.classList.add(`${c}-host`); t.host.appendChild(rail.wrap); }
        rail.cloud?.place(); rail.placeHint?.(vis);
        rail.route = t.route;
      };
      // shortcut: a 250 ms check follows Play, next/previous, SPA changes and recycled items without hooking the page; event-driven if it ever costs too much
      const stop = () => {
        suspended = true;
        if (frame !== null) { window.cancelAnimationFrame(frame); frame = null; }
        clearInterval(poll); poll = null;
        clearTimeout(rail.busyTimer); rail.busyTimer = null;
        for (const timer of feedbackTimers) clearTimeout(timer);
        feedbackTimers.clear();
        for (const b of [copy, save]) if (b) { b.removeAttribute('aria-busy'); b.classList.remove('is-ok', 'is-error'); }
        if(copy)isLabel(copy,'data-tip',null,null);
        spec.stop?.();
        remove(); style.remove();
      };
      const suspend = ctl.suspend, resume = ctl.resume, teardown = ctl.teardown; // the second rail wraps the first
      ctl.suspend = () => { stop(); suspend(); };
      ctl.resume = () => { if (!ended) { suspended = false; if (!poll) poll = setInterval(sync, 250); sync(); } resume?.(); };
      ctl.teardown = () => { stop(); ended = true; teardown(); };
      const followViewport = () => {
        if (suspended || ended || frame !== null) return;
        frame = window.requestAnimationFrame(() => { frame = null; sync(); });
      };
      for (const type of ['scroll', 'resize']) on(window, type, followViewport, { capture: true, passive: true });
      for (const type of ['pointerover', 'fullscreenchange']) on(window, type, sync, { capture: true, passive: true });
      spec.start?.(sync);
      ctl.resume();
    }
  }
  return vkHandler;
  };
})();
