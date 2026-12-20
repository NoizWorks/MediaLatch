const fs = require('fs'), vm = require('vm'), assert = require('assert/strict'), {webcrypto} = require('crypto');
const code = fs.readFileSync('worker/media_search.js','utf8'), bridgeCode = fs.readFileSync('content/content_media_search.js','utf8');
const detachedTimers = new Map();
let timerId = 0;
const timers = {setTimeout(fn,delay){assert.equal(delay,300000);detachedTimers.set(++timerId,fn);return timerId;},clearTimeout(id){detachedTimers.delete(id);}};

// Exercise the production gesture record with a selected image under an overlay and the real search bridge.
async function testContextSnapshot() {
 const targetCode=fs.readFileSync('content/content_context_target.js','utf8');
 const pinterestCode=fs.readFileSync('lib/pinterest.js','utf8'), pinId='907475393683754727';
 function node(tag,parent=null,src='') {
  const el={nodeType:1,tagName:tag,parentElement:parent,isConnected:true,currentSrc:src,src,href:'',naturalWidth:200,naturalHeight:100};
  el.getAttribute=()=>null;el.hasAttribute=()=>false;el.closest=()=>null;el.matches=()=>false;
  el.contains=x=>{for(let p=x;p;p=p.parentElement)if(p===el)return true;return false};
  el.getBoundingClientRect=()=>({left:0,top:0,right:100,bottom:100,width:100,height:100});
  el.getRootNode=()=>null;el.querySelector=()=>null;el.querySelectorAll=()=>[];return el;
 }
 function fixture(declaredPin = '', shadow = false) {
  const scope=node('DIV'), media=node('IMG',scope,declaredPin?'https://i.pinimg.com/originals/aa/aa/aa/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa.jpg':'https://cdn.test/selected.jpg');
  const target=(declaredPin || shadow) ? media : node('DIV',scope);
  let stack=target===media?[media,scope]:[target,media,scope], bridge, cap, callbacks={}, covered=false;
  const host=node('DIV');
  const root={nodeType:11,host,elementsFromPoint:()=>stack,elementFromPoint:()=>target};
  if(shadow){host.shadowRoot=root;scope.getRootNode=()=>root;media.getRootNode=()=>root;}
  const doc={hidden:false,elementsFromPoint:()=>stack,elementFromPoint:()=>covered?node('DIV'):shadow?host:target,querySelectorAll:()=>[media],querySelector:()=>null,
   createElement:()=>({getContext:()=>({drawImage(){}}),toDataURL:()=> 'data:image/webp;base64,YQ=='})};
  const chrome={runtime:{id:'own',getURL:p=>ext+p,sendMessage:async()=>({success:true}),onMessage:{addListener:f=>{bridge=f}}}};
  const world={document:doc,location:{href:declaredPin?`https://www.pinterest.com/pin/${pinId}/`:origin},chrome,crypto:webcrypto,URL,Date,WeakRef,...timers,
   window:{addEventListener:(type,fn)=>{callbacks[type]=fn},getComputedStyle:()=>({backgroundImage:'none'})}};
  vm.createContext(world);vm.runInContext(targetCode,world);
  if(declaredPin){
   vm.runInContext(pinterestCode,world);
   media.complete=true;
   media.closest=selector=>[world.MediaLatchPinterest.PIN_CARD,world.MediaLatchPinterest.CLOSEUP_MEDIA].includes(selector)?scope:null;
   scope.querySelectorAll=selector=>selector==='img,video'?[media]:[];
   scope.getAttribute=name=>name==='data-test-pin-id'?declaredPin:null;
  }
  callbacks.contextmenu({isTrusted:true,type:'contextmenu',clientX:50,clientY:50,target,composedPath:()=>[target]});
  cap=world.__imageSaverContextTarget;cap.proof='proof';vm.runInContext(bridgeCode,world);
  const token=webcrypto.randomUUID();
  const ask=action=>new Promise(resolve=>bridge({action,token,proof:'proof'},{id:'own',url:ext+'background.js'},resolve));
  return {target,media,scope,cap,ask,cover:()=>{covered=true;stack=[node('DIV'),scope]},world};
 }
 const f=fixture();assert.equal(f.cap.media.check(),true);
 assert.equal((await f.ask('MEDIA_SEARCH_CONTEXT_CAPTURE')).ok,true);
 f.cover();assert.equal(f.cap.media.check(),false,'legacy save proof still refuses covered gesture');
 assert.equal((await f.ask('MEDIA_SEARCH_VERIFY')).ok,true,'own host does not invalidate frozen selection');
 f.media.currentSrc='https://cdn.test/other.jpg';assert.equal((await f.ask('MEDIA_SEARCH_VERIFY')).ok,false,'changed source refused');
 for (const change of [f=>{f.media.isConnected=false},f=>{f.target.parentElement=node('DIV')},f=>{f.media.parentElement=node('DIV')}]) {
  const g=fixture();assert.equal((await g.ask('MEDIA_SEARCH_CONTEXT_CAPTURE')).ok,true);g.cover();change(g);
  assert.equal((await g.ask('MEDIA_SEARCH_VERIFY')).ok,false,'detached or reparented owner/media refused');
 }
 const sh=fixture(null,true);assert.equal((await sh.ask('MEDIA_SEARCH_CONTEXT_CAPTURE')).ok,true);sh.cover();
 assert.equal(sh.cap.media.check(),false,'old shadow focus/hit proof still rejects cover');
 assert.equal((await sh.ask('MEDIA_SEARCH_VERIFY')).ok,true,'shadow selection survives own modal');
 sh.scope.parentElement=node('DIV');assert.equal((await sh.ask('MEDIA_SEARCH_VERIFY')).ok,false,'shadow ownership mutation refused');
 const stale=fixture();stale.cover();assert.equal((await stale.ask('MEDIA_SEARCH_CONTEXT_CAPTURE')).ok,false,'capture cannot be admitted after occlusion');
 const pin=fixture(pinId);assert.equal((await pin.ask('MEDIA_SEARCH_CONTEXT_CAPTURE')).ok,true);pin.cover();
 pin.scope.getAttribute=name=>name==='data-test-pin-id'?'123456':null;
 assert.equal((await pin.ask('MEDIA_SEARCH_VERIFY')).ok,false,'changed Pinterest owner refused after modal opens');
 const missing=fixture('123456');assert.equal((await missing.ask('MEDIA_SEARCH_CONTEXT_CAPTURE')).ok,false,'Pinterest requires a positive selected-pin proof');

}
const origin='https://site.test/a', ext='chrome-extension://own/', sourceDoc='source-doc';
let workerListener, bridgeListener, onUpdated, onRemoved, fetchCalls=0, requestHandler, tabUrl=origin, hostToken='', runtimeCalls=[];
const sender={id:'own',url:origin,tab:{id:7,url:origin},frameId:2,documentId:sourceDoc};
const backgroundSender={id:'own',url:ext+'background.js'};
let frameDoc=sourceDoc;
let session={}, time=Date.now(), expiry;
const chrome={runtime:{id:'own',getURL:p=>(p==='popup/preview.html'?'chrome-extension://dynamic/':ext)+p,onMessage:{addListener:f=>workerListener=f}},
 storage:{session:{get:async k=>({[k]:structuredClone(session[k])}),set:async value=>Object.assign(session,structuredClone(value))}},
 alarms:{create:async()=>{},clear:async()=>{},onAlarm:{addListener:f=>expiry=f}},
 tabs:{get:async()=>({id:7,url:tabUrl}),onUpdated:{addListener:f=>onUpdated=f},onRemoved:{addListener:f=>onRemoved=f},sendMessage:async(tab,msg,opts)=>{
   if (msg.action==='MEDIALATCH_SEARCH_SHOW') {hostToken=msg.token;return {success:true};}
   if (msg.action==='MEDIALATCH_SEARCH_VERIFY' || msg.action==='MEDIALATCH_SEARCH_READY') return {success:hostToken===msg.token};
   if (msg.action==='MEDIALATCH_SEARCH_HIDE') {hostToken='';return {success:true};}
   if (opts.frameId!==2 || opts.documentId!==frameDoc) throw Error('wrong document');
   return new Promise(resolve=>bridgeListener(msg,backgroundSender,resolve));
 }},scripting:{executeScript:async()=>{}}};
