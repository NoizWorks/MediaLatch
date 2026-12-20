// A pending user choice is not a queued download. Navigation, cancellation or timeout refuses it before acquisition.
const mediaChoiceContexts=new Map(),mediaChoiceBatches=new Map(),mediaChoiceFrames=new Map();
function registerMediaChoice(op,info,tab,documentId='') {
  if(!op || !Number.isInteger(tab?.id))return;
  const frame=Number.isInteger(info.formatFrameId)?info.formatFrameId:Number.isInteger(info.frameId)?info.frameId:0;
  const click=typeof menuClick==='object' && menuClick?.tabId===tab.id && menuClick.frameId===frame?menuClick:null;
  const known=info.formatDocumentId || documentId || info.authorDocumentId || info.redgifsInline?.documentId || info.tiktokInline?.documentId || info.instagramInline?.documentId || click?.documentId || '';
  mediaChoiceContexts.set(op,{tab:tab.id,frame,documentId:known,page:frame?info.frameUrl || info.pageUrl:tab.url || info.pageUrl,batch:info.batchSlot?.id || '',slot:info.batchSlot,promise:null});
}
function forgetMediaChoice(op){mediaChoiceContexts.delete(op);}
async function chooseMp4Output(op,fallback='mp4',enabled=true) {
  if(enabled===false)return fallback;
  const context=mediaChoiceContexts.get(op);
  if(!context)return fallback;
  if(context.promise)return context.promise;
  const frameKey=context.tab+':'+context.frame;
  const batchKey=context.batch?frameKey+':'+context.documentId+':'+context.batch:'';
  let shared;
  if(batchKey && mediaChoiceBatches.has(batchKey)){const item=mediaChoiceBatches.get(batchKey);if(Date.now()-item.at<120000)shared=item.promise;else mediaChoiceBatches.delete(batchKey);}
  const previous=mediaChoiceFrames.get(frameKey) || Promise.resolve();
  const pending=shared || previous.catch(()=>{}).then(async()=>{
    if(context.slot && await batchStopped(context.slot))throw Error('CANCELLED');
    const target=context.documentId?{tabId:context.tab,documentIds:[context.documentId]}:{tabId:context.tab,frameIds:[context.frame]};
    const initial=(await chrome.scripting.executeScript({target,injectImmediately:true,func:()=>location.href}))?.[0];
    if(!initial?.documentId || initial.result!==context.page)throw Error('CANCELLED');
    const prefs=await chrome.storage.local.get({uiLanguage:null,uiTheme:'obsidian',uiMotion:null});
    const lang=ImageSaverI18n.resolve(prefs.uiLanguage,chrome.i18n?.getUILanguage?.());
    const labels=Object.fromEntries(['title','mp4','gif','hint','cancel'].map(key=>[key,ImageSaverI18n.t(lang,'mediaChoice.'+key)]));
    const result=(await chrome.scripting.executeScript({target:{tabId:context.tab,documentIds:[initial.documentId]},injectImmediately:true,func:showMediaFormatChoice,args:[labels,prefs.uiTheme,prefs.uiMotion==='reduced']}))?.[0];
    if(result?.documentId!==initial.documentId || !['mp4','gif'].includes(result.result))throw Error('CANCELLED');
    return {format:result.result,documentId:initial.documentId};
  });
  const task=pending.then(async result=>{
    const current=(await chrome.scripting.executeScript({target:{tabId:context.tab,documentIds:[result.documentId]},injectImmediately:true,func:()=>location.href}))?.[0];
    if(current?.documentId!==result.documentId || current.result!==context.page)throw Error('CANCELLED');
    if(context.slot && await batchStopped(context.slot))throw Error('CANCELLED');
    return result.format;
  }).catch(()=>{throw Error('CANCELLED');});
  context.promise=task;
  const tail=task.catch(()=>{});mediaChoiceFrames.set(frameKey,tail);
  void tail.finally(()=>{if(mediaChoiceFrames.get(frameKey)===tail)mediaChoiceFrames.delete(frameKey);});
  if(batchKey && !shared){mediaChoiceBatches.set(batchKey,{at:Date.now(),promise:pending});if(mediaChoiceBatches.size>20)mediaChoiceBatches.delete(mediaChoiceBatches.keys().next().value);}
  return task;
}

