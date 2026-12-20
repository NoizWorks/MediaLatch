// background.js - Service Worker for MediaLatch extension (v2.0.0)
// Universal modular architecture for downloading maximum resolution images across the web

// Classic worker dependencies share a global scope. Runtime modules load next to the state they need to preserve initialization
// and listener registration order.
if (typeof importScripts === 'function') {
  importScripts('lib/folder_path.js');       // download-folder rules shared with the settings page
  importScripts('lib/sites.js'); importScripts('lib/booru_inline.js');
  importScripts('lib/i18n.js');              // English / Russian interface text (notifications follow the saved language)
  importScripts('lib/feedback.js');          // operation records, summaries and reports (pure)
  importScripts('worker/feedback_tracker.js');  // the operation tracker and notifier
  importScripts('worker/statistics.js');        // all-time statistics
  importScripts('lib/thumbnails.js');           // bounded private local previews
  importScripts('worker/download_manager.js');  // the durable queued acquisition manager
  importScripts('lib/export_directory.js');  // the chosen-folder export store
  importScripts('lib/cloud_destination.js'); // cloud destination object, exact vendor endpoints, error catalogue
  importScripts('lib/cloud_config.js');      // public OAuth application identifiers (empty until configured)
  importScripts('lib/posting_store.js');
  importScripts('lib/vk.js');
  importScripts('lib/vk_store.js');
  importScripts('worker/vk_accounts.js');
  importScripts('worker/posting.js');
  importScripts('worker/posting_overlay.js');
  importScripts('lib/cloud_store.js');       // private cloud accounts, receipts and folder cache
  importScripts('lib/cloud_http.js');        // bounded provider HTTP
  importScripts('lib/cloud_drive.js');       // Google Drive client (identity and token checks run here)
  importScripts('lib/cloud_yandex.js');      // Yandex Disk client
  importScripts('lib/cloud_mega.js');        // isolated MEGA crypto bridge
  importScripts('lib/cloud_telegram.js');    // explicit Telegram channel destinations
  importScripts('worker/cloud_accounts.js'); // accounts, destination preference, capture and the uploader's token provider
  importScripts('lib/debug_journal.js');     // the opt-in debug journal
  importScripts('worker/media_format.js');      // MIME, signatures, extensions and media classification
  importScripts('worker/download_paths.js');    // file names, folder layout and authors
  importScripts('lib/media_sources.js');    // shared privileged URL admission
  importScripts('lib/pinterest.js');
  importScripts('worker/pinterest.js');
  importScripts('lib/media_guard.js');      // log redaction, the protected-host allowlist and the signature check, shared with the offscreen document
  importScripts('worker/candidates.js');        // candidate addresses, groups, scoring and the image probe
  importScripts('worker/site_resolvers.js');    // site resolvers (X, Pixiv, Reddit, Zerochan, Sankaku, Pawchive, ...)
  importScripts('worker/booru_resolvers.js'); importScripts('worker/booru_inline.js');
  importScripts('worker/page_selection.js');    // functions injected into the clicked frame: owner admission, context target, DOM metadata
  importScripts('worker/media_search.js');     // preview for the native Find original action
  importScripts('worker/x_recovery.js');        // X selected-player recovery from the owning post
  importScripts('worker/providers.js');  // selected-media resolution and the original-media plan
  importScripts('worker/toolbar_badge.js');     // the serialized toolbar badge and theme icon
  importScripts('worker/pipeline.js');   // plan execution, verification and export
  importScripts('worker/offscreen.js');  // the offscreen document lifetime
  importScripts('worker/media_choice.js');
  importScripts('worker/animation.js');  // GIF conversion policy and Reddit HLS assembly
}
const FolderPath = globalThis.ImageSaverFolderPath;
const FeedbackLib = globalThis.ImageSaverFeedback;
const directoryStore=typeof indexedDB!=='undefined' && globalThis.MediaLatchDirectory?MediaLatchDirectory.database(indexedDB):null;
const cloudStore=typeof indexedDB!=='undefined' && globalThis.MediaLatchCloudStore?MediaLatchCloudStore.database(indexedDB):null;
// The Store package sets this constant at build time. Registered OAuth clients are bound to its extension ID.
const storeIdentityMatches=typeof MEDIALATCH_STORE_EXTENSION_ID==='undefined' || chrome.runtime.id===MEDIALATCH_STORE_EXTENSION_ID;
const isCloudExport=id=>globalThis.MediaLatchCloud?.isCloudId(id)===true;
// A private export receipt (chosen folder or cloud account), as opposed to a native integer browser download id.
const isFileExport=id=>globalThis.MediaLatchDirectory?.isExportId(id)===true || isCloudExport(id);
// A confirmed cloud upload (`confirmed`) or a failed member of an album asks the capacity cache for its one follow-up read. Detached: it cannot delay or fail a save,
// and an album (batch) with unfinished slots waits for its last member, so a batch costs one read. (Recovery replays `complete` in a worker with no cache: a no-op.)
function cloudUploadSettled(j,confirmed){
  if(!cloudAccounts || !j?.destination || (confirmed?!isCloudExport(j.downloadId):!j.batch))return;
  void (async()=>{
    try{
      if(j.batch){const b=await downloadManager?.batchSummary(j.batch.id);if(b && b.remaining>0)return;}
      cloudAccounts.uploaded(j.destination);
    }catch(_){}
  })();
}
async function megaAccountRequest(operation,input,{signal}={}){
  if(signal?.aborted)throw Error('CLOUD_CONNECT_CANCELLED');
  const owner=acquireOffscreenTask(),id=crypto.randomUUID();
  const cancel=()=>{void offscreenRequest({action:'STAGING_MEGA_CANCEL',id}).catch(()=>{});};
  try{
    await ensureOffscreenDocument();if(signal?.aborted)throw Error('CLOUD_CONNECT_CANCELLED');
    signal?.addEventListener('abort',cancel,{once:true});
    const res=await offscreenRequest({action:'STAGING_MEGA_ACCOUNT',id,operation,input});
    if(!res?.success)throw Error(MediaLatchCloud.CODES.includes(res?.error)?res.error:'CLOUD_UNAVAILABLE');
    return res.result;
  }finally{signal?.removeEventListener('abort',cancel);await releaseOffscreenTask(owner);}
}
async function telegramAccountRequest(operation,input,{signal}={}){
  if(signal?.aborted)throw Error('CLOUD_CONNECT_CANCELLED');
  const owner=acquireOffscreenTask();
  const cancel=()=>{void offscreenRequest({action:'STAGING_TELEGRAM_ACCOUNT',operation:'cancel',input:{id:input.id}}).catch(()=>{});};
  try{
    await ensureOffscreenDocument();
    if(signal?.aborted)throw Error('CLOUD_CONNECT_CANCELLED');
    if(operation==='login' || operation==='login-phone')signal?.addEventListener('abort',cancel,{once:true});
    const res=await offscreenRequest({action:'STAGING_TELEGRAM_ACCOUNT',operation,input});
    if(operation==='login-phone' && res?.error==='CLOUD_PROTOCOL')throw Error('CLOUD_TELEGRAM_PHONE_RELOAD');
    if(!res?.success)throw Error(MediaLatchCloud.CODES.includes(res?.error)?res.error:'CLOUD_UNAVAILABLE');
    return res.result;
  }finally{signal?.removeEventListener('abort',cancel);await releaseOffscreenTask(owner);}
}

