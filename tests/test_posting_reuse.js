'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
require('../lib/cloud_destination');require('../lib/posting_store');require('../worker/posting');require('../worker/posting_overlay');
const idb=require('./helpers/idb.cjs'),CHAT='-1001234567890';
function rig(){
 const db=MediaLatchPosts.database(idb());let queue=Promise.resolve(),n=0,reads=0,offline=false;
 // Match native IDB transaction serialization; the event-only double does not lock concurrent transactions.
 const serial=fn=>{const p=queue.then(fn);queue=p.catch(()=>{});return p;};
 const store={change:(...a)=>serial(()=>db.change(...a)),get:id=>serial(()=>db.get(id)),all:()=>serial(()=>db.all()),channelDefaults:(...a)=>serial(()=>db.channelDefaults(...a)),presets:()=>serial(()=>db.presets())};
 const dependencies={store,id:()=>`00000000-0000-4000-8000-${String(++n).padStart(12,'0')}`,status:async()=>{reads++;if(offline)throw Error('OFFLINE');return {providers:[{id:'telegram',state:'connected',channel:CHAT}]};}};
 const runtime=MediaLatchPostRuntime.create(dependencies);
 return {store,runtime,dependencies,get reads(){return reads},set offline(v){offline=v}};
}
const meta={source:'https://x.com/home',text:'source text',collecting:true,count:2,capture:'proof:post-123:album'};
const deadline=setTimeout(()=>{console.error('FAIL posting reuse test did not complete');process.exitCode=1;},10000);
(async()=>{
 {
  const r=rig(),first=await r.runtime.begin(meta);
  await r.store.change(first.id,p=>({...p,collecting:false,text:'My edited caption',channel:'-1009999999999',items:[{id:'file-kept',state:'ready'}],excludedItems:['file-kept'],revision:9}));
  const before=await r.store.get(first.id);r.offline=true;
  const again=await r.runtime.begin({...meta,text:'new DOM text'});
  assert.equal(again.id,first.id);assert.equal(again.reused,true);assert.deepEqual(await r.store.get(first.id),before);assert.equal(r.reads,1,'reopening does not need cloud status');assert.equal((await r.store.all()).length,1);
  assert.match(before.captureKey,/^[a-f0-9]{64}$/);assert(!JSON.stringify(before).includes(meta.capture),'persist only a digest, never signed identity inputs');
  const restarted=MediaLatchPostRuntime.create(r.dependencies);assert.equal((await restarted.begin(meta)).id,first.id);
 }
 console.log('PASS draft reuse: edited content/channel/selection preserved, private digest, offline and worker restart');
 {
  const r=rig(),rows=await Promise.all(Array.from({length:6},()=>r.runtime.begin(meta)));
  assert.equal(new Set(rows.map(p=>p.id)).size,1);assert.equal(rows.filter(p=>!p.reused).length,1);assert.equal((await r.store.all()).length,1);assert.equal(r.runtime.collecting.size,1);
  assert.equal((await r.runtime.begin({...meta,selectedIndex:0})).reused,undefined);
  assert.equal((await r.runtime.begin({...meta,selectedIndex:1})).reused,undefined);
  assert.equal((await r.runtime.begin({...meta,capture:'proof:post-456:album'})).reused,undefined,'two posts on the same feed must stay distinct');
  assert.notEqual((await r.runtime.begin()).id,(await r.runtime.begin()).id,'explicit blank drafts remain new');
 }
 console.log('PASS draft reuse: concurrent admission, album versus item/other item/post, explicit blank creation');
 {
  const r=rig(),capture={...meta,workspace:true,autoSelectChannel:true};
  let preferred,telegram={id:'telegram',state:'connected',channel:'',delivery:'document',channels:[{id:CHAT}]},vk={state:'connected',channels:[{id:'vk:-42'}]};
  r.dependencies.preferredPostingChannel=async()=>preferred;
  r.dependencies.status=async()=>({providers:[telegram],vk});
  const first=await r.runtime.begin(capture);
  assert.equal(first.channel,CHAT,'an inline draft selects an available Telegram channel even without a default');
  assert.equal(first.delivery,'document');
  preferred='';
  telegram={...telegram,channels:[]};
  const second=await r.runtime.begin({...capture,capture:'second'});
  assert.equal(second.channel,'vk:-42','a stale preference and empty Telegram list fall back to VK');
  assert.equal(second.delivery,'media','VK does not inherit the Telegram delivery setting');
  const old=await r.runtime.begin({...capture,capture:'old',autoSelectChannel:false});
  await r.runtime.finish(old.id);
  assert.equal((await r.runtime.begin({...capture,capture:'old'})).id,old.id,'an existing channel-less draft is reopened without duplicating it');
  vk={state:'connected',channels:[]};
  await assert.rejects(r.runtime.begin({...capture,capture:'third'}),/POST_NO_CHANNEL/);
  assert.equal((await r.store.all()).length,3,'no channel never creates an unusable inline draft');
  console.log('PASS X inline channel defaults: Telegram and VK fallback, legacy draft reuse, and missing channel refusal');
 }
 {
  const r=rig();let preferred=CHAT;
  r.dependencies.preferredPostingChannel=async()=>preferred;
  const telegram=await r.runtime.begin(meta);
  await r.runtime.finish(telegram.id);
  await r.store.change(telegram.id,p=>({...p,text:'Keep the Telegram draft'}));
  preferred='vk:-42';
  const vk=await r.runtime.begin(meta);
  assert.equal(vk.channel,'vk:-42');assert.equal(vk.platform,'vk');assert.notEqual(vk.id,telegram.id);
  assert.equal((await r.runtime.begin(meta)).id,vk.id,'repeat inline capture reopens the same destination');
  assert.equal((await r.store.get(telegram.id)).text,'Keep the Telegram draft');
  preferred=CHAT;assert.equal((await r.runtime.begin(meta)).id,telegram.id);
  preferred='';assert.equal((await r.runtime.begin(meta)).channel,'','a stale choice leaves the new draft unassigned');
  assert.equal((await r.runtime.begin({...meta,editorChannel:'vk:-88',capture:'explicit-editor-destination'})).channel,'vk:-88');
 }
 for(const items of [[],[{id:'job-post-00000000-0000-4000-8000-000000000001',state:'failed',index:0}]]){
  const r=rig(),p=await r.runtime.begin(meta);
  await r.runtime.finish(p.id);
  await r.store.change(p.id,d=>({...d,text:'Keep text',author:'Keep author',channel:'-1007777777777',items,excludedItems:items.map(i=>i.id)}));
  r.offline=true;
  const requests=await Promise.all(Array.from({length:3},()=>r.runtime.begin({...meta,retryEmptyCapture:true,text:'Do not copy'})));
  assert.equal(requests.filter(d=>d.recaptured).length,1);
  assert.equal(requests.filter(d=>d.reused).length,2);
  assert(requests.every(d=>d.id===p.id));
  const resumed=await r.store.get(p.id);
  assert(resumed.collecting);
  assert.equal(resumed.text,'Keep text');
  assert.equal(resumed.author,'Keep author');
  assert.equal(resumed.channel,'-1007777777777');
  assert.deepEqual(resumed.items,[]);
  assert.deepEqual(resumed.excludedItems,[]);
  assert.deepEqual(resumed.garbage||[],items,'failed files are left for the existing stage cleanup');
 }
 console.log('PASS explicit X recapture: empty and failed drafts resume exactly once, keeping edits and accounting for cleanup');
 {
  const r=rig(),row=await r.runtime.begin(meta),get=r.store.get;
  r.store.get=async()=>{throw Error('POST_STORE_FAILED');};
  await assert.rejects(r.runtime.finish(row.id),/POST_STORE_FAILED/);
  r.store.get=get;
  assert(!r.runtime.collecting.has(row.id),'a failed finalization read must release the live capture so list can recover it');
  assert.equal((await r.store.get(row.id)).collecting,true,'the offscreen recovery owns settlement of the persisted draft');
 }
 for(const state of ['scheduled','sending','uncertain']){
  const r=rig(),p=await r.runtime.begin(meta);await r.store.change(p.id,d=>({...d,state,collecting:false,error:'EXPORT_UNCERTAIN',maybe:true,revision:5}));
  const before=await r.store.get(p.id),again=await r.runtime.begin(meta);assert.equal(again.id,p.id);assert.equal(again.reused,true);assert.deepEqual(await r.store.get(p.id),before);assert.equal((await r.store.all()).length,1);
 }
 {
  const r=rig(),p=await r.runtime.begin(meta);for(let i=1;i<20;i++)await r.runtime.begin();
  assert.equal((await r.runtime.begin(meta)).id,p.id,'reuse works at draft capacity');await assert.rejects(r.runtime.begin({...meta,capture:'new-owner'}),/POST_LIMIT/);
  await r.store.change(p.id,d=>({...d,state:'published'}));await assert.rejects(r.runtime.begin(meta),/POST_LIMIT/);
  await r.store.change(p.id,()=>null);const fresh=await r.runtime.begin(meta);assert.notEqual(fresh.id,p.id,'removal permits a new capture');
 }
 console.log('PASS draft reuse: uncertain/sending/scheduled barriers stay intact, full store reopens and removal permits recapture');
 {
  const r=rig(),vk='vk:-42',source='https://x.com/artist/status/123';let preferred=CHAT;
  r.dependencies.preferredPostingChannel=async()=>preferred;
  const telegram=await r.runtime.begin({workspace:true,editorChannel:CHAT});
  const community=await r.runtime.begin({workspace:true,editorChannel:vk});
  for(const [p,signatureText] of [[telegram,'[Telegram](https://t.me/archive)'],[community,'[club42|VK]']]){
   await r.runtime.save(p.id,{...MediaLatchPosts.edits(p),signatureText,authorLinkTarget:'profile'},p.revision);
  }
  const capture={workspace:true,source,collecting:true,count:1,capture:'verified-x:123'};
  const [first,repeat]=await Promise.all([r.runtime.begin(capture),r.runtime.begin(capture)]);
  assert.equal(first.id,telegram.id);assert.equal(repeat.id,telegram.id);assert.equal(repeat.reused,true);
  assert.equal(first.signatureText,'[Telegram](https://t.me/archive)');assert.equal(first.author,'artist');assert.equal(first.authorProfile,'https://x.com/artist');
  assert.equal(MediaLatchPosts.authorTarget(first),'https://x.com/artist');
  await r.runtime.finish(first.id);const pending=await r.store.get(first.id);
  await assert.rejects(r.runtime.begin({...capture,source:'https://x.com/other/status/456',capture:'verified-x:456'}),/POST_DRAFT_IN_USE/);
  assert.deepEqual(await r.store.get(first.id),pending);
  preferred=vk;const second=await r.runtime.begin(capture);
  assert.equal(second.id,community.id);assert.equal(second.signatureText,'[club42|VK]');assert.equal(second.authorProfile,'https://x.com/artist');
  assert.equal((await r.store.all()).length,2);
 }
 console.log('PASS workspaces: one prepared draft per Telegram/VK destination, locked capture, preserved signatures and X author link');
 {
  const r=rig(),source='https://x.com/newartist/status/456';
  let preferred=CHAT;
  r.dependencies.preferredPostingChannel=async()=>preferred;
  const current=await r.runtime.begin({workspace:true,...meta});
  await r.runtime.finish(current.id);
  const oldItems=[{id:'previous-photo',state:'ready',size:10}];
  const previous=await r.store.change(current.id,p=>({...p,text:'Unfinished',signatureText:'Channel signature',items:oldItems,revision:p.revision+1}));
  const next={workspace:true,...meta,source,capture:'another-post',text:'New caption'};
  let replaceDraft;
  await assert.rejects(r.runtime.begin(next),e=>{replaceDraft=e.draftConflict;return e.message==='POST_DRAFT_IN_USE';});
  assert.deepEqual(replaceDraft,{id:previous.id,revision:previous.revision});
  assert.deepEqual(await r.store.get(current.id),previous);
  preferred='vk:-42';
  await assert.rejects(r.runtime.begin({...next,replaceDraft}),/POST_CHANGED/);
  preferred=CHAT;
  await assert.rejects(r.runtime.begin({...next,replaceDraft:{...replaceDraft,revision:previous.revision-1}}),/POST_CHANGED/);
  const fresh=await r.runtime.begin({...next,replaceDraft});
  assert.equal(fresh.id,previous.id);
  assert.equal(fresh.text,'New caption');
  assert.equal(fresh.author,'newartist');
  assert.equal(fresh.signatureText,'Channel signature');
  assert.deepEqual(fresh.items,[]);
  assert.deepEqual(fresh.garbage,oldItems);
  assert.equal((await r.store.all()).length,1);
 }
 console.log('PASS workspace replacement: explicit revision, scoped destination, reused slot, new source and charged cleanup');
 {
  const bg=fs.readFileSync(require.resolve('../background.js'),'utf8'),opened=[],calls=[];
  const env={crypto,TextEncoder,prepareInlineFeedback:async()=>null,inlineFeedbackStatus:async()=>null,posts:{begin:async m=>{calls.push(m);return {id:'existing',reused:true}}},postOverlays:{open:async id=>opened.push(id)},openPostingEditor:async()=>{},MediaLatchCloud};
  vm.createContext(env);
  for(const file of ['../worker/posting.js','../worker/posting_overlay.js'])vm.runInContext(fs.readFileSync(require.resolve(file),'utf8'),env);
  vm.runInContext(bg.slice(bg.indexOf('const postingCaptures='),bg.indexOf('function inlineCloudPage(')),env);
  const key=vm.runInContext('postingProofKey',env),proof={tweetId:'123',url:'https://cdn.example/exact',x:1,y:2};
  assert.equal(key('x.inline',proof),key('x.inline',{...proof,x:99,y:88}));assert.notEqual(key('x.inline',proof),key('x.inline',{...proof,tweetId:'456'}));
  const m={action:'X_INLINE_SAVE',saveTarget:'draft',postCount:2,postSource:'https://x.com/home',capture:'forged'};
  const result=await env.captureInlineDestination(m,'worker-proof');assert.equal(result.reused,true);assert.equal(calls[0].capture,'worker-proof');assert.deepEqual(opened,['existing']);
  const captureDestination=env.captureInlineDestination;
  const bind=vm.runInContext('(message,sender)=>postingSenders.set(message,sender)',env);
  const documentSender={tab:{id:10},frameId:0,documentId:'doc-10'};
  env.posts.begin=async input=>{calls.push(input);if(input.replaceDraft)return {id:'existing',reused:true};throw Object.assign(Error('POST_DRAFT_IN_USE'),{draftConflict:{id:'existing',revision:7}});};
  const conflict={...m};bind(conflict,documentSender);
  let ticket;await assert.rejects(env.captureInlineDestination(conflict,'worker-proof'),e=>Boolean(ticket=e.replaceTicket));
  const retry={...m,postReplace:ticket};
  bind(retry,{...documentSender,documentId:'other-doc'});
  await assert.rejects(env.captureInlineDestination(retry,'worker-proof'),/POST_CHANGED/);
  bind(retry,documentSender);
  await assert.rejects(env.captureInlineDestination(retry,'other-proof'),/POST_CHANGED/);
  await env.captureInlineDestination(retry,'worker-proof');
  assert.deepEqual(calls.at(-1).replaceDraft,{id:'existing',revision:7});
  const replay={...retry};bind(replay,documentSender);
  await assert.rejects(env.captureInlineDestination(replay,'worker-proof'),/POST_CHANGED/);
  const inline=fs.readFileSync(require.resolve('../worker/inline_save.js'),'utf8'),start=inline.indexOf('async function runInlineSingle(');
  vm.runInContext(inline.slice(start,inline.indexOf('// UX-10:',start)),env);
  let acquires=0,prepares=0;Object.assign(env,{dbgCidOf:()=>'',dbg:()=>{},dbgCode:x=>x,inlineWhy:()=>'',inlineAsk:async()=>({ok:true,media:{url:'https://cdn.example/exact'}}),inlineRefuse:async()=>{},inlineDestinations:new WeakMap(),captureInlineDestination:async()=>{prepares++;return {kind:'posting',draftId:'existing',reused:true}}});
  const sender={tab:{id:1},frameId:0},r={scope:'x.inline',phase:'save',senderOk:()=>true,sanitize:m=>m,why:()=>'',warn:()=>[],run:async()=>{acquires++}};
  await env.runInlineSingle(r,m,sender);assert.equal(prepares,1);assert.equal(acquires,0,'reopening must not acquire/append media');
  await env.runInlineSingle({...r,senderOk:()=>false},m,sender);assert.equal(prepares,1,'a rejected sender cannot look up a draft');
  env.inlineAsk=async()=>({ok:false});await env.runInlineSingle(r,m,sender);assert.equal(prepares,1,'a lost owner cannot look up a draft');
  env.MediaLatchPosts=MediaLatchPosts;
  const b={message:m,tab:sender.tab,sender,cid:'',count:2,key:'proven-post-123',scope:'x.inline',busy:new Set(),run:r.run};
  await env.runInlineBatch(b);assert.equal(prepares,2);assert.equal(acquires,0);assert.equal(b.busy.size,0);
  let finished=0,listener;Object.assign(env,{INLINE_ROUTES:{X_INLINE_SAVE:['X',async()=>true]},console,posts:{finish:async()=>{finished++}},chrome:{runtime:{onMessage:{addListener:fn=>listener=fn}}}});
  vm.runInContext(inline.slice(inline.indexOf("if (typeof chrome !== 'undefined' && chrome.runtime?.onMessage?.addListener) {",inline.indexOf('const INLINE_ROUTES ='))),env);
  const processed=await new Promise(resolve=>listener(m,sender,resolve));assert.equal(processed.received,true);assert.equal(finished,0,'a second click must not finish another active capture');

  const journal=[],manager=[];
  Object.assign(env,{
   dbg:(...args)=>journal.push(args),
   postOverlays:{open:async()=>{throw Error('POST_OVERLAY_UNAVAILABLE');}},
   openPostingEditor:async id=>manager.push(id)
  });
  env.posts.begin=async()=>({id:'existing',reused:true});
  env.INLINE_ROUTES.X_INLINE_SAVE[1]=message=>captureDestination(message,'worker-proof');
  const dispatchDraft=(patch={})=>new Promise(resolve=>listener({...m,...patch},documentSender,resolve));
  assert.equal((await dispatchDraft()).received,true);
  assert.deepEqual(manager,['existing'],'overlay failure must reopen the same draft in Posts & Drafts');
  assert(journal.some(([scope,,out,code])=>scope==='posting.inline'&&out==='failed'&&code==='OVERLAY_FAILED'));
  env.posts.begin=async()=>({id:'fresh'});
  env.posts.finish=async()=>{assert.deepEqual(manager,['existing'],'fallback waits for staging to finish');return {error:'POST_INTERRUPTED'};};
  assert.equal((await dispatchDraft()).postError,'POST_INTERRUPTED');
  assert.deepEqual(manager,['existing','fresh']);
  env.openPostingEditor=async()=>{throw Error('test manager rejected');};
  env.posts.begin=async()=>({id:'existing',reused:true});
  assert.equal((await dispatchDraft()).postError,'POST_OVERLAY_UNAVAILABLE');
  env.INLINE_ROUTES.X_INLINE_SAVE[1]=message=>env.runInlineBatch({...b,message,count:13});
  assert.equal((await dispatchDraft()).postError,'POST_ALBUM_LIMIT');
  assert(journal.some(([scope,phase,out,code])=>scope==='posting.inline'&&phase==='prepare'&&out==='failed'&&code==='POST_ALBUM_LIMIT'));
 }
 console.log('PASS real inline runners: trusted proof only, no recapture, no second finalizer, unchanged sender/owner admission');
 {
  const r=rig(),bg=fs.readFileSync(require.resolve('../background.js'),'utf8'),opened=[],acquired=[];
  let proof={ok:true,capture:'selected-player:ClipBravo'},senderOk=true;
  const env={crypto,TextEncoder,prepareInlineFeedback:async()=>null,inlineFeedbackStatus:async()=>null,posts:r.runtime,postOverlays:{open:async id=>opened.push(id)},openPostingEditor:async()=>{},MediaLatchCloud,
   dbgCidOf:()=>'',dbg:()=>{},redgifsInlineSenderOk:()=>senderOk,redgifsInlineActive:0,REDGIFS_INLINE_MAX_ACTIVE:4,FeedbackLib:{safeAuthor:()=>null},
   inlineAsk:async(_tab,_sender,m)=>m.action==='REDGIFS_INLINE_PROOF'?proof:{author:null},inlineDestinations:new WeakMap(),inlineRoutes:new WeakMap(),
   onContextMenuClicked:async info=>{acquired.push(info);const d=env.inlineDestinations.get(info);if(d?.kind==='posting')await r.runtime.finish(d.draftId);}};
  vm.createContext(env);
  for(const file of ['../worker/posting.js','../worker/posting_overlay.js'])vm.runInContext(fs.readFileSync(require.resolve(file),'utf8'),env);
  vm.runInContext(bg.slice(bg.indexOf('const postingCaptures='),bg.indexOf('function inlineCloudPage(')),env);
  const inline=fs.readFileSync(require.resolve('../worker/inline_save.js'),'utf8');
  vm.runInContext(inline.slice(inline.indexOf('async function handleRedgifsInlineSave('),inline.indexOf('const isEshuushuuPageUrl=')),env);
  const sender={tab:{id:7},url:'https://www.redgifs.com/niches/art',frameId:0,documentId:'doc-1'};
  const message=()=>({action:'REDGIFS_INLINE_SAVE',token:'a'.repeat(32),player:'b'.repeat(16),saveTarget:'draft',postCount:1,postSource:sender.url});
  await env.handleRedgifsInlineSave(message(),sender);
  const [first]=await r.store.all();await r.store.change(first.id,d=>({...d,text:'keep edited text',revision:7}));
  await env.handleRedgifsInlineSave({...message(),player:'c'.repeat(16),token:'d'.repeat(32)},sender);
  assert.equal(acquired.length,1,'fresh proof of the same media reopens without acquiring it again');
  assert.deepEqual(opened,[first.id,first.id]);assert.equal((await r.store.get(first.id)).text,'keep edited text');assert.equal((await r.store.get(first.id)).revision,7);
  const row=await r.store.get(first.id);assert.match(row.captureKey,/^[a-f0-9]{64}$/);assert(!JSON.stringify(row).includes('selected-player:ClipBravo'));
  proof={ok:true,capture:'selected-player:ClipOther'};await assert.rejects(env.handleRedgifsInlineSave(message(),sender),/POST_DRAFT_IN_USE/);
  assert.equal(acquired.length,1,'another proven player cannot overwrite the unfinished draft for the same channel');
  for(const invalid of [null,{ok:false},{ok:true,capture:''},{ok:true,capture:'x'.repeat(32769)}]){
   proof=invalid;assert.equal(await env.handleRedgifsInlineSave(message(),sender),false);
  }
  assert.equal((await r.store.all()).length,1,'invalid proof cannot create or look up a draft');assert.equal(env.redgifsInlineActive,0);
  proof={ok:true,capture:'selected-player:ClipOther'};senderOk=false;assert.equal(await env.handleRedgifsInlineSave(message(),sender),false);assert.equal(acquired.length,1);
  senderOk=true;await env.handleRedgifsInlineSave({...message(),saveTarget:'local'},sender);assert.equal(acquired.length,2,'ordinary local saves keep their existing pipeline');
 }
 console.log('PASS RedGIFs draft reuse: fresh media proof, stable identity, edited draft retained, no duplicate acquisition, invalid proof refused');
 {
  let data={},shows=0,verify=true;const chrome={storage:{session:{get:async()=>data,set:async value=>{data=value}}},tabs:{sendMessage:async(_tab,m)=>{if(m.action==='MEDIALATCH_POST_VERIFY')return {success:verify};shows++;return {success:true}}},scripting:{executeScript:async()=>{}}};
  const overlay=MediaLatchPostOverlay.create(chrome),sender={tab:{id:1,url:'https://x.com/home'},url:'https://x.com/home'};
  await overlay.open('post-same',sender);const token=data.medialatchPostOverlays[0].token;
  await overlay.open('post-same',sender);assert.equal(shows,1);assert.equal(data.medialatchPostOverlays[0].token,token,'keep the live iframe and unsaved form');
  verify=false;await overlay.open('post-same',sender);assert.equal(shows,2);assert.notEqual(data.medialatchPostOverlays[0].token,token,'missing iframe gets a new scoped capability');
 }
 console.log('PASS reused overlay: retain live editor and unsaved text; recreate a missing host with a new capability');
 {
  let data={};const pending=[];
  const chrome={runtime:{id:'own',getURL:p=>'chrome-extension://own/'+p},
   storage:{session:{get:async()=>data,set:async rows=>{data=rows}}},
   tabs:{get:async()=>({url:'https://x.com/home'}),sendMessage:async(_tab,m)=>m.action==='MEDIALATCH_POST_VERIFY'
    ? new Promise(resolve=>pending.push(resolve)) : {success:true}},scripting:{executeScript:async()=>{}}};
  const overlay=MediaLatchPostOverlay.create(chrome),site={tab:{id:1,url:'https://x.com/home'},url:'https://x.com/home'};
  const consumer=doc=>({id:'own',url:chrome.runtime.getURL('popup/preview.html'),tab:{id:1},frameId:2,documentId:doc});
  const authorize=(token,doc)=>overlay.authorize({token,action:'POSTS_GET'},consumer(doc));
  await overlay.open('post-same',site);
  const token=data.medialatchPostOverlays[0].token,a=authorize(token,'A'),b=authorize(token,'B'),refused=assert.rejects(b,/FORBIDDEN/);
  await new Promise(r=>setImmediate(r));assert.equal(pending.length,2);
  pending.shift()({success:true});assert.equal(await a,'post-same');
  pending.shift()({success:true});await refused;
  const late=assert.rejects(authorize(token,'A'),/FORBIDDEN/);
  await new Promise(r=>setImmediate(r));await overlay.close(token);pending.shift()({success:true});await late;
  assert.deepEqual(data.medialatchPostOverlays,[]);
 }
 console.log('PASS overlay document binding and revocation across awaited proof');
})().catch(e=>{console.error(e);process.exitCode=1}).finally(()=>clearTimeout(deadline));
