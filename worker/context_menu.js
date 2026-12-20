// ============================================================================
// 1. Initialization: declarativeNetRequest rules, the context menu and its selected-target hint, lifecycle
// ============================================================================

// Ensure declarativeNetRequest rules initialization on service worker launch/activation
setupDeclarativeNetRequestRules();

const CSS_MEDIA_MENU_ID = 'save-css-media-item';
// The one title of the command, at registration and always: the type of the original is decided by the save, after the click.
const STABLE_MENU_TITLE = 'MediaLatch: Save media';
const FIND_ORIGINAL_MENU_ID = 'find-original-item';

function setupContextMenus() {
  chrome.contextMenus.removeAll(() => {
    // Save keeps every existing target context; post preparation is limited to the clicked image/video.
    // provider routing remains internal and admission still proves the selected owner before saving.
    chrome.contextMenus.create({
      id: 'save-image-item',
      title: STABLE_MENU_TITLE,
      contexts: ['image', 'link', 'video', 'page'],
      documentUrlPatterns: ['http://*/*', 'https://*/*']
    });
    chrome.contextMenus.create({id:'prepare-post-item',title:'MediaLatch: Prepare Telegram post (this media)',contexts:['image','video'],documentUrlPatterns:['http://*/*','https://*/*']});
    const i18n = globalThis.ImageSaverI18n;
    const lang = i18n?.resolve(null, chrome.i18n?.getUILanguage?.());
    const findTitle = i18n?.t(lang, 'mediaTools.find') || 'Find original';
    chrome.contextMenus.create({id:FIND_ORIGINAL_MENU_ID,title:`MediaLatch: ${findTitle}`,contexts:['image','video'],documentUrlPatterns:['http://*/*','https://*/*']});
    const artworkPatterns = ['https://www.pixiv.net/artworks/*','https://www.pixiv.net/*/artworks/*','https://pixiv.net/artworks/*','https://pixiv.net/*/artworks/*'];
    chrome.contextMenus.create({id:'save-animation-original',title:`MediaLatch: ${i18n?.t(lang,'inline.ugoiraSaveZip') || 'Save original animation (ZIP)'}`,contexts:['page','image'],documentUrlPatterns:artworkPatterns});
    chrome.contextMenus.create({id:'save-animation-gif',title:`MediaLatch: ${i18n?.t(lang,'inline.ugoiraSaveGif') || 'Save animation as GIF'}`,contexts:['page','image'],documentUrlPatterns:artworkPatterns});
    if (typeof registerVideoFrameMenu === 'function') registerVideoFrameMenu();
    contextTargetVisible = true;
    menuClick = null;
    console.log('[MediaLatch] Пункты контекстного меню успешно зарегистрированы');
  });
}

function isXPageUrl(url) {
  return /^https:\/\/(?:x|twitter)\.com\//i.test(String(url || ''));
}

// The one origin of the Pixiv inline content script (manifest.json): https://www.pixiv.net, no credentials, no port.
function isPixivPageUrl(url) {
  try { const u = new URL(String(url || '')); return u.protocol === 'https:' && u.hostname === 'www.pixiv.net' && !u.username && !u.password && !u.port; } catch (_) { return false; }
}

