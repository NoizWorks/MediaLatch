// ---- inline saves (X, Reddit, Pixiv, VK; content/inline/): what every route shares ----
// The content script sends only a one-shot token. A route validates the sender, asks the same frame and document to prove the owner again, re-validates what comes back and runs the
// existing onContextMenuClicked pipeline, so resolution, verification, folders, the download lifecycle and feedback are the menu's. The site rules (sender, sanitizing, the pipeline
// entry, how a batch is admitted) stay in each route below; the ask, the refusal, the reasons of an answer, one "Save this" and the "Save all" loop are common.
const INLINE_TOKEN = /^[a-f0-9]{32}$/;
const INLINE_BATCH_MIN = 2;
const INLINE_BATCH_MAX = POST_MEDIA_MAX; // Save all: at most this many items per post
const INLINE_BATCH_CONCURRENCY = 2; // and this many items in flight at once

// Only the sending frame and the sending document can answer.
async function inlineAsk(tab, sender, payload) {
  try {
    const options = { frameId: sender.frameId };
    if (typeof sender.documentId === 'string' && sender.documentId) options.documentId = sender.documentId;
    return await chrome.tabs.sendMessage(tab.id, payload, options);
  } catch (_) {
    return null;
  }
}

// A refused owner or item is visible: a failed operation and an ERR badge, never silence and never a request.
async function inlineRefuse(sender, cid, slot, code = 'NO_MEDIA') {
  if (slot && await batchStopped(slot)) return;
  const op = await fbBegin({ pageUrl: sender.url || '', sourceUrl: '', site: fbSiteOf(sender.url, ''), cid, slot }, sender.tab);
  await fbFail(op, { stage: 'resolve', code });
  await fbBadgeReporter(op)('ERR', '#ef4444');
  await batchSettle(slot, 'failed');
}

// Why a proof was refused, for the log only: one of a fixed set of codes, never page data (`known` limits the reasons a document may name).
function inlineWhy(answer, known) {
  if (!answer || typeof answer !== 'object') return 'NO_ANSWER';
  if (answer.ok !== false) return 'INVALID_DESCRIPTOR';
  return known ? (known.has(answer.reason) ? answer.reason : 'REFUSED') : (dbgCode(answer.reason) || 'REFUSED');
}

// One "Save this": the sender, the owner's proof, the sanitized descriptor, then the route's own entry into the pipeline. r: scope/phase (journal), senderOk, ask (the proof question),
// sanitize, why, warn (the console arguments of a refusal), run(tab, sender, media, cid), and optionally ownerDetail(media) and refusalCode(answer).
async function runInlineSingle(r, message, sender) {
  const cid = dbgCidOf(message);
  if (!r.senderOk(message, sender)) { dbg(r.scope, r.phase, 'refused', 'SENDER_REJECTED', null, { cid, tab: sender && sender.tab && sender.tab.id }); return false; }
  const tab = sender.tab;
  dbg(r.scope, r.phase, 'start', undefined, null, { cid, tab: tab.id, frame: sender.frameId });
  const answer = await inlineAsk(tab, sender, r.ask);
  const media = answer && answer.ok === true ? await r.sanitize(answer.media) : null;
  dbg(r.scope, 'owner', media ? 'ok' : 'refused', media ? undefined : dbgCode(r.why(answer)), media && r.ownerDetail ? r.ownerDetail(media) : null, { cid, tab: tab.id, frame: sender.frameId });
  if (!media) {
    if(message.inlineStatusOnly)return {inlineStatus:{state:'unknown'}};
    console.warn(...r.warn(answer));
    if(message.saveTarget!=='draft' && !message.inlineStatusOnly)await inlineRefuse(sender, cid, undefined, r.refusalCode ? r.refusalCode(answer) : undefined);
    return;
  }
  const cloudFeedback=/^(tiktok|instagram)\.inline$/.test(r.scope) && message.saveTarget && !['local','draft'].includes(message.saveTarget);
  const captured=cloudFeedback?await captureInlineDestination(message):undefined;
  const request=await prepareInlineFeedback(r.scope+':'+r.phase,r.phase==='all'?{id:media.id,count:media.count}:media,r.feedbackMessage || message,r.phase==='all'?media.count:1,captured);
  if(message.inlineStatusOnly)return {inlineStatus:await inlineFeedbackStatus(request)};
  const destination=cloudFeedback?captured:await captureInlineDestination(message,message.saveTarget==='draft'?postingProofKey(r.scope+':'+r.phase,media):undefined,message.postCount,media.authorPostUrl||media.postUrl||message.postSource,media.booru);
  if(destination?.reused)return;
  inlineDestinations.set(media,destination);
  if(request)inlineRequests.set(media,request);
  try{await r.run(tab, sender, media, cid);}
  finally{if(request)request.done=true;}
  return {inlineStatus:await inlineFeedbackStatus(request)};
}

// "Save all (N)": the document proved the whole list first (the route's admission); each item is then proven AGAIN right before it runs, so a post that is removed, recycled or navigated
// away during the batch never redirects work to another post. Items run through the same pipeline as a single save with bounded concurrency; one failed or refused item never touches
// the others, and every refused or unprocessed item is a failed operation, so nothing is silently dropped. b: scope, label, site (progress record), tab, sender, cid, count, key (one
// running batch per list), busy, item(index) (the item's proof question), sanitize(raw, index), itemReasons (refusals that skip only that item; any other ends the batch), why,
// run(tab, sender, media, cid, slot) and optionally code(answer) and dedupe(media) (a repeated asset is saved once).
async function runInlineBatch(b) {
  const { tab, sender, cid, count } = b;
  const request=await prepareInlineFeedback(b.scope,{key:b.key.split(':').slice(2).join(':'),count},b.message,count);
  if(b.message?.inlineStatusOnly)return {inlineStatus:await inlineFeedbackStatus(request)};
  if(b.message?.saveTarget==='draft' && count>MediaLatchPosts.MEDIA)throw Error('POST_ALBUM_LIMIT');
  const destination=await captureInlineDestination(b.message,b.message?.saveTarget==='draft'?JSON.stringify([b.scope,b.key]):undefined,count);
  if(destination?.reused)return;
  b.key+=":"+(destination?.kind==='posting'?destination.draftId:destination?.provider || "local");
  if (b.busy.has(b.key)) { if(request)request.done=true;dbg(b.scope, 'batch', 'skipped', 'BUSY', null, { cid, tab: tab.id }); return; }
  b.busy.add(b.key);
  const tally = { started: 0, refused: 0, duplicate: 0 };
  const seen = new Set();
  let batch = null; // the progress record of this list (one slot per proven item); null when it cannot be recorded
  let next = 0;
  let lost = false;
  const worker = async () => {
    while (!lost) {
      const index = next++;
      if (index >= count) return;
      const slot = batchRef(batch, index);
      if (await batchStopped(slot)) return;
      const answer = await inlineAsk(tab, sender, b.item(index));
      const media = answer && answer.ok === true ? await b.sanitize(answer.media, index) : null;
      if (!media) {
        tally.refused++;
        // an item that changed or cannot be resolved on its own is skipped; an owner that is gone, replaced, navigated or unknown (or an answer that does not match the batch) ends the batch
        if (!(answer && answer.ok === false && b.itemReasons.has(answer.reason))) lost = true;
        console.warn(`[MediaLatch] Inline ${b.label} Save all item refused:`, index, b.why(answer));
        dbg(b.scope, 'item', 'refused', dbgCode(b.why(answer)), { index, batch: !lost }, { cid, tab: tab.id });
        if(destination?.kind!=='posting')await inlineRefuse(sender, cid, slot, b.code ? b.code(answer) : undefined);
        continue;
      }
      inlineDestinations.set(media,destination?.kind==='posting'?{...destination,index}:destination);
      if(request)inlineRequests.set(media,request);
      const dup = b.dedupe ? b.dedupe(media) : '';
      if (dup && seen.has(dup)) { tally.duplicate++; dbg(b.scope, 'item', 'skipped', 'DUPLICATE_ASSET', { index }, { cid, tab: tab.id }); await batchSettle(slot); continue; }
      if (dup) seen.add(dup);
      if (await b.run(tab, sender, media, cid, slot)) tally.started++;
      else tally.duplicate++;
      await batchSettle(slot);
    }
  };
  try {
    batch = destination?.kind==='posting'?null:await batchOpen(b.site, count);
    await Promise.all(Array.from({ length: Math.min(INLINE_BATCH_CONCURRENCY, count) }, worker));
    for (let i = Math.min(next, count); i < count; i++) {
      tally.refused++;
      if(destination?.kind!=='posting')await inlineRefuse(sender, cid, batchRef(batch, i), b.code ? b.code(null) : undefined);
    }
    console.info(`[MediaLatch] Inline ${b.label} Save all:`, { items: count, ...tally });
    dbg(b.scope, 'batch', 'ok', undefined, { items: count, started: tally.started, refused: tally.refused, duplicate: tally.duplicate }, { cid, tab: tab.id });
  } finally {
    await batchClose(batch);
    b.busy.delete(b.key);
    if(request)request.done=true;
  }
  return {inlineStatus:await inlineFeedbackStatus(request)};
}

// UX-10: the inline Save control over X media ("Save this", and "Save all" for a post with several media). The content script sends only a one-shot token. This handler validates the sender
// (the extension's own content script, an X page, the active tab, a frame), asks the same frame and document to prove the owner
// again and to build the descriptor with the context-menu builder, re-validates what comes back, and then runs the existing
// save-x-media-item pipeline above, so both entries share resolution, verification, GIF semantics, folders, the download
// lifecycle and feedback. A removed, replaced, re-sourced, moved or recycled owner is refused before any provider request.
const xInlineBusy = new Set();

