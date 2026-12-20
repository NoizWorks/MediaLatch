// Use the same resolver as Save, but fail closed before a draft can stage a rendition.
function isBooruInlinePage(value){
  try{const url=new URL(value);return url.protocol==='https:'&&Boolean(MediaLatchBooruInline.family(url.hostname));}catch{return false;}
}
async function registerBooruInline(){
  if(!chrome.scripting?.registerContentScripts)return;
  const domains=MediaLatchBooruInline.domains;
  const scripts=['lib/i18n_inline.js','lib/share_links.js','lib/sites.js','lib/inline_geometry.js',
    'content/inline/dock.js', 'content/inline/core.js','content/inline/author.js','content/inline/sites/generic.js','content/inline/bootstrap.js'];
  const names=new Set(MediaLatchSites.GENERIC_INLINE_DOMAINS),match=hosts=>hosts.map(host=>'https://*.'+host+'/*');
  const wanted=[
    {id:'booru-credit',matches:match(domains.filter(host=>names.has(host))),js:['lib/booru_inline.js'],runAt:'document_start'},
    {id:'booru-inline',matches:match(domains.filter(host=>!names.has(host))),js:['lib/booru_inline.js',...scripts],runAt:'document_start'}
  ];
  const current=await chrome.scripting.getRegisteredContentScripts({ids:wanted.map(entry=>entry.id)});
  const existing=new Map(current.map(entry=>[entry.id,entry]));
  const fresh=wanted.filter(entry=>!existing.has(entry.id));
  const updates=wanted.filter(entry=>{
    const old=existing.get(entry.id);
    return old&&(entry.matches.join()!==old.matches?.join()||entry.js.join()!==old.js?.join());
  });
  if(fresh.length)await chrome.scripting.registerContentScripts(fresh);
  if(updates.length)await chrome.scripting.updateContentScripts(updates);
}
void registerBooruInline().catch(()=>{});

function booruInlinePosting(raw,media){
  const B=globalThis.MediaLatchBooruInline,here=new URL(media.postUrl);
  const engine=B?.family(here.hostname);
  if(!engine)return;
  if(!raw)return null;
  const link=B.sourceUrl(raw?.page);
  const page=link&&new URL(link).origin===here.origin&&B.postPage(link)?link:media.postLink||here.href;
  const original=B.sourceUrl(raw?.original);
  const hash=booruUrlHash(media.src),originalHash=booruUrlHash(original);
  const ownOriginal=original&&(new URL(original).origin===new URL(media.src).origin||B.family(new URL(original).hostname)===engine);
  return {page,sourceUrl:B.sourceUrl(raw?.sourceUrl)||page,author:B.author(raw?.author),
    original:ownOriginal&&!B.rendition(original)&&!isThumbnailUrl(original)&&MediaLatchSources.allows(original,page)&&(!hash||!originalHash||hash===originalHash)?original:''};
}

async function booruOriginalDraftPlan(media,sender){
  const {page,original}=media.booru,B=MediaLatchBooruInline;
  const dataAttrs=original?[original,...media.meta.dataAttrs]:media.meta.dataAttrs;
  const plan=await resolveOriginalMediaPlan({srcUrl:media.src,pageUrl:media.postUrl,linkUrl:page,
    tabId:sender.tab.id,frameId:sender.frameId,ownerDocumentId:sender.documentId,ownerProof:undefined,
    domMeta:{...media.meta,dataAttrs}});
  const admits=url=>url&&(original?url===original:!B.rendition(url)&&!isThumbnailUrl(url));
  if(!plan?.error&&admits(plan?.primaryUrl)&&
      (original||plan.tier==='original'||plan.source==='specialized_provider'||B.originalPath(plan.primaryUrl))){
    plan.variants=plan.variants.filter(variant=>admits(variant.url));
    if(plan.metadata)delete plan.metadata.fallbackUrl;
    return plan;
  }
  if(original&&!plan?.error)return adaptCandidateToGroup({url:original,source:'booru_dom_metadata',tier:'original',score:100,
    allowVideo:media.kind==='video',isBooruCandidate:media.kind==='video'});
  throw Error('POST_NO_MEDIA');
}
