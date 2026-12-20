(() => {
  const core = globalThis.__medialatchInlineCore;
  const sites = globalThis.__medialatchInlineSites;
  const { SITE, accountAdmissions, accountProof, addProof, api, controls, here, listeners, on, proofs } = core;

  function start() {
    if (typeof document === 'undefined' || typeof window === 'undefined') return;
    let page = null;
    try { page = new URL(window.location.href); } catch (_) {}
    const host = page?.hostname || '';
    if ((host==='pinterest.com' || host.endsWith('.pinterest.com')) && !globalThis.MediaLatchPinterest && document.readyState==='loading') {
      on(document,'DOMContentLoaded',start,{once:true});return;
    }
    const helper = host === 'x.com' || host === 'twitter.com' ? 'x' : host === 'reddit.com' || host.endsWith('.reddit.com') ? 'reddit' : host === 'www.redgifs.com' ? 'redgifs' : '';
    // Separate document_start manifest entries can finish in either order. Wait for their helpers before freezing the site's control.
    if (helper && !SITE[helper] && document.readyState === 'loading') {
      on(document, 'DOMContentLoaded', () => { Object.assign(SITE, globalThis.__medialatchSite || {}); start(); }, { once: true });
      return;
    }
    // Provider helpers can be fallback-injected on other pages/frames; they do not grant inline host authority.
    if (window.top === window && page?.protocol === 'https:') {
      if (sites.x && (host === 'x.com' || host === 'twitter.com') && SITE.x) api.x = sites.x(core)(SITE.x);
      if (sites.reddit && (host === 'reddit.com' || host.endsWith('.reddit.com')) && SITE.reddit) api.reddit = sites.reddit(core)(SITE.reddit);
      if (sites.redgifs && host === 'www.redgifs.com' && SITE.redgifs && SITE.redgifs.allowed()) api.redgifs = sites.redgifs(core)(SITE.redgifs);
      if (sites.pixiv && host === 'www.pixiv.net') api.pixiv = sites.pixiv(core)();
      if (sites.eshuushuu && (host === 'e-shuushuu.net' || host === 'www.e-shuushuu.net')) api.eshuushuu = sites.eshuushuu(core)();
      if (sites.pinterest && globalThis.MediaLatchPinterest?.page(page.href)) api.pinterest = sites.pinterest(core)();
      if (sites.vk && (host === 'vk.ru' || host === 'vk.com' || host === 'vkvideo.ru')) api.vk = sites.vk(core)();
      const specialized=Object.keys(api).some(key=>api[key]?.site);
      if(sites.generic && !specialized && (globalThis.MediaLatchBooruInline?.family(host)||globalThis.MediaLatchSites?.GENERIC_INLINE_DOMAINS.some(domain=>host===domain || host.endsWith('.'+domain))))api.generic=sites.generic(core)();
    }
    // Account proofs also serve context-menu saves on Instagram/TikTok, without download controls.
    addProof(accountProof);
    if (!controls.length || typeof window.addEventListener !== 'function') return;
    on(window, 'pagehide', (e) => { if (e && e.persisted === true) controls.forEach((c) => c.suspend()); else api.teardown(); }, true);
    on(window, 'pageshow', (e) => { if (e && e.persisted === true) controls.forEach((c) => { c.suspend(); c.st.href = here(); c.resume?.(); }); }, true);
  }

  api.teardown = () => {
    for (const c of controls) c.teardown();
    for (const [target, type, fn, opts] of listeners) { try { target.removeEventListener(type, fn, opts); } catch (_) {} }
    listeners.length = 0;
    if (core.proofListener && typeof chrome !== 'undefined' && typeof chrome.runtime?.onMessage?.removeListener === 'function') chrome.runtime.onMessage.removeListener(core.proofListener);
    proofs.length = 0; core.proofListener = null;
    controls.length = 0; accountAdmissions.clear();
    if (globalThis.__medialatchInline === api) delete globalThis.__medialatchInline;
  };
  globalThis.__medialatchInline = api;
  start();
})();
