// The original stays in an extension-origin frame; the site receives no image bytes or local paths.
(()=>{
  if(window.top!==window || globalThis.__mediaLatchViewer)return;
  globalThis.__mediaLatchViewer=true;
  let current,finishExit,exitAnimation;
  const motion=matchMedia('(prefers-reduced-motion: reduce)');
  let preference;
  const reduced=()=>preference==='reduced' || preference!=='full' && motion.matches;
  const stopMotion=()=>{if(reduced()){current?.animation?.cancel();exitAnimation?.cancel();finishExit?.();}};
  motion.addEventListener?.('change',stopMotion);
  chrome.storage?.onChanged?.addListener((changes,area)=>{
    if(area!=='local' || !changes.uiMotion)return;
    preference=changes.uiMotion.newValue;
    stopMotion();
  });
  function hide(token,immediate=false){
    const view=current;if(!view || view.token!==token)return;current=null;clearTimeout(view.timer);view.respond?.({success:false});view.respond=null;
    view.host.style.pointerEvents='none';view.frame.inert=true;
    let finished=false,exitTimer;const finish=()=>{if(finished)return;finished=true;clearTimeout(exitTimer);view.host.remove();if(!current){if(document.documentElement.style.overflow==='hidden')document.documentElement.style.setProperty('overflow',view.overflow,view.priority);if(view.focus?.isConnected)view.focus.focus({preventScroll:true})}if(finishExit===finish){finishExit=null;exitAnimation?.cancel();exitAnimation=null;}};finishExit=finish;
    const opacity=getComputedStyle(view.host).opacity;view.animation?.cancel();
    if(immediate || reduced() || document.hidden || !view.host.animate)finish();
    else {const a=view.host.animate([{opacity},{opacity:0}],{duration:160,easing:'cubic-bezier(.4,0,1,1)',fill:'forwards'});exitAnimation=a;a.onfinish=finish;exitTimer=setTimeout(finish,220)}
  }
  chrome.runtime.onMessage.addListener((m,sender,respond)=>{
    if(sender?.id!==chrome.runtime.id || sender.tab || !['MEDIALATCH_VIEWER_SHOW','MEDIALATCH_VIEWER_HIDE','MEDIALATCH_VIEWER_READY','MEDIALATCH_SEARCH_SHOW','MEDIALATCH_SEARCH_HIDE','MEDIALATCH_SEARCH_READY','MEDIALATCH_SEARCH_VERIFY'].includes(m?.action))return false;
    const searching=m.action.startsWith('MEDIALATCH_SEARCH_'),mode=searching?'find':'viewer';
    if(m.action==='MEDIALATCH_SEARCH_VERIFY'){respond({success:current?.mode==='find'&&current.token===m.token&&current.host.isConnected});return false}
    if(m.action.endsWith('_READY')){if(current?.token===m.token&&current.mode===mode){clearTimeout(current.timer);current.respond?.({success:true});current.respond=null}respond({success:true});return false}
    if(m.action.endsWith('_HIDE')){if(current?.mode===mode)hide(m.token);respond({success:true});return false}
    if(typeof m.token!=='string' || !/^[a-f0-9-]{36}$/.test(m.token) || !document.documentElement){respond({success:false});return false}
    preference=m.uiMotion;
    if(current)hide(current.token,true);finishExit?.();
    const host=document.createElement('div'),shadow=host.attachShadow({mode:'closed'}),frame=document.createElement('iframe');
    host.style.cssText='all:initial;position:fixed!important;inset:0!important;width:100%!important;height:100%!important;z-index:2147483647!important;background:rgba(0,0,0,.3)!important;backdrop-filter:blur(10px)!important;display:block!important;';
    frame.title=searching?'MediaLatch':'MediaLatch Viewer';frame.allow='fullscreen';frame.style.cssText='display:block;border:0;width:100%;height:100%;color-scheme:dark;background:transparent;';
    frame.src=chrome.runtime.getURL('popup/preview.html')+'#'+(searching?'find:':'')+m.token;
    shadow.append(frame);
    const style=document.documentElement.style;
    current={token:m.token,mode,host,frame,respond,focus:document.activeElement,overflow:style.overflow,priority:style.getPropertyPriority('overflow'),timer:setTimeout(()=>hide(m.token,true),searching?12000:5000)};
    style.setProperty('overflow','hidden','important');document.documentElement.append(host);
    frame.addEventListener('load',()=>{if(current?.host===host)frame.focus()},{once:true});
    if(!reduced())current.animation=host.animate?.([{opacity:0},{opacity:1}],{duration:220,easing:'cubic-bezier(.22,1,.36,1)'});
    return true;
  });
  addEventListener('message',event=>{if(current && event.source===current.frame.contentWindow && event.origin===chrome.runtime.getURL('').replace(/\/$/,'') && event.data?.action===(current.mode==='find'?'MEDIALATCH_SEARCH_CLOSE':'MEDIALATCH_VIEWER_CLOSE') && event.data.token===current.token)hide(current.token)});
  document.addEventListener('visibilitychange',()=>{if(document.hidden)finishExit?.()});
  addEventListener('pagehide',()=>{if(current)hide(current.token,true);finishExit?.()});
})();
