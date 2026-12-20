'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
require('../lib/cloud_destination');require('../lib/feedback');require('../lib/posting_store');require('../lib/posting');require('../worker/posting');require('../lib/vk');require('../lib/vk_store');require('../worker/vk_accounts');
const idb=require('./helpers/idb.cjs'),VK=MediaLatchVK,P=MediaLatchPosts;
const json=data=>new Response(JSON.stringify(data),{headers:{'content-type':'application/json'}});
const token='vk.synthetic-user-token-0123456789',channel='vk:-42',target={provider:'vk',root:channel,account:'7',issuer:'vk:session',delivery:'media'};
{
  const caption=(url,label)=>P.vkCaption({text:'<a href="'+P.escape(url)+'">'+P.escape(label)+'</a>',textFormat:'links',includeSource:false});
  const url='https://vk.com/id123';assert.equal(caption(url,url),url);assert.equal(caption(url,'  '+url+'  '),url);
  for(const [url,mention] of [['https://vk.com/id123','id123'],['https://vk.ru/club456','club456'],['https://vk.com/public789','club789']])assert.equal(caption(url,'Автор'),`[${mention}|Автор]`);
  for(const label of ['[author]','author|label','https://example.org/author'])assert.equal(caption(url,label),label+' ('+url+')');
  for(const url of ['https://example.org/id123','https://vk.com.evil.test/id123','https://vk.com/wall-42_123'])assert.equal(caption(url,'Label'),'Label ('+url+')');
  assert.equal(P.vkCaption({text:'Body',includeSource:true,source:url,vkNativeSource:true}),'Body');
  const signature={signatureText:'[club42|Community] ✿ [Channel](https://t.me/example)',includeSource:false};
  assert.equal(P.vkCaption(signature),'[club42|Community] ✿ Channel (https://t.me/example)');
  assert.deepEqual(P.vkCaptionParts(signature).flat().filter(part=>part.url).map(({text,url})=>[text,url]),[['Community','https://vk.ru/club42'],['https://t.me/example','https://t.me/example']]);
  assert.equal(P.inline(signature.signatureText,true).text,'Community ✿ Channel');
  assert.equal(P.inline(signature.signatureText).text,'[club42|Community] ✿ Channel');
  assert.throws(()=>P.wrapLink(signature.signatureText,2,8,'https://example.test/','Overlap',true),/POST_LINK_INVALID/);
  console.log('PASS VK caption: raw link deduplication, native user/club mentions and safe fallback');
}
function storage(){const data={};return {data,async get(key){return typeof key==='string'?{[key]:data[key]}:{...data};},async set(values){Object.assign(data,structuredClone(values));},async remove(key){delete data[key];}};}
function authRig(){
  const local=storage(),session=storage(),database=idb(),vault=MediaLatchVKStore.create(local,database),calls=[],closed=[];let clock=1800000000000,badState=false,refreshes=0,userId=7,wallPage;
  const identity={getRedirectURL:()=> 'https://'+'a'.repeat(32)+'.chromiumapp.org/vk',async launchWebAuthFlow({url}){const u=new URL(url);assert.equal(u.origin,'https://id.vk.ru');assert.equal(u.searchParams.get('code_challenge_method'),'S256');assert.match(u.searchParams.get('code_challenge'),/^[\w-]{43}$/);return identity.getRedirectURL()+'?code=ok&device_id=device&state='+u.searchParams.get('state');}};
  const fetch=async(url,init)=>{
    calls.push({url,body:init.body});assert.equal(init.credentials,'omit');assert.equal(init.redirect,'error');
    const params=init.body;
    if(url==='https://id.vk.ru/oauth2/auth'){
      const refresh=params.get('grant_type')==='refresh_token';if(refresh)refreshes++;
      assert.equal(params.get('client_id'),'123');assert.equal(params.get('redirect_uri'),identity.getRedirectURL());assert.equal(params.get('device_id'),'device');
      if(!refresh)assert.match(params.get('code_verifier'),/^[a-f0-9]{64}$/);
      return json({state:badState?'wrong':params.get('state'),access_token:token+(refresh?'-renewed':''),refresh_token:'vk.synthetic-refresh-token',expires_in:3600,user_id:7});
    }
    assert.equal(new URL(url).origin,'https://api.vk.ru');assert.equal(params.get('v'),'5.199');
    if(url.endsWith('/users.get'))return json({response:[{id:userId,first_name:'Test',last_name:'Owner',photo_100:'https://avatar.userapi.com/a.jpg'}]});
    if(url.endsWith('/groups.get'))return json({response:{count:2,items:[{id:42,name:'Community',screen_name:'community',can_post:1},{id:43,name:'Read only',can_post:0}]}});
    if(url.endsWith('/wall.post'))return json({response:{post_id:99}});
    if(url.endsWith('/wall.get')){
      assert.equal(params.get('owner_id'),'-42');
      if(params.get('count')==='100'){
        assert.equal(params.get('filter'),'postponed');
        const offset=Number(params.get('offset')),count=101;
        const items=Array.from({length:Math.min(100,count-offset)},(_,i)=>({id:offset+i+1,owner_id:-42,date:1800000000+offset+i}));
        return json({response:{count,items}});
      }
      assert.equal(params.get('count'),'16');
      if(wallPage)return json({response:wallPage});
      const post={id:99,owner_id:-42,date:1800000000,text:'Published from VK',attachments:[{type:'photo',photo:{sizes:[{width:640,url:'https://example.test/tracker'},{width:320,url:'https://sun9-12.userapi.com/cover.jpg'}]}}]};
      return json({response:{count:3,items:[{...post,owner_id:-43},post]}});
    }
    if(url.endsWith('/wall.getById'))return json({response:{items:[{owner_id:-42,id:99,text:'old'}]}});
    if(url.endsWith('/wall.edit'))return json({response:{post_id:99}});
    throw Error(url);
  };
  const options={vault,session,identity,fetch,now:()=>clock,sleep:async ms=>{clock+=ms;},windows:{async create(){return {id:10,tabs:[{id:11}]};},async remove(id){closed.push(id);}},tabs:{async update(id,params){assert.equal(id,11);assert.match(params.url,/^https:\/\/oauth\.vk\.ru\/authorize\?/);}},alarms:{async create(){},async clear(){}}};
  return {local,session,database,vault,calls,closed,options,account:MediaLatchVKAccounts.create(options),advance:ms=>clock+=ms,set badState(v){badState=v;},get refreshes(){return refreshes;},set userId(v){userId=v;},set wallPage(v){wallPage=v;}};
}
function draftRig(scheduling={}){
  const store=P.database(idb()),files=new Map(),published=[];let seq=0,mode='ok';const now=()=>1800000000000;
  const engine=MediaLatchPosting.create({store,now,file:async id=>files.get(id),verify:async i=>files.get(i.id)?.size===i.size,remove:async id=>files.delete(id),vk:t=>({async publish(media,text,mark,options){published.push({t,media,text,options});await mark();if(mode==='lost')throw VK.fail('VK_UNAVAILABLE',false);if(mode==='denied')throw VK.fail('VK_PERMISSION');if(mode==='auth')throw VK.fail('VK_AUTH');return [98];}})});
  const runtime=MediaLatchPostRuntime.create({store,now,id:()=> '00000000-0000-4000-8000-'+String(++seq).padStart(12,'0'),status:async()=>({providers:[],vk:{state:'connected',channels:[{id:channel}]}}),target:async(ch,delivery)=>{assert.equal(ch,channel);return {...target,delivery};},alarms:{async create(){},async clear(){}},request:async(action,m)=>{assert.equal(action,'STAGING_POST_PUBLISH');const draft=await engine.publish(m.id,m.target,m.revision,m.scheduledAt,m.publishAt);if(!['published','remote_scheduled'].includes(draft.state))throw Error(draft.error);return {draft,success:true};},...scheduling});
  return {store,files,engine,runtime,published,set mode(v){mode=v;}};
}
async function queueChecks(){
  const maxDate=1800010000;
  async function queue({count,tail,firstPageLength=100}){
    const auth=authRig(),offsets=[],pauses=[];
    const account=MediaLatchVKAccounts.create({...auth.options,
      sleep:async ms=>{pauses.push(ms);auth.advance(ms);},
      fetch:async(url,init)=>{
        if(!url.endsWith('/wall.get'))return auth.options.fetch(url,init);
        assert.equal(init.body.get('filter'),'postponed');
        assert.equal(init.body.get('count'),'100');
        const offset=Number(init.body.get('offset'));offsets.push(offset);
        if(offset&&tail)return tail(offset);
        const items=Array.from({length:Math.min(offset?100:firstPageLength,count-offset)},(_,i)=>({
          id:offset+i+1,owner_id:-42,date:offset+i===(count<=100?17:217)?maxDate:1800000100+(i*37)%101,
        }));
        return json({response:{count,items}});
      },
    });
    await account.connect({accessToken:token});
    auth.advance(350);pauses.length=0;
    const r=draftRig({target:account.target,vkScheduledSlots:account.scheduledSlots});
    const empty=await r.runtime.begin();
    const draft=await r.runtime.save(empty.id,{...P.edits(empty),text:'Queue fixture',publishMode:'text'},empty.revision);
    return {...r,draft,offsets,pauses,schedule:()=>r.runtime.schedule(draft.id,draft.revision,'queue')};
  }
  for(const [count,offsets,pauses] of [[100,[0],[]],[235,[0,100,200],[350,350]]]){
    const r=await queue({count});
    assert.equal((await r.schedule()).scheduledAt,maxDate*1000+7200000);
    assert.deepEqual(r.offsets,offsets);
    assert.deepEqual(r.pauses,pauses);
    assert.equal(r.published.length,1);
  }
  for(const [tail,code,attempts] of [
    [()=>{throw new TypeError('Synthetic network failure');},'VK_UNAVAILABLE',3],
    [()=>json({error:{error_code:100}}),'VK_API_ERROR',1],
    [()=>json({error:{error_code:5}}),'VK_AUTH',1],
    [()=>json({response:{count:235,items:[]}}),'VK_UNAVAILABLE',1],
  ]){
    const r=await queue({count:235,tail});
    await assert.rejects(r.schedule(),{message:code});
    assert.deepEqual(r.offsets,[0,...Array(attempts).fill(100)]);
    assert.equal(r.published.length,0);
    assert.deepEqual(await r.store.get(r.draft.id),r.draft);
  }
  const drift=await queue({count:235,tail:()=>json({response:{count:100,items:[]}})});
  await assert.rejects(drift.schedule(),{message:'VK_UNAVAILABLE'},'Deletion can shift an unread entry behind the offset');
  assert.deepEqual(drift.offsets,[0,100]);
  assert.equal(drift.published.length,0);
  const overshoot=await queue({count:150,tail:offset=>json({response:{count:150,items:
    Array.from({length:100},(_,i)=>({id:offset+i+1,owner_id:-42,date:maxDate}))}})});
  await assert.rejects(overshoot.schedule(),{message:'VK_UNAVAILABLE'},'A tail larger than the advertised remainder is ambiguous');
  assert.deepEqual(overshoot.offsets,[0,100]);
  assert.equal(overshoot.published.length,0);
  const short=await queue({count:235,firstPageLength:37});
  assert.equal((await short.schedule()).scheduledAt,maxDate*1000+7200000);
  assert.deepEqual(short.offsets,[0,37,137]);
  const capped=await queue({count:1001});
  await assert.rejects(capped.schedule(),{message:'VK_UNAVAILABLE'});
  assert.deepEqual(capped.offsets,Array.from({length:10},(_,i)=>100*i));
  assert.equal(capped.published.length,0);
  console.log('PASS VK Queue (+2h): global max, exact offsets and delays, bounded drift handling and no publish on incomplete data');
}
async function journalChecks(){
  require('../lib/debug_journal');
  let listener;
  const local=storage(),chrome={storage:{local},runtime:{id:'own',getURL:p=>'chrome-extension://own/'+p,
    onMessage:{addListener:callback=>{listener=callback;}},sendMessage:async()=>{}}};
  local.data.debugEnabled=true;
  const debug=vm.createContext({chrome,ImageSaverDebug,MediaLatchVK:VK,setTimeout,clearTimeout});
  vm.runInContext(fs.readFileSync(require.resolve('../worker/debug_runtime.js'),'utf8'),debug);
  const oldDbg=globalThis.dbg;
  globalThis.dbg=debug.dbg;
  try{
    const auth=authRig(),wire=[];
    const hidden={access_token:'fixture-only-sensitive',request_params:[{key:'message',value:'fixture-private-post'}],upload_url:'https://pu.vk.ru/upload?ticket=fixture-signed'};
    const account=MediaLatchVKAccounts.create({...auth.options,fetch:async(url,init)=>{
      if(!url.endsWith('/wall.post'))return auth.options.fetch(url,init);
      wire.push(init.body.get('guid'));
      return json({error:{...hidden,error_code:wire.length===1?100:'100',error_msg:'fixture-private-error',vkMethod:'users.get'}});
    }});
    await account.connect({accessToken:token});
    const pinned=await account.target(channel,'media');
    await assert.rejects(account.call(pinned,'wall.post',{owner_id:-42,guid:'test-api-refusal'}),e=>
      e.message==='VK_API_ERROR'&&e.notSent===true&&e.vkErrorCode===100&&e.vkMethod==='wall.post');
    assert.deepEqual(wire,['test-api-refusal']);
    await assert.rejects(account.call(pinned,'wall.post',{owner_id:-42,guid:'test-malformed-code'}),e=>
      e.message==='VK_API_ERROR'&&e.vkErrorCode===undefined&&e.vkMethod==='wall.post');
    const listing=await new Promise(resolve=>listener({action:'DEBUG_LIST'},{id:'own',url:'chrome-extension://own/popup/popup.html'},resolve));
    const events=JSON.parse(JSON.stringify(listing.events));
    assert.deepEqual(events.map(({src,comp,act,out,why,d})=>({src,comp,act,out,why,d})),[
      {src:'worker',comp:'vk',act:'api',out:'failed',why:'VK_API_ERROR',d:{apiCode:100,action:'wall.post',vkErrorCode:100,vkMethod:'wall.post'}},
      {src:'worker',comp:'vk',act:'api',out:'failed',why:'VK_API_ERROR',d:{action:'wall.post',vkMethod:'wall.post'}},
    ]);
    assert.deepEqual(ImageSaverDebug.sanitizeEvent(events[0]).d,{apiCode:100,action:'wall.post'},'The existing UI retains both safe values');
    const serialized=JSON.stringify([listing,local.data[ImageSaverDebug.STORAGE_KEY]]);
    for(const raw of [...Object.keys(hidden),hidden.access_token,hidden.request_params[0].value,hidden.upload_url,'fixture-private-error'])assert(!serialized.includes(raw));
  }finally{
    if(oldDbg===undefined)delete globalThis.dbg;else globalThis.dbg=oldDbg;
  }
  console.log('PASS VK debug journal: terminal API errors keep only an integer code and trusted method; wall.post is not replayed');
}
async function recoveryChecks(){
  const auth=e=>e?.message==='VK_AUTH'&&e.notSent===true;
  {
    const r=authRig(),api=[];
    let opens=0;
    const account=MediaLatchVKAccounts.create({...r.options,
      fetch:async(url)=>{api.push(url);return json({error:{error_code:5}});},
      tabs:{...r.options.tabs,async create(){opens++;}},
      windows:{...r.options.windows,async create(){opens++;}}
    });
    const saved={flow:'implicit',clientId:'7556576',userId:'7',issuer:target.issuer,accessToken:token,expiresAt:0,channels:[{id:channel}]};
    await r.vault.set(saved);
    await assert.rejects(account.call(target,'wall.post',{owner_id:-42}),auth);
    assert.deepEqual(api,['https://api.vk.ru/method/wall.post']);assert.equal(opens,0);
    await r.vault.set({...saved,expiresAt:r.options.now()});
    await assert.rejects(account.target(channel,'media'),auth);
    await assert.rejects(account.call(target,'wall.post',{owner_id:-42}),auth);
    assert.equal(api.length,1);assert.equal(opens,0);
    console.log('PASS VK recovery 1: API error 5 or expired implicit session returns VK_AUTH without retry or OAuth tabs');
  }
  for(const [clientId,reconnectClient] of [['6121396','7556576'],['7799655','7556576'],['7793118','7556576'],['6287487','6287487']]){
    const r=authRig();
    let authorize;
    r.options.tabs.update=async(id,{url})=>{assert.equal(id,11);authorize=new URL(url);};
    await r.vault.set({flow:'implicit',clientId,userId:'7',issuer:target.issuer,accessToken:token,expiresAt:0,channels:[{id:channel}],pins:[channel]});
    const originalEnvelope=JSON.stringify(r.local.data);
    const firstAttempt=await r.account.reconnect(channel);
    assert.equal(authorize.searchParams.get('client_id'),reconnectClient);
    assert.notEqual((await r.account.status()).connectionId,firstAttempt);
    const complete=async(user,callbackUser)=>{
      r.userId=user;
      const callback=new URLSearchParams({state:authorize.searchParams.get('state'),access_token:token,user_id:String(callbackUser),expires_in:'0'});
      await r.account.complete(11,'https://oauth.vk.com/blank.html#'+callback);
    };
    await complete(8,7);
    assert.equal((await r.account.status()).error,'VK_AUTH');
    assert(JSON.stringify(r.local.data)===originalEnvelope);
    await r.account.reconnect(channel);await complete(8,8);
    assert.equal((await r.account.status()).error,'VK_ACCOUNT_CHANGED');
    assert(JSON.stringify(r.local.data)===originalEnvelope);
    const attempt=await r.account.reconnect(channel);
    await complete(7,7);
    assert.deepEqual(await r.account.target(channel,'media'),target);
    const current=await r.account.status();
    assert.equal(current.connectionId,attempt);assert.deepEqual(current.pins,[channel]);
    assert.equal((await r.vault.get()).expiresAt,0);
    assert.equal((await MediaLatchVKAccounts.create(r.options).status()).connectionId,attempt);
    await assert.rejects(r.account.withReconnect(firstAttempt,()=>assert.fail('rejected attempt sent a post')),/VK_ACCOUNT_CHANGED/);
    const entered=Promise.withResolvers(),release=Promise.withResolvers();
    const send=r.account.withReconnect(attempt,async()=>{entered.resolve();await release.promise;return r.account.target(channel,'media');});
    await entered.promise;
    const switched=r.account.connect({accessToken:token});
    release.resolve();
    assert.deepEqual(await send,target);
    await switched;
    await assert.rejects(r.account.withReconnect(attempt,()=>assert.fail('stale attempt sent a post')),/VK_ACCOUNT_CHANGED/);
    const disconnectAttempt=await r.account.reconnect(channel);await complete(7,7);
    await r.account.withReconnect(disconnectAttempt,async()=>{
      await r.account.disconnect();
      await assert.rejects(r.account.target(channel,'media'),auth);
    });
    console.log('PASS VK recovery 2: interactive client '+clientId+' preserves same-account publication identity and proves successful attempt');
  }
  {
    const r=draftRig(),draft=await r.runtime.begin({workspace:true,editorChannel:channel});
    const saved=await r.runtime.save(draft.id,{channel,text:'Scheduled caption',includeSource:false,delivery:'media',publishMode:'text'},draft.revision);
    const when=1800007200123;r.mode='auth';
    await assert.rejects(r.runtime.schedule(saved.id,saved.revision,'at',when),/VK_AUTH/);
    const failed=await r.store.get(saved.id);
    assert.equal(failed.state,'draft');assert.equal(failed.error,'VK_AUTH');assert.equal(failed.scheduledAt,when);
    console.log('PASS VK recovery 3: rejected scheduled publication retains its exact planned timestamp');
  }
  {
    const r=authRig();await r.account.connect({accessToken:token});
    await r.vault.set({...await r.vault.get(),channels:[]});
    const editable=await r.account.editTarget(channel,'7');
    assert.equal((await r.account.editCall(editable,99)).items[0].id,99);
    console.log('PASS VK recovery 4: published edits accept freshly verified access to an uncached community');
  }
}
(async()=>{
  await queueChecks();
  await journalChecks();
  await recoveryChecks();
  {
    const local=storage(),database=idb(),vault=MediaLatchVKStore.create(local,database),secret={accessToken:token,refreshToken:'refresh-private',userId:'7',channels:[]};
    await vault.set(secret);assert(!JSON.stringify(local.data).includes(token));assert(!JSON.stringify(local.data).includes(secret.refreshToken));assert.deepEqual(await vault.get(),secret);assert.deepEqual(await MediaLatchVKStore.create(local,database).get(),secret);
    local.data[MediaLatchVKStore.KEY].data[0]^=1;await assert.rejects(vault.get(),/VK_RECONNECT/);await vault.drop();assert.equal(await vault.get(),null);
  }
  console.log('PASS VK credentials: encrypted local envelope, private non-exportable key, restart, tamper and disconnect');
  {
    const r=authRig();await r.account.connect({accessToken:token});const s=await r.account.status();assert.equal(s.state,'connected');assert.deepEqual(s.channels.map(c=>c.id),['vk:-42']);assert.equal(s.label,'Test Owner');assert(!JSON.stringify(s).includes(token));await assert.rejects(r.account.target('vk:7','media'),/VK_DESTINATION/);await assert.rejects(r.account.target('vk:-43','media'),/VK_DESTINATION/);
    assert.deepEqual(await r.account.publicationPage(channel,false,0),{items:[{key:'post:99',at:1800000000000,text:'Published from VK',image:'https://sun9-12.userapi.com/cover.jpg',url:'https://vk.ru/wall-42_99'}],next:2});
    assert.equal((await r.account.publicationPage(channel,true,2)).items[0].url,'');
    assert.equal(r.calls.at(-1).body.get('filter'),'postponed');assert.equal(r.calls.at(-1).body.get('offset'),'2');
    const cutoff=Math.floor(r.options.now()/1000)-14*86400;
    const pinned={id:1,owner_id:-42,date:cutoff-1,is_pinned:1},recent={id:2,owner_id:-42,date:cutoff+86400},old={id:3,owner_id:-42,date:cutoff-5};
    r.wallPage={count:20,items:[pinned,recent]};
    const page=await r.account.publicationPage(channel,false,0);
    assert.deepEqual(page.items.map(post=>post.key),['post:2']);assert.equal(page.next,2,'an old pinned post must not hide later pages');
    r.wallPage={count:20,items:[old]};
    assert.deepEqual(await r.account.publicationPage(channel,false,page.next),{items:[],next:null});
    r.wallPage=undefined;
    const queueTarget=await r.account.target(channel,'media'),slots=await r.account.scheduledSlots(queueTarget);
    assert.equal(slots.length,101);assert.equal(slots.at(-1),1800000100000);assert.equal(r.calls.at(-1).body.get('offset'),'100');
    await assert.rejects(r.account.scheduledSlots({...queueTarget,account:'99'}),/VK_ACCOUNT_CHANGED/);
    await assert.rejects(r.account.publicationPage('vk:-43',false,0),/VK_DESTINATION/);
    const legacy=await r.vault.get();legacy.channels.push({id:'vk:7',label:'Personal'});await r.vault.set(legacy);assert(!JSON.stringify(await r.account.status()).includes('Personal'));await assert.rejects(r.account.call({root:'vk:7',account:'7',issuer:legacy.issuer},'wall.post',{owner_id:7}),/VK_ACCOUNT_CHANGED/);
    await assert.rejects(r.account.pin('vk:7',true),/VK_DESTINATION/);await assert.rejects(r.account.pin('vk:-43',true),/VK_DESTINATION/);await assert.rejects(r.account.pin(channel,1),/VK_DESTINATION/);assert.deepEqual(await r.account.pin(channel,true),[channel]);assert(!JSON.stringify(r.local.data).includes(channel));assert.deepEqual((await MediaLatchVKAccounts.create(r.options).status()).pins,[channel]);await r.account.refresh();assert.deepEqual((await r.account.status()).pins,[channel]);await r.account.connect({accessToken:token});assert.deepEqual((await r.account.status()).pins,[channel]);await r.account.pin(channel,false);assert.deepEqual((await r.account.status()).pins,[]);await r.account.pin(channel,true);r.userId=8;await r.account.connect({accessToken:token});assert.deepEqual((await r.account.status()).pins,[]);r.userId=7;await r.account.connect({accessToken:token});
    const t=await r.account.target(channel,'media');const editTarget=await r.account.editTarget(channel,'7');assert.equal((await r.account.editCall(editTarget,99)).items[0].id,99);assert.equal((await r.account.editCall(editTarget,99,'edited')).post_id,99);await assert.rejects(r.account.editTarget(channel,'8'),/VK_ACCOUNT_CHANGED/);await r.account.call(t,'wall.post',{owner_id:-42,from_group:1});await assert.rejects(r.account.call(t,'wall.post',{owner_id:7}),/VK_DESTINATION/);await assert.rejects(r.account.call(t,'execute',{}),/VK_DESTINATION/);await r.account.editCall(editTarget,99,'safe',{attachments:'photo-42_3_key,https://example.org/a',signed:1,copyright:'https://example.org/source',owner_id:7,post_id:3,message:'bad',access_token:'bad'});const sent=r.calls.filter(c=>c.url.endsWith('/wall.edit')).at(-1).body;assert.equal(sent.get('owner_id'),'-42');assert.equal(sent.get('post_id'),'99');assert.equal(sent.get('message'),'safe');assert.equal(sent.get('attachments'),'photo-42_3_key,https://example.org/a');assert.equal(sent.get('signed'),'1');assert.equal(sent.get('copyright'),'https://example.org/source');assert.notEqual(sent.get('access_token'),'bad');await r.account.editCall(editTarget,99,'no source',{copyright:''});assert.equal(r.calls.filter(c=>c.url.endsWith('/wall.edit')).at(-1).body.get('copyright'),'');for(const extra of [{attachments:'photo-42_3_bad key'},{attachments:'https://example.org/a,b'},{attachments:'https://user:pass@example.org/a'},{copyright:'https://user:pass@example.org/source'},{signed:2},{copyright:'javascript:alert(1)'}])await assert.rejects(r.account.editCall(editTarget,99,'safe',extra),/VK_DESTINATION/);await r.account.disconnect();await assert.rejects(r.account.call(t,'wall.post',{owner_id:-42}),/VK_AUTH/);await assert.rejects(r.account.editCall(editTarget,99),/VK_AUTH/);
  }
  {
    const r=authRig();await r.account.connect({accessToken:token});const saved=await r.vault.get();saved.channels=Array.from({length:21},(_,i)=>({id:'vk:-'+(i+1),label:'Group'}));saved.pins=saved.channels.slice(0,20).map(c=>c.id);await r.vault.set(saved);await assert.rejects(r.account.pin('vk:-21',true),/VK_PIN_LIMIT/);
    let release,started;const waiting=new Promise(resolve=>started=resolve),gate=new Promise(resolve=>release=resolve),original=r.vault.get.bind(r.vault);let pause=true;r.vault.get=async()=>{const value=await original();if(pause){pause=false;started();await gate;}return value;};
    const pending=r.account.pin('vk:-1',false);await waiting;r.userId=8;await r.account.connect({accessToken:token});release();await assert.rejects(pending,/VK_ACCOUNT_CHANGED/);assert.deepEqual((await r.account.status()).pins,[]);
  }
  {
    const r=authRig();await r.account.connect({accessToken:token});await r.account.pin(channel,true);
    let release,started;const waiting=new Promise(resolve=>started=resolve),gate=new Promise(resolve=>release=resolve),original=r.vault.get.bind(r.vault);let pause=true;
    r.vault.get=async()=>{const value=await original();if(pause){pause=false;started();await gate;}return value;};
    let committed=false;const pending=r.account.withPinned(channel,async()=>{committed=true;});await waiting;r.userId=8;await r.account.connect({accessToken:token});release();await assert.rejects(pending,/VK_ACCOUNT_CHANGED/);assert.equal(committed,false);
    await assert.rejects(r.account.withPinned(channel,async()=>{}),/VK_DESTINATION/);await assert.rejects(r.account.pin(channel,false,true),/VK_DESTINATION/);
    r.userId=7;await r.account.connect({accessToken:token});await r.account.pin(channel,true);const issuer=await r.account.pinnedIssuer(channel);await r.account.connect({accessToken:token});await assert.rejects(r.account.withPinned(channel,async()=>{},issuer),/VK_ACCOUNT_CHANGED/);
  }
  {
    const store=P.database(idb()),status=async()=>({providers:[{id:'telegram',state:'connected',channel:'tg:default'}]}),runtime=MediaLatchPostRuntime.create({store,status,id:()=>crypto.randomUUID(),withPinned:async(ch,commit)=>{if(ch!==channel)throw Error('VK_DESTINATION');return commit();},target:async()=>target});
    const presetId='preset-00000000-0000-4000-8000-000000000001';await store.presets(()=>({items:[{id:presetId,name:'VK',channel,format:{signatureText:'VK signature'}}],defaults:{[channel]:presetId}}));
    const draft=await runtime.begin({channel});assert.equal(draft.channel,channel);assert.equal(draft.platform,'vk');assert.equal(draft.signatureText,'VK signature');await assert.rejects(runtime.begin({channel:'vk:-99'}),/VK_DESTINATION/);assert.equal((await store.all()).length,1);
  }
  {
    const source=fs.readFileSync(require('node:path').join(__dirname,'../worker/posting_commands.js'),'utf8').replace(/\r\n/g,'\n'),start=source.indexOf("if(chrome.runtime?.onMessage?.addListener)chrome.runtime.onMessage.addListener((m,sender,respond)=>{\n  const actions=['VK_POPUP_PINNED'"),end=source.indexOf("  if(['POSTS_FROM_SAVES'",start);assert(start>=0&&end>start);
    let listener,created=0,opened=0;const photo='https://sun9-12.userapi.com/avatar.jpg',status={state:'connected',label:'private',error:'private',redirectUri:'private',channels:[{id:channel,platform:'vk',label:'Community',username:'club',photo},{id:'vk:-99',label:'Other'}],pins:[channel,'vk:-100']};
    const ctx={MediaLatchVK:VK,chrome:{runtime:{id:'own',getURL:p=>'chrome-extension://own/'+p,onMessage:{addListener:fn=>listener=fn}}},vkAccounts:{status:async()=>status,pinnedIssuer:async()=> 'vk:session',pin:async(ch,value)=>{if(!status.channels.some(c=>c.id===ch)||typeof value!=='boolean')throw Error('VK_DESTINATION');status.pins=status.pins.filter(id=>id!==ch);if(value)status.pins.push(ch);}},posts:{begin:async({channel:ch})=>{created++;if(ch!==channel)throw Error('VK_DESTINATION');return {id:'draft'};}},openPostingEditor:async()=>{opened++;}};
    vm.runInNewContext(source.slice(start,end)+"});",ctx);const quick={id:'own',url:'chrome-extension://own/popup/quick.html',frameId:0};
    const send=(m,sender=quick)=>new Promise(resolve=>listener(m,sender,resolve));
    for(const sender of [{...quick,id:'other'},{...quick,frameId:1},{...quick,url:'https://vk.com'},{...quick,url:'chrome-extension://own/popup/preview.html'}])assert.equal((await send({action:'VK_POPUP_PINNED'},sender)).success,false);
    const read=await send({action:'VK_POPUP_PINNED'});assert.equal(JSON.stringify(read),JSON.stringify({success:true,vk:{state:'connected',channels:[{id:channel,platform:'vk',label:'Community',username:'club',photo},{id:'vk:-99',label:'Other'}],pins:[channel]}}));
    for(const invalid of ['', 'http://userapi.com/avatar.jpg', 'https://userapi.com.example.test/private', 'https://user@vkuserphoto.ru/avatar.jpg']){
      status.channels[0].photo=invalid;assert(!Object.hasOwn((await send({action:'VK_POPUP_PINNED'})).vk.channels[0],'photo'));
    }
    status.channels[0].photo='https://cdn.vkuserphoto.ru/photo.jpg';assert.equal((await send({action:'VK_POPUP_PINNED'})).vk.channels[0].photo,status.channels[0].photo);
    assert.equal((await send({action:'POSTS_VK_NEW'})).success,false);assert.equal((await send({action:'POSTS_VK_NEW',channel:'vk:-99'})).success,false);assert.equal(created,1);assert.equal(opened,0);
    assert.equal((await send({action:'POSTS_VK_NEW',channel})).success,true);assert.equal(opened,1);
    assert.equal((await send({action:'POSTS_VK_PIN',channel:'vk:-100',pinned:true})).error,'VK_DESTINATION');
    const added=await send({action:'POSTS_VK_PIN',channel:'vk:-99',pinned:true});assert.equal(added.vk.pins.join(),`${channel},vk:-99`);
    const unpin=await send({action:'POSTS_VK_PIN',channel,pinned:false});assert.equal(unpin.vk.pins.join(),'vk:-99');assert.equal(unpin.vk.channels.length,2);
    status.state='connecting';status.pins=[channel];assert.equal((await send({action:'VK_POPUP_PINNED'})).vk.channels.length,0);
  }
  console.log('PASS VK quick pins: restricted sender and projection, explicit draft target and account switch fence');
  console.log('PASS VK destinations: verified user, negative communities, can_post gate, scoped API and sanitized status');
  {
    const r=authRig();await r.account.connect({flow:'pkce',clientId:'123'});const t=await r.account.target(channel,'media');r.advance(3600000);await Promise.all([r.account.target(channel,'media'),r.account.target(channel,'media')]);assert.equal(r.refreshes,1,'refresh is single flight');assert.equal((await r.account.target(channel,'media')).issuer,t.issuer);
    r.badState=true;await assert.rejects(r.account.connect({flow:'pkce',clientId:'123'}),/VK_AUTH/);assert.equal((await r.account.status()).state,'connected','failed replacement preserves account');
    r.badState=false;await r.account.connect({accessToken:token});await assert.rejects(r.account.call(t,'wall.post',{owner_id:-42}),/VK_ACCOUNT_CHANGED/);
  }
  console.log('PASS VK PKCE: challenge, exact callback/state, rotating refresh, account pin and failed replacement retention');
  {
    const r=authRig();await r.account.connect({flow:'implicit',clientId:'123'});const pending=r.session.data.vkOAuthPendingV1;assert(pending);assert.equal((await r.account.status()).state,'connecting');
    const url='https://oauth.vk.com/blank.html#state='+pending.state+'&access_token='+token+'&user_id=7&expires_in=0';await r.account.complete(22,url);assert.equal((await r.account.status()).state,'connecting');
    for(const invalid of [url.replace('oauth.vk.com','oauth.vk.ru.example.test'),url.replace('/blank.html','/other.html'),url.replace('https://','https://user@')])await r.account.complete(11,invalid);
    assert.equal((await r.account.status()).state,'connecting');assert.equal(r.calls.length,0);
    const restarted=MediaLatchVKAccounts.create(r.options);await restarted.complete(11,url);assert.equal((await restarted.status()).state,'connected');assert.deepEqual(r.closed,[10]);assert.equal(r.session.data.vkOAuthPendingV1,undefined);
    await restarted.connect({flow:'implicit',clientId:'123'});await restarted.complete(11,url);assert.equal((await restarted.status()).state,'connecting','replayed callback leaves the newer attempt intact');await restarted.cancel();
  }
  {
    const r=authRig();await r.account.connect({flow:'implicit',clientId:'123'});
    await r.account.complete(11,'https://oauth.vk.ru/blank.html#access_token='+token+'&user_id=7&expires_in=0');
    assert.equal((await r.account.status()).error,'VK_AUTH');assert.equal(await r.vault.get(),null);assert.equal(r.calls.length,0);
  }
  {
    for(const failure of ['session','alarm','navigation']){
      const r=authRig();
      if(failure==='session')r.session.set=async values=>{Object.assign(r.session.data,values);throw Error('storage');};
      if(failure==='alarm')r.options.alarms.create=async()=>{throw Error('alarm');};
      if(failure==='navigation')r.options.tabs.update=async()=>{throw Error('navigation');};
      await assert.rejects(r.account.connect({flow:'implicit',clientId:'123'}));
      assert.equal(r.session.data.vkOAuthPendingV1,undefined,failure);assert.deepEqual(r.closed,[10],failure);
    }
    const setup=authRig();let releaseSetup,startedSetup;const setupStarted=new Promise(resolve=>startedSetup=resolve),setupGate=new Promise(resolve=>releaseSetup=resolve);let count=0;
    setup.options.windows.create=async()=>{if(++count===1){startedSetup();await setupGate;return {id:10,tabs:[{id:11}]};}return {id:20,tabs:[{id:21}]};};
    setup.options.tabs.update=async()=>{};
    const old=setup.account.connect({flow:'implicit',clientId:'123'});await setupStarted;await setup.account.cancel();await setup.account.connect({flow:'implicit',clientId:'123'});const newer=setup.session.data.vkOAuthPendingV1;
    releaseSetup();await assert.rejects(old,/VK_CANCELLED/);assert.equal(setup.session.data.vkOAuthPendingV1.state,newer.state);assert.deepEqual(setup.closed,[10]);
    const r=authRig();await r.account.connect({flow:'implicit',clientId:'123'});const pending=r.session.data.vkOAuthPendingV1;
    const url='https://oauth.vk.ru/blank.html#state='+pending.state+'&access_token='+token+'&user_id=7&expires_in=0';
    await Promise.all([r.account.complete(11,url),r.account.complete(11,url)]);
    assert.equal(r.calls.filter(c=>c.url.endsWith('/users.get')).length,1);assert.deepEqual(r.closed,[10]);
    const c=authRig();await c.account.connect({flow:'implicit',clientId:'123'});const prior=c.session.data.vkOAuthPendingV1;
    let release,started;const wait=new Promise(resolve=>started=resolve),gate=new Promise(resolve=>release=resolve),fetch=c.options.fetch;
    c.options.fetch=async(...args)=>{started();await gate;return fetch(...args);};
    const active=MediaLatchVKAccounts.create(c.options);const completing=active.complete(11,'https://oauth.vk.ru/blank.html#state='+prior.state+'&access_token='+token+'&user_id=7&expires_in=0');
    await wait;
    await active.complete(11,'https://oauth.vk.ru/blank.html#state='+prior.state+'&access_token='+token+'&user_id=7&expires_in=0');
    await assert.rejects(active.connect({flow:'implicit',clientId:'123'}),/VK_BUSY/);
    await active.cancel();await active.connect({flow:'implicit',clientId:'123'});const next=c.session.data.vkOAuthPendingV1;release();await completing;
    assert.equal(await c.vault.get(),null);assert.equal(c.session.data.vkOAuthPendingV1.state,next.state);
  }
  console.log('PASS VK implicit: owned tab, exact blank callback, state replay fence, worker restart and window cleanup');
  {
    const {VK_OAUTH_APPS,cleanVK}=await import('../ui/src/core/vk.js');
    const sanitized=cleanVK({state:'connected',channels:[{id:'vk:7',label:'Personal'},{id:channel,label:'Community'}],pins:['vk:7',channel,channel],accessToken:token});assert.deepEqual(sanitized.channels.map(c=>c.id),[channel]);assert.deepEqual(sanitized.pins,[channel]);assert(!JSON.stringify(sanitized).includes(token));
    assert.equal(new Set(VK_OAUTH_APPS.map(app=>app.id)).size,2);
    assert.deepEqual(VK_OAUTH_APPS.map(app=>[app.clientId,app.expiry]),[['7556576','noExpiry'],['6287487','oneDay']]);
    assert(Object.isFrozen(VK_OAUTH_APPS));
    for(const app of VK_OAUTH_APPS){
      assert.match(app.clientId,/^[1-9][0-9]{0,14}$/);assert(Object.isFrozen(app));
      const r=authRig();let authorize;
      r.options.tabs.update=async(id,input)=>{assert.equal(id,11);authorize=new URL(input.url);};
      await r.account.connect({flow:'implicit',clientId:app.clientId});
      assert.equal(authorize.origin,'https://oauth.vk.ru');assert.equal(authorize.searchParams.get('client_id'),app.clientId);assert.equal(authorize.searchParams.get('response_type'),'token');assert.equal(authorize.searchParams.get('v'),'5.199');assert.equal(authorize.searchParams.get('redirect_uri'),'https://oauth.vk.ru/blank.html');assert.deepEqual(authorize.searchParams.get('scope').split(',').sort(),['wall','photos','video','docs','groups','offline'].sort());assert(!authorize.searchParams.has('client_secret'));assert(!authorize.searchParams.has('access_token'));
      const state=r.session.data.vkOAuthPendingV1.state;assert.match(state,/^[a-f0-9]{64}$/);
      const lifetime=app.expiry==='noExpiry'?0:86400;
      await r.account.complete(11,'https://oauth.vk.ru/blank.html#state='+state+'&access_token='+token+'&user_id=7&expires_in='+lifetime);
      assert.equal((await r.account.status()).state,'connected');assert.equal((await r.vault.get()).clientId,app.clientId);assert(!JSON.stringify(await r.account.status()).includes(token));assert.equal(r.session.data.vkOAuthPendingV1,undefined);assert.deepEqual(r.closed,[10]);
      assert.equal((await r.vault.get()).expiresAt,lifetime?1800000000000+lifetime*1000:0);
    }
  }
  console.log('PASS VK bundled apps: two ordered client IDs use limited implicit OAuth and retain the callback expiry');

  {
    let clock=0,tries=0;const times=[];
    const request=VK.api({now:()=>clock,sleep:async ms=>clock+=ms,fetch:async()=>{times.push(clock);return ++tries<3?json({error:{error_code:6}}):json({response:{post_id:1}});}});
    await Promise.all([request('wall.post',{},token),request('users.get',{},token)]);assert(times.every((t,i)=>!i||t-times[i-1]>=350));assert.equal(tries,4);
    for(const n of [5,14,15,214]){const api=VK.api({sleep:async()=>{},fetch:async()=>json({error:{error_code:n,error_msg:'private '+token}})});await assert.rejects(api('wall.post',{},token),e=>e.notSent&&!e.message.includes(token));}
  }
  console.log('PASS VK API: serial 350ms spacing, bounded error-6 retry, safe codes and no raw error leaks');
  {
    for(const delivery of ['media','document']){
      const calls=[],uploads=[];let mark=0;
      const client=VK.publisher({channel,fetch:async(url,init)=>{uploads.push({url,body:init.body});assert.equal(init.redirect,'error');assert.equal(init.credentials,'omit');assert.equal(init.body.get(delivery==='document'||uploads.length===2?'file':uploads.length===3?'video_file':'photo') instanceof File,true);return json(delivery==='document'||uploads.length===2?{file:'uploaded-file'}:uploads.length===3?{video_id:3,size:9}:{server:1,photo:'uploaded-photo',hash:'hash'});},call:async(method,params)=>{calls.push({method,params});if(method==='wall.post')return {post_id:99};if(method==='docs.save')return {type:'doc',doc:{owner_id:-42,id:calls.length}};if(method==='photos.saveWallPhoto')return [{owner_id:-42,id:2}];if(method==='video.save')return {owner_id:-42,video_id:3,upload_url:'https://pu.vk.com/video'};assert.equal(params.group_id,42);return {upload_url:method==='photos.getWallUploadServer'?'https://pu.vk.ru/upload?ticket=fixture':'https://upload.vkuserphoto.ru/upload'};}});
      const files=['image/png','image/gif','video/mp4'].map((mime,i)=>({mime,name:['photo.png','animated.gif','clip.mp4'][i],blob:new Blob(['synthetic'],{type:mime})}));
      const ids=await client.publish(files,'post',async()=>mark++,{delivery,guid:'draft-guid',signed:true,silent:true,closeComments:delivery==='media',publishDate:1800003600,copyright:'https://x.com/i/status/1',url:'https://example.org/post'});assert.deepEqual(ids,[99]);assert.equal(mark,1);
      const post=calls.at(-1).params;assert.equal(post.owner_id,-42);assert.equal(post.from_group,1);assert.equal(post.signed,1);assert.equal(post.mute_notifications,1);assert.equal(post.publish_date,1800003600);assert.equal(post.guid,'draft-guid');assert.equal(post.copyright,'https://x.com/i/status/1');assert.equal(post.attachments.split(',').length,4);
      assert.equal(post.close_comments,delivery==='media'?1:undefined);
      if(delivery==='media'){
        assert.equal(uploads[0].url,'https://pu.vk.ru/upload?ticket=fixture');
        assert.deepEqual(calls.map(c=>c.method),['photos.getWallUploadServer','photos.saveWallPhoto','docs.getWallUploadServer','docs.save','video.save','wall.post']);
      }else assert.equal(calls.filter(c=>c.method==='docs.save').length,3);
      assert.equal(uploads[1].body.get('file').name,'animated.gif');
    }
    for(const url of ['http://pu.vk.com/upload','https://pu.vk.com.evil.test/upload','https://evil.test/upload','https://user:pass@pu.vk.com/upload','https://pu.vk.com:444/upload'])assert.throws(()=>VK.uploadUrl(url),/VK_UPLOAD_HOST/);
    for(const url of ['http://pu.vk.ru/upload','https://pu.vk.ru.evil.test/upload','https://evilpu.vk.ru/upload','https://user@pu.vk.ru/upload','https://pu.vk.ru:444/upload']){
      const guarded=VK.publisher({channel,call:async method=>{assert.equal(method,'photos.getWallUploadServer');return {upload_url:url};},fetch:async()=>assert.fail('Untrusted host must not receive media')});
      await assert.rejects(guarded.publish([{mime:'image/png',name:'photo.png',blob:new Blob(['fixture'])}],'post',async()=>assert.fail('Publication must not be attempted'),{delivery:'media'}),e=>e.message==='VK_UPLOAD_HOST'&&e.notSent===true);
    }
    const noGuid=[];await VK.publisher({channel,call:async(method,p)=>{noGuid.push(p);return {post_id:1};}}).publish([],'post',async()=>{},{});assert.match(noGuid[0].guid,/^[a-f\d-]{36}$/);
    const personal=[];await VK.publisher({channel:'vk:7',call:async(method,p)=>{personal.push(p);return {post_id:1};}}).publish([],'post',async()=>{},{guid:'one',signed:true});assert.equal(personal[0].owner_id,7);assert.equal(personal[0].from_group,0);assert.equal(personal[0].signed,0);
  }
  console.log('PASS VK upload: photos/GIF/docs/video, filenames, positive group_id, owner sign, native schedule/source, host allowlist');
  {
    const token='fixture-only',channel='vk:-42',photo={name:'photo.png',mime:'image/png',blob:new Blob(['fixture'],{type:'image/png'})};
    const counts=new Map(),wire=[],delays=[];
    let clock=0,marks=0;
    const sleep=async ms=>{delays.push(ms);clock+=ms;};
    const fetch=async(url,init)=>{
      const method=url.split('/').at(-1);
      const n=(counts.get(method)||0)+1;counts.set(method,n);
      if(method==='wall.post'){
        wire.push(init.body.get('guid'));
        if(n===1)throw new TypeError('Failed to fetch');
        return json({response:{post_id:76}});
      }
      if(n===1)throw new TypeError('Failed to fetch');
      if(method==='wall.get')return json({response:{count:0,items:[]}});
      if(method==='photos.getWallUploadServer')return n===2?new Response('',{status:503}):json({response:{upload_url:'https://pu.vk.ru/upload'}});
      if(method==='photos.saveWallPhoto')return json({response:[{owner_id:-42,id:1}]});
      assert.equal(method,'upload');
      assert.equal(await init.body.get('photo').text(),'fixture');
      return json({server:1,photo:'upload',hash:'hash'});
    };
    const call=VK.api({fetch,sleep,now:()=>clock});
    assert.deepEqual(await call('wall.get',{},token),{count:0,items:[]});
    const publisher=VK.publisher({channel,fetch,sleep,call:(method,params)=>call(method,params,token)});
    assert.deepEqual(await publisher.publish([photo],'post',async()=>{marks++;}),[76]);
    assert.equal(marks,1);
    assert.deepEqual(Object.fromEntries(counts),{'wall.get':2,'photos.getWallUploadServer':3,upload:2,'photos.saveWallPhoto':2,'wall.post':2});
    assert.equal(wire.length,2);assert.match(wire[0],/^[a-f\d-]{36}$/);assert.equal(wire[1],wire[0]);
    assert([400,1000,500].every(ms=>delays.includes(ms)));
    for(const [method,params,code,noSend,attempts] of [
      ['wall.post',{guid:'same-attempt'},'VK_UNAVAILABLE',false,2],
      ['wall.post',{},'VK_UNAVAILABLE',false,1],
      ['wall.get',{},'VK_NETWORK',true,3],
    ]){
      let count=0;
      const request=VK.api({sleep,fetch:async()=>{count++;throw new DOMException('timed out','AbortError');}});
      await assert.rejects(request(method,params,token),e=>e.message===code&&e.notSent===noSend);
      assert.equal(count,attempts);
    }
    for(const code of [5,27,28,1114,1116,1117,1118,1130]){
      let attempts=0;
      const request=VK.api({sleep,fetch:async()=>{attempts++;return json({error:{error_code:code,error_msg:'invalid ip or expired'}});}});
      await assert.rejects(request('wall.post',{guid:'attempt'},token),e=>e.message==='VK_AUTH'&&e.notSent===true);
      assert.equal(attempts,1);
    }
    const forbidden=()=>new Response('{"error":{"error_code":1116}}',{status:403});
    await assert.rejects(VK.api({sleep,fetch:async()=>forbidden()})('wall.post',{guid:'probe'},token),e=>e.message==='VK_AUTH'&&e.notSent===true);
    for(const response of [()=>json({error:{error_code:5}}),()=>new Response(null,{status:401}),forbidden]){
      let attempts=0;
      const request=VK.api({sleep,fetch:async()=>{if(++attempts===1)throw new TypeError('Failed to fetch');return response();}});
      await assert.rejects(request('wall.post',{guid:'same-after-loss'},token),e=>e.message==='VK_AUTH'&&e.notSent===false);
      assert.equal(attempts,2);
    }
    console.log('PASS VK VPN switch: bounded pre-publish transport retries, identical wall GUID and auth precedence');
  }
  {
    const r=draftRig();let p=await r.runtime.begin();assert.equal(p.platform,'vk');assert.equal(p.channel,channel);p=await r.runtime.save(p.id,{...P.edits(p),text:'test',publishMode:'text',vkSigned:true,vkNativeSource:true},p.revision);
    await assert.rejects(r.runtime.publish(p.id,p.revision-1),/POST_CHANGED/);const when=1800007200000,scheduled=await r.runtime.schedule(p.id,p.revision,'at',when);assert.equal(scheduled.state,'remote_scheduled');assert.equal(scheduled.scheduledAt,when);assert.equal(r.published[0].options.publishDate,when/1000);await r.runtime.runDue();assert.equal(r.published.length,1);await assert.rejects(r.runtime.publish(p.id,scheduled.revision),/POST_BUSY/);
    const uncertain=draftRig();let q=await uncertain.runtime.begin();q=await uncertain.runtime.save(q.id,{...P.edits(q),text:'test',publishMode:'text'},q.revision);uncertain.mode='lost';await assert.rejects(uncertain.runtime.publish(q.id,q.revision),/EXPORT_UNCERTAIN/);q=await uncertain.store.get(q.id);assert.equal(q.state,'uncertain');await assert.rejects(uncertain.runtime.publish(q.id,q.revision),/POST_BUSY/);q=await uncertain.runtime.markPublished(q.id,q.revision);assert.equal(q.state,'published');assert.equal(uncertain.published.length,1);
    const denied=draftRig();let x=await denied.runtime.begin();x=await denied.runtime.save(x.id,{...P.edits(x),text:'test',publishMode:'text'},x.revision);denied.mode='denied';await assert.rejects(denied.runtime.publish(x.id,x.revision),/VK_PERMISSION/);assert.equal((await denied.store.get(x.id)).state,'draft');
  }
  console.log('PASS VK drafts: revision fence, native scheduler, no local resends, durable uncertainty and explicit manual confirmation');
  {
    const r=draftRig(),telegram='-1001234567890';
    const empty=await r.runtime.begin({workspace:true,editorChannel:channel});
    const first=await r.runtime.begin({workspace:true,editorChannel:telegram});
    const source='https://x.com/artist/status/123',attachment={id:'job-post-00000000-0000-4000-8000-000000000042',mime:'image/jpeg',name:'photo.jpg',state:'ready',size:5};
    r.files.set(attachment.id,new Blob(['photo']));
    const post=await r.store.change(first.id,p=>({...p,source,captureKey:'a'.repeat(64),items:[attachment],signatureText:'Telegram signature',text:'Post from X',revision:p.revision+1}));
    const value={...P.edits(post),channel,platform:'vk',signatureText:'VK signature',silent:true,vkCloseComments:true,telegramCaptionAbove:true};
    const destination=await r.store.change(empty.id,p=>({...p,text:'Another post',revision:p.revision+1}));
    await assert.rejects(r.runtime.save(post.id,value,post.revision),/POST_DRAFT_IN_USE/);
    assert.deepEqual(await r.store.get(post.id),post);assert.deepEqual(await r.store.get(empty.id),destination);
    const cleared=await r.runtime.save(empty.id,{...P.edits(destination),text:''},destination.revision);
    const moved=await r.runtime.save(post.id,value,post.revision);
    assert.equal(moved.id,post.id);assert.equal(moved.source,source);assert.equal(moved.captureKey,post.captureKey);assert.deepEqual(moved.items,[attachment]);
    const restored=await r.store.get(empty.id);
    assert.equal(restored.channel,telegram);assert.equal(restored.signatureText,'Telegram signature');assert.equal(restored.text,'');assert.deepEqual(restored.items,[]);
    await assert.rejects(r.runtime.save(empty.id,P.edits(cleared),cleared.revision),/POST_CHANGED/);
    const scheduled=await r.runtime.schedule(moved.id,moved.revision,'at',1800007200000);
    assert.equal(scheduled.state,'remote_scheduled');assert.equal(r.published.length,1);assert.equal(r.published[0].t.root,channel);assert.equal(r.published[0].options.silent,true);
    assert.equal(r.published[0].options.closeComments,true);assert.equal(r.published[0].options.captionAbove,undefined);
    assert.match(r.published[0].text,/VK signature/);assert.doesNotMatch(r.published[0].text,/Telegram signature/);
  }
  console.log('PASS switch to VK: empty slot permits scheduling, restores the original template, and protects occupied drafts and stale revisions');
  {
    assert.equal(P.edits({text:'a'.repeat(15895),channel,delivery:'media',includeSource:true}).platform,'vk');assert.throws(()=>P.edits({text:'a'.repeat(15896),channel,delivery:'media',includeSource:true}),/POST_INVALID/);assert.throws(()=>P.edits({text:'x',channel,platform:'telegram',delivery:'media',includeSource:true}),/POST_INVALID/);
    const p={text:'post',channel,source:'https://example.org/original',includeSource:true,language:'en',vkNativeSource:true,signatureText:'My channel'};assert.equal(P.vkCaption(p),'post\n\nMy channel');
    const library=P.presetLibrary({items:[{id:'preset-00000000-0000-4000-8000-000000000001',name:'VK preset',channel,format:{vkNativeSource:true,vkSigned:true}}],defaults:{}});assert.equal(library.items[0].platform,'vk');assert.equal(library.items[0].format.vkSigned,true);
    const source=fs.readFileSync(require('node:path').join(__dirname,'../background.js'),'utf8').replace(/\r\n/g,'\n'),start=source.indexOf("if(chrome.runtime?.onMessage?.addListener)chrome.runtime.onMessage.addListener((m,sender,respond)=>{\n  if(!['VK_STATUS'"),end=source.indexOf('// Posting commands are full-page only;',start);let listener,called=0;
    const ctx={chrome:{runtime:{id:'own',getURL:p=>'chrome-extension://own/'+p,onMessage:{addListener:fn=>listener=fn}}},vkAccounts:{status:async()=>({state:'disconnected'}),call:async()=>{called++;return 1;}}};vm.runInNewContext(source.slice(start,end),ctx);
    for(const url of ['https://vk.com','chrome-extension://own/popup/quick.html','chrome-extension://own/popup/preview.html']){let reply;assert.equal(listener({action:'VK_API'},{id:'own',url},v=>reply=v),false);assert.equal(reply.error,'FORBIDDEN');}
    const reply=await new Promise(resolve=>listener({action:'VK_API',target,method:'wall.post',params:{owner_id:-42}},{id:'own',url:'chrome-extension://own/offscreen.html'},resolve));assert.equal(reply.success,true);assert.equal(called,1);
  }
  console.log('PASS VK contracts: text limits, platform/preset persistence, native-source copy and sender isolation');
  {
    const store=P.database(idb()),id='post-00000000-0000-4000-8000-000000000001';
    const base={id,state:'published',publishedAt:1,revision:1,channel,platform:'vk',target:{...target},messageIds:[98],items:[],publishMode:'text',text:'old',includeSource:false,delivery:'media',signatureText:'Credit',language:'en'};
    await store.change(id,()=>structuredClone(base));let remote={owner_id:-42,id:98,text:P.vkCaption(base)},calls=[],mode='ok',lastExtra;
    const runtime=MediaLatchPostRuntime.create({store,now:()=>10,vkEditTarget:async(root,account)=>{assert.equal(root,channel);if(account!=='7')throw Error('VK_ACCOUNT_CHANGED');return target;},vkEditCall:async(t,postId,message,extra)=>{assert.equal(t,target);assert.equal(postId,98);calls.push(message===undefined?'get':'edit');if(message!==undefined)lastExtra=extra;if(message===undefined)return {items:[remote]};if(mode==='denied')throw VK.fail('VK_PERMISSION');remote={...remote,text:message};if(mode==='lost')throw VK.fail('VK_UNAVAILABLE',false);return {post_id:98};}});
    await assert.rejects(runtime.editPublishedVk(id,0,'new'),/POST_INVALID/);
    await assert.rejects(runtime.editPublishedVk(id,2,'new'),/POST_CHANGED/);
    let p=await runtime.editPublishedVk(id,1,'new');assert.equal(p.text,'new');assert.equal(p.state,'published');assert.deepEqual(p.messageIds,[98]);assert.deepEqual(calls,['get','edit']);assert.equal(remote.text,P.vkCaption(p));
    let release;const barrier=new Promise(resolve=>release=resolve);const slow=MediaLatchPostRuntime.create({store,vkEditTarget:async()=>{await barrier;return target;},vkEditCall:async()=>({items:[{...remote,text:'external'}]})});const pending=slow.editPublishedVk(id,p.revision,'pending');await assert.rejects(slow.editPublishedVk(id,p.revision,'pending'),/POST_BUSY/);release();await assert.rejects(pending,/VK_EDIT_CONFLICT/);p=await store.get(id);
    mode='denied';await assert.rejects(runtime.editPublishedVk(id,p.revision,'denied'),/VK_PERMISSION/);p=await store.get(id);assert.equal(p.text,'new');assert.equal(p.vkEdit,undefined);
    mode='lost';await assert.rejects(runtime.editPublishedVk(id,p.revision,'retry'),/VK_UNAVAILABLE/);p=await store.get(id);assert.equal(p.text,'new');assert.equal(p.vkEdit.text,'retry');
    await assert.rejects(MediaLatchPosting.create({store}).remove(id,p.revision,'published'),/POST_BUSY/);
    calls=[];p=await runtime.editPublishedVk(id,p.revision,'retry');assert.equal(p.text,'retry');assert.equal(p.vkEdit,undefined);assert.deepEqual(calls,['get']);
    remote={...remote,text:'external'};await assert.rejects(runtime.editPublishedVk(id,p.revision,'newer'),/VK_EDIT_CONFLICT/);p=await store.get(id);assert.equal(p.vkEdit,undefined);assert.equal(p.text,'retry');
    for(const mutation of [{target:{...target,account:'8'}},{target:{...target,root:'vk:-43'}},{manualPublishedAt:1},{messageIds:[98,99]}]){
      p=await store.change(id,current=>({...structuredClone(base),...mutation,revision:current.revision+1}));remote={owner_id:-42,id:98,text:P.vkCaption(base)};await assert.rejects(runtime.editPublishedVk(id,p.revision,'new'),/VK_ACCOUNT_CHANGED|VK_EDIT_UNSUPPORTED/);
    }
    p=await store.change(id,current=>({...structuredClone(base),revision:current.revision+1}));remote={owner_id:-43,id:98,text:'old'};await assert.rejects(runtime.editPublishedVk(id,p.revision,'new'),/VK_PROTOCOL/);
    mode='ok';p=await store.change(id,current=>({...structuredClone(base),revision:current.revision+1,publishMode:'media',items:[{id:'one'}],buttonUrl:'https://example.org/button',vkSigned:true,vkNativeSource:true,source:'https://example.org/source'}));
    const attachments=['photo','video','doc','audio','poll','album'].map((type,i)=>({type,[type]:{owner_id:-42,id:i+1,access_key:'key_'+i}}));attachments.push({type:'link',link:{url:'https://example.org/button'}});
    remote={owner_id:-42,id:98,text:P.vkCaption(p),attachments,signer_id:7,copyright:{link:'https://example.org/source'}};p=await runtime.editPublishedVk(id,p.revision,'new');assert.deepEqual(lastExtra,{attachments:'photo-42_1_key_0,video-42_2_key_1,doc-42_3_key_2,audio-42_4_key_3,poll-42_5_key_4,album-42_6_key_5,https://example.org/button',signed:1,copyright:'https://example.org/source'});
    remote={owner_id:-42,id:98,text:P.vkCaption(p),attachments:[...Array.from({length:10},(_,i)=>({type:'photo',photo:{owner_id:-42,id:i+1}})),{type:'link',link:{url:p.buttonUrl}}]};p=await runtime.editPublishedVk(id,p.revision,'Full album');assert.equal(lastExtra.attachments.split(',').length,11);
    for(const bad of [[{type:'photo'}],[{type:'unknown',unknown:{owner_id:-42,id:1}}],[{type:'photo',photo:{owner_id:-42,id:1,access_key:'bad,key'}}],[{type:'link',link:{url:'https://example.org/a,b'}}],[{type:'link',link:{url:'https://user:pass@example.org/a'}}],[{type:'link',link:{url:'https://example.org/a\u0000b'}}]]){remote={owner_id:-42,id:98,text:P.vkCaption(p),attachments:bad};calls=[];await assert.rejects(runtime.editPublishedVk(id,p.revision,'later'),/VK_EDIT_UNSUPPORTED/);assert.deepEqual(calls,['get']);p=await store.get(id);}

  }
  {
    const store=P.database(idb()),now=1800000000000,ids=[1,2,3].map(n=>'post-00000000-0000-4000-8000-'+String(n).padStart(12,'0'));
    for(const [i,id] of ids.entries())await store.change(id,()=>({id,revision:1,state:i?'draft':'remote_scheduled',channel:i===0?'vk:-43':channel,scheduledAt:now+50000000}));
    const manual=now+3*3600000,times=[],remote=[manual];let unavailable=false;
    const runtime=MediaLatchPostRuntime.create({store,now:()=>now,target:async()=>target,vkScheduledSlots:async pinned=>{assert.deepEqual(pinned,target);if(unavailable)throw Error('VK_NETWORK');return [...remote];},alarms:{},request:async(action,m)=>{times.push(m.publishAt);remote.push(m.publishAt);await store.change(m.id,p=>({...p,state:'remote_scheduled',scheduledAt:m.publishAt}));}});
    unavailable=true;await assert.rejects(runtime.schedule(ids[1],1,'queue'),/VK_NETWORK/);assert.deepEqual(times,[]);
    unavailable=false;await runtime.schedule(ids[1],1,'queue');remote.length=0;await runtime.schedule(ids[2],1,'queue');assert.deepEqual(times,[manual+7200000,now+7200000]);
    const item='job-post-00000000-0000-4000-8000-000000000001';await store.change(ids[1],p=>({...p,state:'draft',items:[{id:item,state:'ready',vkUploaded:{id:1}}]}));const p=await store.get(ids[1]);
    const drop=MediaLatchPostRuntime.create({store,request:async()=>{throw Error('cleanup failed');}});await assert.rejects(drop.dropItem(p.id,item,p.revision),/cleanup failed/);const saved=await store.get(p.id);assert.equal(saved.items[0].state,'failed');assert.equal(saved.items[0].vkUploaded,undefined);
  }
  {
    const now=1800000000000,rows=new Map(),ids=[1,2,3,4,5].map(n=>'post-00000000-0000-4000-8000-'+String(n).padStart(12,'0'));
    ids.forEach((id,i)=>rows.set(id,{id,revision:1,state:'draft',channel:i===2?'vk:-43':channel}));
    let release,started;const barrier=new Promise(resolve=>release=resolve),entered=new Promise(resolve=>started=resolve),calls=[];
    const store={get:async id=>structuredClone(rows.get(id)),all:async()=>[...rows.values()].map(row=>structuredClone(row))};
    const remote=new Map();
    const runtime=MediaLatchPostRuntime.create({store,now:()=>now,target:async root=>({...target,root}),vkScheduledSlots:async pinned=>remote.get(pinned.root) || [],alarms:{},request:async(action,m)=>{calls.push(m);if(m.id===ids[0]){started();await barrier;}if(m.id===ids[3])throw Error('queue failure');const slots=remote.get(m.target.root) || [];remote.set(m.target.root,[...slots,m.publishAt]);rows.set(m.id,{...rows.get(m.id),state:'remote_scheduled',scheduledAt:m.publishAt});}});
    const first=runtime.schedule(ids[0],1,'queue');await entered;const second=runtime.schedule(ids[1],1,'queue');
    const other=await runtime.schedule(ids[2],1,'queue');assert.equal(other.scheduledAt,now+7200000);assert(!calls.some(call=>call.id===ids[1]));
    release();const [a,b]=await Promise.all([first,second]);assert.equal(a.scheduledAt,now+7200000);assert.equal(b.scheduledAt,now+14400000);
    const failed=runtime.schedule(ids[3],1,'queue'),next=runtime.schedule(ids[4],1,'queue');await assert.rejects(failed,/queue failure/);assert.equal((await next).scheduledAt,now+21600000);
  }
  console.log('PASS VK published text edit: receipt, revision, remote media/conflict and uncertain retry');
})().catch(e=>{console.error(e);process.exitCode=1;});
