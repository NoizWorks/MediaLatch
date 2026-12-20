// Copy controls for the seven Link previews providers without a native MediaLatch copy rail.
// Native post actions where available; otherwise one media-bound top-layer control. Existing X/Instagram/TikTok/YouTube controls are untouched.
(() => {
  if (globalThis.__medialatchCopyLinks || window.top !== window) return;
  const kit = globalThis.MediaLatchCopyKit, links = globalThis.MediaLatchShareLinks;
  if (!kit || !links || location.protocol !== 'https:') return;
  const config = {
    reddit: { domains: ['reddit.com'], key: 'redditShareHost', hosts: ['reddit.com','vxreddit.com','rxddit.com'], fallback: 'vxreddit.com', cards: 'shreddit-post, article, [data-testid="post-container"], .thing.link' },
    pixiv: { domains: ['pixiv.net'], key: 'pixivShareHost', hosts: ['pixiv.net','phixiv.net','ppxiv.net'], fallback: 'phixiv.net', cards: 'article, li' },
    bluesky: { domains: ['bsky.app'], key: 'blueskyShareHost', hosts: links.SHARE_HOSTS.blueskyShareHost, fallback: 'fxbsky.app', cards: '[data-testid^="feedItem-by-"], [data-testid^="postThreadItem-by-"], article' },
    threads: { domains: ['threads.com','threads.net'], key: 'threadsShareHost', hosts: ['threads.com','fzthreads.com'], fallback: 'fzthreads.com', cards: '[data-pressable-container="true"], article, [role="article"]' },
    twitch: { domains: ['twitch.tv'], key: 'twitchShareHost', hosts: ['twitch.tv','fxtwitch.seria.moe'], fallback: 'fxtwitch.seria.moe', cards: 'article, [data-a-target="preview-card"], [data-a-target="clip-card"]', player: '[data-a-target="video-player"], [data-test-selector="video-player__container"]' },
    tumblr: { domains: ['tumblr.com'], key: 'tumblrShareHost', hosts: ['tumblr.com','tpmblr.com'], fallback: 'tpmblr.com', cards: 'article, [data-post-id]' },
    bilibili: { domains: ['bilibili.com','b23.tv'], key: 'bilibiliShareHost', hosts: ['bilibili.com','vxbilibili.com'], fallback: 'vxbilibili.com', cards: '.bili-video-card, .video-page-card-small, .video-card, .opus-dynamic, article', player: '#bilibili-player, .bpx-player-container, #bofqi' },
  };
  const belongs = (host, c) => c.domains.some(d => host === d || host.endsWith('.' + d));
  const entry = Object.entries(config).find(([, c]) => belongs(location.hostname, c));
  if (!entry) return;
  const [site, c] = entry, preference = kit.shareHost(c.key, c.hosts, c.fallback, true), label = kit.labeler();
  const nativeActions = ['bluesky','threads','tumblr'].includes(site) && (site !== 'tumblr' || ['tumblr.com','www.tumblr.com'].includes(location.hostname));
  for (const stale of document.querySelectorAll('[data-medialatch-copy-links]')) stale.remove();
  const listeners = [];
  const on = (el, type, fn, options) => { el.addEventListener(type, fn, options); listeners.push([el, type, fn, options]); };
  function control() {
    const shadow = document.createElement('div'), root = shadow.attachShadow({ mode: 'closed' });
    shadow.setAttribute('data-medialatch-copy-links', site);
    if (!nativeActions) shadow.setAttribute('popover', 'manual');
    shadow.style.cssText = (nativeActions ? 'position:relative;display:inline-flex;flex:0 0 32px;align-self:center;' : 'position:fixed;inset:auto;z-index:2147483001;') + 'margin:0;padding:0;border:0;background:transparent;overflow:visible';
    const style = document.createElement('style');
    style.textContent = 'button{box-sizing:border-box;display:flex;align-items:center;justify-content:center;width:32px;height:32px;padding:0;border:0;border-radius:8px;background:var(--ml-site-surface,transparent);color:var(--ml-site-ink,CanvasText);cursor:pointer;transition:background-color .12s}button:hover{background:color-mix(in srgb,var(--ml-site-ink,CanvasText) 12%,var(--ml-site-surface,transparent))}button:focus-visible{outline:2px solid currentColor;outline-offset:2px}svg{width:var(--ml-site-icon,20px);height:var(--ml-site-icon,20px);stroke-width:1.7}.status{position:absolute;width:1px;height:1px;padding:0;overflow:hidden;clip-path:inset(50%);white-space:nowrap}@media(prefers-reduced-motion:reduce){button{transition:none}}@media(forced-colors:active){button{color:ButtonText;background:ButtonFace;border:1px solid ButtonText}}';
    const button = document.createElement('button'), status = document.createElement('span');
    style.textContent += ':host([data-paired]) button{height:var(--ml-inline-square,32px);width:var(--ml-inline-square,32px);min-height:var(--ml-inline-square,32px);margin:0;display:inline-flex;align-items:center;justify-content:center;box-sizing:border-box;border:0 solid var(--ml-inline-edge,rgba(255,255,255,.22));box-shadow:inset 0 0 0 1px var(--ml-inline-edge,rgba(255,255,255,.22));border-radius:8px;background:var(--ml-inline-surface,#18191c);color:#fff}:host([data-paired]) button:hover{background:var(--ml-inline-hover,#4f232e)}:host([data-paired]) svg{width:18px;height:18px}@media(forced-colors:active){:host([data-paired]) button,:host([data-paired]) button:hover{color:ButtonText;background:ButtonFace;border-color:ButtonText}}';
    button.type = 'button'; button.innerHTML = kit.copyIcon(); setLabel(button);
    status.className = 'status'; status.setAttribute('role', 'status');
    root.append(style, button, status);
    return { shadow, root, button, status };
  }
  if (nativeActions) { persistentPosts(); return; }
  const { shadow, root, button, status } = control();
  const standaloneStyle = shadow.style.cssText;
  let current = null, observer = null, timer = null, reset = null, entrance = null, ended = false, returnFocus = null, copying = false, dismissed = false, viewportFrame = null;
  const pairedController = () => {
    const ctl = globalThis.__medialatchInline?.[site];
    return ctl?.st && ctl.site?.holds ? ctl : null;
  };
  function canonical(value) {
    if (typeof value !== 'string' || !value.trim()) return '';
    try { const u = new URL(value, location.href); return belongs(u.hostname, c) ? links.safePostUrl(u.href) : ''; } catch (_) { return ''; }
  }
  function setLabel(target, key = 'inline.copyPostAria', fallback = 'Copy post link') {
    label(target, 'aria-label', key, fallback); label(target, 'title', key, fallback);
  }
  function snapshot(owner, anchor, url, media) {
    if (!owner || !url || owner === document.body || owner === document.documentElement) return null;
    return { owner, anchor, url, href: location.href, raw: anchor?.getAttribute('href'), media, src: media ? String(media.currentSrc || media.src || '') : '' };
  }
  function nativeSlot(t) {
    const card = t.owner.closest(c.cards);
    if (!card || card !== t.owner) return null;
    if (site !== 'bluesky') {
      if (nativePost(card)?.url !== t.url) return null;
      const icons = Array.from(card.querySelectorAll(site === 'tumblr' ? 'footer button svg use' : '[role="button"] svg[title],button svg[title]')).filter(n => n.closest(c.cards) === card && !n.closest('blockquote'));
      const shares = icons.filter(n => site === 'tumblr' ? /^#managed-icon__ds-ui-upload-(?:20|24)$/.test(n.getAttribute('href') || '') : /^(Share|Поделиться)$/i.test(n.getAttribute('title') || ''));
      if (shares.length !== 1) return null;
      const icon = shares[0].closest('svg'), share = icon.closest('button,[role="button"]');
      for (let host = share.parentElement, depth = 0; host && host !== card && depth < 5; host = host.parentElement, depth++) {
        const buttons = Array.from(host.querySelectorAll('button,[role="button"]')).filter(n => !n.closest('[data-medialatch-inline]'));
        if (buttons.length < 2) continue;
        if (buttons.length > 4 || buttons.some(n => n.closest(c.cards) !== card) || host.closest('header')) return null;
        return { host, before: null, icon };
      }
      return null;
    }
    if (bluePost(card)?.url !== t.url) return null;
    const find = id => Array.from(card.querySelectorAll('button[data-testid="' + id + '"]')).filter(n => n.closest(c.cards) === card && !n.closest('blockquote'));
    const shares = find('postShareBtn'), menus = find('postDropdownBtn'), marks = find('postBookmarkBtn');
    if (shares.length !== 1 || menus.length !== 1 || marks.length !== 1) return null;
    const share = shares[0], menu = menus[0];
    for (let host = share.parentElement, n = 0; host && host !== card && n < 5; host = host.parentElement, n++) {
      if (!host.contains(menu) || !host.contains(marks[0]) || host.querySelectorAll('button').length > 8) continue;
      let before = menu; while (before.parentElement !== host) before = before.parentElement;
      return { host, before, icon: share.querySelector('svg') };
    }
    return null;
  }
  function nativePost(card) {
    if (site === 'bluesky') return bluePost(card);
    const urls = new Map();
    // Only native timestamp/header permalinks prove the post; links in quoted/body content do not.
    const anchors = card.querySelectorAll(site === 'tumblr' ? 'header a[href]' : 'a[href]');
    if (anchors.length > 80) return null;
    for (const a of anchors) {
      if (a.closest(c.cards) !== card || a.closest('blockquote') || (site === 'threads' && !a.querySelector('time[datetime]'))) continue;
      const url = canonical(a.href); if (url && !urls.has(url)) urls.set(url, a);
    }
    if (!urls.size && site === 'tumblr') return tumblrRoutePost(card);
    if (urls.size !== 1) return null;
    const [url, anchor] = urls.entries().next().value;
    return { url, anchor };
  }
  // A direct post page: the header names only the blog, so the opened route proves the post. Only the one top-level card whose own header
  // links that very blog (and whose native post id, when it has one, is the route's) can use it; a feed, a rival card or a quote cannot.
  function tumblrRoutePost(card) {
    const route = /^https:\/\/www\.tumblr\.com\/([^/]+)\/(\d+)$/.exec(canonical(location.href));
    if (!route || card.parentElement?.closest(c.cards) || card.closest('blockquote')) return null;
    const id = card.getAttribute('data-post-id');
    if (id && id !== route[2]) return null;
    const headerBlogs = n => {
      const blogs = new Set(), anchors = n.querySelectorAll('header a[href]');
      if (anchors.length > 20) return null;
      for (const a of anchors) {
        if (a.closest(c.cards) !== n || a.closest('blockquote')) continue;
        try { const u = new URL(a.href, location.href); if (u.protocol !== 'https:' || u.username || u.password || u.port) continue; const sub = /^([a-z0-9-]+)\.tumblr\.com$/i.exec(u.hostname)?.[1]; blogs.add((sub && sub !== 'www' ? sub : ['tumblr.com','www.tumblr.com'].includes(u.hostname) ? u.pathname.split('/')[1] : '').toLowerCase()); } catch (_) {}
      }
      blogs.delete('');
      return blogs;
    };
    const blogs = headerBlogs(card), blog = route[1].toLowerCase();
    if (!blogs || blogs.size !== 1 || !blogs.has(blog)) return null;
    if (!id) {
      const cards = document.querySelectorAll(c.cards);
      if (cards.length > 60) return null;
      for (const other of cards) if (other !== card && !other.parentElement?.closest(c.cards)) {
        const rivalBlogs = headerBlogs(other);
        if (!rivalBlogs || rivalBlogs.has(blog)) return null;
      }
    }
    return { url: route[0], anchor: Array.from(card.querySelectorAll('header a[href]')).find(a => a.closest(c.cards) === card && !a.closest('blockquote')) };
  }
  function bluePost(card) {
    const id = card.getAttribute('data-testid') || '', author = /^(?:feedItem|postThreadItem)-by-(.+)$/.exec(id)?.[1];
    const bodies = Array.from(card.querySelectorAll('[data-testid="contentHider-post"]')).filter(n => n.closest(c.cards) === card);
    if (!author || bodies.length > 1 || (!bodies.length && !id.startsWith('postThreadItem-by-'))) return null;
    const body = bodies[0], header = body?.previousElementSibling;
    const posts = new Map();
    const add = (url, a) => {
      if (url && new URL(url).pathname.split('/')[2] === author && !posts.has(url)) posts.set(url, a);
    };
    // Feed timestamps live in the native header before contentHider-post; body links cannot prove its post ID.
    if (header && header === body.parentElement.firstElementChild) {
      const anchors = header.querySelectorAll('a[role="link"][aria-label][href]');
      if (anchors.length > 20) return null;
      for (const a of anchors) if (a.closest(c.cards) === card) add(canonical(a.href), a);
    }
    // The expanded main post uses native count links instead of a timestamp permalink.
    if (!posts.size && id.startsWith('postThreadItem-by-')) {
      const markers = { 'reposted-by': 'repostCount-expanded', quotes: 'quoteCount-expanded', 'liked-by': 'likeCount-expanded' };
      const anchors = card.querySelectorAll('a[role="link"][href]');
      if (anchors.length > 80) return null;
      for (const a of anchors) {
        if (a.closest(c.cards) !== card || body?.contains(a)) continue;
        let u; try { u = new URL(a.href, location.href); } catch (_) { continue; }
        const match = /^(.*)\/(reposted-by|quotes|liked-by)\/?$/.exec(u.pathname);
        if (!match || !a.querySelector('[data-testid="' + markers[match[2]] + '"]')) continue;
        const url = canonical(u.origin + match[1]);
        if (url === canonical(location.href)) add(url, a);
      }
    }
    if (posts.size !== 1) return null;
    const [url, anchor] = posts.entries().next().value;
    return { url, anchor };
  }
  function matchSite(shadow, t, reference) {
    if (site === 'pixiv' || (c.player && t.owner.matches(c.player))) {
      shadow.style.setProperty('--ml-site-ink', '#fff');
      shadow.style.setProperty('--ml-site-icon', '20px');
      shadow.style.setProperty('--ml-site-surface', 'rgba(0,0,0,.6)');
      return;
    }
    const scope = t.owner.closest(c.cards) || t.owner.parentElement || t.owner;
    const icon = reference || Array.from(scope.querySelectorAll('button svg,[role="button"] svg')).slice(0, 24).find(n => !n.closest('[data-medialatch-inline]'));
    shadow.style.setProperty('--ml-site-ink', getComputedStyle(icon || scope).color);
    const width = icon?.getBoundingClientRect().width;
    shadow.style.setProperty('--ml-site-icon', (width >= 16 && width <= 24 ? width : site === 'bluesky' ? 18 : 20) + 'px');
    let surface = 'transparent';
    if (['pixiv','twitch','bilibili'].includes(site)) {
      surface = 'Canvas';
      for (let n = t.owner, depth = 0; n && depth < 12; n = n.parentElement, depth++) {
        const color = getComputedStyle(n).backgroundColor;
        if (color && color !== 'transparent' && color !== 'rgba(0, 0, 0, 0)') { surface = color; break; }
      }
    }
    shadow.style.setProperty('--ml-site-surface', surface);
  }
  function persistentPosts() {
    const items = new Map(), owners = new WeakMap();
    let ended = false, suspended = false;
    const drop = item => { clearTimeout(item.reset); item.shadow.remove(); items.delete(item.card); };
    const clear = () => { for (const item of Array.from(items.values())) drop(item); };
    function heldItem(item) {
      const post = item.card.isConnected && nativePost(item.card), slot = post && nativeSlot({ owner: item.card, url: post.url });
      return items.get(item.card) === item && post?.url === item.url && post.anchor === item.anchor && slot?.host === item.shadow.parentElement ? slot : null;
    }
    function mount(card, post, slot) {
      const item = { ...control(), card, url: post.url, anchor: post.anchor, copying: false, reset: null };
      items.set(card, item); owners.set(item.shadow, item);
      kit.bindControl(item.shadow, () => heldItem(item)?.host);
      for (const type of ['pointerdown','pointerup','mousedown','mouseup','dblclick','touchstart','touchend']) item.button.addEventListener(type, e => e.stopPropagation());
      item.button.addEventListener('keydown', e => {
        if (e.key === 'Enter' || e.key === ' ') e.stopPropagation();
        if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); (heldItem(item)?.icon?.closest('button,[role="button"]') || item.anchor)?.focus({ preventScroll: true }); }
      });
      item.button.addEventListener('keyup', e => { if (e.key === 'Enter' || e.key === ' ') e.stopPropagation(); });
      item.button.addEventListener('click', async e => {
        e.preventDefault(); e.stopPropagation();
        if (!e.isTrusted || document.fullscreenElement || item.copying || !heldItem(item) || !kit.isBoundControl(item.shadow)) return;
        const url = links.sharePostUrl(kit.shareSource(item.url, item.card), { ...kit.sharePreferences(), [c.key]: preference.get() });
        if (!url) return;
        const focused = item.root.activeElement === item.button;
        item.copying = true; item.button.setAttribute('aria-busy', 'true');
        let result;
        try { result = await kit.copyText(url); } catch (_) { result = {}; }
        finally { item.copying = false; item.button.removeAttribute('aria-busy'); }
        if (!heldItem(item)) return;
        if (focused && (document.activeElement === document.body || document.activeElement === item.shadow)) item.button.focus({ preventScroll: true });
        const key = result.copied ? 'inline.copied' : result.unconfirmed ? 'inline.copyUnconfirmed' : 'inline.clipboardFailed';
        const text = result.copied ? 'Link copied' : result.unconfirmed ? 'Copy could not be confirmed. Check the clipboard or try again' : 'Could not copy the link';
        item.button.innerHTML = result.copied ? kit.checkIcon() : kit.errorIcon(); setLabel(item.button, key, text); label(item.status, 'textContent', key, text);
        item.button.dataset.result = result.copied ? 'success' : result.unconfirmed ? 'unconfirmed' : 'failure';
        clearTimeout(item.reset);
        item.reset = setTimeout(() => { if (heldItem(item)) { item.button.innerHTML = kit.copyIcon(); setLabel(item.button); } }, 2200);
      });
      slot.host.insertBefore(item.shadow, slot.before);
      return item;
    }
    function scan() {
      if (ended || suspended || !document.documentElement) return;
      observer.disconnect();
      for (const item of Array.from(items.values())) if (!heldItem(item)) drop(item);
      for (const card of document.querySelectorAll(c.cards)) {
        const post = nativePost(card), slot = post && nativeSlot({ owner: card, url: post.url });
        if (!slot) continue;
        const item = items.get(card) || mount(card, post, slot);
        if (item.shadow.nextSibling !== slot.before) slot.host.insertBefore(item.shadow, slot.before);
        matchSite(item.shadow, { owner: card }, slot.icon);
      }
      // DOM clones and reinserted stale hosts never inherit a live post binding.
      for (const host of document.querySelectorAll('[data-medialatch-copy-links="' + site + '"]')) {
        const item = owners.get(host);
        if (!item || items.get(item.card) !== item) host.remove();
      }
      observer.observe(document.documentElement, { childList: true, subtree: true, attributes: true, attributeFilter: ['href','data-testid','data-pressable-container','datetime','title'] });
      for (const item of items.values()) {
        const icon = heldItem(item)?.icon;
        if (icon) observer.observe(icon, { attributes: true, attributeFilter: ['class','style','color','fill'] });
      }
    }
    const request = kit.scheduler(scan), observer = new MutationObserver(request), themeObserver = new MutationObserver(request);
    kit.whenReady(() => {
      if (ended) return;
      for (const node of [document.documentElement, document.body]) if (node) themeObserver.observe(node, { attributes: true, attributeFilter: ['class','style','data-theme','data-color-mode'] });
      scan();
    });
    kit.navigation(request);
    const media = window.matchMedia?.('(prefers-color-scheme: dark)');
    if (media?.addEventListener) on(media, 'change', request);
    on(window, 'pagehide', e => { if (e.persisted) { suspended = true; observer.disconnect(); clear(); } else teardown(); });
    on(window, 'pageshow', e => { if (e.persisted && !ended) { suspended = false; request(); } });
    function teardown() {
      ended = true; observer.disconnect(); themeObserver.disconnect(); clear();
      for (const [el, type, fn, options] of listeners) el.removeEventListener(type, fn, options);
      listeners.length = 0;
    }
    globalThis.__medialatchCopyLinks = { site, targetOf, hide: clear, teardown };
  }
  function cardOf(el) {
    const named = el.closest(c.cards);
    if (named) return named;
    // Some themes render plain divs. A bounded ancestor with one proven permalink is enough; a feed or quote is not.
    for (let node = el.parentElement, depth = 0; node && depth < 6 && !node.matches('body,html,main'); node = node.parentElement, depth++) {
      const box = node.getBoundingClientRect();
      if (box.width < 48 || box.height < 48) continue;
      const anchors = node.querySelectorAll('a[href]');
      if (anchors.length > 80) return null;
      const urls = new Set(Array.from(anchors, a => canonical(a.href)).filter(Boolean));
      if (urls.size > 1) return null;
      if (urls.size === 1) return node;
    }
    return null;
  }
  function targetOf(el) {
    if (!el?.closest || el.closest('[data-medialatch-copy-links]')) return null;
    const media = el.matches('img,video') ? el : site === 'pixiv' && el.matches('a[href]') && el.querySelectorAll('img').length === 1 ? el.querySelector('img') : null, anchor = el.closest('a[href]');
    // Pixiv's asset identity must agree with the linked/opened artwork, including original-image links.
    if (site === 'pixiv' && media) {
      let asset;
      try { const u = new URL(media.currentSrc || media.src); if (u.protocol === 'https:' && u.hostname === 'i.pximg.net') asset = /\/(\d{1,12})_p\d{1,3}(?:_[a-z0-9]+)?\.[a-z0-9]+$/i.exec(u.pathname)?.[1]; } catch (_) {}
      if (!asset) return null;
      let original = false;
      try { const u = new URL(anchor.href); original = u.protocol === 'https:' && u.hostname === 'i.pximg.net' && new RegExp('/' + asset + '_p\\d{1,3}\\.[a-z0-9]+$', 'i').test(u.pathname); } catch (_) {}
      const post = canonical(anchor?.href || '') || (!anchor || original ? canonical(location.href) : '');
      return post?.endsWith('/artworks/' + asset) ? snapshot(media, anchor, post, media) : null;
    }
    // A recommendation permalink inside a player cannot replace the positively identified main video.
    if (c.player && !anchor) {
      let player = el.closest(c.player);
      const named = el.closest(c.cards);
      // Twitch's click overlay is a sibling of its inner player; both must retain the same one-video owner.
      if (site === 'twitch' && player) {
        const outer = player.parentElement?.closest(c.player);
        if (outer && outer.querySelectorAll('video').length === 1 && player.contains(outer.querySelector('video'))) player = outer;
      }
      if (player && (!named || named === player || !player.contains(named))) {
        const url = canonical(location.href), videos = player.querySelectorAll('video');
        return url && videos.length === 1 && document.querySelectorAll(c.player.split(',').map(s => s.trim() + ' video').join(',')).length === 1 ? snapshot(player, null, url, videos[0]) : null;
      }
    }
    const direct = anchor && canonical(anchor.href), card = cardOf(el);
    if (nativeActions && card) {
      const post = nativePost(card);
      if (!post || el.closest('blockquote') || (anchor && direct !== post.url)) return null;
      return snapshot(card, post.anchor, post.url, media);
    }
    if (direct) return snapshot(el.closest('blockquote') || card || anchor, anchor, direct, media);
    if (anchor) return null;
    if (el.closest('blockquote')) return null;
    if (card) {
      const urls = new Map(), declared = canonical(card.getAttribute('permalink') || '');
      if (declared) urls.set(declared, null);
      const anchors = card.querySelectorAll('a[href]');
      if (anchors.length > 80) return null;
      for (const a of anchors) {
        const named = a.closest(c.cards);
        if ((named && named !== card) || a.closest('blockquote')) continue;
        const url = canonical(a.href); if (url && !urls.has(url)) urls.set(url, a);
        if (urls.size > 1) return null; // An ambiguous quote/crosspost never borrows the outer post.
      }
      if (urls.size === 1) { const [url, a] = urls.entries().next().value; return snapshot(card, a, url, media); }
      return null;
    }
    return null;
  }
  function held(t) {
    if (!t || t.href !== location.href || !t.owner.isConnected || (t.anchor && (!t.anchor.isConnected || t.anchor.getAttribute('href') !== t.raw))) return false;
    if (t.media && (!t.media.isConnected || String(t.media.currentSrc || t.media.src || '') !== t.src)) return false;
    const ctl = pairedController(), fresh = ctl && t.media ? pairedTarget(ctl) : targetOf(t.media || t.anchor || t.owner);
    return !!fresh && fresh.owner === t.owner && fresh.url === t.url && fresh.anchor === t.anchor && fresh.media === t.media;
  }
  function pairedTarget(ctl = pairedController()) {
    const st = ctl?.st, snap = st?.snap, media = snap?.elRef.deref();
    if (!media || !st.host?.isConnected || st.host.inert || st.copyFits === false || st.host.hasAttribute('aria-hidden') || !ctl.site.holds(snap)) return null;
    const owner = snap.ownerRef?.deref(), target = targetOf(owner || media);
    if (!target || (owner && target.owner !== owner)) return null;
    return snapshot(target.owner, target.anchor, target.url, media);
  }
  function pairedRail(t) {
    const ctl = pairedController(), target = pairedTarget(ctl);
    return target && target.media === t?.media && target.owner === t.owner && target.url === t.url ? ctl.st.host : null;
  }
  const own = node => node === shadow || shadow.contains(node) || node === pairedRail(current);
  function hide() {
    if (viewportFrame !== null) { window.cancelAnimationFrame(viewportFrame); viewportFrame = null; }
    entrance?.cancel(); entrance = null;
    current = null; observer?.disconnect(); observer = null;
    if (timer) clearTimeout(timer); timer = null;
    if (reset) clearTimeout(reset); reset = null;
    if (shadow.hasAttribute('popover')) try { shadow.hidePopover?.(); } catch (_) {} shadow.remove();
  }
  function place() {
    if (document.fullscreenElement || !held(current)) { hide(); return false; }
    if (current.media && pairedController() && !pairedRail(current)) { hide(); return false; }
    if (shadow.parentElement === pairedController()?.st.copySlot) {
      const visible = pairedController().st.vis, box = shadow.getBoundingClientRect();
      if (visible && (box.left < Math.max(0,visible.left) || box.right > Math.min(innerWidth,visible.right) || box.top < Math.max(0,visible.top) || box.bottom > Math.min(innerHeight,visible.bottom))) { hide(); return false; }
      return true;
    }
    matchSite(shadow, current);
    if (current.media && !pairedRail(current)) {
      const spot = globalThis.MediaLatchInlineGeometry.playerCorner(current.media,current.owner,32,32,own);
      if (!spot) { hide(); return false; }
      shadow.style.left = spot.x + 'px'; shadow.style.top = spot.y + 'px';
      return true;
    }
    const r = current.owner.getBoundingClientRect(), l = Math.max(0, r.left), t = Math.max(0, r.top), right = Math.min(innerWidth, r.right), bottom = Math.min(innerHeight, r.bottom);
    if (right - l < 48 || bottom - t < 48) { hide(); return false; }
    let left = right - 40, top = t + 8;
    if (site === 'pixiv') {
      const rail = pairedRail(current), b = rail?.getBoundingClientRect();
      if (pairedController() && !rail) { hide(); return false; }
      left = b ? b.right + 4 : l + 44; top = b ? b.bottom - 32 : bottom - 40;
      if (left + 32 > right - 4 || top < t + 4) { hide(); return false; }
      if (left + 32 > right - 4 || top < t + 4) { hide(); return false; }
    }
    // Keep the existing Save/Save-all rail's entire box clear without changing its layout or event routing.
    for (const rail of document.querySelectorAll('[data-image-saver-inline]')) {
      const b = rail.getBoundingClientRect();
      if (b.width && b.height && left < b.right && left + 32 > b.left && top < b.bottom && top + 32 > b.top) left = b.left - 36;
    }
    if (left < l + 4) { hide(); return false; }
    for (let i = 0; i < 3 && left >= l + 4; i++, left -= 36) {
      const stack = document.elementsFromPoint?.(left + 16, top + 16) || [], hit = stack.find(n => !own(n));
      if (hit && !current.owner.contains(hit) && hit !== current.owner) { hide(); return false; }
      const action = hit?.closest?.('button,a,[role="button"],input,select,textarea');
      const mediaLink = action?.tagName === 'A' && current.media && action.contains(current.media) && pairedRail(current);
      if (action && action !== current.anchor && !mediaLink) continue;
      shadow.style.left = left + 'px'; shadow.style.top = top + 'px';
      return true;
    }
    hide(); return false;
  }
  function show(t, focused) {
    if (!t) { if (!own(document.activeElement)) hide(); return; }
    const pairedSlot = pairedRail(t) && pairedController()?.st.copySlot;
    const sameMount = pairedSlot ? shadow.parentElement === pairedSlot : !shadow.hasAttribute('data-paired');
    if (sameMount && current && current.owner === t.owner && current.url === t.url && (current.media === t.media || site === 'reddit') && held(t)) {
      current = t;
      if (focused) returnFocus = focused;
      place(); return;
    }
    hide(); current = t; returnFocus = focused || t.anchor;
    button.innerHTML = kit.copyIcon(); delete button.dataset.result; status.textContent = ''; setLabel(button);
    let mount = ['A','IMG','VIDEO'].includes(t.owner.tagName) ? t.owner.parentElement : t.owner;
    if (mount?.tagName === 'A') mount = mount.parentElement;
    if (!mount) { hide(); return; }
    const slot = pairedRail(current) && pairedController()?.st.copySlot;
    if (slot) {
      mount = slot;
      shadow.removeAttribute('popover');
      shadow.setAttribute('data-paired','');
      shadow.style.cssText='position:relative;display:flex;width:var(--ml-inline-square,32px);height:var(--ml-inline-square,32px);margin:0;padding:0;border:0;background:transparent;overflow:visible';
    } else {
      shadow.removeAttribute('data-paired');
      shadow.setAttribute('popover','manual');
      shadow.style.cssText=standaloneStyle;
    }
    mount.appendChild(shadow); kit.bindControl(shadow, () => current && held(current) ? mount : null);
    if (!place()) return;
    if (shadow.hasAttribute('popover')) try { shadow.showPopover?.(); } catch (_) {}
    const entry = pairedRail(current) && pairedController()?.st.enter;
    if (site !== 'reddit' && !slot && entry && entry.playState === 'running' && entry.effect && shadow.animate) {
      entrance = shadow.animate(entry.effect.getKeyframes(), entry.effect.getTiming());
      if (entry.startTime !== null) entrance.startTime = entry.startTime;
    }
    if (!slot) {
      observer = new MutationObserver(() => { if (!held(current)) hide(); else place(); });
      observer.observe(t.owner, { childList: true, subtree: true, attributes: true, attributeFilter: ['href','src','srcset','permalink','data-testid'] });
    }
  }
  async function copy(event) {
    event.preventDefault(); event.stopPropagation();
    const t = current;
    if (copying || !event.isTrusted || !kit.isBoundControl(shadow) || !held(t) || !place()) { if (!held(t)) hide(); return; }
    const url = links.sharePostUrl(kit.shareSource(t.url, t.owner), { ...kit.sharePreferences(), [c.key]: preference.get() });
    if (!url) return;
    const focused = root.activeElement === button;
    let result; copying = true; button.setAttribute('aria-busy', 'true');
    try { result = await kit.copyText(url); } catch (_) { result = {}; }
    finally { copying = false; button.removeAttribute('aria-busy'); }
    if (current !== t || !shadow.isConnected) return;
    if (focused && (document.activeElement === document.body || document.activeElement === shadow)) button.focus({ preventScroll: true });
    const key = result.copied ? 'inline.copied' : result.unconfirmed ? 'inline.copyUnconfirmed' : 'inline.clipboardFailed';
    const text = result.copied ? 'Link copied' : result.unconfirmed ? 'Copy could not be confirmed. Check the clipboard or try again' : 'Could not copy the link';
    button.innerHTML = result.copied ? kit.checkIcon() : kit.errorIcon(); setLabel(button, key, text); label(status, 'textContent', key, text);
    button.dataset.result = result.copied ? 'success' : result.unconfirmed ? 'unconfirmed' : 'failure';
    if (reset) clearTimeout(reset);
    reset = setTimeout(() => { reset = null; if (current === t) { button.innerHTML = kit.copyIcon(); setLabel(button); } }, 2200);
  }
  on(button, 'click', copy);
  for (const type of ['pointerdown','pointerup','mousedown','mouseup','dblclick','touchstart','touchend']) on(button, type, e => e.stopPropagation());
  on(button, 'keydown', e => {
    if (e.key === 'Tab' && e.shiftKey && pairedRail(current)) {
      const st = pairedController().st, cloud=st.count>=2?st.cloudAll?.button:st.cloud?.button,back=st.post&&!st.post.hidden?st.post:(cloud&&!cloud.hidden)?cloud:st.count>=2?st.btnAll:st.btn;
      e.preventDefault(); e.stopPropagation(); back?.focus({ preventScroll: true }); return;
    }
    if (e.key === 'Enter' || e.key === ' ') { e.stopPropagation(); return; }
    if (e.key !== 'Escape') return;
    e.preventDefault(); e.stopPropagation(); const back = returnFocus; dismissed = true; hide(); back?.focus?.({ preventScroll: true });
  });
  on(button, 'keyup', e => { if (e.key === 'Enter' || e.key === ' ') e.stopPropagation(); });
  function pairedHover(el) {
    if (!pairedController()) return false;
    const target = targetOf(el), pair = pairedTarget();
    return !!target?.media || !!pair && pair.owner === target?.owner;
  }
  on(document, 'pointerover', e => {
    if (pairedHover(e.target)) return;
    if (own(e.target)) { if (timer) clearTimeout(timer); timer = null; return; }
    if (dismissed) return;
    if (timer) clearTimeout(timer);
    const target = e.target; timer = setTimeout(() => { timer = null; if (!ended) show(targetOf(target)); }, 80);
  }, { passive: true });
  // Removing a top-layer button can synthesize pointerover below it; only actual movement rearms an Escape dismissal.
  on(document, 'pointermove', e => {
    if (pairedHover(e.target)) { if (!own(e.target)) dismissed = false; return; }
    if (!dismissed || own(e.target)) return;
    dismissed = false;
    if (timer) clearTimeout(timer);
    const target = e.target; timer = setTimeout(() => { timer = null; if (!ended) show(targetOf(target)); }, 80);
  }, { passive: true });
  // The clipboard fallback briefly focuses its private textarea; it must not dismiss its own result/retry control.
  on(document, 'focusin', e => {
    if (copying || (dismissed && e.target === returnFocus) || own(e.target)) return;
    dismissed = false;
    const target = targetOf(e.target);
    // Native profile/action links must remain tab stops before the appended owner control.
    if (!target && current?.owner.contains(e.target) && held(current)) { returnFocus = e.target; place(); }
    else show(target, e.target);
  }, true);
  on(document, 'focusout', e => { if (e.target === returnFocus) dismissed = false; }, true);
  function followViewport() {
    if (shadow.parentElement === pairedController()?.st.copySlot) return;
    if (!current || viewportFrame !== null) return;
    viewportFrame = window.requestAnimationFrame(() => {
      viewportFrame = null;
      if (current) place();
    });
  }
  on(window, 'scroll', followViewport, { capture: true, passive: true });
  on(window, 'resize', followViewport, { passive: true });
  on(window, 'popstate', hide);
  on(document, 'fullscreenchange', hide, true);
  on(window, 'pagehide', hide);
  on(document, 'visibilitychange', () => { if (document.hidden) hide(); });
  kit.navigation(() => { if (current && current.href !== location.href) hide(); });
  function syncPair() {
    const ctl = pairedController(); if (!ctl) return;
    const target = pairedTarget(ctl);
    // Paired controls fade and become inert with their one parent, including during an interrupted exit.
    if (!target && ctl.st.host?.isConnected && ctl.st.host.inert && shadow.parentElement===ctl.st.copySlot) return;
    // A recheck of another media card must not steal the focused standalone post.
    if (target && current && !current.media && current.owner !== target.owner && (current.owner.contains(document.activeElement) || document.activeElement === shadow)) return;
    if (!target && !current?.media) return;
    if (timer) clearTimeout(timer); timer = null;
    if (dismissed) return;
    if (target) show(target); else hide();
  }
  on(document, 'medialatch:inline-control', syncPair);
  const motion = window.matchMedia?.('(prefers-reduced-motion: reduce)');
  if (motion?.addEventListener) on(motion, 'change', () => { if (motion.matches) { entrance?.cancel(); entrance = null; } });
  globalThis.__medialatchCopyLinks = { site, targetOf, hide, ownsMedia: img => !!current && current.media === img && held(current), focusMedia(img) {
    const ctl = pairedController(), target = pairedTarget(ctl);
    if (document.fullscreenElement || !target || target.media !== img) return false;
    dismissed = false; show(target, ctl.st.keyEl || target.anchor); if (!current) return false;
    button.focus({ preventScroll: true }); return true;
  }, teardown() {
    ended = true; hide(); if (timer) clearTimeout(timer);
    for (const [el, type, fn, options] of listeners) el.removeEventListener(type, fn, options);
  } };
  syncPair();
})();
