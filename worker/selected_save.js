const viaInline = (info, ...routes) => routes.includes(inlineRoutes.get(info));
const OWN_PROOF_ROUTES = ['reddit', 'redgifs', 'pixiv', 'vk', 'tiktok', 'instagram', 'eshuushuu', 'pinterest', 'generic'];
async function onContextMenuClicked(info, tab) {
  // DEBUG-MENU-01: one attempt id per save (an inline save brings the id of its click); journal only, never an authority
  if (!info.dbgCid) info.dbgCid = dbgNewCid();
  // an item of a batch whose cancellation was accepted never starts: no operation, no request (its slot was settled by the cancellation)
  if (info.batchSlot && await batchStopped(info.batchSlot)) { dbg('menu', 'click', 'skipped', 'BATCH_CANCELLED', null, { cid: info.dbgCid, tab: tab && tab.id }); return; }
  dbg('menu', 'click', 'start', undefined, () => ({
    menu: info.menuItemId, hasSrc: Boolean(info.srcUrl), hasLink: Boolean(info.linkUrl), srcHost: info.srcUrl, linkHost: info.linkUrl,
    pageHost: info.pageUrl || (tab && tab.url), frame: info.frameId, kind: info.mediaType,
    inline: inlineRoutes.has(info), batch: postMediaItemInfos.has(info), route: isVkPageUrl(info.pageUrl || tab?.url) ? 'vk08' : undefined
  }), { cid: info.dbgCid, tab: tab && tab.id });
  // A page/overlay click on X uses its existing selected-player path. Native sources and direct media links
  // retain the generic entry path (including X images); old IDs remain accepted for in-flight menu callbacks.
  if (info.menuItemId === 'save-image-item' && !info.srcUrl && !info.linkUrl &&
      isXPageUrl(info.frameUrl || info.pageUrl || tab?.url)) {
    const previous=info;info = { ...info, menuItemId: 'save-x-media-item' };inheritInlineDestination(info,previous);
  }
  if(!inlineDestinations.has(info)){
    try{inlineDestinations.set(info,cloudAccounts?await cloudAccounts.capture():null);}
    catch(_){inlineDestinations.set(info,{kind:'refused',code:'CLOUD_UNAVAILABLE'});}
  }
  // VK-VIDEO-02: a VK video chosen through the browser menu takes the same item-bound route as its inline Download
  if ((info.menuItemId === 'save-image-item' || info.menuItemId === CSS_MEDIA_MENU_ID) && await vkMenuVideo(info, tab)) return;
  if (info.menuItemId === 'save-image-item' || info.menuItemId === CSS_MEDIA_MENU_ID) {
    const tProfilerStart = (typeof performance !== 'undefined' && typeof performance.now === 'function') ? performance.now() : Date.now();
    console.log('[Chooser Profiler] 1. context menu received (t=0.0ms)');
    let rawImageUrl = (info.srcUrl || '').trim();
    const rawLinkUrl = (info.linkUrl || '').trim();
    console.log('[MediaLatch] Клик по контекстному меню для медиа:', sanitizeUrlForLog(rawImageUrl || rawLinkUrl));

    // Admission of the selected owner, the one gate of every save path: a source or media link from Chrome never
    // bypasses it, and no provider recovery, probe or download runs before it passes.
    const claimsMediaLink = !rawImageUrl && hasMediaAssociation('', rawLinkUrl);
    // An inline Reddit click (UX-11-RD) was proven by the document right before this call; a gesture capture, possibly of another tile, must not decide it.
    // the admitted gesture carries a proof token: the selected post's author is later read for this gesture only (selectedAuthorFolder)
    const ownerProof = `${Date.now()}-${++contextOwnerProofs}`;
    const ownerClaim = { src: rawImageUrl, link: claimsMediaLink ? rawLinkUrl : '', proof: ownerProof };
    // An inline Pixiv click (PIXIV-INLINE-01) was proven by its own document right before this call, bound to that document id.
    // An inline VK click (VK-INLINE-01) was proven by its own document right before this call (the one-shot token, the same frame and document).
    const owner = viaInline(info, ...OWN_PROOF_ROUTES) || postMediaItemInfos.has(info) ? 'proven' : await resolveContextOwner(tab?.id, info.frameId, ownerClaim);
    if (viaInline(info, 'pixiv')) ownerClaim.documentId = info.pixivInline.documentId;
    if (viaInline(info, 'eshuushuu')) ownerClaim.documentId = info.eshuushuuInline.documentId;
    if (viaInline(info, 'pinterest')) ownerClaim.documentId = info.pinterestInline.documentId;
    if (viaInline(info, 'generic')) ownerClaim.documentId = info.genericInline.documentId;
    if (viaInline(info, 'tiktok')) ownerClaim.documentId = info.tiktokInline.documentId;
    if (viaInline(info, 'instagram')) ownerClaim.documentId = info.instagramInline.documentId;
    if (owner === 'proven' && !viaInline(info, 'reddit')) Object.assign(info, { authorProof: ownerProof, authorDocumentId: ownerClaim.documentId || '' });
    dbg('menu', 'owner', owner === 'refused' || owner === 'preview' ? 'refused' : 'ok', owner === 'preview' ? 'SEEK_PREVIEW' : (owner === 'refused' ? 'STALE_OWNER' : undefined), { owner }, { cid: info.dbgCid, tab: tab && tab.id });
    if (owner === 'refused' || owner === 'preview') {
      console.warn(owner === 'preview'
        ? '[MediaLatch] The selected video is a seek preview, not the media of the post: save refused without requests'
        : '[MediaLatch] Владелец выбранной цели удалён, заменён или изменён после жеста — сохранение отклонено без запросов');
      const staleOp = await fbBegin({ pageUrl: info.pageUrl || tab?.url || '', sourceUrl: '', site: fbSiteOf(info.pageUrl || tab?.url, ''), cid: info.dbgCid, postingDraft:inlineDestinations.get(info)?.draftId, slot: info.batchSlot }, tab, info);
      await fbFail(staleOp, { stage: 'resolve', code: 'NO_MEDIA' });
      await fbBadgeReporter(staleOp)('ERR', '#ef4444');
      return;
    }

    // Fast resolution: If rawImageUrl is empty or is a blob URL and click occurred on Reddit, recover from fresh target or frame-matching cache
    const isRedditPage = (info.pageUrl && isRedditDomain((() => { try { return new URL(info.pageUrl).hostname; } catch(_) { return ''; } })())) ||
                         (tab?.url && isRedditDomain((() => { try { return new URL(tab.url).hostname; } catch(_) { return ''; } })()));

    if (info.menuItemId === 'save-image-item' && isRedditPage && (!rawImageUrl || rawImageUrl.startsWith('blob:')) && tab?.id) {
      const clickFrameId = typeof info.frameId === 'number' ? info.frameId : 0;
      let queryAttempted = false;
      let freshMedia = null;
      try {
        const resp = await chrome.tabs.sendMessage(
          tab.id,
          { action: 'GET_REDDIT_MEDIA_AT_CURSOR', ownerProof:owner==='proven'?ownerProof:undefined },
          ownerClaim.documentId ? {documentId:ownerClaim.documentId} : { frameId: clickFrameId }
        );
        queryAttempted = true;
        if (resp && typeof resp === 'object') {
          freshMedia = resp.media || null;
        }
      } catch (_) {
        queryAttempted = false;
        if(owner==='proven' || ownerClaim.documentId){
          const staleOp=await fbBegin({pageUrl:info.pageUrl || tab?.url || '',sourceUrl:'',site:'reddit'}, tab, info);
          await fbFail(staleOp,{stage:'resolve',code:'NO_MEDIA'});await fbBadgeReporter(staleOp)('ERR','#ef4444');return;
        }
      }

      if (queryAttempted) {
        if (freshMedia?.url) {
          rawImageUrl = freshMedia.url;
          cacheProviderHint(lastDetectedRedditMediaByTab, tab.id, {
            media: freshMedia,
            timestamp: Date.now(),
            frameId: clickFrameId,
            documentUrl: info.pageUrl || ''
          });
        } else {
          // Content script explicitly found no media (or target disconnected/expired)
          lastDetectedRedditMediaByTab.delete(tab.id);
        }
      } else {
        // Content script unreachable: check bounded frame-matching cache as fallback
        const cached = lastDetectedRedditMediaByTab.get(tab.id);
        const isFresh = cached && cached.timestamp && (Date.now() - cached.timestamp < 10000);
        const isFrameMatch = cached && cached.frameId === clickFrameId;
        const isDocMatch = !cached?.documentUrl || !info.pageUrl || cached.documentUrl === info.pageUrl;
        if (isFresh && isFrameMatch && isDocMatch && cached.media?.url) {
          rawImageUrl = cached.media.url;
        }
      }
    }

    // 0. No <img>/<video> source and no media link: the click may be on a CSS background or under a simple overlay.
    // The page context (and a non-media link) carry no source, so the gesture's own element decides: one proven
    // http(s) asset or nothing (content/content_context_target.js / readContextMediaTarget). X player/CSS routing stays
    // provider-owned; a proven IMG under a profile/navigation link uses this same native-image path as other sites.
    // The proven kind travels with the URL: a page click has no info.mediaType, so a native <video> under an overlay
    // (possibly an extensionless URL) must enter the video path explicitly. Nothing else about validation changes.
    let gestureKind = '';
    // A URL-less player (blob/MSE) that the gesture proved is admitted only in a frame of RedGIFs itself, where the frame-local resolver
    // (content/content_redgifs.js, with its own gesture proof) answers; no address of the page or of a neighbor is used as the selection.
    let gesturePlayer = false;
    let gestureDocumentId = '';
    let gestureAt = null;
    const pinterestPage = isPinterestPageUrl(info.frameUrl || info.pageUrl || tab?.url);
    const pinLink = pinterestPage && !rawImageUrl && rawLinkUrl ? MediaLatchPinterest.pin(rawLinkUrl) : null;
    const pinterestMedia = pinterestPage
      ? viaInline(info,'pinterest') ? info.pinterestInline.media : owner==='proven'
        ? await pinterestSelection(tab,ownerClaim.documentId,ownerProof,!rawImageUrl && !pinLink ? rawLinkUrl : '',pinLink?.id || '') : null
      : null;
    const pinMismatch = pinLink && pinLink.id !== pinterestMedia?.id;
    if(pinterestPage && (!pinterestMedia || pinMismatch)){
      dbg('pinterest.menu','selection','refused',pinMismatch&&pinterestMedia?'PIN_LINK_MISMATCH':'NO_PIN_MEDIA',undefined,{cid:info.dbgCid,tab:tab?.id});
      const refused=await fbBegin({pageUrl:info.pageUrl || tab?.url || '',sourceUrl:'',site:'pinterest',cid:info.dbgCid,postingDraft:inlineDestinations.get(info)?.draftId,slot:info.batchSlot}, tab, info);
      await fbFail(refused,{stage:'resolve',code:'NO_MEDIA'});await fbBadgeReporter(refused)('ERR','#ef4444');return;
    }
    if (pinterestMedia?.src && !rawImageUrl) rawImageUrl=pinterestMedia.src;
    if (pinterestMedia?.kind==='pin-link') dbg('pinterest.menu','selection','ok',undefined,{kind:'pin-link'},{cid:info.dbgCid,tab:tab?.id});
    if (pinterestMedia?.kind==='video') gesturePlayer=true;
    // An own-site inline Save (REDGIFS-INLINE-01): the sending document proves the player itself, bound by a one-shot token and its document id
    const inlineRedGifs = viaInline(info, 'redgifs') ? info.redgifsInline : null;
    let inlineToken = '';
    if (inlineRedGifs) {
      gesturePlayer = true;
      gestureDocumentId = inlineRedGifs.documentId;
      inlineToken = inlineRedGifs.token;
    } else if (!pinterestMedia && !rawImageUrl && !hasMediaAssociation('', rawLinkUrl)) {
      const gestureMedia = await resolveContextMediaTarget(tab?.id, info.frameId);
      dbg('menu', 'gesture', gestureMedia ? 'ok' : 'skipped', gestureMedia ? undefined : 'NO_GESTURE_MEDIA', () => (gestureMedia ? { kind: gestureMedia.kind, host: gestureMedia.url } : null), { cid: info.dbgCid, tab: tab && tab.id });
      if (gestureMedia && gestureMedia.kind === 'player') {
        const frameIsRedGifs = isRedGifsUrl(info.frameUrl) || (!info.frameUrl && !info.frameId && isRedGifsUrl(info.pageUrl || tab?.url));
        // TikTok / Instagram (TT-IG-VIDEO-01): the top document of the site itself answers for its own player (worker/site_resolvers.js)
        const frameIsSocial = Boolean(socialVideoSiteOf(info.frameUrl) || (!info.frameUrl && !info.frameId && socialVideoSiteOf(info.pageUrl || tab?.url)));
        if ((frameIsRedGifs || frameIsSocial) && tab?.id) {
          gesturePlayer = true;
          gestureDocumentId = gestureMedia.documentId || '';
          gestureAt = gestureMedia.gestureAt;
          console.log('[MediaLatch] Плеер RedGIFs без адреса выбран по жесту (разрешение в кадре)');
        }
      } else if (gestureMedia && (!isXPageUrl(info.pageUrl || tab?.url) || gestureMedia.kind === 'img')) {
        rawImageUrl = gestureMedia.url;
        gestureKind = gestureMedia.kind === 'video' ? 'video' : '';
        console.log('[MediaLatch] Медиа выбрано по жесту (CSS-фон/overlay):', sanitizeUrlForLog(rawImageUrl));
      }
    }

    // 1. Prevent non-media text/navigation links from falling through to page-level OpenGraph metadata.
    if (!pinterestMedia && !gesturePlayer && !hasMediaAssociation(rawImageUrl, rawLinkUrl)) {
      console.log('[MediaLatch] Клик контекстного меню вызван без ассоциации с медиа — отмена разрешения');
      // No proven selected target (blank area, text, caption, a plain navigation link, a container): nothing is
      // resolved, probed or saved, before any provider or generic resolver runs. A click on the page entry or on a
      // link (the only way the image entry is reached without media) is refused visibly, not silently.
      if (info.menuItemId === CSS_MEDIA_MENU_ID || info.menuItemId === 'save-image-item' || rawLinkUrl) {
        dbg('menu', 'click', 'refused', 'NO_MEDIA_ASSOCIATION', null, { cid: info.dbgCid, tab: tab && tab.id });
        const noMediaOp = await fbBegin({ pageUrl: info.pageUrl || tab?.url || '', sourceUrl: '', site: fbSiteOf(info.pageUrl || tab?.url, ''), cid: info.dbgCid, postingDraft:inlineDestinations.get(info)?.draftId, slot: info.batchSlot }, tab, info);
        await fbFail(noMediaOp, { stage: 'resolve', code: 'NO_MEDIA' });
        await fbBadgeReporter(noMediaOp)('ERR', '#ef4444');
      }
      return;
    }

    // 2. Prevent duplicate in-flight resolution/download pipelines for the same normalized source media
    // an inline Save is keyed by the document and the very player it came from: another player's save is a request of its own, a repeat of the same player is a duplicate
    // a Pixiv inline Save this and Save all of the same artwork are requests of their own (a repeat of the same one is the duplicate)
    const dedupeKey = inlineDedupe(info,viaInline(info, 'pixiv') ? `pixiv-inline:${info.pixivInline.mode}:${tab.id}:${rawImageUrl}` : rawImageUrl || rawLinkUrl || (inlineRedGifs
      ? `gesture-player:${tab.id}:${info.frameId ?? 0}:${inlineRedGifs.documentId}:${inlineRedGifs.player}`
      : `gesture-player:${tab.id}:${info.frameId ?? 0}`));
    if (inFlightRequests.has(dedupeKey)) {
      console.warn('[MediaLatch] Запрос на сохранение данного медиа уже выполняется, игнорируем дубликат:', sanitizeUrlForLog(rawImageUrl || rawLinkUrl || ''));
      dbg('menu', 'click', 'skipped', 'DUPLICATE_IN_FLIGHT', null, { cid: info.dbgCid, tab: tab && tab.id });
      return;
    }
    inFlightRequests.add(dedupeKey);
    activeResolvingCount++;

    const op = await fbBegin({ pageUrl: info.pageUrl || tab?.url || '', sourceUrl: rawImageUrl || rawLinkUrl, site: fbSiteOf(info.pageUrl || tab?.url, rawImageUrl || rawLinkUrl), cid: info.dbgCid, postingDraft:inlineDestinations.get(info)?.draftId, slot: info.batchSlot }, tab, info);
    registerMediaChoice(op || info.dbgCid,info,tab,ownerClaim.documentId);
    const flashBadge = fbBadgeReporter(op);

    // Declared before the try so the catch block below can read it (it was try-scoped, which made the
    // catch itself throw a ReferenceError and skip the failure badge/feedback).
    let mediaPlan = null;
    let pixivPageClaim = '';
    try {
      await setBadge('...', '#9333ea');

      const settings = await getSavingSettings(op,inlineDestinations.get(info),op || info.dbgCid);
      settings.askMp4Format = false;
      settings.animationFormat ||= 'mp4';

      // Social blob players bind the account with their own item below, never with a separate DOM/profile read.
      const socialPlayer = socialVideoSiteOf(info.frameUrl || info.pageUrl || tab?.url) && (gesturePlayer || rawImageUrl.startsWith('blob:'));
      const xPage = isXPageUrl(info.frameUrl || info.pageUrl || tab?.url);
      const xMedia = xPage ? await selectedXMedia(info,tab,rawImageUrl) : null;
      const author = socialPlayer ? null : xPage ? (xMedia?.author || null) : await selectedMediaAuthor(info,tab,rawImageUrl);
      if (xMedia) await fbSetPost(op,xMedia.postUrl);
      settings.filenamePublishedAt = xMedia?.publishedAt ?? null;
      await fbSetAuthor(op, author);
      settings.filenameAuthor = author?.name || author?.id || '';
      if (author?.site === 'x' && settings.xAuthorFolders === true) settings.xAuthor = author.id;
      if (author && author.site !== 'x' && settings[author.site+'AuthorFolders'] === true) settings.author = authorFolder(author.site, author.name, author.id);

      if (viaInline(info, 'reddit')) await fbSetPost(op, info.redditInlineMedia?.postUrl);
      if (viaInline(info,'reddit') && info.redditInlineMedia?.redditGif===true) {
        await executeRedditGifDownload(info.redditInlineMedia.url,settings,{pageUrl:info.pageUrl || tab?.url || '',feedbackOp:op});
        return;
      }
      if (viaInline(info, 'eshuushuu')) await fbSetPost(op,info.eshuushuuInline.postUrl);

      // An HLS-only post video proven by the selected Reddit player's document (inline): its frozen master address goes straight to the assembly
      if (viaInline(info, 'reddit') && info.redditInlineMedia && info.redditInlineMedia.redditHls === true) {
        await executeRedditHlsDownload(info.redditInlineMedia.url, settings, { pageUrl: info.pageUrl || tab?.url || '', feedbackOp: op });
        return;
      }

      const isBlob = rawImageUrl.startsWith('blob:');
      const isRedGifsImage = info.mediaType === 'image' && isRedGifsUrl(rawImageUrl) && /\.(?:jpe?g|png|webp|avif|gif)$/i.test(new URL(rawImageUrl).pathname);
      const isRedGifs = !isRedGifsImage && (isRedGifsUrl(info.frameUrl) ||
                        isRedGifsUrl(info.pageUrl) ||
                        isRedGifsUrl(rawImageUrl) ||
                        isRedGifsUrl(rawLinkUrl));
      const isTweetThumb = Boolean(resolveTweetVideoThumbUrl(rawImageUrl)) || Boolean(resolveTweetVideoThumbUrl(rawLinkUrl));
      const isXPoster = isXVideoPosterUrl(rawImageUrl) || isXVideoPosterUrl(rawLinkUrl);
      let isVideo = info.mediaType === 'video' || gestureKind === 'video' || gesturePlayer || isDirectVideoUrl(rawImageUrl) || isDirectVideoUrl(rawLinkUrl) || isBlob || isRedGifs || isTweetThumb || isXPoster;
      let targetMediaUrl = null;
      let mediaResolution = null;
      await fbStage(op, 'resolving', { expectedType: isVideo ? 'video' : 'image' });

      if(pinterestMedia){
        const media=await resolvePinterestMedia(pinterestMedia);
        if(!media){await fbFail(op,{stage:'resolve',code:'POST_MEDIA_UNAVAILABLE'});await flashBadge('ERR','#ef4444');return;}
        await fbSetPost(op,media.postUrl);
        if(media.hls){await executeRedditHlsDownload(media.url,settings,{pageUrl:media.postUrl,feedbackOp:op,provider:'pinterest'});return;}
        rawImageUrl=media.url;isVideo=media.kind==='video';
        mediaPlan=adaptCandidateToGroup({url:media.url,source:'pinterest_pin',score:95,tier:'original',allowVideo:isVideo});
        targetMediaUrl=mediaPlan?.primaryUrl;
      }

      // Fast path: Check for Danbooru DOM metadata before running full resolver search
      const isDanbooruHost = Boolean(
        tab?.id && (
          isDanbooruDomain(getUrlHostname(info.pageUrl)) ||
          isDanbooruDomain(getUrlHostname(rawImageUrl)) ||
          isDanbooruDomain(getUrlHostname(rawLinkUrl))
        )
      );

      let booruDomMeta = null;
      if (isDanbooruHost) {
        try {
          const clickedTarget = rawImageUrl || rawLinkUrl;
          const domRes = await queryBooruDomMetadata(tab.id, clickedTarget);
          if (isValidDanbooruMetadata(domRes, clickedTarget)) {
            booruDomMeta = domRes;
            console.log('[MediaLatch] Получены валидные DOM метаданные Danbooru (Fast Path):', sanitizeUrlForLog(booruDomMeta.originalUrl));
          }
        } catch (_) {}
      }

      if (booruDomMeta) {
        const ext = booruDomMeta.fileExt.toLowerCase();
        const extToMime = {
          jpg: 'image/jpeg',
          jpeg: 'image/jpeg',
          png: 'image/png',
          webp: 'image/webp',
          gif: 'image/gif',
          webm: 'video/webm',
          mp4: 'video/mp4'
        };
        const mime = extToMime[ext] || 'image/jpeg';
        const isFastVideo = booruDomMeta.isVideo || ext === 'webm' || ext === 'mp4';
        const isFastAnimated = booruDomMeta.isAnimated || ext === 'gif' || isFastVideo;

        mediaPlan = adaptCandidateToGroup({
          url: booruDomMeta.originalUrl,
          source: 'booru_dom_metadata',
          score: 95,
          tier: 'original',
          allowVideo: isFastVideo,
          isBooruCandidate: true,
          provider: 'DanbooruEngine',
          metadata: {
            contentType: mime,
            fileExt: ext,
            isAnimated: isFastAnimated,
            isVideo: isFastVideo,
            md5: booruDomMeta.md5,
            postId: booruDomMeta.postId,
            mimeEvidence: MIME_EVIDENCE.URL_HINT
          }
        });
        if (mediaPlan) {
          mediaPlan._domFastPath = true;
          mediaPlan.verified = false;
          mediaPlan.primaryUrl = booruDomMeta.originalUrl;
          targetMediaUrl = booruDomMeta.originalUrl;
          if (isFastVideo) isVideo = true;
        }
      }

      // The batch owner proved the post; only its internally admitted declared originals get this path.
      if (postMediaItemInfos.has(info) && info.postMediaPlan) {
        mediaPlan = info.postMediaPlan;
        targetMediaUrl = mediaPlan.primaryUrl;
      }
      // An admitted VK clip: the plan vkInlineRun built from the file VK's own Download returned; its bytes are checked by the one staged transfer.
      if (viaInline(info, 'vk') && vkClipStagedPlans.has(info.vkClipPlan)) {
        mediaPlan = info.vkClipPlan;
        targetMediaUrl = mediaPlan.primaryUrl;
      }

      // Fallback: If DOM metadata is absent or invalid, execute standard resolver search
      if (!targetMediaUrl || !mediaPlan) {
        if (isVideo && !isSankakuRendition(rawImageUrl, info.frameUrl || info.pageUrl || tab?.url)) {
          mediaResolution = await resolveMediaTarget({
            descriptor: createMediaDescriptor({
              type: 'video',
              src: rawImageUrl || rawLinkUrl,
              currentSrc: rawImageUrl || '',
              pageUrl: info.pageUrl,
              linkUrl: rawLinkUrl,
              poster: isXPoster ? (isXVideoPosterUrl(rawImageUrl) ? rawImageUrl : rawLinkUrl) : null,
              isBlobPlayer: isXPoster ? true : false,
              isXVideoPoster: isXPoster
            }),
            srcUrl: rawImageUrl,
            pageUrl: info.frameUrl || info.pageUrl || tab?.url,
            linkUrl: rawLinkUrl,
            tabId: tab?.id,
            frameId: info.frameId,
            domMeta: viaInline(info, 'generic') ? info.genericInline.meta : viaInline(info, 'vk') ? {} : undefined,
            redditGif:viaInline(info,'reddit') ? info.redditInlineMedia?.redditGif===true : undefined,
            gesturePlayer,
            gestureDocumentId,
            gestureAt,
            ownerDocumentId: ownerClaim.documentId || '',
            ownerProof:owner==='proven'?ownerProof:undefined,
            socialInline: viaInline(info, 'tiktok') ? info.tiktokInline : viaInline(info, 'instagram') ? info.instagramInline : undefined,
            inlineToken,
            redGifsEmbed: viaInline(info, 'reddit') && info.redditInlineRedGifs ? info.redditInlineRedGifs : undefined
          });
          if (mediaResolution?.redditHls) {
            // the same assembly from the context menu: the selected player's declared master, read by its own frame and validated again
            await executeRedditHlsDownload(mediaResolution.redditHls.url, settings, { pageUrl: info.pageUrl || tab?.url || '', feedbackOp: op });
            return;
          }
          const socialAuthor = FeedbackLib.safeAuthor(socialVideoSiteOf(info.frameUrl || info.pageUrl || tab?.url), mediaResolution?.socialAuthor);
          if (socialAuthor) {
            await fbSetAuthor(op, socialAuthor);
            settings.filenameAuthor = socialAuthor.name || socialAuthor.id;
            if (settings[socialAuthor.site + 'AuthorFolders'] === true) settings.author = authorFolder(socialAuthor.site, socialAuthor.name, socialAuthor.id);
          }
          targetMediaUrl = mediaResolution?.targetUrl;
          mediaPlan = mediaResolution?.mediaPlan;
        } else {
          mediaPlan = await resolveOriginalMediaPlan({
            srcUrl: rawImageUrl || '',
            pageUrl: info.frameUrl || info.pageUrl || tab?.url,
            linkUrl: rawLinkUrl,
            tabId: tab?.id,
            frameId: info.frameId,
            allowPostMedia: inlineDestinations.get(info)?.single !== true,
            ownerDocumentId: ownerClaim.documentId || '',
            ownerProof:owner==='proven'?ownerProof:undefined,
            // Inline admission froze this selected node; a later URL lookup could select a recycled node.
            domMeta: viaInline(info, 'generic') ? info.genericInline.meta : viaInline(info, 'vk') ? {} : undefined,
            // the explicit inline scope of a proven Pixiv control; only this trusted route sets it
            pixivInline: viaInline(info, 'pixiv') ? { mode: info.pixivInline.mode, count: info.pixivInline.count } : undefined
          });
          targetMediaUrl = mediaPlan?.primaryUrl;
        }
      }

      // the inline mode decides the shape of the answer: Save this is one exact page, Save all the whole declared list; the other shape is a mismatch, never the other scope
      if(viaInline(info, 'pixiv') && !mediaPlan?.error && (info.pixivInline.mode==='all')!==Boolean(mediaPlan?.pixivPostMedia))mediaPlan={error:'POST_MEDIA_MISMATCH'};
      if(mediaPlan?.pixivPostMedia){
        // admitted at entry for this exact preview; resolvePixivPostMedia bound the artwork id to that proven source and validated the complete list.
        // The preview may scroll away or be recycled during /pages: only a replaced (documentId) or navigated admitting document cancels the batch.
        let current='';
        if(owner==='proven' && ownerClaim.documentId)try{current=(await chrome.scripting.executeScript({target:{tabId:tab.id,documentIds:[ownerClaim.documentId]},injectImmediately:true,func:()=>location.href}))?.[0]?.result;}catch(_){}
        if(!current || current!==(info.frameUrl || info.pageUrl)){await fbFail(op,{stage:'resolve',code:'NO_MEDIA'});await flashBadge('ERR','#ef4444');return;}
        await fbDiscard(op);
        await savePixivPostMedia(mediaPlan.pixivPostMedia,info,tab);
        return;
      }
      if(['POST_MEDIA_MISMATCH','POST_MEDIA_UNAVAILABLE','BATCH_LIMIT'].includes(mediaPlan?.error)){
        await fbFail(op,{stage:'resolve',code:mediaPlan.error});await flashBadge('ERR','#ef4444');return;
      }
      if (mediaPlan?.pawchivePostMedia) {
        // the user chose to save a feed preview of a post with several originals: every distinct declared original is a separate item with its own operation
        await fbDiscard(op);
        await savePawchivePostMedia(mediaPlan.pawchivePostMedia, info, tab);
        return;
      }

      if (mediaPlan?.error === 'NOT_ARCHIVED') {
        // BUGFIX-MULTISITE-01: the site states this post's originals are not imported: its own failure (with the stated counts), not an unresolved click
        await fbFail(op, { stage: 'resolve', code: /^NOT_ARCHIVED(?:_P\d{1,3}_V\d{1,3})?$/.test(mediaPlan.failureCode || '') ? mediaPlan.failureCode : 'NOT_ARCHIVED' });
        await flashBadge('ERR', '#ef4444');
        return;
      }

      if (['sankaku','zerochan'].includes(mediaPlan?.provider) && ['NETWORK_TIMEOUT', 'NETWORK_ERROR'].includes(mediaPlan.error)) {
        await fbFail(op, { stage: 'resolve', code: mediaPlan.error, status: mediaPlan._verificationStatus });
        await flashBadge('ERR', '#ef4444');
        return;
      }

      const tProfilerPlan = (typeof performance !== 'undefined' && typeof performance.now === 'function') ? performance.now() : Date.now();
      console.log(`[Chooser Profiler] 2. media plan selected (+${(tProfilerPlan - tProfilerStart).toFixed(1)}ms, duration: ${(tProfilerPlan - tProfilerStart).toFixed(1)}ms, target: ${sanitizeUrlForLog(targetMediaUrl)})`);

      if (!targetMediaUrl || !mediaPlan || mediaPlan?._rateLimited || mediaPlan?._verificationStatus === 429 || mediaPlan?.error === 'RATE_LIMIT' || mediaPlan?._verificationStatus === 403 || mediaPlan?._verificationStatus === 401 || mediaPlan?.error === 'AUTH_REQUIRED' || mediaPlan?.error === 'NOT_FOUND') {
        if (mediaPlan?._rateLimited || mediaPlan?._verificationStatus === 429 || mediaPlan?.error === 'RATE_LIMIT' || mediaResolution?.error === 'RATE_LIMIT' || mediaResolution?.status === 429) {
          console.warn('[MediaLatch] Отмена скачивания из-за HTTP 429 (RATE_LIMIT):', sanitizeUrlForLog(rawImageUrl || rawLinkUrl));
          await fbFail(op, { stage: 'resolve', code: 'RATE_LIMIT', status: fbStatusIn([mediaPlan?._verificationStatus, mediaResolution?.status], [429]) });
          await flashBadge('RATE', '#f59e0b');
          return;
        }
        if (mediaPlan?._verificationStatus === 403 || mediaPlan?._verificationStatus === 401 || mediaPlan?.error === 'AUTH_REQUIRED' || mediaResolution?.error === 'AUTH_REQUIRED') {
          console.warn('[MediaLatch] Отмена скачивания: ' + (mediaPlan?.message || mediaResolution?.message || 'требуется активная сессия'));
          await fbFail(op, { stage: 'resolve', code: 'AUTH_REQUIRED', status: fbStatusIn([mediaPlan?._verificationStatus, mediaResolution?.status], [401, 403]) });
          await flashBadge('AUTH', '#f59e0b');
          return;
        }
        if (mediaResolution?.error === 'UNRESOLVED_BLOB_MEDIA') {
          console.warn('[MediaLatch] Отмена скачивания: не удалось разрешить blob URL (UNRESOLVED_BLOB_MEDIA)');
          // a positively identified stream that cannot be saved is an unsupported source, not an unresolved element
          const unsupportedStream = mediaResolution.reason === 'UNSUPPORTED_DASH_STREAM' || mediaResolution.reason === 'UNSUPPORTED_STREAM';
          await fbFail(op, { stage: 'resolve', code: unsupportedStream ? 'UNSUPPORTED_SOURCE' : 'UNRESOLVED_BLOB_MEDIA' });
          await flashBadge('ERR', '#ef4444');
          return;
        }
        if (!targetMediaUrl || !mediaPlan || mediaPlan?.error === 'NOT_FOUND') {
          console.warn('[MediaLatch] Не удалось определить медиа для сохранения');
          const notFound = mediaPlan?.error === 'NOT_FOUND';
          await fbFail(op, {
            stage: 'resolve',
            code: notFound ? 'NOT_FOUND' : 'NO_MEDIA',
            // Keep an observed status; a status the pipeline defaulted (marked unobserved) is not evidence.
            status: notFound && mediaPlan._verificationStatusObserved !== false ? mediaPlan._verificationStatus : null
          });
          await flashBadge('ERR', '#ef4444');
          return;
        }
      }

      // PIXIV-INLINE-01: a single Pixiv page claims its exact original while it runs, in the set that the items of a batch key their address by. An overlapping Save this / Save all of
      // the same page is therefore saved once: the batch skips that page as a duplicate (its slot is settled skipped, never saved), the other pages are untouched, and the claim is
      // released below, so a later explicit save of the page works.
      if (mediaPlan?.transport === 'pixiv' && !postMediaItemInfos.has(info) && inlineDedupe(info,targetMediaUrl) !== dedupeKey) {
        if (inFlightRequests.has(inlineDedupe(info,targetMediaUrl))) {
          dbg('menu', 'click', 'skipped', 'DUPLICATE_IN_FLIGHT', null, { cid: info.dbgCid, tab: tab && tab.id });
          await fbDiscard(op);
          return;
        }
        inFlightRequests.add(inlineDedupe(info,targetMediaUrl));
        pixivPageClaim = inlineDedupe(info,targetMediaUrl);
      }

      // The resolver selected this Pixiv asset; its declared CDN artwork ID is independent of a saved filename.
      let pixivPost = '';
      try {
        const u = new URL(targetMediaUrl), id = u.hostname === 'i.pximg.net' && u.protocol === 'https:' && /\/(\d+)_p\d+(?:_[a-z]+\d+)?\.[a-z0-9]+$/i.exec(u.pathname)?.[1];
        if (id) pixivPost = `https://www.pixiv.net/artworks/${id}`;
      } catch (_) {}
      await fbSetPost(op, pinterestMedia?.postUrl || mediaPlan?.metadata?.postUrl || mediaPlan?.metadata?.clipPage || pixivPost || (viaInline(info, 'vk') ? info.linkUrl : ''));

      const isProtected = Boolean(getProtectedHostInfo(targetMediaUrl) || mediaPlan?.transport === 'protectedBlob' || mediaPlan?.transport === 'protected');

      // Verify the final media MIME via actual network probe/protected fetch
      const tProfilerMimeStart = (typeof performance !== 'undefined' && typeof performance.now === 'function') ? performance.now() : Date.now();
      console.log(`[Chooser Profiler] 3. MIME check started (+${(tProfilerMimeStart - tProfilerStart).toFixed(1)}ms, target: ${sanitizeUrlForLog(targetMediaUrl)})`);
      const verifiedMime = await verifyFinalMediaMime(targetMediaUrl, mediaPlan, isVideo, info.frameUrl || info.pageUrl || tab?.url);
      const tProfilerMimeEnd = (typeof performance !== 'undefined' && typeof performance.now === 'function') ? performance.now() : Date.now();
      console.log(`[Chooser Profiler] 4. MIME check completed (+${(tProfilerMimeEnd - tProfilerStart).toFixed(1)}ms, duration: ${(tProfilerMimeEnd - tProfilerMimeStart).toFixed(1)}ms, verifiedMime: ${verifiedMime})`);

      if (mediaPlan?.verifiedBlob?.url && mediaPlan.verifiedBlob.url !== targetMediaUrl) {
        targetMediaUrl = mediaPlan.verifiedBlob.url;
      } else if (mediaPlan?.metadata?.verifiedUrl && mediaPlan.metadata.verifiedUrl !== targetMediaUrl) {
        targetMediaUrl = mediaPlan.metadata.verifiedUrl;
      }

      if (mediaPlan?._rateLimited || mediaPlan?._verificationStatus === 429 || mediaPlan?.error === 'RATE_LIMIT') {
        console.warn('[MediaLatch] Остановка конвейера сохранения из-за HTTP 429 (RATE_LIMIT):', sanitizeUrlForLog(targetMediaUrl));
        await fbFail(op, { stage: 'verify', code: 'RATE_LIMIT', status: fbStatusIn([mediaPlan?._verificationStatus], [429]) });
        await flashBadge('RATE', '#f59e0b');
        return;
      }

      if (mediaPlan?._verificationStatus === 403 || mediaPlan?._verificationStatus === 401 || mediaPlan?.error === 'AUTH_REQUIRED') {
        console.warn('[MediaLatch] Отмена скачивания: требуется авторизация (HTTP 403/401):', sanitizeUrlForLog(targetMediaUrl));
        await fbFail(op, { stage: 'verify', code: 'AUTH_REQUIRED', status: fbStatusIn([mediaPlan?._verificationStatus], [401, 403]) });
        await flashBadge('AUTH', '#f59e0b');
        return;
      }

      if (!verifiedMime && (isVideo || isProtected || mediaPlan?._domFastPath || mediaPlan?._probeFailed)) {
        console.warn('[MediaLatch] Финальная верификация MIME завершилась неудачей, скачивание отклонено:', sanitizeUrlForLog(targetMediaUrl));
        // PIXIV-SAVING-POLISH-01: a Pixiv probe that got no answer (deadline/network) is a network failure, not invalid content
        await fbFail(op, { stage: 'verify', code: (mediaPlan?.transport === 'pixiv' && mediaPlan._probeNetworkError) || 'MIME_NOT_VERIFIED' });
        if (mediaPlan?.verifiedBlob?.probeTaskKey) {
          await releaseOffscreenTask(mediaPlan.verifiedBlob.probeTaskKey, mediaPlan.verifiedBlob.blobUrl).catch(() => {});
          delete mediaPlan.verifiedBlob;
        }
        await flashBadge('ERR', '#ef4444');
        return;
      }

      const isXTweetVideo = Boolean(isTweetThumb) ||
                            Boolean(resolveTweetVideoThumbUrl(targetMediaUrl)) ||
                            Boolean(resolveTweetVideoThumbUrl(rawImageUrl)) ||
                            Boolean(targetMediaUrl && toTweetVideoUrl(targetMediaUrl)) ||
                            mediaResolution?.descriptor?.type === 'x_tweet_video' ||
                            mediaResolution?.classification?.sourceType === 'x_tweet_video';

      if (isXTweetVideo && targetMediaUrl) {
        await executeXTweetVideoGifDownload(targetMediaUrl, settings, { pageUrl: info.pageUrl || tab?.url || '', feedbackOp: op });
        return;
      }

      const isRedditGif = isRedditAnimationUrl(targetMediaUrl) ||
                          isRedditAnimationUrl(rawImageUrl) ||
                          mediaResolution?.classification?.sourceType === 'reddit_gif' ||
                          mediaPlan?.metadata?.sourceType === 'reddit_gif';

      if (isRedditGif && targetMediaUrl) {
        await executeRedditGifDownload(targetMediaUrl, settings, { pageUrl: info.pageUrl || tab?.url || '', feedbackOp: op });
        return;
      }

      await executeMediaDownload({
        targetImageUrl: targetMediaUrl,
        rawImageUrl: rawImageUrl || targetMediaUrl,
        settings,
        mediaPlan,
        pageUrl: info.frameUrl || info.pageUrl || tab?.url || '',
        feedbackOp: op
      });
    } catch (downloadError) {
      if (mediaPlan?.verifiedBlob?.probeTaskKey) {
        await releaseOffscreenTask(mediaPlan.verifiedBlob.probeTaskKey, mediaPlan.verifiedBlob.blobUrl).catch(() => {});
        delete mediaPlan.verifiedBlob;
      }
      if (downloadError?.message !== 'CANCELLED') console.error('[MediaLatch] Критическая ошибка при сохранении:', downloadError);
      await fbFail(op, { code: downloadError?.message });
      if (downloadError?.message !== 'CANCELLED') await flashBadge('ERR', '#ef4444');
    } finally {
      forgetMediaChoice(op || info.dbgCid);
      activeResolvingCount--;
      inFlightRequests.delete(dedupeKey);
      if (pixivPageClaim) inFlightRequests.delete(pixivPageClaim);
      if (!toolbarBadge.flashing) {
        await restoreOrClearBadge();
      }
    }
  } else if (info.menuItemId === 'save-x-media-item') {
    if (!tab?.id) {
      console.warn('[MediaLatch] Клик по X media меню без активного tab.id');
      return;
    }

    const op = await fbBegin({ pageUrl: tab.url || info.pageUrl || '', sourceUrl: '', site: fbSiteOf(tab.url || info.pageUrl, ''), cid: info.dbgCid, postingDraft:inlineDestinations.get(info)?.draftId, slot: info.batchSlot }, tab, info);
    registerMediaChoice(op || info.dbgCid,info,tab);
    const flashBadge = fbBadgeReporter(op);

    try {
      let mediaResult = null;
      if (viaInline(info, 'x')) {
        // The inline button's descriptor: built by this document's content script after it proved the owner again for this
        // very click (see handleXInlineSave); no context-menu cursor state is read. Everything below is the shared X pipeline.
        mediaResult = info.xInlineMedia;
      } else try {
        mediaResult = await chrome.tabs.sendMessage(tab.id, { action: 'GET_X_MEDIA_AT_CURSOR' });
      } catch (msgErr) {
        try {
          if (chrome.scripting?.executeScript) {
            await chrome.scripting.executeScript({
              target: { tabId: tab.id },
              injectImmediately: true,
              files: ['lib/debug_journal.js', 'lib/i18n_inline.js', 'lib/share_links.js', 'content/content_copy_kit.js', 'content/content_x.js', 'lib/inline_geometry.js', 'content/inline/dock.js', 'content/inline/core.js', 'content/inline/author.js', 'content/inline/sites/x.js', 'content/inline/bootstrap.js']
            });
            mediaResult = await chrome.tabs.sendMessage(tab.id, { action: 'GET_X_MEDIA_AT_CURSOR' });
          }
        } catch (injectErr) {
          console.warn('[MediaLatch] Не удалось связаться с content/content_x.js:', injectErr);
        }
      }

      const rawMediaUrl = mediaResult?.url || mediaResult?.src;
      // CLAUDE-RESUME-04: an unplayed X player has no address yet. When the content script proved it as a post's own player (X's own video poster and
      // the owning post), the existing recovery below reads the post's declared MP4; the poster is never the media and nothing is guessed.
      const unplayedOwnedXPlayer = Boolean(mediaResult) && !rawMediaUrl && mediaResult.type === 'video' && mediaResult.isBlobPlayer === true &&
        mediaResult.isHlsOnly !== true && isXVideoPosterUrl(mediaResult.poster) && Boolean(mediaResult.tweetId || mediaResult.postUrl);
      dbg('x', 'descriptor', mediaResult && (rawMediaUrl || unplayedOwnedXPlayer) ? 'ok' : 'refused', mediaResult && (rawMediaUrl || unplayedOwnedXPlayer) ? undefined : (mediaResult ? 'NO_ADDRESS' : 'NO_DESCRIPTOR'), () => (mediaResult ? {
        type: mediaResult.type, host: rawMediaUrl, blob: mediaResult.isBlobPlayer === true, hls: mediaResult.isHlsOnly === true, isQuote: mediaResult.isQuoteTweet === true,
        postId: mediaResult.tweetId || undefined, mediaId: mediaResult.mediaIdHint || undefined, index: mediaResult.mediaIndex, inline: viaInline(info, 'x')
      } : null), { cid: info.dbgCid, op, tab: tab.id });
      if (!mediaResult || (!rawMediaUrl && !unplayedOwnedXPlayer)) {
        console.warn('[MediaLatch] Медиа под курсором на странице X не найдено');
        await fbFail(op, { stage: 'resolve', code: 'NO_MEDIA' });
        await flashBadge('ERR', '#ef4444');
        return;
      }
      if (!mediaResult.url) {
        mediaResult.url = rawMediaUrl;
      }

      const settings = await getSavingSettings(op,inlineDestinations.get(info),op || info.dbgCid);
      settings.askMp4Format = false;
      settings.animationFormat ||= 'mp4';

      await fbSetPost(op, mediaResult.postUrl);
      settings.filenamePublishedAt = xPublicationTime(mediaResult);
      const authorId = xAuthorFromPost(mediaResult.authorPostUrl);
      // The context-menu cache only pins optional identity; it never grants media-source authority.
      if (!viaInline(info,'x')) {
        const captured=lastDetectedXMediaByTab.get(tab.id);
        if(captured && Date.now()-captured.timestamp<15000 && captured.media?.authorPostUrl===mediaResult.authorPostUrl && captured.media?.tweetId===mediaResult.tweetId && (captured.frameId || 0)===(info.frameId || 0))info.authorDocumentId=captured.documentId;
      }
      await fbSetAuthor(op, await selectedXAccount(info,tab,mediaResult));
      settings.filenameAuthor = authorId || '';
      if(settings.xAuthorFolders===true)settings.xAuthor=authorId;
      await fbStage(op, 'resolving', {
        sourceUrl: mediaResult.url,
        expectedType: mediaResult.type === 'image' ? 'image' : settings.inlineFormat === 'gif' ? 'gif' : 'video'
      });

      const classification = classifyMediaTarget({
        url: mediaResult.url,
        domType: mediaResult.type,
        poster: mediaResult.poster,
        mime: mediaResult.mime
      });

      if (mediaResult.type === 'x_tweet_video' || classification?.sourceType === 'x_tweet_video') {
        let isValidTweetVideo = false;
        try {
          const parsed = new URL(mediaResult.url);
          if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
            const h = parsed.hostname.toLowerCase();
            const p = parsed.pathname.toLowerCase();
            if (h === 'video.twimg.com' && p.includes('/tweet_video/') && p.endsWith('.mp4')) {
              isValidTweetVideo = true;
            }
          }
        } catch (e) {}

        if (!isValidTweetVideo) {
          console.warn('[MediaLatch] Отклонен неподходящий URL X tweet_video:', sanitizeUrlForLog(mediaResult.url));
          await fbFail(op, { stage: 'verify', code: 'INVALID_MEDIA' });
          await flashBadge('ERR', '#ef4444');
          return;
        }

        const dedupeKey = inlineDedupe(info,mediaResult.url);
        if (inFlightRequests.has(dedupeKey)) {
          console.warn('[MediaLatch] Загрузка этого X медиа уже выполняется:', sanitizeUrlForLog(rawImageUrl || rawLinkUrl || ''));
          await fbDiscard(op);
          return;
        }
        inFlightRequests.add(dedupeKey);
        activeResolvingCount++;

        try {
          await executeXTweetVideoGifDownload(mediaResult.url, settings, { pageUrl: tab.url || info.pageUrl || '', feedbackOp: op });
        } catch (err) {
          console.error('[MediaLatch] Ошибка конвертации и скачивания X tweet video:', err);
          await flashBadge('ERR', '#ef4444');
        } finally {
          activeResolvingCount--;
          inFlightRequests.delete(dedupeKey);
          if (!toolbarBadge.flashing) {
            await restoreOrClearBadge();
          }
        }
      } else if (mediaResult.type === 'video') {
        let rawVideoUrl = mediaResult.src || mediaResult.url;
        const isBlobOrManifest = !rawVideoUrl || rawVideoUrl.startsWith('blob:') || mediaResult.isBlobPlayer || isHlsManifestUrl(rawVideoUrl);

        if (mediaResult.recoveredMp4Url) {
          rawVideoUrl = mediaResult.recoveredMp4Url;
        } else if (mediaResult.isHlsOnly && !isBlobOrManifest) {
          console.warn('[MediaLatch] Видео в посте X доступно только в виде HLS-потока (m3u8) без прямого MP4 варианта:', sanitizeUrlForLog(mediaResult.postUrl || rawVideoUrl));
          await fbFail(op, { stage: 'resolve', code: 'HLS_ONLY' });
          await flashBadge('ERR', '#ef4444');
          return;
        } else if (isBlobOrManifest) {
          // Player exposed only blob: or a manifest: recover direct MP4 variant from first-party post metadata
          const recovery = await recoverXPostMp4Variant(tab.id, mediaResult);
          if (recovery.ok && recovery.mp4Url) {
            rawVideoUrl = recovery.mp4Url;
          } else if (recovery.isHlsOnly) {
            console.warn('[MediaLatch] Видео в посте X доступно только в виде HLS-потока (m3u8) без прямого MP4 варианта:', sanitizeUrlForLog(mediaResult.postUrl || rawVideoUrl));
          await fbFail(op, { stage: 'resolve', code: 'HLS_ONLY' });
            await flashBadge('ERR', '#ef4444');
            return;
          } else {
            console.warn('[MediaLatch] Не удалось восстановить прямой MP4 из метаданных поста X для blob-плеера:', sanitizeUrlForLog(mediaResult.postUrl || rawVideoUrl), describeXRecoveryFailure(recovery));
            await fbFail(op, { stage: 'resolve', code: 'NO_MEDIA' });
            await flashBadge('ERR', '#ef4444');
            return;
          }
        }

        if (!isValidXVideoCdnUrl(rawVideoUrl)) {
          console.warn('[MediaLatch] Невалидный CDN хост для видео X:', sanitizeUrlForLog(rawVideoUrl));
          await flashBadge('ERR', '#ef4444');
          return;
        }

        let parsedUrl;
        try {
          parsedUrl = new URL(rawVideoUrl);
        } catch (_) {
          console.warn('[MediaLatch] Некорректный URL видео с X:', sanitizeUrlForLog(rawVideoUrl));
          await flashBadge('ERR', '#ef4444');
          return;
        }
        if (parsedUrl.protocol !== 'https:' && parsedUrl.protocol !== 'http:') {
          console.warn('[MediaLatch] Неподдерживаемый протокол видео с X:', sanitizeUrlForLog(rawVideoUrl));
          await flashBadge('ERR', '#ef4444');
          return;
        }

        const dedupeKey = inlineDedupe(info,rawVideoUrl);
        if (inFlightRequests.has(dedupeKey)) {
          console.warn('[MediaLatch] Загрузка этого видео уже выполняется:', sanitizeUrlForLog(rawImageUrl || rawLinkUrl || ''));
          await fbDiscard(op);
          return;
        }
        inFlightRequests.add(dedupeKey);
        activeResolvingCount++;

        try {
          await setBadge('...', '#9333ea');
          const probe = await probeVideoUrlDetails(rawVideoUrl);
          if (probe && (probe.status === 401 || probe.status === 403 || probe.requiresAuth)) {
            console.warn('[MediaLatch] Ошибка авторизации видео с X (HTTP 401/403):', sanitizeUrlForLog(rawVideoUrl));
            await fbFail(op, { stage: 'verify', code: 'AUTH_REQUIRED', status: fbStatusIn([probe?.status], [401, 403]) });
            await flashBadge('AUTH', '#f59e0b');
            return;
          }
          if (probe && (probe.status === 429 || probe.error === 'RATE_LIMIT')) {
            console.warn('[MediaLatch] Превышен лимит запросов для видео с X (HTTP 429):', sanitizeUrlForLog(rawVideoUrl));
            await fbFail(op, { stage: 'verify', code: 'RATE_LIMIT', status: fbStatusIn([probe?.status], [429]) });
            await flashBadge('RATE', '#f59e0b');
            return;
          }
          if (!probe || !probe.ok) {
            console.warn('[MediaLatch] Ошибка проверки доступности видео с X:', probe?.error || probe?.status);
            await fbFail(op, { stage: 'verify', code: probe?.error, status: Number.isInteger(probe?.status) ? probe.status : null });
            await flashBadge('ERR', '#ef4444');
            return;
          }

          const verifiedType = (probe.contentType || '').split(';')[0].trim().toLowerCase();
          const isAcceptableMp4Mime = (
            verifiedType === 'video/mp4' ||
            ((verifiedType === 'application/octet-stream' || verifiedType === 'binary/octet-stream' || verifiedType === '') &&
             isDirectVideoUrl(rawVideoUrl) && !rawVideoUrl.toLowerCase().includes('.webm') && !rawVideoUrl.toLowerCase().includes('.mov'))
          );
          if (verifiedType === 'video/webm' || verifiedType === 'video/quicktime' || verifiedType.includes('webm') || verifiedType.includes('quicktime') || !isAcceptableMp4Mime) {
            console.warn('[MediaLatch] Отклонен неподходящий Content-Type для X MP4:', verifiedType);
            await fbFail(op, { stage: 'verify', code: 'INVALID_MEDIA' });
            await flashBadge('ERR', '#ef4444');
            return;
          }

          // Bounded MP4 container byte verification
          const containerCheck = await verifyMp4ContainerBytes(rawVideoUrl);
          if (!containerCheck.ok) {
            console.warn('[MediaLatch] Отклонен невалидный MP4 контейнер для видео с X:', containerCheck.error, containerCheck.sniffedMime || '');
            await fbFail(op, { stage: 'verify', code: 'INVALID_CONTAINER' });
            await flashBadge('ERR', '#ef4444');
            return;
          }

          const mediaPlan = adaptCandidateToGroup({
            url: rawVideoUrl,
            source: 'x_video',
            tier: 'original',
            score: 90,
            contentType: 'video/mp4',
            mediaType: 'video',
            verified: true
          });

          await executeMediaDownload({
            targetImageUrl: rawVideoUrl,
            rawImageUrl: rawVideoUrl,
            settings,
            mediaPlan,
            pageUrl: tab.url || info.pageUrl || '',
            feedbackOp: op
          });
        } catch (err) {
          console.error('[MediaLatch] Ошибка скачивания видео с X:', err);
          await flashBadge('ERR', '#ef4444');
        } finally {
          activeResolvingCount--;
          inFlightRequests.delete(dedupeKey);
          if (!toolbarBadge.flashing) {
            await restoreOrClearBadge();
          }
        }
      } else if (mediaResult.type === 'image') {
        const rawImageUrl = mediaResult.url;
        const dedupeKey = inlineDedupe(info,rawImageUrl);
        if (inFlightRequests.has(dedupeKey)) {
          console.warn('[MediaLatch] Загрузка этого изображения уже выполняется:', sanitizeUrlForLog(rawImageUrl || rawLinkUrl || ''));
          await fbDiscard(op);
          return;
        }
        inFlightRequests.add(dedupeKey);
        activeResolvingCount++;

        try {
          await setBadge('...', '#9333ea');
          const mediaPlan = await resolveOriginalMediaPlan({
            srcUrl: rawImageUrl,
            pageUrl: tab.url || info.pageUrl,
            tabId: tab.id,
            // The item-bound X descriptor already selected this source; a later DOM lookup can only borrow a recycled owner.
            domMeta: {}
          });
          const targetImageUrl = mediaPlan?.primaryUrl;

          if (!targetImageUrl && !mediaPlan) {
            console.warn('[MediaLatch] Не удалось определить изображение для сохранения с X:', sanitizeUrlForLog(rawImageUrl));
            await flashBadge('ERR', '#ef4444');
            return;
          }

          await executeMediaDownload({
            targetImageUrl,
            rawImageUrl,
            settings,
            mediaPlan,
            pageUrl: tab.url || info.pageUrl || '',
            feedbackOp: op
          });
        } catch (err) {
          console.error('[MediaLatch] Ошибка скачивания изображения с X:', err);
          await flashBadge('ERR', '#ef4444');
        } finally {
          activeResolvingCount--;
          inFlightRequests.delete(dedupeKey);
          if (!toolbarBadge.flashing) {
            await restoreOrClearBadge();
          }
        }
      } else {
        console.warn('[MediaLatch] Неподдерживаемый тип медиа с X:', mediaResult.type);
        await fbFail(op, { stage: 'resolve', code: 'UNSUPPORTED_MEDIA' });
        await flashBadge('ERR', '#ef4444');
      }
    } catch (outerErr) {
      console.error('[MediaLatch] Общая ошибка при обработке X media:', outerErr);
      await flashBadge('ERR', '#ef4444');
    } finally { forgetMediaChoice(op || info.dbgCid); }
  }
}
const mediaSearch = globalThis.MediaLatchMediaSearch?.create({chrome, admitContext:resolveContextOwner, allowsSource:globalThis.MediaLatchSources?.allows});
async function onNativeMenuClicked(info,tab){
  if(info.menuItemId==='save-animation-original' || info.menuItemId==='save-animation-gif')return savePixivUgoiraFromMenu(info,tab);
  if(info.menuItemId===FIND_ORIGINAL_MENU_ID){
    return mediaSearch?.openContext({...info,frameId:info.frameId ?? 0},tab).catch(()=>false);
  }
  if(info.menuItemId!=='prepare-post-item')return onContextMenuClicked(info,tab);
  if(!posts||!Number.isInteger(tab?.id)||!['image','video'].includes(info.mediaType))return;
  try{
  const row=await posts.begin({workspace:true,source:info.frameUrl||info.pageUrl||tab.url,count:1,collecting:true}),selected={...info,menuItemId:'save-image-item'};
  if(!row.reused){
    inlineDestinations.set(selected,{kind:'posting',draftId:row.id,single:true});
    try{await onContextMenuClicked(selected,tab);await posts.finish(row.id);}
    catch{await posts.finish(row.id,'POST_INTERRUPTED').catch(()=>{});}
  }
  try{await postOverlays.open(row.id,{tab,url:info.frameUrl||info.pageUrl||tab.url});}catch{await openPostingEditor(row.id);}
  }catch{await flashBadge('ERR','#ef4444');}
}
chrome.contextMenus.onClicked.addListener((info,tab)=>info.menuItemId==='save-video-frame-item' ? saveVideoFrame(tab,{context:info}) : onNativeMenuClicked(info,tab));
