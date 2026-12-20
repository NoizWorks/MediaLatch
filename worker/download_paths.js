// Classic worker module; loaded once by background.js in its original initialization order.
// Independent Saving profiles. This PC keeps the top-level keys (every earlier version and reader); each cloud has one scoped object of the policy
// fields below. A cloud that was never saved (no object) inherits the top-level policy. The page controller (ui/src/core/settings.js) uses the same
// key names and field list; tests/test_saving_profiles.js compares them.
const SAVING_PROFILE_STORAGE={google_drive:'savingProfileGoogleDrive',yandex_disk:'savingProfileYandexDisk',mega:'savingProfileMega',telegram:'savingProfileTelegram'};
const savingPolicyDefaults=()=>({subfolder:'SavedImages',folderOrganizationMode:'single',customFolderTemplate:'',siteSubfolderOverrides:{},typeSubfolderOverrides:{},booruAuthorFolders:false,filenameTemplate:'original',filenameServices:'all',filenameDateSource:'publication',...Object.fromEntries(MediaLatchSites.AUTHOR_SERVICES.map(([id])=>[id+'AuthorFolders',false]))});
/** The folder/name policy of a save, chosen only by the destination it captured (never a page value or the global default after admission):
 *  this PC and a refused destination use the top-level policy (a refusal never saves), a cloud its own sanitized profile, or the inherited top-level policy until it has one.
 *  Only the allowed policy fields are read; their JSON type must match the default, otherwise the default applies. Nothing else of the object is copied. */
function savingPolicyFor(settings,destination){
  const raw=destination?.kind==='cloud'?settings[SAVING_PROFILE_STORAGE[destination.provider]]:null;
  if(!raw || typeof raw!=='object' || Array.isArray(raw))return {};
  const policy=savingPolicyDefaults();
  for(const key of Object.keys(policy)){
    const value=Object.hasOwn(raw,key)?raw[key]:undefined;
    if(key==='filenameServices'?(value==='all' || Array.isArray(value)):typeof value===typeof policy[key] && (typeof value!=='object' || (value!==null && !Array.isArray(value))))policy[key]=value;
  }
  return policy;
}
async function getSavingSettings(op=null,capturedDestination=undefined,choiceOperation=op) {
  const {savingProfileGoogleDrive=null,savingProfileYandexDisk=null,savingProfileMega=null,savingProfileTelegram=null,...settings}=await chrome.storage.local.get({...savingPolicyDefaults(),askMp4Format:true,saveDirectoryId:'',saveBackend:'local',savingProfileGoogleDrive:null,savingProfileYandexDisk:null,savingProfileMega:null,savingProfileTelegram:null});
  const record=typeof postingFeedback!=='undefined' && postingFeedback.has(op)?postingFeedback.get(op):op?await feedbackTracker?.get(op).catch(()=>null):null;
  const position=op && typeof downloadManager!=='undefined' ? downloadManager?.batchPosition?.(op) : null;
  const batch=position ? await downloadManager.batchSummary(position.batch) : null;
  // A corrupt stored label set falls back to the standard type names (as the settings page does) instead of failing every save.
  // The storage backend this save captures with its path policy: null = this PC, a cloud object, or a refusal (never turned into PC). Not part of savingPathOptions: it is authority, not naming.
  const saveDestination=capturedDestination!==undefined?capturedDestination:typeof cloudAccounts!=='undefined' && cloudAccounts ? await cloudAccounts.capture(settings.saveBackend==='telegram'?'local':settings.saveBackend) : null;
  const merged={...settings,...savingPolicyFor({savingProfileGoogleDrive,savingProfileYandexDisk,savingProfileMega,savingProfileTelegram},saveDestination)};
  // Channels have filenames, not directories: hidden/inherited folder rules must not spend the filename budget.
  if(saveDestination?.provider==='telegram')Object.assign(merged,{subfolder:'',folderOrganizationMode:'custom',customFolderTemplate:'',siteSubfolderOverrides:{},typeSubfolderOverrides:{}});
  const inline=typeof inlineOperations!=='undefined'?inlineOperations.get(op):null;
  return {...merged,...(inline?.format?{askMp4Format:false,animationFormat:inline.format,inlineFormat:inline.format}:{}),...(saveDestination?.kind==='posting'?{askMp4Format:false}:{}),...(choiceOperation?{mediaChoiceOperation:choiceOperation}:{}),saveDestination,typeSubfolderOverrides:FolderPath.normalizeTypeOverrides(merged.typeSubfolderOverrides) || {},filenameServices:FolderPath.normalizeNameServices(merged.filenameServices) ?? 'all',filenameDateSource:FolderPath.normalizeNameDateSource(merged.filenameDateSource) ?? 'publication',createdAt:record?.createdAt || Date.now(),filenameIndex:batch?.count>1 ? position.batchIndex+1 : null};
}
function resolveAuthorSegment({site,xAuthor,authorChoice,filenameAuthor,settings={}}) {
  if(site==='x' && /^[a-zA-Z0-9_]{1,15}$/.test(xAuthor || ''))return FolderPath.normalizeSegment(xAuthor.toLowerCase());
  if(authorChoice?.site===site && MediaLatchSites.AUTHOR_SERVICES.some(([id])=>id===site) && typeof authorChoice.folder==='string')return FolderPath.fitName(FolderPath.normalizeSegment(authorChoice.folder),'',FolderPath.LIMITS.siteLength);
  // Booru uploader metadata is naming evidence only, never promoted to a posting-account identity.
  if(settings.booruAuthorFolders===true && MediaLatchSites.SITES.some(s=>s.id===site && s.booru) && typeof filenameAuthor==='string')return FolderPath.normalizeSite(filenameAuthor,'');
  return '';
}
/**
 * Normalizes the configured root (nested levels allowed). Invalid/over-limit input resolves to the
 * default root; the popup rejects such input before saving (same rules, lib/folder_path.js).
 */
