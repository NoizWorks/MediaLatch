'use strict';
// Channel photos are private advisory metadata, never credentials or upload authority.
const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
for(const f of ['cloud_destination','cloud_http','cloud_drive','cloud_yandex','cloud_mega','cloud_telegram'])require('../lib/'+f);
require('../worker/cloud_accounts');
const {memoryStore,json}=require('./helpers/cloud_fakes.cjs');
const TOKEN='123456789:'+ 'a'.repeat(35),BOT='123456789',CHAT='-1001234567890',OTHER='-1009876543210';
const PNG=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a3h0AAAAASUVORK5CYII=','base64'),AVATAR='data:image/png;base64,'+PNG.toString('base64');
function fixture(){
  const s={calls:[],imageCalls:0,title:'Art Archive',username:'art_vault',photo:true,path:'photos/channel.png',hold:null,image:()=>new Response(PNG),fileSize:PNG.length,member:true,now:10000000};
  s.fetch=async(url,init)=>{
    assert.equal(init.credentials,'omit');assert.equal(init.redirect,'error');assert.equal(init.cache,'no-store');assert.equal(init.referrerPolicy,'no-referrer');
    if(url.startsWith('https://api.telegram.org/file/bot'+TOKEN+'/')){s.imageCalls++;assert.equal(url,'https://api.telegram.org/file/bot'+TOKEN+'/'+s.path);if(s.hold)await s.hold;return s.image();}
    const method=new URL(url).pathname.split('/').at(-1);assert.equal(url,'https://api.telegram.org/bot'+TOKEN+'/'+method);const body=JSON.parse(init.body);s.calls.push({method,body});
    if(method==='getMe')return json(200,{ok:true,result:{id:Number(BOT),is_bot:true,username:'testbot'}});
    if(method==='getChat')return json(200,{ok:true,result:{id:Number(body.chat_id.startsWith('@')?CHAT:body.chat_id),type:'channel',title:s.title,username:s.username,...s.photo?{photo:{small_file_id:'photo-id'}}:{}}});
    if(method==='getChatMember')return json(200,{ok:true,result:{user:{id:Number(BOT)},status:'administrator',can_post_messages:s.member}});
    if(method==='getFile')return json(200,{ok:true,result:{file_id:'photo-id',file_path:s.path,file_size:s.fileSize}});
    throw Error('Unexpected API '+method);
  };
  s.client=()=>MediaLatchCloudTelegram.createTelegram({http:MediaLatchCloudHttp.createHttp({fetch:s.fetch}),fetch:s.fetch,token:async()=>TOKEN});
  s.store=memoryStore();s.chrome={runtime:{getManifest:()=>({})},storage:{local:{get:async d=>d,set:async()=>{}}}};
  s.accounts=(extra={})=>MediaLatchCloudAccounts.create({chrome:s.chrome,store:s.store,fetch:s.fetch,now:()=>s.now,...extra});return s;
}
async function until(fn){for(let i=0;i<100;i++){if(fn())return;await new Promise(r=>setImmediate(r));}throw Error('Missing async boundary');}
(async()=>{
  {
    const s=fixture(),accounts=s.accounts();
    for(const [input,chat] of [[' art_vault ','@art_vault'],['@art_vault','@art_vault'],['https://t.me/art_vault/','@art_vault'],[CHAT,CHAT]]){
      s.calls.length=0;
      await accounts.connectTelegram(TOKEN,input);
      assert.equal(s.calls.find(call=>call.method==='getChat').body.chat_id,chat);
    }
    const previous=await s.store.account('telegram');
    for(const input of ['@TestBot','testbot','https://t.me/testbot']){
      s.calls.length=0;
      await assert.rejects(accounts.connectTelegram(TOKEN,input),{message:'CLOUD_CHANNEL_IS_BOT'});
      assert.deepEqual(s.calls.map(call=>call.method),['getMe']);
      assert.deepEqual(await s.store.account('telegram'),previous);
    }
    for(const input of ['https://t.me/+invite','https://t.me/art_vault/123','https://example.test/art_vault']){
      s.calls.length=0;
      await assert.rejects(accounts.connectTelegram(TOKEN,input),{message:'CLOUD_CHANNEL_INVALID'});
      assert.deepEqual(s.calls,[]);
    }
  }
  {
    const s=fixture(),c=s.client();assert.deepEqual(await c.channel(CHAT,BOT),{id:CHAT,label:s.title,username:s.username});assert.equal(s.imageCalls,0,'send-time proof does not fetch photos');
    const got=await c.channel(CHAT,BOT,true);assert.equal(got.avatar,AVATAR);assert(!JSON.stringify(got).includes(TOKEN));assert(!JSON.stringify(got).includes('api.telegram.org'));
    s.photo=false;assert.equal((await c.channel(CHAT,BOT,true)).avatar,'');
    s.member=false;await assert.rejects(c.channel(CHAT,BOT,true),/CLOUD_CHANNEL_DENIED/);
  }
  for(const path of ['../channel.png','photos/../channel.png','https://evil.test/channel.png','photos/file.png?token=x','photos/%2e%2e/file.png','photos/file.svg']){
    const s=fixture();s.path=path;assert.equal((await s.client().channel(CHAT,BOT,true)).avatar,undefined);assert.equal(s.imageCalls,0,'unsafe path never receives a token');
  }
  {
    const s=fixture();s.fileSize=65537;assert.equal((await s.client().channel(CHAT,BOT,true)).avatar,undefined);assert.equal(s.imageCalls,0);
    s.fileSize=PNG.length;s.image=()=>new Response('<svg xmlns="http://www.w3.org/2000/svg"/>');assert.equal((await s.client().channel(CHAT,BOT,true)).avatar,undefined,'non-raster bytes rejected');
    let cancelled=false;s.image=()=>new Response(new ReadableStream({start(c){c.enqueue(new Uint8Array(65537));},cancel(){cancelled=true;}}));assert.equal((await s.client().channel(CHAT,BOT,true)).avatar,undefined);assert(cancelled,'oversized stream cancelled');
    s.image=()=>new Response(PNG,{headers:{'content-length':'999999'}});assert.equal((await s.client().channel(CHAT,BOT,true)).avatar,undefined);
  }
  {
    const s=fixture(),a=s.accounts();await a.connectTelegram(TOKEN,CHAT);await a.connectTelegram('',OTHER);await a.selectChannel(CHAT);const destination=await a.postingTarget(CHAT,'document');
    assert.equal(s.imageCalls,0,'connection is independent from photos');let release;s.hold=new Promise(r=>release=r);
    const one=a.refreshTelegramChannels(),two=a.refreshTelegramChannels();assert.equal(one,two,'same account shares a single refresh');await until(()=>s.imageCalls===2);release();await one;s.hold=null;
    const tg=(await a.status()).providers.find(p=>p.id==='telegram');assert.equal(tg.channel,CHAT);assert(tg.channels.every(c=>c.avatar===AVATAR&&c.username==='art_vault'));assert(!JSON.stringify(tg).includes(TOKEN));assert(!JSON.stringify(tg).includes('avatarAt'));
    assert.deepEqual(await a.postingTarget(CHAT,'document'),destination,'photo refresh never changes the pinned posting target');
    const before=s.calls.length;await a.status();await a.refreshTelegramChannels();await s.accounts().refreshTelegramChannels();assert.equal(s.calls.length,before,'cache survives a worker restart; status never fetches');
    s.title='Renamed';s.username=undefined;s.photo=false;await a.refreshTelegramChannels(true);const clean=(await a.status()).providers.find(p=>p.id==='telegram').channels;assert(clean.every(c=>c.label==='Renamed'&&!c.avatar&&!c.username),'removed photo/handle disappear');
    s.photo=true;s.username='art_vault';await a.refreshTelegramChannels(true);s.image=()=>new Response(null,{status:503});await a.refreshTelegramChannels(true);assert((await a.status()).providers.find(p=>p.id==='telegram').channels.every(c=>c.avatar===AVATAR),'temporary photo failure retains last good image');
    s.now+=300001;s.image=()=>new Response(PNG);await a.refreshTelegramChannels();assert.equal((await a.status()).providers.find(p=>p.id==='telegram').state,'connected');
  }
  {
    const s=fixture();await s.accounts().connectTelegram(TOKEN,CHAT);await s.accounts().refreshTelegramChannels();s.now-=600000;await s.accounts().refreshTelegramChannels();
    assert.equal((await s.store.account('telegram')).channels[0].avatarAt,s.now,'clock rollback heals the future timestamp after one successful refresh');
    const calls=s.calls.length;await s.accounts().refreshTelegramChannels();assert.equal(s.calls.length,calls,'healed timestamp is fresh after worker restart');
  }
  {
    const s=fixture();let expire;const timer={};const a=s.accounts({setTimeout:(fn,ms)=>ms===30000?(expire=fn,timer):setTimeout(fn,ms),clearTimeout:id=>{if(id!==timer)clearTimeout(id);}});
    await a.connectTelegram(TOKEN,CHAT);let release;s.hold=new Promise(r=>release=r);const pending=a.refreshTelegramChannels();await until(()=>s.imageCalls===1);expire();release();await pending;
    const calls=s.calls.length;await a.refreshTelegramChannels();assert.equal(s.calls.length,calls,'an expired refresh backs off instead of retrying on every Posts poll');
    assert(!(await a.status()).providers.find(p=>p.id==='telegram').channels[0].avatar,'aborted metadata is never committed');
    s.hold=null;await a.refreshTelegramChannels(true);assert.equal(s.imageCalls,2,'explicit refresh can bypass the advisory backoff');
  }
  {
    const s=fixture(),a=s.accounts();await a.connectTelegram(TOKEN,CHAT);let release;s.hold=new Promise(r=>release=r);const pending=a.refreshTelegramChannels();await until(()=>s.imageCalls===1);await a.disconnect('telegram');release();await pending;assert.equal(await s.store.account('telegram'),undefined,'late photo cannot resurrect a disconnected account');
  }
  {
    const s=fixture(),a=s.accounts();await a.connectTelegram(TOKEN,CHAT);let release;s.hold=new Promise(r=>release=r);const pending=a.refreshTelegramChannels();await until(()=>s.imageCalls===1);await a.connectTelegram(TOKEN,OTHER);release();await pending;assert.equal((await a.status()).providers.find(p=>p.id==='telegram').channel,OTHER);assert((await a.status()).providers.find(p=>p.id==='telegram').channels.every(c=>!c.avatar),'late metadata cannot replace newer connection state');
  }
  {
    const {telegramChannels,channelAvatar}=await import('../ui/src/core/cloud.js');
    const input=[{id:CHAT,label:'Channel',avatar:AVATAR,username:'art_vault',token:TOKEN,avatarAt:1},{id:OTHER,label:'Channel',avatar:'https://api.telegram.org/file/bot'+TOKEN+'/x.jpg',username:'bad<script>'}];
    const clean=telegramChannels(input);assert.equal(clean[0].avatar,AVATAR);assert.equal(clean[0].username,'art_vault');assert.equal(clean[1].avatar,undefined);assert.equal(clean[1].username,undefined);assert(!JSON.stringify(clean).includes(TOKEN));
    for(const v of ['data:image/svg+xml;base64,PHN2Zy8+',AVATAR+'!','data:image/png;base64,'+'A'.repeat(88000),'javascript:alert(1)'])assert.equal(channelAvatar(v),'');
    assert(!JSON.stringify(MediaLatchCloudTelegram.channels(input)).includes(TOKEN));
  }
  {
    const s=fixture(),a=s.accounts(),key='pinnedTelegramChannels';
    const channels=Array.from({length:21},(_,i)=>({id:'-10012345678'+String(i).padStart(2,'0'),label:'Channel '+i}));
    const ids=channels.map(c=>c.id),prefs={saveBackend:'local',[key]:['bad',17,ids[0],ids[0]]};
    s.chrome.storage.local={get:async key=>typeof key==='string'?{[key]:structuredClone(prefs[key])}:{...key,...prefs},set:async value=>Object.assign(prefs,structuredClone(value))};
    await s.store.setAccount({provider:'telegram',method:'session',channel:ids[0],channels});
    const before=await s.store.account('telegram');
    const pins=MediaLatchCloud.telegramPins;
    assert.deepEqual(pins(prefs[key]),[ids[0]],'old or malformed pin records are sanitized on read');
    assert.deepEqual(pins(ids),ids.slice(0,20),'the reader caps the validated, unique ids');
    assert.deepEqual(await Promise.all([a.pinChannel(ids[1],true),a.pinChannel(ids[2],true)]),[ids.slice(0,2),ids.slice(0,3)],'concurrent windows preserve both pin writes in order');
    assert.deepEqual(await s.accounts().pinChannel(ids[2],true),ids.slice(0,3),'a restarted worker reads persisted pins and retries are idempotent');
    await assert.rejects(a.pinChannel(Number(ids[0]),true),/CLOUD_CHANNEL_INVALID/);
    await assert.rejects(a.pinChannel(ids[0],'true'),/CLOUD_CHANNEL_INVALID/);
    await assert.rejects(a.pinChannel(CHAT,true),/CLOUD_CHANNEL_INVALID/);
    for(const id of ids.slice(3,20))await a.pinChannel(id,true);
    await assert.rejects(a.pinChannel(ids[20],true),/CLOUD_CHANNEL_LIMIT/);
    assert.deepEqual(prefs[key],ids.slice(0,20));
    await a.pinChannel(ids[0],false);
    assert.deepEqual(await a.pinChannel(ids[20],true),ids.slice(1));
    assert.equal(await a.backend(),'local');
    assert.deepEqual(await s.store.account('telegram'),before,'pinning changes neither the active route nor the Telegram account');
  }
  {
    const bg=fs.readFileSync(require('node:path').join(__dirname,'../worker/download_jobs.js'),'utf8'),start=bg.indexOf('if(chrome.runtime?.onMessage?.addListener)chrome.runtime.onMessage.addListener((m,sender,respond)=>{',bg.indexOf('// Cloud destinations.')),end=bg.indexOf('\nasync function searchCloudExport',start);let listener,count=0;
    let pins=0;const deliveries=[];
    vm.runInNewContext(bg.slice(start,end),{chrome:{runtime:{id:'extension',getURL:p=>'chrome-extension://extension/'+p,onMessage:{addListener:f=>listener=f}}},MediaLatchCloud,cloudAccounts:{refreshTelegramChannels:async force=>{assert.equal(force,true);count++;},selectTelegramDelivery:async delivery=>deliveries.push(delivery),status:async()=>({providers:[]}),pinChannel:async()=>{pins++;return [CHAT];}},postOverlays:{authorize:async m=>{if(m.token!=='verified')throw Error('FORBIDDEN');}}});
    for(const sender of [{id:'other',url:'chrome-extension://extension/popup/popup.html'},{id:'extension',url:'https://example.org'},{id:'extension',url:'chrome-extension://extension/popup/preview.html'},{id:'extension',url:'chrome-extension://extension/offscreen.html'}])for(const action of ['CLOUD_TELEGRAM_CHANNELS_REFRESH','CLOUD_TELEGRAM_DELIVERY']){let answer;assert.equal(listener({action,force:true,delivery:'media'},sender,r=>answer=r),false);assert.equal(answer.error,'FORBIDDEN');}
    for(const file of ['popup/popup.html','popup/quick.html']){const answer=await new Promise(resolve=>listener({action:'CLOUD_TELEGRAM_CHANNELS_REFRESH',force:true},{id:'extension',url:'chrome-extension://extension/'+file},resolve));assert.equal(answer.success,true);}assert.equal(count,2);
    for(const [file,delivery] of [['popup/popup.html','document'],['popup/quick.html','media']])assert.equal((await new Promise(resolve=>listener({action:'CLOUD_TELEGRAM_DELIVERY',delivery},{id:'extension',url:'chrome-extension://extension/'+file},resolve))).success,true);
    assert.deepEqual(deliveries,['document','media']);
    assert.equal((await new Promise(resolve=>listener({action:'CLOUD_CONNECT_TELEGRAM'},{id:'extension',url:'chrome-extension://extension/popup/quick.html'},resolve))).error,'FORBIDDEN');
    const pin=(url,token,id='extension')=>new Promise(resolve=>listener({action:'CLOUD_TELEGRAM_PIN',channel:CHAT,pinned:true,token},{id,url},resolve));
    for(const url of ['https://example.org','chrome-extension://extension/offscreen.html','chrome-extension://extension/popup/preview.html'])assert.equal((await pin(url)).error,'FORBIDDEN');
    assert.equal((await pin('chrome-extension://extension/popup/quick.html',undefined,'other')).error,'FORBIDDEN');
    assert.equal(pins,0);
    for(const file of ['popup.html','quick.html','preview.html'])assert.deepEqual((await pin('chrome-extension://extension/popup/'+file,'verified')).pins,[CHAT]);
    assert.equal(pins,3);
  }
  console.log('PASS Telegram channel avatars and pins: bounded persistence, unchanged routing and sender scope');
})().catch(e=>{console.error(e);process.exitCode=1;});
