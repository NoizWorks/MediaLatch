'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs'),vm=require('node:vm');
require('../lib/cloud_destination');require('../lib/cloud_http');require('../lib/cloud_telegram');require('../lib/posting_store');require('../lib/posting');require('../worker/posting');
const idb=require('./helpers/idb.cjs'),{json}=require('./helpers/cloud_fakes.cjs');
const target={kind:'cloud',provider:'telegram',account:'123456789',issuer:'botapi:123456789',root:'-1001234567890',delivery:'media'};
function rig(native=false){
 const store=MediaLatchPosts.database(idb()),alarms=new Map(),sends=[],remoteQueue=[],queueReads=[];let n=0,clock=1800000000000,current={...target},failAlarm=false,lost=false,queueUnavailable=false;
 if(native)current.issuer='mtproto:10001';
 // This IDB double does not serialize transactions. Model that native guarantee; native fixture checks it separately.
 const rawChange=store.change;let writes=Promise.resolve();store.change=(...args)=>{const p=writes.then(()=>rawChange(...args));writes=p.catch(()=>{});return p;};
 const fetch=async(url,init)=>{const method=url.split('/').at(-1),body=init.body instanceof FormData?init.body:JSON.parse(init.body);
  if(method==='getMe')return json(200,{ok:true,result:{id:123456789,is_bot:true}});
  if(method==='getChat')return json(200,{ok:true,result:{id:Number(target.root),type:'channel'}});
  if(method==='getChatMember')return json(200,{ok:true,result:{user:{id:123456789},status:'administrator',can_post_messages:true}});
  sends.push({method,body});if(lost)throw Error('lost');return json(200,{ok:true,result:{message_id:sends.length,chat:{id:Number(target.root)}}});
 };
 const engine=MediaLatchPosting.create({store,now:()=>clock,fetch,http:MediaLatchCloudHttp.createHttp({fetch}),token:async()=> '123456789:'+ 'a'.repeat(35),telegram:async input=>{await input.before();sends.push({method:'MTProto',publishDate:input.options.publishDate});if(lost)throw Error('lost');if(input.options.publishDate)remoteQueue.push({at:input.options.publishDate*1000});return [sends.length];}});
 const options={store,now:()=>clock,id:()=> '00000000-0000-4000-8000-'+String(++n).padStart(12,'0'),status:async()=>({providers:[]}),target:async()=>({...current}),alarms:{create:async(name,value)=>{if(failAlarm)throw Error('POST_SCHEDULE_ALARM');alarms.set(name,value);},clear:async name=>alarms.delete(name)},request:async(action,m)=>{if(action==='STAGING_POST_REMOVE')return engine.remove(m.id,m.revision,m.expectedState);assert.equal(action,'STAGING_POST_PUBLISH');const p=await engine.publish(m.id,m.target,m.revision,m.scheduledAt,m.publishAt);if(native&&!['published','remote_scheduled'].includes(p.state))throw Error(p.error);}};
 options.telegramQueue=async pinned=>{queueReads.push(pinned);if(queueUnavailable)throw Error('CLOUD_UNAVAILABLE');return remoteQueue.filter(post=>post.at>clock);};
 const runtime=MediaLatchPostRuntime.create(options),draft=async()=>{const p=await runtime.begin();return runtime.save(p.id,{...MediaLatchPosts.edits(p),text:'A scheduled post',channel:target.root,publishMode:'text'},p.revision)};
 return {store,engine,runtime,draft,alarms,sends,options,remoteQueue,queueReads,get now(){return clock},set now(v){clock=v},set account(v){current.account=v},set failAlarm(v){failAlarm=v},set lost(v){lost=v},set queueUnavailable(v){queueUnavailable=v}};
}