function sanitizeRootSubfolder(subfolder) {
  return FolderPath.resolveRoot(subfolder, (reason) => {
    console.warn('[MediaLatch] Корневая папка отклонена (' + reason + '), используется корень по умолчанию:', FolderPath.DEFAULT_ROOT);
  });
}

/**
 * Folder-routing URL context: HTTP(S) only, lowercase hostname without a trailing dot.
 * Scoped to folder routing; provider resolvers keep their own validation.
 */
function getFolderContextHost(url) {
  if (typeof url !== 'string') return '';
  try {
    const u = new URL(url);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return '';
    return u.hostname.toLowerCase().replace(/\.$/, '');
  } catch (_) {
    return '';
  }
}

// Folder id -> registrable domains (exact host or subdomain; never a suffix of an unrelated name), from the canonical site record (lib/sites.js).
// Includes the media CDNs of X and Pixiv so a direct CDN tab is canonicalized to x/pixiv.
const FOLDER_SITE_RULES = MediaLatchSites.SITES.filter((site) => site.domains).map((site) => [site.id, site.domains]);

const FOLDER_GROUP_PROVIDER_SITES = Object.freeze({
  twitter: 'x', x: 'x', reddit: 'reddit', pixiv: 'pixiv', zerochan: 'zerochan',
  'anime-pictures': 'anime-pictures', redgifs: 'redgifs', danbooru: 'danbooru', gelbooru: 'gelbooru',
  e621: 'e621', tenor: 'tenor', giphy: 'giphy', wikimedia: 'wikimedia'
});

// Search engines are country domains (google.com, google.co.uk, yandex.com.tr): explicit label boundaries and ccTLD shapes, never a substring of the host.
function isGoogleHost(host) { return /(^|\.)google\.(com|co\.[a-z]{2}|com\.[a-z]{2}|[a-z]{2})$/.test(String(host || '').toLowerCase()); }
function isYandexHost(host) { const h = String(host || '').toLowerCase(); return /(^|\.)yandex\.(com|com\.tr|[a-z]{2})$/.test(h) || isSameOrSubdomain(h, 'ya.ru'); }

/** Known site folder for a validated hostname, or '' when the host is not a mapped site. */
function getKnownFolderSite(host) {
  if (!host) return '';
  for (const [site, domains] of FOLDER_SITE_RULES) {
    if (domains.some((d) => isSameOrSubdomain(host, d))) return site;
  }
  if (isGoogleHost(host)) return 'google';
  if (isYandexHost(host)) return 'yandex';
  return '';
}

/**
 * Determines the canonical owning website identifier for folder organization.
 * Priority: validated HTTP(S) owning page (so media embedded on example.com stays in example.com,
 * Reddit-embedded RedGIFs -> reddit, a direct pbs.twimg.com / i.pximg.net tab -> x / pixiv),
 * then the candidate group's provider, then the direct media host.
 */
function determineOwningWebsite({ pageUrl = '', resolvedUrl = '', group = null } = {}) {
  const pageHost = getFolderContextHost(pageUrl);
  if (pageHost) {
    return getKnownFolderSite(pageHost) || FolderPath.normalizeSite(pageHost.replace(/^www\./, ''));
  }

  const providerSite = FOLDER_GROUP_PROVIDER_SITES[String(group?.provider || '').toLowerCase()];
  if (providerSite) return providerSite;

  const mediaHost = getFolderContextHost(resolvedUrl);
  if (mediaHost) {
    return getKnownFolderSite(mediaHost) || FolderPath.normalizeSite(mediaHost.replace(/^www\./, ''));
  }

  return 'unknown-site';
}