function sanitizeXInlineMedia(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const text = (v, max = 2048) => (typeof v === 'string' && v.length <= max ? v : '');
  const twimg = (u) => {
    try { const p = new URL(u); return p.protocol === 'https:' && (p.hostname === 'twimg.com' || p.hostname.endsWith('.twimg.com')); } catch (_) { return false; }
  };
  const digits = (v) => (typeof v === 'string' && /^\d{1,25}$/.test(v) ? v : null);
  const type = raw.type;
  if (type !== 'image' && type !== 'video' && type !== 'x_tweet_video') return null;
  const url = text(raw.url);
  const src = text(raw.src) || url;
  if ((type === 'image' || type === 'x_tweet_video') && !twimg(url)) return null;
  if (type === 'video' && url && !url.startsWith('blob:') && !twimg(url)) return null;
  const poster = text(raw.poster);
  if (poster && !twimg(poster)) return null;
  const recovered = text(raw.recoveredMp4Url);
  if (recovered && !isValidXVideoCdnUrl(recovered)) return null;
  const postUrl = text(raw.postUrl);
  if (postUrl && !isXPageUrl(postUrl)) return null;
  const num = (v) => (typeof v === 'number' && Number.isFinite(v) && Math.abs(v) < 1e6 ? v : null);
  return {
    type, src, url, currentSrc: text(raw.currentSrc) || src, poster: poster || null, mime: text(raw.mime, 100) || null,
    pageUrl: text(raw.pageUrl), linkUrl: text(raw.linkUrl) || null, x: num(raw.x), y: num(raw.y),
    sourceType: ['image', 'video', 'x_tweet_video'].includes(raw.sourceType) ? raw.sourceType : type,
    animated: raw.animated === true, isHlsOnly: raw.isHlsOnly === true, isBlobPlayer: raw.isBlobPlayer === true,
    recoveredMp4Url: recovered || null, recoveredBitrate: num(raw.recoveredBitrate), postUrl: postUrl || null,
    authorPostUrl:xAuthorFromPost(raw.authorPostUrl)?text(raw.authorPostUrl):null,
    tweetId: digits(raw.tweetId), mediaIdHint: digits(raw.mediaIdHint),
    mediaIndex: Number.isInteger(raw.mediaIndex) && raw.mediaIndex >= 0 && raw.mediaIndex < 100 ? raw.mediaIndex : null,
    isQuoteTweet: raw.isQuoteTweet === true
  };
}

// The extension's own content script, an X page, the active tab, a well-formed one-shot token. Nothing else in the message is read.
const xInlineSenderOk = (message, sender) => inlineSenderOk(message, sender, isXPageUrl);

// One proven descriptor through the shared save-x-media-item pipeline, unless the same item is already running.
async function xInlineRun(tab, sender, media, cid, slot, xAccountSnapshot) {
  const key = `${inlineTargetKey(media)}:${tab.id}:${sender.frameId}:${media.recoveredMp4Url || media.url || media.poster || ''}|${media.tweetId || ''}`;
  if (xInlineBusy.has(key)) { dbg('x.inline', 'run', 'skipped', 'BUSY', null, { cid, tab: tab.id, frame: sender.frameId }); return false; }
  xInlineBusy.add(key);
  try {
    dbg('x.inline', 'run', 'start', undefined, () => ({ type: media.type, blob: media.isBlobPlayer, hls: media.isHlsOnly, isQuote: media.isQuoteTweet, postId: media.tweetId || undefined, mediaId: media.mediaIdHint || undefined, index: media.mediaIndex }), { cid, tab: tab.id, frame: sender.frameId });
    const info = { menuItemId: 'save-x-media-item', pageUrl: sender.url, frameId: sender.frameId, authorDocumentId: sender.documentId, xInlineMedia: media, xAccountSnapshot, dbgCid: cid, batchSlot: slot };
    inheritInlineDestination(info,media);
    inlineRoutes.set(info, 'x');
    await onContextMenuClicked(info, tab);
    return true;
  } finally {
    xInlineBusy.delete(key);
  }
}

function handleXInlineSave(message, sender) {
  return runInlineSingle({ scope: 'x.inline', phase: 'save', senderOk: xInlineSenderOk, ask: { action: 'X_INLINE_OWNER', token: message.token }, sanitize: sanitizeXInlineMedia, why: inlineWhy,
    warn: () => ['[MediaLatch] Inline X Save refused: the owner was not proven again'], run: xInlineRun }, message, sender);
}

// "Save all (N)": the document proves the whole list first (count, owner, every item), then each item is proven AGAIN right before
// it is saved, so a post that is removed, recycled or navigated away during the batch never redirects work to another post.
// Items run through the same pipeline as a single save with bounded concurrency; one failed or refused item never touches the
// others, and every refused item is reported as a failed operation.
async function handleXInlineSaveAll(message, sender) {
  const cid = dbgCidOf(message);
  if (!xInlineSenderOk(message, sender)) { dbg('x.inline', 'batch', 'refused', 'SENDER_REJECTED', null, { cid, tab: sender && sender.tab && sender.tab.id }); return false; }
  const tab = sender.tab;
  const open = await inlineAsk(tab, sender, { action: 'X_INLINE_BATCH', token: message.token });
  const count = open && open.ok === true && Number.isInteger(open.count) ? open.count : 0;
  const listed = count >= INLINE_BATCH_MIN && count <= INLINE_BATCH_MAX;
  dbg('x.inline', 'batch', listed ? 'start' : 'refused', listed ? undefined : dbgCode(inlineWhy(open)), { count, postId: open && open.ownerId }, { cid, tab: tab.id, frame: sender.frameId });
  if (!listed) {
    console.warn('[MediaLatch] Inline X Save all refused: the list of media was not proven');
    if(message.saveTarget!=='draft' && !message.inlineStatusOnly)await inlineRefuse(sender, cid);
    return;
  }
  const ownerId = typeof open.ownerId === 'string' && /^\d{1,25}$/.test(open.ownerId) ? open.ownerId : '';
  const sig = typeof open.sig === 'string' && /^[a-f0-9]{8}$/.test(open.sig) ? open.sig : '';
  const xAccountSnapshot={postId:ownerId,result:await xAccountInDocument(tab.id,sender.documentId,ownerId)};
  return runInlineBatch({ scope: 'x.inline', label: 'X', site: 'x', tab, sender, cid, count, message, key: `${tab.id}:${sender.frameId}:all:${ownerId}:${sig}`, busy: xInlineBusy,
    item: (index) => ({ action: 'X_INLINE_OWNER_ITEM', token: message.token, index }), sanitize: sanitizeXInlineMedia, itemReasons: new Set(['STALE_ITEM']), why: inlineWhy, run: (tab,sender,media,cid,slot)=>xInlineRun(tab,sender,media,cid,slot,xAccountSnapshot) });
}

// PIXIV-INLINE-01: the inline Save controls over Pixiv artwork images, on feed/search/profile previews and on the opened artwork: "Save this" (exactly the selected page, a
// proven page index included) and, for an artwork whose page count the card or page shows, "Save all (N)" (the artwork's declared pages). Same shape as the X entry above, own
// message set (PIXIV_INLINE_*): the content script sends only a one-shot token. This handler validates the sender (the extension's own content script in the top frame of a
// www.pixiv.net page, the active tab), asks the same frame and document to prove the selected image again (its asset, its own card link or the opened page, and the action the
// token was minted for), re-validates every field that comes back, and runs the existing save-image-item pipeline with an explicit inline mode: the resolver (the artwork's declared
// list, exact signed URLs), batches, folders, pacing, notices, statistics and cancellation are the context menu's. The inline entry skips only the gesture-captured owner gate:
// the fresh proof replaces it, and a stale context-menu capture never decides an inline click.
const pixivInlineBusy = new Set();

const pixivInlineSenderOk = (message, sender) => inlineSenderOk(message, sender, isPixivPageUrl, { top: true });

// Only the fields this route needs, the asset checked again here; anything else in the answer is ignored.
function sanitizePixivInline(raw, mode, sender) {
  if (!raw || typeof raw !== 'object' || raw.mode !== mode) return null;
  const text = (v) => (typeof v === 'string' && v.length <= 2048 ? v : '');
  const pageUrl = text(raw.pageUrl);
  // Chromium can retain the original document URL in sender.url after pushState.
  if (!isPixivPageUrl(pageUrl) || (pageUrl !== sender.url && pageUrl !== sender.tab.url)) return null;
  let src;
  try { src = new URL(text(raw.src)); } catch (_) { return null; }
  if (src.protocol !== 'https:' || src.hostname !== 'i.pximg.net' || src.username || src.password || src.port) return null;
  const asset = src.pathname.match(/\/(\d{1,12})_p(\d{1,3})_(?:master|square|custom)\d+\.[a-z0-9]+$/i);
  if (!asset) return null;
  // the card link and the shown page count are decided by the resolver, which compares them with the artwork's own declared list before anything is requested
  return { mode, pageUrl, src: text(raw.src), link: text(raw.link), id: asset[1], index: Number(asset[2]), count: mode === 'all' ? raw.count : 0 };
}

async function pixivInlineRun(tab, sender, media, cid, mode) {
  const key = `${inlineTargetKey(media)}:${tab.id}:${sender.frameId}:${mode}:${media.id}:${mode === 'one' ? media.index : 'all'}`;
  if (pixivInlineBusy.has(key)) { dbg('pixiv.inline', mode, 'skipped', 'BUSY', null, { cid, tab: tab.id }); return; }
  pixivInlineBusy.add(key);
  try {
    const info = { menuItemId: 'save-image-item', srcUrl: media.src, linkUrl: media.link, pageUrl: media.pageUrl, frameId: sender.frameId, mediaType: 'image', dbgCid: cid,
      pixivInline: { mode, count: media.count, documentId: typeof sender.documentId === 'string' ? sender.documentId : '' } };
    inheritInlineDestination(info,media);
    inlineRoutes.set(info, 'pixiv');
    await onContextMenuClicked(info, tab);
  } finally {
    pixivInlineBusy.delete(key);
  }
}

