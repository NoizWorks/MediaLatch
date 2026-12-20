'use strict';
// Inline download scope and context-menu attribution. Layout, trusted input, network and export are simulated.
const fs=require('fs'),path=require('path'),vm=require('vm'),assert=require('assert/strict'),{createRequire}=require('module');
const ROOT=path.resolve(__dirname,'..'),{JSDOM}=createRequire(path.join(ROOT,'ui/package.json'))('jsdom');
const {createTestEnv}=require('./test_context_target_avatar');
const code=p=>fs.readFileSync(path.join(ROOT,p),'utf8'),sleep=ms=>new Promise(r=>setTimeout(r,ms));
let passed=0;
async function test(name,run){await run();passed++;console.log('PASS '+name);}
function build({url='https://gallery.example/post/1',html='<article><img id="media" src="https://cdn.example/a.gif?signature=EXACT%2B"></article>',senderUrl}={}) {
  const {bgSandbox:s}=createTestEnv(),dom=new JSDOM(html,{url,runScripts:'outside-only',pretendToBeVisual:true}),w=dom.window,d=w.document;
  const listeners=[],sent=[],rects=new WeakMap(),p={w,d,s,sent,fetched:[],exported:[],exports:[],proofs:0};
  s.console.info ||= ()=>{};
  for(const el of d.querySelectorAll('img,video')){
    rects.set(el,{left:100,top:100,width:400,height:300});
    Object.defineProperty(el,'currentSrc',{configurable:true,get(){return this.getAttribute('src') || '';}});
    if(el.tagName==='IMG'){Object.defineProperty(el,'complete',{value:true});Object.defineProperty(el,'naturalWidth',{value:800});}
  }
  w.Element.prototype.getBoundingClientRect=function(){const b=rects.get(this)||{left:0,top:0,width:0,height:0};return {...b,right:b.left+b.width,bottom:b.top+b.height};};
  const stack=(x,y)=>[...d.querySelectorAll('*')].filter(el=>{const b=el.getBoundingClientRect();return b.width && x>=b.left && x<=b.right && y>=b.top && y<=b.bottom;}).reverse();
  d.elementsFromPoint=stack;d.elementFromPoint=(x,y)=>stack(x,y)[0]||null;
  const shadows=new WeakMap(),attach=w.Element.prototype.attachShadow;w.Element.prototype.attachShadow=function(init){const root=attach.call(this,init);shadows.set(this,root);return root;};p.shadowOf=el=>shadows.get(el);p.shadow=()=>shadows.get(d.querySelector('[data-image-saver-inline=eshuushuu]'));
  const wrappers=new WeakMap(),add=w.EventTarget.prototype.addEventListener,remove=w.EventTarget.prototype.removeEventListener;
  w.EventTarget.prototype.addEventListener=function(type,fn,opts){if(!wrappers.has(fn))wrappers.set(fn,e=>fn(new Proxy(e,{get:(t,k)=>k==='isTrusted'?t.testTrusted===true:typeof t[k]==='function'?t[k].bind(t):t[k]})));return add.call(this,type,wrappers.get(fn),opts);};
  w.EventTarget.prototype.removeEventListener=function(type,fn,opts){return remove.call(this,type,wrappers.get(fn)||fn,opts);};
  w.chrome={runtime:{id:s.chrome.runtime.id,onMessage:{addListener:fn=>listeners.push(fn),removeListener:fn=>{const i=listeners.indexOf(fn);if(i>=0)listeners.splice(i,1);}},sendMessage:async msg=>{
    if(msg.action!=='INLINE_CLOUD_CAPABILITIES')sent.push(msg);for(const fn of s.chrome.runtime.onMessage._listeners)fn(msg,{id:s.chrome.runtime.id,tab:{id:1,active:true,url:w.location.href},frameId:0,documentId:'doc-scope',url:senderUrl || w.location.href},()=>{});
  }},storage:{local:{get:async()=>({uiLanguage:'en'})},onChanged:{addListener(){}}},i18n:{getUILanguage:()=> 'en'}};
  p.cloud=(providers,posting=false)=>{for(const fn of listeners)fn({action:'INLINE_CLOUD_CHANGED',providers,posting,revision:Date.now(),epoch:'cloud155-scope'},{id:s.chrome.runtime.id},()=>{});};
  s.chrome.tabs.sendMessage=async(id,msg,opts)=>{
    p.proofs++;assert.equal(id,1);assert.equal(opts.frameId,0);if(opts.documentId)assert.equal(opts.documentId,'doc-scope');
    return new Promise(resolve=>{let answered=false;for(const fn of listeners)fn(msg,{id:s.chrome.runtime.id},v=>{answered=true;resolve(v);});if(!answered)resolve(undefined);});
  };
  s.chrome.storage.local.get=async keys=>({...((keys && typeof keys==='object' && !Array.isArray(keys))?keys:{}),askMp4Format:false,instagramAuthorFolders:true,tiktokAuthorFolders:true,folderOrganizationMode:'by_site_and_type'});
  s.TextDecoder=TextDecoder;s.TextEncoder=TextEncoder;s.Buffer=Buffer;vm.runInContext('PAWCHIVE_POST_MEDIA_PACE_MS=0',s);
  s.chrome.tabs.get=async id=>({id,url:w.location.href});
  s.chrome.scripting.executeScript=async call=>{
    if(call.target.documentIds && !call.target.documentIds.includes('doc-scope'))throw Error('No document with id');
    return [{result:w.eval('('+call.func+')')(...(call.args||[])),documentId:'doc-scope',frameId:0}];
  };
  const png=fs.readFileSync(path.join(ROOT,'icons/128.png')),mp4=new Uint8Array([0,0,0,0x1c,0x66,0x74,0x79,0x70,0x69,0x73,0x6f,0x6d,0,0,2,0,0x69,0x73,0x6f,0x6d,0x69,0x73,0x6f,0x32,0x6d,0x70,0x34,0x31]);
  s.fetch=async(raw,o={})=>{raw=String(raw);p.fetched.push(raw);if(/^https:\/\/e-shuushuu\.net\/api\/v1\/images\/\d+$/.test(raw))return new Response(JSON.stringify({url:'https://cdn.e-shuushuu.net/fullsize/2026-10-21-'+raw.split('/').pop()+'.png?signature=EXACT%2B'}),{headers:{'content-type':'application/json'}});if(/^https:\/\/cdn\.e-shuushuu\.net\/fullsize\//.test(raw))return new Response(o.method==='HEAD'?null:png,{headers:{'content-type':'image/png','content-length':String(png.length)}});const video=/\.mp4(\?|$)/.test(raw);if(/^https:\/\/cdn\.example\//.test(raw))return new Response(o.method==='HEAD'?null:video?mp4:png,{headers:{'content-type':video?'video/mp4':'image/png','content-length':String(video?mp4.length:png.length)}});return new Response('missing',{status:404});};
  s.managedDownload=async options=>{const r=await s.fetch(options.url,{method:'GET'});if(!r.ok)throw Error('HTTP_ERROR');p.exported.push(options.url);p.exports.push(options);return s.chrome.downloads.download(options);};
  w.eval(code('lib/debug_journal.js'));w.eval(code('lib/i18n.js'));w.eval(code('lib/sites.js'));w.eval(code('lib/pinterest.js'));
  w.eval(code('lib/inline_geometry.js'));
  p.inject=()=>w.eval(require('./helpers/inline.cjs').sourceFor(w.location.href));p.inject();w.eval(code('content/content_context_target.js'));
  p.media=()=>d.getElementById('media');
  p.hover=async()=>{d.dispatchEvent(new w.MouseEvent('pointermove',{clientX:200,clientY:200,bubbles:true}));await sleep(100);};
  p.capture=()=>{for(const type of ['mousedown','contextmenu']){const e=new w.MouseEvent(type,{bubbles:true,cancelable:true,button:2,clientX:200,clientY:200});e.testTrusted=true;p.media().dispatchEvent(e);}};
  p.save=async()=>{
    p.capture();const info={menuItemId:'save-image-item',srcUrl:p.media().currentSrc,pageUrl:w.location.href,frameId:0,mediaType:p.media().tagName==='VIDEO'?'video':'image'},tab={id:1,url:w.location.href};
    await s.onContextMenuClicked(info,tab);
    for(let i=0;i<150 && !p.exported.length;i++)await sleep(10);
    const author=await s.selectedMediaAuthor(info,tab,info.srcUrl);
    return {author,path:p.exports.at(-1)?.filename || ''};
  };
  p.close=()=>{w.__medialatchInline?.teardown();w.close();};return p;
}
(async()=>{
  await test('ML-18: the selected NASA-style blob player supplies its own progressive MP4 behind a native overlay',async()=>{
    const id='2124940993489162256',postUrl='https://x.com/NASA/status/'+id,blob='blob:https://x.com/selected';
    const poster='https://pbs.twimg.com/media/nasa-fixture.jpg',base='https://video.twimg.com/amplify_video/2124940778208215040/';
    const mp4=base+'vid/avc1/1920x1080/fixture.mp4?tag=fixture',manifest=base+'pl/fixture.m3u8?tag=fixture';
    const p=build({url:'https://x.com/search?q=from%3ANASA%20filter%3Anative_video',html:`<article data-testid="tweet">
      <a href="${postUrl}"><time></time></a><div><video id="media" src="${blob}" poster="${poster}"></video></div>
      <button id="overlay">Pause</button></article><article><a href="/NASA/status/2124903027370774900"><time></time></a><button id="other">Pause</button></article>`});
    try{
      const node=p.media().parentElement,overlay=p.d.querySelector('#overlay');
      const props={content:{tweetId:id,mediaAssetUrl:manifest},poster,src:manifest,progressiveSrc:mp4};
      node.__reactFiber$fixture={stateNode:node,return:{memoizedProps:props}};
      const recover=(changes={})=>p.s.recoverXPostMp4VariantImpl(1,{tweetId:id,postUrl,poster,currentSrc:blob,src:blob,isBlobPlayer:true,x:300,y:250,...changes});
      p.d.elementFromPoint=()=>overlay;
      assert.equal((await recover()).mp4Url,mp4);
      assert.equal((await recover({currentSrc:'blob:https://x.com/other'})).ok,false);
      props.progressiveSrc=mp4.replace('2124940778208215040','2124903027370774900');
      assert.equal((await recover()).ok,false);props.progressiveSrc=mp4;
      props.progressiveSrc=base+'vid/../../2124903027370774900/vid/other.mp4';
      assert.equal((await recover()).ok,false,'URL normalization cannot change the asset identity');props.progressiveSrc=mp4;
      props.content.tweetId='2124903027370774900';
      assert.equal((await recover()).ok,false);props.content.tweetId=id;
      p.d.elementFromPoint=()=>p.d.querySelector('#other');
      assert.equal((await recover()).ok,false,'the hit belongs to another status');
      p.d.elementFromPoint=()=>overlay;
      const quote=p.d.createElement('section');quote.setAttribute('data-testid','quoteTweet');node.before(quote);quote.append(node);
      assert.equal((await recover()).ok,false,'a nested quote cannot provide the outer post video');
    }finally{p.close();}
  });
  await test('Micro-HUD Escape with focus outside the dock dismisses either action until the pointer leaves',()=>{
    const p=build({html:'<input id="site-focus"><div id="controls"><div class="local"><button data-tip="This PC"></button></div><div class="cloud"><button data-tip="Cloud"></button></div></div>'});
    try{
      p.w.eval(code('lib/share_links.js'));p.w.eval(code('content/content_copy_kit.js'));
      const controls=p.d.querySelector('#controls'),site=p.d.querySelector('#site-focus'),place=p.w.MediaLatchCopyKit.inlineHint(controls);
      const bounds={left:20,top:20,right:400,bottom:300};place(bounds);site.focus();
      const tip=controls.querySelector('.ml-inline-tip');
      for(const [i,button] of [...controls.querySelectorAll('button')].entries()){
        const left=40+i*40;
        button.getBoundingClientRect=()=>({left,right:left+32,top:40,bottom:72});
        const hover=()=>button.dispatchEvent(new p.w.MouseEvent('pointerover',{bubbles:true,clientX:left+1,clientY:45}));
        hover();assert(tip.hasAttribute('data-open'));
        const key=new p.w.KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true});
        site.dispatchEvent(key);assert(!key.defaultPrevented);assert(!tip.hasAttribute('data-open'));
        place(null);place(bounds);hover();
        button.dispatchEvent(new p.w.MouseEvent('pointermove',{bubbles:true,clientX:left+1,clientY:45}));
        assert(!tip.hasAttribute('data-open'),'dock rearming and motion within the action leave the pill dismissed');
        button.dispatchEvent(new p.w.MouseEvent('pointerout',{bubbles:true,relatedTarget:site}));
        site.dispatchEvent(new p.w.MouseEvent('pointermove',{bubbles:true,clientX:4,clientY:4}));
        hover();assert(tip.hasAttribute('data-open'),'hover reopens after leaving');
        button.dispatchEvent(new p.w.MouseEvent('pointerout',{bubbles:true,relatedTarget:site}));
      }
    }finally{p.close();}
  });
  await test('inline status takes precedence over the Micro-HUD until closed and preserves Escape',()=>{
    const p=build({html:'<input id="site-focus"><div id="host"></div>'});
    try{
      p.w.eval(code('content/content_copy_kit.js'));
      const {makeDock,requestStatus}=p.w.__medialatchInlineCore;
      const host=p.d.querySelector('#host'),site=p.d.querySelector('#site-focus');
      const {local,placeHint}=makeDock(host),holder={placeHint};
      const button=p.d.createElement('button');button.setAttribute('data-tip','This PC');local.append(button);
      button.getBoundingClientRect=()=>({left:40,right:72,top:40,bottom:72});
      placeHint({left:20,top:20,right:400,bottom:300});site.focus();
      const tip=host.querySelector('.ml-inline-tip');
      const hover=()=>button.dispatchEvent(new p.w.MouseEvent('pointerover',{bubbles:true,clientX:41,clientY:45}));
      const leave=()=>button.dispatchEvent(new p.w.MouseEvent('pointerout',{bubbles:true,relatedTarget:site}));
      const open=()=>tip.hasAttribute('data-open');
      hover();assert(open());
      for(const key of ['inline.processing','inline.checkDownloads','inline.requestFailed']){
        requestStatus(holder,[button],key);
        assert(!holder.notice.hidden && !open(),'showing a status immediately hides the HUD');
        leave();hover();
        assert(!open(),'hover cannot reopen the HUD while a status is visible');
      }
      requestStatus(holder,[button],'');
      assert(holder.notice.hidden && open(),'closing the status restores the hovered hint');
      site.dispatchEvent(new p.w.KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true}));
      hover();assert(!open(),'Escape keeps the hint closed while the pointer stays');
      leave();site.dispatchEvent(new p.w.MouseEvent('pointermove',{bubbles:true,clientX:4,clientY:4}));
      hover();assert(open(),'hover works again after leaving');
    }finally{p.close();}
  });
  await test('inline hit policies keep Pinterest native controls strict and allow a site selector or predicate',async()=>{
    const p=build({url:'https://www.pinterest.com/',html:'<div data-test-id="pin" data-test-pin-id="907475393683754727"><a href="/pin/907475393683754727/"><img id="media" src="https://i.pinimg.com/originals/aa/aa/aa/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa.jpg"></a><div id="overlay" tabindex="-1"><button id="native">Save</button></div></div>'});
    try{
      const {mediaHit,cornerHits}=p.w.MediaLatchInlineGeometry,media=p.media(),owner=media.closest('[data-test-id="pin"]'),overlay=p.d.querySelector('#overlay'),native=p.d.querySelector('#native'),own=()=>false;
      assert(p.w.MediaLatchPinterest.snapshot(media,p.w.location.href),'a proven Pinterest pin is the regression control');
      assert(mediaHit(media,media,owner,own));
      assert(!mediaHit(overlay,media,owner,own),'default tabindex policy stays strict');
      assert(mediaHit(overlay,media,owner,own,'button'),'an explicit site selector can ignore the player layer');
      assert(mediaHit(overlay,media,owner,own,node=>node.tagName==='BUTTON'));
      assert(!mediaHit(native,media,owner,own,node=>node.tagName==='BUTTON'),'nested controls remain obstacles');
      assert(!mediaHit(overlay,media,media,own,()=>false),'a custom policy cannot accept a foreign owner');
      p.d.elementFromPoint=()=>overlay;
      const box={left:100,top:100,right:200,bottom:132};
      assert(!cornerHits(box,hit=>mediaHit(hit,media,owner,own)));
      assert(cornerHits(box,hit=>mediaHit(hit,media,owner,own,'button')));
    }finally{p.close();}
  });
  await test('bounded reader/CDN upgrades preserve the selected asset and refuse signed rewrites',async()=>{
    const p=build();try{
      for(const [source,expected] of [
        ['https://i.ibb.co/a/image.md.png?cache=2','https://i.ibb.co/a/image.png?cache=2'],
        ['https://image.civitai.com/token/id/width=450/sample.jpeg','https://image.civitai.com/token/id/original=true/sample.jpeg'],
        ['https://t3.nhentai.net/galleries/123/4t.jpg','https://i3.nhentai.net/galleries/123/4.jpg']
      ])assert.deepEqual(Array.from(p.s.cdnRenditionCandidates(new URL(source))),[expected]);
      assert.deepEqual(Array.from(p.s.cdnRenditionCandidates(new URL('https://i.ibb.co/a/image.md.png?sig=EXACT%2B'))),[]);
      assert.deepEqual(Array.from(p.s.cdnRenditionCandidates(new URL('https://i.ibb.co.evil.example/a/image.md.png'))),[]);
    }finally{p.close();}
  });
  const generic=()=>build({url:'https://imgur.com/a/fixture',html:'<article><a href="https://cdn.example/original.png?sig=A%2Fb+exact"><img id="media" src="https://cdn.example/preview.png"></a></article>'});
  await test('Booru actions stay inside a narrow thumbnail and remain bound to its post link',async()=>{
    const url='https://danbooru.donmai.us/posts';
    const p=build({url,html:'<article class="post-preview"><a href="/posts/1001"><img id="media" src="https://cdn.example/preview.png"></a></article>'});
    try{
      const bounds=(left,top,width,height)=>({left,top,width,height,right:left+width,bottom:top+height});
      const card=p.d.querySelector('article'),link=card.querySelector('a');
      card.getBoundingClientRect=()=>bounds(120,100,184,208);
      let width=78;
      p.media().getBoundingClientRect=()=>bounds(160,100,width,170);
      p.d.elementFromPoint=(x,y)=>x>=160 && x<=160+width && y>=100 && y<=270?p.media():card;
      p.w.eval(code('lib/share_links.js'));p.w.eval(code('content/content_copy_kit.js'));p.inject();
      await p.hover();
      const ctl=p.w.__medialatchInline.generic,host=p.d.querySelector('[data-image-saver-inline="generic"]');
      assert(host);
      assert.equal(ctl.st.count,0);
      const wide=ctl.site.plan(p.media(),ctl.st.snap).lay;
      assert.equal(wide.booruCompact,false);
      assert(wide.left-36>=160 && wide.top>=100 && wide.left+wide.w<=238 && wide.top+wide.h<=270);
      assert.equal(ctl.site.copySource(ctl.st.snap),url+'/1001');
      width=56;
      p.w.dispatchEvent(new p.w.Event('resize'));await sleep(100);
      const compact=ctl.site.plan(p.media(),ctl.st.snap).lay;
      assert(host.hasAttribute('data-booru-compact') && compact.booruCompact);
      assert(compact.left>=160 && compact.top>=100 && compact.left+compact.w<=216 && compact.top+compact.h<=270);
      link.href='/posts/1002';
      assert.equal(ctl.site.holds(ctl.st.snap),false);
      const event=new p.w.MouseEvent('click',{bubbles:true,cancelable:true});
      event.testTrusted=true;
      p.shadowOf(host).querySelector('.local button').dispatchEvent(event);
      assert.equal(p.sent.some(message=>message.action==='GENERIC_INLINE_SAVE'),false);
    }finally{p.close();}
  });
  await test('generic toolbar saves the proven anchor original through the existing worker pipeline',async()=>{
    const p=generic();try{
      await p.hover();const host=p.d.querySelector('[data-image-saver-inline="generic"]');assert(host);
      const button=p.shadowOf(host).querySelector('.local button');const event=new p.w.MouseEvent('click',{bubbles:true,cancelable:true});event.testTrusted=true;button.dispatchEvent(event);
      for(let i=0;i<150 && !p.exported.length;i++)await sleep(10);
      assert.deepEqual(p.exported,['https://cdn.example/original.png?sig=A%2Fb+exact']);
    }finally{p.close();}
  });
  for(const host of ['imgur.com','www.sankakucomplex.com','sankaku.app'])await test('generic proof accepts the current same-document SPA route on '+host,async()=>{
    const initial='https://'+host+'/ru/',page=initial+'posts/aBc42?view=grid#media';
    const p=build({url:page,senderUrl:initial});
    try{
      const sender={url:initial,tab:{id:1,url:page},frameId:0,documentId:'doc-scope'};
      const sanitize=(raw,s)=>p.s.sanitizeGenericInline(raw,s);
      const raw={id:'aabbccdd',kind:'image',postUrl:page,src:'https://cdn.example/a.png',meta:{dataAttrs:[],srcsetList:[]}};
      assert.equal((await sanitize(raw,sender)).postUrl,page);
      assert.equal(await sanitize({...raw,postUrl:page+'2'},sender),null);
      assert.equal(await sanitize({...raw,postUrl:'https://unrelated.test/ru/'},sender),null);
      assert.equal(await sanitize(raw,{...sender,documentId:'replaced'}),null);
    }finally{p.close();}
  });
  await test('Sankaku narrow cards keep a compact single dock and do not rearm impossible placements',async()=>{
    const url='https://chan.sankakucomplex.com/ru/';
    const hash='96ff39f4efbc327c9e603b094e760c7f',cdn='https://v.sankakucomplex.com/data/';
    const p=build({url,html:`<article><a href="/ru/posts/aBc42"><img id="media" src="${cdn}preview/96/ff/${hash}.avif"><video src="${cdn}96/ff/sample-${hash}.webm"></video></a></article>`});
    try{
      let width=80;
      const video=p.d.querySelector('video');
      const rect=()=>({left:170,top:100,width,height:150,right:170+width,bottom:250});
      p.media().getBoundingClientRect=rect;video.getBoundingClientRect=rect;
      await p.hover();
      const ctl=p.w.__medialatchInline.generic,host=ctl.st.host,plan=ctl.site.plan(video,ctl.st.snap);
      assert.equal(plan.n,1);assert.equal(ctl.st.snap.kind,'video');
      assert.equal(ctl.site.copySource(ctl.st.snap),url+'posts/aBc42');
      assert.equal(p.shadowOf(host).querySelector('.controls').dataset.dense,'row');
      assert(plan.lay.left-32>=170 && plan.lay.left+plan.lay.w<=250);
      width=45;await p.hover();
      assert.equal(p.shadowOf(host).querySelector('.controls').dataset.dense,'stack');
      width=35;await p.hover();
      assert(!host.isConnected);assert.equal(ctl.st.rearmTimer,null);assert.equal(ctl.st.rearmN,0);
    }finally{p.close();}
  });
  for(const [kind,markup] of [
    ['data-file-url','<img id="media" src="https://cdn.example/preview.png" data-file-url="https://cdn.example/original.png?sig=EXACT%2B">'],
    ['srcset','<img id="media" src="https://cdn.example/preview.png" srcset="https://cdn.example/preview.png 400w, https://cdn.example/original.png?sig=EXACT%2B 1600w">'],
    ['picture','<picture><source srcset="https://cdn.example/original.png?sig=EXACT%2B 1600w"><img id="media" src="https://cdn.example/preview.png"></picture>']
  ])await test('generic '+kind+' original uses the frozen selected-node metadata',async()=>{
    const p=build({url:'https://imgur.com/a/fixture',html:'<article>'+markup+'</article>'});
    try{
      await p.hover();const host=p.d.querySelector('[data-image-saver-inline="generic"]');assert(host);
      const event=new p.w.MouseEvent('click',{bubbles:true,cancelable:true});event.testTrusted=true;p.shadowOf(host).querySelector('.local button').dispatchEvent(event);
      for(let i=0;i<150 && !p.exported.length;i++)await sleep(10);
      assert.deepEqual(p.exported,['https://cdn.example/original.png?sig=EXACT%2B']);
    }finally{p.close();}
  });
  await test('generic album reuses one parent toolbar and saves each proven attachment',async()=>{
    const p=build({url:'https://imgur.com/a/fixture',html:'<article class="gallery"><a href="https://cdn.example/a.png"><img id="media" src="https://cdn.example/a.png"></a><a href="https://cdn.example/b.png"><img id="second" src="https://cdn.example/b.png"></a></article>'});
    try{
      const errors=[];p.s.console.warn=(...args)=>errors.push(args.join(' '));p.s.console.error=(...args)=>errors.push(args.join(' '));
      p.d.querySelector('#second').getBoundingClientRect=()=>({left:600,top:100,right:1000,bottom:400,width:400,height:300});
      await p.hover();const host=p.d.querySelector('[data-image-saver-inline="generic"]');assert(host);const root=p.shadowOf(host),all=root.querySelector('button[data-count]');
      assert.equal(all.getAttribute('data-count'),'2');const event=new p.w.MouseEvent('click',{bubbles:true,cancelable:true});event.testTrusted=true;all.dispatchEvent(event);
      for(let i=0;i<150 && p.exported.length<2;i++)await sleep(10);
      assert.deepEqual(p.exported.slice().sort(),['https://cdn.example/a.png','https://cdn.example/b.png'],JSON.stringify({errors,actions:p.sent.map(m=>m.action),batches:Array.from(p.w.__medialatchInline.generic.batches.values()).map(e=>({count:e.count,opened:e.opened,used:e.items.map(i=>i.used)}))}));
    }finally{p.close();}
  });
  for(const change of ['source','anchor','removed','route'])await test('generic toolbar rejects '+change+' replacement without privileged work',async()=>{
    const p=generic();try{
      await p.hover();const host=p.d.querySelector('[data-image-saver-inline="generic"]');assert(host);
      const button=p.shadowOf(host).querySelector('.local button');
      if(change==='source')p.media().src='https://cdn.example/replaced.png';
      if(change==='anchor')p.media().closest('a').href='https://cdn.example/replaced.png';
      if(change==='removed')p.media().remove();
      if(change==='route')p.w.history.pushState({},'','/a/replaced');
      const event=new p.w.MouseEvent('click',{bubbles:true,cancelable:true});event.testTrusted=true;button.dispatchEvent(event);await sleep(50);
      assert.deepEqual(p.fetched,[]);assert.deepEqual(p.exported,[]);
    }finally{p.close();}
  });
  await test('audit92: retired Scatbooru keeps historical identity but no longer enables automatic board resolution',async()=>{
    const p=build();
    try{assert(p.w.MediaLatchSites.SITES.some(site=>site.id==='scatbooru'));
      assert(!p.w.MediaLatchSites.SITES.some(site=>site.domains?.includes('scatbooru.com')));
      assert.equal(p.s.isGelbooruDomain('scatbooru.com'),false);
      assert.equal(p.s.isGelbooruDomain('ww80.scatbooru.com'),false);
      assert.equal(p.s.isGelbooruDomain('safebooru.org'),true);
    }finally{p.close();}
  });
  await test('manifest limits inline downloads to tested services, with metadata-only helpers for Instagram/TikTok',async()=>{
    const m=JSON.parse(code('manifest.json')),e=m.content_scripts.filter(e=>e.js.includes('content/inline/core.js'));
    assert.equal(e.length,8);const existing=[
      'https://x.com/*','https://twitter.com/*','https://www.pixiv.net/*','https://e-shuushuu.net/*','https://www.e-shuushuu.net/*','https://*.reddit.com/*','https://reddit.com/*',
      'https://www.redgifs.com/*','https://vk.ru/*','https://vk.com/*','https://vkvideo.ru/*',
      'https://*.instagram.com/*','https://instagram.com/*','https://*.tiktok.com/*','https://tiktok.com/*','https://pinterest.com/*','https://*.pinterest.com/*'
    ];require('../lib/sites.js');assert.deepEqual([...new Set(e.flatMap(entry=>entry.matches))].sort(),[...new Set([...existing,...globalThis.MediaLatchSites.GENERIC_INLINE_DOMAINS.map(domain=>'https://*.'+domain+'/*')])].sort());assert(e.every(entry=>!entry.all_frames));assert(!m.permissions.includes('nativeMessaging'));
    assert(m.content_scripts.some(e=>e.js.includes('content/content_context_target.js')&&e.matches.includes('https://*/*')),'ordinary context menu stays universal');
  });
  const pages=['https://gallery.example/','http://gallery.example/','https://www.instagram.com/','https://www.tiktok.com/','https://www.youtube.com/',
    'https://x.com.evil.example/','https://twitter.com.evil.example/','https://reddit.com.evil.example/','https://redgifs.com.evil.example/','https://pixiv.net.evil.example/','https://vk.ru.evil.example/','https://e-shuushuu.net.evil.example/'];
  for(const url of pages)await test('dynamic injection creates no download button on '+new URL(url).host,async()=>{
    const p=build({url});await p.hover();assert(!p.d.querySelector('[data-image-saver-inline]'));assert(!p.w.__medialatchInline.generic);assert.equal(p.sent.length,0);
    p.inject();await p.hover();assert(!p.d.querySelector('[data-image-saver-inline]'));p.close();
  });
  for(const url of ['https://gallery.example/','https://reddit.com.evil.example/','http://www.reddit.com/'])await test('Reddit fallback injection cannot enable controls on '+url,async()=>{
    const p=build({url,html:'<article id="t3_scope"><a href="https://www.reddit.com/comments/scope/">post</a><img id="media" src="https://i.redd.it/scope.jpg"></article>'});
    p.w.eval(code('content/content_reddit.js'));p.inject();await p.hover();
    assert(!p.w.__medialatchInline.reddit,'provider helpers do not grant inline host authority');
    assert(!p.d.querySelector('[data-image-saver-inline]'));p.close();
  });
  await test('X fallback injection cannot enable controls on an unrelated host',async()=>{
    const p=build();p.w.eval(code('lib/share_links.js'));p.w.eval(code('content/content_copy_kit.js'));p.w.eval(code('content/content_x.js'));p.inject();await p.hover();
    assert(!p.w.__medialatchInline.x);assert(!p.d.querySelector('[data-image-saver-inline]'));p.close();
  });
  await test('cloud155: X helpers finishing after inline document_start still initialize controls once',async()=>{
    const p=build({url:'https://x.com/author/status/123456'});
    try{
      assert(!p.w.__medialatchInline.x);
      p.w.eval(code('lib/share_links.js'));p.w.eval(code('content/content_copy_kit.js'));p.w.eval(code('content/content_x.js'));
      await sleep(10);
      assert(p.w.__medialatchInline.x,'DOMContentLoaded binds the late provider helpers');
      const ctl=p.w.__medialatchInline.x;p.d.dispatchEvent(new p.w.Event('DOMContentLoaded'));assert.strictEqual(p.w.__medialatchInline.x,ctl,'readiness callback runs once');
    }finally{p.close();}
  });
  await test('a provider fallback rebinds the loaded host factory to the fresh core',async()=>{
    const p=build({url:'https://x.com/author/status/123456'});
    try{
      p.w.eval(code('lib/share_links.js'));p.w.eval(code('content/content_copy_kit.js'));p.w.eval(code('content/content_x.js'));p.inject();
      const before=p.w.__medialatchInline,oldCore=p.w.__medialatchInlineCore,factory=p.w.__medialatchInlineSites.x;
      for(const file of require('./helpers/inline.cjs').files('redgifs'))p.w.eval(code(file));
      assert.strictEqual(p.w.__medialatchInlineSites.x,factory,'a fallback retains the current host registration');
      assert.notStrictEqual(p.w.__medialatchInline,before);
      assert.notStrictEqual(p.w.__medialatchInline.x,before.x);
      assert.equal(oldCore.controls.length,0,'the previous core was torn down');
      assert.equal(p.w.__medialatchInlineCore.controls.length,1,'the retained X factory belongs to the new core');
      assert(p.w.__medialatchInlineCore.controls.includes(p.w.__medialatchInline.x));
      assert(!p.w.__medialatchInline.redgifs,'the foreign provider cannot grant host authority');
    }finally{p.close();}
  });
  for(const [url,site,script] of [['https://x.com/','x','content/content_x.js'],['https://www.reddit.com/','reddit','content/content_reddit.js'],['https://www.redgifs.com/watch/scope','redgifs','content/content_redgifs.js']])await test('fallback injection in a child frame cannot enable '+site+' inline controls',async()=>{
    const dom=new JSDOM('<iframe src="'+url+'"></iframe>',{url:'https://embedder.example/',runScripts:'outside-only'}),w=dom.window.document.querySelector('iframe').contentWindow;
    const s=createTestEnv().bgSandbox;
    w.chrome={runtime:{id:s.chrome.runtime.id,onMessage:{addListener(){},removeListener(){}},sendMessage:async()=>{}},storage:{local:{get:async()=>({})},onChanged:{addListener(){}}},i18n:{getUILanguage:()=> 'en'}};
    try {
      w.eval(code('lib/debug_journal.js'));w.eval(code('lib/i18n.js'));w.eval(code('lib/share_links.js'));w.eval(code('content/content_copy_kit.js'));w.eval(code(script));w.eval(code('lib/inline_geometry.js'));w.eval(require('./helpers/inline.cjs').sourceFor(w.location.href));
      assert(!w.__medialatchInline[site],'inline downloads belong only to the tested top-frame surface');
    } finally {w.__medialatchInline?.teardown();dom.window.close();}
  });
  for(const html of ['<video id="media" src="https://cdn.example/a.mp4"></video>','<video id="media"><source src="https://cdn.example/a.webm"></video>','<div id="media" style="background-image:url(https://cdn.example/a.png)"></div>'])await test('unrelated video/source/CSS pages have no inline control',async()=>{
    const p=build({html});await p.hover();assert(!p.d.querySelector('[data-image-saver-inline]'));assert.equal(p.sent.length,0);p.close();
  });
  await test('an old generic inline message cannot enter the save pipeline',async()=>{
    const p=build();let admitted=0;p.s.onContextMenuClicked=async()=>admitted++;
    p.s.chrome.tabs.sendMessage=async()=>{p.proofs++;return {ok:true,media:{kind:'image',url:'https://cdn.example/a.png'}};};
    await p.w.chrome.runtime.sendMessage({action:'GENERIC_INLINE_SAVE',token:'a'.repeat(32)});await sleep(100);
    assert.equal(admitted,0);assert.equal(p.proofs,0);assert.deepEqual(p.fetched,[]);assert.deepEqual(p.exported,[]);p.close();
  });
  const unattributed=[
    ['an Instagram comment image','https://www.instagram.com/p/Post/','<article><header><a href="/actualowner/">Owner</a><a href="/p/Post/">time</a></header><ul><li><a href="/commenter/">commenter</a><img id="media" src="https://cdn.example/comment.jpg"></li></ul></article>'],
    ['the Instagram header avatar','https://www.instagram.com/','<article><header><a href="/actualowner/"><img id="media" src="https://cdn.example/avatar.jpg"></a><a href="/p/Post/">time</a></header></article>'],
    ['profile-linked media inside an Instagram post','https://www.instagram.com/','<article><header><a href="/actualowner/">Owner</a></header><a href="/p/Post/">time</a><a href="/someoneelse/"><img id="media" src="https://cdn.example/tagged.jpg"></a></article>'],
    ['a TikTok reply image','https://www.tiktok.com/@actualowner/video/123456','<article><a href="/@actualowner/video/123456">post</a><div data-e2e="comment-item"><a href="/@replier">replier</a><img id="media" src="https://cdn.example/reply.jpg"></div></article>'],
    ['a TikTok avatar link','https://www.tiktok.com/','<article><a href="/@actualowner/video/123456">post</a><a href="/@actualowner"><img id="media" src="https://cdn.example/avatar.jpg"></a></article>'],
    // independent review P2: no profile link is needed to be someone else's comment, reply or quote
    ['an Instagram comment naming its writer in plain text','https://www.instagram.com/p/Main/','<article><header><a href="/actualowner/">owner</a></header><a href="/p/Main/">post</a><div role="comment"><span>Commenter</span><img id="media" src="https://cdn.example/comment.jpg"></div></article>'],
    ['a TikTok reply naming its writer in plain text','https://www.tiktok.com/@actualowner/video/123456','<article><a href="/@actualowner/video/123456">post</a><div data-e2e="comment-item"><span>Commenter</span><img id="media" src="https://cdn.example/reply.jpg"></div></article>'],
    ['an image quoted inside an Instagram post','https://www.instagram.com/p/Main/','<article><header><a href="/actualowner/">owner</a></header><a href="/p/Main/">post</a><blockquote><span>quoted card</span><img id="media" src="https://cdn.example/quoted.jpg"></blockquote></article>'],
    ['an Instagram block in unknown markup that names another writer in plain text','https://www.instagram.com/p/Main/','<article><header><a href="/actualowner/">owner</a></header><a href="/p/Main/">post</a><div><span>Commenter</span><img id="media" src="https://cdn.example/comment.jpg"></div></article>'],
    ['an Instagram block whose writer is named only by an avatar link','https://www.instagram.com/p/Main/','<article><header><a href="/actualowner/">owner</a></header><a href="/p/Main/">post</a><div><a href="/commenter/"><img src="https://cdn.example/avatar.jpg"></a><img id="media" src="https://cdn.example/comment.jpg"></div></article>'],
    ['an Instagram comment without any text or profile link','https://www.instagram.com/p/Main/','<article><header><a href="/actualowner/">owner</a></header><a href="/p/Main/">post</a><div role="comment"><img id="media" src="https://cdn.example/comment.jpg"></div></article>'],
    ['a card nested inside an Instagram post, even without any text','https://www.instagram.com/p/Main/','<article><header><a href="/actualowner/">owner</a></header><a href="/p/Main/">post</a><article><img id="media" src="https://cdn.example/card.jpg"></article></article>'],
    ['a TikTok image that is not the post\'s own video','https://www.tiktok.com/@actualowner/video/123456','<article><a href="/@actualowner/video/123456">post</a><video src="https://cdn.example/post.mp4"></video><div><img id="media" src="https://cdn.example/sticker.jpg"></div></article>']
  ];
  const attributed=[
    ['an Instagram carousel page next to text comments','https://www.instagram.com/','<article><header><a href="/actualowner/">Owner</a><a href="/p/Post/">time</a></header><div><ul><li><img id="media" src="https://cdn.example/one.jpg"></li><li><img src="https://cdn.example/two.jpg"></li></ul></div><div role="comment"><span>Commenter</span> nice</div></article>'],
    ['the TikTok post video next to a plain-text reply','https://www.tiktok.com/','<article><a href="/@actualowner/video/123456">post</a><video id="media" src="https://cdn.example/post.mp4"></video><div data-e2e="comment-item"><span>Commenter</span> nice</div></article>']
  ];

  for(const [name,url,html] of unattributed)await test(name+' keeps ordinary folders through the real context-menu pipeline',async()=>{
    const p=build({url,html});assert.equal(p.w.__medialatchInline.authorSnapshot(p.media()),null);
    const result=await p.save();assert.equal(p.exported.length,1);assert.equal(result.author,null);assert(!/actualowner|commenter|replier|someoneelse/i.test(result.path),result.path);p.close();
  });
  for(const [name,url,html] of attributed)await test(name+' keeps its proven author without an inline button',async()=>{
    const withId=html.replace('href="/actualowner/"','data-user-id="1122334455667788990" href="/actualowner/"').replace('href="/@actualowner/video/123456"','data-user-id="1122334455667788990" href="/@actualowner/video/123456"');
    const p=build({url,html:withId});assert.equal(p.w.__medialatchInline.authorSnapshot(p.media())?.author.id,'actualowner');
    const result=await p.save();assert.equal(p.exported.length,1);assert.equal(result.author.id,'actualowner');assert.equal(result.author.userId,'1122334455667788990');assert(result.path.includes('/actualowner/'),result.path);p.close();
  });
  for(const [kind,html,url] of [
    ['image','<img id="media" src="https://cdn.example/B.png?sig=EXACT%2B">','https://cdn.example/B.png?sig=EXACT%2B'],
    ['GIF','<img id="media" src="https://cdn.example/a.gif?signature=EXACT%2B">','https://cdn.example/a.gif?signature=EXACT%2B'],
    ['video','<video id="media" src="https://cdn.example/clip.mp4?sig=EXACT%2B"></video>','https://cdn.example/clip.mp4?sig=EXACT%2B']
  ])await test('ordinary context menu still saves the selected exact '+kind+' URL',async()=>{
    const p=build({html});await p.save();assert.deepEqual(p.exported,[url]);assert(p.fetched.includes(url));p.close();
  });
  await test('changed media after the right-click refuses before any request/export',async()=>{
    const p=build();p.capture();const src=p.media().currentSrc;p.media().src='https://cdn.example/replaced.png';
    await p.s.onContextMenuClicked({menuItemId:'save-image-item',srcUrl:src,pageUrl:p.w.location.href,frameId:0,mediaType:'image'},{id:1,url:p.w.location.href});
    assert.deepEqual(p.fetched,[]);assert.deepEqual(p.exported,[]);p.close();
  });
  const esh=(extra={})=>build({url:'https://e-shuushuu.net/',html:'<figure><a href="/images/123456" data-image-id="123456"><img id="media" src="https://cdn.e-shuushuu.net/thumbs/2026-10-21-123456.webp"></a></figure>',...extra});
  await test('posting198: the neutral post button follows proven media, requires a posting account, and only creates a draft',async()=>{
    const p=esh();try{
      p.w.eval(code('lib/share_links.js'));p.w.eval(code('content/content_copy_kit.js'));p.inject();await p.hover();
      const post=()=>p.shadow().querySelector('.post button');assert(post().closest('[hidden]'));
      p.cloud([],true);await sleep(10);assert(!post().closest('[hidden]'));assert.match(post().getAttribute('aria-label'),/Prepare.*post/i);
      const click=new p.w.MouseEvent('click',{bubbles:true});click.testTrusted=true;post().dispatchEvent(click);await sleep(20);
      const message=p.sent.find(m=>m.saveTarget==='draft');assert(message&&message.action==='ESHUUSHUU_INLINE_SAVE');assert.equal(message.postCount,1);assert.equal(message.postText,'');
      assert.equal(p.exported.length,0,'preparing a post never invokes the ordinary local exporter');
      p.cloud([],false);await sleep(10);assert(post().closest('[hidden]'));
    }finally{p.close();}
  });
  await test('posting209: hiding a pending capture clears the TG button and ignores its late reply',async()=>{
    const p=esh();try{
      p.w.eval(code('lib/share_links.js'));p.w.eval(code('content/content_copy_kit.js'));p.inject();await p.hover();p.cloud([],true);await sleep(10);
      const post=()=>p.shadow().querySelector('.post button');let finish;
      const previous=p.w.chrome.runtime.sendMessage;p.w.chrome.runtime.sendMessage=m=>m.saveTarget==='draft'?new Promise(r=>finish=r):previous(m);
      const click=new p.w.MouseEvent('click',{bubbles:true});click.testTrusted=true;post().dispatchEvent(click);await sleep(5);
      assert.equal(post().getAttribute('aria-busy'),'true');assert.equal(typeof finish,'function');
      p.w.document.dispatchEvent(new p.w.Event('fullscreenchange'));await sleep(5);await p.hover();
      assert.equal(post().hasAttribute('aria-busy'),false,'hide/reuse clears the posting button before the reply');
      finish({received:true});await sleep(5);assert.equal(post().hasAttribute('aria-busy'),false,'a late reply cannot restore stale capture styling');
      assert.equal(p.exported.length,0);
    }finally{p.close();}
  });
  await test('inline draft failure shows the localized posting status',async()=>{
    const p=esh();try{
      p.w.eval(code('lib/share_links.js'));p.w.eval(code('content/content_copy_kit.js'));p.inject();await p.hover();p.cloud([],true);await sleep(10);
      const previous=p.w.chrome.runtime.sendMessage;
      p.w.chrome.runtime.sendMessage=m=>m.saveTarget==='draft'?Promise.resolve({received:false,postError:'POST_ALBUM_LIMIT'}):previous(m);
      const click=new p.w.MouseEvent('click',{bubbles:true});click.testTrusted=true;p.shadow().querySelector('.post button').dispatchEvent(click);
      await sleep(10);
      const status=p.shadow().querySelector('[role=status]');
      assert.match(status.textContent,/up to 10 files/i);
      assert(!status.hidden);
      const readsAndWrites=[], anchor=p.shadow().querySelector('.post button');
      const write=status.style.setProperty.bind(status.style);
      status.getBoundingClientRect=()=>{readsAndWrites.push('notice');return {height:30};};
      anchor.getBoundingClientRect=()=>{readsAndWrites.push('anchor');return {left:40,bottom:80};};
      status.style.setProperty=(key,value)=>{readsAndWrites.push(key);write(key,value);};
      p.w.__medialatchInlineCore.placeStatus({notice:status,noticeButton:anchor});
      assert.deepEqual(readsAndWrites,['notice','anchor','left','top'],'status geometry is read before style writes');
    }finally{p.close();}
  });
  await test('posting214: separate post pill offers trusted whole/this/numbered choices without issuing download tokens',async()=>{
    const p=esh();try{
      p.w.eval(code('lib/share_links.js'));p.w.eval(code('content/content_copy_kit.js'));p.inject();await p.hover();p.cloud([],true);await sleep(10);
      const ctl=p.w.__medialatchInline.eshuushuu;ctl.render(3,true,false);const post=p.shadow().querySelector('.post button');
      assert(!post.closest('.dock'),'Telegram has its own surface outside the download dock');
      const event=new p.w.KeyboardEvent('keydown',{key:'ArrowDown',bubbles:true,cancelable:true});event.testTrusted=true;post.dispatchEvent(event);await sleep(5);
        const menu=p.shadow().querySelector('[data-medialatch-post-menu]');assert(menu);assert.equal(menu.querySelectorAll('[role=menuitem]').length,5);assert.equal(p.sent.length,0);
        assert.equal(menu.style.backgroundColor,'rgba(13, 13, 18, 0.95)','in-page scope menu retains the deep floating surface');assert.equal(menu.style.borderRadius,'12px');
        menu.dispatchEvent(new p.w.WheelEvent('wheel',{bubbles:true,composed:true,deltaY:100}));menu.dispatchEvent(new p.w.Event('scroll',{bubbles:true,composed:true}));await sleep(5);assert.equal(p.shadow().querySelector('[data-medialatch-post-menu]'),menu,'owned menu scroll does not hide/rearm its media host');
      const choose=new p.w.MouseEvent('click',{bubbles:true,cancelable:true});choose.testTrusted=true;menu.firstElementChild.dispatchEvent(choose);await sleep(10);
      assert.equal(p.sent.find(m=>m.saveTarget==='draft')?.postCount,1,'This media never claims the surrounding album count');assert.equal(p.exported.length,0);assert(!p.shadow().querySelector('[data-medialatch-post-menu]'));
        ctl.render(10,true,false);post.dispatchEvent(event);await sleep(5);assert.equal(p.shadow().querySelectorAll('[data-medialatch-post-menu] [role=menuitem]').length,12);p.w.dispatchEvent(new p.w.WheelEvent('wheel',{deltaY:100}));await sleep(5);assert(!p.shadowOf(ctl.st.host).querySelector('[data-medialatch-post-menu]'),'page wheel still closes the scope menu');
    }finally{p.close();}
  });
  await test('cloud155: local controls and Cloud share a stable host through hide/show and all layout tiers',async()=>{
    const p=esh(),controls=[];
    try{
      p.w.eval(code('lib/share_links.js'));p.w.eval(code('content/content_copy_kit.js'));
      const original=p.w.MediaLatchCopyKit.cloudSave;p.w.MediaLatchCopyKit.cloudSave=(...args)=>{const c=original(...args);controls.push(c);return c;};
      p.inject();await p.hover();p.cloud(['google_drive']);await sleep(10);
      assert.equal(controls.length,2);const cloud=controls[0],cloudAll=controls[1],host=p.d.querySelector('[data-image-saver-inline]'),local=p.shadow().querySelector('button');
      assert(cloud.button.isConnected&&!cloud.button.hidden&&local.isConnected,'both actions are present');
      const ctl=p.w.__medialatchInline.eshuushuu;assert(ctl);
      const dock=p.shadow().querySelector('.dock'),order=()=>[...dock.querySelectorAll('button')];
      for(const [n,stack] of [[0,false],[2,false],[2,true],[100,true]]){
        ctl.render(n,n>=2,stack);assert.equal(dock.getAttribute('data-layout'),stack?'stack':'wide');
        assert.equal(host.style.display,'','the host is a plain box; the dock owns the layout');
        assert.deepEqual(order().slice(0,1),[local],'local actions come first');assert.deepEqual(order().slice(-2),[cloud.button,cloudAll.button],'Cloud follows after the separator');
        assert.equal(cloudAll.button.hidden,n<2,'Cloud-all exists only for a proven album');
        assert.equal(p.shadow().querySelector('[data-cloud-scope="all"]'),cloudAll.button);
        assert.equal(cloudAll.button.querySelector('svg').innerHTML,ctl.st.btnAll.querySelector('svg').innerHTML,'both batch actions use the same layers glyph');
        if(n>=2){
          assert.equal(cloudAll.button.textContent,ctl.st.btnAll.textContent);
          assert.equal(cloudAll.button.textContent,n>99?'99+':String(n));
          assert(cloudAll.button.getAttribute('aria-label').includes(String(n)),'accessible name announces the exact count');
        }
      }
      ctl.hide(true);assert(!host.isConnected);await p.hover();
      assert.equal(controls.length,2,'hover reuses the same subscribed controls');assert(cloud.button.isConnected&&!cloud.button.hidden,'Cloud survives the first hide');
      assert.strictEqual(p.d.querySelector('[data-image-saver-inline]'),host);assert.strictEqual(p.shadow().querySelector('button'),local);
      let changes=0;const event=()=>changes++;p.d.addEventListener('medialatch:inline-control',event);
      for(let i=0;i<10;i++)host.dispatchEvent(new p.w.MouseEvent('pointermove',{bubbles:true,clientX:150+i,clientY:150}));
      await sleep(100);assert.equal(changes,0,'hover on our closed-shadow host never rebinds or repositions its media');p.d.removeEventListener('medialatch:inline-control',event);
      p.cloud([]);assert(cloud.button.hidden&&cloudAll.button.hidden&&local.isConnected,'disconnect hides only Cloud');ctl.render(0,false);assert(dock.querySelector('.sep').hasAttribute('hidden')&&cloud.button.parentElement.hasAttribute('hidden'),'This PC mode removes the Cloud group and separator, not the local action');
      p.cloud(['google_drive']);assert(!cloud.button.hidden);ctl.render(0,false);assert(!dock.querySelector('.sep').hasAttribute('hidden')&&!cloud.button.parentElement.hasAttribute('hidden'));
      p.w.__medialatchInline.teardown();assert(!cloud.button.isConnected,'only final teardown destroys the cloud action');
    }finally{p.close();}
  });
  await test('audit92: RedGIFs account belongs to its outer single-video card, not its inner tracking wrapper',async()=>{
    const p=build({url:'https://www.redgifs.com/',html:'<div class="GifPreview"><a href="/users/actualowner">Creator</a><div class="TapTracker"><div class="Player"><video id="media" src="https://media.redgifs.com/ExactClip.mp4"></video></div></div></div>'});
    try{assert.equal(p.w.__medialatchInline.authorSnapshot(p.media())?.author.id,'actualowner');
      p.d.querySelector('.GifPreview').insertAdjacentHTML('beforeend','<video src="https://media.redgifs.com/OtherClip.mp4"></video>');
      assert.equal(p.w.__medialatchInline.authorSnapshot(p.media()),null,'a multi-player wrapper never lends its account');
    }finally{p.close();}
  });
  await test('UX158: a late document_start i18n helper still localizes local controls and reuses its subscription on reinjection',async()=>{
    const p=esh();try{
      p.w.__medialatchInline.teardown();const labels=p.w.ImageSaverI18n;delete p.w.ImageSaverI18n;p.inject();
      p.w.chrome.storage.local.get=async()=>({uiLanguage:'ru'});p.w.ImageSaverI18n=labels;
      await p.hover();await sleep(10);const ctl=p.w.__medialatchInline,follow=ctl.labels;
      assert(p.shadow().querySelector('button').getAttribute('aria-label').includes('Сохранить выбранное'));
      p.inject();await p.hover();assert.strictEqual(p.w.__medialatchInline.labels,follow,'reinjection retains one language follower');
    }finally{p.close();}
  });
  const press=async(p,hook)=>{await p.hover();const button=p.shadow()?.querySelector('button');assert(button,'selected image has an inline button');hook?.(p);const event=new p.w.MouseEvent('click',{bubbles:true,cancelable:true});event.testTrusted=true;button.dispatchEvent(event);await sleep(220);};
  await test('audit92: pending requests remain visible and a failed message leaves a readable recovery action',async()=>{
    const p=esh(); let reject;
    try { await press(p,()=>{p.w.chrome.runtime.sendMessage=()=>new Promise((_,r)=>{reject=r});});
      const button=p.shadow().querySelector('button');
      assert.equal(button.getAttribute('aria-busy'),'true');
      assert.match(p.shadow().querySelector('[role="status"]').textContent,/Processing/);
      reject(Error('Port closed')); await sleep(0);
      assert.equal(button.hasAttribute('aria-busy'),false);
      assert.match(p.shadow().querySelector('[role="status"]').textContent,/Request failed/);
      assert.equal(p.exported.length,0);
    }finally{p.close();}
  });
  await test('audit92: stale controls explain that the page needs reloading and never send a request',async()=>{
    const p=esh();let sends=0;
    try { await press(p,()=>{p.w.chrome.runtime.id=undefined;p.w.chrome.runtime.sendMessage=()=>{sends++;throw Error('Extension context invalidated');};});
      assert.equal(sends,0);assert.match(p.shadow().querySelector('[role="status"]').textContent,/Reload this page/);
      assert.equal(p.exported.length,0);
    }finally{p.close();}
  });
  await test('audit92: a late response cannot show the previous request result on a reused control',async()=>{
    const p=esh();let resolve;
    try {await press(p,()=>{p.w.chrome.runtime.sendMessage=()=>new Promise(r=>{resolve=r});});
      p.w.__medialatchInline.eshuushuu.hide();
      const link=p.d.querySelector('a');link.href='/images/456789';link.setAttribute('data-image-id','456789');
      p.media().src='https://cdn.e-shuushuu.net/thumbs/2026-10-21-456789.webp';await p.hover();
      resolve({received:true});await sleep(0);
      assert.equal(p.shadow().querySelector('[role="status"]').hidden,true);
      assert.equal(p.shadow().querySelector('button').hasAttribute('aria-busy'),false);
      assert.equal(p.exported.length,0);
    }finally{p.close();}
  });
  await test('audit92: inline message channel stays open until processing settles, without claiming a saved file',async()=>{
    const src=code('worker/inline_save.js'),start=src.indexOf('// One router for the inline actions'),end=src.length;assert(start>0 && end>start);
    let listener,done,answer;
    const route=()=>new Promise(resolve=>{done=resolve});
    const sandbox={chrome:{runtime:{onMessage:{addListener:fn=>{listener=fn}}}},postingCaptures:new WeakMap(),postingSenders:new WeakMap(),console};
    for(const name of ['handleGenericInlineSave','handleGenericInlineSaveAll','handlePinterestInlineSave','handleEshuushuuInlineSave','handleXInlineSave','handleXInlineSaveAll','handlePixivInlineSave','handleVkInlineSave','handleVkInlineSaveAll','handleRedditInlineSave','handleRedditInlineSaveAll','handleRedgifsInlineSave','handleTiktokInlineSave','handleInstagramInlineSave'])sandbox[name]=route;
    vm.runInNewContext(src.slice(start,end),sandbox);
    assert.equal(listener({action:'REDGIFS_INLINE_SAVE'},{},reply=>{answer=reply}),true);
    assert.equal(answer,undefined);done();await sleep(0);
    assert.equal(answer.received,true);assert.equal(answer.success,undefined);
  });
  await test('FIX141 ML-01: the real inline router answers received:false for a refused sender with no privileged effect, received:true once admitted',async()=>{
    const p=build();
    try{const s=p.s,listeners=s.chrome.runtime.onMessage._listeners,asked=[],ask=s.chrome.tabs.sendMessage;
      s.chrome.tabs.sendMessage=async(id,msg,o)=>{asked.push(msg.action);return ask(id,msg,o);};
      const call=(message,sender)=>new Promise(resolve=>{for(const fn of listeners)if(fn(message,sender,resolve)===true)return;resolve('unrouted');});
      const urls={X:'https://x.com/someone/status/2090',PIXIV:'https://www.pixiv.net/en/artworks/12345',VK:'https://vk.com/wall-1_2',REDDIT:'https://www.reddit.com/r/x/comments/abc/post/',REDGIFS:'https://www.redgifs.com/watch/clipbravo',ESHUUSHUU:'https://e-shuushuu.net/image/123456',TIKTOK:'https://www.tiktok.com/@a/video/12345678',INSTAGRAM:'https://www.instagram.com/reel/AbCdE12345/'};
      const sender=(site,over={})=>({id:s.chrome.runtime.id,tab:{id:1,active:true,url:urls[site]},frameId:0,documentId:'doc-scope',url:urls[site],...over});
      const msgs=[['X','X_INLINE_SAVE'],['X','X_INLINE_SAVE_ALL'],['PIXIV','PIXIV_INLINE_SAVE'],['PIXIV','PIXIV_INLINE_SAVE_ALL'],['VK','VK_INLINE_SAVE'],['VK','VK_INLINE_SAVE_ALL'],['REDDIT','REDDIT_INLINE_SAVE'],['REDDIT','REDDIT_INLINE_SAVE_ALL'],['REDGIFS','REDGIFS_INLINE_SAVE'],['ESHUUSHUU','ESHUUSHUU_INLINE_SAVE'],['TIKTOK','TIKTOK_INLINE_SAVE'],['INSTAGRAM','INSTAGRAM_INLINE_SAVE']];
      const message=(action)=>({action,token:'a'.repeat(32),player:'a'.repeat(16),item:'12345678'});
      const effects=async()=>{await s.feedbackTracker.flush();return [asked.length,(await s.feedbackTracker.list()).length,p.fetched.length,p.exports.length].join();};
      const before=await effects();
      for(const [site,action] of msgs){
        for(const [what,over] of Object.entries({'inactive tab':{tab:{id:1,active:false,url:urls[site]}},'foreign extension':{id:'other-extension'},'wrong page':{url:'https://gallery.example/post/1'}})){
          const reply=await call(message(action),sender(site,over));
          assert.equal(reply.received,false,action+' / '+what);
        }
        assert.equal((await call({...message(action),token:'bad'},sender(site))).received,false,action+' / malformed token');
      }
      assert.equal(await effects(),before,'refused senders asked no document, began no operation, fetched and exported nothing');
      // control: the genuine sender is admitted (the document is asked) and the reply is positive, so the refusal above is not a blanket rejection
      for(const [site,action] of msgs){
        const n=asked.length;
        assert.equal((await call(message(action),sender(site))).received,true,action+' admitted');
        assert(asked.length>n,action+' asked the sender document');
      }
      assert.equal(await call({action:'NOT_AN_INLINE_ACTION'},sender('X')),'unrouted','unknown messages are still left to other listeners');
    }finally{p.close();}
  });
  for(const change of ['moved','detached'])await test('shared inline control refuses a '+change+' host before dispatch',async()=>{
    const p=esh();
    try{await press(p,()=>{const host=p.d.querySelector('[data-image-saver-inline=eshuushuu]');if(change==='detached')host.remove();else {const wrong=p.d.createElement('aside');p.d.body.append(wrong);wrong.append(host);}});
      assert.equal(p.sent.length,0);assert.deepEqual(p.fetched,[]);assert.deepEqual(p.exported,[]);
    }finally{p.close();}
  });
  // jsdom has no WAAPI; this clock exposes the effect lifetime, while native evidence checks painted opacity.
  const motion=(host)=>{const effects=[];host.animate=()=>{const effect={playState:'running',cancel(){this.playState='idle';},finish(){this.playState='finished';this.onfinish?.();}};effects.push(effect);return effect;};return effects;};
  await test('completed inline fade releases its effect before the same host is reused',async()=>{
    const p=esh();
    try{await p.hover();const ctl=p.w.__medialatchInline.eshuushuu,host=ctl.st.host,effects=motion(host);ctl.hide();
      assert.equal(host.inert,true);assert.equal(host.style.pointerEvents,'none');
      const button=p.shadow().querySelector('button'),click=new p.w.MouseEvent('click',{bubbles:true,cancelable:true});click.testTrusted=true;button.dispatchEvent(click);await sleep(10);assert.equal(p.sent.length,0,'retired control cannot save');
      const fade=effects.at(-1);fade.finish();assert.equal(host.isConnected,false);assert.equal(fade.playState,'idle','finished fade must release its opacity effect');
      await p.hover();assert.equal(ctl.st.host,host);assert.equal(host.isConnected,true);assert.equal(host.inert,false);
    }finally{p.close();}
  });
  await test('rapid inline reentry cancels its old exit and ignores the stale finish callback',async()=>{
    const p=esh();
    try{await p.hover();const ctl=p.w.__medialatchInline.eshuushuu,host=ctl.st.host,effects=motion(host);ctl.hide();const finish=effects[0].onfinish;
      await p.hover();assert.equal(effects[0].playState,'idle');finish();assert.equal(host.isConnected,true);assert.equal(host.inert,false);
    }finally{p.close();}
  });
  await test('repeated inline hide keeps the first exit instead of restarting its opacity',async()=>{
    const p=esh();
    try{await p.hover();const ctl=p.w.__medialatchInline.eshuushuu,host=ctl.st.host,effects=motion(host);ctl.hide();const fade=effects[0];ctl.hide();ctl.hide();
      assert.equal(effects.length,1,'continued outside pointer events must not restart or brighten the exit');assert.equal(ctl.st.fade,fade);
      assert.equal(host.inert,true);assert.equal(host.style.pointerEvents,'none');fade.finish();
      assert.equal(host.isConnected,false);assert.equal(fade.playState,'idle');assert.equal(ctl.st.fade,null);
    }finally{p.close();}
  });
  await test('interrupted inline entry and exit continue from the rendered opacity',async()=>{
    const p=esh();
    try{await p.hover();const ctl=p.w.__medialatchInline.eshuushuu,host=ctl.st.host,frames=[],computed=p.w.getComputedStyle;
      p.w.getComputedStyle=el=>el===host?{opacity:'.35',transform:'matrix(1,0,0,1,0,1)'}:computed(el);
      host.animate=(keyframes)=>{const a={keyframes,cancel(){}};frames.push(a);return a;};
      ctl.hide();assert.equal(frames[0].keyframes[0].opacity,'.35');
      await p.hover();assert.equal(frames[1].keyframes[0].opacity,'.35');assert.equal(frames[1].keyframes[1].opacity,1);
    }finally{p.close();}
  });
  await test('detached inline host releases its pending exit on repeated hide',async()=>{
    const p=esh();
    try{await p.hover();const ctl=p.w.__medialatchInline.eshuushuu,host=ctl.st.host,effects=motion(host);ctl.hide();host.remove();ctl.hide();
      assert.equal(effects.length,1);assert.equal(effects[0].playState,'idle');assert.equal(ctl.st.fade,null);assert.equal(host.isConnected,false);
    }finally{p.close();}
  });
  await test('enabling reduced motion during inline exit removes the host immediately',async()=>{
    const p=esh();
    try{await p.hover();const ctl=p.w.__medialatchInline.eshuushuu,host=ctl.st.host,effects=motion(host);ctl.hide();p.w.matchMedia=()=>({matches:true});ctl.hide();
      assert.equal(effects.length,1);assert.equal(effects[0].playState,'idle');assert.equal(ctl.st.fade,null);assert.equal(host.isConnected,false);
    }finally{p.close();}
  });
  await test('inline motion follows extension storage before the system preference',async()=>{
    const p=esh(), storage=p.w.chrome.storage;
    const system=new p.w.EventTarget();system.matches=true;
    p.w.matchMedia=()=>system;
    const watchers=new Set();
    storage.onChanged={addListener:fn=>watchers.add(fn),removeListener:fn=>watchers.delete(fn)};
    storage.local.get=async()=>({uiMotion:'full'});
    try{
      p.w.eval(code('content/content_copy_kit.js'));
      p.inject();await p.hover();
      const ctl=p.w.__medialatchInline.eshuushuu,host=ctl.st.host,effects=motion(host);
      const perPlayer=p.d.createElement('div');
      p.w.__medialatchInlineCore.makeDock(perPlayer.attachShadow({mode:'closed'}));
      assert.equal(host.getAttribute('data-motion'),'full','stored full wins over system reduce');
      assert.equal(perPlayer.getAttribute('data-motion'),'full','mounting the dock without a hover controller also inherits the override');
      ctl.hide();assert.equal(effects.length,1);
      for(const fn of watchers)fn({uiMotion:{newValue:'reduced'}},'local');
      assert(host.getAttribute('data-motion')==='reduced'&&!host.isConnected);
      assert.equal(perPlayer.getAttribute('data-motion'),'reduced');
      assert.equal(effects[0].playState,'idle');
      for(const fn of watchers)fn({uiMotion:{}},'local');
      assert.equal(host.getAttribute('data-motion'),'reduced','removing the override restores system reduce');
      system.matches=false;system.dispatchEvent(new p.w.Event('change'));
      assert.equal(host.getAttribute('data-motion'),'full');
      assert.equal(perPlayer.getAttribute('data-motion'),'full');
      p.w.__medialatchInline.teardown();
      for(const fn of watchers)fn({uiMotion:{newValue:'reduced'}},'local');
      assert.equal(host.getAttribute('data-motion'),'full','teardown detaches the retired hover control');
      assert.equal(perPlayer.getAttribute('data-motion'),'reduced','the per-player dock still follows the document preference');
    }finally{p.close();}
  });
  // Compositor transform/opacity layers and static clipping reveal the album drawer without moving primary actions.
  await test('inline motion: fixed hitboxes, compositor album reveal, unscaled entry and reduced motion',async()=>{
    const p=esh();
    try{await p.hover();const ctl=p.w.__medialatchInline.eshuushuu,host=ctl.st.host,root=p.shadow(),css=[...root.querySelectorAll('style')].map(s=>s.textContent).join(''),svg=root.querySelector('button svg');
      assert.equal(svg.getAttribute('aria-hidden'),'true');assert.equal(svg.getAttribute('focusable'),'false');
      assert.deepEqual([...svg.querySelectorAll('path')].map(x=>x.getAttribute('class')),[null,null],'the icon has no moving part');
      assert(!/ml-arrow|clip-path|will-change/.test(css) && !/transition:[^;}]*(clip-path|width|height|left|top|margin|padding)/.test(css) && css.includes('translate3d(var(--dock-shift,46px),0,0)') && css.includes('transition:transform 150ms cubic-bezier(.22,1,.36,1)') && css.includes('transition:opacity 120ms ease-out') && css.includes(':host([data-motion="full"]) .controls button[data-save-state="saving"]>svg'),'the album reveal uses compositor transform/opacity with static overflow clipping and never animates clip-path or layout');
      assert.match(css,/\.dock\[data-slide="true"\],\.dock\[data-slide="true"\]\+\.post\{pointer-events:auto\}[\s\S]*?\.dock\[data-slide="true"\]\{[^}]*pointer-events:none\}/,'the fine-pointer dock overrides the static fallback');
      assert(!/button\[data-count\](?!::before)[^{}]*\{[^}]*pointer-events:auto/.test(css),'the stationary Save all box never becomes a pointer target');
      assert(css.includes('.controls button:focus-visible{outline:2px solid') && css.includes(':host([data-motion="full"]) .controls button>:is(svg,span){transition:scale 100ms'),'keyboard ring stays on the cell; only content animates when motion is enabled');
      const frames=[];host.animate=(k,o)=>{const e={k,o,playState:'running',cancel(){this.playState='idle'},finish(){this.playState='finished';this.onfinish?.()}};frames.push(e);return e;};
      ctl.hide();const exit=frames[0];
      assert(exit && Number(exit.k[0].opacity)===1 && exit.k[1].opacity===0 && exit.k.every(f=>!('transform' in f)&&!('top' in f)&&!('left' in f)) && exit.o.duration===120 && exit.o.fill==='forwards' && host.inert===true && host.style.pointerEvents==='none','exit fades only: the retired host keeps the same geometry for its adjacent Copy');
      exit.finish();assert.equal(host.isConnected,false);
      await p.hover();const entry=frames[1];
      assert(entry && !entry.k.some(f=>/scale/.test(f.transform||'')) && entry.o.duration===180 && !entry.o.fill,'entry fades without scaling the hit box and leaves no filled effect');
    }finally{p.close();}
  });
  await test('e-shuushuu inline saves the selected declared original through the existing worker',async()=>{
    const p=esh();await press(p);
    assert.equal(p.sent.filter(m=>m.action==='ESHUUSHUU_INLINE_SAVE').length,1);assert.deepEqual(p.exported,['https://cdn.e-shuushuu.net/fullsize/2026-10-21-123456.png?signature=EXACT%2B']);
    assert.equal(Object.keys(p.sent[0]).sort().join(','),'action,saveTarget,token');
    await p.s.feedbackTracker.flush();assert((await p.s.feedbackTracker.list()).some(r=>r.postUrl==='https://e-shuushuu.net/images/123456'));
    p.close();
  });
  await test('e-shuushuu opened image has a bound control and Escape dismisses it',async()=>{
    const p=esh({url:'https://e-shuushuu.net/images/123456',html:'<main><img id="media" src="https://cdn.e-shuushuu.net/medium/2026-10-21-123456.jpg"></main>'});await p.hover();const button=p.shadow()?.querySelector('button');assert(button);
    button.dispatchEvent(new p.w.KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true}));await sleep(10);assert(!p.d.querySelector('[data-image-saver-inline=eshuushuu]'));p.close();
  });
  await test('FIX141 ML-06: the opened /large/ image gets the same bound control and saves the declared original, not the preview',async()=>{
    const p=esh({url:'https://e-shuushuu.net/images/121734',html:'<main><img id="media" src="https://cdn.e-shuushuu.net/large/2008-10-26-121734.jpeg"></main>'});
    try{await press(p);assert.equal(p.sent.filter(m=>m.action==='ESHUUSHUU_INLINE_SAVE').length,1);
      assert.deepEqual(p.exported,['https://cdn.e-shuushuu.net/fullsize/2026-10-21-121734.png?signature=EXACT%2B']); // the API's declared original (mock), never the /large/ preview
    }finally{p.close();}
  });
  for(const [what,page,src] of [['another post id than the opened page','https://e-shuushuu.net/images/999999','https://cdn.e-shuushuu.net/large/2008-10-26-121734.jpeg'],['a foreign CDN','https://e-shuushuu.net/images/121734','https://cdn.evil.example/large/2008-10-26-121734.jpeg'],['a lookalike CDN host','https://e-shuushuu.net/images/121734','https://cdn.e-shuushuu.net.evil.example/large/2008-10-26-121734.jpeg'],['plain http','https://e-shuushuu.net/images/121734','http://cdn.e-shuushuu.net/large/2008-10-26-121734.jpeg'],['an unknown rendition','https://e-shuushuu.net/images/121734','https://cdn.e-shuushuu.net/larger/2008-10-26-121734.jpeg']])await test('FIX141 ML-06: a /large/ image with '+what+' gets no control',async()=>{
    const p=esh({url:page,html:'<main><img id="media" src="'+src+'"></main>'});
    try{await p.hover();assert(!p.shadow()?.querySelector('button'));assert.equal(p.sent.length,0);}finally{p.close();}
  });
  await test('FIX141 ML-06: the worker refuses a /large/ proof whose image id differs from the post',async()=>{
    const p=esh({url:'https://e-shuushuu.net/images/121734',html:'<main><img id="media" src="https://cdn.e-shuushuu.net/large/2008-10-26-121734.jpeg"></main>'});
    try{p.s.chrome.tabs.sendMessage=async()=>({ok:true,media:{id:'121734',src:'https://cdn.e-shuushuu.net/large/2008-10-26-654321.jpeg',postUrl:'https://e-shuushuu.net/images/121734'}});
      await press(p);assert.deepEqual(p.fetched,[]);assert.deepEqual(p.exported,[]);
    }finally{p.close();}
  });
  await test('FIX141 review: /large/ still probes fullsize candidates when the image API is unavailable',async()=>{
    const p=esh({url:'https://e-shuushuu.net/images/121734',html:'<main><img id="media" src="https://cdn.e-shuushuu.net/large/2008-10-26-121734.jpeg"></main>'});
    try{
      const fetch=p.s.fetch;
      p.s.fetch=async(raw,options)=>String(raw).includes('/api/v1/images/')?new Response('unavailable',{status:503}):fetch(raw,options);
      await press(p);
      assert.equal(p.exported.length,1);
      assert(p.exported[0].startsWith('https://cdn.e-shuushuu.net/fullsize/2008-10-26-121734.'));
      assert(!p.fetched.some(url=>url.includes('/large/')),'the selected preview is not the fallback export');
    }finally{p.close();}
  });
  for(const change of ['src','href','id','removed','route'])await test('e-shuushuu refuses changed '+change+' before any fetch',async()=>{
    const p=esh();await press(p,()=>{if(change==='src')p.media().src='https://cdn.e-shuushuu.net/thumbs/2026-10-21-654321.webp';if(change==='href')p.media().closest('a').href='/images/654321';if(change==='id')p.media().closest('a').setAttribute('data-image-id','654321');if(change==='removed')p.media().remove();if(change==='route')p.w.history.pushState({},'','/images/654321');});
    assert.deepEqual(p.fetched,[]);assert.deepEqual(p.exported,[]);p.close();
  });
  await test('e-shuushuu worker revalidates the exact image ID after its one-shot proof',async()=>{
    const p=esh();p.s.chrome.tabs.sendMessage=async()=>({ok:true,media:{id:'123456',src:'https://cdn.e-shuushuu.net/thumbs/2026-10-21-654321.webp',postUrl:'https://e-shuushuu.net/images/123456'}});await press(p);assert.deepEqual(p.fetched,[]);assert.deepEqual(p.exported,[]);p.close();
  });
  await test('e-shuushuu ignores page-dispatched clicks and leaves unrelated pages untouched',async()=>{
    const p=esh();await p.hover();const button=p.shadow().querySelector('button');button.click();await sleep(30);assert.equal(p.sent.length,0);p.inject();await p.hover();assert.equal(p.d.querySelectorAll('[data-image-saver-inline=eshuushuu]').length,1);p.close();
  });
  const pinId='907475393683754727',pinUrl='https://ru.pinterest.com/pin/'+pinId+'/',pinImage='https://i.pinimg.com/originals/aa/aa/aa/'+('a'.repeat(32))+'.png?sign=EXACT%2B';
  function pinterest(kind='image'){
    const src=kind==='image'?pinImage:'blob:https://ru.pinterest.com/selected';
    const p=build({url:pinUrl,html:`<div data-test-id="pin" data-test-pin-id="${pinId}"><a href="/pin/${pinId}/">${kind==='image'?`<img id="media" src="${src}">`:`<video id="media" src="${src}"></video>`}</a></div>`});
    const oldShadow=p.shadow;p.shadow=()=>p.d.querySelector('[data-image-saver-inline=pinterest]')?.testShadow || oldShadow();
    const ctl=p.w.__medialatchInline.pinterest;
    // The closed shadow root is held only by the existing fixture map; expose it through the control's host for this fixture.
    p.shadow=()=>p.shadowOf(p.d.querySelector('[data-image-saver-inline=pinterest]'));
    const master='https://v1.pinimg.com/videos/iht/hls/aa/aa/aa/'+('a'.repeat(32))+'.m3u8';
    const data={entityId:pinId,images_orig:{url:pinImage},...(kind==='video'?{storyPinData:{pages:[{blocks:[{videoDataV2:{videoList:{h:{url:master}}}}]}]}}:{})};
    p.s.fetch=async(raw,o={})=>{p.fetched.push(String(raw));if(String(raw)===pinUrl)return new Response('<script type="application/json">'+JSON.stringify(data)+'</script>',{headers:{'content-type':'text/html'}});if(String(raw)===pinImage){const body=fs.readFileSync(path.join(ROOT,'icons/128.png'));return new Response(o.method==='HEAD'?null:body,{headers:{'content-type':'image/png','content-length':String(body.length)}});}return new Response('missing',{status:404});};
    p.assembled=[];p.s.executeRedditHlsDownload=async(url,settings,options)=>{p.assembled.push({url,settings,options});};return p;
  }
  await test('Pinterest closeup video inside a play widget uses the selected pin without a permalink or metadata',async()=>{
    const p=pinterest('video');try{
      const player=p.media();
      const body=p.d.createElement('main');
      body.innerHTML='<div data-test-id="closeup-body"><section data-test-id="visual-content-container"><div data-test-id="closeup-video-with-visibility"><div role="button"></div></div></section></div>';
      body.querySelector('[role=button]').appendChild(player);
      p.d.body.replaceChildren(body);
      await press(p);
      assert.equal(p.sent[0].action,'PINTEREST_INLINE_SAVE');
      assert.equal(p.assembled[0]?.options.pageUrl,pinUrl);
      p.assembled.length=0;
      await p.save();
      assert.equal(p.assembled[0]?.options.pageUrl,pinUrl,'native menu proves the same selected player');
      body.remove();
      p.d.body.appendChild(body.querySelector('[data-test-id="closeup-video-with-visibility"]'));
      assert.equal(p.w.MediaLatchPinterest.snapshot(player,pinUrl),null,'the marker alone cannot identify a closeup outside its body');
    }finally{p.close();}
  });
  await test('ML-21: the Pinterest story pin owns its blob video through its drag surface id and resolves the stream',async()=>{
    const p=pinterest('video');try{
      const player=p.media(),body=p.d.createElement('main');
      body.innerHTML=`<div data-test-id="closeup-body-image-container"><div data-test-id="story-pin-page-drag-surface" data-pin-drag-id="${pinId}"><div data-test-id="story-pin-video-block"><div role="button"></div></div></div></div>`;
      player.setAttribute('data-test-id','web-video-player');body.querySelector('[role=button]').append(player);p.d.body.replaceChildren(body);
      await press(p);assert.equal(p.sent[0].action,'PINTEREST_INLINE_SAVE');
      assert.equal(p.assembled[0]?.options.pageUrl,pinUrl);
      const drag=body.querySelector('[data-pin-drag-id]');drag.setAttribute('data-pin-drag-id','123456789');
      assert.equal(p.w.MediaLatchPinterest.snapshot(player,pinUrl),null,'another pin id is rejected');
      drag.setAttribute('data-pin-drag-id',pinId);p.d.body.append(drag);
      assert.equal(p.w.MediaLatchPinterest.snapshot(player,pinUrl),null,'a detached story marker does not identify a closeup');
    }finally{p.close();}
  });
  await test('Pinterest same-owner attribution permits the selected video, but foreign layers do not',async()=>{
    const p=pinterest('video');try{
      const overlay=p.d.createElement('div');overlay.setAttribute('data-test-id','music-attribution');p.media().parentElement.appendChild(overlay);
      let foreign=false;const blocker=p.d.createElement('div');p.d.body.appendChild(blocker);
      p.d.elementsFromPoint=()=>foreign?[blocker,overlay,p.media()]:[overlay,p.media()];
      p.d.elementFromPoint=()=>foreign?blocker:overlay;
      await p.hover();assert(p.d.querySelector('[data-image-saver-inline=pinterest]'));
      const event=new p.w.MouseEvent('contextmenu',{bubbles:true,button:2,clientX:200,clientY:200});event.testTrusted=true;overlay.dispatchEvent(event);
      const capture=p.w.__imageSaverContextTarget;assert.equal(capture.media.ref.deref(),p.media());assert(capture.media.check());
      p.w.history.pushState({},'','/');overlay.dispatchEvent(event);
      await p.s.onContextMenuClicked({menuItemId:'save-image-item',pageUrl:p.w.location.href,frameId:0},{id:1,url:p.w.location.href});
      assert(p.fetched.includes(pinUrl));assert.equal(p.assembled.length,1);p.fetched.length=0;
      const extra=p.d.createElement('video');p.media().parentElement.appendChild(extra);overlay.dispatchEvent(event);
      assert(!p.w.__imageSaverContextTarget.media);extra.remove();overlay.dispatchEvent(event);
      const selected=p.w.__imageSaverContextTarget;
      const button=p.shadow().querySelector('button');foreign=true;assert(!selected.media.check());
      const click=new p.w.MouseEvent('click',{bubbles:true,cancelable:true});click.testTrusted=true;button.dispatchEvent(click);await sleep(220);assert.deepEqual(p.fetched,[]);
    }finally{p.close();}
  });
  await test('Pinterest uses only a free preview corner and does not reveal a pin from scroll alone',async()=>{
    const p=pinterest();try{
      const rect=(left,top,width,height)=>({left,top,width,height,right:left+width,bottom:top+height});
      const el=p.media(),card=el.closest('[data-test-pin-id]');
      el.getBoundingClientRect=()=>rect(100,100,245,245);
      for(const [x,y] of [[108,108],[265,108],[108,301],[265,301]]){
        const button=p.d.createElement('button');card.appendChild(button);
        button.checkVisibility=()=>true;
        button.getBoundingClientRect=()=>rect(x,y,72,36);
      }
      await p.hover();
      const ctl=p.w.__medialatchInline.pinterest;
      assert(!ctl.st.snap);
      card.querySelector('button').remove();
      await p.hover();
      assert(ctl.st.snap);
      const {left,top}=ctl.site.heldPlan(el,ctl.st.snap).lay;
      assert.deepEqual([left,top],[108,108]);
      ctl.hide(true);
      p.w.dispatchEvent(new p.w.Event('scroll'));await sleep(80);
      assert(!ctl.st.snap);
      await p.hover();assert(ctl.st.snap);
    }finally{p.close();}
  });
  await test('Pinterest moves the same toolbar when a late native button takes the last free corner',async()=>{
    const p=pinterest();try{
      const el=p.media(),card=el.closest('[data-test-pin-id]');
      const rect=(left,top,width,height)=>({left,top,width,height,right:left+width,bottom:top+height});
      const nativeButton=(left,top)=>{
        const button=p.d.createElement('button');
        button.checkVisibility=()=>true;
        button.getBoundingClientRect=()=>rect(left,top,72,36);
        card.append(button);
      };
      el.getBoundingClientRect=()=>rect(100,100,245,245);
      nativeButton(265,108);nativeButton(108,301);nativeButton(265,301);
      await p.hover();
      const ctl=p.w.__medialatchInline.pinterest,{host,snap}=ctl.st;
      assert(host?.isConnected && !host.inert);
      assert.equal(ctl.site.heldPlan(el,snap).lay.top,108);
      const position=()=>[host.style.top,host.style.transform].join('|');
      const before=position();
      nativeButton(108,108);
      for(let i=0;i<150 && (host.inert || position()===before);i++)await sleep(10);
      assert(host.isConnected && !host.inert && position()!==before,'late button must move the visible toolbar');
      assert.equal(ctl.st.host,host);
      assert.equal(ctl.st.snap,snap);
      const {top,bottom}=ctl.site.heldPlan(el,snap).lay;
      assert(top>=146 && bottom<=299,'the relocated toolbar fits between the native buttons');
      assert.equal(p.sent.length,0,'placement itself never starts acquisition');
    }finally{p.close();}
  });
  for(const kind of ['image','video'])await test('Pinterest '+kind+' inline and native menu use the proven pin and shared destination pipeline',async()=>{
    const p=pinterest(kind);try{await press(p);assert.equal(p.sent[0].action,'PINTEREST_INLINE_SAVE');assert(p.fetched.includes(pinUrl));
      if(kind==='image'){assert.deepEqual(p.exported,[pinImage]);}else{assert.equal(p.exported.length,0);assert.equal(p.assembled[0].options.provider,'pinterest');}
      p.fetched.length=0;p.exported.length=0;p.assembled.length=0;await p.save();assert(p.fetched.includes(pinUrl));assert.equal(kind==='image'?p.exported.length:p.assembled.length,1);
    }finally{p.close();}
  });
  for(const change of ['src','pin','route','removed'])await test('Pinterest refuses '+change+' after inline display without network',async()=>{
    const p=pinterest();try{await press(p,()=>{if(change==='src')p.media().src=pinImage.replace('aaaa','bbbb');if(change==='pin')p.media().closest('a').href='/pin/123456/';if(change==='route')p.w.history.pushState({},'','/pin/123456/');if(change==='removed')p.media().remove();});assert.deepEqual(p.fetched,[]);}finally{p.close();}
  });
  for(const answer of [undefined,{ok:false,reason:'STALE_OWNER'},{ok:true,media:{id:pinId,postUrl:pinUrl,kind:'video',src:42}}])await test('Pinterest missing/stale/invalid worker proof reports NO_MEDIA without network or destination capture',async()=>{
    const p=pinterest();try{
      let captured=0;p.s.captureInlineDestination=async()=>{captured++;return null;};p.s.chrome.tabs.sendMessage=async()=>answer;
      await p.s.handlePinterestInlineSave({action:'PINTEREST_INLINE_SAVE',token:'a'.repeat(32)},{id:p.s.chrome.runtime.id,tab:{id:1,active:true,url:pinUrl},frameId:0,documentId:'doc-scope',url:pinUrl});
      const rows=await p.s.feedbackTracker.list();assert.equal(rows.length,1);assert.equal(rows[0].state,'failed');assert.equal(rows[0].failure.code,'NO_MEDIA');assert.equal(captured,0);assert.deepEqual(p.fetched,[]);
    }finally{p.close();}
  });
  for(const reason of ['expired','document-lost'])await test('Pinterest native '+reason+' selection never falls back to a video cover',async()=>{
    const p=pinterest();try{p.capture();
      if(reason==='expired')p.w.__imageSaverContextTarget.at=Date.now()-30001;
      else{const call=p.s.chrome.scripting.executeScript;p.s.chrome.scripting.executeScript=async c=>{if(c.func.name==='readPinterestSelection')throw Error('No document');return call(c);};}
      await p.s.onContextMenuClicked({menuItemId:'save-image-item',srcUrl:pinImage,pageUrl:pinUrl,frameId:0,mediaType:'image'},{id:1,url:pinUrl});
      const rows=await p.s.feedbackTracker.list();assert.equal(rows.length,1);assert.equal(rows[0].failure.code,'NO_MEDIA');assert.deepEqual(p.fetched,[]);assert.deepEqual(p.exported,[]);
    }finally{p.close();}
  });
  for(const kind of ['image','video'])await test('Pinterest feed '+kind+' posting acquisition retains the selected pin source',async()=>{
    const p=pinterest(kind);try{p.w.history.pushState({},'','/');p.s.crypto=require('node:crypto').webcrypto;const records=[],dest={kind:'posting',draftId:'draft-fixture'};
      p.s.captureInlineDestination=async()=>dest;
      // Replace only the posting export; inspect the real posting-specific record at its handoff to managedDownload.
      p.s.managedDownload=async(_options,op,_mime,_max,_page,_directory,destination)=>{assert.equal(destination.kind,'posting');records.push(vm.runInContext('postingFeedback',p.s).get(op));return dest.draftId;};
      if(kind==='video'){
        const fetch=p.s.fetch,url='https://v1.pinimg.com/videos/mc/aa/aa/aa/'+('a'.repeat(32))+'.mp4';
        p.s.fetch=async(raw,o={})=>{
          if(String(raw)===pinUrl){p.fetched.push(pinUrl);return new Response('<script type="application/json">'+JSON.stringify({entityId:pinId,videos:{video_list:{v:{url}}}})+'</script>',{headers:{'content-type':'text/html'}});}
          if(String(raw)===url)return new Response(o.method==='HEAD'?null:Buffer.from('0000001c6674797069736f6d0000020069736f6d69736f326d703431','hex'),{headers:{'content-type':'video/mp4','content-length':'28'}});
          return fetch(raw,o);
        };
      }
      await press(p);assert.equal(records.length,1);assert.equal(records[0].postUrl,pinUrl,'posting export receives selected pin, never empty/feed URL');assert.equal(p.exported.length,0,'posting does not use local export');
    }finally{p.close();}
  });
  await test('stacked 2x2 and 2x1 inline docks keep edge-to-edge dividers, corner clipping, balanced cell glyphs and companion post geometry',async()=>{
    const p=build({url:'https://imgur.com/a/fixture',html:'<article class="gallery"><a href="https://cdn.example/a.png"><img id="media" src="https://cdn.example/a.png"></a><a href="https://cdn.example/b.png"><img id="second" src="https://cdn.example/b.png"></a></article>'});
    try{
      p.w.eval(code('lib/share_links.js'));p.w.eval(code('content/content_copy_kit.js'));p.inject();
      p.d.querySelector('#second').getBoundingClientRect=()=>({left:600,top:100,right:1000,bottom:400,width:400,height:300});
      p.cloud(['google_drive'],true);
      await p.hover();
      const ctl=p.w.__medialatchInline.generic,host=ctl.st.host,root=p.shadowOf(host);
      ctl.render(2,true,true);
      const css=[...root.querySelectorAll('style')].map(s=>s.textContent).join('\n');
      assert(/\.dock\{[^}]*isolation:isolate[^}]*overflow:hidden[^}]*border-radius:10px/.test(css),'dock clips cell hover fills cleanly to its 10px capsule');
      assert(/\.dock::after\{[^}]*z-index:2/.test(css),'dock perimeter border renders above cell backgrounds');
      assert(/\.group>button\+button\{border-left:1px solid/.test(css),'both local and cloud rows render a matching 1px vertical divider');
      assert(/\.sep\{[^}]*margin:0/.test(css)&&/\.dock\[data-layout="stack"\] \.sep\{width:100%;height:1px\}/.test(css)&&!/left:4px;right:4px/.test(css),'stack horizontal divider spans 100% edge-to-edge with 0px side gaps');
      assert(/:where\(\.dock\[data-layout="stack"\]\[data-cloud="true"\]\)\+\.post\{height:100%;border-radius:10px\}/.test(css),'companion post button aligns flush with 2-row stacked cloud docks');
      assert(/\.controls \.dock\[data-layout="stack"\]\[data-cloud="true"\] button>svg\{width:15px;height:15px\}/.test(css),'stacked 2x2 icons scale down cleanly instead of crowding internal dividers');
      const hint=root.querySelector('.ml-inline-tip');
      assert(hint && hint.parentElement===root.querySelector('.controls') && !hint.closest('.dock'),'the HUD is outside the clip and inside the shared controls');
      assert([...root.querySelectorAll('button')].every(button=>!button.hasAttribute('title')),'native titles cannot compete with the shared HUD');
      ctl.render(1,false,true);
      assert.equal(root.querySelector('.dock').getAttribute('data-layout'),'stack','single-item stacked mode preserves stack layout for 2x1 cloud docks');
    }finally{p.close();}
  });
  console.log(passed+' inline-scope/context-menu checks passed; simulated layout/input/network/export only');
})().catch(e=>{console.error(e);process.exitCode=1;});
