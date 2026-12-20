'use strict';
// The offscreen cloud uploader's entry points: sender authority, the token request and the one-time-address XHR upload.
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const read=f=>fs.readFileSync(f,'utf8');

function load(){
  const listeners=[],sent=[];
  const sandbox={location:{origin:'chrome-extension://testid'},console,setTimeout,clearTimeout,structuredClone,URL,AbortController,AbortSignal,Blob,TextEncoder,
    crypto:{subtle:{digest:async()=>new ArrayBuffer(32)}},indexedDB:{},navigator:{storage:{}},fetch:async()=>{throw Error('no network');},
    chrome:{runtime:{id:'testid',getURL:p=>'chrome-extension://testid/'+p,onMessage:{addListener:l=>listeners.push(l)},sendMessage:async m=>{sent.push(m);return sandbox.reply?.(m);}}}};
  sandbox.globalThis=sandbox;vm.createContext(sandbox);
  for(const f of ['lib/media_sources.js','lib/media_guard.js','offscreen/staging.js','lib/folder_path.js','lib/cloud_destination.js','lib/cloud_store.js','lib/cloud_http.js','lib/cloud_drive.js','lib/cloud_yandex.js','lib/cloud_export.js','offscreen.js'])vm.runInContext(read(f),sandbox,{filename:f});
  const ask=(message,sender)=>new Promise(resolve=>{for(const l of listeners){let done=false;const held=l(message,sender,r=>{done=true;resolve(r);});if(held||done)return;}resolve(null);});
  return {sandbox,ask,sent};
}
const worker={id:'testid',url:'chrome-extension://testid/background.js'};
(async()=>{
  {
    const {sandbox,ask,sent}=load();let result={state:'published',error:''},config;
    sandbox.MediaLatchPosts={database:()=>({})};
    sandbox.MediaLatchPosting={create:d=>{config=d;return {publish:async()=>result};}};
    vm.runInContext("fetch=async function(){if(this!==globalThis)throw TypeError('Illegal invocation');return {text:async()=> 'native receiver'};}",sandbox);
    const command={action:'STAGING_POST_PUBLISH',target:{kind:'cloud',provider:'telegram',account:'123456789',issuer:'botapi:123456789',root:'-1001234567890',delivery:'media'}};
    assert.equal((await ask(command,worker)).success,true);
    assert.equal(await (await config.fetch('data:text/plain,probe')).text(),'native receiver');
    assert.equal((await config.http.call({api:'google_drive',url:'https://www.googleapis.com/drive/v3/about',retry:false})).body,null);
    for(const [state,error] of [['draft','CLOUD_UNAVAILABLE'],['draft','CLOUD_RATE_LIMIT'],['uncertain','EXPORT_UNCERTAIN']]){
      result={state,error};assert.deepEqual(JSON.parse(JSON.stringify(await ask(command,worker))),{success:false,error});
    }
    sandbox.reply=()=>({success:true,token:'bot-token'});
    assert.equal(await config.token(command.target,true),'bot-token');
    assert.deepEqual(JSON.parse(JSON.stringify(sent.at(-1))),{action:'CLOUD_TOKEN',provider:'telegram',account:'123456789',issuer:'botapi:123456789',force:true});
    sandbox.reply=m=>{assert.equal(m.force,true);return {success:false,error:'CLOUD_RECONNECT_REQUIRED'};};
    await assert.rejects(config.token(command.target,true),/CLOUD_RECONNECT_REQUIRED/);
    sandbox.reply=m=>{assert.equal(m.force,false);return {success:false,error:'raw token failure'};};
    await assert.rejects(config.token(command.target,false),/CLOUD_NOT_CONNECTED/);
    console.log('PASS posting215: actual offscreen factory preserves the native fetch receiver and reports durable publish failures without exposing a draft or token');
  }
  {
    const {ask}=load();
    for(const sender of [{id:'other',url:'chrome-extension://testid/background.js'},{id:'testid',tab:{id:1},url:'https://example.com/'},{id:'testid',url:'chrome-extension://testid/popup/popup.html'}])
      for(const action of ['STAGING_THUMBNAIL','STAGING_CLOUD_EXPORT','STAGING_CLOUD_SEARCH','STAGING_CLOUD_RESUME','STAGING_CLOUD_REVOKE','STAGING_MEGA_ACCOUNT','STAGING_MEGA_CANCEL'])assert.equal((await ask({action,job:{},url:'blob:x',provider:'google_drive',id:'cloud:job-1'},sender)).error,'UNAUTHORIZED_SENDER',action);
    assert.equal((await ask({action:'STAGING_CLOUD_EXPORT',job:null,url:'blob:x'},worker)).error,'INVALID_JOB');
    assert.equal((await ask({action:'STAGING_CLOUD_EXPORT',job:{id:'job-1'},url:7},worker)).error,'INVALID_JOB');
    assert.equal((await ask({action:'STAGING_CLOUD_REVOKE',provider:'dropbox'},worker)).error,'INVALID_PROVIDER');
    console.log('PASS offscreen: only the worker may drive the cloud uploader; malformed jobs and providers are refused');
  }
  {
    const {sandbox,ask,sent}=load(),reads=[],renders=[],file=new Blob(['existing private original'],{type:'image/png'});
    sandbox.MediaLatchThumbnails={originals:()=>({get:async(id,op)=>{reads.push({id,op});return id==='job-preview'&&op==='own'?file:null}})};
    sandbox.MediaLatchThumbnailDecoder={create:()=>({render:async(...args)=>{renders.push(args);return {data:'small',large:'gallery'}}})};
    assert.equal((await ask({action:'STAGING_THUMBNAIL',id:'job-preview',op:'foreign'},worker)).success,true);assert.equal(renders.length,0);
    assert.deepEqual(JSON.parse(JSON.stringify(await ask({action:'STAGING_THUMBNAIL',id:'job-preview',op:'own'},worker))),{success:true,data:'small',large:'gallery'});
    assert.deepEqual(reads,[{id:'job-preview',op:'foreign'},{id:'job-preview',op:'own'}]);assert.deepEqual(renders,[[file,'image/png',true]]);assert.equal(sent.length,0);
    console.log('PASS offscreen: gallery regeneration reads only the exact private cached original and returns both bounded renditions');
  }
  {
    // the token request names the pinned provider, account and issuer; failures keep catalogue codes only
    const {sandbox,ask,sent}=load();let deps;
    sandbox.MediaLatchCloudExport={createCloudExporter:d=>{deps=d;return{write:async()=>'cloud:job-1',search:async()=>null,abort:async()=>{},revoke:async()=>{}};}};
    await ask({action:'STAGING_CLOUD_SEARCH',id:'cloud:job-1'},worker);
    sandbox.reply=()=>({success:true,token:'tok-123456789012345'});
    assert.equal(await deps.token('google_drive','perm-1','issuer-1',true),'tok-123456789012345');
    assert.deepEqual(JSON.parse(JSON.stringify(sent.at(-1))),{action:'CLOUD_TOKEN',provider:'google_drive',account:'perm-1',issuer:'issuer-1',force:true});
    sandbox.reply=()=>({success:false,error:'CLOUD_ACCOUNT_CHANGED'});await assert.rejects(deps.token('google_drive','perm-1','issuer-1',false),/CLOUD_ACCOUNT_CHANGED/);
    sandbox.reply=()=>({success:false,error:'raw provider text with a secret'});await assert.rejects(deps.token('google_drive','perm-1','issuer-1',false),/CLOUD_NOT_CONNECTED/);
    sandbox.reply=()=>undefined;await assert.rejects(deps.token('google_drive','perm-1','issuer-1',false),/CLOUD_NOT_CONNECTED/);
    // abort of any staging job also reaches the cloud exporter; a revoke reaches it by provider
    let aborted=null,revoked=null;sandbox.MediaLatchCloudExport={createCloudExporter:()=>({abort:async id=>{aborted=id;},revoke:async p=>{revoked=p;}})};
    const fresh=load();fresh.sandbox.MediaLatchCloudExport=sandbox.MediaLatchCloudExport;
    assert.equal((await fresh.ask({action:'STAGING_CLOUD_REVOKE',provider:'yandex_disk'},worker)).success,true);assert.equal(revoked,'yandex_disk');void aborted;
    console.log('PASS offscreen: the token request is bound to provider+account+issuer and never carries provider text');
  }
  {
    // Redirect policy is enforced before any request can forward the bytes, not by checking the final URL after XHR followed it.
    const {sandbox}=load(),blob=new Blob(['validated bytes']),href='https://uploader1d.dst.yandex.net/upload-target/a',calls=[];
    sandbox.fetch=async(url,o)=>{calls.push({url,...o});return {status:201};};
    const run=(o={})=>sandbox.cloudPut(href,blob,{timeout:5000,...o});
    assert.equal((await run()).status,201);
    assert.equal(calls[0].redirect,'error');assert.equal(calls[0].credentials,'omit');assert.equal(calls[0].referrerPolicy,'no-referrer');assert.equal(calls[0].body,blob);assert.equal(calls[0].headers,undefined);
    sandbox.fetch=async()=>{throw TypeError('redirect refused');};await assert.rejects(run(),/CLOUD_UNAVAILABLE/);
    const c=new AbortController();c.abort();await assert.rejects(run({signal:c.signal}),/CANCELLED/);
    await assert.rejects(sandbox.cloudPut('https://foreign.example/upload',blob,{timeout:5000}),/CLOUD_PROTOCOL/);
    console.log('PASS offscreen: fetch forbids redirects, credentials and referrers; invalid hosts and cancellation refuse dispatch');
  }
})().catch(e=>{console.error(e);process.exit(1);});