async function telegramAdapterChecks(){
 let clock=1800000000000,reply='scheduled';const root=target.root,requests=[];
 const {networkMiddlewares}=require('../ui/node_modules/@mtcute/core');
 const sdk={...networkMiddlewares,internalErrorsHandler:options=>networkMiddlewares.internalErrorsHandler({...options,waitTime:0})};
 const rpcAttempts=[];
 let dialogsRead=0,rightsRead=0,mayPost=true,peerNotFound=false,historyPage,scheduledPage,slowCoverSignal;
 const coverReads=[];
 const small={type:'i',width:40,height:40,fileSize:5,location:new Uint8Array([255,216,255,0,1])};
 const regular={type:'m',width:320,height:240,fileSize:5};
 const sharp={type:'x',width:640,height:480,fileSize:130000};
 class MtPeerNotFoundError extends Error{}
 const inputPeer={_:'inputPeerChannel',channelId:1234567890,accessHash:{toString:()=>'-1234'}};
 const checkPeer=value=>{assert.equal(value.channelId,inputPeer.channelId);assert.equal(value.accessHash.toString(),'-1234');};
 const peer={raw:{_:'channel',broadcast:true,creator:true},id:root,title:'Demo',inputPeer};
 const jpeg=new Uint8Array([255,216,255,0,1]);
 const DateAtClock=class extends Date{static now(){return clock;}};
 const publish=(method,peer,media,params)=>{
  requests.push({method,peer,params});
  if(reply==='full')throw {text:'SCHEDULE_TOO_MUCH'};
  const date=reply==='wrongDate'?new Date(params.schedule.getTime()+1000):params.schedule;
  return (Array.isArray(media)?media:[media]).map((m,i)=>({id:i+1,chat:{id:root},isScheduled:reply!=='immediate',date,groupedIdUnique:'album',media:{fileName:m?.file?.name,fileSize:m?.file?.size}}));
 };
 class TelegramClient{
  constructor({network}){this.middlewares=network?.middlewares??sdk.basic({internalErrors:{waitTime:0}});}
  async getMe(){return {id:target.account};}
  async importSession(){}
  async destroy(){}
  async *iterDialogs(){dialogsRead++;yield {peer};}
  async getChat(input){checkPeer(input);rightsRead++;if(peerNotFound)throw new MtPeerNotFoundError();return {...peer,raw:{...peer.raw,creator:mayPost}};}
  async getAllScheduledMessages(peer){
   checkPeer(peer);if(reply==='history-error')throw {text:'CHANNEL_PRIVATE'};
   if(scheduledPage)return scheduledPage;
   const later=new Date(clock+600000),earlier=new Date(clock+500000);
   return [
    {id:5,chat:{id:root},isScheduled:true,date:later,groupedIdUnique:'album',text:''},
    {id:7,chat:{id:root},isScheduled:true,date:later,groupedIdUnique:'album',text:' Album\ncaption '},
    {id:4,chat:{id:reply==='wrong-peer'?'other':root},isScheduled:true,date:earlier,text:'<b>Plain text</b>'},
   ];
  }
  async getHistory(peer,{offset,limit}){
   checkPeer(peer);assert.equal(limit,16);
   if(historyPage)return historyPage;
   const date=new Date(clock+120000),photo={type:'m',width:320,height:240,fileSize:5};
   const message={date,chat:{id:root},isScheduled:false,raw:{_:'message'},link:'https://t.me/c/1234567890/30'};
   return offset.id?[]:[{...message,id:30,text:'',groupedIdUnique:'fixture-album',media:{thumbnails:[photo]}},{...message,id:29,text:'From Telegram',groupedIdUnique:'fixture-album'},{...message,id:28,text:'Spoiler',raw:{_:'message',media:{spoiler:true}},media:{thumbnails:[photo]}}];
  }
  async getMessages(peer,ids){checkPeer(peer);return ids.map(id=>historyPage.find(message=>message.id===id) || null);}
  async getScheduledMessages(peer,ids){checkPeer(peer);return ids.map(id=>scheduledPage.find(message=>message.id===id) || null);}
  async downloadAsBuffer(size,{abortSignal}){
   coverReads.push(size);
   if(size.slow){slowCoverSignal=abortSignal;return new Promise(()=>{});}
   if(size.delayed)return new Promise(resolve=>setTimeout(()=>resolve(jpeg),1050));
   if(size===sharp){const large=new Uint8Array(size.fileSize);large.set(jpeg);return large;}
   return jpeg;
  }
  async uploadFile({file}){return file;}
  async send(rpc,method,args){
   const transport=async()=>{
    rpcAttempts.push(rpc);
    return { _:'mt_rpc_error',errorCode:500,errorMessage:'INTERNAL' };
   };
   if(reply==='rpc500'){
    const attempts=rpcAttempts.length;
    const result=await this.middlewares.reduceRight((next,middleware)=>ctx=>middleware(ctx,next),async ctx=>{
     if(rpcAttempts.length===attempts)return transport();
     rpcAttempts.push(rpc);
     return publish(method,...args);
    })({request:{_:rpc},params:{abortSignal:args[2].abortSignal},manager:{_log:{warn(){}},teardownSignal:new AbortController().signal}});
    if(result._==='mt_rpc_error')throw {text:result.errorMessage};
    return result;
   }
   return publish(method,...args);
  }
  async sendText(...args){return (await this.send('messages.sendMessage','text',args))[0];}
  async sendMedia(...args){return (await this.send('messages.sendMedia','media',args))[0];}
  async sendMediaGroup(...args){return this.send('messages.sendMultiMedia','album',args);}
 }
 const code=fs.readFileSync(require.resolve('../ui/src/telegram-account.js'),'utf8').replace(/^import .*\r?\n/gm,'').replace(/^export /gm,'');
 const {publish:adapter,request}=vm.runInNewContext(code+'\n({publish,request})',{TelegramClient,MemoryStorage:class{},WebCryptoProvider:class{},wasm:'fixture',
  Date:DateAtClock,AbortSignal:{any:AbortSignal.any,timeout:ms=>AbortSignal.timeout(ms===10000?1800:ms)},Blob,File,btoa,Long:{fromString:value=>BigInt(value)},MtPeerNotFoundError,toggleChannelIdMark:id=>-1e12-id,
  networkMiddlewares:sdk,thtml:value=>value,InputMedia:{photo:(file,options)=>({file,...options}),document:(file,options)=>({file,...options})}});
 const file={blob:new Blob(['image']),name:'image.png',mime:'image/png'},publishDate=clock/1000+120;
 const base={token:JSON.stringify({apiId:1,apiHash:'0'.repeat(32),session:'fixture'}),account:target.account,root,delivery:'media',text:'Later',before:async()=>{},options:{publishDate}};
 const read={token:base.token,account:base.account,channel:root};
 const gallery=await request('history',{...read,offset:0,scheduled:false});
 assert.equal(gallery.items.length,2);assert.equal(gallery.items[0].text,'From Telegram');
 assert.equal(gallery.items[0].image,'');assert.equal(gallery.items[0].coverId,30);assert.equal(gallery.items[1].coverId,undefined);
 assert.equal(gallery.items[0].url,'https://t.me/c/1234567890/30');assert.equal(gallery.next,null);
 const day=86400000;
 const historyPost=(id,date,extra={})=>({id,date:new Date(date),chat:{id:root},raw:{_:'message'},isScheduled:false,...extra});
 historyPage=[
  historyPost(33,clock,{text:'Inline preview',media:{thumbnails:[small]}}),
  historyPost(32,clock-14*day,{text:'At the cutoff'}),
  historyPost(31,clock-14*day-1,{text:'Old',media:{thumbnails:[{type:'m',fileSize:5,slow:true}]}}),
 ];
 historyPage.next={id:31};
 assert.equal(gallery.peerHash,'-1234');
 const cachedRead={...read,peerHash:gallery.peerHash};
 const recent=await request('history',{...cachedRead,offset:0,scheduled:false});
 assert.deepEqual(Array.from(recent.items,p=>p.text),['Inline preview','At the cutoff']);assert.equal(recent.next,null);
 assert.equal(recent.items[0].image,'');assert.equal(recent.items[0].coverId,undefined);assert.equal(coverReads.length,0);
 assert.equal(dialogsRead,1,'published refresh skips the dialog list');
 assert.equal(rightsRead,1,'cached channels still check current posting rights');
 peerNotFound=true;
 assert.equal((await request('history',{...cachedRead,offset:0,scheduled:false})).items.length,2);
 assert.equal(dialogsRead,2,'a stale peer hint falls back to finding the channel');
 peerNotFound=false;
 mayPost=false;
 await assert.rejects(request('history',{...cachedRead,offset:0,scheduled:true}),/CLOUD_CHANNEL_DENIED/);
 mayPost=true;
 const slow=historyPost(33,clock,{text:'Slow preview',media:{thumbnails:[{...regular,slow:true}]}});
 historyPage=[slow,historyPost(32,clock,{media:{thumbnails:[small,regular,sharp]}}),historyPost(31,clock,{media:{thumbnails:[{...regular,delayed:true}]}}),
  historyPost(30,clock,{raw:{_:'message',media:{spoiler:true}},media:{thumbnails:[regular]}}),historyPost(29,clock,{media:{thumbnails:[regular],ttlSeconds:10}}),
  historyPost(28,clock-15*day,{media:{thumbnails:[regular]}}),historyPost(27,clock,{chat:{id:'other'},media:{thumbnails:[regular]}})];
 scheduledPage=[{...slow,isScheduled:true,date:new Date(clock+40*day),media:{thumbnails:[small,regular]}}];
 const published=await request('history',{...cachedRead,offset:0,scheduled:false});
 const scheduled=await request('history',{...cachedRead,offset:0,scheduled:true});
 assert.equal(published.items[0].text,'Slow preview');assert.equal(scheduled.items[0].at,clock+40*day);
 assert.deepEqual(Array.from(published.items,item=>item.coverId),[33,32,31,undefined,undefined]);
 assert.equal(coverReads.length,0,'fetching a post page cannot wait on a thumbnail');
 let timer;
 const guard=new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('A slow thumbnail blocked the list')),3500);});
 try{
  const page=await Promise.race([request('history',{...cachedRead,offset:0,scheduled:false,coverIds:[33,32,31,30,29,28,27,26]}),guard]);
  assert.deepEqual(Array.from(page.items,post=>post.coverId).sort(),[31,32]);
  assert.equal(Buffer.from(page.items.find(post=>post.coverId===32).image.split(',')[1],'base64').length,sharp.fileSize);
  assert.equal(slowCoverSignal.aborted,true);
  const covers=await request('history',{...cachedRead,offset:0,scheduled:true,coverIds:[33]});
  assert.equal(covers.items[0].coverId,33);assert.match(covers.items[0].image,/^data:image\/jpeg;base64,/);
  assert(!coverReads.includes(small));
 }finally{clearTimeout(timer);}
 historyPage=scheduledPage=undefined;
 await assert.rejects(request('history',{...read,channel:'other',offset:0,scheduled:false}),/CLOUD_CHANNEL_DENIED/);
 assert.deepEqual(JSON.parse(JSON.stringify(await request('scheduled',read))),[
  {id:4,at:clock+500000,text:'<b>Plain text</b>'},{id:5,at:clock+600000,text:'Album caption'},
 ]);
 await assert.rejects(request('scheduled',{...read,account:'other'}),/CLOUD_ACCOUNT_CHANGED/);
 await assert.rejects(request('scheduled',{...read,channel:'other'}),/CLOUD_CHANNEL_DENIED/);
 reply='history-error';await assert.rejects(request('scheduled',read),/CLOUD_CHANNEL_DENIED/);
 reply='wrong-peer';await assert.rejects(request('scheduled',read),/CLOUD_PROTOCOL/);
 reply='scheduled';
 for(const [method,files] of [['text',[]],['media',[file]],['album',[file,file]]]){
  const ids=await adapter({...base,files});assert.equal(ids.length,Math.max(1,files.length));
  assert.equal(requests.at(-1).method,method);assert.equal(requests.at(-1).params.schedule.getTime(),publishDate*1000);
 }
 await adapter({...base,files:[file],delivery:'document'});assert.equal(requests.at(-1).method,'media');
 for(const [files,delivery,flag,expected] of [[[file],'media','invert',true],[[file,file],'media','invertMedia',true],[[file],'document','invert',false]]){
  await adapter({...base,files,delivery,options:{...base.options,captionAbove:true}});assert.equal(requests.at(-1).params[flag],expected);
 }
 for(const mode of ['immediate','wrongDate']){reply=mode;await assert.rejects(adapter({...base,files:[]}),/CLOUD_PROTOCOL/);}
 reply='full';await assert.rejects(adapter({...base,files:[]}),e=>e.message==='POST_TELEGRAM_SCHEDULE_FULL'&&e.notSent);
 const count=requests.length;
 await assert.rejects(adapter({...base,files:[],before:async()=>{clock=publishDate*1000-12000;}}),e=>e.message==='POST_SCHEDULE_INVALID'&&e.notSent);
 assert.equal(requests.length,count,'upload or preparation must never turn an expired schedule into an immediate send');
 console.log('PASS MTProto adapter: text, photo, document, album, exact scheduled receipt and no late immediate send');
 reply='rpc500';
 const sessionTarget={...target,issuer:'mtproto:fixture'};
 const {store,draft}=rig();
 const engine=MediaLatchPosting.create({store,telegram:adapter,token:async()=>base.token,verify:async()=>true,file:async()=>file.blob});
 for(const [rpc,items] of [['messages.sendMessage',0],['messages.sendMedia',1],['messages.sendMultiMedia',2]]){
  const p=await draft();
  const row=await store.change(p.id,p=>({...p,publishMode:items?'media':'text',items:Array.from({length:items},(_,i)=>({id:'file-'+i,state:'ready',name:file.name,mime:file.mime,size:file.blob.size}))}));
  rpcAttempts.length=0;
  const result=await engine.publish(row.id,sessionTarget,row.revision);
  assert.equal(result.state,'uncertain');
  assert.equal(result.error,'EXPORT_UNCERTAIN');
  await assert.rejects(engine.publish(row.id,sessionTarget,result.revision),/POST_BUSY/);
  assert.deepEqual(rpcAttempts,[rpc]);
 }
 console.log('PASS PR 1 MTProto RPC 500: exactly one transport call per mutation and uncertain blocks replay');
}
(async()=>{
 {
  const r=rig(),p=await r.draft();
  const row=await r.store.change(p.id,p=>({...p,source:'https://example.test/'+'&'.repeat(1990),author:'A',text:'"'.repeat(1000),sourceTemplate:'"'.repeat(800)+'{source}'}));
  const caption=MediaLatchPosts.render(row);assert(caption.text.length<=4096 && caption.html.length>30000);
  await assert.rejects(r.runtime.schedule(row.id,row.revision,'queue'),/POST_FORMAT_LIMIT/);
  assert.equal((await r.store.get(row.id)).state,'draft');assert.equal(r.alarms.size,0);assert.equal(r.sends.length,0);
 }
 {
  const r=rig(),a=await r.draft(),b=await r.draft();
  await r.store.change(a.id,p=>{p.state='scheduled';p.scheduledAt=r.now+50000000;p.channel='-1009999999999';return p;});
  const scheduled=await r.runtime.schedule(b.id,b.revision,'queue');assert.equal(scheduled.scheduledAt,r.now+7200000);
 }
 {
  const r=rig(),a=await r.draft(),b=await r.draft();
  const [first,second]=await Promise.all([r.runtime.schedule(a.id,a.revision,'queue'),r.runtime.schedule(b.id,b.revision,'queue')]);
  assert.deepEqual([first.scheduledAt,second.scheduledAt].sort(),[r.now+7200000,r.now+14400000]);assert.equal(r.sends.length,0);
  await r.runtime.runDue();assert.equal(r.sends.length,0);
  await assert.rejects(r.engine.publish(first.id,target,first.revision),/POST_BUSY/);
  await assert.rejects(r.engine.publish(first.id,target,first.revision,first.scheduledAt),/POST_CHANGED/);
  const restarted=MediaLatchPostRuntime.create(r.options);await restarted.arm();assert.equal(r.alarms.get('medialatch-posts').when,first.scheduledAt);
  r.now=second.scheduledAt+99999;await Promise.all([restarted.runDue(),restarted.runDue()]);assert.equal(r.sends.length,2);assert.equal((await r.store.get(first.id)).state,'published');assert.equal(r.alarms.size,0);
  await restarted.runDue();assert.equal(r.sends.length,2);
 }
 {
  const r=rig(),a=await r.draft();await assert.rejects(r.runtime.schedule(a.id,a.revision,'at',r.now),/POST_SCHEDULE_INVALID/);assert.equal((await r.store.get(a.id)).state,'draft');
  const p=await r.runtime.schedule(a.id,a.revision,'at',r.now+60000);await assert.rejects(r.runtime.unschedule(p.id,p.revision-1),/POST_CHANGED/);
  const cancelled=await r.runtime.unschedule(p.id,p.revision);assert.equal(cancelled.state,'draft');assert.equal(r.alarms.size,0);r.now+=60001;await r.runtime.runDue();assert.equal(r.sends.length,0);
 }
 {
  const r=rig(),a=await r.draft(),p=await r.runtime.schedule(a.id,a.revision,'at',r.now+60000);r.account='987654321';r.now=p.scheduledAt;await r.runtime.runDue();const row=await r.store.get(p.id);assert.equal(row.state,'draft');assert.equal(row.error,'CLOUD_ACCOUNT_CHANGED');assert.equal(r.sends.length,0);await r.runtime.runDue();assert.equal(r.sends.length,0);
 }
 {
  const r=rig(),a=await r.draft();r.failAlarm=true;await assert.rejects(r.runtime.schedule(a.id,a.revision,'queue'),/POST_SCHEDULE_ALARM/);assert.equal((await r.store.get(a.id)).state,'draft');assert.equal(r.sends.length,0);
 }
 {
  const r=rig(),a=await r.draft(),p=await r.runtime.schedule(a.id,a.revision,'queue');r.lost=true;r.now=p.scheduledAt;await r.runtime.runDue();const row=await r.store.get(p.id);assert.equal(row.state,'uncertain');assert.equal(row.error,'EXPORT_UNCERTAIN');await r.runtime.runDue();assert.equal(r.sends.length,1);await assert.rejects(r.runtime.schedule(row.id,row.revision,'queue'),/POST_CHANGED/);
 }
 {
  const r=rig(),preferences={};r.options.preferences={get:async()=>structuredClone(preferences),set:async value=>Object.assign(preferences,value)};const runtime=MediaLatchPostRuntime.create(r.options);
  await runtime.saveDefaults(target.root,{signatureText:'[Main](https://t.me/main)',authorLinkText:'*****'});assert.equal((await runtime.defaults(target.root)).signatureText,'[Main](https://t.me/main)');assert.equal((await r.store.all()).length,0);assert.equal(r.sends.length,0);
 }
 console.log('PASS posting212 schedule: durable order, restart/late wakeup, exact revisions, cancellation, account changes, alarm failure and no uncertain retry');
 {
  const r=rig(true),a=await r.draft(),b=await r.draft(),c=await r.draft();
  const when=r.now+3600000,first=await r.runtime.schedule(a.id,a.revision,'at',when);
  assert.equal(first.state,'remote_scheduled');assert.equal(first.publishedAt,undefined);assert.equal(first.scheduledAt,when);
  assert.deepEqual(r.sends,[{method:'MTProto',publishDate:when/1000}]);assert.equal(r.alarms.size,0);
  assert.equal(r.queueReads.length,0,'a specific time does not read the queue');
  const manual=when+3600000;r.remoteQueue.push({at:manual});
  const next=await r.runtime.schedule(b.id,b.revision,'queue');assert.equal(next.scheduledAt,manual+7200000);
  assert.deepEqual(r.queueReads,[{...target,issuer:'mtproto:10001'}]);
  r.now=next.scheduledAt+1000;await MediaLatchPostRuntime.create(r.options).runDue();assert.equal(r.sends.length,2);
  await assert.rejects(r.runtime.publish(first.id,first.revision),/POST_BUSY/);
  r.lost=true;await assert.rejects(r.runtime.schedule(c.id,c.revision,'queue'),/EXPORT_UNCERTAIN/);
  const uncertain=await r.store.get(c.id);assert.equal(uncertain.state,'uncertain');assert(Number.isSafeInteger(uncertain.scheduledAt));
  await assert.rejects(r.runtime.markPublished(c.id,uncertain.revision),/POST_BUSY/);
 }
 {
  const r=rig(true),a=await r.draft(),b=await r.draft(),c=await r.draft();
  await r.runtime.schedule(a.id,a.revision,'at',r.now+5*3600000);
  r.remoteQueue.length=0;
  r.queueUnavailable=true;
  await assert.rejects(r.runtime.schedule(b.id,b.revision,'queue'),/CLOUD_UNAVAILABLE/);
  assert.equal((await r.store.get(b.id)).state,'draft');assert.equal(r.sends.length,1);
  r.queueUnavailable=false;
  const [first,second]=await Promise.all([r.runtime.schedule(b.id,b.revision,'queue'),r.runtime.schedule(c.id,c.revision,'queue')]);
  assert.equal(first.scheduledAt,r.now+7200000,'a manually removed remote post leaves no stale slot');
  assert.equal(second.scheduledAt,first.scheduledAt+7200000,'concurrent native +2h sends occupy different slots');
 }
 {
  const r=rig(),p=await r.draft();
  await assert.rejects(r.engine.publish(p.id,target,p.revision,undefined,r.now+60000),/POST_SCHEDULE_INVALID/);
  assert.equal(r.sends.length,0);
 }
 {
  const r=rig(),p=await r.draft();
  const row=await r.runtime.save(p.id,{...MediaLatchPosts.edits(p),text:'',signatureText:'Channel signature',publishMode:'media'},p.revision);
  await assert.rejects(r.runtime.schedule(row.id,row.revision,'queue'),/POST_NO_MEDIA/);
  assert.equal(r.alarms.size,0);assert.equal(r.sends.length,0);
 }
 {
  const r=rig(true),channel=target.root,signatureText='[Archive](https://t.me/archive)';
  for(let i=1;i<=22;i++){
   const p=await r.runtime.begin({workspace:true,editorChannel:channel});
   if(i>1)assert.equal(p.signatureText,signatureText);
   assert.deepEqual(p.items,[]);assert.equal(p.text,'');assert.equal(p.source,'');
   const draft=await r.runtime.save(p.id,{...MediaLatchPosts.edits(p),text:'Post '+i,publishMode:'text',signatureText,spoiler:true},p.revision);
   if(i%2)await r.runtime.publish(draft.id,draft.revision);else assert.equal((await r.runtime.schedule(draft.id,draft.revision,'queue')).state,'remote_scheduled');
   const rows=await r.store.all(),working=rows.filter(row=>row.state==='draft');
   assert.equal(rows.length,2);assert.equal(working.length,1);assert.notEqual(working[0].id,draft.id);
   assert.equal(working[0].signatureText,signatureText);assert.equal(working[0].text,'');
   assert.equal(working[0].spoiler,false,'a new post starts without the previous media spoiler');
  }
  assert.equal(r.sends.length,22,'workspace renewal does not send another publication');
  console.log('PASS workspace renewal: 22 confirmed direct and scheduled posts reuse one working slot');
 }
 await telegramAdapterChecks();
 {
  const r=rig(),a=await r.draft(),ids=[1,2].map(n=>'job-post-00000000-0000-4000-8000-'+String(n).padStart(12,'0'));
  const p=await r.store.change(a.id,p=>{p.publishMode='media';p.items=ids.map((id,i)=>({id,index:i,state:i?'ready':'failed',name:'a.png',mime:'image/png',size:3}));p.excludedItems=[ids[0]];return p});
  const scheduled=await r.runtime.schedule(p.id,p.revision,'queue');assert.deepEqual(scheduled.excludedItems,[ids[0]]);assert.equal(scheduled.state,'scheduled');assert.equal(r.sends.length,0);
  const draft=await r.runtime.unschedule(p.id,scheduled.revision),off=await r.runtime.save(draft.id,{...MediaLatchPosts.edits(draft),excludedItems:ids},draft.revision);await assert.rejects(r.runtime.schedule(off.id,off.revision,'queue'),/POST_NO_MEDIA/);
 }
})().catch(e=>{console.error(e);process.exitCode=1});
