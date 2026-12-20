import {cleanVK} from './vk.js';
import {telegramChannels} from './cloud.js';
import { createStore } from './store.js';
import '../../../lib/posting_store.js';
export const captionOf=d=>globalThis.MediaLatchPosts.render(d);
const ID=/^post-[a-f0-9-]{36}$/,FILE=/^job-post-[a-f0-9-]{36}$/;
const STATES=new Set(['draft','scheduled','sending','published','uncertain','deleting','remote_scheduled']);
export function cleanDraft(p){
  if(!p || !ID.test(p.id) || !STATES.has(p.state) || typeof p.text!=='string' || !Array.isArray(p.items) || p.items.length>10 || !Number.isSafeInteger(p.revision))return null;
  const source=globalThis.MediaLatchPosts.source(p.source);
  const items=p.items.filter(i=>FILE.test(i.id)&&typeof i.name==='string'&&i.name.length<=240&&['ready','preparing','failed'].includes(i.state)).map(i=>({id:i.id,name:i.name,state:i.state,mime:typeof i.mime==='string'?i.mime:'',size:Number.isSafeInteger(i.size)?i.size:0}));
  if(items.length!==p.items.length)return null;
  let fields;try{fields=globalThis.MediaLatchPosts.edits({...p,channel:p.channel || '',delivery:p.delivery==='media'?'media':'document'});}catch{return null;}
  const upload=p.upload && FILE.test(p.upload.id)?{id:p.upload.id,size:p.upload.size,mime:p.upload.mime}:null;
  const postId=p.messageIds?.[0];
  const vkPostUrl=p.state==='published'&&p.target?.provider==='vk'&&p.target.root===fields.channel&&/^vk:-[1-9][0-9]{0,14}$/.test(fields.channel)&&Array.isArray(p.messageIds)&&p.messageIds.length===1&&Number.isSafeInteger(postId)&&postId>0?'https://vk.ru/wall'+fields.channel.slice(3)+'_'+postId:'';
  const vkEditText=typeof p.vkEdit?.text==='string'&&p.vkEdit.text.length<=15895?p.vkEdit.text:null;
  let secondaryResult;
  if(p.secondaryResult!==undefined){
    const r=p.secondaryResult;
    if(!r||!globalThis.MediaLatchPosts.CHANNEL.test(r.channel || '')||!['pending','sending','failed','uncertain','published'].includes(r.state)||typeof r.error!=='string'||!/^(?:[A-Z_]{1,80})?$/.test(r.error))return null;
    secondaryResult={channel:r.channel,state:r.state,error:r.error};
    if(r.manualPublication===true)secondaryResult.manualPublication=true;
    if(typeof r.postUrl==='string'&&/^https:\/\/vk\.ru\/wall-[1-9][0-9]{0,14}_[1-9][0-9]*$/.test(r.postUrl)&&r.channel.startsWith('vk:')&&r.postUrl.startsWith('https://vk.ru/wall'+r.channel.slice(3)+'_'))secondaryResult.postUrl=r.postUrl;
  }
  return {...fields,...secondaryResult?{secondaryResult}:{},id:p.id,state:p.state,vkPostUrl,vkEditText,manualPublication:Number.isSafeInteger(p.manualPublishedAt),source,originalText:typeof p.originalText==='string'&&p.originalText.length<=10000?p.originalText:undefined,captureTags:typeof p.captureTags==='string'&&p.captureTags.length<=1000?p.captureTags:'',authorProfile:globalThis.MediaLatchPosts.linkUrl(p.authorProfile),shareSource:globalThis.MediaLatchPosts.linkUrl(p.shareSource),collecting:p.collecting===true,upload,items,revision:p.revision,error:typeof p.error==='string'?p.error:'',createdAt:p.createdAt,scheduledAt:Number.isSafeInteger(p.scheduledAt)?p.scheduledAt:null,optimizedPhotos:Array.isArray(p.optimizedPhotos)?p.optimizedPhotos.filter(i=>FILE.test(i.id)&&Number.isSafeInteger(i.size)&&i.size>0&&i.size<=9500000):[]};
}
export function createPosts(chrome,token=''){
  const request=m=>chrome.runtime.sendMessage({...m,...token?{token}:{}});
  const store=createStore({drafts:[],copySourceText:true,timing:null,telegram:{state:'disconnected',channels:[]},vk:cleanVK(null),status:'loading',error:'',errorContext:null,busy:false,presets:null,presetsStatus:'loading',presetError:''});let disposed=false,reading,queued,presetRead=0,loadedAt=0,presetsAt=0,invalidated=true;
  async function loadPresets(){
    if(store.getState().busy)return;
    const ticket=++presetRead;store.setState({presetsStatus:'loading',presetError:''});
    try{const r=await request({action:'POSTS_PRESETS_LIST'});if(!r?.success||!r.presets)throw Error(r?.error||'POST_PRESETS_FAILED');const presets=globalThis.MediaLatchPosts.presetLibrary(r.presets);if(!disposed&&ticket===presetRead){presetsAt=Date.now();store.setState({presets,presetsStatus:'ready',presetError:''});}}
    catch(e){if(!disposed&&ticket===presetRead)store.setState({presetsStatus:'error',presetError:/^(POST_[A-Z_]+|STORAGE_[A-Z_]+)$/.test(e?.message)?e.message:'POST_PRESETS_FAILED'});}
  }
  async function presetAction(action,input){
    if(store.getState().busy)return null;const ticket=++presetRead;store.setState({busy:true,presetError:''});
    try{const r=await request({action,...input});if(!r?.success||!r.presets)throw Error(r?.error||'POST_PRESETS_FAILED');const presets=globalThis.MediaLatchPosts.presetLibrary(r.presets);if(!disposed&&ticket===presetRead)store.setState({presets,presetsStatus:'ready'});return presets;}
    catch(e){if(!disposed)store.setState({presetsStatus:'error',presetError:/^(POST_[A-Z_]+|VK_[A-Z_]+|CLOUD_[A-Z_]+|STORAGE_[A-Z_]+)$/.test(e?.message)?e.message:'POST_PRESETS_FAILED'});return null;}
    finally{if(!disposed)store.setState({busy:false});}
  }
  async function load(){
    if(disposed)return;
    if(reading)return queued || (queued=reading.then(()=>{queued=null;return load();}));
    invalidated=false;
    if(!loadedAt)store.setState({status:'loading'});
    reading=Promise.resolve().then(async()=>{try{const r=await request({action:'POSTS_LIST'});if(!r?.success||!Array.isArray(r.drafts))throw Error(r?.error);const drafts=r.drafts.map(cleanDraft);if(drafts.some(p=>!p))throw Error('POST_INVALID');if(!disposed){loadedAt=Date.now();store.setState({drafts,copySourceText:r.copySourceText!==false,timing:r.timing,telegram:{state:r.telegram?.state==='connected'?'connected':'disconnected',channels:telegramChannels(r.telegram?.channels),connectedAt:r.telegram?.connectedAt,supportsUrlButton:r.telegram?.supportsUrlButton===true,supportsNativeSchedule:r.telegram?.supportsNativeSchedule===true},vk:cleanVK(r.vk),status:'ready'});}}catch{invalidated=true;if(!disposed)store.setState({status:'error'});}finally{reading=null;}});return reading;
  }
  async function act(action,input={}){
    if(store.getState().busy)return null;store.setState({busy:true,error:'',errorContext:{action,id:input.id}});
    try{const r=await request({action,...input});if(!r?.success)throw Error(r?.error || 'POST_FAILED');await load();if(r.draft?.defaultsError==='POST_DEFAULTS_FAILED')store.setState({error:'POST_DEFAULTS_FAILED'});return r.draft?cleanDraft(r.draft):true;}
    catch(e){const code=String(e?.message);await load();store.setState({error:/^(POST_[A-Z_]+|VK_[A-Z_]+|CLOUD_[A-Z_]+|PREPARED_FILE_MISSING|STORAGE_[A-Z_]+|EXPORT_UNCERTAIN)$/.test(code)?code:'POST_FAILED'});return null;}
    finally{if(!disposed)store.setState({busy:false});}
  }
  async function pinVK(channel,pinned){const r=await request({action:'POSTS_VK_PIN',channel,pinned});if(!r?.success)throw Error(r?.error||'VK_AUTH');await load();return r.pins;}
  async function upload(id,revision,file,storage,replace=''){
    if(store.getState().busy)return null;store.setState({busy:true,error:'',errorContext:{action:'POSTS_UPLOAD',id}});let lease;
    try{
      const r=await request({action:'POSTS_FILE_BEGIN',id,revision,file:{name:file.name,size:file.size,mime:file.type,replace}});if(!r?.success)throw Error(r?.error);lease=r.draft?.upload;if(!lease || !FILE.test(lease.id))throw Error('POST_INVALID');
      const directory=await (await storage.getDirectory()).getDirectoryHandle('medialatch-downloads',{create:true}),handle=await directory.getFileHandle(lease.id,{create:true}),writer=await handle.createWritable();
      try{await writer.write(file);await writer.close();}catch(e){await writer.abort().catch(()=>{});throw e;}
      const result=await request({action:'POSTS_FILE_COMMIT',id,fileId:lease.id});if(!result?.success)throw Error(result?.error);lease=null;await load();return cleanDraft(result.draft);
    }catch(e){if(lease)await request({action:'POSTS_FILE_COMMIT',id,fileId:lease.id,cancel:true}).catch(()=>{});store.setState({error:/^(POST_|STORAGE_)/.test(e?.message)?e.message:'POST_FILE_INVALID'});await load();return null;}
    finally{store.setState({busy:false});}
  }
  async function savedEligible(offset=0){
    try{
      const r=await request({action:'POSTS_SAVED_ELIGIBLE',offset});
      if(r?.success&&Array.isArray(r.files))return {files:r.files.filter(f=>f&&typeof f.id==='string'&&typeof f.op==='string'&&typeof f.name==='string'),next:Number.isSafeInteger(r.next)&&r.next>offset?r.next:null};
    }catch{}
    return {files:[],next:null};
  }
  async function priorPublication(id,channel){
    try{const r=await request({action:'POSTS_PRIOR_PUBLICATION',id,channel});return r?.success&&Number.isSafeInteger(r.at)&&r.at>0?r.at:null;}catch{return null;}
  }
  async function publicationHistory(channel,scheduled,offset,coverIds=undefined){
    const r=await request({action:'POSTS_PUBLICATION_HISTORY',channel,scheduled,offset,...coverIds?{coverIds}:{}});
    if(!r?.success||!Array.isArray(r.items))throw Error(r?.error||'POST_FAILED');
    return {items:r.items,next:Number.isSafeInteger(r.next)&&r.next>0&&r.next!==offset?r.next:null};
  }
  function activate(){
    if(invalidated||Date.now()-loadedAt>=30000)void load();
    if(Date.now()-presetsAt>=30000)void loadPresets();
  }
  function watch(visible=()=>true){
    const runtime=chrome.runtime;
    const changed=(m,sender)=>{
      if(m?.action!=='POSTS_CHANGED'&&m?.action!=='CLOUD_CHANGED')return;
      if(sender?.id!==runtime.id || !sender?.id || sender.tab || !['background.js','offscreen.html'].some(p=>sender.url===runtime.getURL(p)))return;
      invalidated=true;
      if(visible())void load();
    };
    runtime.onMessage?.addListener(changed);
    return ()=>runtime.onMessage?.removeListener(changed);
  }
  return {store,pinVK,load,activate,watch,act,upload,loadPresets,presetAction,savedEligible,priorPublication,publicationHistory,async defaults(channel,id){try{const r=await request({action:'POSTS_DEFAULTS',channel,id});if(!r?.success)throw Error(r?.error);return globalThis.MediaLatchPosts.defaults(r.defaults);}catch{return null;}},dispose(){disposed=true;}};
}

