// Private viewer sessions and trusted extension-frame routing; initialized after the download manager.
// Only completed local image jobs, or MP4 ones, authorize a preview; content pages never choose a disk path or source URL.
function previewImage(job) {const output=downloadManager.preview(job.id,job.op);return job.state==='complete' && !output?.cloud && MediaLatchThumbnails.originalMime(output?.mime)}
async function savedImageJob(id,op) {
  const job=(await downloadManager.list()).jobs.find(j=>j.id===id && j.op===op);
  if(!job || !previewImage(job))throw Error('PREVIEW_UNAVAILABLE');
  return job;
}
// A late cache write cannot resurrect bytes after its operation was removed.
if(chrome.runtime?.onMessage?.addListener)chrome.runtime.onMessage.addListener((m,sender,respond)=>{
  if(m?.action!=='ORIGINAL_PREVIEW_STORED')return false;
  if(sender?.id!==chrome.runtime.id || sender.tab || sender.url!==chrome.runtime.getURL('offscreen.html'))return false;
  (async()=>{if(!(await downloadManager.list()).jobs.some(j=>j.id===m.id && downloadManager.previewOperation(j.id,j.op)===m.op))await MediaLatchThumbnails.originals(indexedDB).remove(m.id,m.op)})().then(()=>respond({success:true}),()=>respond({success:false}));return true;
});
const imageViewers=new Map(),IMAGE_VIEWERS_KEY='medialatchImageViewers';
// Session storage is extension-private and survives MV3 suspension, but never a browser restart.
const imageViewersReady=chrome.storage.session.get(IMAGE_VIEWERS_KEY).then(data=>{
  const rows=Array.isArray(data?.[IMAGE_VIEWERS_KEY])?data[IMAGE_VIEWERS_KEY]:[];
  for(const row of rows.slice(-8))if(row && /^[a-f0-9-]{36}$/.test(row.token) && typeof row.id==='string' && typeof row.op==='string' && Number.isSafeInteger(row.tab) && /^https?:\/\//.test(row.origin) && Number.isFinite(row.created) && Date.now()-row.created>=0 && Date.now()-row.created<=3600000 && typeof row.document==='string')imageViewers.set(row.token,{id:row.id,op:row.op,tab:row.tab,origin:row.origin,created:row.created,document:row.document});
}).catch(()=>{});
let imageViewerWrite=Promise.resolve();
function saveImageViewers(){
  const rows=[...imageViewers].map(([token,s])=>({token,...s}));
  const write=imageViewerWrite.then(()=>chrome.storage.session.set({[IMAGE_VIEWERS_KEY]:rows}));imageViewerWrite=write.catch(()=>{});return write;
}
async function forgetImageViewers(tabId){await imageViewersReady;for(const [key,s] of imageViewers)if(s.tab===tabId)imageViewers.delete(key);await saveImageViewers()}
async function openSavedImage(id,op,target) {
  await savedImageJob(id,op);await imageViewersReady;
  const tab=target || (await chrome.tabs.query({active:true,currentWindow:true}))[0];
  for(const [key,s] of imageViewers)if(Date.now()-s.created>3600000 || s.tab===tab?.id)imageViewers.delete(key);
  if(Number.isSafeInteger(tab?.id) && /^https?:\/\//.test(tab.url || '')) {
    const token=crypto.randomUUID();
    while(imageViewers.size>=8)imageViewers.delete(imageViewers.keys().next().value);
    imageViewers.set(token,{id,op,tab:tab.id,origin:new URL(tab.url).origin,created:Date.now(),document:''});
    try {
      await saveImageViewers();
      const {uiMotion}=await chrome.storage.local?.get?.('uiMotion')?.catch(()=>({})) || {};
      const show=()=>chrome.tabs.sendMessage(tab.id,{action:'MEDIALATCH_VIEWER_SHOW',token,uiMotion:uiMotion==='full'||uiMotion==='reduced'?uiMotion:undefined},{frameId:0});
      let result;
      try {result=await show()}catch {
        await chrome.scripting.executeScript({target:{tabId:tab.id,frameIds:[0]},files:['content/content_viewer.js']});
        result=await show();
      }
      if(result?.success)return;
    }catch { /* Restricted pages use the manager's identical viewer. */ }
    imageViewers.delete(token);
  }
  await saveImageViewers().catch(()=>{});
  await chrome.tabs.create({url:chrome.runtime.getURL('popup/popup.html')+'?previewJob='+encodeURIComponent(id)+'&previewOp='+encodeURIComponent(op)+'#downloads'});
}
chrome.tabs?.onRemoved?.addListener(tabId=>{void forgetImageViewers(tabId).catch(()=>{})});
chrome.tabs?.onUpdated?.addListener((tabId,change)=>{if(change.status==='loading')void forgetImageViewers(tabId).catch(()=>{})});
if(chrome.runtime?.onMessage?.addListener)chrome.runtime.onMessage.addListener((m,sender,respond)=>{
  if(!['IMAGE_PREVIEW_CHECK','IMAGE_PREVIEW_OPEN','IMAGE_PREVIEW_CLOSE'].includes(m?.action))return false;
  const own=sender?.id===chrome.runtime.id,url=sender?.url?.split(/[?#]/)[0];
  const page=own && ['popup/popup.html','popup/quick.html'].some(p=>url===chrome.runtime.getURL(p));
  (async()=>{
  await imageViewersReady;
  const session=typeof m.token==='string'?imageViewers.get(m.token):null;
  const embedded=own && url===chrome.runtime.getURL('')+'popup/preview.html' && session && sender.tab?.id===session.tab && sender.frameId>0 && typeof sender.documentId==='string' && (m.action==='IMAGE_PREVIEW_CLOSE' || Date.now()-session.created<=3600000) && (!session.document || session.document===sender.documentId);
  if(!page && !embedded)throw Error('FORBIDDEN');
    if(embedded){
      const tab=await chrome.tabs.get(session.tab);
      if(new URL(tab.url).origin!==session.origin)throw Error('FORBIDDEN');
      session.document=sender.documentId;await saveImageViewers();
      if(m.action==='IMAGE_PREVIEW_CLOSE'){
        imageViewers.delete(m.token);await saveImageViewers();
        await chrome.tabs.sendMessage(session.tab,{action:'MEDIALATCH_VIEWER_HIDE',token:m.token},{frameId:0});
        return {success:true};
      }
      if(m.action!=='IMAGE_PREVIEW_CHECK')throw Error('FORBIDDEN');
    }
    const id=m.id || session?.id,op=m.op || session?.op,job=await savedImageJob(id,op);
    if(m.action==='IMAGE_PREVIEW_OPEN'){await openSavedImage(job.id,job.op);return {success:true}}
    if(m.action!=='IMAGE_PREVIEW_CHECK')throw Error('FORBIDDEN');
    if(embedded)await chrome.tabs.sendMessage(session.tab,{action:'MEDIALATCH_VIEWER_READY',token:m.token},{frameId:0});
    const gallery=(await downloadManager.list()).jobs.filter(previewImage).map(j=>({id:j.id,op:j.op,filename:j.filename}));
    const routedFolder=page?downloadManager.routedFolder?.(job.id,job.op):'';
    return {success:true,id:job.id,op:job.op,previewOp:downloadManager.previewOperation(job.id,job.op),filename:job.filename,directory:downloadManager.preview(job.id,job.op).directory,gallery,...(routedFolder?{routedFolder}:{})};
  })().then(respond,()=>respond({success:false,error:'PREVIEW_UNAVAILABLE'}));return true;
});