/** Type implied by a MIME: 'gif' | 'video' | 'pic'; 'unknown-type' for explicit non-media; '' for no evidence. */
function getMediaTypeFromMime(contentType) {
  const mime = String(contentType || '').split(';')[0].trim().toLowerCase();
  if (!mime || mime === 'application/octet-stream' || mime === 'binary/octet-stream') return '';
  if (mime === 'image/gif') return 'gif';
  if (mime.startsWith('video/')) return 'video';
  if (mime.startsWith('image/')) return 'pic';
  return 'unknown-type'; // text/html, application/json, ... never a media folder
}

/**
 * Determines the final media type category ('pic', 'video', 'gif', or 'unknown-type').
 * Precedence (strongest first):
 *   1. confirmed converted-GIF output;
 *   2. verified output MIME (a non-media MIME such as text/html is decisive: unknown-type);
 *   3. canonical/explicit extension of the file actually saved (weak filename hint);
 *   4. candidate-group metadata (only when the caller passes the group that is being saved);
 *   5. URL path extension (weakest hint).
 */
function determineFinalMediaType({
  resolvedUrl = '',
  resolvedExtension = '',
  isConvertedGif = false,
  contentType = '',
  group = null
} = {}) {
  if (isConvertedGif) return 'gif';

  const mimeType = getMediaTypeFromMime(contentType);
  if (mimeType) return mimeType;

  const cleanExt = (resolvedExtension || '').replace(/^\./, '').toLowerCase().trim();
  if (cleanExt === 'gif') return 'gif';
  if (['mp4', 'webm', 'mov'].includes(cleanExt)) return 'video';
  if (['jpg', 'jpeg', 'png', 'webp', 'avif', 'bmp', 'svg', 'ico'].includes(cleanExt)) return 'pic';

  if (group?.metadata) {
    const metaMimeType = getMediaTypeFromMime(group.metadata.contentType);
    if (metaMimeType) return metaMimeType;

    const metaType = group.metadata.mediaType || group.metadata.sourceType;
    if (metaType === 'gif') return 'gif';
    if (metaType === 'video' || metaType === 'tweet_video') return 'video';
    if (metaType === 'image') return 'pic';
  }

  if (resolvedUrl && typeof resolvedUrl === 'string') {
    try {
      const pathname = new URL(resolvedUrl).pathname.toLowerCase();
      if (/\.gif$/.test(pathname)) return 'gif';
      if (/\.(mp4|webm|mov)$/.test(pathname)) return 'video';
      if (/\.(jpe?g|png|webp|avif|bmp|svg)$/.test(pathname)) return 'pic';
    } catch (_) {}
  }

  return 'unknown-type';
}

/** Configured root from settings: a stored string (even '') is kept; missing -> default root. */
function getConfiguredRoot(settings) {
  return typeof settings?.subfolder === 'string' ? settings.subfolder : FolderPath.DEFAULT_ROOT;
}

// The folder/name preferences and proven name metadata every path builder forwards to resolveDownloadPath. An explicit whitelist: nothing else
// in a settings object (selected source, frame, type or destination authority) is copied.
const SAVING_PATH_KEYS = ['folderOrganizationMode', 'customFolderTemplate', 'siteSubfolderOverrides', 'typeSubfolderOverrides', 'booruAuthorFolders', 'createdAt',
  'filenameTemplate', 'filenameServices', 'filenameDateSource', 'filenameIndex', 'filenameAuthor', 'filenamePublishedAt', 'xAuthor', 'author'];
function savingPathOptions(source) {
  const out = {};
  for (const key of SAVING_PATH_KEYS) out[key] = source?.[key];
  return out;
}

