/**
 * content/content_tiktok.js - TikTok DOM video-link copying and embed-friendly sharing.
 * Places Copy and Download below the selected video's native More button.
 * Strictly resolves canonical @user/video/id URLs and copies using the user's selected host.
 */

(function () {
  if (globalThis.__mediaLatchTikTokInitialized) return;
  // DEBUG-MENU-01: the shared journal client (lib/debug_journal.js); a no-op when it is absent. Outcomes only: never the copied link.
  const DBG = (globalThis.ImageSaverDebug && globalThis.ImageSaverDebug.client('content')) || { log() {} };
  DBG.log('tiktok', 'init', 'info');
  'use strict';
  const isLabel = globalThis.MediaLatchCopyKit.labeler();

  const TT_BUTTON_STYLES = `
.image-saver-tt-copy-wrap, .image-saver-tt-save-wrap {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 32px;
  height: 32px;
  border-radius: 8px;
  cursor: pointer;
  user-select: none;
  outline: none;
  box-sizing: border-box;
  margin: 0;
  pointer-events: auto;
  background-color: rgba(20, 20, 20, 0.72);
  color: #fff;
  z-index: 10;
  position: absolute;
}
.image-saver-tt-copy-wrap[data-motion="full"], .image-saver-tt-save-wrap[data-motion="full"] { transition: opacity .18s ease-out, background-color 0.2s, color 0.2s, transform 0.15s; }
.image-saver-tt-copy-wrap:hover, .image-saver-tt-save-wrap:hover {
  background-color: rgba(20, 20, 20, 0.88);
}
:is(.image-saver-tt-copy-wrap, .image-saver-tt-save-wrap)[data-motion="full"]:active { transform: scale(0.92); }
.image-saver-tt-copy-wrap.is-success {
  color: #22c55e !important;
}
.image-saver-tt-copy-wrap.is-error,
.image-saver-tt-copy-wrap.is-clipboard-error,
.image-saver-tt-save-wrap.is-error {
  color: #ef4444 !important;
}
.image-saver-tt-copy-wrap.is-unavailable {
  color: #f59e0b !important;
}
.image-saver-tt-copy-wrap.is-error[data-motion="full"], .image-saver-tt-copy-wrap.is-clipboard-error[data-motion="full"], .image-saver-tt-save-wrap.is-error[data-motion="full"] { animation: imageSaverTtShake 0.3s ease-in-out; }
@keyframes imageSaverTtShake {
  0%, 100% { transform: translateX(0); }
  25% { transform: translateX(-4px); }
  75% { transform: translateX(4px); }
}
.image-saver-tt-copy-wrap.is-unavailable[data-motion="full"] { animation: imageSaverTtPulse 0.3s ease-in-out; }
@keyframes imageSaverTtPulse {
  0%, 100% { transform: scale(1); }
  50% { transform: scale(1.18); }
}
.image-saver-tt-save-wrap[aria-disabled="true"] {
  opacity: 0.55;
  cursor: progress;
}
.image-saver-tt-copy-wrap:focus-visible, .image-saver-tt-save-wrap:focus-visible {
  outline: 2px solid currentColor;
  outline-offset: 2px;
}
.image-saver-tt-copy-btn {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 24px;
  height: 24px;
  pointer-events: none;
}
@media (hover: hover) {
  .image-saver-tt-hover-area:not(:hover):not(:has(:focus-visible)) .image-saver-tt-copy-wrap,
  .image-saver-tt-hover-area:not(:hover):not(:has(:focus-visible)) .image-saver-tt-save-wrap {
    opacity: 0;
    pointer-events: none;
  }
  .image-saver-tt-hover-area:not(:hover):not(:has(:focus-visible)) .image-saver-tt-copy-wrap[data-motion="full"],
  .image-saver-tt-hover-area:not(:hover):not(:has(:focus-visible)) .image-saver-tt-save-wrap[data-motion="full"] { transition-duration: .12s; }
}
.image-saver-tt-icon {
  width: 18px;
  height: 18px;
  display: block;
  pointer-events: none;
  flex-shrink: 0;
}
`;

  const SVG_LINK_ICON = globalThis.MediaLatchCopyKit.copyIcon('image-saver-tt-icon');

  // shared decorative glyphs (content/content_copy_kit.js): the inline download glyph and the success check
  const SVG_SAVE_ICON = globalThis.MediaLatchCopyKit.saveIcon('image-saver-tt-icon');
  const SVG_CHECK_ICON = globalThis.MediaLatchCopyKit.checkIcon('image-saver-tt-icon');

  const SVG_UNAVAILABLE_ICON = `<svg class="image-saver-tt-icon" viewBox="0 0 20 20" width="20" height="20" fill="currentColor">
    <path fill-rule="evenodd" d="M18 10a8 8 0 11-16 0 8 8 0 0116 0zm-7 4a1 1 0 11-2 0 1 1 0 012 0zm-1-9a1 1 0 00-1 1v4a1 1 0 102 0V6a1 1 0 00-1-1z" clip-rule="evenodd"/>
  </svg>`;

  const SVG_ERROR_ICON = globalThis.MediaLatchCopyKit.errorIcon('image-saver-tt-icon');

  const ALLOWED_TT_SHARE_HOSTS = globalThis.MediaLatchShareLinks.SHARE_HOSTS.ttShareHost;
  const DEFAULT_TT_SHARE_HOST = 'tnktok.com';
  const ttShare = globalThis.MediaLatchCopyKit.shareHost('ttShareHost', ALLOWED_TT_SHARE_HOSTS, DEFAULT_TT_SHARE_HOST);

  /**
   * Constructs an embed-friendly or canonical share URL for a TikTok video.
   * Uses the exact shared TikTok mirror/mode allowlist.
   * Input must be HTTPS tiktok.com URL with valid /@user/video/id path.
   * Tracking cleanup is configurable; meaningful query parameters and fragments survive.
   */
  function formatTikTokShareUrl(rawUrl, targetHost = ttShare.get()) {
    const host = ALLOWED_TT_SHARE_HOSTS.includes(targetHost) ? targetHost : DEFAULT_TT_SHARE_HOST;
    return globalThis.MediaLatchShareLinks.sharePostUrl(rawUrl, { ...globalThis.MediaLatchCopyKit.sharePreferences(), ttShareHost: host }) || null;
  }

  function ensureTtButtonStyles() {
    if (typeof document === 'undefined') return;
    if (document.getElementById('image-saver-tt-styles')) return;
    try {
      const styleEl = document.createElement('style');
      styleEl.id = 'image-saver-tt-styles';
      styleEl.textContent = TT_BUTTON_STYLES;
      (document.head || document.documentElement || document.body)?.appendChild(styleEl);
    } catch (_) {}
  }

  /**
   * Validates if a string is a legitimate TikTok Snowflake video ID.
   * TikTok video IDs are 64-bit integer strings, 15 to 22 digits (typically 18-20 digits).
   */
  function isValidTikTokVideoId(id) {
    if (!id || typeof id !== 'string') return false;
    const trimmed = id.trim();
    return /^\d{15,22}$/.test(trimmed);
  }

  /**
   * Validates if a string is a legitimate TikTok username.
   */
  function isValidTikTokUsername(name) {
    if (!name || typeof name !== 'string') return false;
    const trimmed = name.trim();
    return /^[a-zA-Z0-9_.-]{2,50}$/.test(trimmed) &&
           !['explore', 'live', 'following', 'foryou', 'friends', 'video', 'tag'].includes(trimmed.toLowerCase());
  }

  /**
   * Extracts author username from multiple redundant sources within the card container.
   */
  function extractAuthorFromCard(card) {
    if (!card || typeof card.querySelectorAll !== 'function') return null;

    // 1. Author avatar link
    const avatarLink = card.querySelector('a[data-e2e="video-author-avatar"], a[data-e2e="browse-user-avatar"]');
    if (avatarLink) {
      const href = (avatarLink.getAttribute && avatarLink.getAttribute('href')) || avatarLink.href || '';
      const m = href.match(/\/@([a-zA-Z0-9_.-]+)/i);
      if (m && isValidTikTokUsername(m[1])) return m[1];
    }

    // 2. Author uniqueid elements (text or href)
    const uniqueIdEls = Array.from(card.querySelectorAll('[data-e2e="video-author-uniqueid"], [data-e2e="browse-username"], a[data-e2e*="uniqueid"], span[data-e2e*="uniqueid"], h3[data-e2e*="uniqueid"], p[data-e2e*="uniqueid"]'));
    for (const el of uniqueIdEls) {
      const href = (el.getAttribute && el.getAttribute('href')) || el.href || '';
      const hrefMatch = href.match(/\/@([a-zA-Z0-9_.-]+)/i);
      if (hrefMatch && isValidTikTokUsername(hrefMatch[1])) return hrefMatch[1];

      const text = (el.textContent || '').trim();
      const textMatch = text.match(/^@?([a-zA-Z0-9_.-]+)$/);
      if (textMatch && isValidTikTokUsername(textMatch[1])) return textMatch[1];
    }

    // 3. Any anchor starting with /@ (skipping video links)
    const allUserAnchors = Array.from(card.querySelectorAll('a[href^="/@"], a[href*="/@"]'));
    for (const a of allUserAnchors) {
      const href = (a.getAttribute && a.getAttribute('href')) || a.href || '';
      if (href.includes('/video/')) continue;
      const m = href.match(/\/@([a-zA-Z0-9_.-]+)/i);
      if (m && isValidTikTokUsername(m[1])) return m[1];
    }

    // 4. React fiber/props if present
    try {
      const propsKey = Object.keys(card).find(k => k.startsWith('__reactProps') || k.startsWith('__reactFiber'));
      if (propsKey && card[propsKey]) {
        const item = card[propsKey].itemInfo || card[propsKey].memoizedProps?.itemInfo || card[propsKey].videoData;
        const u = item?.author?.uniqueId || item?.author?.id;
        if (u && isValidTikTokUsername(String(u))) return String(u);
      }
    } catch (_) {}

    return null;
  }

  /**
   * Extracts valid Snowflake video ID and provenance source from same-card elements.
   * Strictly validates numeric Snowflake format (/^\d{15,22}$/) to avoid bogus IDs.
   * Directly queries actual ID-bearing elements to prevent preceding icon elements without IDs
   * from masking later ID-bearing buttons.
   */
  function extractVideoIdDetailsFromCard(card) {
    if (!card || typeof card.querySelectorAll !== 'function') return { id: null, source: 'none' };

    // 1. Direct anchor containing /video/{id}
    const anchors = Array.from(card.querySelectorAll('a[href*="/video/"]'));
    for (const a of anchors) {
      const href = (a.getAttribute && a.getAttribute('href')) || a.href || '';
      const m = href.match(/\/video\/(\d{15,22})/i);
      if (m && isValidTikTokVideoId(m[1])) return { id: m[1], source: 'anchor' };
    }

    // 2. Direct search for elements with explicit ID-bearing attributes:
    // Querying actual ID-bearing attributes directly ensures that any preceding
    // icon or wrapper elements without an ID attribute never intercept the lookup.
    const idElements = Array.from(card.querySelectorAll(
      '[data-more-menu-item-id], [data-item-id], [data-video-id], [data-id], [data-more-menu-id]'
    ));
    for (const el of idElements) {
      const rawId = (el.getAttribute && (
        el.getAttribute('data-more-menu-item-id') ||
        el.getAttribute('data-item-id') ||
        el.getAttribute('data-video-id') ||
        el.getAttribute('data-id') ||
        el.getAttribute('data-more-menu-id')
      )) || el.dataset?.moreMenuItemId || el.dataset?.itemId || el.dataset?.videoId;

      if (rawId && isValidTikTokVideoId(String(rawId).trim())) {
        return { id: String(rawId).trim(), source: 'more-menu-attr' };
      }
    }

    // 3. Fallback: inspect more-menu icon elements and their nearest ID-bearing container/children
    const menuIcons = Array.from(card.querySelectorAll('[data-e2e="more-menu-icon"], button[class*="More"]'));
    for (const icon of menuIcons) {
      for (const attr of ['data-more-menu-item-id', 'data-item-id', 'data-video-id', 'data-id']) {
        const val = icon.getAttribute && icon.getAttribute(attr);
        if (val && isValidTikTokVideoId(String(val).trim())) return { id: String(val).trim(), source: 'more-menu-carrier' };
      }
      const carrier = (icon.closest && icon.closest('[data-more-menu-item-id], [data-item-id], [data-video-id], [data-id]')) ||
                      (icon.querySelector && icon.querySelector('[data-more-menu-item-id], [data-item-id], [data-video-id], [data-id]'));
      if (carrier) {
        const rawId = (carrier.getAttribute && (
          carrier.getAttribute('data-more-menu-item-id') ||
          carrier.getAttribute('data-item-id') ||
          carrier.getAttribute('data-video-id') ||
          carrier.getAttribute('data-id')
        )) || carrier.dataset?.moreMenuItemId || carrier.dataset?.itemId;
        if (rawId && isValidTikTokVideoId(String(rawId).trim())) {
          return { id: String(rawId).trim(), source: 'more-menu-carrier' };
        }
      }
    }

    // 4. Video player / XGPlayer element IDs
    const playerEls = Array.from(card.querySelectorAll('[id*="xgwrapper"], [id*="xgvideo"], video[id], div[id*="player"]'));
    for (const el of playerEls) {
      const idStr = el.id || (el.getAttribute && el.getAttribute('id')) || '';
      const m = idStr.match(/(?:xgwrapper|xgvideo|player|video)[-_]\d+[-_](\d{15,22})/i) ||
                idStr.match(/[-_](\d{15,22})(?:[-_]|$)/);
      if (m && isValidTikTokVideoId(m[1])) return { id: m[1], source: 'xgplayer' };
    }

    // 5. Video element attributes
    const videos = Array.from(card.querySelectorAll('video'));
    for (const v of videos) {
      const vid = (v.getAttribute && (v.getAttribute('data-id') || v.getAttribute('data-item-id'))) || v.dataset?.id;
      if (vid && isValidTikTokVideoId(String(vid).trim())) return { id: String(vid).trim(), source: 'video-elem' };
    }

    // 6. Input or share elements containing /video/{id}
    const inputs = Array.from(card.querySelectorAll('input[value*="/video/"], [data-share-url], [data-url]'));
    for (const inp of inputs) {
      const val = (inp.getAttribute && (inp.getAttribute('value') || inp.getAttribute('data-share-url') || inp.getAttribute('data-url'))) || inp.value || '';
      const m = val.match(/\/video\/(\d{15,22})/i);
      if (m && isValidTikTokVideoId(m[1])) return { id: m[1], source: 'input-share' };
    }

    // 7. React fiber/props if present
    try {
      const propsKey = Object.keys(card).find(k => k.startsWith('__reactProps') || k.startsWith('__reactFiber'));
      if (propsKey && card[propsKey]) {
        const item = card[propsKey].itemInfo || card[propsKey].memoizedProps?.itemInfo || card[propsKey].videoData;
        const vid = item?.id || item?.itemInfo?.id;
        if (vid && isValidTikTokVideoId(String(vid))) return { id: String(vid), source: 'react-props' };
      }
    } catch (_) {}

    return { id: null, source: 'none' };
  }

  function extractVideoIdFromCard(card) {
    return extractVideoIdDetailsFromCard(card).id;
  }

  /**
   * Resolves the strict owning article or card element.
   * Strictly scopes to the owning recommend-list-item-container article,
   * never a broad main/section or neighboring card.
   */
  function resolveOwningTikTokCard(container) {
    if (!container || typeof container !== 'object') return null;

    // 1. If container itself is a card element
    if (typeof container.matches === 'function') {
      if (container.matches('article[data-e2e="recommend-list-item-container"], article[id^="one-column-item-"], article, [data-e2e="recommend-list-item-container"], [data-e2e="feed-item"], [data-e2e="user-post-item"], [data-e2e="browse-video"], [data-e2e="video-detail-container"]')) {
        return container;
      }
    }

    // 2. Look up for closest owning article or feed-item container
    if (typeof container.closest === 'function') {
      const article = container.closest('article[data-e2e="recommend-list-item-container"], article[id^="one-column-item-"], article');
      if (article) return article;

      const feedItem = container.closest('[data-e2e="recommend-list-item-container"], [data-e2e="feed-item"], [data-e2e="user-post-item"], [data-e2e="browse-video"], [data-e2e="video-detail-container"], div[class*="VideoDetailContainer"], div[class*="DivVideoDetailContainer"]');
      if (feedItem) return feedItem;
    }

    const tagName = (container.tagName || '').toLowerCase();
    if (tagName === 'article') return container;

    // Disallow broad page-level containers (main, body, html)
    if (tagName === 'main' || tagName === 'body' || tagName === 'html') {
      return null;
    }

    return container;
  }

  /**
   * Extracts canonical /@user/video/{videoId} URL from a TikTok video item container.
   * Strictly isolates per-item ownership. Never falls back to page URL on multi-video feeds.
   * Strictly scopes to owning card container; fails closed on broad containers.
   */
  function extractTikTokUrl(container, currentWindowUrl = null) {
    if (!container) return null;

    const card = resolveOwningTikTokCard(container);
    if (!card || typeof card.querySelectorAll !== 'function') return null;

    // Guard against broad containers spanning multiple cards: fail closed
    const nestedCards = card.querySelectorAll('article[data-e2e="recommend-list-item-container"], article[id^="one-column-item-"]');
    if (nestedCards.length > 1) {
      return null;
    }

    // 1. Primary: search for video link anchor containing both user and video ID
    const anchors = Array.from(card.querySelectorAll('a[href*="/video/"]'));
    for (const a of anchors) {
      const href = (a.getAttribute && a.getAttribute('href')) || a.href || '';
      const match = href.match(/\/@([a-zA-Z0-9_.-]+)\/video\/(\d{15,22})/i);
      if (match && isValidTikTokUsername(match[1]) && isValidTikTokVideoId(match[2])) {
        return `https://www.tiktok.com/@${match[1]}/video/${match[2]}`;
      }
    }

    // 2. Resolve author and videoId from same-card elements
    const author = extractAuthorFromCard(card);
    const videoId = extractVideoIdFromCard(card);

    if (author && videoId && isValidTikTokUsername(author) && isValidTikTokVideoId(videoId)) {
      return `https://www.tiktok.com/@${author}/video/${videoId}`;
    }

    // 3. Check for input or share elements containing canonical video link
    const inputs = Array.from(card.querySelectorAll('input[value*="/video/"], [data-share-url], [data-url]'));
    for (const inp of inputs) {
      const val = (inp.getAttribute && (inp.getAttribute('value') || inp.getAttribute('data-share-url') || inp.getAttribute('data-url'))) || inp.value || '';
      const match = val.match(/\/@([a-zA-Z0-9_.-]+)\/video\/(\d{15,22})/i);
      if (match && isValidTikTokUsername(match[1]) && isValidTikTokVideoId(match[2])) {
        return `https://www.tiktok.com/@${match[1]}/video/${match[2]}`;
      }
    }

    // 4. Standalone single-video page fallback (strictly disallowed if multiple feed items exist)
    const pageUrl = currentWindowUrl || (typeof window !== 'undefined' ? window.location?.href : '');
    if (pageUrl) {
      const pageMatch = pageUrl.match(/(?:tiktok\.com)\/@([a-zA-Z0-9_.-]+)\/video\/(\d{15,22})/i);
      if (pageMatch && isValidTikTokUsername(pageMatch[1]) && isValidTikTokVideoId(pageMatch[2])) {
        const docItems = typeof document !== 'undefined' && document.querySelectorAll
          ? document.querySelectorAll('article[data-e2e="recommend-list-item-container"], [data-e2e="recommend-list-item-container"], [data-e2e="feed-item"], article[id^="one-column-item-"]')
          : [];
        if (docItems.length <= 1) {
          return `https://www.tiktok.com/@${pageMatch[1]}/video/${pageMatch[2]}`;
        }
      }
    }

    return null;
  }

  // The native More button is inside the card's overlay (observed live). Share/menu/rail containers are never placement fallbacks.
  const CARD = 'article, [data-e2e="recommend-list-item-container"], [data-e2e="feed-item"], [data-e2e="user-post-item"], [data-e2e="browse-video"], [data-e2e="video-detail-container"]';
  const PORTAL = '[data-e2e="context-menu"], [data-e2e*="right-click-menu"], [role="menu"]';
  const inPortal = (el) => Boolean(el && typeof el.closest === 'function' && el.closest(PORTAL));
  function isOwnCard(card) {
    try {
      if (!card || typeof card.querySelectorAll !== 'function' || typeof card.matches !== 'function' || !card.matches(CARD) || inPortal(card)) return false;
      return card.querySelectorAll('article, [data-e2e="recommend-list-item-container"]').length === 0 && card.querySelectorAll('[id^="xgwrapper-"]').length <= 1;
    } catch (_) { return false; }
  }
  function anchorOf(card) {
    try {
      if (!isOwnCard(card)) return null;
      const candidates = Array.from(card.querySelectorAll('button[data-e2e="more-menu-icon"]')).filter(m => !inPortal(m));
      // Recommendations without More require one player that agrees with the current route or its own post link.
      if (!candidates.length && card.matches('article[data-e2e="recommend-list-item-container"]')) {
        const players = card.querySelectorAll('[id^="xgwrapper-"] video');
        if (players.length !== 1 || card.querySelectorAll('video').length !== 1 || !['relative', 'absolute', 'fixed', 'sticky'].includes(getComputedStyle(card).position)) return null;
        const video = players[0], wrapper = video.closest('[id^="xgwrapper-"]'), item = ITEM.exec(wrapper?.id || '')?.[1];
        const route = /^\/@([A-Za-z0-9_.-]+)\/video\/(\d+)\/?$/.exec(location.pathname);
        const feedUrl = /^\/(?:foryou\/?)?$/.test(location.pathname) ? extractTikTokUrl(card) : null;
        const postUrl = route && isValidTikTokUsername(route[1]) && route[2] === item
          ? `https://www.tiktok.com/@${route[1]}/video/${item}`
          : (feedUrl && new URL(feedUrl).pathname.split('/')[3] === item ? feedUrl : null);
        const box = card.getBoundingClientRect(), player = video.getBoundingClientRect();
        if (!isValidTikTokVideoId(item) || !postUrl || player.width < 80 || player.height < 110 || player.left < box.left || player.right > box.right || player.top < box.top || player.bottom > box.bottom) return null;
        const x = Math.max(0, player.left) + (Math.min(window.innerWidth, player.right) - Math.max(0, player.left)) / 2;
        const y = Math.max(0, player.top) + (Math.min(window.innerHeight, player.bottom) - Math.max(0, player.top)) / 2;
        if (x < 0 || y < 0 || x >= window.innerWidth || y >= window.innerHeight || player.right <= 0 || player.bottom <= 0 || player.left >= window.innerWidth || player.top >= window.innerHeight) return null;
        const hit = document.elementFromPoint(x, y);
        if (!hit || (!card.contains(hit) && !(route && (hit === document.body || hit === document.documentElement))) || inPortal(hit)) return null;
        const cover = hit.closest('dialog, [role="dialog"], [aria-modal="true"], [class*="Modal" i], tiktok-cookie-banner');
        if (cover && !cover.contains(video)) return null;
        return { more: video, host: card, area: card, routeUrl: postUrl };
      }
      // The profile's browse viewer has no More icon; its own wrapper must agree with the opened item.
      if (!candidates.length && card.matches('[data-e2e="browse-video"]') && card.closest('[role="dialog"]')) {
        const players = card.querySelectorAll('[id^="xgwrapper-"] video'), area = card.parentElement;
        if (players.length !== 1 || !area || area.querySelectorAll('video').length !== 1 || inPortal(area) || getComputedStyle(card).position === 'static') return null;
        const video = players[0], item = ITEM.exec(video.closest('[id^="xgwrapper-"]').id)?.[1], url = extractTikTokUrl(card);
        const route = /^\/@[A-Za-z0-9_.-]+\/video\/(\d+)\/?$/.exec(location.pathname)?.[1], box = card.getBoundingClientRect();
        if (!item || item !== route || !url || new URL(url).pathname.split('/')[3] !== item || box.width < 80 || box.height < 110) return null;
        return { more: video, host: card, area };
      }
      if (candidates.length !== 1) return null;
      const more = candidates[0], host = more.offsetParent;
      if (!more.isConnected || !host || !host.isConnected || !card.contains(host) || inPortal(host) || resolveOwningTikTokCard(more) !== card) return null;
      if (more.offsetWidth <= 0 || more.offsetHeight <= 0) return null;
      return { more, host };
    } catch (_) { return null; }
  }
  function positionControls(card, anchor) {
    // The overlay may be a pointer-transparent sibling of the video; hover their nearest shared media container.
    const video = card.querySelector('video');
    let area = anchor.area || anchor.host;
    while (area && area !== card && !area.contains(video)) area = area.parentElement;
    if (area && area !== card && video) area.classList.add('image-saver-tt-hover-area');
    const copy = card.querySelector('.image-saver-tt-copy-wrap'), save = card.querySelector('.image-saver-tt-save-wrap');
    const kit = globalThis.MediaLatchCopyKit;
    const w = save ? 68 + 36 * (Number(kit.cloudProviders().length > 0) + Number(kit.postingAvailable())) : 32;
    const blocked = anchor.more !== video ? anchor.more.getBoundingClientRect?.() : null;
    const spot = globalThis.MediaLatchInlineGeometry?.playerCorner(video || anchor.host,anchor.host,w,32,hit=>copy?.contains(hit) || save?.contains(hit),blocked);
    for (const [el,offset] of [[copy,0],[save,36]]) {
      if (!el || el.parentElement !== anchor.host) continue;
      el.inert = !spot;
      if (el.style.visibility !== (spot ? '' : 'hidden')) el.style.visibility = spot ? '' : 'hidden';
      if (!spot) continue;
      const left = spot.left + offset + 'px', top = spot.top + 'px';
      if (el.style.left !== left) el.style.left = left;
      if (el.style.top !== top) el.style.top = top;
    }
    if (save) kit.cloudSave(save,{inside:true,inPlayer:true,save:target=>requestSave(save,target)}).place();
  }

  // Download (TikTok only): a trusted press freezes the card's ONE player (wrapper item id, stream address, page) when it is on screen and not
  // covered; only a one-shot token and the item id go to the worker, which asks this document to prove the frozen player again
  // (TIKTOK_INLINE_PROOF) and resolves that player's own item (worker/site_resolvers.js). No right-click capture is read or written.
  const saves = new Map();
  const ITEM = /^xgwrapper-\d+-(\d{5,30})$/;
  function freezePlayer(card, wrap) {
    try {
      const players = Array.from(card.querySelectorAll('[id^="xgwrapper-"] video'));
      if (players.length !== 1 || !wrap.isConnected || !card.contains(wrap)) return null;
      const v = players[0], wrapper = v.closest('[id^="xgwrapper-"]'), m = ITEM.exec(wrapper ? wrapper.id : ''), stream = String(v.currentSrc || '');
      if (!m || !stream.startsWith('blob:' + location.origin + '/')) return null;
      const r = v.getBoundingClientRect(), x0 = Math.max(r.left, 0), y0 = Math.max(r.top, 0), x1 = Math.min(r.right, window.innerWidth), y1 = Math.min(r.bottom, window.innerHeight);
      if (x1 <= x0 || y1 <= y0) return null;
      // the centre of its visible part must show this card on top: covered by a dialog, TikTok's menu or another layer is refused, and offscreen
      // (no visible part: that centre lies outside the viewport, where elementFromPoint answers null) as well
      const top = document.elementFromPoint((x0 + x1) / 2, (y0 + y1) / 2);
      const anchor = anchorOf(card), area = anchor?.area || card;
      // In the direct recommendation view the player itself can be pointer-transparent. A trusted press on our bound, route-matched control still names its one player.
      const transparent = anchor?.routeUrl && anchor.more === v && !document.hidden && (top === document.body || top === document.documentElement) && getComputedStyle(v).pointerEvents === 'none';
      if (!top || (!area.contains(top) && !transparent)) return null;
      const cover = top.closest('dialog, [role="dialog"], [aria-modal="true"], [class*="Modal" i], tiktok-cookie-banner, ' + PORTAL);
      if (cover && !cover.contains(v)) return null;
      return { ref: new WeakRef(v), card: new WeakRef(card), item: m[1], stream, href: location.href, at: Date.now(), routeUrl: anchor?.routeUrl };
    } catch (_) { return null; }
  }
  function saveState(wrap, failed = false) {
    wrap.classList.toggle('is-error', failed);
    wrap.querySelector('.image-saver-tt-copy-btn').innerHTML = failed ? SVG_ERROR_ICON : SVG_SAVE_ICON;
    const key = failed ? 'downloads.commandFailed' : 'inline.saveThisAria';
    const fallback = failed ? 'The action could not be completed.' : 'MediaLatch: Save this media';
    isLabel(wrap, 'title', key, fallback);
    isLabel(wrap, 'aria-label', key, fallback);
  }
  const saveTargets=new WeakMap();
  const saveFeedbacks=new WeakMap();
  function requestSave(wrap,saveTarget='local') {
    if (wrap.getAttribute('aria-disabled') === 'true' && saveTargets.get(wrap)===saveTarget) return;
    saveTargets.set(wrap,saveTarget); // a second press of the same request
    saveState(wrap);
    const card = resolveOwningTikTokCard(wrap), anchor = anchorOf(card);
    const frozen = anchor && wrap.parentElement === anchor.host && freezePlayer(card, wrap);
    if (!frozen) {
      DBG.log('tiktok.save', 'press', 'refused', 'NO_PLAYER');
      saveState(wrap, true);
      return;
    }
    wrap.setAttribute('aria-disabled', 'true'); setTimeout(() => wrap.removeAttribute('aria-disabled'), 1500);
    const token = Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, '0')).join('');
    saves.set(token, frozen); for (const k of saves.keys()) { if (saves.size <= 8) break; saves.delete(k); }
    DBG.log('tiktok.save', 'press', 'ok');
    try {
      const draft=saveTarget==='draft',copyText=draft&&globalThis.MediaLatchCopyKit?.copyPostText?.()!==false;
      const caption=copyText?Array.from(card.querySelectorAll('[data-e2e="video-desc"]')).find(el=>resolveOwningTikTokCard(el)===card):null;
      const sent = chrome.runtime.sendMessage({ action: 'TIKTOK_INLINE_SAVE', token, item: frozen.item, saveTarget, ...draft?{postCount:1,postSource:location.href}:{}, ...copyText?{postText:(caption?.textContent || '').slice(0,10000)}:{} });
      if(saveTarget!=='draft')saveFeedbacks.get(wrap)?.track(frozen,sent,saveTarget);
      if (sent && typeof sent.catch === 'function') sent.catch(() => saveState(wrap, true));
    } catch (_) { saveState(wrap, true); }
  }
  // Only the worker (no tab) may ask, once per token; a token this instance did not issue gets no answer here.
  try {
    chrome.runtime.onMessage.addListener((m, sender, respond) => {
      if (!m || m.action !== 'TIKTOK_INLINE_PROOF' || !sender || sender.tab || sender.id !== chrome.runtime.id || !saves.has(m.token)) return;
      const f = saves.get(m.token); saves.delete(m.token);
      const v = f.ref.deref(), c = f.card.deref(), wrapper = v && v.closest('[id^="xgwrapper-"]'), m2 = ITEM.exec(wrapper ? wrapper.id : '');
      const held = Boolean(Date.now() - f.at < 30000 && f.href === location.href && v && c && v.isConnected && c.contains(v) && m2 && m2[1] === f.item &&
        String(v.currentSrc || '') === f.stream && c.querySelectorAll('[id^="xgwrapper-"] video').length === 1 && (!f.routeUrl || anchorOf(c)?.routeUrl === f.routeUrl));
      respond(held ? { ok: true, media: { item: f.item, stream: f.stream } } : { ok: false, reason: 'STALE_ITEM' });
      return true;
    });
  } catch (_) {}
  function makeSaveButton() {
    const wrap = document.createElement('div');
    wrap.className = 'image-saver-tt-save-wrap';
    globalThis.MediaLatchCopyKit.bindInlineMotion?.(wrap);
    globalThis.MediaLatchCopyKit.bindControl(wrap, () => anchorOf(resolveOwningTikTokCard(wrap))?.host);
    wrap.setAttribute('role', 'button');
    wrap.setAttribute('tabindex', '0');
    isLabel(wrap, 'title', 'inline.saveThisAria', 'MediaLatch: Save this media');
    isLabel(wrap, 'aria-label', 'inline.saveThisAria', 'MediaLatch: Save this media');
    const btn = document.createElement('div');
    btn.className = 'image-saver-tt-copy-btn';
    btn.innerHTML = SVG_SAVE_ICON;
    wrap.appendChild(btn);
    saveFeedbacks.set(wrap,globalThis.MediaLatchCopyKit.saveFeedback?.(wrap,{freeze:()=>freezePlayer(resolveOwningTikTokCard(wrap),wrap),store:saves,action:'TIKTOK_INLINE_SAVE',glyph:'.image-saver-tt-copy-btn'}));
    const press = (e) => {
      if(e.target?.closest?.('[data-medialatch-cloud],[data-medialatch-cloud-menu]'))return;
      if (!e || !e.isTrusted || (e.type === 'keydown' && e.key !== 'Enter' && e.key !== ' ')) return;
      e.preventDefault(); e.stopPropagation(); if (typeof e.stopImmediatePropagation === 'function') e.stopImmediatePropagation();
      if (!globalThis.MediaLatchCopyKit.isBoundControl(wrap)) { requestThrottledScan(); return; }
      requestSave(wrap);
    };
    wrap.addEventListener('click', press);
    wrap.addEventListener('keydown', press);
    globalThis.MediaLatchCopyKit.cloudSave(wrap,{inside:true,inPlayer:true,save:target=>requestSave(wrap,target)});
    return wrap;
  }
  // One Download beside the card's Copy in DOM order, only while the card holds exactly one player.
  function ensureSaveButton(card, rail, copyWrap) {
    try {
      const all = Array.from(card.querySelectorAll('.image-saver-tt-save-wrap'));
      if (card.querySelectorAll('[id^="xgwrapper-"] video').length !== 1) { all.forEach((w) => w.remove()); return; }
      let kept = null;
      for (const w of all) { if (!kept && w.parentElement === rail && globalThis.MediaLatchCopyKit.isBoundControl(w)) kept = w; else w.remove(); }
      if (!kept) kept = makeSaveButton();
      if (kept.previousElementSibling !== copyWrap) rail.insertBefore(kept, copyWrap.nextSibling);
    } catch (_) {}
  }

  // One Copy and Download pair in a free corner of the card's own player.
  function injectCopyButtonToTikTokVideo(container) {
    if (!container || typeof container.querySelector !== 'function') return false;
    // A missing, hidden or ambiguous native anchor gets no control.
    const videoContainer = resolveOwningTikTokCard(container);
    if (!isOwnCard(videoContainer)) return false;
    const anchor = anchorOf(videoContainer);
    if (!anchor) return false;
    const actionBar = anchor.host;

    // One Copy per card: retain only the one in the native More containing block.
    let existingBtn = null;
    for (const w of Array.from(videoContainer.querySelectorAll('.image-saver-tt-copy-wrap'))) {
      if (!existingBtn && w.parentElement === actionBar && globalThis.MediaLatchCopyKit.isBoundControl(w)) existingBtn = w;
      else w.remove();
    }
    if (existingBtn) {
      ensureSaveButton(videoContainer, actionBar, existingBtn);
      positionControls(videoContainer, anchor);
      return false;
    }

    if (typeof document === 'undefined') return false;

    const wrap = document.createElement('div');
    wrap.className = 'image-saver-tt-copy-wrap';
    globalThis.MediaLatchCopyKit.bindInlineMotion?.(wrap);
    globalThis.MediaLatchCopyKit.bindControl(wrap, () => anchorOf(resolveOwningTikTokCard(wrap))?.host);
    wrap.setAttribute('role', 'button');
    wrap.setAttribute('tabindex', '0');
    isLabel(wrap, 'title', 'inline.copyVideo', 'MediaLatch: Скопировать ссылку на видео');
    isLabel(wrap, 'aria-label', 'inline.copyVideoAria', 'Copy video link');

    const btn = document.createElement('div');
    btn.className = 'image-saver-tt-copy-btn';
    btn.innerHTML = SVG_LINK_ICON;
    wrap.appendChild(btn);

    let feedbackTimer, copyAttempt = 0;
    wrap.addEventListener('click', async (e) => {
      if (e && typeof e.preventDefault === 'function') e.preventDefault();
      if (e && typeof e.stopPropagation === 'function') e.stopPropagation();
      if (e && typeof e.stopImmediatePropagation === 'function') e.stopImmediatePropagation();
      if (!globalThis.MediaLatchCopyKit.isBoundControl(wrap)) { requestThrottledScan(); return; }

      const attempt = ++copyAttempt;
      clearTimeout(feedbackTimer);
      const owningCard = resolveOwningTikTokCard(wrap) ||
                         resolveOwningTikTokCard(videoContainer) ||
                         videoContainer;

      const author = extractAuthorFromCard(owningCard);
      const { id: videoId, source: idSource } = extractVideoIdDetailsFromCard(owningCard);

      // Record diagnostic attributes on wrap for inspection in DevTools Elements tab
      wrap.setAttribute('data-diagnostic-card-found', owningCard ? 'true' : 'false');
      wrap.setAttribute('data-diagnostic-author', author ? 'true' : 'false');
      wrap.setAttribute('data-diagnostic-video-id', videoId ? 'true' : 'false');
      wrap.setAttribute('data-diagnostic-id-source', idSource);

      const rawUrl = anchorOf(owningCard)?.routeUrl || extractTikTokUrl(owningCard);
      const shareUrl = rawUrl ? formatTikTokShareUrl(globalThis.MediaLatchCopyKit.shareSource(rawUrl, owningCard), ttShare.get()) : null;

      if (!shareUrl) {
        wrap.setAttribute('data-diagnostic-clipboard', 'skipped');
        wrap.setAttribute('data-diagnostic-result', 'unavailable'); DBG.log('tiktok.copy', 'link', 'failed', 'NO_SHARE_URL');
        wrap.classList.remove('is-success');
        wrap.classList.remove('is-clipboard-error');
        wrap.classList.remove('is-error');
        wrap.classList.add('is-unavailable');
        wrap.classList.add('is-error');
        btn.innerHTML = SVG_UNAVAILABLE_ICON;
        isLabel(wrap, 'title', 'inline.videoUnavailable', 'MediaLatch: Ссылка на видео недоступна');

        if (typeof console !== 'undefined' && typeof console.debug === 'function') {
          console.debug('[MediaLatch TikTok] Video URL unavailable on card:', {
            cardTag: owningCard?.tagName?.toLowerCase(),
            cardId: owningCard?.id || null,
            authorFound: Boolean(author),
            videoIdFound: Boolean(videoId),
            idSource
          });
        }

        feedbackTimer = setTimeout(() => {
          wrap.classList.remove('is-unavailable');
          wrap.classList.remove('is-error');
          btn.innerHTML = SVG_LINK_ICON;
          isLabel(wrap, 'title', 'inline.copyVideo', 'MediaLatch: Скопировать ссылку на видео');
        }, 2000);
        return;
      }

      const { copied, unconfirmed, method } = await globalThis.MediaLatchCopyKit.copyText(shareUrl);
      if (attempt !== copyAttempt || !wrap.isConnected) return;
      DBG.log('tiktok.copy', 'link', copied ? 'ok' : unconfirmed ? 'refused' : 'failed', copied ? undefined : unconfirmed ? 'CLIPBOARD_UNCONFIRMED' : 'CLIPBOARD_FAILED', { method });
      wrap.setAttribute('data-diagnostic-clipboard', copied ? 'success' : unconfirmed ? 'unconfirmed' : 'failure');
      wrap.setAttribute('data-diagnostic-method', method);

      if (copied) {
        wrap.setAttribute('data-diagnostic-result', 'success');
        wrap.classList.remove('is-unavailable');
        wrap.classList.remove('is-clipboard-error');
        wrap.classList.remove('is-error');
        wrap.classList.add('is-success');
        btn.innerHTML = SVG_CHECK_ICON;
        isLabel(wrap, 'title', 'inline.copied', '✓ Ссылка скопирована!');

        if (typeof console !== 'undefined' && typeof console.debug === 'function') {
          console.debug('[MediaLatch TikTok] Link copied successfully:', {
            shareHost: ttShare.get(),
            idSource
          });
        }

        feedbackTimer = setTimeout(() => {
          wrap.classList.remove('is-success');
          btn.innerHTML = SVG_LINK_ICON;
          isLabel(wrap, 'title', 'inline.copyVideo', 'MediaLatch: Скопировать ссылку на видео');
        }, 1800);
      } else {
        wrap.setAttribute('data-diagnostic-result', unconfirmed ? 'clipboard_unconfirmed' : 'clipboard_error');
        wrap.classList.remove('is-success');
        wrap.classList.remove('is-unavailable');
        wrap.classList.add('is-clipboard-error');
        wrap.classList.add('is-error');
        btn.innerHTML = SVG_ERROR_ICON;
        isLabel(wrap, 'title', unconfirmed ? 'inline.copyUnconfirmed' : 'inline.clipboardFailed', unconfirmed ? 'Copy could not be confirmed. Check the clipboard or try again' : 'Could not copy the link');

        if (typeof console !== 'undefined' && typeof console.debug === 'function') {
          console.debug('[MediaLatch TikTok] Clipboard write failed for URL:', {
            shareHost: ttShare.get()
          });
        }

        feedbackTimer = setTimeout(() => {
          wrap.classList.remove('is-clipboard-error');
          wrap.classList.remove('is-error');
          btn.innerHTML = SVG_LINK_ICON;
          isLabel(wrap, 'title', 'inline.copyVideo', 'MediaLatch: Скопировать ссылку на видео');
        }, 2000);
      }
    });

    wrap.addEventListener('keydown', (e) => {
      if (e && (e.key === 'Enter' || e.key === ' ')) {
        if (typeof e.preventDefault === 'function') e.preventDefault();
        wrap.click();
      }
    });

    actionBar.appendChild(wrap);
    ensureSaveButton(videoContainer, actionBar, wrap);
    positionControls(videoContainer, anchor);

    return true;
  }


  const containerSelectors = [
    'article[data-e2e="recommend-list-item-container"]',
    'article[id^="one-column-item-"]',
    'article',
    '[data-e2e="recommend-list-item-container"]',
    '[data-e2e="feed-item"]',
    '[data-e2e="user-post-item"]',
    '[data-e2e="browse-video"]',
    '[data-e2e="video-detail-container"]',
    '[data-e2e="video-detail"]',
    '[data-e2e="video-player-container"]',
    'div[class*="VideoDetailContainer"]',
    'div[class*="DivVideoDetailContainer"]',
    'div[class*="DivVideoContainer"]',
    'div[class*="DivVideoWrapper"]',
    'div[class*="VideoPlayerContainer"]'
  ].join(', ');
  const placementNodes = containerSelectors + ', button[data-e2e="more-menu-icon"], .image-saver-tt-copy-wrap, .image-saver-tt-save-wrap';

  function scanAndInjectTikTokCopyButtons(root = (typeof document !== 'undefined' ? document : null)) {
    if (!root || typeof root.querySelectorAll !== 'function') return 0;
    ensureTtButtonStyles();

    if (!placementActive) return 0;
    for (const area of root.querySelectorAll('.image-saver-tt-hover-area')) area.classList.remove('image-saver-tt-hover-area');
    let count = 0;
    for (const own of Array.from(root.querySelectorAll('.image-saver-tt-copy-wrap, .image-saver-tt-save-wrap'))) {
      const card = resolveOwningTikTokCard(own), anchor = anchorOf(card);
      if (inPortal(own) || !anchor || own.parentElement !== anchor.host || !globalThis.MediaLatchCopyKit.isBoundControl(own)) own.remove();
    }

    // 1. Scan recognized video card containers across home feed, browse/detail, and profile pages
    const items = root.querySelectorAll(containerSelectors);
    items.forEach(item => {
      if (injectCopyButtonToTikTokVideo(item)) {
        count++;
      }
    });

    // The mutation filter also needs the owned cards and anchors when ResizeObserver is unavailable.
    const wanted = new Set(), cards = new Set();
    for (const own of root.querySelectorAll('.image-saver-tt-copy-wrap')) {
      const card = resolveOwningTikTokCard(own), anchor = anchorOf(card);
      if (anchor) { cards.add(card); wanted.add(anchor.more); wanted.add(anchor.host); }
    }
    if (placementResize) {
      for (const el of observedAnchors) if (!wanted.has(el)) placementResize.unobserve(el);
      for (const el of wanted) if (!observedAnchors.has(el)) placementResize.observe(el);
    }
    observedAnchors = wanted; observedCards = cards;

    return count;
  }

  const requestThrottledScan = globalThis.MediaLatchCopyKit.scheduler((root) => scanAndInjectTikTokCopyButtons(root && typeof root.querySelectorAll === 'function' ? root : document));

  let placementResize = null, placementObserver = null, observedAnchors = new Set(), observedCards = new Set(), placementActive = true;
  function initTikTokCopyButtonObserver() {
    if (typeof document === 'undefined') return null;
    // Reinjection releases the previous watchers; removing only native More must also remove our controls.
    globalThis.__mediaLatchTikTokPlacementCleanup?.();
    placementActive = true;
    // An early scan may have recorded anchors before the new observer could subscribe.
    observedAnchors.clear();
    if (typeof ResizeObserver !== 'undefined') placementResize = new ResizeObserver(() => requestThrottledScan());
    ensureTtButtonStyles();
    scanAndInjectTikTokCopyButtons(document);
    if (typeof MutationObserver !== 'undefined') {
      placementObserver = new MutationObserver(records => {
        const relevant = records.some(r => {
          if (!r.addedNodes.length && !r.removedNodes.length) return false;
          const target = r.target.nodeType === 1 ? r.target : r.target.parentElement;
          // Icon/text feedback inside our fixed-size controls cannot change a native anchor.
          if (target?.closest('.image-saver-tt-copy-wrap, .image-saver-tt-save-wrap')) return false;
          if (target?.closest(containerSelectors)) return true;
          // A recycled card can lose its identifying attributes before the mutation callback runs.
          for (let owner = target; owner; owner = owner.parentElement) if (observedCards.has(owner) || observedAnchors.has(owner)) return true;
          for (const nodes of [r.addedNodes, r.removedNodes]) for (const node of nodes) {
            if (node.nodeType === 1 && (observedCards.has(node) || observedAnchors.has(node) || node.matches(placementNodes) || node.querySelector(placementNodes))) return true;
          }
          return false;
        });
        if (relevant) requestThrottledScan();
      });
      placementObserver.observe(document.body || document.documentElement, { childList: true, subtree: true });
    }
    window.addEventListener('resize', requestThrottledScan);
    window.addEventListener('scroll', requestThrottledScan, {capture:true,passive:true});
    const stopCloud = globalThis.MediaLatchCopyKit.watchCloud(requestThrottledScan);
    globalThis.__mediaLatchTikTokPlacementCleanup = () => {
      placementActive = false;
      placementObserver?.disconnect(); placementResize?.disconnect();
      observedAnchors.clear(); observedCards.clear(); window.removeEventListener('resize', requestThrottledScan);
      window.removeEventListener('scroll', requestThrottledScan, true); stopCloud();
    };
    return placementObserver;
  }

  globalThis.MediaLatchCopyKit.navigation(requestThrottledScan);

  globalThis.MediaLatchCopyKit.whenReady(initTikTokCopyButtonObserver);

  // Export functions to global scope for unit testing in Node/vm if applicable
  if (typeof globalThis !== 'undefined') {
    globalThis.__formatTikTokShareUrl = formatTikTokShareUrl;
    globalThis.__extractTikTokUrl = extractTikTokUrl;
    globalThis.__injectCopyButtonToTikTokVideo = injectCopyButtonToTikTokVideo;
    globalThis.__scanAndInjectTikTokCopyButtons = scanAndInjectTikTokCopyButtons;
    globalThis.__initTikTokCopyButtonObserver = initTikTokCopyButtonObserver;
    globalThis.__ensureTtButtonStyles = ensureTtButtonStyles;
    globalThis.__setCachedTtShareHost = (h) => ttShare.set(h);
    globalThis.__getCachedTtShareHost = () => ttShare.get();
    globalThis.__isValidTikTokVideoId = isValidTikTokVideoId;
    globalThis.__isValidTikTokUsername = isValidTikTokUsername;
    globalThis.__resolveOwningTikTokCard = resolveOwningTikTokCard;
    globalThis.__extractVideoIdDetailsFromCard = extractVideoIdDetailsFromCard;
    globalThis.__ALLOWED_TT_SHARE_HOSTS = ALLOWED_TT_SHARE_HOSTS;
    globalThis.__DEFAULT_TT_SHARE_HOST = DEFAULT_TT_SHARE_HOST;
  }
  globalThis.__mediaLatchTikTokInitialized = true;
})();
