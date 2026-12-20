// Four user gestures share selection, encoding and the existing managed download queue.
const FRAME_MENU = 'save-video-frame-item';
const FRAME_ACTIONS = new Set(['VIDEO_FRAME_SAVE','VIDEO_FRAME_INLINE','VIDEO_FRAME_COPY','VIDEO_FRAME_CHUNK','VIDEO_FRAME_RELEASE']);
const frameCopies = new Map();
const frameRoot = () => navigator.storage.getDirectory();
let framePruning, frameMenuOnPage, frameMenuTimer, frameMenuEpoch = 0, frameMenuChecked = 0;

function registerVideoFrameMenu() {
  frameMenuOnPage = false;
  const i18n = globalThis.ImageSaverI18n;
  const lang = i18n?.resolve(null, chrome.i18n?.getUILanguage?.());
  chrome.contextMenus.create({id:FRAME_MENU, title:`MediaLatch: ${i18n?.t(lang,'inline.videoFrame') || 'Save video frame (PNG)'}`,
    contexts:['video'], documentUrlPatterns:['http://*/*','https://*/*']});
  void chrome.tabs?.query?.({active:true,lastFocusedWindow:true})?.then?.(([tab]) => refreshVideoFramePageMenu(tab, true)).catch(() => {});
}

function showVideoFramePageMenu(visible) {
  if (frameMenuOnPage === visible) return;
  frameMenuOnPage = visible;
  chrome.contextMenus?.update?.(FRAME_MENU, {contexts:visible ? ['video','page'] : ['video']}, () => { void chrome.runtime.lastError; });
}

function resetVideoFramePageMenu() {
  clearTimeout(frameMenuTimer);
  frameMenuTimer = undefined;
  frameMenuChecked = 0;
  frameMenuEpoch++;
  showVideoFramePageMenu(false);
}

async function refreshVideoFramePageMenu(tab, force = false) {
  if (!tab?.active || !Number.isInteger(tab.id) || !/^https?:\/\//.test(tab.url || '') ||
      !force && Date.now()-frameMenuChecked < 1000 || frameMenuTimer) return;
  // The generic menu's cached focus can still be WINDOW_ID_NONE during a browser-window activation.
  let window;
  try { window = await chrome.windows?.getLastFocused?.(); } catch (_) { return; }
  if (!window?.focused || window.id !== tab.windowId || frameMenuTimer) return;
  const epoch = ++frameMenuEpoch;
  frameMenuTimer = setTimeout(async () => {
    frameMenuTimer = undefined;
    frameMenuChecked = Date.now();
    const frames = await injectedFrame(tab.id, {allFrames:true}, 'presence', null);
    const current = await chrome.tabs.get(tab.id).catch(() => null);
    if (epoch === frameMenuEpoch && current?.active && current.url === tab.url && current.windowId === window.id) {
      showVideoFramePageMenu(frames.some(frame => frame.result === true));
    }
  }, Math.max(60, 300 - (Date.now() - frameMenuChecked)));
}

async function injectedFrame(tabId, target, action, token, argument = null) {
  try {
    return await chrome.scripting.executeScript({target:{tabId, ...target}, func:videoFrameCapture, args:[action, token, argument]});
  } catch (_) { return []; }
}