function xAuthorFromPost(url){
  try{const u=new URL(url),m=/^\/([a-zA-Z0-9_]{1,15})\/status(?:es)?\/\d+(?:\/(?:photo|video)\/\d+)?\/?$/.exec(u.pathname);return u.protocol==='https:' && /^(?:www\.)?(?:x|twitter)\.com$/.test(u.hostname) && !u.username && !u.password && !u.port && m?m[1].toLowerCase():'';}catch(_){return '';}
}
// Read-only MAIN-world lookup: React account metadata is not visible from an isolated content script.
// Only an exact, already admitted post may contribute identity; never the viewer, nearest account or page URL.
function readXAccountIdentity(postId, expectedHandle = '') {
  const uint64 = v => typeof v === 'string' && /^[1-9]\d{0,19}$/.test(v) && (v.length < 20 || v <= '18446744073709551615');
  if (!uint64(postId)) return null;
  const ids = new Map(), seen = new Set(); let remaining = 1800, conflict = false;
  function walk(o, depth, anchorHandle) {
    if (!o || typeof o !== 'object' || depth > 9 || seen.has(o) || remaining-- <= 0) return;
    seen.add(o);
    const id=o.rest_id || o.id_str || o.legacy?.id_str;
    if (id === postId) {
      const user=o.core?.user_results?.result || o.user_results?.result || o.user;
      const uid=user?.rest_id || user?.id_str || user?.legacy?.id_str || o.legacy?.user_id_str;
      const handle=user?.core?.screen_name || user?.legacy?.screen_name || user?.screen_name || anchorHandle;
      if (uint64(uid) && typeof handle === 'string' && /^[A-Za-z0-9_]{1,15}$/.test(handle)) {
        if (expectedHandle && handle.toLowerCase() !== expectedHandle.toLowerCase()) conflict=true;
        else ids.set(uid, handle.toLowerCase());
      }
    }
    for (const key of ['tweet','result','tweet_results','tweetResult','quoted_status','quoted_status_result','retweeted_status','retweeted_status_result','children','props','item','value','data','memoizedProps','pendingProps']) {
      const v=o[key];
      if (Array.isArray(v)) { for (let i=0;i<Math.min(v.length,24);i++) walk(v[i],depth+1,anchorHandle); }
      else walk(v,depth+1,anchorHandle);
    }
  }
  try {
    const links=document.querySelectorAll('a[href*="/status"]');
    for (let n=0;n<Math.min(links.length,240) && remaining>0;n++) {
      const a=links[n]; let handle='';
      try {
        const u=new URL(a.getAttribute('href'),'https://x.com');
        const m=/^\/([A-Za-z0-9_]{1,15})\/status(?:es)?\/([1-9]\d{0,19})(?:\/(?:photo|video)\/\d+)?\/?$/.exec(u.pathname);
        if(u.protocol!=='https:' || !/^(?:www\.)?(?:x|twitter)\.com$/.test(u.hostname) || u.username || u.password || u.port || !m || m[2]!==postId)continue;
        handle=m[1].toLowerCase();if(expectedHandle && handle!==expectedHandle.toLowerCase())continue;
      } catch (_) { continue; }
      for (let el=a,d=0;el && d<7;el=el.parentElement,d++) {
        for (const key of Object.keys(el).slice(0,100)) {
          if (key.startsWith('__reactProps$')) walk(el[key],0,handle);
          if (key.startsWith('__reactFiber$')) for(let f=el[key],i=0;f && i<32 && remaining>0;f=f.return,i++)walk(f.memoizedProps,0,handle);
        }
      }
    }
  } catch (_) { return null; }
  if(conflict || ids.size!==1)return null;
  const [userId,handle]=[...ids][0];return {userId,handle};
}
async function xAccountInDocument(tabId, documentId, postId, handle='') {
  if(!tabId || !documentId || !chrome.scripting?.executeScript)return null;
  try {
    const answers=await chrome.scripting.executeScript({target:{tabId,documentIds:[documentId]},world:'MAIN',injectImmediately:true,func:readXAccountIdentity,args:[postId,handle]});
    const result=answers?.length===1 && answers[0].documentId===documentId ? answers[0].result : null;
    return result && FeedbackLib.safeAuthorId('x',result.userId) && /^[A-Za-z0-9_]{1,15}$/.test(result.handle || '') && (!handle || result.handle.toLowerCase()===handle.toLowerCase()) ? result : null;
  }catch(_){return null;}
}
async function selectedXAccount(info,tab,media) {
  const handle=xAuthorFromPost(media?.authorPostUrl);
  if(!handle)return null;
  const postId=/\/status(?:es)?\/(\d+)/.exec(media.authorPostUrl)?.[1];
  const frozen=info.xAccountSnapshot;
  const identity=frozen ? (frozen.postId===postId ? frozen.result : null) : await xAccountInDocument(tab?.id,info.authorDocumentId,postId,handle);
  return FeedbackLib.safeAuthor('x',{site:'x',id:handle,...(identity && identity.handle.toLowerCase()===handle ? {userId:identity.userId}:{})});
}
// The descriptor factory proves authorPostUrl from the selected owner; postUrl can be a page fallback.
function xPublicationTime(media) {
  const post=FeedbackLib.safePostUrl(media?.authorPostUrl);
  const id=post?.match(/\/status\/(\d+)/)?.[1];
  return id && (!media.tweetId || media.tweetId===id) ? FolderPath.publicationTime(post) : null;
}
async function selectedXMedia(info,tab,src){
  try {
    const media=await chrome.tabs.sendMessage(tab.id,{action:'GET_X_MEDIA_AT_CURSOR'},{frameId:Number.isInteger(info.frameId)?info.frameId:0,...(info.authorDocumentId?{documentId:info.authorDocumentId}:{})});
    if(!['image','video','x_tweet_video'].includes(media?.type) || !src || ![media.url,media.src,media.poster].includes(src))return null;
    const postUrl=FeedbackLib.safePostUrl(media.authorPostUrl || media.postUrl);
    return isXPageUrl(postUrl)?{postUrl,publishedAt:xPublicationTime(media),authorId:xAuthorFromPost(media.authorPostUrl),author:await selectedXAccount(info,tab,media)}:null;
  }catch(_){return null;}
}
async function selectedXAuthor(info,tab,src){return (await selectedXMedia(info,tab,src))?.authorId || '';}


