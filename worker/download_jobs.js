// ============================================================================
// 3. Download feedback (UX-02 / UX-04): operation tracker, notifications, details messages
// ============================================================================
// Logic lives in lib/feedback.js (pure) and worker/feedback_tracker.js (injected Chrome APIs).
// Every hook below is best-effort: a feedback, storage or notification failure must never
// abort, duplicate or change a download.

var feedbackTracker = null;
const FEEDBACK_DETAILS_PAGE = 'popup/popup.html'; // full extension page (UX-05); #history opens the history section

function feedbackStorageArea() {
  return chrome.storage?.session || chrome.storage?.local || null;
}

async function feedbackNotifyRecord(record) {
  // an operation of a post batch is announced by its batch's one card, never by a card of its own (MANAGER-BATCH-NOTICES-01)
  if (await batchMemberOp(record && record.id)) {
    // Manager settlement can precede the feedback terminal event. Retry delivery when that record becomes available.
    const id = downloadManager.batchOf(record.id);
    if (id) batchNoticeChanged({id});
    return false;
  }
  return feedbackNotifier(record);
}

// The user explicitly enabled tiny cached previews in the originating page notice; no original bytes or source URL cross this path.
async function feedbackNoticeThumbnail(record) {
  if (record.state !== 'complete' || !downloadManager || !thumbnailCache) return null;
  let timer;
  try {
    const preview = (async () => {
      const job = (await downloadManager.list()).jobs.find(j => j.op === record.id && ['ready','exporting','complete'].includes(j.state));
      return job ? thumbnailCache.get(job.id, record.id) : null;
    })();
    return await Promise.race([preview, new Promise(resolve => { timer = setTimeout(() => resolve(null), 100); })]);
  } catch (_) { return null; }
  finally { clearTimeout(timer); }
}

// A late cache result updates only the still-visible card for this operation; it never starts another notice.
async function feedbackNoticePreviewChanged(id, op) {
  const record = await feedbackTracker?.get(op), target = record?.noticeTarget;
  if (record?.state !== 'complete' || !target) return;
  if (!id) id = (await downloadManager?.list())?.jobs.find(j=>j.op===op)?.id;
  if (!id) return;
  const thumbnail = await thumbnailCache?.get(id, op);
  if (!thumbnail) return;
  const tab = await chrome.tabs.get(target.tabId);
  if (tab.discarded || new URL(tab.url).origin !== target.origin) return;
  await chrome.tabs.sendMessage(target.tabId, {action:'MEDIALATCH_NOTICE_PREVIEW',id:op,origin:target.origin,thumbnail}, {frameId:0});
}

var feedbackNotifier = (typeof globalThis.ImageSaverFeedbackTracker?.createNotifier === 'function')
  ? globalThis.ImageSaverFeedbackTracker.createNotifier({
      deliver: async (record, options) => {
        const target = record.noticeTarget;
        if (!target || !chrome.tabs?.get || !chrome.tabs?.sendMessage) return false;
        const tab = await chrome.tabs.get(target.tabId).catch(() => null);
        if (!tab || new URL(tab.url).origin !== target.origin || tab.discarded) return false;
        const thumbnail = await feedbackNoticeThumbnail(record);
        const prefs = await chrome.storage.local.get({uiTheme:'obsidian',noticeCorner:'bottom-right',noticeDurationMs:4000,uiLanguage:null,uiMotion:null}).catch(()=>({}));
        const theme = prefs.uiTheme === 'red' ? 'sakura' : ['obsidian','sakura','dark','light'].includes(prefs.uiTheme) ? prefs.uiTheme : 'obsidian';
        const corner = ['bottom-right','bottom-left','top-right','top-left'].includes(prefs.noticeCorner) ? prefs.noticeCorner : 'bottom-right';
        const durationMs = [0,2000,4000,8000].includes(prefs.noticeDurationMs) ? prefs.noticeDurationMs : 4000;
        const lang = ImageSaverI18n.resolve(prefs.uiLanguage, chrome.i18n?.getUILanguage?.());
        const canShare = Boolean(FeedbackLib.safePostUrl(record.postUrl));
        const sharing = {canShare, copyLabel:ImageSaverI18n.t(lang,'notice.copySource'), copyLatestLabel:ImageSaverI18n.t(lang,'notice.copyLatest'), copiedLabel:ImageSaverI18n.t(lang,'downloads.sourceCopied'), copyFailedLabel:ImageSaverI18n.t(lang,'downloads.copyFailed'), copyUnconfirmedLabel:ImageSaverI18n.t(lang,'downloads.copyUnconfirmed')};
        const uiMotion = prefs.uiMotion === 'full' || prefs.uiMotion === 'reduced' ? prefs.uiMotion : undefined;
        const reply = await chrome.tabs.sendMessage(target.tabId, { action: 'MEDIALATCH_NOTICE', notice: { ...options, ...sharing, ...(thumbnail ? {thumbnail} : {}), id: record.id, origin: target.origin, theme, corner, durationMs, ...(uiMotion ? {uiMotion} : {}) } }, { frameId: 0 }).catch(() => null);
        if (reply?.success === true && !thumbnail) void feedbackNoticePreviewChanged(null, record.id).catch(()=>{});
        return reply?.success === true;
      },
      getPrefs: () => chrome.storage.local.get({ notifySuccess: true }),
      // the saved interface language; an invalid or unreadable value leaves the notifier on the browser-language rule
      getLang: async () => (await chrome.storage.local.get({ uiLanguage: null }))?.uiLanguage,
      log: (...args) => console.warn('[MediaLatch] feedback:', ...args)
    })
  : async () => false;