// Selected-target hint. Chrome has no event before the native menu opens (no onShown, no refresh), so the page's
// gesture sends one small message (content/content_context_target.js) and the one shared entry is shown or hidden from it: outside
// selected media it is absent from the menu (never a disabled item). That is only a best-effort hint: the menu may already
// be open on the previous state, so the save click never trusts it and re-proves the target (resolveContextMediaTarget)
// before any resolver or network request runs.
const CONTEXT_STATE_ITEMS = ['save-image-item'];
// null = unknown (the service worker has just started; an item hidden by an earlier worker is not known to be visible):
// the first answer always updates the item.
let contextTargetVisible = null;
// The latest gesture of a document: { tabId, frameId, documentId, startAt, ended }. A right-press ('down') or the keyboard menu key
// ('key') starts a new one; its contextmenu event ('menu') belongs to it. It only orders delayed hints against each other.
let menuClick = null;
// Identity of one gesture inside a document: the timeStamp of the trusted DOM event that started it. Every content script of the
// frame (the generic capture and the provider scripts) sees the same event, so they report the same value without sharing
// state; successive gestures differ. Page clock, so it is only compared within one tab/frame/document.
function gestureStamp(raw) {
  return typeof raw === 'number' && Number.isFinite(raw) && raw >= 0 ? raw : null;
}
function clickIsIn(c, tabId, frameId, documentId) {
  return c.tabId === tabId && c.frameId === frameId && (c.documentId === undefined || documentId === undefined || c.documentId === documentId);
}
// The window that has the browser focus, undefined until windows.onFocusChanged or windows.getLastFocused says. tab.active
// is per window and does not mean this window owns the shared menu, so a rest hint is accepted only from the focused window.
const WINDOW_ID_NONE = typeof chrome !== 'undefined' && chrome.windows && typeof chrome.windows.WINDOW_ID_NONE === 'number' ? chrome.windows.WINDOW_ID_NONE : -1;
let focusedWindowId;
// Events that may change the menu are stamped when they arrive; the newest one whose result is on the menu wins. An answer that
// waited for the focused window (worker start) or a lifecycle event that did is dropped when a newer one was applied meanwhile.
let hintClock = 0;
let hintAppliedAt = 0;
function applyHint(stamp, change) {
  if (hintAppliedAt > stamp) return false;
  hintAppliedAt = stamp;
  change();
  return true;
}

// Calls back at once when the focused window is known, otherwise after windows.getLastFocused (a newer onFocusChanged wins; an
// API failure leaves it unknown, which callers treat as "may apply").
function withFocusedWindow(callback) {
  if (focusedWindowId !== undefined || typeof chrome.windows?.getLastFocused !== 'function') { callback(); return; }
  new Promise((resolve) => resolve(chrome.windows.getLastFocused())).then((win) => {
    if (focusedWindowId === undefined) focusedWindowId = win && win.focused ? win.id : WINDOW_ID_NONE;
  }, () => {}).then(callback);
}

// A tab was activated or navigated in window `windowId`. Only the focused window owns the shared menu; another window's tab
// event must not reset it. (Caches of a navigated tab are cleared by the caller whatever the window.)
function onSharedMenuTabEvent(windowId, change, changesState = true) {
  const stamp = ++hintClock;
  withFocusedWindow(() => {
    if (focusedWindowId !== undefined && Number.isInteger(windowId) && windowId !== focusedWindowId) return;
    if (changesState) applyHint(stamp, change); else change();
  });
}

function setContextTargetVisible(visible) {
  if (contextTargetVisible === visible) return;
  contextTargetVisible = visible;
  for (const id of CONTEXT_STATE_ITEMS) {
    try {
      // enabled: true is sent as well, so an item left disabled by an older version never stays greyed out.
      chrome.contextMenus?.update?.(id, { visible, enabled: true }, () => { void chrome.runtime?.lastError; });
    } catch (_) {}
  }
}

// Whatever a previous gesture said does not carry over to another tab, window or document: visible again.
function resetContextTargetHint() {
  if (typeof resetVideoFramePageMenu === 'function') resetVideoFramePageMenu();
  setContextTargetVisible(true);
  menuClick = null;
}