/**
 * PIXIV-SAVING-POLISH-01: the author folder of a Reddit or Pixiv save as { site, folder }, or null when the identity is not usable.
 * Reddit: the selected post's username (lowercase, like X). Pixiv: "<display name> (<user id>)"; a long name is shortened so the
 * stable id always survives, and an empty name leaves the id alone. One portable segment, limited like a site segment.
 */
// accounts proven by the selected page itself (generic, VK and RedGIFs inline proofs, or the context-menu capture of that page)
const PAGE_ACCOUNT_SITES = ['vk', 'redgifs', 'instagram', 'tiktok'];
function authorFolder(site, name, id) {
  if (site === 'reddit') {
    return typeof name === 'string' && /^[A-Za-z0-9_-]{3,20}$/.test(name) ? { site, folder: FolderPath.normalizeSegment(name.toLowerCase()) } : null;
  }
  if (PAGE_ACCOUNT_SITES.includes(site)) {
    const author=FeedbackLib.safeAuthor(site,{site,id,name});if(!author)return null;
    const tail=' ('+author.id+')';
    const display=site==='vk' && author.name ? FolderPath.normalizeSegment(author.name).slice(0,Math.max(0,FolderPath.LIMITS.siteLength-tail.length)).replace(/[\uD800-\uDBFF]$/,'').trim() : '';
    return {site,folder:FolderPath.normalizeSegment(display?display+tail:author.id)};
  }
  if (site === 'pixiv' && typeof id === 'string' && /^\d{1,12}$/.test(id)) {
    const tail = ` (${id})`;
    let display = FolderPath.normalizeSegment(typeof name === 'string' ? name : '');
    if (display.length > FolderPath.LIMITS.siteLength - tail.length) {
      display = FolderPath.normalizeSegment(display.substring(0, FolderPath.LIMITS.siteLength - tail.length).replace(/[\uD800-\uDBFF]$/, ''));
    }
    return { site, folder: display ? display + tail : id };
  }
  return null;
}

// The artwork a Pixiv URL names: /artworks/<id> pages, or a pximg file name "<id>_p<n>...". '' when it names none.
function pixivArtworkId(url) {
  try {
    const u = new URL(url), host = u.hostname.toLowerCase();
    if (host === 'www.pixiv.net' || host === 'pixiv.net') return (/^\/(?:[a-z]{2}\/)?artworks\/(\d{1,12})\/?$/.exec(u.pathname) || [])[1] || '';
    if (host === 'i.pximg.net') return (/\/(\d{1,12})_p\d+(?:_[a-z0-9]+)?\.[a-z]+$/i.exec(u.pathname) || [])[1] || '';
  } catch (_) {}
  return '';
}

function parsePixivArtwork(data, id) {
  const b = data?.error === false ? data.body : null;
  if (!b || String(b.illustId ?? b.id) !== id) return null;
  const title = FolderPath.normalizeSegment(b.title);
  return {
    type: Number.isInteger(b.illustType) ? b.illustType : null,
    title: title ? FolderPath.fitName(title, '', FolderPath.LIMITS.siteLength) : '',
    rating: b.xRestrict === 0 ? 'safe' : b.xRestrict === 1 ? 'r18' : b.xRestrict === 2 ? 'r18g' : 'unknown',
    ai: b.aiType === 1 ? 'human' : b.aiType === 2 ? 'ai' : 'unknown',
    author: /^\d{1,12}$/.test(String(b.userId)) ? FeedbackLib.safeAuthor('pixiv',{site:'pixiv',id:String(b.userId),name:String(b.userName ?? '')}) : null
  };
}