// Destination accounts and the nonsecret destination preference; the uploader's credentials never leave the worker except as a token on request.
const postingFeedback=new Map();
const cloudAccounts=cloudStore && globalThis.MediaLatchCloudAccounts
  ?MediaLatchCloudAccounts.create({chrome,store:cloudStore,storeIdentityMatches,fetch:(...a)=>fetch(...a),sleep:ms=>new Promise(r=>setTimeout(r,ms)),changed:()=>{try{chrome.runtime.sendMessage({action:'CLOUD_CHANGED'}).catch(()=>{});}catch(_){} void pushInlineCloudCapabilities();},
    // A capacity cache change is a page signal only: it never reaches the content-script capability push (that stays capability-only).
    capacityChanged:()=>{try{chrome.runtime.sendMessage({action:'CLOUD_CHANGED'}).catch(()=>{});}catch(_){}},
    log:(phase,out,why)=>dbg('cloud',phase,out,why),mega:megaAccountRequest,telegram:telegramAccountRequest,revokeUploads:async provider=>{if(!(await chrome.runtime.getContexts?.({contextTypes:['OFFSCREEN_DOCUMENT']}))?.length)return;await offscreenRequest({action:'STAGING_CLOUD_REVOKE',provider});}}):null;

importScripts('worker/debug_runtime.js');