function handlePixivInlineSave(message, sender, mode) {
  return runInlineSingle({ scope: 'pixiv.inline', phase: mode, senderOk: pixivInlineSenderOk, ask: { action: 'PIXIV_INLINE_OWNER', token: message.token, mode }, sanitize: (raw) => sanitizePixivInline(raw, mode, sender), why: inlineWhy,
    ownerDetail: (media) => ({ count: media.count || undefined }), warn: () => ['[MediaLatch] Inline Pixiv Save refused: the selected image was not proven again'],
    run: (tab, sn, media, cid) => pixivInlineRun(tab, sn, media, cid, mode) }, message, sender);
}

// VK-INLINE-01: the inline Save controls over VK photos, videos and clips ("Save this", and "Save all (N)" for a proven attachment list of a post). Same shape as the X and Reddit entries,
// own message set (VK_INLINE_*): the content script sends only a one-shot token. This handler validates the sender (the extension's own content script in the TOP frame of a vk.ru or
// vk.com page, the active tab), asks the same frame and document to prove the selection again, re-validates what comes back (an exact https address on the host family of its kind, the
// batch binding of an item) and runs the existing save-image-item pipeline of onContextMenuClicked, so resolution, verification, folders, batches, the download lifecycle and feedback are
// the context menu's. The inline entry skips only the gesture-captured owner gate: the fresh proof replaces it. The address travels exactly as the page declared it (query and signature
// included); nothing here rewrites it, and a page cannot make this route fetch a host outside the VK families.
const vkInlineBusy = new Set();
const VK_PHOTO_HOST = /(?:^|\.)(?:vkuserphoto\.ru|userapi\.com)$/;
const VK_VIDEO_HOST = /(?:^|\.)(?:vkvideo\.ru|userapi\.com|vkuser\.net|okcdn\.ru|mycdn\.me|cdn-vk\.ru|vk\.com|vk\.ru)$/; // the media hosts the page's own CSP names; a direct file only
const VK_VIDEO_FILE = /\.(?:mp4|webm|ogv|mov|m4v)$/i;
const VK_ATTACHMENT_ID = /^(?:photo|video|clip)-?\d{1,12}_\d{1,12}$/;
const VK_OWNER_ID = /^-?\d{1,12}_\d{1,12}$/;
// VK-VIDEO-04: the access value a declaring /video link may carry (?list=). Observed: 18 lowercase hex characters; accepted conservatively as 8-32 hex characters, one value only.
const VK_LIST = /^[0-9a-f]{8,32}$/i;
const VK_INLINE_REASONS = new Set(['NO_TOKEN', 'USED', 'STALE_OWNER', 'STALE_ITEM', 'UNSUPPORTED_SOURCE']);

function isVkPageUrl(url) {
  try {
    const p = new URL(url);
    return p.protocol === 'https:' && !p.username && !p.password && !p.port && (p.hostname === 'vk.ru' || p.hostname === 'vk.com' || p.hostname === 'vkvideo.ru');
  } catch (_) {
    return false;
  }
}

const vkInlineSenderOk = (message, sender) => inlineSenderOk(message, sender, isVkPageUrl, { top: true, doc: true });

// A captured VK selection is command state; cursor hints and their focus resets cannot revoke it.
let vkMenuGesture = null;
if (typeof chrome !== 'undefined' && chrome.runtime?.onMessage?.addListener) {
  chrome.runtime.onMessage.addListener((message, sender) => {
    if (message?.action !== 'VK_MENU_CAPTURE') return;
    if (!isContentScriptSender(sender) || sender.tab.active !== true || sender.frameId !== 0 || !isVkPageUrl(sender.url) ||
        typeof sender.documentId !== 'string' || !sender.documentId || typeof message.selected !== 'boolean') return;
    const startAt = gestureStamp(message.gestureAt);
    if (startAt === null) return;
    if (vkMenuGesture && clickIsIn(vkMenuGesture, sender.tab.id, 0, sender.documentId) && startAt < vkMenuGesture.startAt) return;
    vkMenuGesture = { tabId: sender.tab.id, frameId: 0, documentId: sender.documentId, startAt, at: Date.now(), selected: message.selected };
    if (message.selected) setContextTargetVisible(true);
    dbg('vk.menu', 'arm', message.selected ? 'ok' : 'skipped', undefined, { route: 'vk11' }, { tab: sender.tab.id, frame: 0 });
  });
}


// What the document proved, reduced to the fields this route needs. `expect` (batch items) binds the item to the batch the document opened: same post, same count, the same structure
// signature, the asked index. Anything else in the answer is ignored.
function sanitizeVkInline(raw, expect) {
  if (!raw || typeof raw !== 'object' || !['photo', 'video', 'video-page'].includes(raw.kind)) return null;
  const url = typeof raw.url === 'string' && raw.url.length <= 4096 ? raw.url : '';
  let u;
  try { u = new URL(url); } catch (_) { return null; }
  if (u.protocol !== 'https:' || u.username || u.password || u.port) return null;
  const host = u.hostname.toLowerCase();
  const id = typeof raw.id === 'string' && VK_ATTACHMENT_ID.test(raw.id) ? raw.id : '';
  if (raw.kind === 'video-page') {
    const lists = u.searchParams.getAll('list');
    if (!isVkPageUrl(url) || !/^(?:video|clip)/.test(id) || u.pathname.replace(/\/$/, '') !== '/' + id || lists.length > 1 || (lists.length === 1 && !VK_LIST.test(lists[0]))) return null;
  } else if (raw.kind === 'photo' ? !VK_PHOTO_HOST.test(host) : !(VK_VIDEO_HOST.test(host) && VK_VIDEO_FILE.test(u.pathname))) return null;
  if (expect) {
    const ownerId = typeof raw.ownerId === 'string' && VK_OWNER_ID.test(raw.ownerId) ? raw.ownerId : '';
    const index = Number.isInteger(raw.index) ? raw.index : -1, count = Number.isInteger(raw.count) ? raw.count : -1, sig = typeof raw.sig === 'string' && /^[a-f0-9]{8}$/.test(raw.sig) ? raw.sig : '';
    if (!id || !ownerId || ownerId !== expect.ownerId || count !== expect.count || index !== expect.index || sig !== expect.sig) return null;
  }
  const postUrl = raw.postUrl ? FeedbackLib.safePostUrl(raw.postUrl) : '';
  if (raw.postUrl && (raw.kind !== 'photo' || !/^https:\/\/(?:vk\.ru|vk\.com)\/wall-?\d{1,12}_\d{1,12}$/.test(postUrl))) return null;
  return { kind: raw.kind, url, id, author:FeedbackLib.safeAuthor('vk',raw.author), ...(postUrl ? { postUrl } : {}) };
}

// The failure code a refused answer is recorded with: an attachment whose source the page does not declare as a direct file is an unsupported source, anything else no media
const vkInlineRefusalCode = (answer) => (answer && answer.ok === false && answer.reason === 'UNSUPPORTED_SOURCE' ? 'UNSUPPORTED_SOURCE' : 'NO_MEDIA');
const vkInlineWhy = (answer) => inlineWhy(answer, VK_INLINE_REASONS);

// VK answers the extension-origin request with code "8" even when the same page request succeeds (native VK06 comparison).
// This function runs only in the already-proven top document; no MAIN-world bridge or page-global player state is used.
async function fetchVkVideoMetadataInDocument(pageUrl, videoId, list) {
  if (window !== window.top || location.href !== pageUrl || !/^https:\/\/(?:vk\.ru|vk\.com|vkvideo\.ru)\//.test(location.href) ||
      !/^-?\d{1,12}_\d{1,12}$/.test(videoId) || (list !== null && (typeof list !== 'string' || !/^[0-9a-f]{8,32}$/i.test(list)))) return { error: 'NO_MEDIA' };
  const controller = new AbortController(), deadline = setTimeout(() => controller.abort(), 8000), limit = 2 * 1024 * 1024;
  let response, reader;
  try {
    response = await fetch(new URL('/al_video.php?act=show', location.origin).href, {
      method: 'POST', credentials: 'include', redirect: 'error', signal: controller.signal,
      headers: { 'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8', 'X-Requested-With': 'XMLHttpRequest' },
      body: new URLSearchParams({ act: 'show', al: '1', autoplay: '0', video: videoId, ...(list ? { list } : {}) }).toString()
    });
    if (!response.ok || Number(response.headers.get('content-length')) > limit || typeof response.body?.getReader !== 'function') return { error: 'NETWORK_ERROR' };
    reader = response.body.getReader();
    const chunks = []; let size = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (controller.signal.aborted) return { error: 'NETWORK_ERROR' };
      if (done) break;
      size += value.byteLength;
      if (size > limit) return { error: 'NETWORK_ERROR' };
      chunks.push(value);
    }
    if (location.href !== pageUrl) return { error: 'NO_MEDIA' };
    const bytes = new Uint8Array(size); let offset = 0;
    for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
    return { data: JSON.parse(new TextDecoder().decode(bytes)) };
  } catch (_) { return { error: 'NETWORK_ERROR' }; }
  finally {
    clearTimeout(deadline); controller.abort();
    try { if (reader) await reader.cancel(); else if (response?.body) await response.body.cancel(); } catch (_) {}
  }
}

// The file VK's own clip menu Download hands out (shortVideo.getDownloadUrl through the page's initialized client; public vkvideo-web chunks 12303/96958/53053).
// Runs once in the admitted top document's MAIN world: the client and its auth stay in the page, only the address or a bounded error code comes back. No fallback to the
// playback file when VK refuses the download. The admitted clip's identity is its proven wrapper key (ownerId/videoId), not the address: an inline message's sender.url can
// keep the document's first address after the feed's in-page navigation, so the page is required to stay the same clip feed page during the call.
async function fetchVkClipDownloadInDocument(ownerId, videoId) {
  const pageUrl = location.href;
  if (window !== window.top || location.origin !== 'https://vkvideo.ru' || !/^\/clip-?\d{1,12}_\d{1,12}\/?$/.test(location.pathname) || !/^-?\d{1,12}$/.test(ownerId) || !/^\d{1,12}$/.test(videoId)) return { error: 'NO_MEDIA' };
  const vkApi = window.vkApi;
  if (!vkApi || typeof vkApi.api !== 'function') return { error: 'NO_CLIENT' };
  const controller = new AbortController(), deadline = setTimeout(() => controller.abort(), 8000);
  try {
    const res = await vkApi.api('shortVideo.getDownloadUrl', { owner_id: Number(ownerId), video_id: Number(videoId), quality: '1080p' }, { grouping: false }, { signal: controller.signal });
    if (location.href !== pageUrl) return { error: 'NO_MEDIA' };
    const url = res && typeof res.download_url === 'string' && res.download_url.length <= 4096 ? res.download_url : '';
    return url ? { url } : { error: 'NO_MEDIA' };
  } catch (e) {
    const code = Number(e && (e.error ? e.error.error_code : e.error_code));
    return { error: controller.signal.aborted ? 'TIMEOUT' : e && e.type === 'network_error' ? 'NETWORK_ERROR' : 'API_ERROR', code: Number.isInteger(code) && code >= 0 && code < 100000 ? code : -1 };
  } finally { clearTimeout(deadline); }
}