// All-time statistics are the only sink of finished operations. Legacy history remains read-only.
const STATISTICS_OUTBOX_KEY = 'imageSaverStatisticsPendingV1';
var statistics = globalThis.MediaLatchStatistics && typeof indexedDB !== 'undefined'
  ? globalThis.MediaLatchStatistics.createStatistics({
      indexedDB,
      legacy: async () => (await chrome.storage.local.get('imageSaverHistoryV1')).imageSaverHistoryV1,
      // Read the persisted snapshots without waiting for manager recovery, which can itself deliver statistics.
      retained: async () => {
        const key = ImageSaverFeedbackTracker.STORAGE_KEY;
        const [queue, feedback, legacy] = await Promise.all([
          globalThis.MediaLatchDownloads?.database(indexedDB)?.get?.(),
          feedbackStorageArea()?.get(key), chrome.storage.local.get('imageSaverHistoryV1'),
        ]);
        return [
          ...(queue?.jobs || []).filter(job=>job.state==='complete' && job.op && !job.archived).map(job=>({ id: job.op, state: 'complete', createdAt: job.createdAt, updatedAt: job.updatedAt })),
          ...(Array.isArray(legacy?.imageSaverHistoryV1?.entries) ? legacy.imageSaverHistoryV1.entries : []),
          ...(Array.isArray(feedback?.[key]?.ops) ? feedback[key].ops : []),
        ];
      },
      isEnabled: async () => (await chrome.storage.local.get('historyEnabled')).historyEnabled === true,
      changed: () => { try { chrome.runtime.sendMessage({ action: 'STATISTICS_CHANGED' }).catch(() => {}); } catch (_) {} },
      // Contributions whose write failed wait here (aggregate-only items, see worker/statistics.js) because chrome.storage.session does not survive a browser restart.
      outbox: {
        get: async () => (await chrome.storage.local.get(STATISTICS_OUTBOX_KEY))[STATISTICS_OUTBOX_KEY],
        set: value => value ? chrome.storage.local.set({ [STATISTICS_OUTBOX_KEY]: value }) : chrome.storage.local.remove(STATISTICS_OUTBOX_KEY)
      },
      log: (...args) => console.warn('[MediaLatch] statistics:', ...args),
    }) : null;
// Snapshot old queue dates before completed rows can be dismissed. Failures remain retryable by statistics itself.
void statistics?.recover().catch(err => console.warn('[MediaLatch] statistics: replay failed', err && err.message));

