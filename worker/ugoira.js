// Pixiv animation admission, format selection and delivery.
async function resolvePixivUgoira(postUrl, format) {
  const page = new URL(postUrl);
  const id = pixivArtworkId(postUrl);
  if (!isPixivUrlObject(page) || !id) throw Error('POST_MEDIA_MISMATCH');
  const metadata = await pixivArtworkMetadata(id);
  if (metadata?.type !== 2) return null;
  const data = await fetchResolverMetadata(`https://www.pixiv.net/ajax/illust/${id}/ugoira_meta`, {timeoutMs:4000,credentials:'include'});
  const b = data?.error === false ? data.body : null;
  const url = b?.originalSrc;
  let source;
  try { if (typeof url === 'string' && url === url.trim()) source = new URL(url); } catch (_) {}
  if (source?.origin !== 'https://i.pximg.net' || source.username || source.password || source.hash ||
      !/^\/img-zip-ugoira\//.test(source.pathname) || !new RegExp('/'+id+'_ugoira\\d+x\\d+\\.zip$').test(source.pathname) ||
      !Array.isArray(b.frames) || !b.frames.length ||
      !['image/jpeg','image/png'].includes(b.mime_type)) throw Error('POST_MEDIA_UNAVAILABLE');
  if (b.frames.length > 600) throw Error(format === 'gif' ? 'UGOIRA_PIXEL_LIMIT' : 'POST_MEDIA_UNAVAILABLE');
  const entries = new Set(), frames = [];
  let totalDurationMs = 0;
  for (const frame of b.frames) {
    const {file, delay} = frame || {};
    if (typeof file!=='string' || !/^\d{1,12}\.(?:jpe?g|png)$/.test(file) ||
        entries.has(file) || !Number.isSafeInteger(delay) || delay<=0) throw Error('INVALID_CONTAINER');
    entries.add(file);
    totalDurationMs += delay;
    if (!Number.isSafeInteger(totalDurationMs)) throw Error('INVALID_CONTAINER');
    frames.push({file,delay});
  }
  return {url, metadata, entries:[...entries], animation:{version:1,illustId:id,mimeType:b.mime_type,totalDurationMs,frames}};
}

const pixivUgoiraInFlight = new Set();
const pixivUgoiraRoot = () => navigator.storage.getDirectory();