// Share the existing artwork request between author routing and artifact resolution.
const pixivArtworkRequests = new Map();
function pixivArtworkMetadata(id) {
  if (!pixivArtworkRequests.has(id)) {
    if (pixivArtworkRequests.size >= 20) pixivArtworkRequests.delete(pixivArtworkRequests.keys().next().value);
    const request = fetchResolverMetadata(`https://www.pixiv.net/ajax/illust/${id}`, { timeoutMs: 4000, credentials: 'include' })
      .then(data => parsePixivArtwork(data, id), () => null);
    pixivArtworkRequests.set(id, request);
    setTimeout(() => { if (pixivArtworkRequests.get(id) === request) pixivArtworkRequests.delete(id); }, 120000);
  }
  return pixivArtworkRequests.get(id);
}

async function pixivArtworkAuthor(id) {
  return (await pixivArtworkMetadata(id))?.author || null;
}

// Keep account identity separate from portable folder names (for example, Reddit CON -> folder con_).
async function selectedRedditAccount(info, tab) {
  let selected = /^t3_[a-z0-9]{1,12}$/.test(info.redditInlineMedia?.ownerId || '') ? {author:info.redditInlineMedia.author,userId:info.redditInlineMedia.authorUserId} : null;
  if (!info.redditInlineMedia && info.authorProof && tab?.id) {
    try {
      const a = await chrome.tabs.sendMessage(tab.id, {action:'GET_REDDIT_POST_AUTHOR',proof:info.authorProof}, {frameId:Number.isInteger(info.frameId)?info.frameId:0,...(info.authorDocumentId?{documentId:info.authorDocumentId}:{})});
      if (a && /^t3_[a-z0-9]{1,12}$/.test(a.ownerId)) selected=a;
    } catch (_) {}
  }
  return FeedbackLib.safeAuthor('reddit',{site:'reddit',id:selected?.author,userId:selected?.userId});
}
async function selectedRedditPostAuthor(info,tab) { return (await selectedRedditAccount(info,tab))?.name || ''; }

/**
 * The Reddit/Pixiv author folder of the selected media, or null (normal layout). Reddit: the author of the post that owns the selected
 * media, as proven by the page (content_reddit.js; an inline save names its proven post). Pixiv: the artwork named by the selected file,
 * agreeing with its link (feed) or page (opened post), and that artwork's user from bounded metadata. Never the page account.
 */
async function selectedAuthorFolder(settings, info, tab, src) {
  const pageUrl = info.pageUrl || tab?.url || '';
  if (settings.redditAuthorFolders === true && /^https:\/\/(?:[a-z0-9-]+\.)?reddit\.com\//i.test(pageUrl) && tab?.id) {
    const author = await selectedRedditPostAuthor(info, tab);
    return author ? authorFolder('reddit', author) : null;
  }
  if (settings.pixivAuthorFolders === true) {
    const id = pixivArtworkId(src);
    const linked = pixivArtworkId(info.linkUrl || '');
    if (id && (linked ? linked === id : pixivArtworkId(pageUrl) === id)) { const a = await pixivArtworkAuthor(id); return a ? authorFolder('pixiv', a.name, a.id) : null; }
  }
  return null;
}

// Independent of folder preferences: use only the owner already proved for this selected media.
async function selectedMediaAuthor(info, tab, src) {
  const page = info.pageUrl || tab?.url || '';
  const site=fbSiteOf(page,'');
  if (PAGE_ACCOUNT_SITES.includes(site)) {
    if(viaInline(info, 'generic', 'vk', 'redgifs', 'tiktok'))return FeedbackLib.safeAuthor(site,info.selectedAuthor);
    if(info.authorProof && tab?.id)try {
      const answer=await chrome.tabs.sendMessage(tab.id,{action:'SELECTED_POST_AUTHOR',proof:info.authorProof},{frameId:Number.isInteger(info.frameId)?info.frameId:0,...(info.authorDocumentId?{documentId:info.authorDocumentId}:{})});
      return FeedbackLib.safeAuthor(site,answer?.author);
    } catch (_) {}
    return null;
  }
  if (isXPageUrl(page)) {
    return (await selectedXMedia(info, tab, src))?.author || null;
  }
  if (/^https:\/\/(?:[a-z0-9-]+\.)?reddit\.com\//i.test(page)) {
    return selectedRedditAccount(info, tab);
  }
  const id = pixivArtworkId(src), linked = pixivArtworkId(info.linkUrl || '');
  if (id && (linked ? linked === id : pixivArtworkId(page) === id)) return pixivArtworkAuthor(id);
  return null;
}

