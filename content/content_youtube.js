/**
 * content/content_youtube.js - YouTube link copying with embed-friendly preview options, for regular videos (the opened /watch page) and Shorts.
 * Injects an unobtrusive copy button into the opened watch page's action row and into the active YouTube Short's action controls.
 * Strictly resolves video IDs and constructs target share links locally; each format uses its saved host from the single YouTube settings group.
 */

(function () {
  if (globalThis.__mediaLatchYouTubeInitialized) return;
  // DEBUG-MENU-01: the shared journal client (lib/debug_journal.js); a no-op when it is absent. Outcomes only: never the copied link.
  const DBG = (globalThis.ImageSaverDebug && globalThis.ImageSaverDebug.client('content')) || { log() {} };
  DBG.log('youtube', 'init', 'info');
  'use strict';
  const isLabel = globalThis.MediaLatchCopyKit.labeler();
  const initialShortRoutes = new WeakMap();

  const YT_BUTTON_STYLES = `
.image-saver-yt-copy-wrap {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 48px;
  height: 48px;
  border-radius: 8px;
  cursor: pointer;
  user-select: none;
  outline: none;
  background-color: rgba(255, 255, 255, 0.1);
  color: #fff;
  box-sizing: border-box;
  margin: 8px auto;
  position: relative;
  z-index: 10;
  flex-shrink: 0;
}
.image-saver-yt-copy-wrap[data-motion="full"] { transition: background-color 0.2s, color 0.2s, transform 0.15s; }
.image-saver-yt-copy-wrap:hover {
  background-color: rgba(255, 255, 255, 0.2);
}
.image-saver-yt-copy-wrap:focus-visible {
  outline: 2px solid #3ea6ff;
  outline-offset: 2px;
}
.image-saver-yt-copy-wrap[data-motion="full"]:active { transform: scale(0.92); }
@media (prefers-color-scheme: light) {
  html:not([dark]) .image-saver-yt-copy-wrap {
    background-color: rgba(0, 0, 0, 0.05);
    color: #0f0f0f;
  }
  html:not([dark]) .image-saver-yt-copy-wrap:hover {
    background-color: rgba(0, 0, 0, 0.1);
  }
}
/* the opened watch page: the native 40px pill height, the page's own dark/light state (html[dark]) rather than the OS preference */
.image-saver-yt-copy-wrap.is-watch {
  width: 40px;
  height: 40px;
  margin: 0;
  margin-inline-start: 8px;
  background-color: rgba(0, 0, 0, 0.05);
  color: #0f0f0f;
}
html:not([dark]) .image-saver-yt-copy-wrap.is-watch:focus-visible {
  outline-color: #065fd4;
}
.image-saver-yt-copy-wrap.is-watch:hover {
  background-color: rgba(0, 0, 0, 0.1);
}
html[dark] .image-saver-yt-copy-wrap.is-watch {
  background-color: rgba(255, 255, 255, 0.1);
  color: #f1f1f1;
}
html[dark] .image-saver-yt-copy-wrap.is-watch:hover {
  background-color: rgba(255, 255, 255, 0.2);
}
.image-saver-yt-copy-wrap.is-watch svg {
  width: 20px;
  height: 20px;
}
.image-saver-yt-copy-wrap.is-success {
  color: #2ba640 !important;
  background-color: rgba(43, 166, 64, 0.18) !important;
}
.image-saver-yt-copy-wrap.is-error {
  color: #ff4e45 !important;
  background-color: rgba(255, 78, 69, 0.18) !important;
}
.image-saver-yt-copy-wrap.is-error[data-motion="full"] { animation: imageSaverYtShake 0.3s ease-in-out; }
@keyframes imageSaverYtShake {
  0%, 100% { transform: translateX(0); }
  25% { transform: translateX(-4px); }
  75% { transform: translateX(4px); }
}
.image-saver-yt-copy-wrap svg {
  width: 24px;
  height: 24px;
  pointer-events: none;
}

`;

  const SVG_LINK_ICON = globalThis.MediaLatchCopyKit.copyIcon('image-saver-yt-icon');
  const SVG_CHECK_ICON = globalThis.MediaLatchCopyKit.checkIcon('image-saver-yt-icon', '0 0 24 24');

  const ALLOWED_YT_SHARE_HOSTS = ['youtube.com', 'yfxtube.com', 'koutube.com'];
  const DEFAULT_YT_SHARE_HOST = 'koutube.com';
  const DEFAULT_YT_WATCH_SHARE_HOST = 'yfxtube.com';

  const APPROVED_YT_HOSTS = new Set([
    'youtube.com',
    'www.youtube.com',
    'm.youtube.com',
    'youtu.be'
  ]);
  const initialDocumentUrl = typeof window === 'undefined' ? null :
    typeof window.performance?.getEntriesByType === 'function' ? window.performance.getEntriesByType('navigation')?.[0]?.name : window.location?.href;
  const initialDocumentShortId = parseYouTubeShortsUrl(initialDocumentUrl);

  const ytShare = globalThis.MediaLatchCopyKit.shareHost('youtubeShareHost', ALLOWED_YT_SHARE_HOSTS, DEFAULT_YT_SHARE_HOST, true);
  const ytWatchShare = globalThis.MediaLatchCopyKit.shareHost('youtubeWatchShareHost', ALLOWED_YT_SHARE_HOSTS, DEFAULT_YT_WATCH_SHARE_HOST, true);

  /**
   * Validates YouTube video ID syntax: exactly 11 characters from [a-zA-Z0-9_-].
   */
  function isValidYouTubeVideoId(id) {
    if (!id || typeof id !== 'string') return false;
    const trimmed = id.trim();
    return /^[a-zA-Z0-9_-]{11}$/.test(trimmed);
  }

  /**
   * Parses a YouTube Shorts URL and extracts the validated 11-char video ID.
   * Only accepts approved YouTube hosts and strict /shorts/{id} paths.
   * Rejects lookalike hosts, ordinary watch URLs, and invalid IDs.
   */
  function parseYouTubeShortsUrl(urlStr) {
    if (!urlStr || typeof urlStr !== 'string') return null;
    try {
      const parsed = new URL(urlStr, 'https://www.youtube.com');
      if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;

      const hostname = parsed.hostname.toLowerCase();
      if (!APPROVED_YT_HOSTS.has(hostname)) return null;

      const match = parsed.pathname.match(/^\/shorts\/([a-zA-Z0-9_-]{11})(?:\/|$|\?|#)/i);
      if (match && isValidYouTubeVideoId(match[1])) {
        return match[1];
      }
    } catch (_) {}
    return null;
  }

  /**
   * Parses an ordinary YouTube video address into its validated 11-char ID: /watch?v=ID (exactly one v) on an approved YouTube host, or youtu.be/ID.
   * Rejects lookalike hosts, Shorts and every other route, repeated or malformed IDs.
   */
  function parseYouTubeWatchUrl(urlStr) {
    if (!urlStr || typeof urlStr !== 'string') return null;
    try {
      const parsed = new URL(urlStr, 'https://www.youtube.com');
      if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
      const hostname = parsed.hostname.toLowerCase();
      if (!APPROVED_YT_HOSTS.has(hostname)) return null;
      const id = hostname === 'youtu.be' ? /^\/([^/]+)\/?$/.exec(parsed.pathname)?.[1] : (/^\/watch\/?$/.test(parsed.pathname) && parsed.searchParams.getAll('v').length === 1 ? parsed.searchParams.get('v') : null);
      return typeof id === 'string' && /^[a-zA-Z0-9_-]{11}$/.test(id) ? id : null;
    } catch (_) {}
    return null;
  }

  /**
   * Constructs a canonical or embed-friendly share URL for a YouTube Short (default) or, with kind 'watch', for an ordinary video (/watch?v=ID).
   * Only allowed hosts: 'youtube.com', 'yfxtube.com', 'koutube.com'.
   * The selected post can supply meaningful parameters; tracking cleanup follows saved preferences.
   */
  function formatYouTubeShareUrl(videoId, targetHost, kind = 'shorts', owner) {
    if (!isValidYouTubeVideoId(videoId)) return null;
    const fallback = kind === 'watch' ? DEFAULT_YT_WATCH_SHARE_HOST : DEFAULT_YT_SHARE_HOST;
    const selected = targetHost === undefined ? (kind === 'watch' ? ytWatchShare : ytShare).get() : targetHost;
    const host = ALLOWED_YT_SHARE_HOSTS.includes(selected) ? selected : fallback;
    const source = kind === 'watch' ? `https://www.youtube.com/watch?v=${videoId}` : `https://www.youtube.com/shorts/${videoId}`;
    return globalThis.MediaLatchShareLinks.sharePostUrl(globalThis.MediaLatchCopyKit.shareSource(source, owner), { ...globalThis.MediaLatchCopyKit.sharePreferences(), [kind === 'watch' ? 'youtubeWatchShareHost' : 'youtubeShareHost']: host }) || null;
  }

  /**
   * Injects CSS styles once into document head or body.
   */
  function ensureYtButtonStyles() {
    if (typeof document === 'undefined') return;
    if (document.getElementById('image-saver-yt-styles')) return;
    try {
      const styleEl = document.createElement('style');
      styleEl.id = 'image-saver-yt-styles';
      styleEl.textContent = YT_BUTTON_STYLES;
      (document.head || document.documentElement || document.body)?.appendChild(styleEl);
    } catch (_) {}
  }

  /**
   * Checks whether an element or renderer is currently the active Short in view.
   */
  function isActiveShortRenderer(container) {
    if (!container) return false;
    if (container.getAttribute && container.getAttribute('aria-hidden') === 'true') {
      return false;
    }
    if (typeof container.hasAttribute === 'function' && (container.hasAttribute('is-active') || container.hasAttribute('active'))) {
      return true;
    }
    if (container.getAttribute && container.getAttribute('aria-hidden') === 'false') {
      return true;
    }
    const cls = container.className || '';
    if (typeof cls === 'string' && /(?:^|\s)(?:active|is-active)(?:\s|$)/.test(cls)) {
      return true;
    }
    if (container.id === 'shorts-container' || (container.tagName && /^(ytd-shorts|ytd-reel-player-overlay-renderer)$/i.test(container.tagName))) {
      return true;
    }
    // Single reel on page is unconditionally active
    if (typeof document !== 'undefined' && typeof document.querySelectorAll === 'function') {
      const allReels = document.querySelectorAll('ytd-reel-video-renderer');
      if (allReels.length === 1 && allReels[0] === container) {
        return true;
      }
    }
    // Check if contains an actively playing HTML5 video
    if (container.querySelectorAll) {
      const videos = container.querySelectorAll('video');
      for (const v of videos) {
        if (v && v.paused === false && !v.ended) return true;
        if (v && typeof v.currentTime === 'number' && v.currentTime > 0 && v.paused === false) return true;
      }
    }
    return false;
  }

  function isOnlyVisibleShortRenderer(container) {
    // Initial route authority belongs to one visible owner, never a preloaded neighbor.
    if (typeof document !== 'undefined' && typeof document.querySelectorAll === 'function' && typeof window !== 'undefined') {
      const reels = Array.from(document.querySelectorAll('ytd-reel-video-renderer'));
      const visible = reels.filter(r => {
        const rect = r.getBoundingClientRect?.();
        if (r.isConnected === false || r.closest?.('[hidden], [aria-hidden="true"]') || !(rect?.width > 0 && rect.height > 0) || window.getComputedStyle?.(r)?.visibility === 'hidden') return false;
        const width = Math.min(rect.right, window.innerWidth) - Math.max(rect.left, 0);
        const height = Math.min(rect.bottom, window.innerHeight) - Math.max(rect.top, 0);
        return width > 0 && height > 0 && width * height > rect.width * rect.height / 2;
      });
      if (visible.length === 1 && visible[0] === container && !reels.some(r => r !== container && r.matches?.('[is-active], [active], [aria-hidden="false"], .active, .is-active'))) return true;
    }
    return false;
  }

  /**
   * Extracts the owning Short's video ID from a Short container element.
   * Inspects inner anchors and attributes first.
   * For active Short containers, reconciles DOM evidence with active page URL:
   * if DOM ID and active page URL conflict, returns null (fail closed).
   * For inactive neighboring containers, never borrows or compares with page URL.
   * If ambiguous or conflicting IDs are found inside DOM, returns null (fail closed).
   */
  function extractShortVideoId(container, pageUrl = (typeof window !== 'undefined' ? window.location?.href : null), admittedShortId = null) {
    if (!container) return null;

    const foundIds = new Set();

    // 1. Search inside container for explicit shorts links
    if (typeof container.querySelectorAll === 'function') {
      const links = container.querySelectorAll('a[href*="/shorts/"]');
      for (const a of links) {
        if (a.closest?.('yt-reel-carousel-view-model')) continue; // Related-video cards do not identify the owning Short.
        const href = a.getAttribute ? (a.getAttribute('href') || a.href) : a.href;
        const parsedId = parseYouTubeShortsUrl(href);
        if (parsedId) {
          foundIds.add(parsedId);
        }
      }

      // Check data attributes
      const idAttrs = ['data-video-id', 'data-context-item-id', 'video-id'];
      for (const attr of idAttrs) {
        if (typeof container.getAttribute === 'function') {
          const val = container.getAttribute(attr);
          if (isValidYouTubeVideoId(val)) foundIds.add(val);
        }
        const elsWithAttr = container.querySelectorAll(`[${attr}]`);
        for (const el of elsWithAttr) {
          const val = el.getAttribute ? el.getAttribute(attr) : null;
          if (isValidYouTubeVideoId(val)) foundIds.add(val);
        }
      }
    }

    // If multiple distinct IDs found inside the same container, ownership is ambiguous
    if (foundIds.size > 1) {
      return null;
    }

    const domId = foundIds.size === 1 ? Array.from(foundIds)[0] : null;

    // Check active status of container
    const pageId = pageUrl ? parseYouTubeShortsUrl(pageUrl) : null;
    const isActive = isActiveShortRenderer(container) || (admittedShortId && pageId === admittedShortId && isOnlyVisibleShortRenderer(container));

    if (isActive) {
      if (pageId) {
        if (domId) {
          // Both active page URL and DOM link present: fail closed if they conflict (SPA transition race)
          if (domId !== pageId) {
            return null;
          }
          return domId;
        }
        // Active container with no inner DOM link yet: use active page ID
        return pageId;
      }
      return domId;
    }

    // Inactive container: NEVER borrow pageUrl or compare against active page URL.
    return domId;
  }

  /**
   * The video ID of the opened ordinary watch page that owns `metadata` (its ytd-watch-metadata): the page's own /watch route decides, and the video-id attributes YouTube keeps on
   * the metadata and on ytd-watch-flexy must not disagree with it. During an SPA transition the address, the canonical link and the player move before the action row does
   * (observed in one live session: the row kept the old ID for 25+ seconds), so any disagreement, a hidden watch page or a stray metadata block fails closed. Links inside the metadata (a
   * description can name another video) and recommendations are never evidence.
   */
  function extractWatchVideoId(metadata, pageUrl = (typeof window !== 'undefined' ? window.location?.href : null)) {
    const pageId = parseYouTubeWatchUrl(pageUrl);
    const flexy = metadata && typeof metadata.closest === 'function' ? metadata.closest('ytd-watch-flexy') : null;
    if (!pageId || !flexy || flexy.hasAttribute('hidden')) return null;
    for (const el of [metadata, flexy]) {
      const attr = el.getAttribute('video-id');
      if (attr !== null && attr !== pageId) return null;
    }
    return pageId;
  }

  /**
   * Locates the action buttons rail/cluster within a YouTube Short container.
   */
  function findShortActionsContainer(renderer) {
    if (!renderer || typeof renderer.querySelector !== 'function') return null;

    // 1. Modern Lit / Web Component view-model action bar (YouTube 2024-2026)
    const actionBar = renderer.querySelector('reel-action-bar-view-model, .reel-action-bar-view-model');
    if (actionBar) return actionBar;

    // 2. Standard / historical desktop Shorts action rail
    const actions = renderer.querySelector('#actions, ytd-reel-player-overlay-renderer #actions');
    if (actions) return actions;

    // 3. Fallback: container of like button or like view-model
    const likeBtn = renderer.querySelector('like-button-view-model, #like-button, ytd-like-button-renderer, button[aria-label*="like" i], button[aria-label*="нравится" i]');
    if (likeBtn) {
      const container = (typeof likeBtn.closest === 'function' ? likeBtn.closest('reel-action-bar-view-model, #actions') : null) || likeBtn.parentElement;
      if (container) return container;
    }

    // 4. Fallback: container of share button or share view-model
    const shareBtn = renderer.querySelector('share-button-view-model, #share-button, ytd-share-target-renderer, button[aria-label*="share" i], button[aria-label*="поделиться" i]');
    if (shareBtn) {
      const container = (typeof shareBtn.closest === 'function' ? shareBtn.closest('reel-action-bar-view-model, #actions') : null) || shareBtn.parentElement;
      if (container) return container;
    }

    return null;
  }

  /**
   * Draws the one MediaLatch Copy control both surfaces share (separate from the native controls: nothing is replaced, intercepted or modified). `spec` supplies what differs:
   * the owner a click resolves again (`owner`), how the video ID is read from it (`idOf`), the link syntax (`kind`), the label keys and an optional CSS variant.
   * The owner, ID, page address and saved host are rechecked at click time; an unmarked cold Short also needs its original owner/route admission.
   */
  function buildCopyWrap(spec) {
    const wrap = document.createElement('div');
    globalThis.MediaLatchCopyKit.bindInlineMotion?.(wrap);
    globalThis.MediaLatchCopyKit.bindControl(wrap, () => {
      const owner = spec.owner(wrap);
      return spec.kind === 'watch' ? owner?.querySelector('#top-level-buttons-computed') : findShortActionsContainer(owner);
    });
    wrap.setAttribute('class', 'image-saver-yt-copy-wrap' + (spec.variant ? ' ' + spec.variant : ''));
    wrap.setAttribute('role', 'button');
    wrap.setAttribute('tabindex', '0');
    isLabel(wrap, 'title', spec.labels.title[0], spec.labels.title[1]);
    isLabel(wrap, 'aria-label', spec.labels.aria[0], spec.labels.aria[1]);

    const btn = document.createElement('div');
    btn.className = 'image-saver-yt-copy-btn';
    btn.innerHTML = SVG_LINK_ICON;
    wrap.appendChild(btn);

    // Dynamic click handler: re-resolves container and video ID at click time
    wrap.addEventListener('click', async (e) => {
      if (e) {
        if (typeof e.preventDefault === 'function') e.preventDefault();
        if (typeof e.stopImmediatePropagation === 'function') e.stopImmediatePropagation();
        else if (typeof e.stopPropagation === 'function') e.stopPropagation();
      }

      // Reject detached button
      if (wrap.isConnected === false) {
        wrap.setAttribute('data-diagnostic-fail-branch', 'detached_button'); DBG.log('youtube.copy', 'link', 'failed', 'DETACHED_BUTTON');
        wrap.setAttribute('data-diagnostic-clipboard', 'failure');
        wrap.classList.add('is-error');
        return;
      }
      if (!globalThis.MediaLatchCopyKit.isBoundControl(wrap)) { requestThrottledScan(); return; }

      const liveOwner = spec.owner(wrap);
      if (!liveOwner || liveOwner.isConnected === false) {
        wrap.setAttribute('data-diagnostic-fail-branch', 'no_owner'); DBG.log('youtube.copy', 'link', 'failed', 'NO_OWNER');
        wrap.setAttribute('data-diagnostic-clipboard', 'failure');
        wrap.classList.add('is-error');
        return;
      }

      const pageHref = (typeof window !== 'undefined' && window.location) ? window.location.href : null;
      const videoId = spec.idOf(liveOwner, pageHref);
      const shareUrl = videoId ? formatYouTubeShareUrl(videoId, undefined, spec.kind, liveOwner) : null;

      wrap.setAttribute('data-diagnostic-click', String(Date.now()));
      wrap.setAttribute('data-diagnostic-video-id', videoId || 'null');
      wrap.setAttribute('data-diagnostic-share-url', shareUrl ? 'resolved' : 'null');

      if (!shareUrl) {
        wrap.setAttribute('data-diagnostic-fail-branch', 'no_share_url'); DBG.log('youtube.copy', 'link', 'failed', 'NO_SHARE_URL');
        wrap.setAttribute('data-diagnostic-clipboard', 'failure');
        wrap.classList.add('is-error');
        isLabel(wrap, 'title', spec.labels.unknown[0], spec.labels.unknown[1]);

        setTimeout(() => {
          wrap.classList.remove('is-error');
          isLabel(wrap, 'title', spec.labels.title[0], spec.labels.title[1]);
        }, 2000);
        return;
      }

      const { copied, unconfirmed, method: usedMethod } = await globalThis.MediaLatchCopyKit.copyText(shareUrl);

      wrap.setAttribute('data-diagnostic-fail-branch', copied ? 'none' : unconfirmed ? 'clipboard_unconfirmed' : 'clipboard_failed');
      wrap.setAttribute('data-diagnostic-clipboard', copied ? 'success' : unconfirmed ? 'unconfirmed' : 'failure');
      wrap.setAttribute('data-diagnostic-method', usedMethod);
      DBG.log('youtube.copy', 'link', copied ? 'ok' : unconfirmed ? 'refused' : 'failed', copied ? undefined : unconfirmed ? 'CLIPBOARD_UNCONFIRMED' : 'CLIPBOARD_FAILED', { method: usedMethod });

      if (copied) {
        wrap.classList.add('is-success');
        btn.innerHTML = SVG_CHECK_ICON;
        isLabel(wrap, 'title', 'inline.copied', '✓ Ссылка скопирована!');
        setTimeout(() => {
          wrap.classList.remove('is-success');
          btn.innerHTML = SVG_LINK_ICON;
          isLabel(wrap, 'title', spec.labels.title[0], spec.labels.title[1]);
        }, 1800);
      } else {
        wrap.classList.add('is-error');
        isLabel(wrap, 'title', unconfirmed ? 'inline.copyUnconfirmed' : 'inline.clipboardFailed', unconfirmed ? 'Copy could not be confirmed. Check the clipboard or try again' : 'Could not copy the link');
        setTimeout(() => { wrap.classList.remove('is-error'); isLabel(wrap, 'title', spec.labels.title[0], spec.labels.title[1]); }, 1800);
      }
    }, { capture: true });

    // Shield pointerdown and mousedown from parent gestures (swipe, reel drag)
    const stopPointerGesture = (pe) => {
      if (pe && typeof pe.stopPropagation === 'function') pe.stopPropagation();
    };
    if (typeof wrap.addEventListener === 'function') {
      wrap.addEventListener('pointerdown', stopPointerGesture, { capture: true });
      wrap.addEventListener('mousedown', stopPointerGesture, { capture: true });
    }

    // Keyboard activation. The page's own hotkeys react to both phases of Space (a bare Space on the watch page pauses the video, observed live), so neither phase of Enter or Space leaves the control.
    const activation = (e) => e && (e.key === 'Enter' || e.key === ' ');
    const stop = (e) => { if (typeof e.stopPropagation === 'function') e.stopPropagation(); };
    wrap.addEventListener('keydown', (e) => {
      if (!activation(e)) return;
      if (typeof e.preventDefault === 'function') e.preventDefault();
      stop(e);
      wrap.click();
    });
    wrap.addEventListener('keyup', (e) => { if (activation(e)) stop(e); });
    return wrap;
  }

  /**
   * Placement: right after the native share button (its host, a direct child of the action container) or, when none is recognised, at the end of the container.
   */
  function placeCopyWrap(actionContainer, wrap) {
    let referenceChild = null;
    const shareBtn = actionContainer.querySelector('share-button-view-model, #share-button, ytd-share-target-renderer, [aria-label*="share" i], [aria-label*="поделиться" i], [title*="share" i], [title*="поделиться" i]');
    if (shareBtn) {
      let targetChild = shareBtn;
      while (targetChild && targetChild.parentElement !== actionContainer) {
        targetChild = targetChild.parentElement;
      }
      if (targetChild && targetChild.parentElement === actionContainer) {
        referenceChild = targetChild.nextSibling || null;
      }
    }

    if (referenceChild && typeof actionContainer.insertBefore === 'function') {
      actionContainer.insertBefore(wrap, referenceChild);
    } else {
      actionContainer.appendChild(wrap);
    }
  }

  /**
   * Injects a separate visible Short URL copy button into a YouTube Short renderer.
   * Does NOT replace, intercept, or modify any native action controls.
   * Binds click handler dynamically to re-resolve ownership at click time.
   */
  function injectCopyButtonToYouTubeShort(renderer) {
    if (!renderer || typeof renderer.querySelector !== 'function') return false;

    const actionContainer = findShortActionsContainer(renderer);
    if (!actionContainer) return false;

    // Duplicate check
    const existing = actionContainer.querySelector('.image-saver-yt-copy-wrap');
    if (existing && existing.isConnected !== false) {
      return false;
    }

    if (typeof document === 'undefined') return false;

    ensureYtButtonStyles();

    if (!initialShortRoutes.has(renderer)) initialShortRoutes.set(renderer, initialDocumentShortId && initialDocumentShortId === parseYouTubeShortsUrl(window.location?.href) && isOnlyVisibleShortRenderer(renderer) ? initialDocumentShortId : null);
    const admittedShortId = initialShortRoutes.get(renderer);
    const wrap = buildCopyWrap({
      kind: 'shorts',
      labels: { title: ['inline.copyShort', 'MediaLatch: Скопировать ссылку на Short'], aria: ['inline.copyShortAria', 'Copy Short link'], unknown: ['inline.shortUnknown', 'MediaLatch: Не удалось определить ссылку на Short'] },
      // Re-resolve enclosing renderer dynamically (handles recycled, reparented, and standalone nodes)
      owner: (w) => {
        let live = null;
        if (typeof w.closest === 'function') {
          live = w.closest('ytd-reel-video-renderer') ||
                 w.closest('ytd-shorts, #shorts-container, ytd-reel-player-overlay-renderer, reel-action-bar-view-model');
        }
        if (!live && renderer && renderer.isConnected !== false) {
          if (typeof renderer.contains === 'function' && renderer.contains(w)) live = renderer;
        }
        return live;
      },
      idOf: (owner, pageUrl) => extractShortVideoId(owner, pageUrl, owner === renderer ? admittedShortId : null)
    });
    placeCopyWrap(actionContainer, wrap);

    if (renderer.dataset) {
      renderer.dataset.imageSaverYtBtn = 'true';
    }
    if (typeof renderer.setAttribute === 'function') {
      renderer.setAttribute('data-image-saver-yt-btn', 'true');
    }

    return true;
  }

  /**
   * Injects the same control into the action row of the opened ordinary watch page (ytd-watch-metadata), after the native Share button. One control per row; the video is
   * resolved at the click by extractWatchVideoId, never from what the row held when it was drawn.
   */
  function injectCopyButtonToYouTubeWatch(metadata) {
    if (!metadata || typeof metadata.querySelector !== 'function' || typeof document === 'undefined') return false;
    const row = metadata.querySelector('#top-level-buttons-computed');
    if (!row || !row.children || row.children.length === 0) return false; // an empty row is still being drawn: the next scan places the control after the Share button
    const existing = row.querySelector('.image-saver-yt-copy-wrap');
    if (existing && existing.isConnected !== false) return false;

    ensureYtButtonStyles();
    placeCopyWrap(row, buildCopyWrap({
      kind: 'watch',
      variant: 'is-watch',
      labels: { title: ['inline.copyVideo', 'MediaLatch: Скопировать ссылку на видео'], aria: ['inline.copyVideoAria', 'Copy video link'], unknown: ['inline.videoUnavailable', 'MediaLatch: Ссылка на видео недоступна'] },
      owner: (w) => (typeof w.closest === 'function' ? w.closest('ytd-watch-metadata') : null),
      idOf: extractWatchVideoId
    }));
    return true;
  }

  function scanAndInjectYouTubeCopyButtons(root = undefined) {
    const targetRoot = root || (typeof document !== 'undefined' ? document : null);
    if (!targetRoot || typeof targetRoot.querySelectorAll !== 'function') return 0;
    ensureYtButtonStyles();

    for (const wrap of targetRoot.querySelectorAll('.image-saver-yt-copy-wrap')) {
      if (!globalThis.MediaLatchCopyKit.isBoundControl(wrap) || wrap.parentElement.querySelector('.image-saver-yt-copy-wrap') !== wrap) wrap.parentElement?.removeChild(wrap);
    }
    let count = 0;

    // Check if targetRoot itself is a reel renderer
    if (typeof targetRoot.matches === 'function' && targetRoot.matches('ytd-reel-video-renderer')) {
      if (injectCopyButtonToYouTubeShort(targetRoot)) {
        count++;
      }
    }

    // Find all reel renderers in descendants
    const renderers = targetRoot.querySelectorAll('ytd-reel-video-renderer');
    for (const r of renderers) {
      if (injectCopyButtonToYouTubeShort(r)) {
        count++;
      }
    }

    // The opened ordinary watch page: the action row of each ytd-watch-metadata (usually one)
    if (typeof targetRoot.matches === 'function' && targetRoot.matches('ytd-watch-metadata') && injectCopyButtonToYouTubeWatch(targetRoot)) {
      count++;
    }
    for (const m of targetRoot.querySelectorAll('ytd-watch-metadata')) {
      if (injectCopyButtonToYouTubeWatch(m)) {
        count++;
      }
    }

    // Also support standalone / player containers that do not enclose or belong to a reel renderer
    const standaloneRoots = [];
    if (typeof targetRoot.matches === 'function' && targetRoot.matches('ytd-shorts, #shorts-container, ytd-reel-player-overlay-renderer, reel-action-bar-view-model')) {
      standaloneRoots.push(targetRoot);
    }
    const playerContainers = targetRoot.querySelectorAll('ytd-shorts, #shorts-container, ytd-reel-player-overlay-renderer, reel-action-bar-view-model');
    for (const pc of playerContainers) {
      standaloneRoots.push(pc);
    }

    for (const pc of standaloneRoots) {
      if (typeof pc.closest === 'function' && pc.closest('ytd-reel-video-renderer')) {
        continue;
      }
      if (typeof pc.querySelector === 'function' && pc.querySelector('ytd-reel-video-renderer')) {
        continue;
      }
      if (injectCopyButtonToYouTubeShort(pc)) {
        count++;
      }
    }

    return count;
  }

  const requestThrottledScan = globalThis.MediaLatchCopyKit.scheduler((root) => scanAndInjectYouTubeCopyButtons(root));

  const initYouTubeCopyButtonObserver = globalThis.MediaLatchCopyKit.observer({ prepare: ensureYtButtonStyles, scan: scanAndInjectYouTubeCopyButtons, request: requestThrottledScan });

  // Register window and document listeners for SPA navigation and feed scroll
  if (typeof window !== 'undefined') {
    window.addEventListener('scroll', () => requestThrottledScan(), { capture: true, passive: true });
    window.addEventListener('resize', () => requestThrottledScan(), { passive: true });
    window.addEventListener('yt-navigate-finish', () => requestThrottledScan());
    window.addEventListener('yt-page-data-updated', () => requestThrottledScan());
  }
  globalThis.MediaLatchCopyKit.navigation(requestThrottledScan);

  if (typeof document !== 'undefined') document.addEventListener('scroll', () => requestThrottledScan(), { capture: true, passive: true });
  globalThis.MediaLatchCopyKit.whenReady(initYouTubeCopyButtonObserver);

  // Export functions to globalThis for unit tests in Node/vm
  if (typeof globalThis !== 'undefined') {
    globalThis.__isValidYouTubeVideoId = isValidYouTubeVideoId;
    globalThis.__parseYouTubeShortsUrl = parseYouTubeShortsUrl;
    globalThis.__parseYouTubeWatchUrl = parseYouTubeWatchUrl;
    globalThis.__extractWatchVideoId = extractWatchVideoId;
    globalThis.__injectCopyButtonToYouTubeWatch = injectCopyButtonToYouTubeWatch;
    globalThis.__formatYouTubeShareUrl = formatYouTubeShareUrl;
    globalThis.__extractShortVideoId = extractShortVideoId;
    globalThis.__findShortActionsContainer = findShortActionsContainer;
    globalThis.__injectCopyButtonToYouTubeShort = injectCopyButtonToYouTubeShort;
    globalThis.__scanAndInjectYouTubeCopyButtons = scanAndInjectYouTubeCopyButtons;
    globalThis.__initYouTubeCopyButtonObserver = initYouTubeCopyButtonObserver;
    globalThis.__ensureYtButtonStyles = ensureYtButtonStyles;
    globalThis.__requestThrottledScan = requestThrottledScan;
    globalThis.__setCachedYtShareHost = (h) => ytShare.set(h);
    globalThis.__getCachedYtShareHost = () => ytShare.get();
    globalThis.__ALLOWED_YT_SHARE_HOSTS = ALLOWED_YT_SHARE_HOSTS;
    globalThis.__DEFAULT_YT_SHARE_HOST = DEFAULT_YT_SHARE_HOST;
    globalThis.__APPROVED_YT_HOSTS = APPROVED_YT_HOSTS;
  }
  globalThis.__mediaLatchYouTubeInitialized = true;
})();