function savePixivUgoiraFromMenu(info, tab) {
  const page = info.pageUrl, id = pixivArtworkId(page);
  if (!id || !Number.isInteger(tab?.id) || !isPixivUrlObject(new URL(page)) ||
      pixivArtworkId(tab.url) !== id || !isPixivUrlObject(new URL(tab.url)) ||
      (info.frameId != null && info.frameId !== 0) || (info.linkUrl && pixivArtworkId(info.linkUrl) !== id)) return false;
  if (info.srcUrl) {
    // An artwork page can contain unrelated recommendation covers.
    const selected = /^https:\/\/i\.pximg\.net\/[^?#]+\/(\d{1,12})_ugoira\d+(?:_[a-z0-9]+)?\.[a-z]+(?:[?#]|$)/i.exec(info.srcUrl)?.[1];
    if (selected !== id) return false;
  }
  return savePixivUgoira(page, tab, info.menuItemId === 'save-animation-gif' ? 'gif' : 'zip');
}

async function handlePixivUgoiraInline(message, sender) {
  if (message.inlineFormat !== undefined && !['mp4', 'gif'].includes(message.inlineFormat)) return false;
  // The shared format dock sends "mp4" for its primary button. Pixiv's primary button is ZIP.
  const format = message.inlineFormat === 'mp4' ? 'zip' : 'gif';
  if (format === 'zip' && message.saveTarget !== 'local') return false;
  return runInlineSingle({
    scope: 'pixiv.inline', phase: format,
    feedbackMessage: {...message,inlineFormat:undefined},
    senderOk: (m, s) => inlineSenderOk(m, s, isPixivPageUrl, {top:true, doc:true}),
    ask: {action:'PIXIV_INLINE_OWNER', token:message.token, mode:'ugoira'},
    sanitize(raw) {
      const page = raw?.pageUrl, id = pixivArtworkId(page);
      if (raw?.mode !== 'ugoira' || !isPixivPageUrl(page) || !id || raw.id !== id ||
          (sender.tab.url ? page !== sender.tab.url : page !== sender.url)) return null;
      return {id, pageUrl:page};
    },
    why: inlineWhy,
    warn: () => ['[MediaLatch] Pixiv animation owner was not proven again'],
    run: (tab, _, media, cid) => savePixivUgoira(media.pageUrl, tab, format, media, cid)
  }, message, sender);
}

function pixivUgoiraFilename(plan, settings, postUrl, format) {
  const {title, author} = plan.metadata;
  const dirAuthor = settings.pixivAuthorFolders && author ? authorFolder('pixiv',author.name,author.id) : '';
  const requested = resolveDownloadPath({...savingPathOptions(settings),subfolder:settings.subfolder,owningSite:'pixiv',
    pageUrl:postUrl,resolvedUrl:plan.url,filename:(title || plan.animation.illustId)+'.'+format,resolvedExtension:format,
    mediaType:'gif',filenameAuthor:author?.name,author:dirAuthor});
  const folder = requested.slice(0,requested.lastIndexOf('/')+1);
  if (format === 'gif') {
    return settings.saveDestination?.kind === 'posting' || settings.saveDestination?.provider === 'telegram'
      ? folder + MediaLatchCloudTelegram.telegramFilename(requested.slice(folder.length))
      : requested;
  }
  // Reserve space for the companion suffix and a collision suffix in both name budgets.
  const reserve = '.animation.json'.length + 10;
  const file = FolderPath.fitName(requested.slice(folder.length,-4),'.zip',
    FolderPath.LIMITS.relativePath-folder.length-reserve,FolderPath.LIMITS.segmentBytes-reserve);
  if (!file) throw Error('INVALID_FILENAME');
  return folder+file;
}

async function downloadPixivUgoiraGif(plan, settings, postUrl, filename, op) {
  const draft = settings.saveDestination?.kind === 'posting';
  const source = draft ? '' : 'generated-gif:' + crypto.randomUUID();
  const owner = acquireOffscreenTask();
  let blobUrl, admitted = false;
  activeResolvingCount++;
  try {
    await fbStage(op, 'converting', {filename, expectedType:'gif', conversion:'pixiv_ugoira_gif'});
    await setBadge('...', '#9333ea');
    await ensureOffscreenDocument();
    const response = await offscreenRequest({action:'CONVERT_PIXIV_UGOIRA_TO_GIF',url:plan.url,animation:plan.animation,source});
    if (!response?.success) throw Error(response?.error || 'GIF_ENCODING_FAILED');
    blobUrl = response.blobUrl;
    await fbStage(op, 'saving', {filename, output:{type:'gif',ext:'.gif',evidence:'converted_output',
      mime:'image/gif',sizeBytes:response.size,sizeKind:'measured',frames:plan.entries.length,durationSec:response.durationMs/1000}});
    const save = options => managedDownload({url:source || blobUrl,filename},op,'image/gif',50 * 1024 ** 2,postUrl,
      settings.saveDirectoryId,settings.saveDestination,options);
    if (draft) return await save();
    return await new Promise((resolve, reject) => {
      void save({onAdmitted:() => { admitted = true; resolve(); }}).catch(error => { if (!admitted) reject(error); });
    });
  } finally {
    try {
      if (source && !admitted) await MediaLatchFrameFiles.remove(pixivUgoiraRoot,MediaLatchFrameFiles.jobId(source));
    } finally {
      activeResolvingCount--;
      await releaseOffscreenTask(owner,blobUrl);
      await restoreOrClearBadge();
    }
  }
}

async function savePixivUgoira(page, tab, format, media, cid) {
  const id = pixivArtworkId(page), key = `${tab.id}:${id}:${format}:${inlineTargetKey(media)}`;
  if (pixivUgoiraInFlight.has(key)) return true;
  pixivUgoiraInFlight.add(key);
  const postUrl = 'https://www.pixiv.net/artworks/' + id;
  const destination = inlineDestinations.get(media);
  let op, sidecarOp, stage = 'resolve';
  const begin = author => fbBegin({site:'pixiv',pageUrl:postUrl,postUrl,author,cid,expectedType:format === 'gif' ? 'gif' : 'unknown',
    postingDraft:destination?.kind === 'posting' ? destination.draftId : undefined},tab,media);
  try {
    const settings = await getSavingSettings(null,destination);
    if (settings.saveDestination?.kind === 'refused') throw Error(settings.saveDestination.code);
    const plan = await resolvePixivUgoira(page,format);
    if (!plan) throw Error('POST_MEDIA_UNAVAILABLE');
    const {title,rating,ai,author} = plan.metadata;
    const filename = pixivUgoiraFilename(plan,settings,postUrl,format);
    op = await begin(author);
    await ensureDnrRulesReady().catch(() => { throw Error('PIXIV_DNR_FAILED'); });
    if (format === 'gif') {
      stage = 'convert';
      await downloadPixivUgoiraGif(plan,settings,postUrl,filename,op);
    } else {
      sidecarOp = await fbBegin({site:'pixiv',pageUrl:postUrl,postUrl,author,expectedType:'unknown'},tab);
      await managedDownload({url:plan.url,filename},op,'application/zip',0,postUrl,settings.saveDirectoryId,
        settings.saveDestination,{entries:plan.entries,artworkMetadata:{title,rating,ai},
          companion:{suffix:'.animation.json',value:plan.animation,op:sidecarOp}});
    }
  } catch (error) {
    // Once admitted, the queue owns both the archive operation and its companion.
    if (op && downloadManager?.isBatchOp(op)) return true;
    if (!op) op = await begin();
    const code = dbgCode(error?.message) || 'POST_MEDIA_UNAVAILABLE';
    if (code === 'CANCELLED') await fbCancel(op);
    else {
      await fbFail(op,{stage,code});
      if (sidecarOp) await fbFail(sidecarOp,{stage,code});
    }
    if (destination?.kind === 'posting') throw Error(code);
  } finally { pixivUgoiraInFlight.delete(key); }
  return true;
}