// Injected only into the admitted document. No media URL, account, credential or page-controlled HTML enters this UI.
async function showMediaFormatChoice(labels,theme,reducedMotion) {
  if(document.hidden || !document.documentElement)return '';
  return new Promise(resolve=>{
    const old=document.activeElement,host=document.createElement('div'),root=host.attachShadow({mode:'closed'});
    const point=globalThis.__medialatchFormatPoint;
    const r=old?.getBoundingClientRect?.();
    const fresh=point && Date.now()-point.at<120000;
    const x=fresh?point.x:r?.left || 16,y=fresh?point.y:r?.bottom || 16;
    theme=theme==='red'?'sakura':['obsidian','sakura','dark','light'].includes(theme)?theme:'obsidian';
    const light=theme==='light',sakura=theme==='sakura',accent={obsidian:'#fb718b',sakura:'#e9bacb',dark:'#a1a1aa',light:'#6d28d9'}[theme];
    host.style.cssText=`all:initial;position:fixed;inset:auto;margin:0;padding:0;border:0;background:transparent;z-index:2147483647;left:${Math.max(8,Math.min(x,innerWidth-280))}px;top:${Math.max(8,Math.min(y+10,innerHeight-170))}px;max-width:calc(100vw - 16px);`;
    const style=document.createElement('style');style.textContent=`*{box-sizing:border-box}section{font:13px/1.4 system-ui,sans-serif;width:264px;max-width:calc(100vw - 16px);padding:12px;color:${light?'#18181b':sakura?'#f8edf2':'#f4f4f5'};background:${light?'#fff':sakura?'#261c22':'#1b1b20'};border:1px solid ${light?'#d4d4d8':sakura?'#594452':'#45454f'};border-radius:12px;box-shadow:0 12px 30px #0005}header{display:flex;align-items:center;gap:8px}strong{flex:1}p{font-size:11px;opacity:.75;margin:9px 0 0}nav{display:flex;gap:6px;margin-top:10px}button{font:inherit;cursor:pointer;color:inherit;background:transparent;border:1px solid ${light?'#d4d4d8':'#52525b'};border-radius:7px;padding:7px 9px}nav button{flex:1}button:focus-visible{border-color:${accent};background:${accent}22}@media(hover:hover) and (pointer:fine){button:hover{border-color:${accent};background:${accent}22}}button:focus-visible{outline:2px solid ${accent};outline-offset:2px}header button{padding:0 5px;border:0;font-size:19px}`;
    if(!reducedMotion)style.textContent+='@media(prefers-reduced-motion:no-preference){section{animation:arrive .12s ease-out}}@keyframes arrive{from{opacity:0;transform:translateY(-4px)}to{opacity:1;transform:none}}';
    const panel=document.createElement('section');panel.setAttribute('role','dialog');panel.setAttribute('aria-label',labels.title);
    const header=document.createElement('header'),title=document.createElement('strong'),close=document.createElement('button');title.textContent=labels.title;close.textContent='×';close.setAttribute('aria-label',labels.cancel);header.append(title,close);
    const nav=document.createElement('nav'),buttons=[];
    let done=false,timer;
    const finish=value=>{if(done)return;done=true;clearTimeout(timer);document.removeEventListener('pointerdown',outside,true);document.removeEventListener('keydown',key,true);document.removeEventListener('visibilitychange',hidden);window.removeEventListener('pagehide',gone);window.removeEventListener('popstate',gone);window.removeEventListener('hashchange',gone);window.navigation?.removeEventListener('navigate',gone);const restore=document.activeElement===host;host.remove();if(restore && old?.isConnected)old.focus?.({preventScroll:true});resolve(value);};
    for(const format of ['mp4','gif']){const button=document.createElement('button');button.type='button';button.textContent=labels[format];button.dataset.format=format;button.addEventListener('click',e=>{if(e.isTrusted){e.preventDefault();e.stopPropagation();finish(format);}});nav.append(button);buttons.push(button);}
    close.type='button';close.addEventListener('click',e=>{if(e.isTrusted)finish('');});
    const hint=document.createElement('p');hint.textContent=labels.hint;panel.append(header,nav,hint);root.append(style,panel);
    const outside=e=>{if(e.isTrusted && !e.composedPath().includes(host))finish('');};
    const key=e=>{if(!e.isTrusted)return;if(e.key==='Escape'){e.preventDefault();e.stopPropagation();finish('');}else if(e.key==='Tab'){e.preventDefault();const list=[...buttons,close],index=list.indexOf(root.activeElement);list[(index+(e.shiftKey?-1:1)+list.length)%list.length].focus();}};
    const hidden=()=>{if(document.hidden)finish('');},gone=()=>finish('');
    try { document.documentElement.append(host);if(typeof host.showPopover==='function'){host.popover='manual';host.showPopover();} }
    catch { finish('');return; }
    document.addEventListener('pointerdown',outside,true);document.addEventListener('keydown',key,true);document.addEventListener('visibilitychange',hidden);window.addEventListener('pagehide',gone);window.addEventListener('popstate',gone);window.addEventListener('hashchange',gone);window.navigation?.addEventListener('navigate',gone);timer=setTimeout(()=>finish(''),60000);buttons[0].focus();
  });
}