/** Reuse locally retained originals only. A missing original opens a draft that explicitly asks for a file. */
export async function draftFromSave(chrome,job,storage){
  const r=await chrome.runtime.sendMessage({action:'POSTS_FROM_SAVE',id:job.id,op:job.op});
  if(!r?.success || !cleanDraft(r.draft))throw Error(r?.error || 'POST_FAILED');
  const controller=createPosts(chrome);let attached=false,unverified=false;
  try{
    if(r.file){try{const {savedMediaFile}=await import('../components/app/image-preview');const blob=await savedMediaFile(r.file);if(blob)attached=!!await controller.upload(r.draft.id,r.draft.revision,new File([blob],job.filename || 'media',{type:blob.type}),storage);}catch(e){unverified=e?.message==='POST_ORIGINAL_UNVERIFIED';}}
    await chrome.tabs.create({url:chrome.runtime.getURL('popup/popup.html')+'?draft='+encodeURIComponent(r.draft.id)+(attached?'':unverified?'&attach=unverified':'&attach=1')+'#posting'});
    return attached;
  }finally{controller.dispose();}
}

/** One worker-owned import; file bytes never travel through extension messages or source URLs. */
export async function draftFromSaves(chrome,jobs){
  const r=await chrome.runtime.sendMessage({action:'POSTS_FROM_SAVES',files:jobs.map(({id,op})=>({id,op}))});
  const draft=r?.success && cleanDraft(r.draft);
  if(!draft)throw Object.assign(Error(r?.error || 'POST_FAILED'),{failedIds:r?.failedIds || [],draftId:ID.test(r?.draftId || '')?r.draftId:''});
  try{const opened=await chrome.runtime.sendMessage({action:'POSTS_OPEN_MANAGER',id:draft.id});if(!opened?.success)throw Error('POST_FAILED');}
  catch{throw Object.assign(Error('POST_EDITOR_UNAVAILABLE'),{draftId:draft.id});}
  return draft;
}
