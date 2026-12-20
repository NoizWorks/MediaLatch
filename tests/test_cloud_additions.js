'use strict';
// Real clients with injected provider transports; no account, network, or published message.
const assert=require('node:assert/strict'),{EventEmitter}=require('node:events');
for(const f of ['folder_path','cloud_destination','cloud_http','cloud_drive','cloud_yandex','cloud_mega','cloud_telegram','cloud_export'])require('../lib/'+f);
require('../worker/cloud_accounts');
const {memoryStore,json}=require('./helpers/cloud_fakes.cjs');
const TOKEN='123456789:'+ 'a'.repeat(35),BOT='123456789',CHAT='-1001234567890';
const session=JSON.stringify({v:1,key:'a'.repeat(22),sid:'b'.repeat(48),user:'abcdefghijk'});
const tick=()=>new Promise(r=>setImmediate(r));
async function until(fn){for(let i=0;i<200;i++){const r=await fn();if(r)return r;await tick();}throw Error('Timed out');}
function telegram(){
  const log=[],s={log,post:null,member:{user:{id:Number(BOT)},status:'administrator',can_post_messages:true},bot:{id:Number(BOT),is_bot:true,username:'testbot'}};
  s.fetch=async(url,init)=>{
    assert(url.startsWith('https://api.telegram.org/bot'+TOKEN+'/'));assert.equal(init.redirect,'error');assert.equal(init.credentials,'omit');assert.equal(init.referrerPolicy,'no-referrer');
    const method=url.split('/').at(-1),body=init.body instanceof FormData?init.body:JSON.parse(init.body);log.push({method,body});
    if(method==='getMe')return json(200,{ok:true,result:s.bot});
    if(method==='getChat')return json(200,{ok:true,result:{id:Number(body.chat_id.startsWith('@')?CHAT:body.chat_id),type:'channel',title:'My channel'}});
    if(method==='getChatMember')return json(200,{ok:true,result:s.member});
    if(['sendDocument','sendPhoto','sendVideo','sendAnimation'].includes(method)){
      const kind={sendDocument:'document',sendPhoto:'photo',sendVideo:'video',sendAnimation:'animation'}[method];
      const file={file_id:'accepted-file',width:120,height:80,file_size:body.get(kind).size,file_name:body.get(kind).name};
      return s.post?s.post(body,method):json(200,{ok:true,result:{chat:{id:Number(body.get('chat_id'))},message_id:42,[kind]:kind==='photo'?[file]:file}});
    }
    throw Error('Unexpected method');
  };
  return s;
}
const client=(s,delivery)=>MediaLatchCloudTelegram.createTelegram({http:MediaLatchCloudHttp.createHttp({fetch:s.fetch}),fetch:s.fetch,token:async()=>TOKEN,account:BOT,root:CHAT,delivery,serial:(_k,fn)=>fn(),sleep:async()=>{}});
function fakeSdk(){
  const files={},state={files,uploads:[],instances:[],error:null,who:{u:'abcdefghijk',email:'owner@example.test'},saved:false};let n=0;
  function dir(name,parent){const f={nodeId:String(++n).padStart(8,'a'),name,parent,directory:true,children:[],mkdir:async name=>{const child=dir(name,f);f.children.push(child);return child;},upload(opts){
    assert(state.saved,'durable receipt must precede upload');state.uploads.push(opts);const stream=new EventEmitter(),chunks=[];stream.write=b=>{chunks.push(b);return true;};stream.destroy=()=>{state.destroyed=true;};
    stream.end=()=>queueMicrotask(()=>{if(state.error){stream.emit('error',state.error);return;}const file={nodeId:'newFile1',parent:f,name:opts.name,size:Buffer.concat(chunks).length,attributes:opts.attributes};f.children.push(file);stream.emit('progress',{bytesUploaded:file.size});stream.emit('complete',file);});return stream;
  }};files[f.nodeId]=f;return f;}
  state.root=dir('root');
  class Sdk extends EventEmitter{
    constructor(options){super();this.options=options;state.instances.push(this);this.ready=state.loginError?Promise.reject(state.loginError):Promise.resolve(this);this.root=state.root;this.files=files;this.api={close:()=>{state.closed=true;},removeAllListeners(){},request:async q=>q.a==='ug'?state.who:q.a==='uq'?{cstrg:12,mstrg:100}: {}};}
    static fromJSON(v){state.restored=v;return new Sdk(v.options);}
    toJSON(){return {key:'a'.repeat(22),sid:'b'.repeat(48),options:this.options};}
    async reload(){this.files=files;}
  }
  return {Sdk,state};
}
(async()=>{
  // Exercise the real worker admission block for the two delivery controls.
  {
    const fs=require('node:fs'),vm=require('node:vm'),bg=fs.readFileSync(require('node:path').join(__dirname,'../worker/download_jobs.js'),'utf8');
    const start=bg.indexOf("if(chrome.runtime?.onMessage?.addListener)chrome.runtime.onMessage.addListener((m,sender,respond)=>{",bg.indexOf('// Cloud destinations.'));
    const end=bg.indexOf('\nasync function searchCloudExport',start);assert(start>0&&end>start);
    let listener,calls=0;const env={chrome:{runtime:{id:'extension',getURL:p=>'chrome-extension://extension/'+p,onMessage:{addListener:f=>listener=f}}},MediaLatchCloud,cloudAccounts:{selectTelegramDelivery:async v=>{assert.equal(v,'media');calls++;},status:async()=>({providers:[]})}};
    vm.runInNewContext(bg.slice(start,end),env);
    for(const sender of [{id:'other',url:'chrome-extension://extension/popup/quick.html'},{id:'extension',url:'https://example.com/',tab:{id:1}},{id:'extension',url:'chrome-extension://extension/popup/preview.html'},{id:'extension',url:'chrome-extension://extension/offscreen.html'}]){
      let reply;assert.equal(listener({action:'CLOUD_TELEGRAM_DELIVERY',delivery:'media'},sender,r=>reply=r),false);assert.equal(reply.error,'FORBIDDEN');
    }
    assert.equal(calls,0);
    for(const file of ['popup/popup.html#storage','popup/quick.html']){
      const reply=await new Promise(resolve=>assert.equal(listener({action:'CLOUD_TELEGRAM_DELIVERY',delivery:'media'},{id:'extension',url:'chrome-extension://extension/'+file},resolve),true));
      assert.equal(reply.success,true);
    }
    assert.equal(calls,2);
    console.log('PASS Telegram delivery: real worker route permits the full page and quick popup');
  }
  const {createClient,sessionValue,transport}=await import('../offscreen/mega_client.mjs');
  // The vendored SDK really encrypts, decrypts and verifies the MAC, without Function/eval.
  const sdk=await import('../lib/vendor/megajs/mega.mjs'),collect=stream=>new Promise((resolve,reject)=>{const chunks=[];stream.on('data',x=>chunks.push(Buffer.from(x)));stream.on('error',reject);stream.on('end',()=>resolve(Buffer.concat(chunks)));});
  const oldFunction=global.Function,oldEval=global.eval;let encrypted,key;
  try{global.Function=global.eval=()=>{throw Error('CSP dynamic code refused');};const enc=sdk.encrypt(Buffer.alloc(24,7));const done=collect(enc);enc.end(Buffer.from('original pixels'));encrypted=await done;key=enc.key;const dec=sdk.decrypt(key),plain=collect(dec);dec.end(encrypted);assert.equal((await plain).toString(),'original pixels');const bad=sdk.decrypt(key),rejected=collect(bad);const tampered=Buffer.from(encrypted);tampered[0]^=1;bad.end(tampered);await assert.rejects(rejected,/MAC|integrity|verification/i);}finally{global.Function=oldFunction;global.eval=oldEval;}
  assert(sessionValue(session));for(const bad of ['{}',JSON.stringify({...JSON.parse(session),options:{password:'no'}})])assert.throws(()=>sessionValue(bad),/CLOUD_AUTH_FAILED/);
  {
    const calls=[],real=createClient({fetcher:async(url,init)=>{calls.push({url,init});const requests=JSON.parse(init.body);return json(200,requests.map(q=>q.a==='ug'?{u:'abcdefghijk',email:'owner@example.test'}:q.a==='uq'?{cstrg:12,mstrg:100}:assert.fail('Unexpected SDK command '+q.a)));}});
    assert.deepEqual(await real.execute('capacity',{session,account:'abcdefghijk'}),{used:12,total:100});assert.equal(calls.length,2);assert(calls.every(q=>new URL(q.url).hostname==='g.api.mega.co.nz' && new URL(q.url).searchParams.get('sid')===JSON.parse(session).sid));
    const fs=require('node:fs'),crypto=require('node:crypto');
    assert.match(fs.readFileSync('.gitattributes','utf8'),/^\/lib\/vendor\/megajs\/\*\* -text\s*$/m,'pinned SDK checkout bytes are preserved');
    const provenance=JSON.parse(fs.readFileSync('lib/vendor/megajs/PROVENANCE.json','utf8'));
    assert.equal(crypto.createHash('sha256').update(fs.readFileSync('lib/vendor/megajs/mega.mjs')).digest('hex'),provenance.output_sha256);
  }
  {
    const {megaServer}=await import('./helpers/mega_fakes.mjs'),server=megaServer(),real=createClient({fetcher:server.fetch});
    const original=Buffer.alloc(1200000,73),blob=new Blob([original]),parts=['x','author','animation.gif'];
    const send=async id=>{const r={id,size:blob.size};await real.execute('upload',{session,account:'abcdefghijk',r,blob,parts},{save:async()=>{},progress:()=>{}});return r;};
    const first=await send('wire:first'); server.reverse=true;
    const second=await send('wire:second');assert.equal(second.parent,first.parent);assert.equal(second.name,'animation (1).gif');
    assert.equal(server.nodes.filter(n=>n.t===1).length,3,'child-first snapshots reuse every existing folder');
    assert.deepEqual(await real.execute('reconcile',{session,account:'abcdefghijk',r:first}),{verdict:'complete'},'receipt reconciliation finds files in unordered snapshots');
    const root=server.nodes.find(n=>n.t===1 && n.p==='rootnode');server.nodes.push({...root,h:'dupe0001',ts:root.ts+100});
    const third=await send('wire:third');assert.equal(third.parent,first.parent);assert.equal(third.name,'animation (2).gif');
    assert.equal(server.nodes.filter(n=>n.t===1).length,4,'an existing duplicate is preserved without creating another root');
    assert(!server.commands.some(q=>q.a==='d'||q.a==='m'),'no cleanup or moving user files');
    const storage=sdk.Storage.fromJSON({key:JSON.parse(session).key,sid:JSON.parse(session).sid,user:'abcdefghijk',options:{autoload:false,autologin:false,keepalive:false,userAgent:null,fetch:transport(server.fetch)}});
    try{
      await storage.reload();const file=storage.files[server.nodes.find(n=>n.t===0).h],dec=sdk.decrypt(file.key),plain=collect(dec);
      dec.end(Buffer.concat([...server.uploads.values()][0].chunks));assert.deepEqual(await plain,original,'multi-chunk GIF bytes survive real SDK encryption/MAC');
    }finally{storage.api.close();}
  }
  {
    const {Sdk,state}=fakeSdk(),c=createClient({Sdk});const account=await c.execute('login',{email:state.who.email,password:'private password',code:'123456'});
    assert.equal(account.token,session);assert.equal(state.instances[0].options.password,undefined);assert.equal(state.instances[0].options.secondFactorCode,undefined);assert(state.closed);assert(!account.token.includes('password'));
    assert.deepEqual(await c.execute('capacity',{session,account:'abcdefghijk'}),{used:12,total:100});assert.equal(state.restored.options.keepalive,false);assert.equal(state.restored.options.autoload,false);
    await assert.rejects(c.execute('capacity',{session,account:'otheruser12'}),/CLOUD_ACCOUNT_CHANGED/);
    state.loginError=Error('Error (-26)');await assert.rejects(c.execute('login',{email:state.who.email,password:'password'}),/CLOUD_MFA_REQUIRED/);assert.equal(state.instances.at(-1).options.password,undefined);
  }
  {
    const {Sdk,state}=fakeSdk(),c=createClient({Sdk}),blob=new Blob(['pixels']),r={id:'cloud:job-mega',size:blob.size},parts=['Images','artist','art.png'];let sent=0;
    await c.execute('upload',{session,account:'abcdefghijk',r,blob,parts},{save:async receipt=>{assert.equal(receipt.phase,'put');assert.equal(receipt.maybe,true);assert.match(receipt.hash,/^[a-f0-9]{64}$/);state.saved=true;},progress:n=>sent=n});
    assert.equal(sent,blob.size);assert(state.destroyed);assert.equal(state.uploads[0].forceHttps,true);assert.equal(state.uploads[0].maxConnections,1);assert.equal(r.filename,'Images/artist/art.png');
    assert.deepEqual(await c.execute('reconcile',{session,account:'abcdefghijk',r}),{verdict:'complete'});
    assert.deepEqual(await c.execute('reconcile',{session,account:'abcdefghijk',r:{...r,hash:'0'.repeat(64)}}),{verdict:'unknown'});
    const next={id:'cloud:job-next',size:blob.size};await c.execute('upload',{session,account:'abcdefghijk',r:next,blob,parts},{save:async()=>{},progress:()=>{}});assert.equal(next.filename,'Images/artist/art (1).png');
    const before=state.uploads.length;await assert.rejects(c.execute('upload',{session,account:'abcdefghijk',r:{size:blob.size},blob,parts},{save:async()=>{throw Error('disk failed');}}),/CLOUD_UNAVAILABLE/);assert.equal(state.uploads.length,before);
  }
  {
    const requests=[],send=transport(async(url,init)=>{requests.push({url,init});return json(200,[{ok:1}]);});
    for(const url of ['http://g.api.mega.co.nz/cs','https://evil.test/cs','https://g.api.mega.co.nz/other','https://g.api.mega.co.nz:444/cs','https://user:pass@g.api.mega.co.nz/cs','https://g.api.mega.co.nz.evil/cs'])await assert.rejects(send(url,{method:'POST'}),/CLOUD_PROTOCOL/);
    assert.equal(requests.length,0);const res=await send('https://g.api.mega.co.nz/cs?id=1&sid=private',{method:'POST',headers:{Authorization:'secret','Content-Length':'20'}});assert(res.ok);assert.equal(requests[0].init.headers.has('authorization'),false);assert.equal(requests[0].init.headers.has('content-length'),false);assert.equal(requests[0].init.credentials,'omit');
    const waits=[];let attempts=0;
    await assert.rejects(transport(async()=>{attempts++;return json(200,[-3]);},async ms=>waits.push(ms))('https://g.api.mega.co.nz/cs',{method:'POST'}),/CLOUD_UNAVAILABLE/);
    assert.equal(attempts,4);assert.deepEqual(waits,[1000,2000,4000],'explicit no-change congestion retries are bounded');
    attempts=0;const recovered=await transport(async()=>json(200,++attempts<3?[-3]:[{ok:1}]),async()=>{})('https://g.api.mega.co.nz/cs',{method:'POST'});assert.deepEqual(await recovered.json(),[{ok:1}]);
    attempts=0;await assert.rejects(transport(async()=>{attempts++;throw Error('lost reply after possible commit');},async()=>assert.fail('ambiguous mutation must not retry'))('https://g.api.mega.co.nz/cs',{method:'POST'}));assert.equal(attempts,1);
    for(const f of [[{h:'parent01',p:'parent02'},{h:'parent02',p:'parent01'}],[{h:'parent01'},{h:'parent01'}]])await assert.rejects(transport(async()=>json(200,[{ok:[],f}]))('https://g.api.mega.co.nz/cs',{method:'POST'}),/CLOUD_PROTOCOL/);
  }
  console.log('PASS MEGA SDK crypto/MAC, session minimization, folder/collision receipts and transport isolation');
  {
    let worker;const bridge=MediaLatchCloudMega.createBridge({worker:()=>worker={messages:[],postMessage(v){this.messages.push(v);},terminate(){this.terminated=true;}}});
    const abort=new AbortController(),p=bridge('capacity',{},{signal:abort.signal});abort.abort();await assert.rejects(p,/CANCELLED/);assert(worker.terminated);
    const blob=new Blob(['x']),r={id:'cloud:job-ack',size:1};let saveDone,called=false;
    const pending=bridge('upload',{blob,r},{save:()=>new Promise(resolve=>{called=true;saveDone=resolve;})});
    const receipt={...r,parent:'abcdef12',name:'x.png',filename:'x.png',marker:crypto.randomUUID(),hash:'a'.repeat(64),phase:'put',maybe:true};
    const saving=worker.onmessage({data:{event:'save',receipt}});await tick();assert(called);assert.equal(worker.messages.length,1);saveDone();await saving;assert.deepEqual(worker.messages[1],{action:'ack',ok:true});
    worker.onmessage({data:{event:'done',result:{}}});await pending;assert(worker.terminated);
    const bad=bridge('upload',{blob,r},{save:async()=>assert.fail('invalid receipt reached store')});await worker.onmessage({data:{event:'save',receipt:{...receipt,name:'other.png'}}});assert.deepEqual(worker.messages.at(-1),{action:'ack',ok:false});worker.onmessage({data:{event:'error',code:'raw private provider response'}});await assert.rejects(bad,/^Error: CLOUD_UNAVAILABLE$/);
  }
  console.log('PASS MEGA bridge cancellation, durable acknowledgement and sanitized failure');
  {
    let token='session-one',sent=0,replace=false;
    const c=MediaLatchCloudTelegram.createTelegram({issuer:'mtproto:1234',root:CHAT,account:'123',token:async()=>token,serial:(_key,run)=>run(),
      telegram:async input=>{assert.equal(input.account,'123');assert.equal(input.root,CHAT);await input.before();sent++;return [42];}});
    const blob=new Blob(['original']),r={mime:'image/png'};
    const save=async()=>{assert.equal(r.maybe,true);assert.equal(r.phase,'put');if(replace)token='session-two';};
    await c.run(r,blob,{save},['photo.png']);
    assert.equal(r.messageId,42);
    assert.equal(sent,1);
    replace=true;
    await assert.rejects(c.run(r,blob,{save},['photo.png']),{message:'CLOUD_ACCOUNT_CHANGED',notSent:true});
    assert.equal(r.maybe,false);
    assert.equal(sent,1);
    assert.equal(await c.reconcile(r),'unknown');
    console.log('PASS Telegram MTProto adapter: durable barrier and session replacement before send');
  }
  {
    const s=telegram(),c=client(s);assert.deepEqual(await c.identity(),{id:BOT,label:'@testbot'});assert.deepEqual(await c.channel('@mychannel',BOT),{id:CHAT,label:'My channel'});assert(!s.log.some(q=>q.method==='sendDocument'));
    s.member.can_post_messages=false;await assert.rejects(c.channel(CHAT,BOT),/CLOUD_CHANNEL_DENIED/);s.member.can_post_messages=true;
    const blob=new Blob(['exact original bytes']),r={size:blob.size};let saved=false;s.post=body=>{assert(saved);assert.equal(body.get('document').name,'art.png');assert.equal(body.get('document').size,blob.size);return json(200,{ok:true,result:{chat:{id:Number(CHAT)},message_id:12,document:{file_size:blob.size,file_name:'art.png'}}});};
    await c.run(r,blob,{save:async()=>{saved=true;}},['ignored','art.png']);assert.equal(r.messageId,12);assert.equal(r.filename,'art.png');assert.equal(r.maybe,true);assert.equal(await c.reconcile(r),'unknown');
    const before=s.log.length;await assert.rejects(c.run({},new Blob([new Uint8Array(50000001)]),{},['big.bin']),/CLOUD_FILE_TOO_LARGE/);assert.equal(s.log.length,before);
    s.post=()=>json(429,{ok:false,error_code:429,description:'private raw text'});const known={size:blob.size};await assert.rejects(c.run(known,blob,{save:async()=>{}},['art.png']),/CLOUD_RATE_LIMIT/);assert.equal(known.maybe,false);
    s.post=()=>{throw Error('socket lost');};const unknown={size:blob.size};await assert.rejects(c.run(unknown,blob,{save:async()=>{}},['art.png']),/CLOUD_UNAVAILABLE/);assert.equal(unknown.maybe,true);
    s.bot.id=Number.MAX_SAFE_INTEGER+1;await assert.rejects(c.identity(),/CLOUD_AUTH_FAILED/);
  }
  console.log('PASS Telegram channel/admin proof, exact documents, 50 MB limit and known versus uncertain failure');
  {
    const blob=new Blob(['receipt'],{type:'application/octet-stream'});
    const cases=[
      ['ascii-'.repeat(20)+'.jpeg','ascii_'.repeat(9)+'ascii.jpeg'],
      ['Привет-'.repeat(14)+'.png','Привет_'.repeat(4)+'Прив.png'],
      ['絵画-'.repeat(20)+'.webp','絵画_'.repeat(8)+'絵.webp'],
    ];
    const s=telegram();
    const sentNames=cases.map(([name,expected])=>{
      assert(Buffer.byteLength(name)>64);
      return expected;
    });
    let corrupt=false, before=0;
    s.post=(body,method)=>{
      const response=(file,index)=>{
        assert(Buffer.byteLength(file.name)<=64);
        return {chat:{id:Number(CHAT)},message_id:42+index,media_group_id:'group',document:{
          file_id:'exact-file',file_size:file.size,file_name:corrupt&&index===0?'substituted.dat':file.name}};
      };
      return json(200,{ok:true,result:method==='sendMediaGroup'?sentNames.map((name,i)=>{
        const file=body.get('file'+i);assert.equal(file.name,name);return response(file,i);
      }):response(body.get('document'),0)});
    };
    const fetch=s.fetch;
    s.fetch=(url,init)=>url.endsWith('/sendMediaGroup')?s.post(init.body,'sendMediaGroup'):fetch(url,init);
    const tg=client(s,'document');
    const files=cases.map(([name])=>({name,blob,mime:blob.type}));
    for(const [i,file] of files.entries()){
      const receipt={};
      const save=()=>tg.run(receipt,blob,{save:async()=>{assert.equal(receipt.filename,sentNames[i]);before++;}},[file.name]);
      await save();assert.equal(receipt.messageId,42);
      assert.deepEqual(await tg.publish([file],'',async()=>{before++;}),[42]);
      assert.equal(s.log.at(-1).body.get('document').name,sentNames[i]);
      corrupt=true;
      await assert.rejects(save,{message:'CLOUD_PROTOCOL'});
      await assert.rejects(tg.publish([file],'',async()=>{before++;}),{message:'CLOUD_PROTOCOL'});
      corrupt=false;
    }
    assert.deepEqual(await tg.publish(files,'',async()=>{before++;}),[42,43,44]);
    corrupt=true;
    await assert.rejects(tg.publish(files,'',async()=>{before++;}),{message:'CLOUD_PROTOCOL'});
    assert.equal(before,14);
    console.log('PASS Telegram Save, Post and albums use identical bounded ASCII/Cyrillic/CJK filenames and reject substituted receipts');
  }
  {
    for(const [mime,size,kind] of [['image/jpeg',50,'photo'],['image/png',50,'photo'],['video/mp4',50,'video'],['image/gif',50,'animation'],['image/webp',50,'document'],['image/jpeg',10000001,'document']]){
      const s=telegram(),blob=new Blob([new Uint8Array(size)],{type:mime}),r={size,mime};let saved=false;
      s.post=(body,method)=>{assert(saved);assert.equal(method,{photo:'sendPhoto',video:'sendVideo',animation:'sendAnimation',document:'sendDocument'}[kind]);assert.equal(body.get(kind).name,'media.bin');assert.equal(body.get(kind).size,size);assert.equal(body.has('disable_content_type_detection'),kind==='document');
        const file={file_id:'telegram-id',width:120,height:80,file_size:1,file_name:'changed'};
        return json(200,{ok:true,result:{chat:{id:Number(CHAT)},message_id:12,[kind]:kind==='photo'?[file]:kind==='document'?{...file,file_size:size,file_name:'media.bin'}:file}});};
      await client(s,'media').run(r,blob,{save:async()=>{saved=true;}},['media.bin']);assert.equal(r.messageId,12,'converted media is validated by message/type, not original file size');
    }
    const s=telegram(),blob=new Blob(['photo'],{type:'image/jpeg'}),r={size:blob.size,mime:'image/jpeg'};
    s.post=()=>json(400,{ok:false,error_code:400,description:'untrusted provider text'});await assert.rejects(client(s,'media').run(r,blob,{save:async()=>{}},['photo.jpg']),/CLOUD_MEDIA_REJECTED/);assert.equal(r.maybe,false);
    s.post=()=>{throw Error('unknown post outcome');};await assert.rejects(client(s,'media').run(r,blob,{save:async()=>{}},['photo.jpg']),/CLOUD_UNAVAILABLE/);assert.equal(r.maybe,true);
    s.post=()=>json(200,{ok:true,result:{chat:{id:Number(CHAT)},message_id:12,document:{file_size:blob.size,file_name:'photo.jpg'}}});await assert.rejects(client(s,'media').run(r,blob,{save:async()=>{}},['photo.jpg']),/CLOUD_PROTOCOL/);
  }
  console.log('PASS Telegram native photo/video/GIF routes, document fallbacks and safe media-result validation');
  {
    const s=telegram(),store=memoryStore(),prefs={},chrome={runtime:{getManifest:()=>({})},storage:{local:{get:async d=>({...d,...prefs}),set:async v=>Object.assign(prefs,v)}}};let megaCalls=0;
    const accounts=MediaLatchCloudAccounts.create({store,chrome,fetch:s.fetch,mega:async(action,input)=>{megaCalls++;if(action==='login')return {accountId:'abcdefghijk',issuer:'megajs:1',label:'owner@example.test',method:'session',token:session};return {used:0,total:100};}});
    await accounts.connectMega({email:'owner@example.test',password:'not persisted'});const stored=await store.account('mega');assert.equal(stored.token,session);assert(!JSON.stringify(stored).includes('not persisted'));await accounts.select('mega');assert.equal((await accounts.capture()).provider,'mega');
    await accounts.connectTelegram(TOKEN,'@mychannel');await assert.rejects(accounts.select('telegram'),/INVALID_BACKEND/);const pinned=await accounts.postingTarget(CHAT,'document');assert.equal(pinned.root,CHAT);
    assert.equal(pinned.delivery,'document');await accounts.selectTelegramDelivery('media');const media=await accounts.postingTarget(CHAT,'media');assert.equal(media.delivery,'media');assert(MediaLatchCloud.validDestination(media));assert.equal(pinned.delivery,'document','already captured targets do not change');
    await assert.rejects(accounts.selectTelegramDelivery('other'),/INVALID_REQUEST/);assert(!MediaLatchCloud.validDestination({...media,extra:'no'}));assert(!MediaLatchCloud.validDestination({...media,delivery:'other'}));
    await accounts.connectTelegram(undefined,'-1001234567899');await accounts.selectChannel(CHAT);assert.equal(pinned.root,CHAT);
    assert.equal((await accounts.capture()).provider,'mega','posting configuration leaves the save destination alone');
    assert.equal((await accounts.status()).providers.find(p=>p.id==='telegram').delivery,'media','adding a channel retains the same bot delivery preference');await accounts.selectTelegramDelivery('document');assert.equal((await accounts.status()).providers.find(p=>p.id==='telegram').delivery,'document');
    const status=await accounts.status();assert.equal(status.providers.find(p=>p.id==='telegram').channels.length,2);assert(!JSON.stringify(status).includes(TOKEN));assert(!JSON.stringify(status).includes(JSON.parse(session).sid));assert.equal(status.providers.find(p=>p.id==='mega').method,'session');
    await assert.rejects(accounts.selectChannel('-1009999999999'),/CLOUD_CHANNEL_INVALID/);await accounts.capacity('telegram');assert.equal(megaCalls,1,'Telegram never reads cloud quota');
    await accounts.token('telegram',BOT,'botapi:'+BOT,true).catch(()=>{});assert.equal((await accounts.status()).providers.find(p=>p.id==='telegram').state,'reconnect');
  }
  console.log('PASS private accounts, per-channel destination capture, no secret status and reconnect');
  {
    const s=telegram(),store=memoryStore(),blob=new Blob(['active']),job={id:'job-active',filename:'art.png',mime:'image/png',total:blob.size,destination:{kind:'cloud',provider:'telegram',account:BOT,issuer:'botapi:'+BOT,root:CHAT}};let release;
    s.post=body=>new Promise(resolve=>release=()=>resolve(json(200,{ok:true,result:{chat:{id:Number(CHAT)},message_id:1,document:{file_size:blob.size,file_name:body.get('document').name}}})));
    const exporter=MediaLatchCloudExport.createCloudExporter({store,FolderPath:ImageSaverFolderPath,file:async()=>blob,fetch:s.fetch,token:async()=>TOKEN,sleep:async()=>{}});
    await exporter.write(job,'blob:active');await until(()=>release);const active=await exporter.search('cloud:job-active');assert.equal(active.state,'in_progress');assert.equal(active.error,'');release();await until(async()=>(await exporter.search(active.id)).state==='complete');
  }
  console.log('PASS a normal active cloud export has no uncertainty error');
  {
    const s=telegram(),store=memoryStore(),blob=new Blob(['binary']),job={id:'job-tg',op:'op-tg',filename:'Photos/art.png',mime:'image/png',total:blob.size,destination:{kind:'cloud',provider:'telegram',account:BOT,issuer:'botapi:'+BOT,root:CHAT}};
    s.post=()=>{throw Error('lost after send');};const d={store,FolderPath:ImageSaverFolderPath,file:async()=>blob,fetch:s.fetch,token:async()=>TOKEN,sleep:async()=>{}},exporter=MediaLatchCloudExport.createCloudExporter(d);
    await exporter.write(job,'blob:tg');await until(async()=>(await exporter.search('cloud:job-tg'))?.state==='unknown');assert.equal(s.log.filter(q=>q.method==='sendDocument').length,1);
    await assert.rejects(exporter.write(job,'blob:again'),/EXPORT_UNCERTAIN/);const restart=MediaLatchCloudExport.createCloudExporter(d);await restart.resume('cloud:job-tg');await restart.search('cloud:job-tg');assert.equal(s.log.filter(q=>q.method==='sendDocument').length,1);
    await assert.rejects(restart.write({...job,destination:{...job.destination,root:'-1001234567899'}},'blob:other'),/INVALID_DESTINATION/);
    await assert.rejects(restart.write({...job,destination:{...job.destination,delivery:'media'}},'blob:other-mode'),/INVALID_DESTINATION/);
  }
  {
    const s=telegram(),store=memoryStore(),blob=new Blob(['gif'],{type:'image/gif'}),job={id:'job-tg-media',filename:'art.gif',mime:'image/gif',total:blob.size,destination:{kind:'cloud',provider:'telegram',account:BOT,issuer:'botapi:'+BOT,root:CHAT,delivery:'media'}};
    s.post=()=>{throw Error('lost after send');};const d={store,FolderPath:ImageSaverFolderPath,file:async()=>blob,fetch:s.fetch,token:async()=>TOKEN,sleep:async()=>{}},exporter=MediaLatchCloudExport.createCloudExporter(d);
    await exporter.write(job,'blob:tg-media');await until(async()=>(await exporter.search('cloud:job-tg-media'))?.state==='unknown');assert.equal((await store.receipt('cloud:job-tg-media')).delivery,'media');assert.equal(s.log.filter(q=>q.method==='sendAnimation').length,1);
    await assert.rejects(exporter.write(job,'blob:again'),/EXPORT_UNCERTAIN/);const restart=MediaLatchCloudExport.createCloudExporter(d);await restart.resume('cloud:job-tg-media');await restart.search('cloud:job-tg-media');assert.equal(s.log.filter(q=>q.method==='sendAnimation').length,1,'uncertain media is not reposted across restart');
  }
  console.log('PASS Telegram durable uncertainty blocks duplicate posts across retry/restart/channel switch');
})().catch(e=>{console.error(e.stack);process.exitCode=1;});