async function resolveVkClipDownload(media, cid, sender) {
  const [oid, vid] = media.id.slice('clip'.length).split('_');
  const t0 = Date.now(), refused = (reason, error, code) => { dbg('vk.clip', 'download', 'refused', reason, { apiCode: code, apiMs: Date.now() - t0 }, { cid }); return { error }; };
  if (!sender?.tab?.id || sender.frameId !== 0 || !sender.documentId || !isVkPageUrl(sender.url) || new URL(sender.url).hostname !== 'vkvideo.ru' || !chrome.scripting?.executeScript) return refused('DOCUMENT', 'NO_MEDIA');
  let result, timer;
  try {
    const replies = await Promise.race([
      chrome.scripting.executeScript({ target: { tabId: sender.tab.id, documentIds: [sender.documentId] }, world: 'MAIN', injectImmediately: true, func: fetchVkClipDownloadInDocument, args: [oid, vid] }),
      new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('TIMEOUT')), 10000); })
    ]);
    if (!Array.isArray(replies) || replies.length !== 1 || replies[0].frameId !== 0 || replies[0].documentId !== sender.documentId) return refused('DOCUMENT', 'NO_MEDIA');
    result = replies[0].result;
  } catch (_) { return refused('DOCUMENT', 'NO_MEDIA'); }
  finally { clearTimeout(timer); }
  if (!result || typeof result !== 'object') return refused('ANSWER', 'NO_MEDIA');
  // VK refusing the download (an API error: can_download, rights) is the clip's own answer, reported as an unsupported source
  if (result.error) return refused(result.error, { API_ERROR: 'UNSUPPORTED_SOURCE', TIMEOUT: 'NETWORK_TIMEOUT', NETWORK_ERROR: 'NETWORK_ERROR' }[result.error] || 'NO_MEDIA', Number.isInteger(result.code) ? result.code : undefined);
  const url = typeof result.url === 'string' ? result.url : '';
  let u;
  try { u = new URL(url); } catch (_) { return refused('SOURCE', 'UNSUPPORTED_SOURCE'); }
  if (url.length > 4096 || u.protocol !== 'https:' || u.username || u.password || u.port || !VK_VIDEO_HOST.test(u.hostname) || /\.(?:m3u8|mpd)\/?$/i.test(u.pathname)) return refused('SOURCE', 'UNSUPPORTED_SOURCE');
  dbg('vk.clip', 'download', 'ok', undefined, { apiMs: Date.now() - t0 }, { cid }); // how long the page's own Download API took: VK prepares the file during this call
  return { url };
}

// A linked video poster proves an ID, not file bytes; the selected player's own progressive declaration must match that ID.
async function resolveVkInlineVideo(media, cid, sender) {
  const [oid, vid] = media.id.slice('video'.length).split('_');
  const list = new URL(media.url).searchParams.get('list'); // validated by sanitizeVkInline
  const refused = (reason, error, details) => { dbg('vk.inline', 'metadata', 'refused', reason, { hasLink: !!list, ...details }, { cid }); return { error }; };
  if (!sender?.tab?.id || sender.frameId !== 0 || !sender.documentId || !isVkPageUrl(sender.url) || !chrome.scripting?.executeScript) return refused('DOCUMENT', 'NO_MEDIA');
  let result, timer;
  try {
    const replies = await Promise.race([
      chrome.scripting.executeScript({
        target: { tabId: sender.tab.id, documentIds: [sender.documentId] }, world: 'ISOLATED', injectImmediately: true,
        func: fetchVkVideoMetadataInDocument, args: [sender.url, `${oid}_${vid}`, list]
      }),
      new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('TIMEOUT')), 10000); })
    ]);
    if (!Array.isArray(replies) || replies.length !== 1 || replies[0].frameId !== 0 || replies[0].documentId !== sender.documentId) return refused('DOCUMENT', 'NO_MEDIA');
    result = replies[0].result;
  } catch (_) { return refused('DOCUMENT', 'NO_MEDIA'); }
  finally { clearTimeout(timer); }
  if (result?.error) return refused('DOCUMENT_FETCH', result.error === 'NO_MEDIA' ? 'NO_MEDIA' : 'NETWORK_ERROR');
  const data = result?.data;
  if (!data || typeof data !== 'object') return refused('FETCH', 'NETWORK_ERROR');
  const payloadCode = data.payload?.[0], payloadType = typeof payloadCode;
  const view = payloadCode === 0 ? data.payload?.[1]?.[4] : null;
  const params = view?.player?.params;
  if (!Array.isArray(params) || !params.length) return refused('PLAYER_PARAMS', 'UNSUPPORTED_SOURCE', { count: (payloadType === 'number' || payloadType === 'string') && /^[0-9]{1,2}$/.test(payloadCode) ? Number(payloadCode) : -1, type: payloadType });
  if (params.length > 8 || String(view.mvData?.oid) !== oid || String(view.mvData?.vid) !== vid) return refused('IDENTITY', 'NO_MEDIA');
  const matching = params.filter(p => p && String(p.oid) === oid && String(p.vid) === vid);
  if (matching.length !== 1) return refused('IDENTITY', 'NO_MEDIA');
  const p = matching[0];
  if (view.mvData.is_live || p.is_live || p.live || p.drm || p.is_drm || p.drm_enabled) return refused('SOURCE', 'UNSUPPORTED_SOURCE');
  const files = Object.entries(p).filter(([key, url]) => /^url(?:144|240|360|480|720|1080|1440|2160|4320)$/.test(key) && typeof url === 'string' && url.length > 0)
    .sort((a, b) => Number(b[0].slice(3)) - Number(a[0].slice(3)));
  const url = files[0]?.[1];
  if (!url) return refused('NO_PROGRESSIVE', 'UNSUPPORTED_SOURCE', { count: 0 });
  try {
    const u = new URL(url);
    if (url.length > 4096 || u.protocol !== 'https:' || u.username || u.password || u.port || !VK_VIDEO_HOST.test(u.hostname) || /\.(?:m3u8|mpd)\/?$/i.test(u.pathname)) return refused('SOURCE', 'UNSUPPORTED_SOURCE');
  } catch (_) { return refused('SOURCE', 'UNSUPPORTED_SOURCE'); }
  dbg('vk.inline', 'metadata', 'ok', undefined, { hasLink: !!list, mp4: files.length }, { cid });
  return { url };
}

// One proven item through the shared save-image-item pipeline (a photo as an image, a direct file as a video), unless the same address is already running (a repeated or overlapping
// Save this / Save all saves it once; the batch slot of the repeat is settled as skipped).
async function vkInlineRun(tab, sender, media, cid, slot) {
  const key = `${inlineTargetKey(media)}:${tab.id}:${sender.frameId}:${media.url}`;
  if (vkInlineBusy.has(key)) { dbg('vk.inline', 'run', 'skipped', 'BUSY', null, { cid, tab: tab.id, frame: sender.frameId }); return false; }
  vkInlineBusy.add(key);
  let resolvedKey = null, clipPlan = null;
  try {
    if (slot && await batchStopped(slot)) return true;
    if (media.kind === 'video-page' && media.id.startsWith('clip')) {
      const source = await resolveVkClipDownload(media, cid, sender);
      if (slot && await batchStopped(slot)) return true;
      if (!source.url) { if(inlineDestinations.get(media)?.kind!=='posting')await inlineRefuse(sender, cid, slot, source.error); return true; }
      // No probe: that host refuses a request that follows an aborted one (worker/pipeline.js vkClipStagedPlans). Nothing is marked verified.
      clipPlan = createCandidateGroup({ id: `vk_${media.id}`, source: 'vk_clip_download', provider: 'vk', tier: 'original', score: 100, validationMode: 'deferred',
        transport: 'direct', variants: [{ url: source.url, expectedExtension: '.mp4' }], metadata: { verified: false, contentType: 'video/mp4', mediaType: 'video', clipPage: `https://vkvideo.ru/${media.id}` } });
      vkClipStagedPlans.add(clipPlan);
      const resolvedMedia = { ...media, kind: 'video', url: source.url };
      inheritInlineDestination(resolvedMedia,media);media=resolvedMedia;
    } else if (media.kind === 'video-page') {
      const source = await resolveVkInlineVideo(media, cid, sender);
      if (slot && await batchStopped(slot)) return true;
      if (!source.url) { if(inlineDestinations.get(media)?.kind!=='posting')await inlineRefuse(sender, cid, slot, source.error); return true; }
      const probe = await verifyMp4ContainerBytes(source.url, sender.url);
      if (slot && await batchStopped(slot)) return true;
      if (!probe.ok) {
        const code = probe.error === 'TIMEOUT' ? 'NETWORK_TIMEOUT' : (probe.error === 'NETWORK_ERROR' || probe.status ? 'NETWORK_ERROR' : 'INVALID_MEDIA');
        if(inlineDestinations.get(media)?.kind!=='posting')await inlineRefuse(sender, cid, slot, code); return true;
      }
      resolvedKey = `${inlineTargetKey(media)}:${tab.id}:${sender.frameId}:${source.url}`;
      if (vkInlineBusy.has(resolvedKey)) { resolvedKey = null; return false; }
      vkInlineBusy.add(resolvedKey);
      const resolvedMedia = { ...media, kind: 'video', url: source.url };
      inheritInlineDestination(resolvedMedia,media);media=resolvedMedia;
    }
    dbg('vk.inline', 'run', 'start', undefined, () => ({ kind: media.kind, host: media.url }), { cid, tab: tab.id, frame: sender.frameId });
    const info = { menuItemId: 'save-image-item', srcUrl: media.url, pageUrl: clipPlan ? clipPlan.metadata.clipPage : sender.url, ...(media.postUrl ? { linkUrl: media.postUrl } : {}), frameId: sender.frameId, formatDocumentId:sender.documentId, formatFrameId:sender.frameId, mediaType: media.kind === 'video' ? 'video' : 'image', dbgCid: cid, batchSlot: slot, selectedAuthor:media.author, vkClipPlan: clipPlan };
    inheritInlineDestination(info,media);
    inlineRoutes.set(info, 'vk');
    await onContextMenuClicked(info, tab);
    return true;
  } finally {
    vkInlineBusy.delete(key);
    if (resolvedKey) vkInlineBusy.delete(resolvedKey);
  }
}