function send(msg,from=sender){return new Promise(resolve=>{if (!workerListener(msg,from,resolve))resolve(null)});}
const cchrome={runtime:{id:'own',getURL:p=>ext+p,onMessage:{addListener:f=>bridgeListener=f},sendMessage:async m=>{runtimeCalls.push(m);return send(m)}}};
let tainted=false;
const document={createElement:()=>({width:0,height:0,getContext:()=>({drawImage(){}}),toDataURL(){if(tainted)throw Error('tainted');return 'data:image/webp;base64,YQ==';}})};
const ctx={chrome:cchrome,crypto:webcrypto,URL,location:{href:origin},document,Date,...timers};vm.createContext(ctx);vm.runInContext(bridgeCode,ctx);
const worker={chrome,crypto:webcrypto,URL,Blob,AbortController,Date,setTimeout,clearTimeout,btoa,createImageBitmap:async()=>({width:100,height:50,close(){}}),OffscreenCanvas:class{constructor(w,h){this.width=w;this.height=h} getContext(){return {drawImage(){}}} async convertToBlob(){return new Blob(['a'],{type:'image/webp'})}}};
vm.createContext(worker);vm.runInContext(code,worker);
const startWorker=()=>worker.MediaLatchMediaSearch.create({chrome,now:()=>time,allowsSource:require('../lib/media_sources.js').allows,admitContext:async(_t,_f,claim)=>{claim.documentId=sourceDoc;ctx.__imageSaverContextTarget.proof=claim.proof;return 'proven'},fetch:async(...args)=>{fetchCalls++;return requestHandler(...args)}});
const iframe=(doc='consumer')=>({id:'own',url:ext+'popup/preview.html#find:x',tab:{id:7,url:origin},frameId:4,documentId:doc});
const get=token=>send({action:'MEDIA_SEARCH_GET',token},iframe());
const image=()=>({tagName:'IMG',isConnected:true,currentSrc:'https://cdn.test/a?signature=private',src:'',naturalWidth:100,naturalHeight:50});
const response=(n=1,type='image/png')=>({ok:true,redirected:false,headers:{get:k=>k==='content-type'?type:k==='content-length'?String(n):null},body:{getReader(){let first=true;return {read:async()=>first?(first=false,{done:false,value:new Uint8Array(n)}):{done:true},releaseLock(){}}}}});
const deadline=setTimeout(()=>{throw Error('Search fixture did not settle');},15000);
(async()=>{
 const el=image();assert.equal(await ctx.MediaLatchMediaSearch.open(el,()=>true,{isTrusted:false}),false);assert.equal(runtimeCalls.length,0);
 let service=startWorker();
 assert.equal(await ctx.MediaLatchMediaSearch.open(el,()=>true,{isTrusted:true}),true);let token=hostToken;
 assert.deepEqual(Object.keys(runtimeCalls.at(-1)).sort(),['action','token']);
 assert.equal((await get(token)).data,'data:image/webp;base64,YQ==');
 service=startWorker();
 assert.equal((await get(token)).data,'data:image/webp;base64,YQ==','captured image survives a cold worker');
 assert.deepEqual(Object.keys(session.medialatchMediaSearch[0]).sort(),['at','consumer','document','frame','origin','tab','token']);
 assert.equal((await send({action:'MEDIA_SEARCH_GET',token},iframe('other'))).success,false);
 assert.equal((await send({action:'MEDIA_SEARCH_GET',token},{...iframe(),tab:{id:8}})).success,false);
 assert.equal((await send({action:'MEDIA_SEARCH_GET',token},{...iframe(),url:ext+'popup/popup.html'})).success,false);
 assert.equal((await send({action:'MEDIA_SEARCH_OPEN',token},sender)).success,false);
 el.currentSrc='https://cdn.test/other';assert.equal((await get(token)).success,false);assert.equal(fetchCalls,0);
 const el2=image();tainted=true;requestHandler=async()=>response();assert.equal(await ctx.MediaLatchMediaSearch.open(el2,()=>true,{isTrusted:true}),true);token=hostToken;
 assert.equal((await get(token)).success,true);assert.equal(fetchCalls,1);
 const local=image();local.currentSrc='http://127.0.0.1/private.png';assert.equal(await ctx.MediaLatchMediaSearch.open(local,()=>true,{isTrusted:true}),true);assert.equal((await get(hostToken)).success,false);assert.equal(fetchCalls,1,'public page cannot cause a privileged private-network fetch');
 const el3=image();assert.equal(await ctx.MediaLatchMediaSearch.open(el3,()=>true,{isTrusted:true}),true);token=hostToken;
 requestHandler=async()=>response(8*1024*1024+1);assert.equal((await get(token)).success,false);
 const el4=image();assert.equal(await ctx.MediaLatchMediaSearch.open(el4,()=>true,{isTrusted:true}),true);token=hostToken;
 let signal, release;requestHandler=async(_url,opts)=>{signal=opts.signal;return new Promise(r=>release=r)};
 const pending=get(token);while(!release)await new Promise(r=>setTimeout(r,0));onUpdated(7,{status:'loading'});await new Promise(r=>setImmediate(r));assert.equal(signal.aborted,true);release(response());assert.equal((await pending).success,false);
 const el5=image();assert.equal(await ctx.MediaLatchMediaSearch.open(el5,()=>true,{isTrusted:true}),true);token=hostToken;frameDoc='replaced';assert.equal((await get(token)).success,false);frameDoc=sourceDoc;
 const el6=image();let valid=true;assert.equal(await ctx.MediaLatchMediaSearch.open(el6,()=>valid,{isTrusted:true}),true);token=hostToken;valid=false;assert.equal((await get(token)).success,false);
 const el7=image();assert.equal(await ctx.MediaLatchMediaSearch.open(el7,()=>true,{isTrusted:true}),true);token=hostToken;el7.isConnected=false;assert.equal((await get(token)).success,false);
 const owner=image();ctx.__imageSaverContextTarget={ref:{deref:()=>owner},media:{ref:{deref:()=>owner},check:()=>true},unchanged:()=>true,captureSelection:()=>({element:owner,check:()=>owner.isConnected})};
 assert.equal(await service.openContext({frameId:2,srcUrl:owner.currentSrc},{id:7,url:origin}),true);
 onRemoved(7);assert.equal((await get(hostToken)).success,false);
 assert.equal(detachedTimers.size,0);
 tainted=false;
 assert.equal(await ctx.MediaLatchMediaSearch.open(image(),()=>true,{isTrusted:true}),true);
 token=hostToken;assert.equal((await get(token)).success,true);hostToken='';
 assert.equal((await send({action:'MEDIA_SEARCH_CLOSE',token},iframe())).success,true,'the bound frame can close after the host removed itself');
 assert.equal(detachedTimers.size,0,'close releases the source snapshot immediately');
 assert.equal(await ctx.MediaLatchMediaSearch.open(image(),()=>true,{isTrusted:true}),true);
 token=hostToken;
 detachedTimers.values().next().value();
 assert.equal(detachedTimers.size,0,'TTL releases the snapshot without another request');
 time+=300000;expiry({name:'medialatch-media-search-expiry'});
 assert.equal((await get(token)).success,false);
 await new Promise(r=>setImmediate(r));assert.deepEqual(session.medialatchMediaSearch,[]);
 await testContextSnapshot();
 assert.ok(runtimeCalls.every(m=>m.action==='MEDIA_SEARCH_OPEN'));console.log('PASS: capability identity, replay, stale owner, context, bounded fetch and navigation cancellation');
})().catch(e=>{console.error(e);process.exitCode=1}).finally(()=>clearTimeout(deadline));
