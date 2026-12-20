// ============================================================================
// 0. DEBUG-MENU-01: the opt-in debug journal (lib/debug_journal.js)
// ============================================================================
// The worker is the journal's only writer. Its own events (dbg) and the events of content scripts, frames and extension pages
// (DEBUG_EVENT, context derived from the sender) are recorded only while `debugEnabled === true`; until the preference is read at a
// cold start at most DEBUG_EARLY_MAX events wait and are kept only if recording is on. The journal lives in IndexedDB (a large value in
// chrome.storage would be broadcast to every content script's storage.onChanged); only the preference is in chrome.storage.local.
// Nothing here can alter or block a save: every call is guarded and fire-and-forget.
var debugJournal = null;
var debugState = 'unknown'; // 'unknown' | 'on' | 'off'
var debugEarly = [];
const DEBUG_EARLY_MAX = 200;
const DEBUG_INGEST_PER_SEC = 200;
var debugBucket = { at: 0, n: 0, over: 0, reportedAt: 0 };

function debugIdbStorage() {
  if (typeof indexedDB === 'undefined' || !indexedDB || typeof indexedDB.open !== 'function') return null;
  let opening = null;
  const open = () => opening || (opening = new Promise((resolve, reject) => {
    const req = indexedDB.open('medialatch-debug', 1);
    req.onupgradeneeded = () => { req.result.createObjectStore('kv'); };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => { opening = null; reject(req.error); };
  }));
  const run = (mode, fn) => open().then((db) => new Promise((resolve, reject) => {
    const tx = db.transaction('kv', mode);
    const req = fn(tx.objectStore('kv'));
    tx.oncomplete = () => resolve(req ? req.result : undefined);
    tx.onerror = tx.onabort = () => reject(tx.error || new Error('IDB'));
  }));
  return { get: (key) => run('readonly', (s) => s.get(key)), set: (key, value) => run('readwrite', (s) => s.put(value, key)) };
}

function dbgInit() {
  const D = globalThis.ImageSaverDebug;
  if (!D || typeof chrome === 'undefined' || !chrome.storage?.local) return;
  const idb = debugIdbStorage();
  const storage = idb || {
    get: async (key) => ((await chrome.storage.local.get(key)) || {})[key],
    set: (key, value) => chrome.storage.local.set({ [key]: value })
  };
  const journal = D.createJournal({ storage, limits: { maxBytes: idb ? D.MAX_BYTES : D.FALLBACK_BYTES } });
  const flush = journal.flush;
  // a page showing the journal is told after every successful write (extension pages only; content scripts never receive it)
  debugJournal = Object.assign({}, journal, {
    flush: () => flush().then((ok) => { if (ok) dbgNotifyPages(); return ok; })
  });
  const append = journal.append;
  debugJournal.append = (ev, ctx) => { const ok = append(ev, ctx); if (ok) dbgScheduleNotify(); return ok; };
  let touched = false;
  const apply = (on) => {
    debugState = on ? 'on' : 'off';
    const queued = debugEarly;
    debugEarly = [];
    if (on) for (const [ev, ctx] of queued) debugJournal.append(ev, ctx);
  };
  try {
    chrome.storage.onChanged?.addListener?.((changes, area) => {
      if (area === 'local' && changes && changes[D.ENABLED_KEY]) { touched = true; apply(changes[D.ENABLED_KEY].newValue === true); }
    });
    Promise.resolve(chrome.storage.local.get(D.ENABLED_KEY)).then((r) => { if (!touched) apply(Boolean(r) && r[D.ENABLED_KEY] === true); }, () => { if (!touched) apply(false); });
  } catch (_) {
    if (!touched) debugState = 'off';
  }
}

var debugNotifyTimer = null;
function dbgScheduleNotify() {
  if (debugNotifyTimer !== null) return;
  // the journal writes its batch after a short delay; the page is told once that write is done
  debugNotifyTimer = setTimeout(() => { debugNotifyTimer = null; if (debugJournal) void debugJournal.flush(); }, 450);
}
function dbgNotifyPages() {
  try {
    const p = chrome.runtime.sendMessage({ action: 'DEBUG_CHANGED' });
    if (p && typeof p.catch === 'function') p.catch(() => {});
  } catch (_) { /* no page is open */ }
}

