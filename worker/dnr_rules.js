// Installs the extension-scoped request header rules in the classic MV3 worker.
((root) => {
  let ready, pending = false;

  // Fixed provider Referer/Cookie rules. Only requests this extension makes are changed (the offscreen document's and the worker's
  // own acquisition fetches; the extension origin is the initiator, its id the initiator domain): normal browsing, other extensions and
  // lookalike hosts keep their own headers. requestDomains match the domain and its subdomains, never a longer foreign name.
  const MANAGED_DNR_RULES = Object.freeze([
    [1001, ['pximg.net'], [['referer', 'https://www.pixiv.net/']]],
    [1002, ['oimages.anime-pictures.net'], [['referer', 'https://anime-pictures.net/'], ['cookie', 'kira=1']]],
    [1003, ['gelbooru.com'], [['referer', 'https://gelbooru.com/']]],
    // TikTok video CDN (TT-IG-VIDEO-01): answers 403 without this Referer (the browser's own cookies are sent by the credentialed fetch)
    [1004, ['tiktok.com'], [['referer', 'https://www.tiktok.com/']]],
    [1005, ['gold-usergeneratedcontent.net'], [['referer', 'https://hitomi.la/']]],
    [1006, ['erome.com'], [['referer', 'https://www.erome.com/']]],
    // The signed Sankaku URLs serve the asset without Referer; the forced chan Referer redirects to a placeholder.
    [1007, ['s.sankakucomplex.com', 'v.sankakucomplex.com'], [['referer']]],
    [1008, ['d.furaffinity.net'], [['referer', 'https://www.furaffinity.net/']]],
    [1009, ['redgifs.com'], [['referer', 'https://www.redgifs.com/']]]
  ].map(([id, requestDomains, headers]) => Object.freeze({
    id,
    priority: 1,
    action: { type: 'modifyHeaders', requestHeaders: headers.map(([header, value]) => value === undefined ? { header, operation: 'remove' } : { header, operation: 'set', value }) },
    condition: { requestDomains, initiatorDomains: [chrome.runtime.id], resourceTypes: ['xmlhttprequest', 'other'] }
  })));
  const MANAGED_DNR_RULE_IDS = Object.freeze(MANAGED_DNR_RULES.map((rule) => rule.id));

  // The managed rules replace whatever an earlier version registered under the same ids (dynamic rules persist across updates).
  function ensureDnrRulesReady() {
    if (ready) return ready;
    pending = true;
    ready = Promise.resolve().then(async () => {
      try {
        await chrome.declarativeNetRequest.updateDynamicRules({removeRuleIds:[...MANAGED_DNR_RULE_IDS],addRules:[...MANAGED_DNR_RULES]});
      } catch (error) {
        ready = undefined;
        throw error;
      } finally { pending = false; }
    });
    return ready;
  }
  root.ensureDnrRulesReady = ensureDnrRulesReady;
  root.setupDeclarativeNetRequestRules = () => {
    if (!pending) ready = undefined;
    return ensureDnrRulesReady().catch(error => {
      console.error('[MediaLatch] updateDynamicRules failed:', error?.message || error);
    });
  };
})(globalThis);