importScripts('worker/dnr_rules.js');
importScripts('worker/context_menu.js');

// ============================================================================
// 2. Download tracking state and the toolbar badge
// ============================================================================

const inFlightRequests = new Set();
const activeProtectedBlobsByDownloadId = new Map();
const earlyTerminalDownloadStates = new Map();
let activeResolvingCount = 0;

importScripts('worker/download_tracking.js');

void globalThis.MediaLatchToolbarBadge.installThemeIcon({
  action:chrome.action,storage:chrome.storage,
  log:()=>console.warn('[MediaLatch] Toolbar icon update failed')
});
const toolbarBadge = globalThis.MediaLatchToolbarBadge.create({
  action: chrome.action,
  readBusy: () => ({resolving: activeResolvingCount, downloads: trackedDownloadIds.size,
    pending: typeof downloadManager !== 'undefined' && downloadManager ? downloadManager.activityCount() || (downloadManagerRecovering ? 1 : 0) : 0}),
  readState: async () => ({
    resolving: activeResolvingCount,
    downloads: await getTrackedDownloadCount(),
    pending: typeof downloadManager !== 'undefined' && downloadManager ? downloadManager.activityCount() || (downloadManagerRecovering ? 1 : 0) : 0,
    failures: await getUnseenFailureCount()
  }),
  log: () => console.warn('[MediaLatch] Toolbar badge update failed')
});
async function setBadge(text, backgroundColor) { return toolbarBadge.set(text, backgroundColor); }
async function flashBadge(text, backgroundColor, durationMs = 2500) { return toolbarBadge.flash(text, backgroundColor, durationMs); }
async function restoreOrClearBadge(immediate = false) { return toolbarBadge.refresh(immediate); }

importScripts('worker/download_jobs.js');

importScripts('worker/image_viewer.js');

importScripts('worker/download_commands.js');

// ============================================================================
// 4. Download lifecycle: state monitoring via onChanged
// ============================================================================

const activeDownloadsMetadata = new Map();

importScripts('worker/native_resume.js');

importScripts('worker/download_lifecycle.js');
importScripts('lib/video_frame_capture.js', 'lib/video_frame_files.js', 'worker/video_frame_commands.js');

// ============================================================================
// 5. Offscreen document (protected media, conversions, staging)
// ============================================================================

const offscreenController = globalThis.MediaLatchOffscreen.create({
  chrome, offscreenRequest: (...args) => offscreenRequest(...args), isFileExport, activeProtectedBlobsByDownloadId, earlyTerminalDownloadStates,
  addTrackedDownloadId: (...args) => addTrackedDownloadId(...args),
  isManagerBusy: () => Boolean(downloadManagerBusy || downloadManagerRecovering)
});
const offscreenState = offscreenController.state;
// The other worker modules (classic scripts sharing this global scope) call the offscreen lifetime by these global names.
for (const name of ['ensureOffscreenDocument', 'acquireOffscreenTask', 'transferOffscreenTask', 'hasActiveProtectedDownloads', 'closeOffscreenDocument', 'releaseOffscreenTask',
  'trackDownloadProtectedBlob', 'untrackDownloadProtectedBlob', 'lookupOwnedDownload', 'reconcileActiveOffscreenDownloads']) globalThis[name] = offscreenController[name];