function dbgPut(ev, ctx) {
  if (debugState === 'off' || !debugJournal) return;
  if (debugState === 'unknown') { if (debugEarly.length < DEBUG_EARLY_MAX) debugEarly.push([ev, ctx]); return; }
  debugJournal.append(ev, ctx);
}

/** A worker event: dbg(comp, act, out, why?, details? (object or lazy function), extra? { cid, op, lvl, tab, frame }). Never throws. */
function dbg(comp, act, out, why, details, extra) {
  if (debugState === 'off' || !debugJournal) return;
  try {
    const x = extra || {};
    dbgPut({
      t: Date.now(), lvl: x.lvl || (out === 'failed' ? 'warn' : 'info'), comp, act, out, why: why || undefined, cid: x.cid, op: x.op,
      d: typeof details === 'function' ? details() : details
    }, { src: 'worker', tab: x.tab, frame: x.frame });
  } catch (_) { /* a debug failure never reaches the caller */ }
}

/** A correlation id carried by a producer's message (only for the journal; never an authority for anything). */
function dbgCidOf(message) {
  return message && typeof message.dbg === 'string' && /^[a-f0-9]{8,16}$/.test(message.dbg) ? message.dbg : undefined;
}
function dbgNewCid() {
  try { return globalThis.ImageSaverDebug ? Array.from(crypto.getRandomValues(new Uint8Array(4)), (b) => b.toString(16).padStart(2, '0')).join('') : undefined; } catch (_) { return undefined; }
}