if (typeof globalThis.ImageSaverFeedbackTracker?.createTracker === 'function') {
  feedbackTracker =globalThis.ImageSaverFeedbackTracker.createTracker({
    storage: {
      get: async (key) => {
        const area = feedbackStorageArea();
        if (!area) return null;
        const data = await area.get(key);
        return data ? data[key] : null;
      },
      set: async (key, value) => {
        const area = feedbackStorageArea();
        if (!area) throw Error('FEEDBACK_STORAGE_UNAVAILABLE');
        await area.set({ [key]: value });
      }
    },
    genId: () => `op-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
    getDownloadItem: async (id) => {
      // Only extension-owned download IDs are ever looked up (never a query over user history).
      if (!chrome.downloads?.search) return undefined;
      const items = await chrome.downloads.search({ id });
      return Array.isArray(items) && items.length ? items[0] : null;
    },
    getFileExportItem,
    peekEarlyTerminal: (id) => earlyTerminalDownloadStates.get(id),
    notify: (record, ...rest) => { dbg('notify', 'show', 'info', undefined, () => ({ state: record && record.state }), { op: record && record.id }); return feedbackNotifyRecord(record, ...rest); },
    onFinished: (record) => (statistics ? statistics.record(record) : false),
    onChange: () => { if (!toolbarBadge.flashing) restoreOrClearBadge(); try{chrome.runtime.sendMessage({action:'DOWNLOADS_CHANGED'}).catch(()=>{});}catch(_){} },
    log: (...args) => console.warn('[MediaLatch] feedback:', ...args)
  });
}

/** Unseen failed/interrupted operations, read from the same session storage the tracker persists to. */
async function getUnseenFailureCount() {
  try {
    const area = feedbackStorageArea();
    const key = globalThis.ImageSaverFeedbackTracker?.STORAGE_KEY;
    if (!area || !key) return 0;
    const stored = (await area.get(key))?.[key];
    const ops = Array.isArray(stored?.ops) ? stored.ops : [];
    return ops.map(FeedbackLib.sanitizeRecord).filter((r) => r && !r.seen && (r.state === 'failed' || r.state === 'interrupted')).length;
  } catch (_) {
    return 0;
  }
}

// DEBUG-MENU-01: every operation boundary is also a journal event (operation id, the click/attempt id when the caller has one).
async function fbBegin(info, tab, source) {
  if(info?.postingDraft){const id='post-op-'+crypto.randomUUID();postingFeedback.set(id,{...info,createdAt:Date.now()});return id;}

  let op = null;
  let noticeTarget;
  try { if (Number.isSafeInteger(tab?.id) && tab.id >= 0) noticeTarget = { tabId: tab.id, origin: new URL(tab.url).origin }; } catch (_) {}
  try { op = feedbackTracker ? await feedbackTracker.begin({ ...info, noticeTarget }) : null; } catch (_) { op = null; }
  const request=source && inlineRequests.get(source);
  if(request?.format && !op)throw Error('FEEDBACK_STORAGE_UNAVAILABLE');
  if(op && request){
    inlineOperations.set(op,request);
    request.operations.add(op);
    if(inlineOperations.size>1024)inlineOperations.delete(inlineOperations.keys().next().value);
  }
  dbg('op', 'begin', op ? 'start' : 'failed', op ? undefined : 'NO_RECORD', () => ({ site: info && info.site, pageHost: info && info.pageUrl, srcHost: info && info.sourceUrl }), { op: op || undefined, cid: info && info.cid });
  // a post batch item names its slot (info.slot, set only by the Save all handlers); the binding is stored before the queue sees the job
  if (op && info && info.slot) await batchBind(info.slot, op);
  return op;
}
async function fbSetAuthor(op, author) {
  if (!op || !author) return;
  await fbStage(op, 'resolving', {author});
  try { await downloadManager?.setAuthor(op, author); } catch (_) {}
}
async function fbSetPost(op, url) {
  if (!op) return;
  const postUrl = FeedbackLib.safePostUrl(url);
  if (!postUrl) return;
  const draft = postingFeedback.get(op);
  if (draft) {
    draft.postUrl = postUrl;
    return;
  }
  if (!feedbackTracker) return;
  try {
    if (await feedbackTracker.setPost(op, postUrl)) {
      dbg('op', 'post', 'info', undefined, { linked: true }, { op });
    }
  } catch (_) {}
}
async function fbStage(op, state, patch) {
  if(postingFeedback.has(op)){Object.assign(postingFeedback.get(op),patch || {});return;}
  if (!op || !feedbackTracker) return;
  dbg('op', 'stage', 'info', undefined, () => ({ state, type: patch && patch.expectedType, conversion: patch && patch.conversion, srcHost: patch && patch.sourceUrl }), { op });
  try { await feedbackTracker.stage(op, state, patch); } catch (_) {}
}
async function fbFail(op, info) {
  const draft=postingFeedback.get(op);
  if(draft){postingFeedback.delete(op);dbg('posting.inline','media','failed',dbgCode(info?.code) || 'MEDIA_FAILED',null,{cid:draft.cid});return;}
  if (!op || !feedbackTracker) return;
  dbg('op', 'fail', 'failed', dbgCode(info && info.code), () => ({ stage: info && info.stage, http: info && info.status, error: dbgCode(info && info.downloadError) }), { op });
  try { await feedbackTracker.fail(op, info); } catch (_) {}
}
async function fbCancel(op) {
  if(postingFeedback.has(op)){postingFeedback.delete(op);return;}
  if (!op || !feedbackTracker) return;
  dbg('op', 'cancel', 'info', 'USER_CANCELED', null, { op });
  try { await feedbackTracker.cancel(op); } catch (_) {}
}
async function fbDiscard(op) {
  if(postingFeedback.has(op)){postingFeedback.delete(op);return;}
  if (!op || !feedbackTracker) return;
  dbg('op', 'discard', 'skipped', 'DUPLICATE_OR_HANDED_OFF', null, { op });
  try { await feedbackTracker.discard(op); } catch (_) {}
}
async function fbAttach(op, downloadId, patch) {
  if(isFileExport(downloadId))return;
  if (!op || !feedbackTracker) return;
  const staged=downloadManager?.output(downloadId);
  if(staged)patch={...patch,output:{...patch?.output,...staged}};
  dbg('download', 'start', 'start', undefined, () => ({ downloadId, mime: patch && patch.output && patch.output.mime, type: patch && patch.output && patch.output.type }), { op });
  try { await feedbackTracker.attachDownload(op, downloadId, patch); } catch (_) {}
}
async function fbDownloadTerminal(downloadId, state, errorCode) {
  if (!feedbackTracker) return;
  dbg('download', state === 'complete' ? 'complete' : (state === 'cancelled' ? 'cancel' : 'interrupt'), state === 'complete' ? 'ok' : 'failed', dbgCode(errorCode), { downloadId, state });
  try { await feedbackTracker.downloadTerminal(downloadId, state, errorCode); } catch (_) {}
}
let thumbnailCache;
function managedPreviewJob(id,op){return downloadManager.ownsPreview(id,op);}
let downloadManagerBusy = false;
let downloadManagerRecovering = Boolean(globalThis.MediaLatchDownloads && typeof indexedDB !== 'undefined');
function managedOutput(job) {
  const mime = job.mime || job.expectedMime || '';
  const type = job.artifact ? 'unknown' : mime.startsWith('video/') ? 'video' : mime==='image/gif' ? 'gif' : 'pic';
  const frame = globalThis.MediaLatchFrameFiles?.jobId(job.source)===job.id && /_(\d{1,4})x(\d{1,4})\.png$/.exec(job.filename);
  return {mime,type,evidence:'verified_mime',sizeBytes:job.total,sizeKind:'measured',...(frame?{frameSize:`${frame[1]}×${frame[2]}`}:{})};
}
const downloadManager = globalThis.MediaLatchDownloads && typeof indexedDB !== 'undefined'
  ? MediaLatchDownloads.createManager({
    store:MediaLatchDownloads.database(indexedDB), alarms:chrome.alarms, id:()=>crypto.randomUUID(), sleep:ms=>new Promise(r=>setTimeout(r,ms)),
    initialized:()=>{
      downloadManagerRecovering=false;void restoreOrClearBadge();void closeOffscreenDocument().catch(()=>{});
      if(thumbnailCache)void downloadManager.list().then(s=>Promise.all([thumbnailCache.prune(s.jobs),downloadManager.previewJobs().then(jobs=>MediaLatchThumbnails.originals(indexedDB).prune(jobs))])).catch(()=>{});
    },
    activity:on=>{downloadManagerBusy=on;void restoreOrClearBadge();if(!on)void closeOffscreenDocument().catch(()=>{});},
    changed:change=>{void restoreOrClearBadge();try{chrome.runtime.sendMessage({action:'DOWNLOADS_CHANGED',...(change?{change}:{})}).catch(()=>{});}catch(_){}},
    batchChanged:summary=>batchNoticeChanged(summary),
    stage:async (job,signal)=>{
      await Promise.all([ensureOffscreenDocument(),job.artifact?.kind==='zip' && ensureDnrRulesReady().catch(()=>{throw Error('PIXIV_DNR_FAILED');})]);
      if(signal.aborted)throw Error('CANCELLED');
      const attempt=crypto.randomUUID();stagingAttempts.set(job.id,attempt);
      const abort=()=>{void offscreenRequest({action:'STAGING_ABORT',id:job.id,attempt}).catch(()=>{});};
      signal.addEventListener('abort',abort,{once:true});
      try{
        if(signal.aborted)throw Error('CANCELLED');
        const res=await offscreenRequest({action:'STAGING_PREPARE',job:{...job,attempt}});
        if(!res?.success)throw Object.assign(Error(res?.error || 'STAGING_FAILED'),{retryAt:res?.retryAt});return res;
      }finally{signal.removeEventListener('abort',abort);if(stagingAttempts.get(job.id)===attempt)stagingAttempts.delete(job.id);}
    },
    stop:async id=>{await ensureOffscreenDocument();await offscreenRequest({action:'STAGING_ABORT',id});},
    verify:async j=>{
      const owner=acquireOffscreenTask();
      try{await ensureOffscreenDocument();const res=await offscreenRequest({action:'STAGING_VERIFY',id:j.id,size:j.total,mime:j.mime,...(j.converted===true?{converted:true}:{}),...(j.artifact?{artifact:j.artifact}:{})});
        if(!res?.success || typeof res.valid!=='boolean')throw Error(res?.error || 'STAGING_FAILED');return res.valid;}
      finally{await releaseOffscreenTask(owner);}
    },
    fileUrl:async (id,mime,job)=>{
      const previewToken=thumbnailCache?.begin(id,job.op) || '';
      try{
        await ensureOffscreenDocument();const res=await offscreenRequest({action:'STAGING_URL',id,mime,...(job.converted===true?{converted:true}:{}),previewToken,previewOp:job.directoryId || job.destination?'':job.op});
        if(!res?.success)throw Error(res?.error || 'STAGING_FAILED');return res.url;
      }catch(e){void thumbnailCache?.finish(previewToken,null).catch(()=>{});throw e;}
    },
    remove:async (id,keepFrame)=>{
      const owner=acquireOffscreenTask();
      try{await ensureOffscreenDocument();const res=await offscreenRequest({action:'STAGING_REMOVE',id,...(keepFrame?{keepFrame:true}:{})});
        if(!res?.success)throw Error(res?.error || 'STAGING_FAILED');}
      finally{await releaseOffscreenTask(owner);}
    },
    abort:async id=>{await offscreenRequest({action:'STAGING_ABORT',id});},
    export:async(url,filename,j)=>{
      if(j.destination){
        // The pinned account must still be usable before any upload starts; the uploader gets only what it needs, never the source URL.
        const why=await cloudAccounts?.refusal(j.destination.provider);if(why || !cloudAccounts)throw Error(why || 'CLOUD_UNSUPPORTED');
        await ensureOffscreenDocument();const r=await offscreenRequest({action:'STAGING_CLOUD_EXPORT',job:{id:j.id,op:j.op,filename:j.filename,total:j.total,mime:j.mime,...(j.converted===true?{converted:true}:{}),destination:j.destination},url});
        if(!r?.success)throw Error(r?.error || 'CLOUD_UPLOAD_FAILED');return r.id;
      }
      if(!j.directoryId)return chrome.downloads.download({url,filename,saveAs:false,conflictAction:'uniquify'});await ensureOffscreenDocument();const r=await offscreenRequest({action:'STAGING_DIRECTORY_EXPORT',job:j,url});if(!r?.success)throw Error(r?.error || 'DIRECTORY_WRITE_FAILED');return r.id;},
    resume:async(id,url)=>{
      if(!isCloudExport(id))return;
      await ensureOffscreenDocument();const r=await offscreenRequest({action:'STAGING_CLOUD_RESUME',id,url});if(!r?.success)throw Error(r?.error || 'CLOUD_UPLOAD_FAILED');
    },
    search:async(id,url)=>{
      if(isCloudExport(id) || (!Number.isInteger(id) && cloudStore && await cloudStore.byUrl(url)))return searchCloudExport(id,url);
      if(isFileExport(id) || (!Number.isInteger(id) && directoryStore && await directoryStore.byUrl(url)))return searchDirectoryExport(id,url);
      const items=await chrome.downloads.search(Number.isInteger(id)?{id}:{url});
      return items.find(x=>x.byExtensionId===chrome.runtime.id && (Number.isInteger(id) || x.url===url)) || null;
    },
    markPublished:async j=>{
      const owner=acquireOffscreenTask();
      try{
        await ensureOffscreenDocument();
        const r=await offscreenRequest({action:'STAGING_TELEGRAM_CONFIRM_EXPORT',id:'cloud:'+j.id,op:j.op,destination:j.destination});
        if(!r?.success)throw Error(r?.error || 'EXPORT_UNCERTAIN');
        return r.item;
      }finally{await releaseOffscreenTask(owner);}
    },
    cancelExport:id=>isCloudExport(id)?offscreenRequest({action:'STAGING_ABORT',id:id.slice(6)}):isFileExport(id)?offscreenRequest({action:'STAGING_ABORT',id:id.slice(5)}):chrome.downloads.cancel(id),
    dismiss:async j=>{if(j.op)await feedbackTracker.clearFinished(j.op);},
    forget:async j=>{try{await directoryStore?.forget('file:'+j.id);await cloudStore?.forget('cloud:'+j.id);}finally{await Promise.allSettled([thumbnailCache?.forget(j.id),MediaLatchThumbnails.originals(indexedDB).remove(j.id)]);}},
    newAttempt:async j=>{
      const old=await feedbackTracker?.get(j.op).catch(()=>null);
      // Keep the previous terminal target before replacing this slot's operation, including after a worker restart.
      if(j.batch && old?.noticeTarget && FeedbackLib.isTerminal(old.state) && !batchNoticeDelivered.has(j.batch.id))batchNoticeRemember(j.batch.id,{record:old});
      const m = j.mime || j.expectedMime || '';
      return fbBegin({sourceUrl:j.source,site:fbAttemptSite(j,old),postUrl:old?.postUrl || j.postUrl,author:j.author || old?.author,expectedType:j.artifact?'unknown':m.startsWith('video/')?'video':m==='image/gif'?'gif':'image'},old?.noticeTarget?{id:old.noticeTarget.tabId,url:old.noticeTarget.origin}:undefined);
    },
    recoverAttempt:async j=>{
      const old=await feedbackTracker?.get(j.op);
      const m = j.mime || j.expectedMime || '';
      return old && (!FeedbackLib.isTerminal(old.state) || old.state==='complete')?j.op:fbBegin({sourceUrl:j.source,site:fbAttemptSite(j,old),postUrl:old?.postUrl || j.postUrl,author:j.author || old?.author,expectedType:j.artifact?'unknown':m.startsWith('video/')?'video':m==='image/gif'?'gif':'image'},old?.noticeTarget?{id:old.noticeTarget.tabId,url:old.noticeTarget.origin}:undefined);
    },
    attach:async(j,id)=>isFileExport(id)?fbStage(j.op,'saving',{output:managedOutput(j)}):fbAttach(j.op,id,{filename:j.filename,output:managedOutput(j)}),
    confirm:async(j,item)=>feedbackTracker?.confirmExport({id:j.op,createdAt:j.createdAt,site:j.site,author:j.author,exportId:j.downloadId},item,managedOutput(j)),
    complete:async(j,item)=>{cloudUploadSettled(j,true);return isFileExport(j.downloadId)?feedbackTracker?.completeFile(j.op,item,managedOutput(j)):fbDownloadTerminal(j.downloadId,'complete');},
    failed:async j=>{void thumbnailCache?.forget(j.id).catch(()=>{});cloudUploadSettled(j,false);return j.state==='cancelled'?fbCancel(j.op):fbFail(j.op,{stage:j.prepared?'save':'download',code:j.error});},
    error:()=>dbg('manager','queue','failed','STORAGE_FAILED'),
    timing:(j,t)=>dbg('manager','timing','info',undefined,t,{op:j.op})
  }) : null;
if(downloadManager && globalThis.MediaLatchThumbnails) {
  thumbnailCache=MediaLatchThumbnails.create({
    store:MediaLatchThumbnails.database(indexedDB),id:()=>crypto.randomUUID(),
    acquire:()=>acquireOffscreenTask(),release:owner=>releaseOffscreenTask(owner),belongs:managedPreviewJob,
    changed:(id,op)=>{try{chrome.runtime.sendMessage({action:'THUMBNAIL_CHANGED',id,op}).catch(()=>{});}catch{} void feedbackNoticePreviewChanged(id,op).catch(()=>{});}
  });
}
if(chrome.runtime?.onMessage?.addListener)chrome.runtime.onMessage.addListener((m,sender,respond)=>{
  if(m?.action==='THUMBNAIL_RESULT') {
    if(sender?.id!==chrome.runtime.id || sender.tab || sender.url!==chrome.runtime.getURL('offscreen.html'))return false;
    Promise.resolve(thumbnailCache?.finish(m.token,m.data,m.large,m.hash)).then(()=>respond({success:true}),()=>respond({success:false}));return true;
  }
  if(m?.action!=='THUMBNAIL_GET' && m?.action!=='SIMILAR_IMAGES')return false;
  if(sender?.id!==chrome.runtime.id || !['popup/popup.html','popup/quick.html'].some(p=>sender.url?.split(/[?#]/)[0]===chrome.runtime.getURL(p))){respond({success:false});return false;}
  if(m.action==='SIMILAR_IMAGES'){
    (async()=>{const snapshot=await downloadManager.list(),matches=await thumbnailCache.similar(m.id,m.op,snapshot.jobs),current=(await downloadManager.list()).jobs.filter(j=>j.state==='complete' && !j.archived);if(!current.some(j=>j.id===m.id && j.op===m.op))return [];return matches.filter(r=>current.some(j=>j.id===r.id && j.op===r.op));})().then(matches=>respond({success:true,matches}),()=>respond({success:false,matches:[]}));return true;
  }
  (async()=>{
    if(m.large!==true)return thumbnailCache?.get(m.id,m.op);
    const cached=await thumbnailCache?.get(m.id,m.op,true);if(cached)return cached;
    if(!await thumbnailCache?.get(m.id,m.op))return null;
    const token=thumbnailCache.begin(m.id,m.op);if(!token)return thumbnailCache.get(m.id,m.op);
    try{await ensureOffscreenDocument();const result=await offscreenRequest({action:'STAGING_THUMBNAIL',id:m.id,op:downloadManager.previewOperation(m.id,m.op) || m.op});await thumbnailCache.finish(token,MediaLatchThumbnails.valid(result?.large,true)?result?.data:null,result?.large,result?.hash);}
    catch{await thumbnailCache.finish(token,null);}
    return await thumbnailCache.get(m.id,m.op,true) || thumbnailCache.get(m.id,m.op);
  })().then(data=>respond({success:true,data:data || null}),()=>respond({success:false}));return true;
});
downloadManager?.ready.catch(()=>dbg('manager','load','failed','STORAGE_FAILED'));
// Cloud destinations. Status and choosing the destination: the full page and the toolbar popup. Connect, token connect and disconnect: the full page only
// (never the web-accessible preview frame or a content script). The credential check below is the only place a credential crosses a message, and it
// only travels page -> worker (CLOUD_CONNECT_TOKEN) or worker -> uploader on request (CLOUD_TOKEN); no response ever carries one back to a page.
if(chrome.runtime?.onMessage?.addListener)chrome.runtime.onMessage.addListener((m,sender,respond)=>{
  const action=m?.action;
  if(action==='CLOUD_TELEGRAM_PIN'){
    const page=sender?.url?.split(/[?#]/)[0];
    const embedded=page===chrome.runtime.getURL('')+'popup/preview.html';
    if(sender?.id!==chrome.runtime.id || !cloudAccounts || !embedded && !['popup/popup.html','popup/quick.html'].some(path=>page===chrome.runtime.getURL(path))){respond({success:false,error:'FORBIDDEN'});return false;}
    (async()=>{
      if(embedded)await postOverlays.authorize(m,sender);
      return {success:true,pins:await cloudAccounts.pinChannel(m.channel,m.pinned)};
    })().then(respond,e=>respond({success:false,error:MediaLatchCloud.code(e,'CLOUD_FAILED')}));
    return true;
  }
  if(!['CLOUD_STATUS','CLOUD_SELECT','CLOUD_CONNECT','CLOUD_CONNECT_TOKEN','CLOUD_CONNECT_MEGA','CLOUD_CONNECT_TELEGRAM','CLOUD_CONNECT_TELEGRAM_ACCOUNT','CLOUD_CONNECT_TELEGRAM_PHONE','CLOUD_TELEGRAM_LOGIN_STATUS','CLOUD_TELEGRAM_LOGIN_CODE','CLOUD_TELEGRAM_LOGIN_RESEND','CLOUD_TELEGRAM_LOGIN_PASSWORD','CLOUD_TELEGRAM_CHANNEL','CLOUD_TELEGRAM_CHANNELS_REFRESH','CLOUD_TELEGRAM_DELIVERY','CLOUD_CANCEL','CLOUD_DISCONNECT','CLOUD_CAPACITY_REFRESH','CLOUD_TOKEN'].includes(action))return false;
  const own=sender?.id===chrome.runtime.id,page=sender?.url?.split(/[?#]/)[0];
  const full=own && page===chrome.runtime.getURL('popup/popup.html'),quick=own && page===chrome.runtime.getURL('popup/quick.html');
  const quickCapacity=quick && action==='CLOUD_CAPACITY_REFRESH' && typeof m.force==='boolean' && MediaLatchCloud.isProvider(m.provider) && m.provider!=='telegram';
  const allowed=action==='CLOUD_TOKEN'?own && !sender.tab && sender.url===chrome.runtime.getURL('offscreen.html'):['CLOUD_STATUS','CLOUD_SELECT','CLOUD_TELEGRAM_CHANNEL','CLOUD_TELEGRAM_CHANNELS_REFRESH','CLOUD_TELEGRAM_DELIVERY'].includes(action)?full || quick:full || quickCapacity;
  if(!allowed || !cloudAccounts){respond({success:false,error:'FORBIDDEN'});return false;}
  (async()=>{
    if(action==='CLOUD_STATUS')return {success:true,...await cloudAccounts.status()};
    if(action==='CLOUD_SELECT'){
      await cloudAccounts.select(m.backend);
      try{return {success:true,...await cloudAccounts.status()};}
      catch(_){return {success:true,backend:m.backend,providers:[],unavailable:true};}
    }
    // `info` (Yandex storage-information consent) is validated by the account module: absent or exactly true, never another provider.
    if(action==='CLOUD_CONNECT'){await cloudAccounts.connect(m.provider,m.info);return {success:true,...await cloudAccounts.status()};}
    if(action==='CLOUD_CONNECT_TOKEN'){await cloudAccounts.connectToken(m.provider,m.token);return {success:true,...await cloudAccounts.status()};}
    if(action==='CLOUD_CONNECT_MEGA'){await cloudAccounts.connectMega(m.credentials);return {success:true,...await cloudAccounts.status()};}
    if(action==='CLOUD_CONNECT_TELEGRAM'){
      const telegramLogout=await cloudAccounts.connectTelegram(m.token,m.channel);
      return {success:true,...await cloudAccounts.status(),telegramLogout};
    }
    if(action==='CLOUD_CONNECT_TELEGRAM_ACCOUNT' || action==='CLOUD_CONNECT_TELEGRAM_PHONE'){
      const byPhone=action==='CLOUD_CONNECT_TELEGRAM_PHONE';
      if(byPhone && typeof m.phone!=='string')throw Error('CLOUD_TELEGRAM_PHONE_INVALID');
      if(!byPhone && m.phone!==undefined)throw Error('CLOUD_TELEGRAM_PHONE_RELOAD');
      const telegramLogout=await cloudAccounts.connectTelegramAccount({apiId:m.apiId,apiHash:m.apiHash,phone:byPhone?m.phone:undefined});
      return {success:true,...await cloudAccounts.status(),telegramLogout};
    }
    if(action==='CLOUD_TELEGRAM_LOGIN_STATUS')return {success:true,...await cloudAccounts.telegramLoginStatus()};
    if(action==='CLOUD_TELEGRAM_LOGIN_CODE'){await cloudAccounts.telegramLoginCode(m.code);return {success:true};}
    if(action==='CLOUD_TELEGRAM_LOGIN_RESEND'){await cloudAccounts.telegramLoginResend();return {success:true};}
    if(action==='CLOUD_TELEGRAM_LOGIN_PASSWORD'){await cloudAccounts.telegramLoginPassword(m.password);return {success:true};}
    if(action==='CLOUD_TELEGRAM_CHANNEL'){await cloudAccounts.selectChannel(m.channel);return {success:true,...await cloudAccounts.status()};}
    if(action==='CLOUD_TELEGRAM_CHANNELS_REFRESH'){await cloudAccounts.refreshTelegramChannels(m.force);return {success:true,...await cloudAccounts.status()};}
    if(action==='CLOUD_TELEGRAM_DELIVERY'){await cloudAccounts.selectTelegramDelivery(m.delivery);return {success:true,...await cloudAccounts.status()};}
    if(action==='CLOUD_CANCEL'){await cloudAccounts.cancel(m.provider);return {success:true,...await cloudAccounts.status()};}
    if(action==='CLOUD_DISCONNECT'){
      const telegramLogout=await cloudAccounts.disconnect(m.provider);
      return {success:true,...await cloudAccounts.status(),...(telegramLogout?{telegramLogout}:{})};
    }
    // Automatic popup reads use the cache. Manual refresh can bypass it for the selected disk only.
    if(action==='CLOUD_CAPACITY_REFRESH'){
      if(quick && m.provider!==await cloudAccounts.backend())return {success:false,error:'FORBIDDEN'};
      return {success:true,...await cloudAccounts.capacity(m.provider,m.force)};
    }
    return {success:true,token:await cloudAccounts.token(m.provider,m.account,m.issuer,m.force===true)};
  })().then(respond,e=>respond({success:false,error:MediaLatchCloud.code(e,'CLOUD_FAILED')}));
  return true;
});

async function searchCloudExport(id,url){
  const owner=acquireOffscreenTask();try{await ensureOffscreenDocument();const r=await offscreenRequest({action:'STAGING_CLOUD_SEARCH',id,url});if(!r?.success)throw Error(r?.error || 'CLOUD_UPLOAD_FAILED');return r.item;}finally{await releaseOffscreenTask(owner);}
}
// Feedback and the transfer manager recover the same private receipt, so restart never invents a second operation.
async function getFileExportItem(op){
  const directory=await directoryStore?.byOp(op),r=directory || await cloudStore?.byOp(op);
  if(!r)return null;
  const item=await (directory?searchDirectoryExport(r.id,r.exportUrl):searchCloudExport(r.id,r.exportUrl));
  return item?{...item,output:{mime:r.mime,evidence:'verified_mime',type:r.mime?.startsWith('video/')?'video':r.mime==='image/gif'?'gif':'pic',sizeBytes:r.size,sizeKind:'measured'}}:null;
}
async function searchDirectoryExport(id,url){
  const owner=acquireOffscreenTask();try{await ensureOffscreenDocument();const r=await offscreenRequest({action:'STAGING_DIRECTORY_SEARCH',id,url});if(!r?.success)throw Error(r?.error || 'DIRECTORY_WRITE_FAILED');return r.item;}finally{await releaseOffscreenTask(owner);}
}
// Job id -> the offscreen staging attempt the worker currently awaits (its progress is the only one accepted).
const stagingAttempts=new Map();
// `capturedDirectoryId` is the destination the save captured with its folder/name policy (getSavingSettings): one save, one destination, even if
// the preference changes while it is prepared. A string (including '' = browser Downloads) is honoured; anything else is "no snapshot" and reads the
// current preference, so a chosen-folder save is never turned into a Downloads save by a missing value.
// `capturedDestination` is the same for the storage backend: null = this PC, an explicit cloud object, or a refusal; undefined reads the current preference.
// A selected cloud that cannot take the save is refused with its own code and never becomes a PC save.
async function managedDownload(options, feedbackOp=null, mime='', maxBytes=0, selectedPage='', capturedDirectoryId=undefined, capturedDestination=undefined, artifacts=null) {
  if (!options.url.startsWith('blob:') && !options.url.startsWith('data:') && !globalThis.MediaLatchFrameFiles?.jobId(options.url) && !MediaLatchSources.allows(options.url, selectedPage)) throw Error('INVALID_SOURCE');
  if (options.fallbackUrl && (artifacts || typeof options.fallbackUrl!=='string' || !MediaLatchSources.allows(options.fallbackUrl,selectedPage))) throw Error('INVALID_SOURCE');
  // Offline legacy harnesses omit IndexedDB; the installed extension always uses the durable queue.
  let destination=capturedDestination===undefined?(cloudAccounts?await cloudAccounts.capture():null):capturedDestination;
  if(destination?.kind==='posting'){
    const record=postingFeedback.get(feedbackOp);
    if(record?.postUrl)await postingStore.change(destination.draftId,p=>{if(!p || !p.collecting)throw Error('POST_CHANGED');if(!p.items.length){p.source=MediaLatchPosts.source(record.postUrl);if(destination.recaptured)return p;const author=FeedbackLib.safeAuthor(record.site,record.author);if(author){p.author=FeedbackLib.authorLabel(record.site,author);p.authorProfile=FeedbackLib.authorProfileUrl(record.site,author);p.creditMode='linked_author';}try{const u=new URL(p.source);if(/^(www\.)?(x|twitter)\.com$/.test(u.hostname) && /^\/[\w]{1,30}\/status\//.test(u.pathname)){p.author=u.pathname.split('/')[1];p.authorProfile=p.authorProfile || 'https://x.com/'+p.author;p.creditMode='linked_author';}}catch{}}return p;});
    try{return await posts.capture(destination.draftId,{source:options.url,filename:options.filename,expectedMime:mime,maxBytes,selectedPage,index:destination.index});}
    catch(error){dbg('posting.inline','stage','failed','STAGE_FAILED',{error:dbgCode(error?.message)},{cid:record?.cid});throw error;}
    finally{postingFeedback.delete(feedbackOp);}
  }
  if(destination?.kind==='refused')throw Error(MediaLatchCloud.CODES.includes(destination.code)?destination.code:'CLOUD_NOT_CONNECTED');
  if(destination && !MediaLatchCloud.validDestination(destination))throw Error('INVALID_DESTINATION');
  if(destination && !downloadManager)throw Error('CLOUD_UNSUPPORTED');
  const saveDirectoryId=destination?'':typeof capturedDirectoryId==='string' ? capturedDirectoryId : (await chrome.storage.local.get({saveDirectoryId:''})).saveDirectoryId||'';
  if(!downloadManager){if(artifacts)throw Error('STAGING_FAILED');if(saveDirectoryId)throw Error('DIRECTORY_ACCESS_REQUIRED');const {fallbackUrl,...nativeOptions}=options;return chrome.downloads.download({...nativeOptions,conflictAction:'uniquify'});}
  // Only the admitting origin is needed by delayed staging; do not persist its full page URL.
  let selectedOrigin='';try{selectedOrigin=new URL(selectedPage).origin;}catch(_){}
  const record=feedbackOp ? await feedbackTracker?.get(feedbackOp).catch(()=>null) : null;
  const inline=inlineOperations.get(feedbackOp);
  const imageConversion=!mime || ['image/webp','image/avif'].includes(mime)
    ? (await chrome.storage.local.get({imageConversion:'original'}).catch(()=>({imageConversion:'original'}))).imageConversion : 'original';
  return downloadManager.enqueue(options,{imageConversion,op:feedbackOp,createdAt:record?.createdAt,mime,maxBytes,site:record?.site || fbSiteOf(selectedOrigin,''),author:record?.author,postUrl:record?.postUrl,selectedPage:selectedOrigin,directoryId:saveDirectoryId,...(destination?{destination}:{}),...(inline?{inlineKey:inline.key,inlineAttempt:inline.attempt,inlineTotal:inline.total,inlineFormat:inline.format}:{}),...artifacts});
}
// Post batches (MANAGER-BATCH-PROGRESS-01; model in worker/download_manager.js). Best effort: a batch that cannot be recorded never stops,
// delays or changes a save, and batch data never reaches a fetch decision.
async function batchOpen(site, count, partial = false) {
  try { const id = downloadManager ? await downloadManager.openBatch(site, count, partial) : null; return id ? { id } : null; } catch (_) { return null; }
}
const batchRef = (batch, i) => (batch ? { id: batch.id, i } : undefined);
// A refused binding write keeps its association in memory (the manager does it inside bindSlot; keepSlot repeats it if the call failed for another reason).
async function batchBind(ref, op) {
  try { await downloadManager?.bindSlot(ref, op); } catch (_) { try { await downloadManager.keepSlot(ref, op); } catch (_) {} }
}
// After a slot's item ended: a slot with a job is decided by the job (saved only when the browser or the chosen folder confirmed the
// file). Otherwise its operation tells: failed/interrupted -> failed, cancelled -> cancelled; no operation, or one that was discarded as
// a duplicate request (no record left), is `none` (skipped for an item, failed for a refusal). An operation still in progress stays open
// until its job or a restart settles it.
async function batchSettle(ref, none = 'skipped') {
  if (!ref || !downloadManager) return;
  try {
    const slot = downloadManager.slotInfo(ref);
    if (!slot || slot.job || !['pending', 'active'].includes(slot.state)) return;
    const rec = slot.op ? await feedbackTracker?.get(slot.op) : null;
    const state = !slot.op || !rec ? none : rec.state === 'complete' ? 'saved' : rec.state === 'cancelled' ? 'cancelled' : rec.state === 'failed' || rec.state === 'interrupted' ? 'failed' : null;
    if (state) await downloadManager.settleSlot(ref, state);
  } catch (_) {}
}
async function batchClose(batch) {
  try { if (batch) await downloadManager?.closeBatch(batch.id); } catch (_) {}
}
// MANAGER-BATCH-CANCEL-01: has "Cancel remaining" been accepted (committed) for the batch of this slot? It only ever STOPS work: the answer is never a reason
// to fetch, save or bind anything. The command itself is not wrapped here: a refused write reaches the manager page as an error.
async function batchStopped(ref) {
  try { return Boolean(ref && downloadManager && await downloadManager.stopped(ref)); } catch (_) { return false; }
}
// Page notice of a post batch (MANAGER-BATCH-NOTICES-01): ONE card per batch, whose text is the manager's canonical slot counts. The manager
// calls batchNoticeChanged after every saved change of a batch's counts (a confirmed save, a failure, a cancellation, a skipped duplicate, a
// restart reconciliation), so the notice follows the same state as the popup, never a timer, a page URL or a count of its own. Delivery
// reuses the one-card transport and its checks (the original tab and origin of a record of the batch); nothing is read from the page.
async function batchMemberOp(op) {
  try {
    if (!downloadManager || typeof op !== 'string') return false;
    await downloadManager.ready;
    return Boolean(downloadManager.isBatchOp?.(op));
  } catch (_) { return false; }
}
// One delivery at a time per batch: a newer count is read when the running one ends, so a card never goes back to an older count.
const batchNoticeRuns = new Map();
// Last delivered count/target also lets retry progress retire an error when no slot currently has a terminal operation.
const batchNoticeDelivered = new Map();
function batchNoticeRemember(id, value) {
  batchNoticeDelivered.set(id, value);
  if (batchNoticeDelivered.size > 100) batchNoticeDelivered.delete(batchNoticeDelivered.keys().next().value);
}
function batchNoticeChanged(summary) {
  if (!summary || typeof summary.id !== 'string') return;
  const run = batchNoticeRuns.get(summary.id);
  if (run) { run.again = true; return; }
  const state = { again: false };
  batchNoticeRuns.set(summary.id, state);
  (async () => {
    try { do { state.again = false; await batchNoticeDeliver(summary.id); } while (state.again); }
    catch (_) { /* a notice is best effort: the manager and the badge keep the result */ }
    finally { batchNoticeRuns.delete(summary.id); }
  })();
}
async function batchNoticeDeliver(id) {
  const batch = await downloadManager?.batchSummary(id);
  if (!batch || !feedbackTracker || typeof feedbackNotifier.batch !== 'function') return;
  const previous = batchNoticeDelivered.get(id);
  const key = [batch.saved, batch.failed, batch.cancelled, batch.skipped, batch.remaining, FeedbackLib.authorLabel(batch.site, batch.author)].join('/');
  if (previous?.key === key) return;
  const ops = new Set(batch.ops);
  // The newest finished member supplies the original tab/origin; a retry can retain the last delivered target.
  const record = (await feedbackTracker.list()).filter((r) => ops.has(r.id) && FeedbackLib.isTerminal(r.state) && r.noticeTarget).sort((a, b) => b.updatedAt - a.updatedAt)[0] || previous?.record;
  if (record && await feedbackNotifier.batch(batch, record)) {
    batchNoticeRemember(id, {key, record});
  }
}