// VK-VIDEO-02: the browser menu on a VK video (a blob/MSE player, a poster in a /video link, a layer over the player, a page click). The top document names the video its latest real
// gesture selected (VK_MENU_VIDEO: the VK-local trusted capture is bound to the shared gesture/document and the browser's source/link claims) and that video then runs exactly as an inline Download of it
// (vkInlineRun: its own declared file, byte-verified, the posting account). A photo, a direct file or a click that is no video stays on the ordinary path. true = handled here.
const VK_VIDEO_LINK = /^\/video-?\d{1,12}_\d{1,12}\/?$/;
async function vkMenuVideo(info, tab) {
  if (inlineRoutes.has(info) || postMediaItemInfos.has(info) || !tab?.id || (info.frameId || 0) !== 0 || !isVkPageUrl(info.pageUrl || tab.url)) return false;
  dbg('vk.menu', 'entry', 'info', undefined, { route: 'vk08', kind: info.mediaType, hasSrc: Boolean(info.srcUrl), hasLink: Boolean(info.linkUrl) }, { cid: info.dbgCid, tab: tab.id });
  const src = (info.srcUrl || '').trim(), link = (info.linkUrl || '').trim(), linkPath = isVkPageUrl(link) ? new URL(link).pathname : '';
  if (!(src.startsWith('blob:') || info.mediaType === 'video' || VK_VIDEO_LINK.test(linkPath) || (!src && !link))) return false;
  // a clip plays a direct file too, but its save is VK's own Download for that clip (the page's wrapper key), never the playback file
  const page = new URL(info.pageUrl || tab.url);
  if (src && isDirectVideoUrl(src) && !(page.hostname === 'vkvideo.ru' && /^\/clip-?\d{1,12}_\d{1,12}\/?$/.test(page.pathname))) return false;
  const click = vkMenuGesture, cid = info.dbgCid;
  const sender = { frameId: 0, documentId: click?.documentId || '', url: info.pageUrl || tab.url, tab };
  const fresh = click && Date.now() - click.at >= 0 && Date.now() - click.at < 30000;
  const pinned = fresh && click.selected && click.tabId === tab.id && click.frameId === 0 && sender.documentId && gestureStamp(click.startAt) !== null;
  if (!pinned) {
    dbg('vk.menu', 'gesture', 'refused', 'NO_GESTURE', { gate: !click ? 'MISSING' : !fresh ? 'EXPIRED' : !click.selected ? 'NOT_SELECTED' : click.tabId !== tab.id ? 'TAB' : click.frameId !== 0 ? 'FRAME' : !sender.documentId ? 'DOCUMENT' : 'STAMP' }, { cid, tab: tab.id });
    if (!src && !link) return false;
    await inlineRefuse(sender, cid, undefined, 'NO_MEDIA'); return true;
  }
  const answer = await inlineAsk(tab, sender, { action: 'VK_MENU_VIDEO', gestureAt: click.startAt, pageUrl: sender.url, srcUrl: src, linkUrl: link });
  if (answer?.ok === false && answer.reason === 'NOT_VIDEO') return false;
  if (!answer || vkMenuGesture !== click) { dbg('vk.menu', 'proof', 'refused', !answer ? 'NO_REPLY' : 'CHANGED_GESTURE', null, { cid, tab: tab.id }); await inlineRefuse(sender, cid, undefined, 'NO_MEDIA'); return true; }
  const media = answer.ok === true ? sanitizeVkInline(answer.media, null) : null;
  dbg('vk.menu', 'owner', media && media.kind === 'video-page' ? 'ok' : 'refused', media ? undefined : dbgCode(vkInlineWhy(answer)), null, { cid, tab: tab.id });
  if (!media || media.kind !== 'video-page') { await inlineRefuse(sender, cid, undefined, vkInlineRefusalCode(answer)); return true; }
  inheritInlineDestination(media,info);
  await vkInlineRun(tab, sender, media, cid);
  return true;
}

function handleVkInlineSave(message, sender) {
  return runInlineSingle({ scope: 'vk.inline', phase: 'save', senderOk: vkInlineSenderOk, ask: { action: 'VK_INLINE_OWNER', token: message.token }, sanitize: (raw) => sanitizeVkInline(raw, null), why: vkInlineWhy,
    ownerDetail: (media) => ({ kind: media.kind }), warn: () => ['[MediaLatch] Inline VK Save refused: the selected media was not proven again'], refusalCode: vkInlineRefusalCode,
    run: (tab, sn, media, cid) => vkInlineRun(tab, sn, media, cid) }, message, sender);
}

// "Save all (N)": the document proves the whole list first (count, post, every item), then each item is proven AGAIN right before it runs; an attachment without a declared direct file is a
// failed item of that list, never omitted and never saved as its poster.
async function handleVkInlineSaveAll(message, sender) {
  const cid = dbgCidOf(message);
  if (!vkInlineSenderOk(message, sender)) { dbg('vk.inline', 'batch', 'refused', 'SENDER_REJECTED', null, { cid, tab: sender && sender.tab && sender.tab.id }); return false; }
  const tab = sender.tab;
  const open = await inlineAsk(tab, sender, { action: 'VK_INLINE_BATCH', token: message.token });
  const count = open && open.ok === true && Number.isInteger(open.count) ? open.count : 0;
  const ownerId = open && typeof open.ownerId === 'string' && VK_OWNER_ID.test(open.ownerId) ? open.ownerId : '';
  const sig = open && typeof open.sig === 'string' && /^[a-f0-9]{8}$/.test(open.sig) ? open.sig : '';
  const listed = count >= INLINE_BATCH_MIN && count <= INLINE_BATCH_MAX && Boolean(ownerId) && Boolean(sig);
  dbg('vk.inline', 'batch', listed ? 'start' : 'refused', listed ? undefined : dbgCode(vkInlineWhy(open)), { count }, { cid, tab: tab.id, frame: sender.frameId });
  if (!listed) {
    console.warn('[MediaLatch] Inline VK Save all refused: the list of media was not proven');
    if(message.saveTarget!=='draft' && !message.inlineStatusOnly)await inlineRefuse(sender, cid);
    return;
  }
  return runInlineBatch({ scope: 'vk.inline', label: 'VK', site: 'vk', tab, sender, cid, count, message, key: `${tab.id}:${sender.frameId}:all:${ownerId}:${sig}`, busy: vkInlineBusy,
    item: (index) => ({ action: 'VK_INLINE_OWNER_ITEM', token: message.token, index }), sanitize: (raw, index) => sanitizeVkInline(raw, { ownerId, count, sig, index }), itemReasons: new Set(['STALE_ITEM', 'UNSUPPORTED_SOURCE']),
    why: vkInlineWhy, code: vkInlineRefusalCode, dedupe: (media) => media.url, run: vkInlineRun });
}

// UX-11-RD: the inline Save control over Reddit media ("Save this", and "Save all (N)" for a proven complete gallery). Same shape as the
// X entry above, own message set (REDDIT_INLINE_*), own validation: the content script sends only a one-shot token; this handler
// validates the sender (the extension's own content script, a Reddit page, the active tab, a frame), asks the same frame and document
// to prove the owner again, re-validates the descriptor that comes back, and runs the existing save-image-item pipeline of
// onContextMenuClicked, so resolution, verification, native GIF, confirmed Reddit animation conversion, RedGIFs-as-video, folders,
// Folder routing, the download lifecycle and feedback are shared with the menu. The only thing the inline entry skips is the gesture-captured
// owner gate and the cursor query: the fresh proof replaces them, and a stale context-menu capture must never decide an inline click.
// Contract: docs/changes/2026-10-04-ux11-rd-backend.md.
const REDGIFS_INLINE_MAX_ACTIVE = 4;
// An inline embed save whose proven frame document no longer answers looks the frame up again at most this many times, after a short pause each
const REDGIFS_EMBED_RETRIES = 2;
let REDGIFS_EMBED_RETRY_MS = 250;
let redgifsInlineActive = 0;
const redditInlineBusy = new Set();
const REDDIT_INLINE_OWNER_ID = /^t3_[a-z0-9]{1,12}$/;

function isRedditPageUrl(url) {
  try {
    const p = new URL(url);
    return p.protocol === 'https:' && isRedditDomain(p.hostname);
  } catch (_) {
    return false;
  }
}

// The embed document address of a RedGIFs clip: https, the RedGIFs host itself (or www), exactly /ifr/<id>. Returns the lowercase clip id, else ''.
// `loose` ignores a query or fragment (the address of a live frame); the address a document hands over carries neither.
function redGifsEmbedClipOf(url, { loose = false } = {}) {
  try {
    const p = new URL(url);
    if (p.protocol !== 'https:' || p.username || p.password || p.port) return '';
    const host = p.hostname.toLowerCase();
    if (host !== 'redgifs.com' && host !== 'www.redgifs.com') return '';
    if (!loose && (p.search || p.hash)) return '';
    const m = p.pathname.match(/^\/ifr\/([A-Za-z0-9_-]{3,64})\/?$/);
    return m ? m[1].toLowerCase() : '';
  } catch (_) {
    return '';
  }
}