reconcileActiveOffscreenDownloads();

// ============================================================================
// 6. Saves: the context-menu command (the one admission gate) and the inline Save controls (X, Reddit, RedGIFs)
// ============================================================================

let contextOwnerProofs = 0;
// Every inline click enters this one admission path with its info object tagged by the worker route that admitted it (set only by that route's
// own handler; a page message cannot set it). The routes whose own document proved the selected media right before the call skip the
// gesture-captured owner gate; X keeps its selected-player path.
const inlineRoutes = new WeakMap();
// Worker-owned authority only: missing = ordinary menu policy, null = explicitly local.
const inlineDestinations = new WeakMap();
const inlineRequests=new WeakMap(),inlineOperations=new Map(),inlineAttempts=new Map();
// A private advisory index. Only a fresh, sender-bound media proof can query it.
async function prepareInlineFeedback(route,media,message,total=1,destination) {
  const itemOnly=/^(tiktok|instagram)\.inline:save$/.test(route);
  const cloud=destination && itemOnly && MediaLatchCloud.validDestination(destination) && destination.provider===message.saveTarget;
  if(message.saveTarget && message.saveTarget!=='local' && !cloud)return null;
  const format=message.inlineFormat;
  if(format!==undefined && (!['mp4','gif'].includes(format) || !['video','x_tweet_video'].includes(media.type) && media.kind!=='video'))throw Error('INVALID_FORMAT');
  if(format && /^(?:vk|instagram)\.inline:save$/.test(route))throw Error('INVALID_FORMAT');
  if(format && (await chrome.storage.local.get({askMp4Format:true})).askMp4Format!==true)throw Error('CANCELLED');
  if(typeof crypto==='undefined' || !crypto.subtle || !Number.isInteger(total) || total<1 || total>100)return null;
  const identity=itemOnly?{item:media.item}:media;
  const proof=[postingProofKey(route,identity),format || 'default'];
  if(cloud)proof.push([destination.provider,destination.account,destination.issuer,destination.root,destination.delivery || 'document']);
  const digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify(proof)));
  const key=Array.from(new Uint8Array(digest),b=>b.toString(16).padStart(2,'0')).join('');
  const request={key,attempt:message.token,total,format,done:false,operations:new Set()};
  if(!message.inlineStatusOnly){
    inlineAttempts.delete(key);
    inlineAttempts.set(key,request);
    if(inlineAttempts.size>128)inlineAttempts.delete(inlineAttempts.keys().next().value);
  }
  return request;
}
async function inlineFeedbackStatus(request) {
  if(!request)return {state:'unknown'};
  const current=inlineAttempts.get(request.key);
  const result=await downloadManager?.inlineStatus?.(request.key,current?.attempt);
  if(current && !current.done)return {state:'saving',saved:result?.saved || 0,total:current.total};
  if(result)return result;
  if(current){
    const records=await Promise.all([...current.operations].map(op=>feedbackTracker?.get(op).catch(()=>null)));
    if(records.some(r=>r && ['failed','interrupted','cancelled'].includes(r.state)))return {state:'failed',saved:0,total:current.total};
  }
  return {state:'unknown'};
}
function inheritInlineDestination(target, source) {
  if (inlineDestinations.has(source)) inlineDestinations.set(target,inlineDestinations.get(source));
  if(inlineRequests.has(source))inlineRequests.set(target,inlineRequests.get(source));
}
function inlineTargetKey(source) {
  const d=inlineDestinations.get(source);
  return d===undefined?'default':d===null?'local':d.kind==='posting'?d.draftId:d.provider || 'refused';
}
function inlineDedupe(source,key){
  const target=inlineTargetKey(source),format=inlineRequests.get(source)?.format;
  const destination=target==='default' || target==='local'?'':target+':';
  return destination+(format?format+':':'')+key;
}
const postingCaptures=new WeakMap(),postingSenders=new WeakMap();
const postingReplacements=new Map(),POST_REPLACE_TTL=120000;
const postingProofKey=(route,media)=>JSON.stringify([route,Object.fromEntries(Object.entries(media).filter(([key])=>!['x','y','pageUrl','linkUrl','currentSrc','mime','recoveredMp4Url','recoveredBitrate'].includes(key)).sort(([a],[b])=>a.localeCompare(b)))]);
async function captureInlineDestination(message, capture, count=message.postCount, source=message.postSource, booru) {
  if(message.saveTarget==='draft'){
    if(!posts)throw Error('POST_UNAVAILABLE');
    if(postingCaptures.has(message))return postingCaptures.get(message);
    const retryEmptyCapture=message.action==='X_INLINE_SAVE'||message.action==='X_INLINE_SAVE_ALL';
    const sender=postingSenders.get(message);
    const scope=capture&&sender?.documentId&&Number.isInteger(sender.tab?.id)?JSON.stringify([sender.tab.id,sender.frameId,sender.documentId,message.action,capture,count,message.postSelection]):'';
    let replaceDraft;
    if(message.postReplace!==undefined){
      const grant=postingReplacements.get(message.postReplace);
      if(!scope||grant?.scope!==scope||grant.until<Date.now())throw Error('POST_CHANGED');
      postingReplacements.delete(message.postReplace);
      replaceDraft=grant.draft;
    }
    let row;
    try{
      row=await posts.begin({workspace:true,originalText:message.postText,tags:message.postTags,source:booru?.sourceUrl||source,booruAuthor:booru?.author,count,selectedIndex:message.postSelection,collecting:true,autoSelectChannel:retryEmptyCapture||!!booru,...capture?{capture,retryEmptyCapture}:{},...replaceDraft?{replaceDraft}:{}});
    }catch(error){
      if(scope&&error?.draftConflict){
        const now=Date.now(),ticket=crypto.randomUUID();
        for(const [key,value] of postingReplacements)if(value.until<now)postingReplacements.delete(key);
        if(postingReplacements.size>=32)postingReplacements.delete(postingReplacements.keys().next().value);
        postingReplacements.set(ticket,{scope,draft:error.draftConflict,until:now+POST_REPLACE_TTL});
        error.replaceTicket=ticket;
      }
      throw error;
    }
    const dest={kind:'posting',draftId:row.id,...row.reused?{reused:true}:{},...row.recaptured?{recaptured:true}:{}};
    postingCaptures.set(message,dest);
    dest.editorOpened=await tryInlinePostingEditor(dest.draftId,message,sender,message.postManager!==true);
    return dest;
  }

  const target=message.saveTarget===undefined?'local':message.saveTarget;
  if (!['local',...MediaLatchCloud.SAVE_PROVIDERS].includes(target)) throw Error('CLOUD_INVALID_DESTINATION');
  if (target==='local') return null;
  return cloudAccounts ? cloudAccounts.capture(target) : {kind:'refused',code:'CLOUD_NOT_CONNECTED'};
}
function inlineCloudPage(url) {
  return (typeof isBooruInlinePage==='function'&&isBooruInlinePage(url))||[isXPageUrl,isPixivPageUrl,isVkPageUrl,isRedditPageUrl,isRedgifsWatchUrl,isTikTokPageUrl,isInstagramPageUrl,isEshuushuuPageUrl,isPinterestPageUrl].some(test=>test(url));
}
const inlineCloudEpoch=String(Date.now())+":"+Math.random().toString(36).slice(2);
let inlineCloudRevision=0;
async function inlineCloudCapabilities() {
  const revision=++inlineCloudRevision;
  const status=await cloudAccounts?.status();
  const prefs=await chrome.storage.local.get({askMp4Format:true});
  const telegram=(status?.providers || []).some(p=>p.id==='telegram'&&p.state==='connected');
  const vk=telegram?null:await vkAccounts?.status();
  return {inlineFeedback:true,mp4Choice:prefs.askMp4Format===true,copyPostText:true,posting:telegram||vk?.state==='connected'&&vk.channels.length>0,providers:MediaLatchCloud.SAVE_PROVIDERS.includes(status?.backend)?(status.providers || []).filter(p=>p.state==='connected'&&MediaLatchCloud.SAVE_PROVIDERS.includes(p.id)).map(p=>p.id):[],revision,epoch:inlineCloudEpoch};
}
async function pushInlineCloudCapabilities() {
  try {
    const state=await inlineCloudCapabilities();
    for (const tab of await chrome.tabs.query({})) if (inlineCloudPage(tab.url)) {
      try { await chrome.tabs.sendMessage(tab.id,{action:'INLINE_CLOUD_CHANGED',...state}); } catch (_) {}
    }
  } catch (_) {}
}
if(chrome.runtime?.onMessage?.addListener)chrome.runtime.onMessage.addListener((m,sender,respond)=>{
  if(m?.action!=='INLINE_CLOUD_CAPABILITIES')return false;
  if(!isContentScriptSender(sender) || !inlineCloudPage(sender.url) || !sender.documentId || (sender.frameId!==0 && !isXPageUrl(sender.url))){respond({success:false});return false;}
  inlineCloudCapabilities().then(state=>respond({success:true,...state}),()=>respond({success:false}));
  return true;
});