async function openVideoFrame(tab, {inline, context} = {}) {
  if (!Number.isInteger(tab?.id) || !/^https?:\/\//.test(tab.url || '')) throw Error('VIDEO_FRAME_EMPTY');
  const token = crypto.randomUUID();
  const run = (target, action, arg) => injectedFrame(tab.id, target, action, token, arg);
  const inDocument = entry => entry.documentId ? {documentIds:[entry.documentId]} : {frameIds:[entry.frameId]};
  const candidates = results => results.filter(entry => entry.result?.priority > 0);
  let entries = [];
  if (inline) entries = candidates(await run(inDocument(inline), 'inline'));
  else if (context) {
    const frameId = context.frameId ?? 0;
    const click = menuClick?.tabId === tab.id && menuClick.frameId === frameId && !menuClick.ended ? menuClick : null;
    entries = candidates(await run(inDocument({frameId, documentId:click?.documentId}), 'context', context.mediaType === 'video' ? context.srcUrl || null : null));
  }
  if (!entries.length && !inline) {
    const scanned = await run({allFrames:true}, 'probe');
    entries = candidates(scanned.length ? scanned : await run({frameIds:[0]}, 'probe'));
  }
  entries.sort((a,b) => b.result.priority - a.result.priority || b.result.area - a.result.area || a.frameId - b.frameId);
  const selected = entries.shift();
  if (!selected) throw Error('VIDEO_FRAME_EMPTY');
  const target = inDocument(selected);
  const release = () => run(target, 'release');
  await Promise.all(entries.map(entry => run(inDocument(entry), 'release')));
  const current = await chrome.tabs.get(tab.id).catch(() => null);
  if (current?.url !== tab.url) { await release(); throw Error('VIDEO_FRAME_EMPTY'); }
  const [{result:info} = {}] = await run(target, 'encode');
  if (!info?.size || info.size > MediaLatchFrameFiles.maxBytes) {
    await release();
    throw Error(info?.error || 'VIDEO_FRAME_FAILED');
  }
  return {info, release, async read(offset) { return (await run(target, 'chunk', offset))[0]?.result; }};
}

async function saveVideoFrame(tab, request = {}) {
  const op = await fbBegin({pageUrl:tab?.url, site:fbSiteOf(tab?.url,''), expectedType:'image'}, tab);
  let frame, source, admitted = false;
  try {
    if (!downloadManager) throw Error('VIDEO_FRAME_FAILED');
    const destination = request.channel ? await cloudAccounts.postingTarget(request.channel, 'document') : undefined;
    const settings = await getSavingSettings(op, destination);
    if (settings.saveDestination?.kind === 'refused') throw Error(settings.saveDestination.code);
    frame = await openVideoFrame(tab, request);
    const {width, height} = frame.info;
    await fbStage(op, 'saving', {output:{frameSize:`${width}×${height}`}});
    const basename = MediaLatchFrameFiles.filename(tab.url, tab.title, frame.info, undefined, destination?.provider);
    const routed = resolveDownloadPath({...savingPathOptions(settings), subfolder:settings.subfolder, filename:basename,
      filenameTemplate:'original', contentType:'image/png', pageUrl:tab.url});
    const prefix = routed.slice(0, routed.lastIndexOf('/') + 1);
    const filename = routed.slice(prefix.length) === basename ? routed :
      prefix + MediaLatchFrameFiles.filename(tab.url, tab.title, frame.info, FolderPath.LIMITS.relativePath - prefix.length, destination?.provider);
    framePruning ??= downloadManager.list().then(({jobs}) => MediaLatchFrameFiles.prune(frameRoot, new Set(jobs.map(job => job.id)))).catch(() => {});
    await framePruning;
    source = 'frame:' + crypto.randomUUID();
    await MediaLatchFrameFiles.write(frameRoot, source, frame.info, frame.read);
    await frame.release(); frame = null;
    return await new Promise((resolve, reject) => {
      const onAdmitted = () => { admitted = true; resolve({success:true, width, height}); };
      void managedDownload({url:source, filename}, op, 'image/png', MediaLatchFrameFiles.maxBytes, tab.url,
        settings.saveDirectoryId, settings.saveDestination, {onAdmitted}).catch(error => {
          if (!admitted) reject(error);
        });
    });
  } catch (error) {
    const code = dbgCode(error?.message) || 'VIDEO_FRAME_FAILED';
    if (source && !admitted) await MediaLatchFrameFiles.remove(frameRoot, MediaLatchFrameFiles.jobId(source)).catch(() => {});
    await fbFail(op, {stage:'save', code});
    return {success:false, error:code};
  } finally { await frame?.release(); }
}

function releaseFrameCopy(token) {
  const entry = frameCopies.get(token);
  if (!entry) return;
  clearTimeout(entry.timer);
  frameCopies.delete(token);
  return entry.frame.release();
}

async function videoFrameMessage(message, sender) {
  if (message.action === 'VIDEO_FRAME_INLINE') {
    if (!isContentScriptSender(sender) || !sender.documentId || !sender.tab.active || !Number.isInteger(sender.frameId)) return {success:false};
    return saveVideoFrame(sender.tab, {inline:sender});
  }
  // Native toolbar Popups have no documentId. Copy's random token is delivered only to this exact extension page.
  if (sender?.id !== chrome.runtime.id || sender.url !== chrome.runtime.getURL('popup/quick.html')) return {success:false};
  if (message.action === 'VIDEO_FRAME_RELEASE' || message.action === 'VIDEO_FRAME_CHUNK') {
    const entry = frameCopies.get(message.token);
    if (!entry || entry.documentId !== sender.documentId) return {success:false};
    if (message.action === 'VIDEO_FRAME_RELEASE') { await releaseFrameCopy(message.token); return {success:true}; }
    const offset = message.offset;
    if (!Number.isSafeInteger(offset) || offset < 0 || offset >= entry.frame.info.size) return {success:false};
    const data = await entry.frame.read(offset);
    return typeof data === 'string' ? {success:true, data} : {success:false};
  }
  const [tab] = await chrome.tabs.query({active:true, currentWindow:true});
  if (message.action === 'VIDEO_FRAME_SAVE') {
    if (message.channel !== undefined && (typeof message.channel !== 'string' || !MediaLatchCloud.CHANNEL.test(message.channel))) return {success:false};
    return saveVideoFrame(tab, {channel:message.channel});
  }
  if (frameCopies.size >= 4) return {success:false, error:'VIDEO_FRAME_FAILED'};
  const frame = await openVideoFrame(tab), token = crypto.randomUUID();
  frameCopies.set(token, {documentId:sender.documentId, frame, timer:setTimeout(() => void releaseFrameCopy(token), 90000)});
  return {success:true, token, ...frame.info};
}

chrome.commands?.onCommand?.addListener((command, tab) => {
  if (command !== 'capture-video-frame') return;
  void (async () => saveVideoFrame(tab || (await chrome.tabs.query({active:true, lastFocusedWindow:true}))[0]))().catch(() => {});
});
chrome.runtime.onMessage.addListener((message, sender, respond) => {
  if (message?.action === 'VIDEO_FRAME_HINT') {
    if (isContentScriptSender(sender) && sender.tab.active) void refreshVideoFramePageMenu(sender.tab, true);
    return false;
  }
  if (!FRAME_ACTIONS.has(message?.action)) return false;
  void videoFrameMessage(message, sender).then(respond, error => respond({success:false, error:dbgCode(error?.message) || 'VIDEO_FRAME_FAILED'}));
  return true;
});
