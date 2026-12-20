// An extension-origin editor owns its private draft; the host receives only an opaque capability, never file bytes.
(()=>{
  if(window.top!==window || globalThis.__mediaLatchPostingHost)return;
  globalThis.__mediaLatchPostingHost=true;
  let current,exit;
  const motion=matchMedia('(prefers-reduced-motion: reduce)');
  let preference;
  const reduced=()=>preference==='reduced' || preference!=='full' && motion.matches;
  const stopMotion=()=>{
    if(!reduced())return;
    current?.animation?.cancel();
    exit?.finish();
  };
  motion.addEventListener?.('change',stopMotion);
  chrome.storage?.onChanged?.addListener((changes,area)=>{
    if(area!=='local' || !changes.uiMotion)return;
    preference=changes.uiMotion.newValue;
    stopMotion();
  });
  function hide(token,immediate=false){
    const view=current;
    if(!view || view.token!==token)return;
    current=null;
    clearTimeout(view.timer);
    view.host.style.pointerEvents='none';
    view.frame.inert=true;
    const opacity=getComputedStyle(view.host).opacity;
    view.animation?.cancel();
    const closing={animation:null,timer:null,finish(){
      if(exit!==closing)return;
      exit=null;
      clearTimeout(closing.timer);
      closing.animation?.cancel();
      view.host.remove();
      const style=document.documentElement.style;
      if(!current && style.overflow==='hidden')style.setProperty('overflow',view.overflow,view.priority);
      if(!current && view.focus?.isConnected)view.focus.focus({preventScroll:true});
    }};
    exit=closing;
    if(immediate || reduced() || document.hidden || !view.host.animate){closing.finish();return;}
    closing.animation=view.host.animate([{opacity},{opacity:0}],{duration:160,easing:'cubic-bezier(.4,0,1,1)',fill:'forwards'});
    closing.animation.onfinish=closing.finish;
    closing.timer=setTimeout(closing.finish,220);
  }
  chrome.runtime.onMessage.addListener((m,sender,reply)=>{
    if(sender?.id!==chrome.runtime.id || sender.tab || !['MEDIALATCH_POST_SHOW','MEDIALATCH_POST_HIDE','MEDIALATCH_POST_VERIFY','MEDIALATCH_POST_READY'].includes(m?.action))return false;
    if(m.action==='MEDIALATCH_POST_READY'){if(current?.token===m.token)clearTimeout(current.timer);reply({success:true});return false;}
    if(m.action==='MEDIALATCH_POST_HIDE'){hide(m.token);reply({success:true});return false;}
    if(m.action==='MEDIALATCH_POST_VERIFY'){reply({success:current?.token===m.token && current.host.isConnected});return false;}
    if(typeof m.token!=='string' || !/^[a-f0-9-]{36}$/.test(m.token) || !document.documentElement){reply({success:false});return false;}
    preference=m.uiMotion;
    if(current)hide(current.token,true);
    exit?.finish();
    const host=document.createElement('div'),shadow=host.attachShadow({mode:'closed'}),frame=document.createElement('iframe'),style=document.documentElement.style;
    host.style.cssText='all:initial;position:fixed!important;inset:0!important;width:100%!important;height:100%!important;z-index:2147483647!important;display:block!important;color-scheme:normal!important;background:rgba(0,0,0,.55)!important;backdrop-filter:blur(8px)!important;';
    frame.title='MediaLatch';frame.style.cssText='display:block;border:0;width:100%;height:100%;color-scheme:normal;background:transparent;';
    current={token:m.token,host,frame,focus:document.activeElement,overflow:style.overflow,priority:style.getPropertyPriority('overflow'),timer:setTimeout(()=>hide(m.token),8000)};
    frame.src=chrome.runtime.getURL('popup/preview.html')+'#post:'+m.token;shadow.append(frame);document.documentElement.append(host);style.setProperty('overflow','hidden','important');
    if(!reduced())current.animation=host.animate?.([{opacity:0},{opacity:1}],{duration:220,easing:'cubic-bezier(.22,1,.36,1)'});
    frame.addEventListener('load',()=>{if(current?.host===host)frame.focus();},{once:true});reply({success:true});return false;
  });
  addEventListener('message',e=>{if(e.isTrusted && current && e.source===current.frame.contentWindow && e.origin===chrome.runtime.getURL('').replace(/\/$/,'') && e.data?.action==='MEDIALATCH_POST_CLOSE')hide(current.token);});
  document.addEventListener('visibilitychange',()=>{if(document.hidden)exit?.finish();});
  addEventListener('pagehide',()=>{if(current)hide(current.token,true);exit?.finish();});
})();