// The one frame of the tab that shows this clip's embed document and is a direct child of the proven (top) document: the post's embed is
// cross-origin, so the document cannot name its frame. The extension asks every frame only for its address and whether it sits directly
// under the top document. Exactly one match, with its document id, else null (none, ambiguous, nested deeper, a navigation in between).
async function redditInlineFindRedGifsFrame(tabId, sender, clip) {
  if (!clip || sender.frameId !== 0 || !chrome.scripting?.executeScript) return null;
  let results = null;
  try {
    results = await chrome.scripting.executeScript({
      target: { tabId, allFrames: true },
      // Only addresses are read; an unrelated loading feed frame must not delay this probe.
      injectImmediately: true,
      func: () => ({ href: location.href, child: window !== window.top && window.parent === window.top })
    });
  } catch (_) {
    return null;
  }
  const hits = (Array.isArray(results) ? results : []).filter((r) => r && Number.isInteger(r.frameId) && r.frameId > 0 &&
    r.result && r.result.child === true && typeof r.result.href === 'string' && redGifsEmbedClipOf(r.result.href, { loose: true }) === clip);
  if (hits.length !== 1) return null;
  const documentId = typeof hits[0].documentId === 'string' ? hits[0].documentId : '';
  return { frameId: hits[0].frameId, documentId };
}

// A direct media address on a Reddit media host, or a direct RedGIFs asset for a video. Never blob:, data:, a manifest or a page.
function redditInlineUrlOk(url, kind) {
  const v = validateRedditCandidateUrl(url);
  if (v.valid) {
    try {
      const p = new URL(url);
      const host = p.hostname.toLowerCase();
      if (host === 'redd.it' || host.endsWith('.redd.it')) return true;
      // the reddit.com media wrapper, only when the address it wraps is itself a Reddit media host
      if (p.pathname === '/media' && p.searchParams.has('url')) {
        const inner = new URL(p.searchParams.get('url'));
        return inner.protocol === 'https:' && (inner.hostname === 'redd.it' || inner.hostname.endsWith('.redd.it'));
      }
    } catch (_) {}
    return false;
  }
  return kind === 'video' && Boolean(validateRedGifsCandidateUrl(url).valid);
}

// What the document proved, reduced to the fields the pipeline may use. `expect` (batch items) binds the item to the batch the
// document opened: same owner, same count, the same structure signature, the asked index. Anything else in the answer is ignored.
function sanitizeRedditInlineMedia(raw, expect) {
  if (!raw || typeof raw !== 'object') return null;
  const kind = raw.kind;
  if (kind !== 'image' && kind !== 'video') return null;
  const url = typeof raw.url === 'string' && raw.url.length <= 2048 ? raw.url : '';
  // a RedGIFs embed (RD-10): the document proved the clip its post declares; the address is only the strict embed address of that clip
  // (never part of a batch) and the frame is found and proven again by the background
  const embedClip = raw.redgifsEmbed === true && kind === 'video' && !expect ? redGifsEmbedClipOf(url) : '';
  // an HLS-only post video (REDDIT-HLS-01): only the canonical master address of a video, only for a single save; manifests stay forbidden to the direct-file check
  const redditHls = raw.redditHls === true && kind === 'video' && !expect;
  if (!url || (raw.redgifsEmbed === true ? !embedClip : (redditHls ? !redditHlsMasterUrl(url) : !redditInlineUrlOk(url, kind)))) return null;
  const ownerId = typeof raw.ownerId === 'string' && REDDIT_INLINE_OWNER_ID.test(raw.ownerId) ? raw.ownerId : '';
  if (!ownerId) return null;
  let postUrl = null;
  if (raw.postUrl !== undefined && raw.postUrl !== null && raw.postUrl !== '') {
    const permalink = typeof raw.postUrl === 'string' && raw.postUrl.length <= 2048 && isRedditPageUrl(raw.postUrl) ? raw.postUrl : '';
    const m = permalink ? new URL(permalink).pathname.match(/\/comments\/([a-z0-9]{1,12})(?:\/|$)/i) : null;
    if (!m || `t3_${m[1].toLowerCase()}` !== ownerId) return null;
    postUrl = permalink;
  }
  let index = null;
  let count = null;
  let sig = null;
  if (expect) {
    index = Number.isInteger(raw.index) ? raw.index : -1;
    count = Number.isInteger(raw.count) ? raw.count : -1;
    sig = typeof raw.sig === 'string' && /^[a-f0-9]{8}$/.test(raw.sig) ? raw.sig : '';
    if (ownerId !== expect.ownerId || count !== expect.count || index !== expect.index || sig !== expect.sig) return null;
  }
  // the post's author, proven by the document with this descriptor (author folders); a username or nothing
  const author = typeof raw.author === 'string' && /^[A-Za-z0-9_-]{3,20}$/.test(raw.author) ? raw.author : '';
  const redditGif=raw.redditGif===true && kind==='video' && !redditHls && !embedClip && validateRedditCandidateUrl(url).valid;
  return { kind, url, ownerId, postUrl, blobPlayer: raw.blobPlayer === true, index, count, sig, redgifsEmbedClip: embedClip, redditHls, redditGif, author, authorUserId: FeedbackLib.safeAuthorId('reddit',raw.authorUserId) };
}

// Why a proof was refused, for the log only: one of a fixed set of codes, never page data. The generic "owner not proven" wording hid whether the
// document refused (and why) or answered a descriptor the background rejected.
const REDDIT_INLINE_REASONS = new Set(['NO_TOKEN', 'USED', 'STALE_OWNER', 'STALE_LIST', 'STALE_ITEM', 'UNRESOLVED_BLOB', 'UNSUPPORTED_STREAM', 'NO_MEDIA']);
// The failure code a refused answer is recorded with: a positively identified stream that cannot be saved is an unsupported source, an ordinary blob stays unresolved
const redditInlineRefusalCode = (answer) => (answer && answer.ok === false
  ? (answer.reason === 'UNRESOLVED_BLOB' ? 'UNRESOLVED_BLOB_MEDIA' : (answer.reason === 'UNSUPPORTED_STREAM' ? 'UNSUPPORTED_SOURCE' : 'NO_MEDIA'))
  : 'NO_MEDIA');
function redditInlineWhy(answer) {
  return inlineWhy(answer, REDDIT_INLINE_REASONS);
}

// The extension's own content script, a Reddit page, the active tab, a well-formed one-shot token. Nothing else in the message is read.
const redditInlineSenderOk = (message, sender) => inlineSenderOk(message, sender, isRedditPageUrl);

// One proven descriptor through the shared save-image-item pipeline, unless the same asset is already running.
async function redditInlineRun(tab, sender, media, cid, slot) {
  const embed = media.redgifsEmbedClip || '';
  const key = inlineDedupe(media,`${tab.id}:${sender.frameId}:${embed ? `${media.ownerId}:` : ''}${media.url}`);
  if (redditInlineBusy.has(key)) { dbg('reddit.inline', 'run', 'skipped', 'BUSY', null, { cid, tab: tab.id }); return false; }
  redditInlineBusy.add(key);
  try {
    dbg('reddit.inline', 'run', 'start', undefined, () => ({ kind: media.kind, host: media.url, ownerId: media.ownerId, clipId: embed || undefined, hls: media.redditHls, blob: media.blobPlayer, index: media.index }), { cid, tab: tab.id, frame: sender.frameId });
    // `kind` is only the menu's mediaType hint: the shared pipeline recognises an animation (.gif with format=mp4), a direct video and a native .gif from the address itself
    const info = { menuItemId: 'save-image-item', srcUrl: media.url, pageUrl: sender.url, frameId: sender.frameId, formatDocumentId:sender.documentId, formatFrameId:sender.frameId, mediaType: media.kind, redditInlineMedia: media, dbgCid: cid, batchSlot: slot };
    if (embed) {
      // RD-10: the click runs in the frame of the proven clip, pinned to the document found now, through the same resolver as the context menu
      const frame = await redditInlineFindRedGifsFrame(tab.id, sender, embed);
      dbg('reddit.inline', 'frame', frame ? 'ok' : 'refused', frame ? undefined : 'NO_SINGLE_EMBED_FRAME', () => ({ clipId: embed, frame: frame ? frame.frameId : undefined }), { cid, tab: tab.id });
      if (!frame) {
        console.warn('[MediaLatch] Inline Reddit Save refused: no single frame shows the embedded RedGIFs clip');
        await inlineRefuse(sender, cid, slot, 'UNRESOLVED_BLOB_MEDIA');
        return false;
      }
      info.frameId = frame.frameId;
      info.redditInlineRedGifs = { clipKey: embed, documentId: frame.documentId };
    }
    inheritInlineDestination(info,media);
    inlineRoutes.set(info, 'reddit');
    await onContextMenuClicked(info, tab);
    return true;
  } finally {
    redditInlineBusy.delete(key);
  }
}

function handleRedditInlineSave(message, sender) {
  return runInlineSingle({ scope: 'reddit.inline', phase: 'save', senderOk: redditInlineSenderOk, ask: { action: 'REDDIT_INLINE_OWNER', token: message.token }, sanitize: (raw) => sanitizeRedditInlineMedia(raw, null),
    why: redditInlineWhy, refusalCode: redditInlineRefusalCode, warn: (answer) => ['[MediaLatch] Inline Reddit Save refused:', redditInlineWhy(answer)], run: redditInlineRun }, message, sender);
}