function menuEvidence(raw) {
  if (!raw || typeof raw !== 'object') return null;
  if (!['img', 'video', 'player', 'css'].includes(raw.kind)) return null;
  const url = raw.url;
  if (url !== null && url !== undefined && (typeof url !== 'string' || url.length > 2048 || !/^https?:\/\//i.test(url))) return null;
  return { kind: raw.kind, url: url || null };
}

// Only a proven image on its profile photo link/opened view qualifies; profile-post authors are still previews.
function isXAvatarPreviewHint(pageUrl, evidence, link) {
  try {
    const page = new URL(pageUrl);
    const profileRoute = /^\/([a-z0-9_]+)(?:\/(?:photo|with_replies|media|likes|highlights|articles))?\/?$/i.exec(page.pathname);
    const isProfile = profileRoute && !/^(?:home|explore|search|notifications|messages|settings|i|compose|login|logout|signup|account|tos|privacy|about)$/i.test(profileRoute[1]);
    if (!isXPageUrl(page.href)) return false;
    if (evidence?.kind === 'video' || evidence?.kind === 'player') return false;
    if (evidence?.url) {
      const asset = new URL(evidence.url);
      if (asset.hostname !== 'pbs.twimg.com' || !asset.pathname.startsWith('/profile_images/')) return false;
      if (evidence.kind !== 'img' || !isProfile) return true;
      if (/\/photo\/?$/i.test(page.pathname)) return false;
      if (!link) return true;
      try {
        const photo = new URL(link);
        return !isXPageUrl(photo.href) || photo.pathname.toLowerCase().replace(/\/$/, '') !== '/' + profileRoute[1].toLowerCase() + '/photo';
      } catch (_) { return true; }
    }
    // An unresolved layer over a profile navigation link is the failing preview case; never infer an image from that link.
    const profile = new URL(link);
    return isXPageUrl(profile.href) && /^\/[a-z0-9_]+(?:\/photo)?\/?$/i.test(profile.pathname);
  } catch (_) { return false; }
}

// The page remembers the last answer it sent (content/content_context_target.js) and sends only a change. After a reset it no longer
// matches the menu, so the shown tab is told to forget it and answer again once for the resting pointer. One small message
// per focus or tab change, never per pointer event; a tab without the script just has no receiver.
function notifyContextHintReset(tabId) {
  if (!Number.isInteger(tabId)) return;
  try {
    const sent = chrome.tabs?.sendMessage?.(tabId, { action: 'CONTEXT_HINT_RESET' });
    if (sent && typeof sent.catch === 'function') sent.catch(() => {});
  } catch (_) {}
}

function isContentScriptSender(sender) {
  return Boolean(sender) && typeof sender.id === 'string' && sender.id === chrome.runtime?.id &&
    Number.isInteger(sender.tab?.id) && Number.isInteger(sender.frameId) &&
    /^https?:\/\//i.test(typeof sender.url === 'string' ? sender.url : '');
}

// The common admission of an inline message: this extension's content script in the active tab, on the route's own page, with a well-formed
// one-shot token (nothing else in the message is read here). top: only the top frame. doc: a document id, so the proof is asked of exactly
// that document. Each route states its own options; the page checks stay per site.
function inlineSenderOk(message, sender, isPage, { top = false, doc = false } = {}) {
  return isContentScriptSender(sender) && sender.tab.active === true && isPage(sender.url) &&
    (!top || sender.frameId === 0) && (!doc || (typeof sender.documentId === 'string' && Boolean(sender.documentId))) &&
    typeof message?.token === 'string' && INLINE_TOKEN.test(message.token);
}

function isSankakuPage(url) {
  return url.protocol === 'https:' && !url.username && !url.password && !url.port &&
    ['chan.sankakucomplex.com', 'www.sankakucomplex.com', 'sankakucomplex.com', 'sankaku.app'].includes(url.hostname);
}
function isSankakuRendition(srcUrl, pageUrl) {
  try {
    if (!isSankakuPage(new URL(pageUrl))) return false;
    const source = new URL(srcUrl, pageUrl);
    return /^[sv]\.sankakucomplex\.com$/.test(source.hostname) &&
      /^\/data\/(?:preview\/|sample\/|[a-f0-9]{2}\/[a-f0-9]{2}\/sample-)/.test(source.pathname);
  } catch (_) { return false; }
}

async function resolveSankakuOriginalPlan({ srcUrl, pageUrl, linkUrl, tabId, frameId, ownerDocumentId }) {
  if (!isSankakuRendition(srcUrl, pageUrl)) return undefined;
  const failure = (status, error) => adaptCandidateToGroup({ url: srcUrl, source: 'specialized_provider', provider: 'sankaku', tier: 'original', score: 96,
    _verificationStatus: status, _rateLimited: status === 429, error: error || (status === 429 ? 'RATE_LIMIT' : status === 401 || status === 403 ? 'AUTH_REQUIRED' : status === 404 || status === 410 ? 'NOT_FOUND' : '') });
  if (!tabId) return null;
  const started = Date.now();
  let original;
  try {
    const results = await chrome.scripting.executeScript({
      target: ownerDocumentId ? { tabId, documentIds: [ownerDocumentId] } : Number.isInteger(frameId) && frameId >= 0 ? { tabId, frameIds: [frameId] } : { tabId },
      injectImmediately: true, func: readSankakuOriginal, args: [srcUrl, pageUrl, linkUrl]
    });
    original = results?.[0]?.result;
  } catch (_) { original = { error: 'INJECT_FAILED' }; }
  dbg('sankaku', 'original', original?.url ? 'ok' : 'failed', original?.error || (original?.status ? 'HTTP_ERROR' : original?.url ? undefined : 'NO_DECLARATION'),
    { route: original?.route, ms: Date.now() - started, http: original?.status }, { tab: tabId, frame: frameId });
  if (['AUTH_REQUIRED', 'NETWORK_TIMEOUT', 'NETWORK_ERROR'].includes(original?.error)) return failure(0, original.error);
  if ([401, 403, 404, 410, 429].includes(original?.status)) return failure(original.status);
  if (!original?.url) return null;
  const probe = { url: original.url, source: 'specialized_provider', finalScore: 96, allowVideo: original.video, isBooruCandidate: original.video, uncachedSignedProbe: true };
  if (!await probeCandidate(probe)) return [401, 403, 404, 410, 429].includes(probe.status) ? failure(probe.status) : null;
  if (!(original.video ? /^video\/(mp4|webm)$/.test(probe.contentType) : probe.contentType?.startsWith('image/'))) return null;
  const plan = adaptCandidateToGroup({ ...probe, provider: 'sankaku', tier: 'original' });
  if (plan) plan.metadata.postUrl = original.postUrl;
  return plan;
}

async function sanitizeGenericInline(raw,sender) {
  const page=raw?.postUrl;
  if(!raw || typeof raw.id!=='string' || !/^[a-f0-9]{8}$/.test(raw.id) || typeof page!=='string' || !['image','video'].includes(raw.kind) ||
      typeof raw.src!=='string' || raw.src.length>32768 || !MediaLatchSources.allows(raw.src,page))return null;
  const meta=raw.meta;if(!meta || typeof meta!=='object')return null;
  const lists={};
  for(const key of ['dataAttrs','srcsetList']){
    if(!Array.isArray(meta[key]) || meta[key].length>24 || meta[key].some(v=>typeof v!=='string' || v.length>32768))return null;
    lists[key]=meta[key];
  }
  const anchor=meta.anchorHref || '';
  if(typeof anchor!=='string' || anchor.length>32768 || anchor && !MediaLatchSources.allows(anchor,page))return null;
  let postLink='';
  try {
    const route=new URL(page);
    if(route.origin!==new URL(sender.url).origin || route.username || route.password)return null;
    if(raw.postLink){
      const post=new URL(raw.postLink);
      if(!isSankakuPage(route) || post.origin!==route.origin || post.username || post.password ||
        !/^\/(?:[a-z]{2}\/)?posts\/[a-z\d]{1,32}\/?$/i.test(post.pathname))return null;
      postLink=post.href;
    }
    // sender.url is the document's initial URL on Chromium after history.pushState.
    if(page!==sender.url){
      const [current]=await chrome.scripting.executeScript({
        target:{tabId:sender.tab.id,documentIds:[sender.documentId]},injectImmediately:true,func:()=>location.href
      });
      if(current?.result!==page)return null;
    }
  }catch(_){return null;}
  return {id:raw.id,src:raw.src,kind:raw.kind,postUrl:page,postLink,meta:{baseUrl:page,anchorHref:anchor,...lists}};
}

if (typeof chrome !== 'undefined' && chrome.runtime?.onMessage?.addListener) {
  chrome.runtime.onMessage.addListener((message, sender) => {
    if (!message || message.action !== 'CONTEXT_TARGET_STATE') return;
    if (!isContentScriptSender(sender) || sender.tab.active !== true) return;
    if (typeof message.selectable !== 'boolean') return;
    // 'gesture' (a real right-press / contextmenu / keyboard menu key) or 'pointer' (the pointer rests): both are hints.
    if (message.source !== undefined && message.source !== 'gesture' && message.source !== 'pointer') return;
    if (message.phase !== undefined && !['down', 'menu', 'key', 'rest'].includes(message.phase)) return;
    const link = message.linkHref;
    if (link !== null && link !== undefined && (typeof link !== 'string' || link.length > 2048)) return;
    // A direct media link is a target of its own; a plain navigation link or empty space is not.
    const evidence = menuEvidence(message.media);
    const selectable = !isXAvatarPreviewHint(sender.url, evidence, link) &&
      (message.selectable || hasMediaAssociation('', link || ''));
    const gestureAt = gestureStamp(message.gestureAt);
    // A real gesture always carries the stamp of its trusted event (0 is a valid stamp). One without a valid stamp cannot be
    // ordered against the click already on the menu, so it must not start a click, reset the current one, change the visibility
    // or open the click to descriptors of an earlier gesture: it is refused like any other malformed message. A resting
    // pointer ('pointer') has no gesture and no stamp.
    if (message.source === 'gesture' && gestureAt === null) { dbg('target', 'gesture', 'refused', 'NO_GESTURE_STAMP', null, { tab: sender.tab.id, frame: sender.frameId }); return; }
    if (message.source === 'gesture') {
      dbg('target', 'gesture', 'info', undefined, () => ({ phase: message.phase, ok: selectable, kind: evidence && evidence.kind, host: evidence && evidence.url, linkHost: link || undefined }), { tab: sender.tab.id, frame: sender.frameId });
    }
    const stamp = ++hintClock;
    const apply = () => {
      // A resting pointer is a hint for the window that owns the menu now: not for a window that lost focus (its message may
      // have been sent earlier) nor while no window has focus. A real gesture is authoritative.
      if (message.source === 'pointer' && focusedWindowId !== undefined && sender.tab.windowId !== focusedWindowId) return;
      applyHint(stamp, () => {
        const frameId = Number.isInteger(sender.frameId) ? sender.frameId : 0;
        const cur = menuClick;
        // A gesture message older than the click already on the menu is a delayed answer of an earlier gesture of this
        // document: it does not change the visibility.
        if (message.source === 'gesture' && cur && cur.startAt !== null && cur.startAt !== undefined && gestureAt !== null &&
          clickIsIn(cur, sender.tab.id, frameId, sender.documentId) && gestureAt < cur.startAt) return;
        setContextTargetVisible(selectable);
        if (typeof refreshVideoFramePageMenu === 'function' && (frameMenuOnPage || evidence?.kind === 'video' || evidence?.kind === 'player')) refreshVideoFramePageMenu(sender.tab);
        // A new click resets the gesture; a resting pointer ends the previous one.
        if (message.source === 'gesture') {
          const sameClick = message.phase === 'menu' && cur && !cur.ended && clickIsIn(cur, sender.tab.id, frameId, sender.documentId);
          if (!sameClick) menuClick = { tabId: sender.tab.id, frameId, documentId: sender.documentId, startAt: gestureAt };
        } else {
          menuClick = { ended: true, tabId: sender.tab.id, frameId, documentId: sender.documentId, startAt: menuClick && menuClick.startAt !== undefined && clickIsIn(menuClick, sender.tab.id, frameId, sender.documentId) ? menuClick.startAt : null };
        }
      });
    };
    // A rest hint in a worker that has just started waits for the focused window; a gesture does not wait.
    if (message.source === 'pointer') withFocusedWindow(apply); else apply();
  });
}

/**
 * Diagnostic form of a candidate-group id. The id itself is an identity and stays exact: it embeds the complete normalized URL
 * (`candidate_<url>`) or the last 40 characters of one (`video_<encoded tail>`, `x_video_...`), signed query included. A log line shows only
 * the origin and path with a redaction marker for the query, or only the kind of a truncated tail with a marker; everything else is unchanged.
 */
function sanitizeGroupIdForLog(id) {
  if (typeof id !== 'string') return id;
  const url = /^(.*?_)(https?:\/\/.+)$/i.exec(id);
  if (url) {
    try {
      const u = new URL(url[2]);
      return `${url[1]}${u.origin}${u.pathname}${u.search || u.hash ? '?[REDACTED]' : ''}`;
    } catch (_) {
      return `${url[1]}[REDACTED]`;
    }
  }
  // `video_` / `x_video_` carry the last 40 characters of an address, cut at an arbitrary point: they may be (part of) a signature without any
  // delimiter, or start inside one secret and reach a later delimiter. A safe part cannot be established, so the kind is shown without the tail.
  const tail = /^((?:x_)?video_)(.+)$/.exec(id);
  if (tail) return `${tail[1]}[REDACTED]`;
  return id;
}

const lastDetectedXMediaByTab = new Map();

const lastDetectedRedditMediaByTab = new Map();

function cacheProviderHint(map, tabId, value) {
  map.delete(tabId);
  map.set(tabId, value);
  if (map.size > 128) map.delete(map.keys().next().value);
}

function providerHintSender(message, sender) {
  if (!isContentScriptSender(sender) || sender.tab.active !== true || sender.frameId < 0) return false;
  const action = message?.action;
  if (!['X_MEDIA_CONTEXTMENU_DETECTED', 'REDDIT_MEDIA_CONTEXTMENU_DETECTED', 'REDGIFS_MEDIA_CONTEXTMENU_DETECTED'].includes(action)) return false;
  if (message.timestamp !== undefined && (!Number.isFinite(message.timestamp) || message.timestamp < 0 || message.timestamp > Date.now() + 5000)) return false;
  if (message.gestureAt !== undefined && (!Number.isFinite(message.gestureAt) || message.gestureAt < 0)) return false;
  try {
    const page = new URL(sender.url), top = new URL(sender.tab.url), reddit = h => h === 'reddit.com' || h.endsWith('.reddit.com'), redgifs = h => h === 'redgifs.com' || h.endsWith('.redgifs.com');
    if ([page,top].some(u => u.protocol !== 'https:' || u.username || u.password || u.port)) return false;
    if (action === 'X_MEDIA_CONTEXTMENU_DETECTED' && (sender.frameId !== 0 || !isXPageUrl(page.href) || !isXPageUrl(top.href))) return false;
    if (action === 'REDDIT_MEDIA_CONTEXTMENU_DETECTED' && (sender.frameId !== 0 || !reddit(page.hostname) || !reddit(top.hostname))) return false;
    if (action === 'REDGIFS_MEDIA_CONTEXTMENU_DETECTED' && (!(reddit(page.hostname) || redgifs(page.hostname)) || !(reddit(top.hostname) || redgifs(top.hostname)))) return false;
    const media = message.media;
    if (media === null) return action !== 'REDGIFS_MEDIA_CONTEXTMENU_DETECTED';
    if (!media || typeof media !== 'object' || Array.isArray(media) || !['image','video','gif','reddit_gif','x_tweet_video'].includes(media.type)) return false;
    if (typeof media.url !== 'string' || media.url.length > 32768 || media.sourceType !== undefined && (typeof media.sourceType !== 'string' || media.sourceType.length > 64) || JSON.stringify(media).length > 65536) return false;
    return action !== 'REDGIFS_MEDIA_CONTEXTMENU_DETECTED' || media.type === 'video' && media.sourceType === 'redgifs';
  } catch (_) { return false; }
}

if (typeof chrome !== 'undefined' && chrome.runtime?.onMessage?.addListener) {
  chrome.runtime.onMessage.addListener((message, sender) => {
    if (!providerHintSender(message, sender)) return;
    const isX = message.action === 'X_MEDIA_CONTEXTMENU_DETECTED', map = isX ? lastDetectedXMediaByTab : lastDetectedRedditMediaByTab;
    const timestamp = isX ? Date.now() : message.timestamp || Date.now(), existing = map.get(sender.tab.id);
    if (!isX && existing?.timestamp > timestamp) return;
    if (message.action !== 'REDGIFS_MEDIA_CONTEXTMENU_DETECTED') dbg(isX ? 'x.menu' : 'reddit.menu', 'detected', 'info', undefined, () => ({
      type: message.media && message.media.type, host: message.media && (message.media.url || message.media.src), blob: Boolean(message.media && message.media.isBlobPlayer)
    }), {tab:sender.tab.id,frame:sender.frameId});
    cacheProviderHint(map, sender.tab.id, {media:message.media,timestamp,frameId:sender.frameId,...(isX ? {documentId:sender.documentId} : {documentUrl:sender.url})});
  });
}

chrome.tabs?.onRemoved?.addListener(tabId => {
  lastDetectedRedditMediaByTab.delete(tabId);
  lastDetectedXMediaByTab.delete(tabId);
});

if (typeof chrome !== 'undefined' && chrome.windows?.onFocusChanged?.addListener) {
  chrome.windows.onFocusChanged.addListener((windowId) => {
    focusedWindowId = windowId;
    applyHint(++hintClock, resetContextTargetHint);
    if (windowId !== WINDOW_ID_NONE && typeof chrome.tabs?.query === 'function') {
      try {
        Promise.resolve(chrome.tabs.query({ active: true, windowId })).then((tabs) => {
          for (const t of Array.isArray(tabs) ? tabs : []) notifyContextHintReset(t && t.id);
        }, () => {});
      } catch (_) {}
    }
  });
}

if (typeof chrome !== 'undefined' && chrome.tabs?.onActivated?.addListener) {
  chrome.tabs.onActivated.addListener((activeInfo) => {
    onSharedMenuTabEvent(activeInfo && activeInfo.windowId, () => {
      resetContextTargetHint();
      notifyContextHintReset(activeInfo && activeInfo.tabId);
    });
  });
}

if (typeof chrome !== 'undefined' && chrome.tabs?.onUpdated?.addListener) {
  chrome.tabs?.onUpdated?.addListener((tabId, changeInfo, tab) => {
    if (changeInfo.status === 'loading' || changeInfo.url) {
      lastDetectedRedditMediaByTab.delete(tabId);
      lastDetectedXMediaByTab.delete(tabId);
      // The shared menu is touched only by a tab of the focused window; its availability only by the shown tab.
      if (tab?.active) onSharedMenuTabEvent(tab.windowId, resetContextTargetHint);
    }
  });
}

// The manifest's content scripts reach only documents that load after the extension: a tab that stays open across an install, an update or a reload
// has no capture, so no hint is ever sent for it (the menu stays "Unknown Format", no lookup starts) until it is reloaded. Put the capture script
// into the open http(s) tabs once. It is idempotent in a document that already has it (`__imageSaverContextTarget` guard) and a tab that refuses
// injection (a restricted page, a closed or discarded tab) is skipped. Other providers' scripts are not touched.
async function injectContextTargetIntoOpenTabs() {
  if (!chrome.tabs?.query || !chrome.scripting?.executeScript) return;
  let tabs = [];
  try { tabs = await chrome.tabs.query({ url: ['http://*/*', 'https://*/*'] }); } catch (_) { return; }
  for (const tab of Array.isArray(tabs) ? tabs : []) {
    if (!tab || !Number.isInteger(tab.id) || tab.discarded) continue;
    try { await chrome.scripting.executeScript({ target: { tabId: tab.id, allFrames: true }, injectImmediately: true, files: ['lib/debug_journal.js', 'content/content_context_social.js', 'content/content_context_target.js', 'content/content_copy_kit.js', 'lib/notice_renderer.js', 'content/content_notifications.js'] }); dbg('lifecycle', 'reinject', 'ok', undefined, { target: 'context_target' }, { tab: tab.id }); } catch (_) { dbg('lifecycle', 'reinject', 'failed', 'INJECT_FAILED', { target: 'context_target' }, { tab: tab.id }); }
  }
}

chrome.runtime.onInstalled.addListener((details) => {
  dbg('lifecycle', 'installed', 'info', undefined, { reason: details && details.reason });
  setupDeclarativeNetRequestRules();
  setupContextMenus();
  if (details?.reason === 'install' || details?.reason === 'update') injectContextTargetIntoOpenTabs().catch(() => {});
  if (details?.reason === 'install') openFirstRunGuide();
});

// FIRST-RUN-SETUP-01: only a fresh install opens the full page with the quick-start guide (?welcome=1 is read by
// ui/src/core/onboarding.js). Updates, startups and worker restarts never do; a failed tab open never blocks the extension.
function openFirstRunGuide() {
  const failed = () => dbg('lifecycle', 'guide', 'failed');
  try {
    const opened = chrome.tabs.create({ url: chrome.runtime.getURL('popup/popup.html?welcome=1') });
    if (opened && typeof opened.catch === 'function') opened.catch(failed);
  } catch (_) {
    failed();
  }
}

chrome.runtime.onStartup.addListener(() => {
  dbg('lifecycle', 'startup', 'info');
  setupDeclarativeNetRequestRules();
  setupContextMenus();
  reconcileActiveOffscreenDownloads();
});

/**
 * Determines whether a context-menu click target has an actual media (image or video) association.
 * If rawImageUrl is absent, linkUrl must point to a direct media file or recognized media endpoint.
 */
function hasMediaAssociation(srcUrl, linkUrl) {
  if (srcUrl && typeof srcUrl === 'string' && srcUrl.trim()) {
    return true; // Clicked directly on media
  }
  if (!linkUrl || typeof linkUrl !== 'string' || !linkUrl.trim()) {
    return false; // Neither media nor link
  }
  try {
    const parsed = new URL(linkUrl);
    const pathname = parsed.pathname.toLowerCase();

    // 1. Direct image or video extension in link pathname
    if (/\.(jpe?g|png|gif|webp|avif|bmp|svg|ico|mp4|webm|ogv|mov|m4v)$/i.test(pathname)) {
      return true;
    }

    // 2. Format / media MIME indicator in query params
    const queryFormat = parsed.searchParams.get('format') ||
                        parsed.searchParams.get('fm') ||
                        parsed.searchParams.get('ext') ||
                        parsed.searchParams.get('type') ||
                        parsed.searchParams.get('mime');
    if (queryFormat && /^(jpe?g|png|webp|gif|svg|avif|bmp|ico|pjpg|mp4|webm|ogv|mov|m4v|image\/|video\/)/i.test(queryFormat.trim())) {
      return true;
    }

    // 2b. Reddit video hosts (v.redd.it, packaged-media.redd.it) and media wrappers
    const host = parsed.hostname.toLowerCase();
    if (host === 'v.redd.it' || host === 'packaged-media.redd.it') {
      return true;
    }
    if (typeof isRedditDomain === 'function' && isRedditDomain(host) && pathname === '/media' && parsed.searchParams.has('url')) {
      return true;
    }

    // 2c. RedGIFs media routes
    if (typeof isAllowedRedGifsHost === 'function' && isAllowedRedGifsHost(host)) {
      if (/\/(?:watch|ifr|detail|gifs)\/([a-zA-Z0-9_-]+)/i.test(pathname)) {
        return true;
      }
    }

    // 3. Known direct media path segments (paheal, Paheal cdn, img/view, Paheal file_only, videos, etc.)
    const isDirectMediaLink = /\/(images?|original|data|_images|content|img\/view|uploads?|media|photos?|assets|pictures?|pictures\/get_image|videos?)\//i.test(pathname) ||
                              pathname.includes('file_only') ||
                              isSameOrSubdomain(parsed.hostname, 'paheal-cdn.net') ||
                              parsed.searchParams.has('imgurl') ||
                              parsed.searchParams.has('videourl');

    const isHtmlPage = /\.(html?|xhtml|php|asp|aspx)$/i.test(pathname) ||
                       /\/(post|posts|comment|comments|user|users|tag|tags|upload|thread|threads|forum|article|blog|artworks?|illust|about|contact|help|wiki)\//i.test(pathname);

    if (isDirectMediaLink && !isHtmlPage) {
      return true;
    }
  } catch (e) {}

  return false;
}