const FOLDER_MEDIA_TYPES = new Set(['pic', 'video', 'gif', 'unknown-type']);

/**
 * Resolves the full relative download path for chrome.downloads.download.
 * Supports:
 * - 'single': <root>/<filename> (or <filename> if root is empty); default for missing/invalid mode
 * - 'by_site_and_type': <root>/<owning-site>/<Image|Videos|GIF>/<filename>
 *   (or <owning-site>/<Image|Videos|GIF>/<filename> if root is empty; explicit custom type labels take precedence)
 * Only the returned string is computed here; Chromium creates directories when it saves the file.
 */
function resolveDownloadPath({
  filename,
  subfolder = FolderPath.DEFAULT_ROOT,
  folderOrganizationMode = 'single',
  customFolderTemplate = '',
  siteSubfolderOverrides = {},
  typeSubfolderOverrides = {},
  booruAuthorFolders = false,
  createdAt = null,
  filenameTemplate = 'original',
  filenameServices = 'all',
  filenameDateSource = 'publication',
  filenameIndex = null,
  filenameAuthor = '',
  filenamePublishedAt = null,
  xAuthor = '',
  author: authorChoice = null,
  owningSite = null,
  mediaType = null,
  resolvedUrl = '',
  resolvedExtension = '',
  pageUrl = '',
  isConvertedGif = false,
  contentType = '',
  group = null
} = {}) {
  const cleanRoot = sanitizeRootSubfolder(subfolder);
  const cleanFilename = (filename || 'download').replace(/^[/\\]+/, '');
  const owner = determineOwningWebsite({ pageUrl, resolvedUrl, group });
  const nameMetadata = {site:owner,author:filenameAuthor,publishedAt:filenamePublishedAt,createdAt,services:filenameServices,dateSource:filenameDateSource,index:filenameIndex};
  // the X folder keeps its exact rule; a Reddit/Pixiv author folder applies only to a file owned by that same site
  const author=resolveAuthorSegment({site:owner,xAuthor,authorChoice,filenameAuthor,settings:{booruAuthorFolders}});

  const site = FolderPath.normalizeSite(
    owningSite || determineOwningWebsite({ pageUrl, resolvedUrl, group }),
    'unknown-site'
  );
  const type = FOLDER_MEDIA_TYPES.has(mediaType)
    ? mediaType
    : determineFinalMediaType({ resolvedUrl, resolvedExtension, isConvertedGif, contentType, group });

  const ext=(resolvedExtension || cleanFilename.match(/\.([a-zA-Z0-9]{1,10})$/)?.[1] || '').replace(/^\./,'');
  const dirs=FolderPath.resolveFolderSegments({root:cleanRoot,folderOrganizationMode,customFolderTemplate,siteSubfolderOverrides,typeSubfolderOverrides,site,author,type,ext,publishedAt:filenamePublishedAt,createdAt});
  return FolderPath.joinPath(dirs,cleanFilename,filenameTemplate,nameMetadata);
}

/**
 * Builds final filename using resolved URL and canonical MIME extension.
 * Preserves the existing sanitized basename when no canonical extension is available.
 * Supports universal download folder organization (FOLDER-01): the verified output MIME
 * (structuredResult.normalizedMime) is the routing evidence for the file actually saved.
 */
function buildFinalFilename(resolvedUrl, resolvedExtension, subfolder = '', options = {}) {
  const group = options.group;
  // The selected TikTok item has a stable ID even when its signed CDN URL has no basename.
  const itemId = group?.source === 'frame_resolver' && group.provider === 'tiktok' && typeof group.metadata?.itemId === 'string' && /^\d{5,30}$/.test(group.metadata.itemId) ? group.metadata.itemId : '';
  const baseFilename = itemId || getFilenameFromUrl(resolvedUrl);
  const dot = baseFilename.lastIndexOf('.');
  const sanitizedBasename = dot !== -1 ? baseFilename.substring(0, dot) : baseFilename;

  let finalFilename = '';
  if (resolvedExtension) {
    const ext = resolvedExtension.startsWith('.') ? resolvedExtension : `.${resolvedExtension}`;
    finalFilename = `${sanitizedBasename}${ext}`;
  } else {
    finalFilename = sanitizedBasename;
  }

  return resolveDownloadPath({
    ...savingPathOptions(options),
    filename: finalFilename,
    subfolder,
    owningSite: options.owningSite,
    mediaType: options.mediaType,
    resolvedUrl,
    resolvedExtension,
    pageUrl: options.pageUrl,
    isConvertedGif: options.isConvertedGif,
    contentType: options.contentType || options.structuredResult?.normalizedMime,
    group: options.group
  });
}

