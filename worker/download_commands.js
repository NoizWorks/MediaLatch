async function downloadManagerSnapshot() {
  const snapshot=await downloadManager.list();
  const owned=new Set(snapshot.jobs.map(j=>j.op));
  const records=await feedbackTracker.list();
  const recordById=new Map();for(const r of records)if(!recordById.has(r.id))recordById.set(r.id,r);
  for(const j of snapshot.jobs){const r=recordById.get(j.op);if(r && !j.site)j.site=r.site || '';const post=FeedbackLib.safePostUrl(r?.postUrl);if(post)j.postUrl=post;}
  const preparations=records.filter(r=>!owned.has(r.id) && ['resolving','converting','failed','interrupted'].includes(r.state));
  for(const r of preparations){const batch=downloadManager.batchPosition?.(r.id);snapshot.jobs.push({id:r.id,op:r.id,managed:false,filename:r.filename || '',state:r.state==='interrupted'?'failed':r.state,received:0,total:null,speed:0,error:r.failure?.code || '',createdAt:r.createdAt,site:r.site || '',...(r.author ? {author:r.author} : {}),...(batch || {})});}
  if(downloadManager.pruneBatches)snapshot.batches=await downloadManager.pruneBatches(new Set(preparations.map(r=>r.id)));
  snapshot.jobs.sort((a,b)=>b.createdAt-a.createdAt);return snapshot;
}
if(chrome.runtime?.onMessage?.addListener) chrome.runtime.onMessage.addListener((m,sender,respond)=>{
  if(m?.action==='STAGING_PROGRESS') {
    if(sender?.id!==chrome.runtime.id || sender?.url!==chrome.runtime.getURL('offscreen.html'))return false;
    // a late report of a superseded attempt (cancelled, retried) never moves the current job
    if(!m.attempt || m.attempt!==stagingAttempts.get(m.id)){respond({success:false});return false;}
    downloadManager?.progress(m.id,m.progress).then(()=>respond({success:true}),()=>respond({success:false}));return true;
  }
  if(m?.action!=='DOWNLOADS_LIST' && m?.action!=='DOWNLOADS_COMMAND')return false;
  if(sender?.id!==chrome.runtime.id || !['popup/popup.html','popup/quick.html'].some(p=>sender.url?.split(/[?#]/)[0]===chrome.runtime.getURL(p)) || !downloadManager){respond({success:false,error:'FORBIDDEN'});return false;}
  (async()=>{
    if(m.action==='DOWNLOADS_COMMAND') {
      if(m.command==='remove')await statistics?.prepareActivity();
      try{await downloadManager.command(m.command,m.id,m.op);}
      catch(e){
        if(m.command!=='remove'||e.message!=='JOB_NOT_FOUND')throw e;
        const record=await feedbackTracker.get(m.id);
        if(!record || !FeedbackLib.isTerminal(record.state) || record.failure?.code==='EXPORT_UNCERTAIN')throw Error('INVALID_STATE');
        await feedbackTracker.clearFinished(m.id);
      }
      return {success:true};
    }
    return {success:true,...await downloadManagerSnapshot()};
  })().then(respond,e=>respond({success:false,error:dbgCode(e.message)||'DOWNLOADS_UNAVAILABLE'}));return true;
});

/** First candidate that is an allowed numeric status actually observed by the pipeline, else null. */
function fbStatusIn(candidates, allowed) {
  for (const c of candidates) {
    if (Number.isInteger(c) && allowed.includes(c)) return c;
  }
  return null;
}

function fbSiteOf(pageUrl, sourceUrl) {
  try {
    return determineOwningWebsite({ pageUrl: pageUrl || '', resolvedUrl: sourceUrl || '' });
  } catch (_) {
    return '';
  }
}

// Retain the previous record owner, then the durable job owner, then its admitting origin; converted blobs have no origin.
// Never the media host, so statistics do not learn a site from a CDN.
function fbAttemptSite(job, old) {
  const site = old?.site && old.site !== 'unknown-site' ? old.site : job.site;
  return site && site !== 'unknown-site' ? site : (job.selectedPage ? fbSiteOf(job.selectedPage, '') : '');
}

/**
 * Handler-scoped replacement for flashBadge: forwards to the real badge and records the failure
 * of this operation (AUTH/RATE/ERR). 'OK' is never success: only a completed download is.
 */
function fbBadgeReporter(op) {
  return async (text, color, durationMs) => {
    if(typeof op==='string' && op.startsWith('post-op-'))return;
    if (op && (text === 'ERR' || text === 'AUTH' || text === 'RATE')) {
      await fbFail(op, { code: text === 'AUTH' ? 'AUTH_REQUIRED' : (text === 'RATE' ? 'RATE_LIMIT' : '') });
      // an operation the user cancelled (a late preparation of a cancelled batch) is not an error to flash
      if (text === 'ERR' && (await feedbackTracker?.get(op).catch(() => null))?.state === 'cancelled') return;
    }
    return flashBadge(text, color, durationMs);
  };
}

/** Settles an operation from the structured result of executeMediaPlan (no status is invented). */
async function fbSettleFromResult(op, result) {
  if (!op || !result || result.feedbackSettled) return;
  if (result.cancelled) {
    await fbCancel(op);
  } else if (result.success === false) {
    const code = result.error;
    await fbFail(op, {
      stage: code === 'INVALID_PLAN' || code === 'HTML_PAGE' || code === 'UNRESOLVED_BLOB_MEDIA' ? 'resolve' : 'verify',
      code,
      status: (code === 'AUTH_REQUIRED' || code === 'RATE_LIMIT') ? fbStatusIn([result.status], [401, 403, 429]) : null
    });
  }
}

/** Evidence about the file actually being saved. A filename extension alone is only ever a hint. */
function buildFeedbackOutput({ finalPath, structuredResult, group, isFallback = false }) {
  const ext = FeedbackLib.extensionOf(finalPath);
  const mime = String(structuredResult?.normalizedMime || '').split(';')[0].trim().toLowerCase();
  const mimeType = getMediaTypeFromMime(mime);
  const evidence = group?.metadata?.mimeEvidence;
  const verified = !isFallback && Boolean(mime) && (
    group?.transport === 'protectedBlob' ||
    group?.transport === 'pixiv' ||
    evidence === MIME_EVIDENCE.HTTP_RESPONSE ||
    evidence === MIME_EVIDENCE.PROTECTED_FETCH
  );
  const out = { type: 'unknown', ext, evidence: 'unknown', mime: '' };
  if (verified && ['gif', 'video', 'pic'].includes(mimeType)) {
    out.type = mimeType;
    out.evidence = 'verified_mime';
    out.mime = mime;
  } else if (!verified || mimeType === '') {
    const hinted = determineFinalMediaType({ resolvedExtension: ext });
    if (hinted !== 'unknown-type') {
      out.type = hinted;
      out.evidence = 'filename_hint';
    }
  }
  if (!isFallback) {
    const measured = structuredResult?.blobUrl && Number(structuredResult.size) > 0;
    const header = Number(group?.metadata?.contentLength) > 0;
    if (measured) { out.sizeBytes = Number(structuredResult.size); out.sizeKind = 'measured'; }
    else if (header) { out.sizeBytes = Number(group.metadata.contentLength); out.sizeKind = 'estimated'; }
    if (Number(group?.metadata?.durationSec) > 0) out.durationSec = Number(group.metadata.durationSec);
    if (group?.metadata?.reason) out.reason = group.metadata.reason;
    if (Number(group?.metadata?.thresholdSec) > 0) out.thresholdSec = Number(group.metadata.thresholdSec);
  }
  return out;
}

// Messages from extension pages only (popup/details): list, mark seen, clear finished.
let previewCacheMutations=Promise.resolve();
if (typeof chrome !== 'undefined' && chrome.runtime?.onMessage?.addListener) {
  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    const action = message?.action;
    if(action==='PREVIEW_CACHE_INFO' || action==='PREVIEW_CACHE_CLEAR' || action==='PREVIEW_CACHE_LIMIT') {
      if(sender?.id!==chrome.runtime.id || sender?.url?.split(/[?#]/)[0]!==chrome.runtime.getURL('popup/popup.html') || !thumbnailCache){sendResponse({success:false,error:'FORBIDDEN'});return false;}
      const reply=previewCacheMutations.then(async()=>{
        const originals=MediaLatchThumbnails.originals(indexedDB);
        if(action==='PREVIEW_CACHE_LIMIT'){
          if(!MediaLatchThumbnails.CACHE_LIMITS.includes(message.limit))throw Error('INVALID_REQUEST');
          await chrome.storage.local.set({[MediaLatchThumbnails.CACHE_LIMIT_KEY]:message.limit});
        }
        if(action==='PREVIEW_CACHE_CLEAR'){
          await Promise.all([thumbnailCache.clear(),originals.clear()]);
          try{chrome.runtime.sendMessage({action:'THUMBNAIL_CHANGED',reset:true}).catch(()=>{});}catch{}
        }
        await originals.trim();
        const [small,large,budget]=await Promise.all([thumbnailCache.stats(),originals.stats(),MediaLatchThumbnails.cacheLimit()]);
        return {success:true,count:small.count+large.count,bytes:small.bytes+large.bytes,originalBytes:large.bytes,thumbnailBytes:small.bytes,limit:budget.limit};
      });
      previewCacheMutations=reply.catch(()=>{});
      reply.then(sendResponse,()=>sendResponse({success:false,error:'PREVIEW_STORAGE'}));return true;
    }
    if (action === 'DATA_BACKUP' || action === 'DATA_RESTORE' || action === 'DATA_VALIDATE') {
      if (sender?.id !== chrome.runtime.id || sender?.url?.split(/[?#]/)[0] !== chrome.runtime.getURL('popup/popup.html') || !statistics || !downloadManager) {
        sendResponse({success:false,error:'FORBIDDEN'}); return false;
      }
      (async()=>{
        try {
          if (!['statistics','history'].includes(message.kind)) throw Error('BACKUP_INVALID');
          if (action === 'DATA_BACKUP') {
            const data = message.kind === 'statistics' ? await statistics.backup() : await downloadManager.backupHistory();
            const text=JSON.stringify(data,null,2);
            if (text.length>32*1024*1024 || new TextEncoder().encode(text).byteLength>32*1024*1024) throw Error('BACKUP_TOO_LARGE');
            sendResponse({success:true,text}); return;
          }
          if (typeof message.text !== 'string' || message.text.length>32*1024*1024 || new TextEncoder().encode(message.text).byteLength>32*1024*1024) throw Error('BACKUP_INVALID');
          let data; try { data=JSON.parse(message.text); } catch { throw Error('BACKUP_INVALID'); }
          const checked=message.kind==='statistics' ? MediaLatchStatistics.validateBackup(data) : MediaLatchDownloads.validateHistory(data);
          if (action==='DATA_VALIDATE') { sendResponse({success:true,count:message.kind==='statistics'?checked.stats.total:checked.length}); return; }
          if (message.kind === 'statistics') {
            if (downloadManager.activityCount() || (await feedbackTracker.list()).some(r=>!FeedbackLib.isTerminal(r.state))) throw Error('BACKUP_ACTIVE');
            await statistics.restore(data);
            sendResponse({success:true});
          } else sendResponse({success:true,added:await downloadManager.restoreHistory(data)});
        } catch (error) { sendResponse({success:false,error:['BACKUP_INVALID','BACKUP_TOO_LARGE','BACKUP_ACTIVE'].includes(error.message)?error.message:'BACKUP_STORAGE'}); }
      })(); return true;
    }
    if (action === 'STATISTICS_LIST' || action === 'STATISTICS_CLEAR') {
      const base = chrome.runtime.getURL('');
      if (!statistics || sender?.id !== chrome.runtime.id || typeof sender?.url !== 'string' || !sender.url.startsWith(base)) {
        sendResponse({ success: false, error: 'FORBIDDEN' }); return false;
      }
      (async () => {
        try { sendResponse({ success: true, ...(action === 'STATISTICS_CLEAR' ? await statistics.clear() : await statistics.list()) }); }
        catch (_) { sendResponse({ success: false, error: 'STATISTICS_UNAVAILABLE' }); }
      })();
      return true;
    }
    if (action !== 'FEEDBACK_LIST' && action !== 'FEEDBACK_MARK_SEEN' && action !== 'FEEDBACK_CLEAR') return false;
    const base = chrome.runtime.getURL('');
    if (!feedbackTracker || sender?.id !== chrome.runtime.id || typeof sender?.url !== 'string' || !sender.url.startsWith(base)) {
      sendResponse({ success: false, error: 'FORBIDDEN' });
      return false;
    }
    (async () => {
      try {
        if (action === 'FEEDBACK_MARK_SEEN') {
          const rawIds = message?.ids;
          if (Array.isArray(rawIds) && rawIds.length > 0) {
            const maxOps = FeedbackLib?.LIMITS?.maxOps || 50;
            const validIds = [];
            for (const id of rawIds) {
              if (typeof id === 'string' && id.length > 0 && id.length <= 128) {
                validIds.push(id);
                if (validIds.length >= maxOps) break;
              }
            }
            if (validIds.length > 0) {
              await feedbackTracker.markSeen(validIds);
            }
          }
        } else if (action === 'FEEDBACK_CLEAR') await feedbackTracker.clearFinished();
        sendResponse({ success: true, records: await feedbackTracker.list() });
      } catch (_) {
        sendResponse({ success: false, error: 'FEEDBACK_UNAVAILABLE' });
      }
    })();
    return true;
  });
}

// Read links only on a user copy action. A page can name only its own finished notice operation.
if (chrome.runtime?.onMessage?.addListener) chrome.runtime.onMessage.addListener((m, sender, respond) => {
  if (m?.action !== 'SOURCE_LINK_GET') return false;
  (async () => {
    if (sender?.id !== chrome.runtime.id || typeof m.op !== 'string' || !/^[a-z0-9-]{6,48}$/.test(m.op) || !['post','auto'].includes(m.kind)) return {success:false};
    const rec = await feedbackTracker?.get(m.op);
    const ownPage = ['popup/popup.html','popup/quick.html'].some(p => sender.url?.split(/[?#]/)[0] === chrome.runtime.getURL(p));
    if (!ownPage && !(sender.frameId === 0 && Number.isSafeInteger(sender.tab?.id) && rec?.noticeTarget && FeedbackLib.isTerminal(rec.state) && rec.noticeTarget.tabId === sender.tab.id && new URL(sender.url).origin === rec.noticeTarget.origin)) return {success:false};
    const prefs = await chrome.storage.local.get(['stripShareTracking','xShareHost','igShareHost','ttShareHost','youtubeShareHost','youtubeWatchShareHost','redditShareHost','pixivShareHost','blueskyShareHost','threadsShareHost','twitchShareHost','tumblrShareHost','bilibiliShareHost']);
    const post = rec?.postUrl || (ownPage ? (await downloadManager?.list())?.jobs.find(j=>j.op===m.op)?.postUrl : '');
    const url = FeedbackLib.sharePostUrl(FeedbackLib.safePostUrl(post), prefs);
    return url ? {success:true,url} : {success:false};
  })().then(respond, () => respond({success:false}));
  return true;
});

// Only the owning top-frame content script can open a notice's stored operation.
if (chrome.runtime?.onMessage?.addListener) chrome.runtime.onMessage.addListener((message, sender, respond) => {
  if (message?.action !== 'MEDIALATCH_NOTICE_OPEN') return false;
  (async () => {
    if (sender?.id !== chrome.runtime.id || sender.frameId !== 0 || !Number.isSafeInteger(sender.tab?.id) || typeof message.id !== 'string' || !/^[a-z0-9-]{6,48}$/.test(message.id)) return { success: false };
    const rec = await feedbackTracker?.get(message.id);
    if (!rec?.noticeTarget || !FeedbackLib.isTerminal(rec.state) || rec.noticeTarget.tabId !== sender.tab.id || new URL(sender.url).origin !== rec.noticeTarget.origin) return { success: false };
    if(message.preview===true){const job=(await downloadManager.list()).jobs.find(j=>j.op===rec.id);if(!job)return {success:false};await openSavedImage(job.id,rec.id,sender.tab);return {success:true};}
    await chrome.tabs.create({ url: chrome.runtime.getURL(`${FEEDBACK_DETAILS_PAGE}?op=${encodeURIComponent(rec.id)}#downloads`) });
    dbg('notify', 'click', 'ok', undefined, null, { op: rec.id });
    return { success: true };
  })().then(respond, () => respond({ success: false }));
  return true;
});