importScripts('worker/ugoira.js');
importScripts('worker/selected_save.js');

importScripts('worker/inline_save.js');

// Lexical (const/let) state the vm-based tests read; top-level functions are already properties of the global object.
globalThis.activeProtectedBlobsByDownloadId = activeProtectedBlobsByDownloadId;
globalThis.earlyTerminalDownloadStates = earlyTerminalDownloadStates;
globalThis.MIME_EVIDENCE = MIME_EVIDENCE;
globalThis.activeOffscreenOwners = offscreenState.activeOffscreenOwners;
globalThis.DANBOORU_DOM_ALLOWED_EXTS = DANBOORU_DOM_ALLOWED_EXTS;
globalThis.lastDetectedRedditMediaByTab = lastDetectedRedditMediaByTab;


if(chrome.runtime?.onMessage?.addListener)chrome.runtime.onMessage.addListener((m,sender,respond)=>{
  if(!['VK_STATUS','VK_CONNECT','VK_DISCONNECT','VK_CANCEL','VK_REFRESH','VK_API'].includes(m?.action))return false;
  const own=sender?.id===chrome.runtime.id,url=sender?.url?.split(/[?#]/)[0];
  const page=own&&url===chrome.runtime.getURL('popup/popup.html'),offscreen=own&&!sender.tab&&url===chrome.runtime.getURL('offscreen.html');
  if(!vkAccounts||(m.action==='VK_API'?!offscreen:!page)){respond({success:false,error:'FORBIDDEN'});return false;}
  (async()=>{
    if(m.action==='VK_API')return {success:true,result:await vkAccounts.call(m.target,m.method,m.params)};
    if(m.action==='VK_CONNECT')await vkAccounts.connect({flow:m.flow,clientId:m.clientId,accessToken:m.accessToken});
    if(m.action==='VK_DISCONNECT')await vkAccounts.disconnect();
    if(m.action==='VK_CANCEL')await vkAccounts.cancel();
    if(m.action==='VK_REFRESH')await vkAccounts.refresh();
    return {success:true,vk:await vkAccounts.status()};
  })().then(respond,e=>respond({success:false,error:/^(VK_|STORAGE_)[A-Z_]+$/.test(e?.message)?e.message:'VK_AUTH',notSent:e?.notSent===true}));return true;
});

// Posting commands are full-page only; source pages can only use an existing media-proof route to prepare a draft.
const postingStore=typeof indexedDB!=='undefined' && globalThis.MediaLatchPosts?MediaLatchPosts.database(indexedDB,()=>chrome.runtime.sendMessage({action:'POSTS_CHANGED'}).catch(()=>{})):null;
const vkAccounts=postingStore && globalThis.MediaLatchVKAccounts?.create({storeIdentityMatches,vault:MediaLatchVKStore.create(chrome.storage.local,indexedDB),session:chrome.storage.session,identity:chrome.identity,windows:chrome.windows,tabs:chrome.tabs,alarms:chrome.alarms,fetch:(...a)=>fetch(...a),changed:()=>{void chrome.runtime.sendMessage({action:'POSTS_CHANGED'}).catch(()=>{});void pushInlineCloudCapabilities();}});
if(vkAccounts){
  chrome.tabs?.onUpdated?.addListener((id,change)=>{if(change.url)void vkAccounts.complete(id,change.url).catch(()=>{});});
  chrome.windows?.onRemoved?.addListener(id=>void vkAccounts.removed(id).catch(()=>{}));
  chrome.alarms?.onAlarm?.addListener(a=>{if(a.name==='medialatch-vk-oauth')void vkAccounts.cancel().catch(()=>{});});
}
const postingTarget=(channel,delivery)=>channel?.startsWith('vk:')?vkAccounts.target(channel,delivery):cloudAccounts.postingTarget(channel,delivery);
const postingDestinationKey='postingDestinationV1';
async function popupPostingTarget(channel){
  if(typeof channel!=='string'||!MediaLatchPosts.CHANNEL.test(channel))throw Error('POST_INVALID');
  const target=await postingTarget(channel,'media');
  const identity=new TextEncoder().encode(JSON.stringify([target.account,target.issuer,channel]));
  const connection=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',identity)),byte=>byte.toString(16).padStart(2,'0')).join('');
  return {channel,connection};
}
async function preferredPostingChannel(){
  const { [postingDestinationKey]:saved }=await chrome.storage.local.get(postingDestinationKey);
  if(saved===undefined)return undefined;
  if(!saved||typeof saved!=='object')return '';
  try{const current=await popupPostingTarget(saved.channel);return current.connection===saved.connection?current.channel:'';}
  catch{return '';}
}
const posts=postingStore && globalThis.MediaLatchPostRuntime?MediaLatchPostRuntime.create({store:postingStore,alarms:chrome.alarms,preferences:chrome.storage.local,status:async()=>{const status=await cloudAccounts.status();return {...status,vk:await vkAccounts?.status()};},target:postingTarget,preferredPostingChannel,telegramQueue:target=>cloudAccounts.telegramQueue(target),vkScheduledSlots:target=>vkAccounts.scheduledSlots(target),withPinned:(...a)=>vkAccounts.withPinned(...a),vkEditTarget:(...a)=>vkAccounts.editTarget(...a),vkEditCall:(...a)=>vkAccounts.editCall(...a),request:async(action,input)=>{
  const owner=acquireOffscreenTask();try{await ensureOffscreenDocument();const r=await offscreenRequest({action,...input});if(!r?.success)throw Object.assign(Error(r?.error || 'POST_FAILED'),Number.isSafeInteger(r?.failedIndex)?{failedIndex:r.failedIndex}:{});return r;}finally{await releaseOffscreenTask(owner);}
}}):null;
const postOverlays=globalThis.MediaLatchPostOverlay?.create(chrome);
if(posts)void posts.migrateDefaults().catch(()=>{});
if(posts&&chrome.alarms?.onAlarm){chrome.alarms.onAlarm.addListener(alarm=>{if(alarm.name==='medialatch-posts')void posts.runDue().catch(()=>{});});void posts.arm().catch(()=>{});}
importScripts('worker/posting_commands.js');