function getFilenameFromUrl(url) {
  try {
    if (!url || typeof url !== 'string') {
      return `image_${Date.now()}.jpg`;
    }

    if (url.startsWith('data:')) {
      const mimeMatch = url.match(/^data:(image|video)\/([a-zA-Z0-9+]+);/);
      let ext = mimeMatch ? mimeMatch[2].toLowerCase() : 'png';
      if (ext === 'jpeg') ext = 'jpg';
      const prefix = mimeMatch && mimeMatch[1] === 'video' ? 'video_' : 'image_';
      return `${prefix}${Date.now()}.${ext}`;
    }

    const parsedUrl = new URL(url);
    const pathname = parsedUrl.pathname || '';
    const lastSlash = pathname.lastIndexOf('/');
    let rawSegment = lastSlash !== -1 ? pathname.substring(lastSlash + 1) : pathname;
    try {
      rawSegment = decodeURIComponent(rawSegment);
    } catch (_) {}

    // Separate base name and extension from URL pathname
    const extMatch = rawSegment.match(/\.([a-zA-Z0-9]+)$/);
    let base = '';
    let ext = '';

    if (extMatch) {
      ext = extMatch[1].toLowerCase();
      if (ext === 'jpeg') ext = 'jpg';
      base = rawSegment.substring(0, extMatch.index);
    } else {
      base = rawSegment;
      // Detect extension from query params (e.g. format=webp, fm=png, ext=jpg, mime=image/jpeg)
      const queryFormat = parsedUrl.searchParams.get('format') ||
                          parsedUrl.searchParams.get('fm') ||
                          parsedUrl.searchParams.get('ext') ||
                          parsedUrl.searchParams.get('type') ||
                          parsedUrl.searchParams.get('mime');
      if (queryFormat) {
        const cleanFmt = queryFormat.toLowerCase().replace(/^(image|video)\//, '').trim();
        if (/^(jpe?g|png|webp|gif|svg|avif|bmp|ico|pjpg|mp4|webm|ogv|mov|m4v)$/i.test(cleanFmt)) {
          ext = (cleanFmt === 'jpeg' || cleanFmt === 'pjpg') ? 'jpg' : cleanFmt;
        }
      }
      if (!ext) {
        ext = 'jpg';
      }
    }

    // 3. Sanitize Windows-invalid characters (< > : " / \ | ? * and control characters, DEL and C1 included); format characters and
    // noncharacters, which chrome.downloads refuses anywhere in a name (lib/folder_path.js INVISIBLE), are removed
    base = base.replace(/[<>:"/\\|?*\p{Cc}]/gu, '_').replace(FolderPath.INVISIBLE, '');

    // 4. No spaces, dots or '~' at either end (Windows filesystem restriction; chrome.downloads refuses such a name)
    base = base.replace(/^[\s.~]+|[\s.~]+$/g, '');

    // Preserve the existing prefix convention while using the shared device-name policy.
    const escapeDevice = value => FolderPath.isReservedDevice(value) ? `_${value}` : value;
    base = escapeDevice(base);

    const isVideoExt = ['mp4', 'webm', 'ogv', 'mov', 'm4v'].includes(ext);

    // 6. Preserve useful resource IDs vs. generic timestamp
    if (!base) {
      base = isVideoExt ? `video_${Date.now()}` : `image_${Date.now()}`;
    }

    // 7. Enforce safe filename length (limit base name to 120 chars to prevent NTFS/MAX_PATH issues)
    const MAX_BASE_LENGTH = 120;
    if (base.length > MAX_BASE_LENGTH) {
      base = base.substring(0, MAX_BASE_LENGTH);
      // Strip any trailing lone high surrogate to preserve Unicode integrity
      base = base.replace(/[\uD800-\uDBFF]$/, '');
      base = base.replace(/[\s.~]+$/, '');
      if (!base) {
        base = isVideoExt ? `video_${Date.now()}` : `image_${Date.now()}`;
      }
      // Trimming the shortened end can expose a device name that was safe before the cut.
      base = escapeDevice(base);
    }

    // 8. On Windows a name that could be an 8.3 short name must not contain '~'
    if (FolderPath.isTildeShortName(`${base}.${ext}`)) base = base.replace(/~/g, '_');

    return `${base}.${ext}`;
  } catch (err) {
    console.warn('[MediaLatch] Не удалось разобрать имя файла из URL:', err);
    return `image_${Date.now()}.jpg`;
  }
}