// "Save all (N)": the document proves the whole list first (count, owner, every item), then each item is proven AGAIN right before it
// runs, bound to the batch (same owner, same count, the same structure signature, the asked index). A post that is removed, recycled or navigated away during the
// batch never redirects work to another post. At most two items run at once; a failed or refused item never touches the others;
// every refused or unprocessed item is a failed operation, so nothing is silently dropped. A repeated asset is saved once.
async function handleRedditInlineSaveAll(message, sender) {
  const cid = dbgCidOf(message);
  if (!redditInlineSenderOk(message, sender)) { dbg('reddit.inline', 'batch', 'refused', 'SENDER_REJECTED', null, { cid, tab: sender && sender.tab && sender.tab.id }); return false; }
  const tab = sender.tab;
  const open = await inlineAsk(tab, sender, { action: 'REDDIT_INLINE_BATCH', token: message.token });
  const count = open && open.ok === true && Number.isInteger(open.count) ? open.count : 0;
  const ownerId = open && typeof open.ownerId === 'string' && REDDIT_INLINE_OWNER_ID.test(open.ownerId) ? open.ownerId : '';
  const sig = open && typeof open.sig === 'string' && /^[a-f0-9]{8}$/.test(open.sig) ? open.sig : '';
  const batchOk = !(count < INLINE_BATCH_MIN || count > INLINE_BATCH_MAX || !ownerId || !sig);
  dbg('reddit.inline', 'batch', batchOk ? 'start' : 'refused', batchOk ? undefined : dbgCode(redditInlineWhy(open)), { count, ownerId: ownerId || undefined }, { cid, tab: tab.id, frame: sender.frameId });
  if (!batchOk) {
    console.warn('[MediaLatch] Inline Reddit Save all refused:', redditInlineWhy(open));
    if(message.saveTarget!=='draft' && !message.inlineStatusOnly)await inlineRefuse(sender, cid);
    return;
  }
  return runInlineBatch({ scope: 'reddit.inline', label: 'Reddit', site: 'reddit', tab, sender, cid, count, message, key: `${tab.id}:${sender.frameId}:all:${ownerId}:${sig}`, busy: redditInlineBusy,
    item: (index) => ({ action: 'REDDIT_INLINE_OWNER_ITEM', token: message.token, index }), sanitize: (raw, index) => sanitizeRedditInlineMedia(raw, { ownerId, count, index, sig }),
    itemReasons: new Set(['STALE_ITEM', 'UNRESOLVED_BLOB', 'UNSUPPORTED_STREAM']), why: redditInlineWhy, code: redditInlineRefusalCode, dedupe: (media) => media.url, run: redditInlineRun });
}

