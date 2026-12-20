'use strict';
// Destination propagation uses the production router/runners. Existing provider suites own descriptor/proof validation.
const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict');
const {createTestEnv}=require('./test_context_target_avatar');
const code=p=>fs.readFileSync(require('node:path').join(__dirname,'..',p),'utf8');
const source=code('background.js');
require('../lib/cloud_destination');
const helpers=source.slice(source.indexOf('const inlineDestinations ='),source.indexOf('function inlineCloudPage('));
const pinned={kind:'cloud',provider:'google_drive',account:'private-account',issuer:'private-issuer',root:'MediaLatch'};
let captures=0;
const authority={MediaLatchCloud,chrome:{storage:{local:{get:async defaults=>defaults}}},cloudAccounts:{capture:async target=>{captures++;return {...pinned,provider:target};}}};
vm.runInNewContext(helpers+';this.capture=captureInlineDestination;',authority);
const urls={X:'https://x.com/author/status/123456',PIXIV:'https://www.pixiv.net/en/artworks/123456',VK:'https://vk.ru/wall-1_2',REDDIT:'https://www.reddit.com/r/test/comments/abc/post/',REDGIFS:'https://www.redgifs.com/watch/clipbravo',ESHUUSHUU:'https://e-shuushuu.net/images/123456',TIKTOK:'https://www.tiktok.com/@author/video/12345678',INSTAGRAM:'https://www.instagram.com/reel/AbCdE123/'};
const routes=[['X','X_INLINE_SAVE'],['X','X_INLINE_SAVE_ALL'],['PIXIV','PIXIV_INLINE_SAVE'],['PIXIV','PIXIV_INLINE_SAVE_ALL'],['VK','VK_INLINE_SAVE'],['VK','VK_INLINE_SAVE_ALL'],['REDDIT','REDDIT_INLINE_SAVE'],['REDDIT','REDDIT_INLINE_SAVE_ALL'],['REDGIFS','REDGIFS_INLINE_SAVE'],['ESHUUSHUU','ESHUUSHUU_INLINE_SAVE'],['TIKTOK','TIKTOK_INLINE_SAVE'],['INSTAGRAM','INSTAGRAM_INLINE_SAVE']];
(async()=>{
  // Coarse page capabilities reflect the selected mode; account connection alone must not reveal Cloud controls.
  let status={backend:'local',providers:[{id:'google_drive',state:'connected'},{id:'yandex_disk',state:'connected'}]};
  let vk={state:'disconnected',channels:[]};
  const caps={MediaLatchCloud,chrome:authority.chrome,cloudAccounts:{status:async()=>status},vkAccounts:{status:async()=>vk}};
  vm.runInNewContext(source.slice(source.indexOf('const inlineCloudEpoch='),source.indexOf('async function pushInlineCloudCapabilities()'))+';this.read=inlineCloudCapabilities;',caps);
  assert.deepEqual(Array.from((await caps.read()).providers),[],'local mode hides Cloud even with two connected accounts');
  status.backend='google_drive';const cloudCaps=await caps.read();assert.deepEqual(Array.from(cloudCaps.providers),['google_drive','yandex_disk']);
  status.backend='local';const localCaps=await caps.read();assert.equal(localCaps.epoch,cloudCaps.epoch);assert(localCaps.revision>cloudCaps.revision);assert.deepEqual(Array.from(localCaps.providers),[],'switching to PC publishes a newer empty capability state');
  status.backend='yandex_disk';status.providers[0].state='disconnected';assert.deepEqual(Array.from((await caps.read()).providers),['yandex_disk']);
  status.backend=undefined;assert.deepEqual(Array.from((await caps.read()).providers),[],'an unreadable or absent mode fails closed');
  vk={state:'connected',channels:[{id:'vk:-42'}]};
  assert.equal((await caps.read()).posting,true,'VK-only users can prepare a post on a supported page');
  console.log('PASS selected mode gates all inline Cloud capabilities; both local and cloud transitions advance revision');
  assert.equal(await authority.capture({}),null);
  assert.equal(await authority.capture({saveTarget:'local',destination:pinned,account:'forged'}),null);
  for(const saveTarget of ['cloud',{},null,3])await assert.rejects(authority.capture({saveTarget}),/CLOUD_INVALID_DESTINATION/);
  {
    const drafts=[];
    const draftAuthority={
      chrome:{storage:{local:{get:async defaults=>({...defaults,postingCopySourceText:false})}}},
      posts:{begin:async values=>{drafts.push(values);return {id:'post-1'};}},
      openPostingEditor:async()=>{},
      logInlinePosting:()=>{},
    };
    vm.runInNewContext(code('worker/posting_overlay.js')+helpers+';this.capture=captureInlineDestination;',draftAuthority);
    await draftAuthority.capture({saveTarget:'draft',postText:'stale caption',postCount:1,postSource:urls.X,postManager:true});
    assert.equal(drafts[0].text,undefined,'the inline route does not assign a visible caption');
    assert.equal(drafts[0].originalText,'stale caption','the runtime applies the effective copy setting to source text');
    assert.equal(drafts[0].source,urls.X);
    assert.equal(drafts[0].count,1);
  }
  const env=createTestEnv(),s=env.bgSandbox,c=env.bgContext;
  s.console.info=()=>{};s.__capture=authority.capture;s.__infos=[];s.__proof=null;
  vm.runInContext(`
    captureInlineDestination=__capture;
    onContextMenuClicked=async(info)=>__infos.push({route:inlineRoutes.get(info),destination:inlineDestinations.get(info),info});
    inlineAsk=async(_tab,_sender,question)=>question.action==='REDGIFS_INLINE_PROOF'?{ok:true,capture:'owned-player-fixture'}:__proof;
    sanitizeXInlineMedia=raw=>raw;sanitizePixivInline=raw=>raw;sanitizeVkInline=raw=>raw;sanitizeRedditInlineMedia=raw=>raw;
    xAccountInDocument=async()=>null;
    batchOpen=async()=>null;batchClose=async()=>{};batchStopped=async()=>false;batchSettle=async()=>{};
  `,c);
  // Route selection and all sender admissions remain real. Only the descriptor fields already covered by site suites are supplied here.
  for(const [site,action] of routes)for(const target of [undefined,'local','google_drive','yandex_disk','mega','telegram']){
    const url=urls[site],sender={id:s.chrome.runtime.id,tab:{id:1,active:true,url},frameId:0,documentId:'cloud-inline-document',url};
    s.__proof={ok:true,count:2,ownerId:site==='VK'?'-1_2':site==='REDDIT'?'t3_abc':'123456',sig:'a'.repeat(8),media:{kind:'image',type:'image',url:'https://cdn.example/a.jpg',id:'123456',src:'https://cdn.e-shuushuu.net/fullsize/2026-10-21-123456.jpg',postUrl:'https://e-shuushuu.net/images/123456',index:0,count:2,item:'12345678',stream:'blob:'+new URL(url).origin+'/owned'}};
    const item=site==='INSTAGRAM'?'AbCdE123':'12345678';s.__proof.media.item=item;
    const before=s.__infos.length,was=captures;
    s.__message={action,token:'a'.repeat(32),player:'a'.repeat(16),item,...target===undefined?{}:{saveTarget:target},account:'forged',destination:{...pinned,account:'forged'}};s.__sender=sender;
    if(target==='telegram'){
      await assert.rejects(vm.runInContext('INLINE_ROUTES[__message.action][1](__message,__sender)',c),/CLOUD_INVALID_DESTINATION/);
      assert.equal(s.__infos.length,before);assert.equal(captures,was);continue;
    }
    await vm.runInContext('INLINE_ROUTES[__message.action][1](__message,__sender)',c);
    const infos=s.__infos.slice(before);assert(infos.length>0,action+' admitted '+target);
    for(const info of infos){
      if(target===undefined || target==='local')assert.equal(info.destination,null,action+' must ignore a global cloud choice');
      else {assert.equal(info.destination.provider,target,action);assert.equal(info.destination.account,'private-account');}
    }
    assert.equal(captures-was,target===undefined || target==='local'?0:1,action+' captures once per admitted batch');
  }
  console.log('PASS 12 inline routes: local default, explicit cloud, private authority, one capture per batch');
  {
    const states=new Map(),privateStatus={MediaLatchCloud,crypto:require('node:crypto').webcrypto,TextEncoder,chrome:authority.chrome,downloadManager:{inlineStatus:async key=>states.get(key)}};
    vm.runInNewContext(helpers+';this.prepare=prepareInlineFeedback;this.status=inlineFeedbackStatus;',privateStatus);
    const media={item:'12345678',stream:'blob:https://www.tiktok.com/owned'},token='b'.repeat(32),message={saveTarget:'google_drive',token,inlineStatusOnly:true};
    const cloud=await privateStatus.prepare('tiktok.inline:save',media,message,1,pinned),same=await privateStatus.prepare('tiktok.inline:save',media,{...message,account:'forged'},1,pinned);
    assert.equal(cloud.key,same.key);states.set(cloud.key,{state:'saved',saved:1,total:1});assert.equal((await privateStatus.status(same)).state,'saved');
    assert.equal(cloud.key,'ad8a653becf03d1121a915c1262de1a385fb341330a4044ab32f48a4ccda343e','persisted cloud identity stays byte-compatible across refactoring');
    const local=await privateStatus.prepare('tiktok.inline:save',media,{...message,saveTarget:'local'});
    assert.equal(local.key,'5554a4bcf97e4ff5006bcfa0f752c43d9b43a7bc190a73acec935341b2299c9e','persisted local identity stays byte-compatible across refactoring');
    for(const destination of [{...pinned,account:'other-account'},{...pinned,issuer:'other-issuer'},{...pinned,provider:'yandex_disk',root:'app:/'}]){
      const request=await privateStatus.prepare('tiktok.inline:save',media,{...message,saveTarget:destination.provider},1,destination);assert.notEqual(request.key,cloud.key);assert.equal((await privateStatus.status(request)).state,'unknown');
    }
    assert.notEqual(local.key,cloud.key);assert.equal((await privateStatus.status(local)).state,'unknown');
    assert.equal(await privateStatus.prepare('tiktok.inline:save',media,message,1,{kind:'refused',code:'CLOUD_NOT_CONNECTED'}),null);
    assert.equal(await privateStatus.prepare('tiktok.inline:save',media,message,1,{...pinned,root:'forged'}),null);
    assert(!JSON.stringify(await privateStatus.status(cloud)).includes('private-'),'only coarse status crosses the content boundary');
    for(const root of ['-1001234567890','-1001234567891']){const destination={...pinned,provider:'telegram',root};const request=await privateStatus.prepare('instagram.inline:save',media,{...message,saveTarget:'telegram'},1,destination);assert.notEqual(request.key,cloud.key);states.set(request.key,{state:'saved',saved:1,total:1});}
    const before=s.__infos.length,was=captures;s.__message={action:'TIKTOK_INLINE_SAVE',token,item:'12345678',saveTarget:'google_drive',inlineStatusOnly:true};s.__sender={id:s.chrome.runtime.id,tab:{id:1,active:true,url:urls.TIKTOK},frameId:0,documentId:'cloud-inline-document',url:urls.TIKTOK};s.__proof={ok:true,media};
    const reply=await vm.runInContext('handleTiktokInlineSave(__message,__sender)',c);assert.equal(reply.inlineStatus.state,'unknown');assert.equal(s.__infos.length,before,'cloud status probe does not admit a save');assert.equal(captures-was,1,'probe resolves the private destination once without publishing');
    console.log('PASS cloud inline feedback: destination/account/issuer isolation, coarse replies and read-only admitted probes');
  }
  // The VK browser-menu runner and ordinary menu items carry no inline authority; a forged public field cannot add it.
  s.__infos.length=0;s.__sender={id:s.chrome.runtime.id,frameId:0,url:urls.VK};
  await vm.runInContext(`vkInlineRun({id:1},__sender,{kind:'image',url:'https://cdn.example/menu.jpg'},'cid')`,c);
  assert.equal(s.__infos[0].destination,undefined);
  console.log('PASS VK menu reuse preserves global destination');
  // Derived Pixiv page infos must carry the same private destination, not consult a changed global setting.
  s.__infos.length=0;s.__parent={frameId:0};s.__pin=pinned;
  vm.runInContext('inlineDestinations.set(__parent,__pin);PAWCHIVE_POST_MEDIA_PACE_MS=0;',c);
  await vm.runInContext(`savePixivPostMedia({postUrl:'https://www.pixiv.net/artworks/123',items:['https://i.pximg.net/a.png','https://i.pximg.net/b.png']},__parent,{id:1})`,c);
  assert.equal(s.__infos.length,2);for(const info of s.__infos)assert.strictEqual(info.destination,pinned);
  console.log('PASS Pixiv synthesized page infos preserve the admitted destination');
  // Capture null keeps the chosen local directory even while a global cloud is disconnected.
  const policy={chrome:{storage:{local:{get:async defaults=>({...defaults,saveBackend:'google_drive',saveDirectoryId:'chosen-folder'})}}},MediaLatchSites:{AUTHOR_SERVICES:[]},FolderPath:{normalizeTypeOverrides:v=>v,normalizeNameServices:v=>v,normalizeNameDateSource:v=>v},cloudAccounts:{capture:async()=>{throw Error('global destination must not be consulted');}},feedbackTracker:null};
  vm.runInNewContext(code('worker/download_paths.js').split('function resolveAuthorSegment')[0]+';this.read=getSavingSettings;',policy);
  const settings=await policy.read(null,null);assert.equal(settings.saveDestination,null);assert.equal(settings.saveDirectoryId,'chosen-folder');
  console.log('PASS explicit local directory survives a disconnected global cloud');
  // Common Cloud control: late capability responses, direct single-account action, gallery menu, keyboard and fullscreen.
  const {createRequire}=require('node:module');
  const {JSDOM}=createRequire(require('node:path').resolve(__dirname,'../ui/package.json'))('jsdom');
  const dom=new JSDOM('<div style="position:relative"><button id="save">Save</button></div>',{url:urls.PIXIV,runScripts:'outside-only',pretendToBeVisual:true}),w=dom.window;
  let initial,listener;const choices=[],sent=[],languageListeners=[];
  w.chrome={runtime:{id:'extension',sendMessage:m=>{sent.push(m);return new Promise(r=>{initial=r;});},onMessage:{addListener:fn=>{listener=fn;}}}};
  w.chrome.storage={local:{get:async defaults=>defaults},onChanged:{addListener:fn=>languageListeners.push(fn)}};
  w.eval(code('lib/i18n.js'));
  // jsdom cannot create trusted input; site suites and native tests exercise the admission separately.
  const add=w.EventTarget.prototype.addEventListener;
  w.EventTarget.prototype.addEventListener=function(type,fn,options){return add.call(this,type,e=>fn(new Proxy(e,{get:(t,k)=>k==='isTrusted'?true:typeof t[k]==='function'?t[k].bind(t):t[k]})),options);};
  w.eval(code('lib/share_links.js'));w.eval(code('content/content_copy_kit.js'));
  const anchor=w.document.querySelector('#save');let gallery=false;
  const ctl=w.MediaLatchCopyKit.cloudSave(anchor,{save:(target,scope)=>choices.push([target,scope]),all:()=>gallery});
  const push=(providers,revision,epoch='worker')=>listener({action:'INLINE_CLOUD_CHANGED',providers,revision,epoch},{id:'extension'});
  const click=el=>el.dispatchEvent(new w.MouseEvent('click',{bubbles:true}));
  const tick=()=>new Promise(r=>setImmediate(r));
  assert.equal(ctl.button.hidden,true);assert.equal(anchor.isConnected,true);
  push(['google_drive'],2);initial({success:true,providers:[],revision:1,epoch:'worker'});await tick();
  assert.equal(ctl.button.hidden,false,'late initial state cannot hide a connected cloud');click(ctl.button);
  assert(ctl.button.title.includes('Google Drive') && ctl.button.getAttribute('aria-label').includes('Google Drive'),'tooltip and accessible label name the connected destination');
  assert.equal(ctl.button.style.borderRadius,'8px');
  for(const uiMotion of ['reduced','full']){
    for(const onChanged of languageListeners)onChanged({uiMotion:{newValue:uiMotion}},'local');
    assert.equal(ctl.button.dataset.motion,uiMotion,'Cloud motion reflects extension preferences');
  }
  const cloudCss=w.document.querySelector('[data-medialatch-cloud-style]').textContent;
  assert(cloudCss.includes('[data-medialatch-cloud][data-motion="full"]{transition:'),'Cloud transitions are gated by the effective motion mode');
  assert(!/translate|scale\(|e8caff|55,36,72/.test(cloudCss) && cloudCss.includes('[data-medialatch-cloud]:focus-visible{outline:2px solid') && !/transition:[^;}]*(transform|width|height|left|top)/.test(cloudCss),'INLINE159: Cloud hover is a neutral colour change with a visible keyboard ring: no purple, icon translation or scale');
  assert.deepEqual(choices,[['google_drive','this']]);
  const allAnchor=w.document.createElement('button');anchor.parentNode.appendChild(allAnchor);let enabled=true;
  const directAll=w.MediaLatchCopyKit.cloudSave(allAnchor,{flow:true,scope:'all',available:()=>enabled,save:(target,scope)=>choices.push([target,scope])});
  assert.equal(directAll.button.style.position,'relative');assert.equal(directAll.button.style.left,'auto');
  click(directAll.button);assert.deepEqual(choices.pop(),['google_drive','all']);assert.equal(w.document.querySelector('[role=menu]'),null,'one connected provider directly saves all');
  assert(directAll.button.title.includes('all media'));
  enabled=false;directAll.refresh();click(directAll.button);assert.equal(choices.length,1,'hidden whole-post control cannot save a single item');
  enabled=true;directAll.refresh();
  // A dock group owns its glyph, hover and localized HUD.
  const group=w.document.createElement('div');anchor.parentNode.appendChild(group);const dockAnchor=w.document.createElement('button');anchor.parentNode.appendChild(dockAnchor);
  let dockCount=4;
  const docked=w.MediaLatchCopyKit.cloudSave(dockAnchor,{flow:true,into:group,iconless:true,scope:'all',count:()=>dockCount,save:(target,scope)=>choices.push([target,scope])});
  assert.strictEqual(docked.button.parentNode,group);assert.equal(docked.button.querySelector('svg'),null,'count-only Cloud button has no icon');assert.equal(docked.button.style.cssText.includes('all:initial')||docked.button.style.cssText.includes('all: initial'),false);
  assert.equal(docked.button.getAttribute('data-tip'),'Google Drive');
  assert.equal(docked.button.getAttribute('data-tip-detail'),'All 4');
  assert(!docked.button.hasAttribute('title') && docked.button.getAttribute('aria-label').includes('4'),'the docked action supplies a HUD label and an accessible name');
  dockCount=12;docked.refresh();assert.equal(docked.button.getAttribute('data-tip-detail'),'All 12','recycled album count refreshes the translated HUD');
  click(docked.button);assert.deepEqual(choices.pop(),['google_drive','all'],'the docked batch button saves ALL to the single connected provider');docked.destroy();group.remove();dockAnchor.remove();
  gallery=true;ctl.refresh();click(ctl.button);
  let menu=w.document.querySelector('[role=menu]');assert.equal(menu.children.length,2);assert.equal(choices.length,1,'opening a menu mints no save');
  click(menu.children[1]);assert.deepEqual(choices.at(-1),['google_drive','all']);assert.equal(w.document.querySelector('[role=menu]'),null);
  push(['google_drive','yandex_disk'],3);gallery=false;click(ctl.button);menu=w.document.querySelector('[role=menu]');assert.equal(menu.children.length,2);
  menu.firstElementChild.dispatchEvent(new w.KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true}));assert.equal(w.document.querySelector('[role=menu]'),null);assert.equal(w.document.activeElement,ctl.button);
  click(ctl.button);w.dispatchEvent(new w.Event('scroll'));assert.equal(w.document.querySelector('[role=menu]'),null);
  click(directAll.button);menu=w.document.querySelector('[role=menu]');assert.equal(menu.children.length,2,'whole-post control offers providers only');click(menu.children[1]);assert.deepEqual(choices.pop(),['yandex_disk','all']);
  Object.defineProperty(w.document,'fullscreenElement',{configurable:true,value:anchor});click(ctl.button);assert.equal(choices.length,2);
  Object.defineProperty(w.document,'fullscreenElement',{configurable:true,value:null});
  push(['yandex_disk'],4);
  assert(ctl.button.title.includes('Yandex Disk'));
  for(const fn of languageListeners)fn({[w.ImageSaverI18n.PREF_KEY]:{newValue:'ru'}},'local');
  assert(ctl.button.title.includes('Яндекс Диск') && ctl.button.getAttribute('aria-label').includes('Яндекс Диск'),'provider tooltip follows Russian without reconnecting');
  for(const fn of languageListeners)fn({[w.ImageSaverI18n.PREF_KEY]:{newValue:'en'}},'local');
  assert(ctl.button.title.includes('Yandex Disk') && ctl.button.getAttribute('aria-label').includes('Yandex Disk'),'provider tooltip follows English without reconnecting');
  push([],5);assert(ctl.button.hidden && directAll.button.hidden && anchor.isConnected,'local mode hides both Cloud scopes and retains the local control');click(ctl.button);assert.equal(w.document.querySelector('[role=menu]'),null,'a stale Cloud click after switching to PC has no provider');
  push(['google_drive'],6);assert(!ctl.button.hidden && !directAll.button.hidden,'selecting cloud restores both Cloud scopes without remounting local');
  push([],1,'restarted-worker');assert.equal(ctl.button.hidden,true,'worker restarts may reset revision');
  assert.equal(sent.length,1,'one lazy initial request, no capability polling');
  {
    listener({action:'INLINE_CLOUD_CHANGED',providers:['google_drive'],inlineFeedback:true,revision:2,epoch:'restarted-worker'},{id:'extension'});
    const control=w.document.createElement('button');control.innerHTML='<span class="save-glyph"></span>';anchor.parentNode.append(control);
    const frozen={item:'12345678',stream:'blob:'+w.location.origin+'/owned',href:w.location.href,ref:new WeakRef(control),card:new WeakRef(control.parentNode)},store=new Map(),queries=[];let live=frozen;
    w.chrome.runtime.sendMessage=m=>{queries.push(m);return Promise.resolve({received:true,inlineStatus:{state:'saved',saved:1,total:1}});};
    const feedback=w.MediaLatchCopyKit.saveFeedback(control,{freeze:()=>live,store,action:'TIKTOK_INLINE_SAVE',glyph:'.save-glyph'}),settle=async()=>{for(let i=0;i<5;i++)await Promise.resolve();};
    feedback.track(frozen,Promise.resolve({received:true,inlineStatus:{state:'saved',saved:1,total:1}}),'google_drive');await settle();assert.equal(control.dataset.medialatchSaveState,'saved');
    control.dispatchEvent(new w.Event('pointerleave'));control.dispatchEvent(new w.Event('pointerenter'));await settle();assert.equal(queries.at(-1).saveTarget,'google_drive');assert.equal(queries.at(-1).inlineStatusOnly,true);assert.equal(store.size,0,'cloud status proofs are released');
    feedback.track(frozen,Promise.resolve({received:false}),'google_drive');await settle();assert.equal(control.dataset.medialatchSaveState,'failed');
    feedback.track(frozen,Promise.resolve({received:true,inlineStatus:{state:'unknown'}}),'local');await settle();control.dispatchEvent(new w.Event('pointerenter'));await settle();assert.equal(queries.at(-1).saveTarget,'local','explicit local save replaces the prior cloud target');
    let release;feedback.track(frozen,new Promise(r=>release=r),'google_drive');live={...frozen,item:'other-item'};release({received:true,inlineStatus:{state:'saved',saved:1,total:1}});await settle();assert.equal(control.dataset.medialatchSaveState,undefined,'a recycled card never inherits a late cloud success');
    control.dispatchEvent(new w.Event('pointerleave'));control.remove();
  }
  ctl.destroy();directAll.destroy();assert.equal(ctl.button.isConnected,false);w.close();
  console.log('PASS shared cloud controls: capabilities, direct action, selected/all, keyboard, scroll, fullscreen, teardown');
  for(const site of ['tiktok','instagram']){
    const p=require('./test_'+site+'_controls').page({worker:false});
    try{
      await p.scan();
      for(const fn of p.content)fn({action:'INLINE_CLOUD_CHANGED',providers:['google_drive','yandex_disk'],revision:1,epoch:'cloud-native-wrappers'},{id:p.s.chrome.runtime.id},()=>{});
      const primary=p.save(0),button=primary.querySelector('[data-medialatch-cloud]');assert(button && !button.hidden);
      assert.equal(button.style.width,'32px');assert.equal(button.style.height,'32px');assert.equal(button.hasAttribute('data-cloud-inside'),true,site+' Cloud matches the compact Save tile beside it');
      p.press(button);let menu=p.d.querySelector('[role=menu]');assert(menu,site+' Cloud pointer opens menu');assert.equal(p.sent.length,0,site+' wrapper capture must not invoke local Save');
      const option=menu.querySelector('[role=menuitem]');p.press(option,{key:'Enter'});
      assert.equal(p.sent.length,0,site+' menu Enter does not bubble to local Save');
      p.press(option);assert.equal(p.sent.length,1);assert.equal(p.sent[0].saveTarget,'google_drive');
      p.press(button);menu=p.d.querySelector('[role=menu]');const second=menu.querySelectorAll('[role=menuitem]')[1];p.press(second,{key:' '});assert.equal(p.sent.length,1,site+' menu Space does not bubble');
      p.press(second);assert.equal(p.sent.length,2);assert.equal(p.sent[1].saveTarget,'yandex_disk');
      for(const fn of p.content)fn({action:'INLINE_CLOUD_CHANGED',providers:[],posting:true,revision:2,epoch:'cloud-native-wrappers'},{id:p.s.chrome.runtime.id},()=>{});
      const selected=p.d.querySelector(site==='tiktok'?'#one-column-item-0':'#card-0');
      const adjacent=p.d.querySelector(site==='tiktok'?'#one-column-item-1':'#card-1');
      const caption=p.d.createElement(site==='tiktok'?'span':'h1');caption.setAttribute('data-e2e','video-desc');caption.textContent='selected caption';selected.append(caption);
      const other=p.d.createElement(site==='tiktok'?'span':'h1');other.setAttribute('data-e2e','video-desc');other.textContent='adjacent caption';adjacent.append(other);
      const post=primary.querySelector('[data-medialatch-post]');assert(post&&!post.hidden,site+' native rail offers a draft independently of the local/cloud download preference');
      p.press(post);assert.equal(p.sent.length,3);assert.equal(p.sent[2].saveTarget,'draft');assert.equal(p.sent[2].postCount,1);assert.equal(p.sent[2].postSource,p.w.location.href);assert.equal(p.sent[2].postText,'selected caption',site+' uses only a proven site-specific caption');assert.equal(p.exported.length,0);
      for(const fn of p.content)fn({action:'INLINE_CLOUD_CHANGED',providers:[],posting:true,copyPostText:false,revision:3,epoch:'cloud-native-wrappers'},{id:p.s.chrome.runtime.id},()=>{});
      await new Promise(resolve=>p.w.setTimeout(resolve,1550));
      p.press(post);assert.equal(p.sent.length,4);assert.equal(p.sent[3].saveTarget,'draft');assert(!('postText' in p.sent[3]),site+' skips the caption when source text is disabled');
    }finally{p.close();}
  }
  console.log('PASS production TikTok/Instagram nested Cloud pointer and Enter/Space route only the chosen cloud');
})().catch(e=>{console.error(e);process.exitCode=1;});