/** DEBUG_EVENT from the extension's own content scripts and pages; the context comes from the sender, never from the event. */
function dbgIngest(raw, sender) {
  if (debugState === 'off' || !debugJournal || !sender || sender.id !== chrome.runtime.id) return;
  const base = chrome.runtime.getURL('');
  const url = typeof sender.url === 'string' ? sender.url : '';
  let ctx = null;
  if (url.startsWith(base)) {
    const path = url.slice(base.length).split(/[?#]/)[0];
    const src = path === 'popup/popup.html' ? 'settings' : path === 'popup/quick.html' ? 'popup' : path === 'offscreen.html' ? 'offscreen' : '';
    if (src) ctx = { src };
  } else if (sender.tab && Number.isInteger(sender.tab.id)) {
    ctx = {
      src: Number.isInteger(sender.frameId) && sender.frameId > 0 ? 'frame' : 'content',
      tab: sender.tab.id,
      frame: Number.isInteger(sender.frameId) ? sender.frameId : undefined,
      doc: typeof sender.documentId === 'string' ? sender.documentId.slice(0, 8) : undefined,
      page: url
    };
  }
  if (!ctx) return;
  const now = Date.now();
  if (now - debugBucket.at >= 1000) { debugBucket.at = now; debugBucket.n = 0; }
  if (++debugBucket.n > DEBUG_INGEST_PER_SEC) {
    debugBucket.over++;
    if (now - debugBucket.reportedAt >= 5000) {
      debugBucket.reportedAt = now;
      dbg('debug', 'ingest', 'skipped', 'RATE_LIMIT', { count: debugBucket.over });
      debugBucket.over = 0;
    }
    return;
  }
  dbgPut(raw, ctx);
}

/** A reason code for the journal, or undefined (free text never becomes a reason). */
function dbgCode(x) {
  return typeof x === 'string' && /^[A-Z][A-Z0-9_]{1,47}$/.test(x) ? x : (FeedbackLib?.normalizeCode?.(x) || undefined);
}

// ---- journal views of the shared resolution boundaries (the implementations below are unchanged; every caller passes here) ----
async function probeCandidate(candidate) {
  const ok = await probeCandidateImpl(candidate);
  dbg('probe', 'check', ok ? 'ok' : 'failed', ok ? undefined : (candidate && candidate.status === 429 ? 'RATE_LIMIT' : 'PROBE_FAILED'), () => ({
    host: candidate && candidate.url, http: candidate && candidate.status, mime: candidate && candidate.contentType,
    bytes: candidate && candidate.contentLength, source: candidate && candidate.source, tier: candidate && candidate.tier
  }));
  return ok;
}
async function resolveOriginalMediaPlan(...args) {
  let plan = await resolveOriginalMediaPlanImpl(...args);
  const selected = parseZerochanMediaUrl(typeof args[0] === 'object' && args[0] ? args[0].srcUrl : args[0]);
  const original = parseZerochanMediaUrl(plan?.primaryUrl);
  // A missing site session must not turn a Zerochan preview into a successful original save.
  if (selected?.isThumbnail && !plan?.error && (!original?.isFull || original.id !== selected.id)) plan = null;
  dbg('plan', 'select', plan && !plan.error ? 'ok' : 'failed', plan ? dbgCode(plan.error) : 'NO_PLAN', () => (plan ? {
    provider: plan.provider, tier: plan.tier, transport: plan.transport, host: plan.primaryUrl, score: plan.score, http: plan._verificationStatus,
    items: plan.pawchivePostMedia && Array.isArray(plan.pawchivePostMedia.items) ? plan.pawchivePostMedia.items.length : undefined,
    mime: plan.metadata && plan.metadata.contentType, error: dbgCode(plan.failureCode)
  } : null));
  return plan;
}
async function resolveMediaTarget(options = {}) {
  const r = await resolveMediaTargetImpl(options);
  dbg('target', 'resolve', r && r.targetUrl ? 'ok' : 'failed', r ? dbgCode(r.error) : 'NO_TARGET', () => (r ? {
    type: r.type, host: r.targetUrl, reason: dbgCode(r.reason), http: r.status, hls: Boolean(r.redditHls), gesture: Boolean(options.gesturePlayer)
  } : null), { tab: options.tabId, frame: options.frameId });
  return r;
}
async function resolveFrameLocalMedia(options = {}) {
  const r = await resolveFrameLocalMediaImpl(options);
  dbg('frame', 'resolve', r && r.success ? 'ok' : 'failed', r && r.success ? undefined : (r && r.noAnswer ? 'NO_FRAME_ANSWER' : dbgCode(r && r.error)), () => ({
    frame: options.frameId, host: r && r.targetUrl, audio: Boolean(r && r.audio === 'present'), clipId: r && typeof r.clipId === 'string' ? r.clipId : undefined,
    inline: Boolean(options.inlineToken), gesture: Boolean(options.requireGesture)
  }), { tab: options.tabId, frame: options.frameId });
  return r;
}
async function recoverXPostMp4Variant(tabId, mediaDescriptor) {
  const r = await recoverXPostMp4VariantImpl(tabId, mediaDescriptor);
  dbg('x', 'recover', r && r.ok ? 'ok' : 'failed', r && r.ok ? undefined : dbgCode(r && r.error), () => {
    const d = (r && r.diag) || {};
    return {
      how: d.how, point: d.point, id: d.id, sel: d.sel, quote: d.quote, req: d.req, media: d.media, seen: d.seen, variants: d.variants, mp4: d.mp4,
      hls: d.hls === 1, fibers: d.fibers, foreign: d.foreign, edge: d.edge, detail: dbgCode(r && r.detail) ? r.detail : undefined, host: r && r.mp4Url,
      postId: mediaDescriptor && mediaDescriptor.tweetId, mediaId: mediaDescriptor && mediaDescriptor.mediaIdHint, isQuote: Boolean(mediaDescriptor && mediaDescriptor.isQuoteTweet)
    };
  }, { tab: tabId });
  return r;
}
async function verifyFinalMediaMime(targetUrl, mediaPlan, isVideoContext, selectedPage = '') {
  const mime = await verifyFinalMediaMimeImpl(targetUrl, mediaPlan, isVideoContext, selectedPage);
  dbg('mime', 'final', mime ? 'ok' : 'failed', mime ? undefined : 'MIME_NOT_VERIFIED', () => ({ host: targetUrl, mime: typeof mime === 'string' ? mime : undefined, transport: mediaPlan && mediaPlan.transport, kind: isVideoContext ? 'video' : 'image' }));
  return mime;
}
async function executeMediaPlan(plan, settings = {}, rawImageUrl = '', options = {}) {
  dbg('plan', 'execute', 'start', undefined, () => ({ provider: plan && plan.provider, tier: plan && plan.tier, transport: plan && plan.transport, host: plan && plan.primaryUrl, count: plan && Array.isArray(plan.variants) ? plan.variants.length : undefined }), { op: options && options.feedbackOp });
  const r = await executeMediaPlanImpl(plan, settings, rawImageUrl, options);
  dbg('plan', 'execute', r && r.success ? 'ok' : (r && r.cancelled ? 'skipped' : 'failed'), r && r.success ? undefined : (r && r.cancelled ? 'CANCELLED' : dbgCode(r && r.error)), () => (r ? {
    http: r.status, mime: r.normalizedMime, bytes: r.size, downloadId: r.downloadId, fallback: r.isFallback === true, transport: r.transport
  } : null), { op: options && options.feedbackOp });
  return r;
}
/** A request to the offscreen document, recorded as its start and result (codes and numbers only; never an address, payload or Blob). */
async function offscreenRequest(msg) {
  const action = msg && msg.action;
  const t0 = Date.now();
  // a staging request names its job as msg.job (id, op, source); the other requests use msg.jobId
  const job = msg && (msg.jobId || (msg.job && msg.job.id)), op = msg && msg.job && msg.job.op ? msg.job.op : undefined;
  dbg('offscreen', 'request', 'start', undefined, () => ({ action, job, host: msg.url || (msg.job && msg.job.source) }), { op });
  try {
    const retryRead = action === 'STAGING_POST_LIST' || action === 'STAGING_TELEGRAM_ACCOUNT' &&
      ['channels', 'status', 'scheduled', 'history'].includes(msg.operation);
    const send = () => chrome.runtime.sendMessage(msg).catch(error => {
      if (!retryRead || !/Receiving end does not exist|message (?:port|channel) closed before a response/i.test(error?.message)) throw error;
    });
    let res = await send();
    if (!res && retryRead) {
      await new Promise(resolve => setTimeout(resolve, 50));
      await ensureOffscreenDocument();
      res = await send();
    }
    const refused = !res || res.success === false;
    // phase timings of a staged transfer: the wait for headers and for the first byte, the body, the final checks (numbers only)
    const timing = res && res.timing && typeof res.timing === 'object' ? res.timing : {};
    const conversion = action === 'STAGING_PREPARE' && !refused ? dbgCode(res.conversionFallback) : undefined;
    dbg('offscreen', 'request', refused ? 'failed' : 'ok', refused ? (!res ? 'NO_ANSWER' : (dbgCode(res.error) || 'OFFSCREEN_FAILED')) : undefined, () => ({
      action, job, ms: Date.now() - t0, http: res && res.status, mime: res && (res.contentType || res.mime), bytes: res && res.size, frames: res && res.frames,
      ...(conversion ? { conversion, fallback: true } : {}),
      headersMs: timing.headersMs, firstByteMs: timing.firstByteMs, bodyMs: timing.bodyMs, validateMs: timing.validateMs
    }), { op });
    return res;
  } catch (e) {
    dbg('offscreen', 'request', 'failed', 'MESSAGE_FAILED', () => ({ action, job, ms: Date.now() - t0 }), { op });
    throw e;
  }
}

/** Only the extension's full settings page may read or clear the journal. */
function dbgPageSender(sender) {
  return Boolean(sender) && sender.id === chrome.runtime.id && typeof sender.url === 'string' &&
    sender.url.split(/[?#]/)[0] === chrome.runtime.getURL('popup/popup.html');
}

dbgInit();
if (typeof chrome !== 'undefined' && chrome.runtime?.onMessage?.addListener) {
  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    const action = message && message.action;
    if (action === 'DEBUG_EVENT') { dbgIngest(message.ev, sender); return false; }
    if (action !== 'DEBUG_LIST' && action !== 'DEBUG_CLEAR') return false;
    if (!dbgPageSender(sender) || !debugJournal) {
      sendResponse({ success: false, error: 'FORBIDDEN' });
      return false;
    }
    (async () => {
      try {
        if (action === 'DEBUG_CLEAR') await debugJournal.clear();
        const listed = await debugJournal.list();
        // shortcut: the built Debug UI exports apiCode/action until its schema can be rebuilt.
        for (const e of listed.events) {
          if (e.src !== 'worker' || e.comp !== 'vk' || e.act !== 'api' || e.out !== 'failed' || e.why !== 'VK_API_ERROR' || !e.d) continue;
          if (Number.isInteger(e.d.apiCode)) e.d.vkErrorCode = e.d.apiCode;
          if (globalThis.MediaLatchVK?.isMethod?.(e.d.action)) e.d.vkMethod = e.d.action;
        }
        sendResponse({ success: true, recording: debugState === 'on', ...listed });
      } catch (_) {
        sendResponse({ success: false, error: action === 'DEBUG_CLEAR' ? 'DEBUG_CLEAR_FAILED' : 'DEBUG_UNAVAILABLE' });
      }
    })();
    return true;
  });
}
