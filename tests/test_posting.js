'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
require('../lib/vk');require('../lib/cloud_destination');require('../lib/cloud_http');require('../lib/cloud_telegram');require('../lib/feedback');require('../lib/posting_store');require('../lib/posting');require('../worker/posting');
const idb=require('./helpers/idb.cjs'),{json}=require('./helpers/cloud_fakes.cjs');
const TOKEN='123456789:'+ 'a'.repeat(35),CHAT='-1001234567890';
const target={kind:'cloud',provider:'telegram',account:'123456789',issuer:'botapi:123456789',root:CHAT,delivery:'media'};
const uuid=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
function rig(options={}){
 const database=idb(),store=MediaLatchPosts.database(database),files=new Map(),calls=[],tokenForces=[];let seq=0,mode='ok',stageError=false,removeError=false,tokenReads=0,forceError='CLOUD_RECONNECT_REQUIRED';
 const fetch=async(url,init)=>{assert(url.startsWith('https://api.telegram.org/bot'+TOKEN+'/'));assert.equal(init.credentials,'omit');assert.equal(init.redirect,'error');const method=url.split('/').at(-1),body=init.body instanceof FormData?init.body:JSON.parse(init.body);calls.push({method,body});
  if(mode==='preflight')throw Error('private provider error');
  if(mode==='unauthorized'||mode==='unauthorizedUpload'&&method.startsWith('send'))return json(401,{ok:false,error_code:401});
  if(method==='getMe')return json(200,{ok:true,result:{id:123456789,is_bot:true,username:'testbot'}});
  if(method==='getChat')return json(200,{ok:true,result:{id:Number(CHAT),type:'channel',title:'Test'}});
  if(method==='getChatMember')return json(200,{ok:true,result:{user:{id:123456789},status:'administrator',can_post_messages:true}});
  if(mode==='network')throw Error('private provider error');if(mode==='rate')return json(429,{ok:false,error_code:429});
  const message=(type,file)=>({message_id:++seq,chat:{id:Number(CHAT)},...(type?{[type]:type==='photo'?[{file_id:'photo',width:20,height:30}]:{file_id:'f',file_name:file.name,file_size:file.size,width:20,height:30}}:{}),media_group_id:mode==='badGroup'?String(seq):'album-1'});
  if(method.startsWith('send'))await options.onSend?.(method,body);
  if(method==='sendMessage')return json(200,{ok:true,result:message()});
  if(method==='sendMediaGroup')return json(200,{ok:true,result:JSON.parse(body.get('media')).map(m=>message(m.type,body.get(m.media.slice(9))))});
  const type={sendPhoto:'photo',sendVideo:'video',sendAnimation:'animation',sendDocument:'document'}[method];assert(type);return json(200,{ok:true,result:message(type,body.get(type))});
 };
 const engine=MediaLatchPosting.create({store,id:()=>uuid(++seq),now:()=>++seq,http:MediaLatchCloudHttp.createHttp({fetch}),fetch,optimizePhoto:async()=>mode==='optimize'?new Blob([new Uint8Array(1000)],{type:'image/jpeg'}):null,token:async(t,force)=>{assert.deepEqual(t,{...target,delivery:t.delivery});tokenForces.push(force===true);if(force===true)throw Error(forceError);if(mode==='tokenLost'&&++tokenReads===4)throw Error('CLOUD_RECONNECT_REQUIRED');return TOKEN;},stage:async j=>{assert(j.maxBytes<=50000000);if(stageError)throw Error('INVALID_MEDIA');const blob=new Blob(['verified bytes'],{type:j.expectedMime});files.set(j.id,blob);return {size:blob.size,mime:blob.type};},file:async id=>files.get(id),verify:async i=>files.get(i.id)?.size===i.size,remove:async id=>{if(removeError)throw Error('STORAGE_FAILED');files.delete(id);},stop:async()=>{},...options.engine});
 const status=async()=>({providers:[{id:'telegram',state:'connected',channel:CHAT,delivery:'media'}]});
 const runtime=MediaLatchPostRuntime.create({store,id:()=>uuid(++seq),now:()=>++seq,status,target:async(ch,delivery)=>{assert.equal(ch,CHAT);return {...target,delivery};},...options.runtime,request:async(action,m)=>{
   if(action==='STAGING_POST_CAPTURE')return {fileId:await engine.prepare(m.id,m.job)};
   if(action==='STAGING_POST_LIST'){await options.beforeList?.();return {drafts:await engine.list(m.live,m.abandoned)};}
   if(action==='STAGING_POST_PUBLISH'){await engine.publish(m.id,m.target,m.revision,m.scheduledAt,m.publishAt,m.secondaryTarget);return {success:true};}
   if(action==='STAGING_POST_REMOVE'){await engine.remove(m.id,m.revision,m.expectedState);return {success:true};}
   if(action==='STAGING_REMOVE'){if(removeError)throw Error('STORAGE_FAILED');files.delete(m.id);return {success:true};}throw Error(action);
 }});
 const begin=async(types=['image/png'])=>{const p=await runtime.begin({source:'https://x.com/author/status/123?secret=signed#part',text:'plain <b>art</b>',count:types.length,collecting:true});for(const mime of types)await runtime.capture(p.id,{source:'https://cdn.example/original',filename:'site/name.'+(mime==='video/mp4'?'mp4':mime==='image/gif'?'gif':'png'),expectedMime:mime});await runtime.finish(p.id);return store.get(p.id);};
 return {database,store,engine,runtime,files,calls,tokenForces,begin,set forceError(v){forceError=v},set mode(v){mode=v},set stageError(v){stageError=v},set removeError(v){removeError=v}};
}
(async()=>{
 {
  const r=rig();
  const text=await r.runtime.begin({workspace:true,textOnly:true});
  assert.equal((await r.store.get(text.id)).publishMode,'text');
  const media=await r.runtime.save(text.id,{...text,text:'Keep this',publishMode:'media'},text.revision);
  const reopened=await r.runtime.begin({workspace:true,textOnly:true});
  assert.equal(reopened.id,media.id);
  assert.equal(reopened.revision,media.revision);
  assert.equal(reopened.publishMode,'media');
  assert.equal(reopened.text,'Keep this');
  assert.equal(r.calls.length,0);
 }
 {
  let arrive,release;
  const arrived=new Promise(resolve=>{arrive=resolve;}),reply=new Promise(resolve=>{release=resolve;});
  const r=rig({beforeList:async()=>{arrive();await reply;}});
  const id='post-'+uuid(97);
  const abandoned=await r.store.change(id,()=>({id,state:'draft',collecting:true,revision:1,items:[]}));
  const list=r.runtime.list();
  await arrived;
  let timer;
  try{
   const row=await Promise.race([
    r.runtime.begin({workspace:true,collecting:true,count:1,source:'https://x.com/qa/status/1',capture:'live'}),
    new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('LIST blocked the next inline capture')),400);})
   ]);
   const file=await r.runtime.capture(row.id,{filename:'image.png',expectedMime:'image/png'});
   release();
   const rows=await list;
   assert.equal(rows.find(p=>p.id===abandoned.id).error,'POST_INTERRUPTED');
   assert.equal(rows.find(p=>p.id===row.id).collecting,true,'Late LIST cannot recover a capture admitted after its snapshot');
   await r.runtime.finish(row.id);
   assert.equal((await r.store.get(row.id)).items[0].state,'ready');
   assert(r.files.has(file.slice(5)));
  }finally{clearTimeout(timer);release();await list.catch(()=>{});}
  console.log('PASS delayed draft recovery interrupts only abandoned work and never fences a new inline capture');
 }
 {
  const reached=Promise.withResolvers(),release=Promise.withResolvers();
  let arrived=0;
  const r=rig({engine:{remove:async()=>{if(++arrived===1){reached.resolve();await release.promise;}}}});
  const id='post-'+uuid(98);
  await r.store.change(id,()=>({id,state:'draft',revision:1,items:[],garbage:[{id:'job-post-'+uuid(99)}]}));
  const first=r.engine.list();await reached.promise;
  const second=r.engine.list();
  await new Promise(resolve=>setImmediate(resolve));
  release.resolve();await Promise.all([first,second]);
  const row=await r.store.get(id);
  assert.equal(arrived,1,'Overlapping LIST recovery removes the same OPFS item only once');
  assert.equal(row.revision,2,'Overlapping LIST recovery retires the same item only once');
  assert.deepEqual(row.garbage,[]);
  console.log('PASS overlapping draft reads serialize OPFS recovery without bumping revisions twice');
 }
 {
  const P=MediaLatchPosts,source='https://x.com/artist/status/123';
  let vkPayload;
  const r=rig({
    engine:{vk:()=>({publish:async(_files,text,mark,options)=>{await mark();vkPayload={text,options};return [42];}})},
    runtime:{target:async(channel,delivery)=>channel===CHAT?{...target,delivery}:{provider:'vk',root:channel,account:'42',issuer:'vk:test',delivery}},
  });
  for(const [authorLinkText,expected] of [['Cred: {author}','Cred: Artist'],['*****','Author: Artist'],['','Author: Artist']]){
    const draft={text:'',source,author:'Artist',authorLinkText,includeSource:false,embedTarget:'source'};
    assert.equal(P.render(draft).html,expected);
    assert.equal(P.vkCaption(draft),expected);
    assert.equal(P.render(draft).linkPreview.is_disabled,true);
    assert.equal(P.render({...draft,author:''}).text,'');
    assert.ok(P.vkCaption({...draft,includeSource:true}).includes(source));
  }
  let draft=await r.begin();
  draft=await r.runtime.save(draft.id,{...draft,text:'',includeSource:false,vkNativeSource:true,authorLinkText:'Cred: {author}',secondaryChannel:'vk:-42'},draft.revision);
  await r.runtime.publish(draft.id,draft.revision);
  assert.equal(r.calls.find(call=>call.method==='sendPhoto').body.get('caption'),'Cred: author');
  assert.equal(vkPayload.text,'Cred: author');
  assert.equal(vkPayload.options.copyright,'');
  console.log('PASS plain author credit: bot and VK payloads in a pair, fallback, source embed and native URL suppression');
 }
 {
  const P=MediaLatchPosts,r=rig(),originalText='Original caption';
  const legacy=P.presetFormat({authorLinkText:'{author}'});
  assert.equal(legacy.tags,undefined);
  assert.equal(legacy.copySourceText,undefined);
  await r.runtime.saveDefaults(CHAT,{includeSource:false,copySourceText:false,tags:'#Hoyo #hoyoverse'});
  const blank=await r.runtime.begin({workspace:true});
  assert.equal(blank.tags,'#Hoyo #hoyoverse');
  const capture=await r.runtime.begin({workspace:true,collecting:true,count:1,capture:'copy-test',originalText,tags:'#hoyo #Art'});
  assert.equal(capture.id,blank.id,'default tags leave the workspace available for inline capture');
  assert.equal(capture.includeSource,false);
  assert.equal(capture.text,'');
  assert.equal(capture.tags,'#Hoyo #hoyoverse #Art');
  let draft=await r.runtime.finish(capture.id);
  assert.equal(P.sourceTextEdit(draft,true).text,originalText);
  draft=await r.runtime.save(draft.id,{...draft,...P.sourceTextEdit(draft,true)},draft.revision);
  assert.equal(P.sourceTextEdit(draft,false).text,'');
  draft=await r.runtime.save(draft.id,{...draft,text:'Manual',tags:'#Custom'},draft.revision);
  assert.equal(P.sourceTextEdit(draft,false).text,undefined);
  assert.equal(draft.text,'Manual');
  assert.equal((await r.runtime.defaults(CHAT)).tags,'#Hoyo #hoyoverse');
  const presets=await r.runtime.savePreset({name:'Fixture',channel:CHAT,value:{includeSource:false,copySourceText:false,tags:'#Custom'},makeDefault:true});
  assert.equal(presets.items[0].format.tags,'#Custom');
  assert.equal((await r.runtime.draftDefaults(CHAT)).tags,'#Custom');
  await r.runtime.rememberTiming(CHAT,'queue');
  await r.runtime.rememberTiming('vk:-42','now');
  assert.deepEqual(await r.runtime.timing(),{value:'now',channels:{[CHAT]:'queue','vk:-42':'now'}});
  assert.throws(()=>r.runtime.rememberTiming(CHAT,'at'),/POST_INVALID/);
  console.log('PASS draft formatting defaults: reversible copied caption, manual edits, case-insensitive tags and durable now/queue');
 }
 {
  const db=idb(),store=MediaLatchPosts.database(db),id='post-'+uuid(900),source='https://x.com/a/status/900',secondary='-1001234567891';
  await store.change(id,()=>({id,source,channel:CHAT,state:'published',revision:1,publishedAt:100,items:[],secondary:{channel:secondary,state:'pending'}}),100);
  await store.change(id,p=>{p.secondary={channel:secondary,state:'published',manualPublishedAt:100};p.revision++;return p;},100);
  assert.equal(await store.priorPublication(source,CHAT,100),100);
  assert.equal(await store.priorPublication(source,secondary,100),100);
  console.log('PASS secondary receipt: atomic source/channel confirmation even at the primary timestamp');
 }
 {
  const base={text:'',includeSource:true,delivery:'media',channel:CHAT};
  const legacy={...base,watermarkText:'x'.repeat(70),watermarkPosition:'obsolete',watermarkOpacity:0.5};
  for(const project of [MediaLatchPosts.edits,MediaLatchPosts.defaults,MediaLatchPosts.presetFormat])assert.deepEqual(project(legacy),project(base));
  assert.throws(()=>MediaLatchPosts.edits({...base,secondaryChannel:CHAT}),/POST_INVALID/);
  console.log('PASS legacy posting data: ignore retired draft and preset properties');
 }
 {
  const vkTarget={kind:'cloud',provider:'vk',root:'vk:-987654',issuer:'vk:fixture',account:'123',delivery:'media'};
  let allowed=false,issuer=vkTarget.issuer,vkMode='before',id;
  const events=[];
  const r=rig({onSend:async(_,body)=>{
    assert.equal(body.get('photo').type,'image/png');
    assert.equal(await body.get('photo').text(),'verified bytes');
    const row=await r.store.get(id);
    assert.equal(row.maybe,true);assert.equal(row.secondary.state,'pending');
    events.push('telegram');
  },engine:{vk:()=>({publish:async(uploads,_,mark)=>{
    const row=await r.store.get(id);
    assert.equal(row.state,'published');assert.equal(row.secondary.state,'sending');
    await assert.rejects(r.engine.remove(id,row.revision,'any'),/POST_BUSY/);
    assert.equal(uploads[0].mime,'image/png');assert.equal(await uploads[0].blob.text(),'verified bytes');
    if(vkMode==='before')throw Error('VK_CAPTCHA');
    await mark();assert.equal((await r.store.get(id)).secondary.maybe,true);
    events.push('vk');
    if(vkMode==='after')throw Error('connection lost');
    return [345];
  }})},runtime:{target:async(ch,delivery)=>{
    if(ch===vkTarget.root){if(!allowed)throw Error('VK_DESTINATION');return {...vkTarget,issuer,delivery};}
    return {...target,delivery};
  }}});
  const create=async()=>{const draft=await r.begin();id=draft.id;return r.runtime.save(id,{...draft,secondaryChannel:vkTarget.root},draft.revision);};
  let row=await create(),original=r.files.get(row.items[0].id);
  await assert.rejects(r.runtime.publish(id,row.revision),/VK_DESTINATION/);
  assert.equal(events.length,0);assert.equal((await r.store.get(id)).revision,row.revision);
  allowed=true;await r.runtime.publish(id,row.revision);
  row=await r.store.get(id);
  assert.equal(row.state,'published');assert.equal(row.secondary.state,'failed');assert.equal(row.secondary.error,'VK_CAPTCHA');
  await assert.rejects(r.engine.remove(id,row.revision,'published'),/POST_CHANGED/);
  assert.deepEqual(events,['telegram']);
  assert.equal(r.files.get(row.items[0].id),original);
  const primaryReceipt=row.messageIds;
  issuer='vk:changed';await assert.rejects(r.runtime.publish(id,row.revision),/CLOUD_ACCOUNT_CHANGED/);
  issuer=vkTarget.issuer;vkMode='ok';await r.runtime.publish(id,row.revision);
  row=await r.store.get(id);
  assert.deepEqual(events,['telegram','vk']);assert.deepEqual(row.messageIds,primaryReceipt);
  assert.equal(row.secondary.state,'published');
  assert.equal(await r.store.priorPublication(row.source,CHAT,row.updatedAt),row.publishedAt);
  assert.equal(await r.store.priorPublication(row.source,vkTarget.root,row.updatedAt),row.secondary.publishedAt);
  await assert.rejects(r.runtime.publish(id,row.revision),/POST_BUSY/);

  row=await create();vkMode='after';
  await r.runtime.publish(id,row.revision);row=await r.store.get(id);
  assert.equal(row.secondary.state,'uncertain');assert.equal(row.secondary.error,'EXPORT_UNCERTAIN');
  await r.store.change(id,p=>{p.secondary.state='sending';p.revision++;return p;});
  row=(await r.engine.list()).find(p=>p.id===id);
  assert.equal(row.secondary.state,'uncertain');assert.equal(row.state,'published');
  await assert.rejects(r.runtime.publish(id,row.revision),/POST_BUSY/);
  const confirmed=await r.runtime.markPublished(id,row.revision,'secondary');
  assert.equal(confirmed.secondary.state,'published');assert.equal(confirmed.secondary.messageIds,undefined);
  assert.deepEqual(events,['telegram','vk','telegram','vk']);
  console.log('PASS cross-post: preflight, original photos, primary receipt, restart, pinned second retry and manual confirmation');
 }
 {
  const r=rig(),draft=await r.begin(),change=r.store.change,all=r.store.all;
  let acknowledged,resumePublish,read,resumeList;
  const atAck=new Promise(resolve=>{acknowledged=resolve;}),finishPublish=new Promise(resolve=>{resumePublish=resolve;});
  const atSnapshot=new Promise(resolve=>{read=resolve;}),finishList=new Promise(resolve=>{resumeList=resolve;});
  r.store.change=async(...args)=>{if(args[2]!==undefined){acknowledged();await finishPublish;}return change(...args);};
  let reads=0;r.store.all=async()=>{reads++;return all();};
  assert.equal((await r.engine.list())[0].id,draft.id);assert.equal(reads,1,'steady-state list uses one IndexedDB snapshot');
  r.store.all=all;
  const pending=r.engine.publish(draft.id,target,draft.revision);
  let listing;
  try{
   await atAck;
   assert.equal((await r.engine.list()).find(p=>p.id===draft.id).state,'sending');
   r.store.all=async()=>{const snapshot=await all();r.store.all=all;read();await finishList;return snapshot;};
   listing=r.engine.list();
   await atSnapshot;resumePublish();
   const published=await pending;resumeList();
   assert.equal(published.state,'published');
   assert.deepEqual((await listing).find(p=>p.id===draft.id),published);
   assert.equal(await r.store.priorPublication(draft.source,CHAT,published.publishedAt),published.publishedAt);
   await assert.rejects(change(draft.id,()=>draft),/POST_CHANGED/);
   await assert.rejects(change(draft.id,row=>({...row,state:'uncertain',revision:row.revision+1})),/POST_CHANGED/);
  }finally{resumePublish();resumeList();await Promise.allSettled([pending,listing]);}
 }
 console.log('PASS publication: live and stale list snapshots cannot roll back the confirmed state and receipt');
 {
  const r=rig(),source='https://x.com/renamed/status/123';
  const p=await r.begin();
  const row=await r.engine.publish(p.id,target,p.revision);
  assert.equal(row.state,'published');
  assert.equal(await r.store.priorPublication(source,CHAT,row.publishedAt),row.publishedAt);
  assert.equal(await r.store.priorPublication(source,'-1001234567891',row.publishedAt),null);
  assert.equal(await r.store.priorPublication(source,CHAT,row.publishedAt+180*86400000),null);
  assert.equal(await r.store.priorPublication('https://cdn.example/123.jpg',CHAT,row.publishedAt),null);
  const opened=await r.runtime.begin({source:'https://x.com/author/status/124',text:'A different post'});
  const next=await r.runtime.save(opened.id,{...MediaLatchPosts.edits(opened),publishMode:'text'},opened.revision);
  r.mode='network';
  const uncertain=await r.engine.publish(next.id,target,next.revision);
  assert.equal(uncertain.state,'uncertain');
  assert.equal(await r.store.priorPublication(next.source,CHAT,row.publishedAt+100),null);
  await assert.rejects(r.runtime.markPublished(next.id,uncertain.revision-1),/POST_CHANGED/);
  await assert.rejects(r.runtime.markPublished(p.id,row.revision),/POST_BUSY/);
  const sendCount=r.calls.length,marked=await r.runtime.markPublished(next.id,uncertain.revision);
  assert.equal(marked.state,'published');assert(Number.isSafeInteger(marked.manualPublishedAt));
  assert.equal(marked.messageIds,undefined);assert.equal(marked.publishedAt,undefined);
  await assert.rejects(r.runtime.markPublished(next.id,uncertain.revision),/POST_CHANGED/);
  await assert.rejects(r.runtime.publish(next.id,marked.revision),/POST_BUSY/);
  assert.equal(r.calls.length,sendCount);
  assert.equal(await r.store.priorPublication(next.source,CHAT,marked.manualPublishedAt),marked.manualPublishedAt);
  console.log('PASS manual publication: exact revision, retained duplicate receipt and no second send or fabricated message ID');
  const denied=rig(),pending=await denied.begin();
  denied.database.onPut=value=>{if(value.id==='post-receipts-v1')denied.database.fail=true;};
  const recovered=await denied.engine.publish(pending.id,target,pending.revision);
  assert.equal(recovered.state,'uncertain');
  assert.equal(await denied.store.priorPublication(pending.source,CHAT,recovered.updatedAt),null);
 }
 console.log('PASS publication hint: validated publication, stable source identity, channel isolation, expiry and uncertain exclusion');
 {
  const db=idb(),store=MediaLatchPosts.database(db);let seq=600,allowed=true;const sent=[];
  const runtime=MediaLatchPostRuntime.create({store,id:()=>uuid(++seq),status:async()=>({providers:[{id:'telegram',state:'connected',channel:CHAT,delivery:'media'}]}),target:async(channel,delivery)=>{if(!allowed||channel!==CHAT)throw Error('CLOUD_CHANNEL_INVALID');return {...target,delivery}},request:async(...args)=>{sent.push(args);throw Error('UNEXPECTED_SEND')}});
  const old=await runtime.begin({text:'old concrete caption',source:'https://x.com/a/status/1',capture:'preset-reuse'});
  const legacyFormat={...old,author:'specific author',spoiler:true,signatureText:'Channel',authorLinkText:'*****'};
  delete legacyFormat.sourceTemplate;
  let library=await runtime.savePreset({name:'Collector',channel:CHAT,value:legacyFormat});
  const preset=library.items[0];assert(preset.id.startsWith('preset-'));assert.equal(preset.format.spoiler,true);assert(!JSON.stringify(library).includes('old concrete caption'));assert(!JSON.stringify(library).includes('specific author'));assert(!JSON.stringify(library).includes('https://x.com/a/status/1'));
  assert.equal(preset.format.authorLinkText,'*****');assert(!('items' in preset.format)&&!('text' in preset.format)&&!('source' in preset.format));
  await runtime.saveDefaults(CHAT,{...old,sourceTemplate:'By {author}: {source}'});
  await runtime.defaultPreset(CHAT,preset.id);assert.notEqual((await runtime.defaults(CHAT)).signatureText,'Channel','editing channel defaults still reads the independent base style');const fresh=await runtime.begin({text:'new caption',source:'https://x.com/b/status/2'});assert.equal(fresh.spoiler,true);assert.equal(fresh.text,'new caption');assert.equal(fresh.author,'b');
  assert.equal(fresh.sourceTemplate,'By {author}: {source}');
  const edited=await runtime.save(fresh.id,{...fresh,sourceTemplate:'From {source}'},fresh.revision);
  assert.equal(edited.sourceTemplate,'From {source}');assert.equal((await runtime.defaults(CHAT)).sourceTemplate,'By {author}: {source}');
  const reused=await runtime.begin({capture:'preset-reuse'});assert.equal(reused.id,old.id);assert.equal(reused.spoiler,false);assert.equal(reused.text,'old concrete caption');
  const restart=MediaLatchPosts.database(db);assert.equal((await restart.presets()).defaults[CHAT],preset.id);
  const count=(await store.all()).length;await runtime.removePreset(preset.id);assert.deepEqual(await store.presets(),{items:[],defaults:{}});assert.equal((await store.all()).length,count);assert.equal((await store.get(fresh.id)).spoiler,true);
  for(let i=0;i<25;i++)await runtime.savePreset({name:'Preset '+i,channel:CHAT,value:old});
  assert.equal((await restart.presets()).items.length,25);
  const before=await store.presets();db.fail=true;await assert.rejects(runtime.removePreset(before.items[0].id),/STORAGE_FAILED/);assert.deepEqual(await store.presets(),before);
  allowed=false;await assert.rejects(runtime.savePreset({name:'Denied',channel:CHAT,value:old}),/CLOUD_CHANNEL_INVALID/);assert.deepEqual(await store.presets(),before);
  for(const bad of [{...before,items:[{...before.items[0],id:[before.items[0].id]}]},{...before,defaults:{[CHAT]:'preset-'+uuid(999)}},{...before,items:[{...before.items[0],format:null}]}])assert.throws(()=>MediaLatchPosts.presetLibrary(bad),/POST_PRESET_INVALID/);
  await assert.rejects(runtime.savePreset({name:'Scoped',channel:CHAT,value:old},{id:old.id,revision:old.revision+1}),/POST_CHANGED/);assert.deepEqual(sent,[]);
  console.log('PASS UI259 unlimited private presets, safe format projection, default vs reused draft, denied targets and transactional failure retention');
 }

 {
  const db=idb(),store=MediaLatchPosts.database(db);let seq=850,channel=CHAT;
  const runtime=MediaLatchPostRuntime.create({store,id:()=>uuid(++seq),status:async()=>({providers:[{id:'telegram',state:'connected',channel,delivery:'media'}]}),target:async()=>target});
  const original=await runtime.begin({source:'https://x.com/old/status/11'});
  await runtime.saveDefaults(CHAT,{sourceTemplate:'Legacy {source}',signatureText:'Old signature'});
  const style={...original,sourceTemplate:'Art: {author}\n{source}',signatureText:'Archive',signatureUrl:'https://t.me/fixture',authorLinkText:'*****'};
  const library=await runtime.savePreset({name:'Archive',channel:CHAT,value:style,makeDefault:true});
  const preset=library.items[0];assert.equal(library.defaults[CHAT],preset.id);
  assert.equal((await MediaLatchPosts.database(db).presets()).items[0].format.sourceTemplate,style.sourceTemplate);
  const fresh=await runtime.begin({source:'https://x.com/new/status/22',text:'Fresh post'});
  assert.equal(fresh.sourceTemplate,style.sourceTemplate);assert.equal(fresh.signatureText,'Archive');assert.equal(fresh.author,'new');
  const rendered=MediaLatchPosts.render(fresh);assert.match(rendered.html,/https:\/\/t\.me\/fixture/);assert.match(rendered.html,/https:\/\/x\.com\/new\/status\/22/);
  assert.equal((await runtime.draftDefaults(CHAT)).signatureText,'Archive');assert.equal((await runtime.draftDefaults(CHAT)).sourceTemplate,style.sourceTemplate);
  assert.equal((await store.get(original.id)).sourceTemplate,original.sourceTemplate);
  channel='-1009999999999';const other=await runtime.begin();assert.equal(other.signatureText,'');assert.equal(other.sourceTemplate,'');
  await assert.rejects(runtime.savePreset({name:'Scoped',channel:CHAT,value:style,makeDefault:true},{id:original.id,revision:original.revision}),/FORBIDDEN/);
  await runtime.savePreset({presetId:preset.id,name:'Archive',channel:CHAT,value:{...style,sourceTemplate:'',includeSource:false}});
  channel=CHAT;const cleared=await runtime.begin();assert.equal(cleared.sourceTemplate,'');assert.equal(cleared.includeSource,false);assert.equal((await runtime.draftDefaults(CHAT)).includeSource,false);
  console.log('PASS Telegram channel template: atomic default, dynamic source, signature, account-scoped selection and explicit clearing');
 }

 {
  const r=rig(),p=await r.begin(),change=r.store.change;let failures=0;
  r.store.change=async(...args)=>{if(r.calls.some(c=>c.method==='sendPhoto')&&failures++<2)throw Error('STORAGE_FAILED');return change(...args)};
  await assert.rejects(r.engine.publish(p.id,target,p.revision),/STORAGE_FAILED/);assert.equal((await r.store.get(p.id)).state,'sending');
  await r.engine.list();const recovered=await r.store.get(p.id);assert.equal(recovered.state,'uncertain');assert.equal(recovered.error,'EXPORT_UNCERTAIN');assert.equal(r.files.size,1);
  await assert.rejects(r.engine.publish(p.id,target,recovered.revision),/POST_BUSY/);assert.equal(r.calls.filter(c=>c.method==='sendPhoto').length,1);
  console.log('PASS posting215: failed terminal persistence recovers as uncertain on reread, keeps originals and cannot duplicate a sent post');
 }
 {
  const signal=AbortSignal.abort(),client=MediaLatchCloudTelegram.createTelegram({signal,token:()=>{throw Error('must not read token')},fetch:()=>{throw Error('must not fetch')}});
  await assert.rejects(client.identity(),e=>e.message==='CANCELLED'&&e.notSent===true);
 }
 {
  const r=rig(),p=await r.begin();r.mode='tokenLost';const failed=await r.engine.publish(p.id,target,p.revision);
  assert.equal(failed.state,'draft');assert.equal(failed.error,'CLOUD_RECONNECT_REQUIRED');assert(!r.calls.some(c=>c.method.startsWith('send')));assert.equal(r.files.size,1);
  console.log('PASS posting215: losing a token after channel checks but before fetch keeps the unsent draft retryable');
 }
 {
  const r=rig(),p=await r.begin(),bytes=[...r.files];r.mode='preflight';
  const failed=await r.engine.publish(p.id,target,p.revision);assert.equal(failed.state,'draft');assert.equal(failed.error,'CLOUD_UNAVAILABLE');assert.equal(failed.maybe,false);
  assert.deepEqual(await r.store.get(p.id),failed);assert.deepEqual([...r.files],bytes);assert(!r.calls.some(c=>c.method.startsWith('send')));
  r.mode='ok';const done=await r.engine.publish(p.id,target,failed.revision);assert.equal(done.state,'published');assert.equal(done.error,'');assert.equal(r.calls.filter(c=>c.method==='sendPhoto').length,1);
  console.log('PASS posting215: preflight failure returns the saved draft and preserves originals; an explicit healthy retry publishes once');
 }
 {
  const r=rig(),p=await r.begin();assert.equal(r.calls.length,0,'capture never publishes');assert.equal(p.source,'https://x.com/author/status/123');assert.equal(p.items[0].state,'ready');assert.equal(p.items[0].name,'name.png');
  const saved=await r.runtime.save(p.id,{text:'Edited',includeSource:true,channel:CHAT,delivery:'media'},p.revision);await assert.rejects(r.runtime.save(p.id,{text:'stale',includeSource:false,channel:CHAT,delivery:'media'},p.revision),/POST_CHANGED/);
  await r.engine.publish(p.id,target,saved.revision);const done=await r.store.get(p.id);assert.equal(done.state,'published');assert.equal(done.messageIds.length,1);
  const post=r.calls.find(c=>c.method==='sendPhoto');assert(post);assert.equal(post.body.get('caption'),'Edited\n\nhttps://x.com/author/status/123');assert.equal(post.body.get('parse_mode'),'HTML');
  await assert.rejects(r.engine.publish(p.id,target,done.revision),/POST_BUSY/);assert.equal(r.calls.filter(c=>c.method.startsWith('send')).length,1);
  await r.runtime.remove(p.id,done.revision,'published');assert.equal((await r.store.all()).length,0);assert.equal(r.files.size,0);
 }
 console.log('PASS drafts: private persistence, exact edits/revisions, no sends during capture, explicit native post, no repost and cleanup');
 {
  const r=rig(),p=await r.begin(),other=await r.begin(),file=p.items[0].id;
  await assert.rejects(r.runtime.remove(p.id,p.revision-1,'any'),/POST_CHANGED/);
  await assert.rejects(r.runtime.remove(p.id,p.revision,'published'),/POST_CHANGED/);
  assert.deepEqual(await r.store.get(p.id),p);assert(r.files.has(file));
  const leased=await r.engine.reserve(p.id,{name:'local.png',size:10,mime:'image/png'},p.revision);
  await assert.rejects(r.runtime.remove(p.id,leased.revision),/POST_BUSY/);
  const ready=await r.engine.commit(p.id,leased.upload.id,true);
  r.removeError=true;
  await assert.rejects(r.runtime.remove(p.id,ready.revision),/STORAGE_FAILED/);
  const retry=await r.store.get(p.id);
  assert.equal(retry.state,'deleting');assert(r.files.has(file));assert.deepEqual(await r.store.get(other.id),other);
  r.removeError=false;
  await r.runtime.remove(p.id,retry.revision);
  assert(!(await r.store.get(p.id)));assert(!r.files.has(file));assert(r.files.has(other.items[0].id));
  const published=await r.engine.publish(other.id,target,other.revision);
  await assert.rejects(r.runtime.remove(other.id,published.revision),/POST_CHANGED/);
  assert.equal((await r.store.get(other.id)).state,'published');
  console.log('PASS scoped removal: stale and leased drafts are protected, interrupted cleanup retries, other drafts and published records remain');
 }
 for(const [types,expected] of [[['image/png','video/mp4'],['photo','video']],[['image/gif','image/png'],['document','document']]]){
  const r=rig(),p=await r.begin(types);await r.engine.publish(p.id,target,p.revision);assert.equal((await r.store.get(p.id)).state,'published');const call=r.calls.find(c=>c.method==='sendMediaGroup');const media=JSON.parse(call.body.get('media'));assert.deepEqual(media.map(m=>m.type),expected);assert.equal(media[0].caption,'plain &lt;b&gt;art&lt;/b&gt;\n\nAuthor: <a href="https://x.com/author">author</a>');assert.equal(media[0].parse_mode,'HTML');assert(!media[1].caption);
 }
 console.log('PASS Telegram album: one mutation, first caption, native photo/video and explicit document fallback');
 for(const [types,delivery,expected] of [
  [['image/png'],'media',true],[['image/png','video/mp4'],'media',true],
  [['image/png'],'document',false],[['image/png','image/gif'],'media',false],
 ]){
  const r=rig(),p=await r.begin(types),row=await r.runtime.save(p.id,{...MediaLatchPosts.edits(p),delivery,telegramCaptionAbove:true},p.revision);
  assert.equal(MediaLatchPosts.presetFormat(row).telegramCaptionAbove,true);
  await r.runtime.publish(row.id,row.revision);
  const call=r.calls.find(c=>c.method.startsWith('send'));
  if(call.method==='sendMediaGroup'){
   const media=JSON.parse(call.body.get('media'));assert.equal(media[0].show_caption_above_media===true,expected);assert.equal(media[1].show_caption_above_media,undefined);
  }else assert.equal(call.body.get('show_caption_above_media')==='true',expected);
 }
 console.log('PASS Telegram caption placement: single media, album and document fallback');
 {
  const r=rig(),p=await r.begin(['image/png','image/gif','image/png']),originals=[...r.files],excludedItems=[p.items[0].id,p.items[1].id];
  const saved=await r.runtime.save(p.id,{...MediaLatchPosts.edits(p),excludedItems,buttonText:'Source',buttonUrl:'https://example.org/'},p.revision);
  assert.deepEqual(MediaLatchPosts.selectedItems(saved).map(i=>i.id),[p.items[2].id]);
  assert.deepEqual(MediaLatchPosts.edits(await r.store.get(p.id)).excludedItems,excludedItems);
  await r.engine.publish(saved.id,target,saved.revision);assert.equal((await r.store.get(p.id)).state,'published');
  const sends=r.calls.filter(c=>c.method.startsWith('send'));assert.equal(sends.length,1);assert.equal(sends[0].method,'sendPhoto','excluded GIF cannot force selected photo into a document album');
  assert.deepEqual([...r.files],originals,'unselected staged bytes are retained');assert.equal((await r.store.get(p.id)).items.length,3);
 }
 {
  const r=rig(),p=await r.begin(['image/png','image/png']),base=MediaLatchPosts.edits(p),unknown='job-post-'+uuid(99999);
  for(const excludedItems of [[unknown],[p.items[0].id,p.items[0].id],['../../other']])await assert.rejects(r.runtime.save(p.id,{...base,excludedItems},p.revision),/POST_INVALID/);
  const saved=await r.runtime.save(p.id,{...base,excludedItems:p.items.map(i=>i.id)},p.revision);
  await assert.rejects(r.engine.publish(saved.id,target,saved.revision),/POST_NO_MEDIA/);assert.equal(r.calls.length,0);
  const restored=await r.runtime.save(saved.id,{...MediaLatchPosts.edits(saved),excludedItems:[]},saved.revision);assert.equal(MediaLatchPosts.selectedItems(restored).length,2);assert.equal(r.files.size,2);
  const empty=await r.runtime.save(restored.id,{...MediaLatchPosts.edits(restored),excludedItems:restored.items.map(i=>i.id),publishMode:'text'},restored.revision);
  await r.engine.publish(empty.id,target,empty.revision);assert.equal(r.calls.find(c=>c.method.startsWith('send')).method,'sendMessage');
 }
 {
  const r=rig(),p=await r.begin(['image/png','image/png']);await r.store.change(p.id,x=>{x.items[0].state='failed';return x});
  const saved=await r.runtime.save(p.id,{...MediaLatchPosts.edits(p),excludedItems:[p.items[0].id]},p.revision);
  await r.engine.publish(saved.id,target,saved.revision);assert.equal((await r.store.get(p.id)).state,'published');assert.equal(r.calls.find(c=>c.method.startsWith('send')).method,'sendPhoto');
 }
 console.log('PASS posting214 selection: exact subset, preserved bytes, invalid IDs/all-off rejection, re-include, text-only and excluded failure');
 {
  const r=rig(),p=await r.runtime.begin({collecting:true,count:3,selectedIndex:1});
  for(const index of [2,0,1])await r.runtime.capture(p.id,{index,filename:'frame-'+index+'.png',expectedMime:'image/png'});
  await r.runtime.finish(p.id);const ready=await r.store.get(p.id);assert.equal(MediaLatchPosts.selectedItems(ready)[0].index,1);assert.equal(MediaLatchPosts.selectedItems(ready).length,1);assert.equal(ready.items.length,3);assert.equal(r.files.size,3);assert.equal(r.calls.length,0);
  await assert.rejects(r.runtime.begin({count:2,selectedIndex:2}),/POST_INVALID/);
 }
 for(const kind of ['single','text','album']){
  const r=rig(),p=await r.begin(kind==='album'?['image/png','image/png']:['image/png']),saved=await r.runtime.save(p.id,{...MediaLatchPosts.edits(p),publishMode:kind==='text'?'text':'media',buttonText:'View source',buttonUrl:'https://example.org/art'},p.revision);
  if(kind==='album'){await assert.rejects(r.engine.publish(saved.id,target,saved.revision),/POST_BUTTON_ALBUM/);assert.equal(r.calls.length,0);assert.equal((await r.store.get(p.id)).state,'draft');}
  else{await r.engine.publish(saved.id,target,saved.revision);const call=r.calls.find(c=>c.method.startsWith('send')),markup=call.body instanceof FormData?JSON.parse(call.body.get('reply_markup')):call.body.reply_markup;assert.deepEqual(markup,{inline_keyboard:[[{text:'View source',url:'https://example.org/art'}]]});assert.equal(r.calls.filter(c=>c.method.startsWith('send')).length,1);}
 }
 for(const mode of ['optimize','fallback','document','mixed']){
  const r=rig(),p=await r.begin(mode==='mixed'?['image/png','image/gif']:['image/png']),original=new Blob([new Uint8Array(10000001)],{type:'image/png'});r.files.set(p.items[0].id,original);let ready=await r.store.change(p.id,x=>{x.items[0].size=original.size;return x});
  r.mode=mode==='optimize'||mode==='mixed'?'optimize':'ok';if(mode==='document')ready=await r.runtime.save(p.id,{...MediaLatchPosts.edits(ready),delivery:'document'},ready.revision);
  await r.engine.publish(p.id,{...target,delivery:ready.delivery},ready.revision);assert.equal(r.files.get(p.items[0].id),original);const done=await r.store.get(p.id);assert.equal(done.state,'published');assert.equal(done.optimizedPhotos.length,mode==='optimize'?1:0);
  const call=r.calls.find(c=>c.method.startsWith('send'));assert.equal(call.method,mode==='optimize'?'sendPhoto':mode==='mixed'?'sendMediaGroup':'sendDocument');if(mode==='optimize')assert.equal(call.body.get('photo').size,1000);else if(mode!=='mixed')assert.equal(call.body.get('document').size,original.size);
 }
 console.log('PASS posting212: one-message URL buttons reject albums before sending; photo copies preserve originals and document/album fallbacks');
 {
  const r=rig(),p=await r.begin(),saved=await r.runtime.save(p.id,{...MediaLatchPosts.edits(p),publishMode:'text',includeSource:false,text:'<a href="https://example.org/?a=1&amp;b=2">Art</a>',textFormat:'links',embedTarget:'signature',signatureText:'Channel',signatureUrl:'https://t.me/channel',embedSmall:false,embedAbove:true},p.revision);
  const staged=r.files.size;
  // Text-only publishing must not need the staged bytes; the draft retains their references.
  r.files.clear();await r.engine.publish(p.id,target,saved.revision);const done=await r.store.get(p.id);assert.equal(done.state,'published');assert.equal(done.items.length,staged);
  const sends=r.calls.filter(c=>c.method.startsWith('send'));assert.equal(sends.length,1);assert.equal(sends[0].method,'sendMessage');assert.equal(sends[0].body.parse_mode,'HTML');assert.deepEqual(sends[0].body.link_preview_options,{is_disabled:false,url:'https://t.me/channel',prefer_small_media:false,prefer_large_media:true,show_above_text:true});
 }
 for(const mode of ['text','media']){
  const r=rig(),p=await r.begin(),saved=await r.runtime.save(p.id,{...MediaLatchPosts.edits(p),publishMode:mode,embedTarget:'none',hideLinkPreview:false},p.revision);await r.engine.publish(p.id,target,saved.revision);const send=r.calls.find(c=>c.method.startsWith('send'));assert(send);
  if(mode==='text')assert.deepEqual(send.body.link_preview_options,{is_disabled:true});else assert.equal(send.body.get('link_preview_options'),null,'media captions do not accept webpage options');
 }
 {
  const r=rig(),p=await r.begin(),saved=await r.runtime.save(p.id,{...MediaLatchPosts.edits(p),publishMode:'text',embedTarget:'custom',embedUrl:'https://example.org/embed',text:'Preview this link',includeSource:false},p.revision);
  await r.engine.publish(p.id,target,saved.revision);const send=r.calls.find(c=>c.method==='sendMessage');assert.equal(send.body.link_preview_options.url,'https://example.org/embed');assert(!send.body.text.includes('https://example.org/embed'));
  const denied=rig(),q=await denied.begin(),empty=await denied.runtime.save(q.id,{...MediaLatchPosts.edits(q),publishMode:'text',embedTarget:'custom',embedUrl:''},q.revision);
  await assert.rejects(denied.engine.publish(q.id,target,empty.revision),/POST_EMBED_INVALID/);assert.equal(denied.calls.length,0);assert.equal((await denied.store.get(q.id)).state,'draft');
 }
 {
  const r=rig(),p=await r.begin(),saved=await r.runtime.save(p.id,{...MediaLatchPosts.edits(p),publishMode:'text'},p.revision);r.mode='network';await r.engine.publish(p.id,target,saved.revision);const row=await r.store.get(p.id);assert.equal(row.state,'uncertain');await assert.rejects(r.engine.publish(p.id,target,row.revision),/POST_BUSY/);assert.equal(r.calls.filter(c=>c.method==='sendMessage').length,1);
 }
 console.log('PASS posting209 delivery: text-only explicit webpage options, no byte reads, no options on media and lost replies stay duplicate-blocked');
 {
  const r=rig(),p=await r.begin();r.mode='network';await r.engine.publish(p.id,target,p.revision);const uncertain=await r.store.get(p.id);assert.equal(uncertain.state,'uncertain');await assert.rejects(r.engine.publish(p.id,target,uncertain.revision),/POST_BUSY/);assert.equal(r.calls.filter(c=>c.method==='sendPhoto').length,1);
  const restart=MediaLatchPosting.create({store:r.store});const sending={...uncertain,state:'sending',maybe:true};await r.store.change(p.id,()=>sending);await restart.list([]);assert.equal((await r.store.get(p.id)).state,'uncertain');
 }
 {
  const r=rig(),p=await r.begin();r.mode='rate';await r.engine.publish(p.id,target,p.revision);const failed=await r.store.get(p.id);assert.equal(failed.state,'draft');assert.equal(failed.error,'CLOUD_RATE_LIMIT');r.mode='ok';await r.engine.publish(p.id,target,failed.revision);assert.equal((await r.store.get(p.id)).state,'published');
 }
 {
  const r=rig(),p=await r.begin(['image/png','video/mp4']);r.mode='badGroup';await r.engine.publish(p.id,target,p.revision);assert.equal((await r.store.get(p.id)).state,'uncertain');
 }
 console.log('PASS failure/restart: known rejection retry, lost reply and malformed acknowledgement stay duplicate-blocked');
 {
  const r=rig(),p=await r.runtime.begin();const long=await r.runtime.save(p.id,{text:'x'.repeat(4097),includeSource:false,channel:CHAT,delivery:'media',publishMode:'text'},p.revision);await assert.rejects(r.engine.publish(p.id,target,long.revision),/POST_TEXT_LIMIT/);assert.equal(r.calls.length,0);
  for(let i=1;i<20;i++)await r.runtime.begin();await assert.rejects(r.runtime.begin(),/POST_LIMIT/);
 }
 {
  const r=rig();r.stageError=true;const p=await r.runtime.begin({collecting:true});await assert.rejects(r.runtime.capture(p.id,{filename:'a.png',expectedMime:'image/png'}),/INVALID_MEDIA/);await r.runtime.finish(p.id);assert.equal((await r.store.get(p.id)).items[0].state,'failed');assert.equal(r.files.size,0);assert.equal(r.calls.length,0);
 }
 console.log('PASS limits and preparation failures: no publish, no leaked file, editable retained draft');
 {
  const r=rig({engine:{vk:()=>assert.fail('VK must not be contacted')}}),p=await r.runtime.begin();
  const vk={...target,provider:'vk',root:'vk:-42',issuer:'vk:fixture'};
  const other={...target,root:'-1001234567891'};
  for(const [first,second] of [[vk,target],[target,vk],[other,target]]){
   const draft=await r.runtime.save(p.id,{...MediaLatchPosts.edits(p),platform:first.provider,channel:first.root,secondaryChannel:second.root,text:'x'.repeat(4095),signatureText:'123',publishMode:'text'},(await r.store.get(p.id)).revision);
   assert.equal(MediaLatchPosts.publication(draft,target).text.length,4100);
   await assert.rejects(r.engine.publish(draft.id,first,draft.revision,undefined,undefined,second),/POST_TEXT_LIMIT/);
   assert.equal((await r.store.get(draft.id)).revision,draft.revision);
  }
  for(const provider of [target,vk])for(const delivery of ['media','document']){
   const draft=await r.runtime.save(p.id,{...MediaLatchPosts.edits(p),platform:provider.provider,channel:provider.root,text:'',signatureText:'Channel signature',delivery},(await r.store.get(p.id)).revision);
   await assert.rejects(r.engine.publish(draft.id,{...provider,delivery},draft.revision),/POST_NO_MEDIA/);
  }
  assert.equal(r.calls.length,0);
  const item={id:'file',state:'ready',name:'image.png',mime:'image/png'};
  for(const provider of [target,vk]){
   const draft={...p,publishMode:'media',items:[item],text:'x'.repeat(provider.provider==='vk'?15895:1024)};
   assert.equal(MediaLatchPosts.publication(draft,provider).error,'');
   assert.equal(MediaLatchPosts.publication({...draft,text:draft.text+'x'},provider).error,'POST_TEXT_LIMIT');
   assert.equal(MediaLatchPosts.publication({...draft,excludedItems:[item.id]},provider).error,'POST_NO_MEDIA');
   assert.equal(MediaLatchPosts.publication({...draft,items:Array(10).fill(item)},provider).error,'');
   assert.equal(MediaLatchPosts.publication({...draft,items:Array(11).fill(item)},provider).error,'POST_ALBUM_LIMIT');
   assert.equal(MediaLatchPosts.publication({...draft,publishMode:'text',text:' '},provider).error,'POST_TEXT_REQUIRED');
  }
  console.log('PASS PR 1 publication validation: VK↔Telegram, Telegram+Telegram, rendered limits and 0/1/10/11 files');
 }
 {
  const commands=fs.readFileSync(require('node:path').join(__dirname,'../worker/posting_commands.js'),'utf8');
  let listener,called=0,refreshed=0;
  const prefs={},env={chrome:{runtime:{id:'own',getURL:p=>'chrome-extension://own/'+p,onMessage:{addListener:f=>listener=f}},storage:{local:{get:async defaults=>({...defaults,...prefs}),set:async values=>Object.assign(prefs,values)}}},pushInlineCloudCapabilities:async()=>{},vkAccounts:{status:async()=>({state:'disconnected',channels:[]})},cloudAccounts:{refreshTelegramChannels:async()=>{refreshed++;},status:async()=>({providers:[]})},posts:{timing:async()=>undefined,rememberSourceCopy:async()=>{},list:async()=>{called++;return []}}};vm.runInNewContext(commands,env);
  for(const url of ['https://x.com/author/status/123','chrome-extension://own/popup/quick.html','chrome-extension://own/popup/preview.html','chrome-extension://own/offscreen.html']){let r;assert.equal(listener({action:'POSTS_LIST'},{id:'own',url},v=>r=v),false);assert.equal(r.error,'FORBIDDEN');}assert.equal(called,0);assert.equal(refreshed,0);
  const fromEditor=message=>new Promise(resolve=>listener(message,{id:'own',url:'chrome-extension://own/popup/popup.html#posting'},resolve));
  const fromPopup=message=>new Promise(resolve=>listener(message,{id:'own',url:'chrome-extension://own/popup/quick.html'},resolve));
  env.postingDestinationKey='fixtureDestination';
  env.preferredPostingChannel=async()=>prefs.fixtureDestination?.channel;
  env.popupPostingTarget=async channel=>{if(channel!=='vk:-42')throw Error('VK_DESTINATION');return {channel,connection:'private-fixture-digest'};};
  const selectDestination={action:'POSTS_POPUP_DESTINATION',channel:'vk:-42'};
  assert.equal((await fromEditor(selectDestination)).error,'FORBIDDEN');
  assert.equal((await fromPopup({...selectDestination,channel:'vk:-99'})).error,'VK_DESTINATION');
  assert.equal((await fromPopup(selectDestination)).channel,'vk:-42');
  assert.equal((await fromPopup({action:selectDestination.action})).channel,'vk:-42');
  assert.equal(prefs.saveBackend,undefined);
  const r=await fromEditor({action:'POSTS_LIST'});assert.equal(r.success,true);assert.equal(r.copySourceText,true);assert.equal(called,1);assert.equal(refreshed,1);
  assert.equal((await fromEditor({action:'POSTS_SOURCE_TEXT',enabled:false})).success,true);
  assert.equal((await fromEditor({action:'POSTS_LIST'})).copySourceText,false);
  assert.equal((await fromEditor({action:'POSTS_SOURCE_TEXT',enabled:'true'})).error,'POST_INVALID');
  const draftId='post-00000000-0000-4000-8000-000000000123',token='1'.repeat(36);
  env.chrome.runtime.getURL=path=>`chrome-extension://${path==='popup/preview.html'?'dynamic':'own'}/${path}`;
  const embedded={id:'own',url:'chrome-extension://own/popup/preview.html',tab:{id:9},frameId:3};
  env.postOverlays={authorize:async(message,sender)=>{if(sender!==embedded||message.token!==token)throw Error('FORBIDDEN');return draftId;}};
  const changeTextPreference=(sender,id)=>new Promise(resolve=>listener({action:'POSTS_SOURCE_TEXT',token,id,enabled:true},sender,resolve));
  assert.equal((await changeTextPreference({id:'own',url:'https://x.com/artist/status/123'},draftId)).error,'FORBIDDEN');
  assert.equal((await changeTextPreference(embedded,'post-00000000-0000-4000-8000-000000000456')).error,'FORBIDDEN');
  assert.equal((await changeTextPreference(embedded,draftId)).success,true);
  assert.equal((await fromEditor({action:'POSTS_LIST'})).copySourceText,true);
  const destinations=[];
  env.MediaLatchPosts=MediaLatchPosts;
  env.MediaLatchCloud=MediaLatchCloud;
  env.cloudAccounts.postingTarget=async root=>{assert.equal(root,CHAT);return {provider:'telegram',root};};
  const readHistory=(m,sender)=>new Promise(resolve=>listener(m,sender,resolve));
  env.cloudAccounts.telegramHistory=async(target,scheduled,offset)=>{
    assert.equal(target.root,CHAT);assert.equal(scheduled,false);assert.equal(offset,5);
    return {items:[{key:'post:5',at:1800000000000,text:'Telegram post',image:'',url:''}],next:null};
  };
  env.vkAccounts.publicationPage=async(channel,scheduled,offset)=>{
    assert.equal(channel,'vk:-42');assert.equal(scheduled,true);assert.equal(offset,0);
    return {items:[{key:'post:6',at:1800000000000,text:'VK post',image:'',url:''}],next:null};
  };
  const history={action:'POSTS_PUBLICATION_HISTORY',channel:CHAT,scheduled:false,offset:5};
  assert.equal((await fromEditor(history)).items[0].text,'Telegram post');
  assert.equal((await fromEditor({...history,channel:'vk:-42',scheduled:true,offset:0})).items[0].text,'VK post');
  assert.equal((await fromEditor({...history,offset:-1})).error,'POST_INVALID');
  assert.equal((await readHistory({...history,id:draftId,token},embedded)).error,'FORBIDDEN');
  assert.equal((await readHistory(history,{id:'own',url:'chrome-extension://own/popup/popup.html',tab:{id:9},frameId:1})).error,'FORBIDDEN');
  env.postingTarget=async channel=>{if(![CHAT,'vk:-42'].includes(channel))throw Error('CLOUD_CHANNEL_INVALID');destinations.push(channel);};
  env.posts.begin=async input=>({channel:input?.editorChannel,textOnly:input.textOnly});
  assert.equal((await fromEditor({action:'POSTS_NEW',textOnly:true})).draft.textOnly,true);
  assert.equal((await fromEditor({action:'POSTS_NEW'})).draft.textOnly,false);
  for(const channel of [CHAT,'vk:-42'])assert.equal((await fromEditor({action:'POSTS_NEW',channel})).draft.channel,channel);
  assert.equal((await fromEditor({action:'POSTS_NEW',channel:'not-a-channel'})).error,'POST_INVALID');
  assert.equal((await fromEditor({action:'POSTS_NEW',channel:'vk:-43'})).error,'CLOUD_CHANNEL_INVALID');
  assert.deepEqual(destinations,[CHAT,'vk:-42']);
  env.posts.publish=async()=>{throw Error('EXPORT_UNCERTAIN')};const uncertain=await new Promise(resolve=>listener({action:'POSTS_PUBLISH'},{id:'own',url:'chrome-extension://own/popup/popup.html#posting'},resolve));assert.equal(uncertain.success,false);assert.equal(uncertain.error,'EXPORT_UNCERTAIN');
 }
 console.log('PASS posting IPC: content, toolbar, preview and offscreen cannot edit or publish drafts');
 {
  const bg=fs.readFileSync(require('node:path').join(__dirname,'../worker/download_jobs.js'),'utf8'),start=bg.indexOf('async function managedDownload('),end=bg.indexOf('// Post batches',start),source='https://pbs.twimg.com/media/exact?format=jpg&name=orig&sig=private';
  const r=rig(),draft=await r.runtime.begin({collecting:true,count:1}),records=new Map([['op-proof',{postUrl:'https://x.com/artist/status/123'}]]);let admission=true,captured;
  const env={URL,MediaLatchPosts,FeedbackLib:{safeAuthor:()=>null},MediaLatchSources:{allows:(url,page)=>{assert.equal(page,'https://x.com/artist/status/123');return admission}},postingStore:r.store,postingFeedback:records,posts:{capture:async(id,job)=>{assert.equal(id,draft.id);captured=job;return r.runtime.capture(id,job);}},cloudAccounts:{capture:()=>{throw Error('must use pinned draft')}},downloadManager:{enqueue:()=>{throw Error('draft must not enqueue a download')}},chrome:{downloads:{download:()=>{throw Error('draft must not export locally')}}}};
  vm.runInNewContext(bg.slice(start,end),env);
  const dest={kind:'posting',draftId:draft.id},opts={url:source,filename:'x/picture.jpg'};
  admission=false;await assert.rejects(env.managedDownload(opts,'op-proof','image/jpeg',50000000,'https://x.com/artist/status/123',undefined,dest),/INVALID_SOURCE/);assert.equal(captured,undefined);
  admission=true;await env.managedDownload(opts,'op-proof','image/jpeg',50000000,'https://x.com/artist/status/123',undefined,dest);assert.equal(captured.source,source,'preserve signed source exactly');assert.equal(records.size,0);await r.runtime.finish(draft.id);assert.equal((await r.store.get(draft.id)).items.length,1);assert.equal(r.calls.length,0);
 }
 console.log('PASS real acquisition adapter: admission before staging, exact signed URL, pinned draft, no download queue/export or Telegram send');
 {
  const bg=fs.readFileSync(require('node:path').join(__dirname,'../worker/selected_save.js'),'utf8'),start=bg.indexOf('const mediaSearch ='),end=bg.length,calls=[],destinations=new WeakMap();let handler,failed=false;
  const env={Number,posts:{begin:async meta=>{calls.push(['begin',meta]);return {id:'post-native'}},finish:async(id,error)=>calls.push(['finish',id,error])},inlineDestinations:destinations,onContextMenuClicked:async(info,tab)=>{calls.push(['save',info,tab,destinations.get(info)]);if(failed)throw Error('STALE_OWNER')},postOverlays:{open:async(id,sender)=>calls.push(['overlay',id,sender])},openPostingEditor:async()=>{throw Error('unexpected fallback')},flashBadge:async()=>{throw Error('unexpected error')},chrome:{contextMenus:{onClicked:{addListener:f=>handler=f}}}};
  env.FIND_ORIGINAL_MENU_ID='find-original-item';
  env.MediaLatchMediaSearch={create:()=>({openContext:async(info,tab)=>calls.push(['search',info,tab])})};
  env.resolveContextOwner=()=>{throw Error('unexpected admission')};
  env.MediaLatchSources={allows:()=>false};
  vm.runInNewContext(bg.slice(start,end),env);const info={menuItemId:'prepare-post-item',srcUrl:'https://cdn.example/a.jpg?sig=EXACT%2B',frameUrl:'https://site.example/post/123',mediaType:'image',frameId:2},tab={id:1,url:'https://site.example/'};
  await handler(info,tab);const save=calls.find(c=>c[0]==='save');assert.equal(save[1].srcUrl,info.srcUrl);assert.equal(save[1].frameId,2);assert.equal(save[1].menuItemId,'save-image-item');assert.equal(save[3].kind,'posting');assert.equal(save[3].draftId,'post-native');assert.equal(calls.find(c=>c[0]==='begin')[1].count,1);assert.equal(info.menuItemId,'prepare-post-item');assert(calls.some(c=>c[0]==='overlay'));
  calls.length=0;failed=true;await handler(info,tab);assert.equal(calls.find(c=>c[0]==='finish')[2],'POST_INTERRUPTED','the ordinary owner guard can refuse before any draft upload');
  calls.length=0;await handler({...info,mediaType:'page'},tab);assert.equal(calls.length,0);
  await handler({...info,menuItemId:env.FIND_ORIGINAL_MENU_ID},tab);
  assert.deepEqual(calls.map(c=>c[0]),['search']);assert.equal(calls[0][1].srcUrl,info.srcUrl);assert.equal(calls[0][1].frameId,2);
 }
 console.log('PASS posting214 native menu: exact selected source/frame through ordinary owner guard, private one-item destination and failed draft retention');
 {
  const r=rig(),p=await r.runtime.begin({collecting:true,count:2});await r.runtime.capture(p.id,{filename:'one.png',expectedMime:'image/png'});await r.runtime.finish(p.id);assert.equal((await r.store.get(p.id)).error,'POST_INTERRUPTED','partial capture warns instead of silently dropping media');
  const row=await r.runtime.begin({collecting:true});for(let i=0;i<10;i++)await r.runtime.capture(row.id,{filename:'a.png',expectedMime:'image/png'});await assert.rejects(r.runtime.capture(row.id,{filename:'eleventh.png'}),/POST_BUSY/);
  await r.store.change(row.id,d=>{d.items.forEach(i=>i.size=20000000);return d});const next=await r.runtime.begin({collecting:true});await assert.rejects(r.runtime.capture(next.id,{filename:'over-budget.png'}),/POST_LIMIT/);assert.equal(r.calls.length,0);
  const r2=rig(),p2=await r2.begin();const latest=await r2.store.get(p2.id);await r2.runtime.save(p2.id,{text:'changed',includeSource:false,channel:CHAT,delivery:'document'},latest.revision);await assert.rejects(r2.engine.publish(p2.id,target,latest.revision),/POST_CHANGED/);assert.equal(r2.calls.length,0);
 }
 {
  const r=rig(),p=await r.runtime.begin({collecting:true,count:3,selectedIndex:1});for(const index of [0,1])await r.runtime.capture(p.id,{index,filename:index+'.png',expectedMime:'image/png'});
  await r.engine.list([]);const recovered=await r.store.get(p.id);assert.equal(recovered.collecting,false);assert.equal(recovered.error,'POST_INTERRUPTED');assert.equal(recovered.captureIndex,undefined);assert.deepEqual(MediaLatchPosts.selectedItems(recovered).map(i=>i.index),[1]);assert.equal(recovered.items.length,2);assert.equal(r.files.size,2,'restart selection does not delete staged originals');assert.equal(r.calls.length,0);
 }
 console.log('PASS partial capture, durable numbered selection after restart, 10-file/200MB bounds and stale publish preflight');
 {
  const r=rig(),p=await r.begin(),saved=await r.runtime.save(p.id,{text:'unseen new text',includeSource:false,channel:CHAT,delivery:'media'},p.revision);await assert.rejects(r.runtime.publish(p.id,p.revision),/POST_CHANGED/);assert.equal(r.calls.length,0);
  r.removeError=true;await assert.rejects(r.runtime.dropItem(p.id,saved.items[0].id,saved.revision),/STORAGE_FAILED/);const retained=await r.store.get(p.id);assert.equal(retained.items[0].state,'failed');assert(retained.items[0].size>0);assert(r.files.has(retained.items[0].id));await assert.rejects(r.runtime.publish(p.id,retained.revision),/POST_BUSY/);
  r.removeError=false;await r.runtime.dropItem(p.id,retained.items[0].id,retained.revision);assert.equal((await r.store.get(p.id)).items.length,0);assert.equal(r.files.size,0);
 }
 {
  const r=rig(),p=await r.runtime.begin({collecting:true,count:2});for(const index of [1,0])await r.runtime.capture(p.id,{index,filename:index+'.png',expectedMime:'image/png'});await r.runtime.finish(p.id);const row=await r.store.get(p.id);assert.deepEqual(row.items.map(i=>i.name),['0.png','1.png']);await r.runtime.publish(p.id,row.revision);const album=JSON.parse(r.calls.find(c=>c.method==='sendMediaGroup').body.get('media'));assert.equal(album[0].media,'attach://file0');assert.equal(r.calls.find(c=>c.method==='sendMediaGroup').body.get('file0').name,'0.png');
 }
 {
  const r=rig(),p=await r.begin();r.mode='unauthorized';
  const out=await r.engine.publish(p.id,target,p.revision);
  assert.equal(out.state,'draft');assert.equal(out.error,'CLOUD_RECONNECT_REQUIRED');assert.deepEqual(r.tokenForces,[false,true],'argon230: HTTP 401 during publication forces token invalidation so the account transitions to reconnect');
 }
 for(const [forced,error] of [['CLOUD_ACCOUNT_CHANGED','CLOUD_ACCOUNT_CHANGED'],['CLOUD_RECONNECT_REQUIRED','CLOUD_RECONNECT_REQUIRED'],['private invalidation failure','CLOUD_RECONNECT_REQUIRED']]){
  const r=rig(),p=await r.begin();r.mode='unauthorizedUpload';r.forceError=forced;
  const out=await r.engine.publish(p.id,target,p.revision);
  assert.equal(out.state,'draft','review233: known401 rejection remains retryable, not uncertain');assert.equal(out.error,error,'review233: preserve account change without exposing raw invalidation errors');
  assert.deepEqual(r.tokenForces.slice(-2),[false,true]);assert.equal(r.calls.filter(c=>c.method.startsWith('send')).length,1,'review233: no hidden retry or duplicate send');
 }

 {
  const r=rig(),p=await r.begin(['image/webp','image/png']);r.mode='optimize';await r.engine.publish(p.id,target,p.revision);
  const row=await r.store.get(p.id),send=r.calls.find(c=>c.method==='sendMediaGroup');assert.equal(row.optimizedPhotos.length,1);assert.equal(send.body.get('file0').type,'image/jpeg');assert.equal(r.files.get(p.items[0].id).type,'image/webp');
  for(const mode of ['disabled','document']){const t=rig(),q=await t.begin(['image/webp']);t.mode='optimize';const saved=await t.runtime.save(q.id,{...MediaLatchPosts.edits(q),optimizePhotos:mode!=='disabled',delivery:mode==='document'?'document':'media'},q.revision);await t.engine.publish(q.id,{...target,delivery:saved.delivery},saved.revision);assert.equal((await t.store.get(q.id)).optimizedPhotos.length,0);}
 }
 {
  const calls=[],events=[];let failSecond=true,wallFailure=true;
  const vk=MediaLatchVK.publisher({channel:'vk:-42',fetch:async()=>json(200,{server:1,photo:'p',hash:'h'}),call:async(method)=>{calls.push(method);if(method==='photos.getWallUploadServer'){if(failSecond&&calls.filter(x=>x===method).length===2)throw Error('VK_UNAVAILABLE');return {upload_url:'https://pu.vk.com/upload'};}if(method==='photos.saveWallPhoto')return [{owner_id:-42,id:calls.filter(x=>x===method).length}];if(method==='wall.post'){if(wallFailure)throw Object.assign(Error('VK_RATE_LIMIT'),{notSent:true});return {post_id:1};}throw Error(method);}});
  const r=rig(),p=await r.begin(['image/png','image/png']),vkt={provider:'vk',account:'42',root:'vk:-42',delivery:'media'},row=await r.store.change(p.id,x=>{x.channel=vkt.root;x.platform='vk';return x});
  const engine=MediaLatchPosting.create({store:r.store,now:Date.now,verify:async i=>r.files.get(i.id)?.size===i.size,file:async id=>r.files.get(id),vk:()=>vk});
  let out=await engine.publish(p.id,vkt,row.revision);assert.equal(out.state,'draft');assert.equal(out.items[0].vkUploaded.attachment,'photo-42_1');assert.equal(out.items[1].vkUploaded,undefined);assert(!calls.includes('wall.post'));
  failSecond=false;out=await engine.publish(p.id,vkt,out.revision);assert.equal(out.state,'draft');assert.equal(out.items[1].vkUploaded.attachment,'photo-42_2');assert.equal(calls.filter(x=>x==='photos.getWallUploadServer').length,3);
  wallFailure=false;out=await engine.publish(p.id,vkt,out.revision);assert.equal(out.state,'published');assert.equal(calls.filter(x=>x==='photos.getWallUploadServer').length,3);
  const file={blob:new Blob(['x']),name:'a.png',mime:'image/png',vkAttachment:'photo-42_9_key'};calls.length=0;
  await vk.publish([file],'text',async()=>events.push('mark'),{onAttachment:async()=>events.push('cache')});assert.deepEqual(calls,['wall.post']);assert.deepEqual(events,['mark']);
  calls.length=0;events.length=0;await assert.rejects(vk.publish([{...file,vkAttachment:'invalid'}],'text',async()=>events.push('mark'),{onAttachment:async()=>{events.push('cache');throw Error('storage')}}),/storage/);assert(!calls.includes('wall.post'));assert.deepEqual(events,['cache']);
 }
 {
  for(const mismatch of ['account','root','delivery','size','mime','attachment','transform']){
   const r=rig(),p=await r.begin(),vkt={provider:'vk',account:'42',root:'vk:-42',delivery:'media'},row=await r.store.change(p.id,x=>{x.channel=vkt.root;x.platform='vk';const i=x.items[0];i.vkUploaded={account:vkt.account,root:vkt.root,delivery:vkt.delivery,size:i.size,mime:i.mime,attachment:'photo-42_1'};i.vkUploaded[mismatch]=mismatch==='attachment'?'invalid':mismatch==='size'?i.size+1:'different';return x});let file;
   const engine=MediaLatchPosting.create({store:r.store,verify:async()=>true,file:async id=>r.files.get(id),vk:()=>({publish:async(files,text,mark)=>{file=files[0];await mark();return [1]}})});await engine.publish(p.id,vkt,row.revision);assert.equal(file.vkAttachment,undefined);
  }
  {const r=rig(),p=await r.begin(),vkt={provider:'vk',account:'42',root:'vk:-42',delivery:'media'},row=await r.store.change(p.id,x=>{x.channel=vkt.root;x.platform='vk';return x});let sends=0;const engine=MediaLatchPosting.create({store:r.store,verify:async()=>true,file:async id=>r.files.get(id),vk:()=>({publish:async(files,text,mark,options)=>{await options.onAttachment(0,'photo-42_1');await mark();sends++;throw Error('VK_UNAVAILABLE');}})});const out=await engine.publish(p.id,vkt,row.revision);assert.equal(out.state,'uncertain');assert.equal(out.error,'EXPORT_UNCERTAIN');assert.equal(out.items[0].vkUploaded.attachment,'photo-42_1');await assert.rejects(engine.publish(p.id,vkt,out.revision),/POST_BUSY/);assert.equal(sends,1);}
  const r=rig(),p=await r.begin(),old=p.items[0],row=await r.store.change(p.id,x=>{x.items[0].vkUploaded={attachment:'photo-42_1'};return x}),reserved=await r.engine.reserve(p.id,{name:'new.png',size:3,mime:'image/png',replace:old.id},row.revision);r.files.set(reserved.upload.id,new Blob(['new'],{type:'image/png'}));const done=await r.engine.commit(p.id,reserved.upload.id);assert.equal(done.items[0].vkUploaded,undefined);
 }
 console.log('PASS WebP conversion routing and VK durable upload cache');
 console.log('PASS independent review regressions: displayed-revision publication, durable cleanup retry and admitted album order');
})().catch(e=>{console.error(e);process.exitCode=1});
