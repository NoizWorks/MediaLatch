'use strict';
(() => {
  // TikTok and Instagram (TT-IG-VIDEO-01): their players sit several levels below the layer that receives the press (Instagram: a
  // same-size overlay whose parent does not hold the video), so detect() finds nothing. On these two sites only, the one <video> in the
  // hit stack at the gesture point is the selected player; two players there (or none) select nothing. Never a neighbour off the point.
  const SOCIAL_HOSTS = new Set(['www.tiktok.com', 'tiktok.com', 'www.instagram.com', 'instagram.com']);
  const socialSite = () => { try { return SOCIAL_HOSTS.has(location.hostname) && location.protocol === 'https:'; } catch (e) { return false; } };
  const socialPlayerAt = (target, x, y, { hitList, holds, mediaOf }) => {
    if (!socialSite() || !Number.isFinite(x) || !Number.isFinite(y) || typeof document.elementsFromPoint !== 'function') return null;
    const stack = hitList(target, x, y);
    if (!stack.includes(target)) return null;
    const videos = stack.filter((e) => e.tagName === 'VIDEO');
    if (videos.length > 1) return null;
    let video = videos[0];
    if (!video && /^(?:www\.)?tiktok\.com$/.test(location.hostname)) {
      const section = target.closest?.('section[data-e2e="feed-video"]');
      const players = section?.querySelectorAll('video');
      const item = /^\/@[\w.-]+\/video\/(\d{5,30})\/?$/.exec(location.pathname)?.[1];
      const candidate = players?.length === 1 ? players[0] : null;
      const wrapper = candidate?.closest('[id^="xgwrapper-"]');
      if (item && wrapper && /^xgwrapper-\d+-(\d{5,30})$/.exec(wrapper.id)?.[1] === item && section.contains(wrapper) && holds(candidate,x,y)) video = candidate;
    }
    const m = video && mediaOf(video);
    return m && m !== 'multi' ? { el: video, url: m.url, kind: m.kind } : null;
  };
  // TikTok cancels contextmenu on its players and opens its own menu (observed 2026-10-17: the press lands on DivMediaCardOverlay, outside the
  // xgwrapper; the cancelling listener sits above the card; plain and Shift presses alike). A plain right-click keeps TikTok's menu (the rail
  // Download is the primary save); a real Shift+right-click on a player card (section[data-e2e=feed-video] or the wrapper, one player inside)
  // is kept from the page's handlers, so Chrome shows its own menu with "MediaLatch: Save media". Nothing is prevented.
  const keepBrowserMenu = (event, target) => {
    try {
      if (event.type !== 'contextmenu' || !event.shiftKey || !/^(?:www\.)?tiktok\.com$/.test(location.hostname) || !target || typeof target.closest !== 'function') return;
      const card = target.closest('[id^="xgwrapper-"], section[data-e2e="feed-video"]');
      if (card && card.querySelectorAll('video').length === 1) event.stopImmediatePropagation();
    } catch (e) {}
  };
  if (!SOCIAL_HOSTS.has(location.hostname)) return;
  (globalThis.__medialatchContextAdapters ||= {}).social = {
    matches: socialSite,
    select: (target, x, y, context) => context.detect(target, x, y) || socialPlayerAt(target, x, y, context),
    dialogSelectors: ', [class*="Modal" i], tiktok-cookie-banner',
    beforeCapture: keepBrowserMenu
  };
})();