// REDGIFS-INLINE-01: the inline Save control of the provider's own site. The content script sends only a one-shot token. The sender must be the
// extension's own content script in the TOP document of www.redgifs.com (never an embed or another site), the active tab, with a document id; the
// token travels back to that frame and document (RESOLVE_FRAME_MEDIA), which resolves the exact player it issued it for, so the context-menu capture
// is never read. The rest is the shared menu pipeline (resolution, verification, folders, download, feedback).
// the provider's own watch pages (never its /ifr/ embed player), and the player key the click named
const isRedgifsWatchUrl = (url) => { try { const u = new URL(url); return u.protocol === 'https:' && u.hostname === 'www.redgifs.com' && !/^\/ifr\//i.test(u.pathname); } catch (_) { return false; } };
const redgifsInlineSenderOk = (message, sender) => inlineSenderOk(message, sender, isRedgifsWatchUrl, { top: true, doc: true }) && typeof message.player === 'string' && /^[a-f0-9]{16}$/.test(message.player);

async function handleRedgifsInlineSave(message, sender) {
  const cid = dbgCidOf(message);
  if (!redgifsInlineSenderOk(message, sender)) { dbg('redgifs.inline', 'save', 'refused', 'SENDER_REJECTED', null, { cid, tab: sender && sender.tab && sender.tab.id }); return false; }
  dbg('redgifs.inline', 'save', 'start', undefined, null, { cid, tab: sender.tab.id, frame: sender.frameId });
  // concurrent duplicates of one player: the shared pipeline's in-flight key (document and player key, see onContextMenuClicked) suppresses a second save
  const info = {
    menuItemId: 'save-image-item',
    pageUrl: sender.url,
    frameUrl: sender.url,
    frameId: sender.frameId,
    mediaType: 'video',
    redgifsInline: { token: message.token, documentId: sender.documentId, player: message.player },
    dbgCid: cid
  };
  let request=null;
  if(!message.saveTarget || message.saveTarget==='local'){
    const proof=await inlineAsk(sender.tab,sender,{action:'REDGIFS_INLINE_PROOF',token:message.token});
    if(proof?.ok!==true || typeof proof.capture!=='string' || !proof.capture || proof.capture.length>32768){
      if(message.inlineStatusOnly)return {inlineStatus:{state:'unknown'}};
      await inlineRefuse(sender,cid);
      return;
    }
    request=await prepareInlineFeedback('redgifs.inline',{kind:'video',capture:proof.capture},message);
    if(message.inlineStatusOnly)return {inlineStatus:await inlineFeedbackStatus(request)};
    if(request)inlineRequests.set(info,request);
  }
  // at most a few saves resolve at once; one more is a visible failure, never a silent drop
  if (redgifsInlineActive >= REDGIFS_INLINE_MAX_ACTIVE) {
    if(request)request.done=true;
    dbg('redgifs.inline', 'save', 'refused', 'RATE_LIMIT', { n: redgifsInlineActive }, { cid, tab: sender.tab.id });
    const op = await fbBegin({ pageUrl: sender.url || '', sourceUrl: '', site: fbSiteOf(sender.url, ''), cid }, sender.tab);
    await fbFail(op, { stage: 'resolve', code: 'RATE_LIMIT' });
    await fbBadgeReporter(op)('ERR', '#ef4444');
    return;
  }
  redgifsInlineActive++;
  try {
    let capture;
    if(message.saveTarget==='draft'){
      const proof=await inlineAsk(sender.tab,sender,{action:'REDGIFS_INLINE_PROOF',token:message.token});
      if(proof?.ok!==true || typeof proof.capture!=='string' || !proof.capture || proof.capture.length>32768){dbg('redgifs.inline','save','refused','INLINE_TARGET_REFUSED',null,{cid,tab:sender.tab.id,frame:sender.frameId});return false;}
      capture=postingProofKey('redgifs.inline',{document:sender.documentId,selection:proof.capture});
    }
    const attribution=await inlineAsk(sender.tab,sender,{action:'REDGIFS_INLINE_AUTHOR',token:message.token});
    info.selectedAuthor=FeedbackLib.safeAuthor('redgifs',attribution?.author);
    const destination=await captureInlineDestination(message,capture);
    if(destination?.reused)return;
    inlineDestinations.set(info,destination);
    inlineRoutes.set(info, 'redgifs');
    await onContextMenuClicked(info, sender.tab);
  } finally {
    redgifsInlineActive--;
    if(request)request.done=true;
  }
  return {inlineStatus:await inlineFeedbackStatus(request)};
}

const isEshuushuuPageUrl=url=>{try{const u=new URL(url);return u.protocol==='https:' && !u.username && !u.password && !u.port && ['e-shuushuu.net','www.e-shuushuu.net'].includes(u.hostname);}catch(_){return false;}};
const isPinterestPageUrl=url=>Boolean(globalThis.MediaLatchPinterest?.page(url));
const genericInlineSenderOk=(message,sender)=>inlineSenderOk(message,sender,page=>{
  try{const u=new URL(page);return u.protocol==='https:' && (globalThis.MediaLatchBooruInline?.family(u.hostname)||MediaLatchSites.GENERIC_INLINE_DOMAINS.some(domain=>u.hostname===domain || u.hostname.endsWith('.'+domain)));}catch(_){return false;}
},{top:true,doc:true});
async function runGenericInline(tab,sender,media,cid,slot) {
  const info={menuItemId:'save-image-item',pageUrl:media.postUrl,frameUrl:media.postUrl,frameId:sender.frameId,srcUrl:media.src,linkUrl:media.postLink || media.meta.anchorHref,mediaType:media.kind,dbgCid:cid,batchSlot:slot,genericInline:{documentId:sender.documentId,meta:media.meta}};
  if(media.booru&&inlineDestinations.get(media)?.kind==='posting'){
    info.postMediaPlan=await booruOriginalDraftPlan(media,sender);
    postMediaItemInfos.add(info);
  }
  inheritInlineDestination(info,media);inlineRoutes.set(info,'generic');await onContextMenuClicked(info,tab);return true;
}
function handleGenericInlineSave(message,sender) {
  return runInlineSingle({scope:'generic.inline',phase:'save',senderOk:genericInlineSenderOk,ask:{action:'GENERIC_INLINE_OWNER',token:message.token},
    async sanitize(raw){const media=await sanitizeGenericInline(raw,sender);if(media&&message.saveTarget==='draft')media.booru=booruInlinePosting(raw.booru,media);return media?.booru===null?null:media;},
    why:inlineWhy,warn:()=>['[MediaLatch] Selected media changed'],run:runGenericInline},message,sender);
}
const genericInlineBusy=new Set();
async function handleGenericInlineSaveAll(message,sender) {
  if(!genericInlineSenderOk(message,sender))return false;
  const open=await inlineAsk(sender.tab,sender,{action:'GENERIC_INLINE_BATCH',token:message.token});
  if(!open?.ok || !Number.isInteger(open.count) || open.count<2 || open.count>INLINE_BATCH_MAX || !/^[a-f0-9]{8}$/.test(open.ownerId || '') || open.sig!==open.ownerId)return false;
  const host=new URL(sender.url).hostname;
  const site=MediaLatchSites.GENERIC_INLINE_DOMAINS.find(domain=>host===domain || host.endsWith('.'+domain));
  return runInlineBatch({scope:'generic.inline',label:'Media',site,tab:sender.tab,sender,cid:dbgCidOf(message),message,count:open.count,
    key:sender.tab.id+':'+sender.documentId+':'+open.ownerId,busy:genericInlineBusy,item:index=>({action:'GENERIC_INLINE_ITEM',token:message.token,index}),
    sanitize:raw=>sanitizeGenericInline(raw,sender),itemReasons:new Set(),why:inlineWhy,run:runGenericInline});
}
function handlePinterestInlineSave(message,sender) {
  return runInlineSingle({scope:'pinterest.inline',phase:'save',senderOk:(m,s)=>inlineSenderOk(m,s,isPinterestPageUrl,{top:true,doc:true}),ask:{action:'PINTEREST_INLINE_OWNER',token:message.token},
    sanitize:raw=>MediaLatchPinterest.descriptor(raw),why:inlineWhy,warn:()=>['[MediaLatch] Inline Pinterest save refused: selected pin changed'],
    run:async(tab,s,media,cid)=>{
      const info={menuItemId:'save-image-item',pageUrl:s.url,frameUrl:s.url,frameId:s.frameId,mediaType:media.kind,srcUrl:media.src,pinterestInline:{documentId:s.documentId,media},dbgCid:cid};
      inheritInlineDestination(info,media);inlineRoutes.set(info,'pinterest');await onContextMenuClicked(info,tab);
    }
  },message,sender);
}
function handleEshuushuuInlineSave(message,sender) {
  return runInlineSingle({scope:'eshuushuu.inline',phase:'save',senderOk:(m,s)=>inlineSenderOk(m,s,isEshuushuuPageUrl,{top:true,doc:true}),ask:{action:'ESHUUSHUU_INLINE_OWNER',token:message.token},
    sanitize:raw=>{try{const u=new URL(raw.src),post=new URL(raw.postUrl),id=String(raw.id);
      return /^\d{1,12}$/.test(id) && u.protocol==='https:' && u.hostname==='cdn.e-shuushuu.net' && !u.username && !u.password && !u.port && new RegExp('^/(?:thumbs|medium|large|fullsize)/\\d{4}-\\d{2}-\\d{2}-'+id+'\\.(?:jpe?g|png|webp|avif|gif)$','i').test(u.pathname) && post.href==='https://e-shuushuu.net/images/'+id?{id,src:u.href,postUrl:post.href}:null;
    }catch(_){return null;}},why:answer=>inlineWhy(answer),warn:()=>['[MediaLatch] Inline e-shuushuu save refused: selected image changed'],
    run:async(tab,from,media,cid)=>{const info={menuItemId:'save-image-item',pageUrl:from.url,frameUrl:from.url,frameId:from.frameId,srcUrl:media.src,linkUrl:media.postUrl,mediaType:'image',dbgCid:cid,eshuushuuInline:{documentId:from.documentId,postUrl:media.postUrl}};
      inheritInlineDestination(info,media);inlineRoutes.set(info,'eshuushuu');await onContextMenuClicked(info,tab);}
  },message,sender);
}

// TIKTOK-CONTROLS-01: the Download control in the selected TikTok video's own action rail (content/content_tiktok.js). Only a one-shot token and the
// item id arrive. The sender must be this extension's content script in the TOP document of www.tiktok.com (active tab, document id); that document
// proves its frozen player again (TIKTOK_INLINE_PROOF: the same item, the same stream). The save then enters the shared admission with that stream as
// its source; the resolver reads the player's own item in the same document (worker/site_resolvers.js), never the right-click capture.
const isTikTokPageUrl = (url) => { try { const u = new URL(url); return u.protocol === 'https:' && (u.hostname === 'www.tiktok.com' || u.hostname === 'tiktok.com'); } catch (_) { return false; } };
const tiktokInlineSenderOk = (message, sender) => inlineSenderOk(message, sender, isTikTokPageUrl, { top: true, doc: true }) && typeof message.item === 'string' && /^\d{5,30}$/.test(message.item);
const TIKTOK_INLINE_REASONS = new Set(['STALE_ITEM']);

function handleTiktokInlineSave(message, sender) {
  return runInlineSingle({
    scope: 'tiktok.inline', phase: 'save', senderOk: tiktokInlineSenderOk, ask: { action: 'TIKTOK_INLINE_PROOF', token: message.token },
    // the item the message named and the proven player's own stream (a blob of this very page); anything else in the answer is ignored
    sanitize: (raw) => { try { return raw && raw.item === message.item && typeof raw.stream === 'string' && raw.stream.length <= 200 && raw.stream.startsWith('blob:' + new URL(sender.url).origin + '/') ? { item: raw.item, stream: raw.stream } : null; } catch (_) { return null; } },
    why: (answer) => inlineWhy(answer, TIKTOK_INLINE_REASONS),
    warn: (answer) => ['[MediaLatch] Inline TikTok save refused:', inlineWhy(answer, TIKTOK_INLINE_REASONS)],
    run: async (tab, sender, media, cid) => {
      const info = { menuItemId: 'save-image-item', pageUrl: sender.url, frameUrl: sender.url, frameId: sender.frameId, mediaType: 'video', srcUrl: media.stream, tiktokInline: { documentId: sender.documentId, item: media.item }, dbgCid: cid };
      inheritInlineDestination(info,media);
      inlineRoutes.set(info, 'tiktok');
      await onContextMenuClicked(info, tab);
    }
  }, message, sender);
}

// INSTAGRAM-REELS-CONTROLS-01: the Download control in the selected Reel's video (content/content_instagram.js). Only a one-shot token and the Reel's
// shortcode arrive. The sender must be this extension's content script in the TOP document of www.instagram.com (active tab, document id); that
// document proves its frozen player again (INSTAGRAM_INLINE_PROOF: the same shortcode, the same stream). The save then enters the shared admission
// with that stream as its source; the resolver reads the player's own item in the same document and requires it to be that shortcode.
const isInstagramPageUrl = (url) => { try { const u = new URL(url); return u.protocol === 'https:' && (u.hostname === 'www.instagram.com' || u.hostname === 'instagram.com'); } catch (_) { return false; } };
const instagramInlineSenderOk = (message, sender) => inlineSenderOk(message, sender, isInstagramPageUrl, { top: true, doc: true }) && typeof message.item === 'string' && /^[A-Za-z0-9_-]{5,40}$/.test(message.item);

function handleInstagramInlineSave(message, sender) {
  return runInlineSingle({
    scope: 'instagram.inline', phase: 'save', senderOk: instagramInlineSenderOk, ask: { action: 'INSTAGRAM_INLINE_PROOF', token: message.token },
    sanitize: (raw) => { try { return raw && raw.item === message.item && typeof raw.stream === 'string' && raw.stream.length <= 200 && raw.stream.startsWith('blob:' + new URL(sender.url).origin + '/') ? { item: raw.item, stream: raw.stream } : null; } catch (_) { return null; } },
    why: (answer) => inlineWhy(answer, TIKTOK_INLINE_REASONS),
    warn: (answer) => ['[MediaLatch] Inline Instagram save refused:', inlineWhy(answer, TIKTOK_INLINE_REASONS)],
    run: async (tab, sender, media, cid) => {
      const info = { menuItemId: 'save-image-item', pageUrl: sender.url, frameUrl: sender.url, frameId: sender.frameId, mediaType: 'video', srcUrl: media.stream, instagramInline: { documentId: sender.documentId, item: media.item }, dbgCid: cid };
      inheritInlineDestination(info,media);
      inlineRoutes.set(info, 'instagram');
      await onContextMenuClicked(info, tab);
    }
  }, message, sender);
}

// One router for the inline actions of the content script (content/inline/): the route, and the label its failure is logged with.
const INLINE_ROUTES = {
  GENERIC_INLINE_SAVE: ['Inline media Save', handleGenericInlineSave],
  GENERIC_INLINE_SAVE_ALL: ['Inline media Save all', handleGenericInlineSaveAll],
  PINTEREST_INLINE_SAVE: ['Inline Pinterest Save', handlePinterestInlineSave],
  ESHUUSHUU_INLINE_SAVE: ['Inline e-shuushuu Save', handleEshuushuuInlineSave],
  X_INLINE_SAVE: ['Inline X Save', handleXInlineSave],
  X_INLINE_SAVE_ALL: ['Inline X Save all', handleXInlineSaveAll],
  PIXIV_INLINE_SAVE: ['Inline Pixiv Save', (m, s) => handlePixivInlineSave(m, s, 'one')],
  PIXIV_INLINE_SAVE_ALL: ['Inline Pixiv Save', (m, s) => handlePixivInlineSave(m, s, 'all')],
  PIXIV_INLINE_UGOIRA: ['Inline Pixiv animation', (m, s) => handlePixivUgoiraInline(m, s)],
  VK_INLINE_SAVE: ['Inline VK Save', handleVkInlineSave],
  VK_INLINE_SAVE_ALL: ['Inline VK Save all', handleVkInlineSaveAll],
  REDDIT_INLINE_SAVE: ['Inline Reddit Save', handleRedditInlineSave],
  REDDIT_INLINE_SAVE_ALL: ['Inline Reddit Save all', handleRedditInlineSaveAll],
  REDGIFS_INLINE_SAVE: ['Inline RedGIFs Save', handleRedgifsInlineSave],
  TIKTOK_INLINE_SAVE: ['Inline TikTok Save', handleTiktokInlineSave],
  INSTAGRAM_INLINE_SAVE: ['Inline Instagram Save', handleInstagramInlineSave]
};
if (typeof chrome !== 'undefined' && chrome.runtime?.onMessage?.addListener) {
  chrome.runtime.onMessage.addListener((message, sender, respond) => {
    const route = message && Object.hasOwn(INLINE_ROUTES, message.action) ? INLINE_ROUTES[message.action] : null;
    if (!route) return;
    postingSenders.set(message,sender);
    if(message.saveTarget==='draft'){void inlinePostingReply(message,sender,route[1]).then(respond);return true;}
    // A handler that refuses its sender resolves `false` before any work; every other resolution means the request was admitted.
    route[1](message, sender).then(handled=>{
      respond({received:handled !== false,...(handled?.inlineStatus?{inlineStatus:handled.inlineStatus}:{})});
    }).catch(e => {
      console.warn(`[MediaLatch] ${route[0]} failed:`, e?.message || e);
      respond({received:false});
    });
    return true;
  });
}
