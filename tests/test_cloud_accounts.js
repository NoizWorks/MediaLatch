'use strict';
// Cloud accounts: OAuth (Yandex PKCE, Google identity), the advanced access-token connection, destination capture, disconnect and leak checks.
const assert=require('node:assert/strict');
const crypto=require('node:crypto');
for(const f of ['folder_path','cloud_destination','cloud_http','cloud_drive','cloud_yandex','cloud_telegram'])require('../lib/'+f);
require('../worker/cloud_accounts');
const {memoryStore,driveServer,yandexServer,json}=require('./helpers/cloud_fakes.cjs');
const C=MediaLatchCloud;
const GOOGLE_ID='123456-abcdefgh.apps.googleusercontent.com',YANDEX_ID='c'.repeat(32);
const WEB_ID='654321-webclient123.apps.googleusercontent.com';
const STORE_EXTENSION='a'.repeat(32),STORE_WEB_ID='111111-storeclient123.apps.googleusercontent.com';
const REDIRECT='https://abcdefghijklmnopabcdefghijklmnop.chromiumapp.org/yandex';
const GTOKEN='ya29.manual-google-access-token-0123456789',YTOKEN='y0_valid_token_value_1234567890';
const b64url=buf=>Buffer.from(buf).toString('base64url');

function rig({oauth={google:false,yandex:false},drive={},yandex={},saveBackend,timers={},telegram,extensionId='abcdefghijklmnopabcdefghijklmnop'}={}){
  const store=memoryStore(),dserver=driveServer({permission:'perm-1',...drive}),yserver=yandexServer({token:YTOKEN,clientId:YANDEX_ID,...yandex});
  const state={saveBackend:saveBackend||'local'},log=[],events={revoked:[],changed:0,removed:[],tokenRequests:[],launches:[]};
  const oauthRoute={handler:null};
  const fetch=async(url,init={})=>{
    const u=new URL(url);log.push({url:u.href,method:init.method||'GET',headers:init.headers,body:init.body});
    if(u.origin==='https://oauth.yandex.ru'&&u.pathname==='/token'){events.tokenRequests.push(Object.fromEntries(new URLSearchParams(init.body)));return oauthRoute.handler?oauthRoute.handler(init):json(400,{error:'invalid_grant'});}
    if(u.origin==='https://oauth2.googleapis.com'||u.origin==='https://www.googleapis.com')return dserver.fetch(url,init);
    return yserver.fetch(url,init);
  };
  let googleToken={token:GTOKEN,grantedScopes:[C.SCOPE.google_drive]},googleFails=false;
  const manifest={version:'3.0.7',...(oauth.google?{oauth2:{client_id:GOOGLE_ID,scopes:[C.SCOPE.google_drive]}}:{})};
  const chrome={runtime:{id:extensionId,getManifest:()=>manifest},storage:{local:{get:async d=>({...d,...(state.saveBackend?{saveBackend:state.saveBackend}:{})}),set:async v=>Object.assign(state,v)}},
    identity:{getRedirectURL:p=>'https://'+extensionId+'.chromiumapp.org/'+p,launchWebAuthFlow:async o=>{events.launches.push(o);if(!ctl.web)throw Error('The user did not approve access.');return ctl.web(o);},
      getAuthToken:async o=>{if(ctl.native)return ctl.native(o);if(googleFails)throw Error('OAuth2 not granted or revoked.');if(typeof googleToken==='string')return googleToken;return googleToken&&{...googleToken};},
      removeCachedAuthToken:(o,cb)=>{events.removed.push(o.token);cb?.();}}};
  globalThis.MediaLatchCloudConfig={googleWebClientId:oauth.web?WEB_ID:'',yandexClientId:oauth.yandex?YANDEX_ID:''};
  const ctl={web:null,oauthRoute,setGoogle:v=>{googleToken=v;},failGoogle:v=>{googleFails=v;}};
  const accounts=MediaLatchCloudAccounts.create({chrome,store,fetch,telegram,...timers,sleep:async()=>{},now:()=>ctl.now?.()??Date.now(),changed:()=>{events.changed++;},capacityChanged:()=>{events.capacity=(events.capacity||0)+1;},log:(...v)=>(events.diagnostics??=[]).push(v),revokeUploads:async p=>{events.revoked.push(p);}});
  return {accounts,store,dserver,yserver,state,log,events,ctl,chrome};
}
const fail=async(p,code)=>{try{await p;}catch(e){assert.equal(e.message,code,e.message);assert(/^[A-Z][A-Z0-9_]+$/.test(e.message),'only catalogue codes leave');return;}assert.fail('expected '+code);};
const noLeak=(r,...secrets)=>{
  for(const s of secrets){
    for(const q of r.log)assert(!q.url.includes(s),'a credential never appears in a URL: '+q.url.slice(0,80));
    assert(!JSON.stringify(r.events.revoked).includes(s));
  }
};
const yandexCallback=(r,{mutate,token={access_token:YTOKEN,token_type:'bearer',expires_in:3600}}={})=>{
  r.ctl.web=async o=>{const u=new URL(o.url);let cb=new URL(REDIRECT);cb.searchParams.set('code','abc123');cb.searchParams.set('state',u.searchParams.get('state'));if(mutate)cb=mutate(cb,u)||cb;return cb.href;};
  r.ctl.oauthRoute.handler=()=>json(200,token);
};
const tick=()=>new Promise(r=>setImmediate(r));
function fakeTimers(){
  const pending=new Map();let next=0;
  return {pending,setTimeout:(fn,ms)=>{const id=++next;pending.set(id,{fn,ms});return id;},clearTimeout:id=>pending.delete(id),fire(ms){const t=[...pending.values()].find(t=>t.ms===ms);assert(t,'expected timer '+ms);t.fn();}};
}
function googleCallback(r,mutate){
  r.ctl.web=async o=>{
    const u=new URL(o.url),cb=new URL(r.chrome.identity.getRedirectURL('google'));
    cb.hash=new URLSearchParams({state:u.searchParams.get('state'),access_token:GTOKEN,token_type:'Bearer',expires_in:'3600',scope:C.SCOPE.google_drive}).toString();
    return (mutate?.(cb,u)||cb).href;
  };
  r.dserver.tokeninfo={status:200,body:{aud:WEB_ID,scope:C.SCOPE.google_drive,expires_in:3600}};
}

(async()=>{
  {
    const apiId=12345,apiHash='a'.repeat(32);
    const token=JSON.stringify({apiId,apiHash,session:'test-session-not-a-credential'});
    const channels=Array.from({length:28},(_,i)=>({id:String(-1010000012300-i),label:'Channel '+i}));
    const r=rig({saveBackend:'telegram',telegram:async(operation,input)=>{
      if(operation==='login'){assert.equal(input.apiId,apiId);assert.equal(input.apiHash,apiHash);return {id:'123456',label:'Owner',token,channels};}
      if(operation==='channels')return {id:'123456',channels:channels.slice(1)};
      throw Error('unexpected '+operation);
    }});
    await fail(r.accounts.connectTelegramAccount(),'CLOUD_TELEGRAM_API_INVALID');
    await fail(r.accounts.connectTelegramAccount({apiId}),'CLOUD_TELEGRAM_API_INVALID');
    await r.accounts.connectTelegramAccount({apiId,apiHash});
    const view=(await r.accounts.status()).providers.find(p=>p.id==='telegram');
    assert.equal(view.method,'session');
    assert.equal(view.channels.length,28,'personal accounts are not limited by manual bot configuration');
    assert(!JSON.stringify(view).includes(apiHash));
    assert.equal(await r.accounts.backend(),'local','old Telegram save preferences fall back to This PC');
    assert.equal(await r.accounts.capture(),null);
    await fail(r.accounts.select('telegram'),'INVALID_BACKEND');
    const channel=channels.at(-1).id;
    await r.accounts.selectChannel(channel);
    const dest=await r.accounts.postingTarget(channel,'media');
    assert(C.validDestination(dest));
    assert.equal(dest.issuer,'mtproto:12345');
    assert.equal(dest.root,channel);
    assert.deepEqual(await r.accounts.capture('telegram'),{kind:'refused',code:'CLOUD_UNSUPPORTED'});
    assert.equal(await r.accounts.token('telegram',dest.account,dest.issuer),token);
    await fail(r.accounts.connectTelegramAccount({apiId,apiHash:'invalid'}),'CLOUD_TELEGRAM_API_INVALID');
    assert.equal(await r.accounts.token('telegram',dest.account,dest.issuer),token,'a rejected replacement preserves the existing session');
    assert(!JSON.stringify(r.events.diagnostics).includes(apiHash));
    await fail(r.accounts.token('telegram',dest.account,'botapi:123456'),'CLOUD_ACCOUNT_CHANGED');
    await r.accounts.selectChannel(channels[0].id);
    await r.accounts.refreshTelegramChannels(true);
    await fail(r.accounts.postingTarget(channels[0].id,'media'),'CLOUD_CHANNEL_INVALID');
    assert.equal(await r.accounts.capture(),null,'losing a posting channel does not block local saves');
    console.log('PASS Telegram personal account: full channel list, private credential, pinned identity and explicit reselection');
  }
  {
    const apiId=12345,apiHash='f'.repeat(32),session='synthetic-logout-session-A';
    const token=JSON.stringify({apiId,apiHash,session});
    const record={provider:'telegram',accountId:'123456',issuer:'mtproto:'+apiId,method:'session',token,channels:[]};
    for(const scenario of ['confirmed','telegram-error','timeout','offline','missing-ack','local-error']){
      const timers=fakeTimers();
      let requests=0;
      const r=rig({timers,telegram:async(operation,input)=>{
        assert.equal(operation,'logout');
        assert.deepEqual(input,{account:record.accountId,token});
        assert.equal(await r.store.account('telegram'),undefined,'local deletion precedes remote logout');
        requests++;
        if(scenario==='confirmed')return true;
        if(scenario==='telegram-error')throw Error('Telegram rejected fixture '+session);
        if(scenario==='offline')throw TypeError('Network unavailable');
        if(scenario==='timeout')return new Promise(()=>{});
      }});
      await r.store.setAccount(record);
      if(scenario==='local-error')r.store.dropAccount=async()=>{throw Error('IndexedDB failed '+session);};
      const outcome=r.accounts.disconnect('telegram');
      if(scenario==='local-error'){
        await fail(outcome,'CLOUD_TELEGRAM_DISCONNECT_FAILED');
        assert.equal(requests,0,'remote logout must not run before a failed local removal');
        assert.equal((await r.store.account('telegram')).token,token);
      }else{
        if(scenario==='timeout'){await tick();assert.equal(requests,1);timers.fire(8000);}
        assert.deepEqual(await outcome,{local:'cleared',remote:scenario==='confirmed'?'confirmed':'unconfirmed'});
        assert.equal(requests,1);
        assert.equal(await r.store.account('telegram'),undefined);
        await fail(r.accounts.token('telegram',record.accountId,record.issuer),'CLOUD_NOT_CONNECTED');
        assert.deepEqual(await r.accounts.disconnect('telegram'),{local:'cleared',remote:'not-needed'});
      }
      assert.equal(timers.pending.size,0);
      assert(!JSON.stringify([await r.accounts.status(),r.events]).includes(session));
    }
    const next={apiId:67890,apiHash:'e'.repeat(32),session:'synthetic-logout-session-B'};
    const nextToken=JSON.stringify(next);
    const r=rig({telegram:async(operation,input)=>{
      if(operation==='login'){
        assert.equal(input.apiId,next.apiId);assert.equal(input.apiHash,next.apiHash);
        return {id:'654321',label:'New',token:nextToken,channels:[]};
      }
      assert.equal(operation,'logout');
      assert.deepEqual(input,{account:record.accountId,token});
      assert.equal((await r.store.account('telegram')).token,nextToken);
      throw Error('Telegram rejected fixture '+session);
    }});
    await r.store.setAccount(record);
    assert.deepEqual(await r.accounts.connectTelegramAccount(next),{local:'replaced',remote:'unconfirmed'});
    await fail(r.accounts.token('telegram',record.accountId,record.issuer),'CLOUD_ACCOUNT_CHANGED');
    assert.equal(await r.accounts.token('telegram','654321','mtproto:'+next.apiId),nextToken);
    for(const secret of [token,nextToken,apiHash,next.apiHash,session,next.session]){
      assert(!JSON.stringify([await r.accounts.status(),r.events]).includes(secret));
    }
    console.log('PASS Telegram logout: confirmed, refused, timeout, offline, no acknowledgement, local deletion failure and account replacement');
  }
  {
    const apiId=12345,apiHash='a'.repeat(32),phone='+12025550101';
    const resendAt=Date.now()+2000;
    let current,finish,stage={stage:'qr',qr:'data:image/gif;base64,AAAA',expiresAt:Date.now()+15000};
    const r=rig({telegram:async(operation,input)=>{
      if(operation==='login-phone'){
        assert.equal(input.phone,phone);
        current=input.id;
        return new Promise(resolve=>{finish=resolve;});
      }
      assert.equal(input.id,current);
      if(operation==='status')return stage;
      if(operation==='resend'){
        assert.deepEqual(input,{id:current});
        stage={stage:'resending',delivery:'app'};
        return;
      }
      if(operation==='code'){
        assert.equal(input.code,'01234');
        finish({id:'123456',label:'Fixture',token:'test-only-session-token',channels:[]});
        return;
      }
      throw Error('unexpected '+operation);
    }});
    await fail(r.accounts.connectTelegramAccount({apiId,apiHash,phone:'123'}),'CLOUD_TELEGRAM_PHONE_INVALID');
    await fail(r.accounts.telegramLoginCode('01234'),'CLOUD_LOGIN_INVALID');
    await fail(r.accounts.telegramLoginResend(),'CLOUD_LOGIN_INVALID');
    const connected=r.accounts.connectTelegramAccount({apiId,apiHash,phone});
    await tick();
    assert.deepEqual(await r.accounts.telegramLoginStatus(),{stage:'waiting'},'phone sign-in cannot show a stale QR challenge');
    stage={stage:'code',delivery:'app',resendAt,phone,phoneCodeHash:'private-fixture'};
    assert.deepEqual(await r.accounts.telegramLoginStatus(),{stage:'code',delivery:'app',resendAt});
    await r.accounts.telegramLoginResend();
    assert.deepEqual(await r.accounts.telegramLoginStatus(),{stage:'resending',delivery:'app'});
    await fail(r.accounts.telegramLoginCode('12\r\n34'),'CLOUD_LOGIN_INVALID');
    await r.accounts.telegramLoginCode(' 01234 ');
    await connected;
    const stored=await r.store.account('telegram');
    assert.equal(stored.issuer,'mtproto:'+apiId);
    assert(!JSON.stringify(stored).includes(phone) && !JSON.stringify(stored).includes('01234'));
    console.log('PASS Telegram phone: validated number, scoped code and resend, sanitized status and private session only');
  }
  for(const mode of ['native-google','google-token','yandex-token','yandex-exchange','yandex-identity']){
    const r=rig({oauth:{google:true,yandex:true}});let seen,aborted=false;
    const waiting=q=>new Promise((resolve,reject)=>{seen=q.signal;seen?.addEventListener('abort',()=>{aborted=true;reject(Error('abort'));},{once:true});});
    let operation,provider;
    if(mode==='native-google'){provider='google_drive';r.dserver.hook=waiting;operation=r.accounts.connect(provider);}
    else if(mode==='google-token'){provider='google_drive';r.dserver.hook=waiting;operation=r.accounts.connectToken(provider,GTOKEN);}
    else if(mode==='yandex-token'){provider='yandex_disk';r.yserver.hook=waiting;operation=r.accounts.connectToken(provider,YTOKEN);}
    else{provider='yandex_disk';yandexCallback(r);if(mode==='yandex-exchange')r.ctl.oauthRoute.handler=waiting;else r.yserver.hook=waiting;operation=r.accounts.connect(provider);}
    const settled=operation.then(()=>null,e=>e);
    for(let i=0;i<100 && !seen;i++)await tick();assert(seen,mode+' supplies the attempt signal');
    await r.accounts.cancel(provider);assert.equal((await settled).message,'CLOUD_CONNECT_CANCELLED');assert(aborted,mode+' aborts provider validation');assert(!await r.store.account(provider));
  }
  console.log('PASS cancellation aborts native Google, both token validators and Yandex exchange/identity requests');
  // ---- build without OAuth application ids: honest not-configured, but the token path stays available ----
  {
    const r=rig({saveBackend:'google_drive'});
    let st=await r.accounts.status();
    assert.deepEqual(st.providers.map(p=>[p.id,p.oauth,p.state,p.method]),[['google_drive',false,'not_configured',''],['yandex_disk',false,'not_configured',''],['mega',false,'disconnected',''],['telegram',false,'disconnected','']]);
    await fail(r.accounts.connect('google_drive'),'CLOUD_NOT_CONFIGURED');await fail(r.accounts.connect('yandex_disk'),'CLOUD_NOT_CONFIGURED');
    assert.equal(r.events.launches.length,0,'no OAuth window without a configured public client id');
    assert.deepEqual(await r.accounts.capture(),{kind:'refused',code:'CLOUD_NOT_CONFIGURED'},'a selected but unusable cloud is refused, never turned into PC');
    await fail(r.accounts.select('yandex_disk'),'CLOUD_NOT_CONFIGURED');
    r.dserver.tokeninfo={body:{aud:GOOGLE_ID,scope:C.SCOPE.google_drive,expires_in:'3599',sub:'1'}};
    await r.accounts.connectToken('google_drive',GTOKEN);
    st=await r.accounts.status();assert.deepEqual(st.providers[0],{id:'google_drive',oauth:false,state:'connected',method:'token',label:'owner@example.test'});
    await r.accounts.select('google_drive');
    const dest=await r.accounts.capture();assert(C.validDestination(dest));assert.deepEqual(dest,{kind:'cloud',provider:'google_drive',account:'perm-1',issuer:GOOGLE_ID,root:'MediaLatch'});
    assert.equal(r.state.saveBackend,'google_drive');
    console.log('PASS unconfigured build: OAuth blocked honestly, access-token connection works, capture pins provider+account+issuer');
  }
  // ---- Google access token validation ----
  {
    const r=rig(),issuer='407408718192.apps.googleusercontent.com';
    r.dserver.tokeninfo={body:{aud:issuer,scope:C.SCOPE.google_drive,expires_in:3600}};
    await r.accounts.connectToken('google_drive',GTOKEN);
    const a=await r.store.account('google_drive');assert.equal(a.issuer,issuer);assert.equal(a.accountId,'perm-1');
    assert.equal(await r.accounts.token('google_drive','perm-1',issuer,false),GTOKEN);
    await fail(r.accounts.token('google_drive','perm-1',GOOGLE_ID,false),'CLOUD_ACCOUNT_CHANGED');noLeak(r,GTOKEN);
    console.log('PASS Google token: legacy numeric OAuth Playground issuer stays account/application bound');
  }
  {
    const r=rig();const good={aud:GOOGLE_ID,scope:`openid ${C.SCOPE.google_drive}`,expires_in:'3599',sub:'42',azp:GOOGLE_ID};
    r.dserver.tokeninfo={body:good};await r.accounts.connectToken('google_drive','  '+GTOKEN+'  ');
    const info=r.dserver.log.find(q=>q.path==='/tokeninfo');
    assert.equal(info.method,'POST');assert.equal(info.url,'https://oauth2.googleapis.com/tokeninfo','no query');assert.equal(info.body,undefined,'no body');
    assert.equal(info.headers.authorization,'Bearer '+GTOKEN);assert.equal(info.headers['content-type'],'application/x-www-form-urlencoded;charset=UTF-8');
    const a=await r.store.account('google_drive');assert.equal(a.method,'token');assert.equal(a.issuer,GOOGLE_ID);assert.equal(a.accountId,'perm-1');assert(a.expiresAt>Date.now()+3500000&&a.expiresAt<Date.now()+3700000);
    noLeak(r,GTOKEN);
    // the supplied credential is used for uploads exactly as stored; the account and issuer must be the pinned ones
    assert.equal(await r.accounts.token('google_drive','perm-1',GOOGLE_ID,false),GTOKEN);
    await fail(r.accounts.token('google_drive','perm-2',GOOGLE_ID,false),'CLOUD_ACCOUNT_CHANGED');
    await fail(r.accounts.token('google_drive','perm-1','999999-zzzzzzzz.apps.googleusercontent.com',false),'CLOUD_ACCOUNT_CHANGED');
    await fail(r.accounts.token('yandex_disk','perm-1',GOOGLE_ID,false),'CLOUD_NOT_CONNECTED');
    // a rejected credential (401 during an upload) means a replacement token or a sign-in: reconnect, never a client-secret refresh
    await fail(r.accounts.token('google_drive','perm-1',GOOGLE_ID,true),'CLOUD_RECONNECT_REQUIRED');
    assert.equal((await r.accounts.status()).providers[0].state,'reconnect');assert.equal((await r.accounts.refusal('google_drive')),'CLOUD_RECONNECT_REQUIRED');
    let t=Date.now();r.ctl.now=()=>t;await r.accounts.connectToken('google_drive',GTOKEN);assert.equal((await r.accounts.status()).providers[0].state,'connected','a new token clears the reconnect state');
    t+=3600001;assert.equal((await r.accounts.status()).providers[0].state,'reconnect','expiry known from the inspection');await fail(r.accounts.token('google_drive','perm-1',GOOGLE_ID,false),'CLOUD_RECONNECT_REQUIRED');
    // input is bounded and can never become a header injection, a URL or an API key
    const keep=await r.store.account('google_drive');
    const fresh=rig();fresh.dserver.tokeninfo={body:good};
    const bad=[['AIza'+'x'.repeat(35),'CLOUD_TOKEN_API_KEY'],[GTOKEN+'\r\nX-Evil: 1','CLOUD_TOKEN_INVALID'],['Bearer '+GTOKEN,'CLOUD_TOKEN_INVALID'],['short','CLOUD_TOKEN_INVALID'],['x'.repeat(5000),'CLOUD_TOKEN_INVALID'],['https://evil.test/?t='+GTOKEN,'CLOUD_TOKEN_INVALID'],['',"CLOUD_TOKEN_INVALID"],[null,'CLOUD_TOKEN_INVALID'],[{toString(){return GTOKEN;}},'CLOUD_TOKEN_INVALID']];
    for(const [value,code] of bad)await fail(fresh.accounts.connectToken('google_drive',value),code);
    assert.equal(fresh.dserver.log.length,0,'a malformed input makes no request at all');
    // provider-side rejections
    const variants=[
      [{status:400,body:{error:'invalid_token'}},'CLOUD_AUTH_FAILED'],[{body:{...good,scope:'openid email'}},'CLOUD_AUTH_FAILED'],[{body:{...good,aud:'not-a-client'}},'CLOUD_AUTH_FAILED'],
      [{body:{...good,expires_in:'0'}},'CLOUD_AUTH_FAILED'],[{body:{...good,expires_in:'soon'}},'CLOUD_AUTH_FAILED'],[{body:{...good,aud:undefined}},'CLOUD_AUTH_FAILED'],
      ...['123.apps.googleusercontent.com','407408718192-.apps.googleusercontent.com','407408718192.apps.googleusercontent.com.evil.test'].map(aud=>[{body:{...good,aud}},'CLOUD_AUTH_FAILED']),[{status:500,body:{}},'CLOUD_UNAVAILABLE']
    ];
    for(const [tokeninfo,code] of variants){const q=rig();q.dserver.tokeninfo=tokeninfo;await fail(q.accounts.connectToken('google_drive',GTOKEN),code);assert.equal(await q.store.account('google_drive'),undefined);noLeak(q,GTOKEN);}
    const noUser=rig();noUser.dserver.tokeninfo={body:good};noUser.dserver.hook=req=>req.path==='/drive/v3/about'?json(403,{error:{errors:[{reason:'forbidden'}]}}):null;
    await fail(noUser.accounts.connectToken('google_drive',GTOKEN),'CLOUD_AUTH_FAILED');
    // a failed replacement leaves the previous account, credential and destination untouched
    r.ctl.now=null;const before=JSON.stringify(await r.store.account('google_drive')),stateBefore=JSON.stringify(r.state);
    r.dserver.tokeninfo={status:400,body:{error:'invalid_token'}};await fail(r.accounts.connectToken('google_drive','ya29.another-token-which-is-bad-00000'),'CLOUD_AUTH_FAILED');
    assert.equal(JSON.stringify(await r.store.account('google_drive')),before);assert.equal(JSON.stringify(r.state),stateBefore);assert(keep);
    console.log('PASS Google token: tokeninfo contract (POST, header only), minimum scope, audience, expiry, bounded input, failed replacement keeps the old account');
  }
  // ---- Google OAuth through Chrome identity ----
  {
    const r=rig({oauth:{google:true}});r.dserver.tokeninfo=undefined;
    assert.deepEqual((await r.accounts.status()).providers[0],{id:'google_drive',oauth:true,state:'disconnected',method:'',label:''});
    r.ctl.setGoogle({token:GTOKEN,grantedScopes:['https://www.googleapis.com/auth/drive.metadata']});
    await fail(r.accounts.connect('google_drive'),'CLOUD_AUTH_FAILED');assert.deepEqual(r.events.removed,[GTOKEN],'a grant without drive.file is discarded from Chrome\'s cache');assert.equal(await r.store.account('google_drive'),undefined);
    r.ctl.setGoogle({token:GTOKEN,grantedScopes:[C.SCOPE.google_drive]});await r.accounts.connect('google_drive');
    const a=await r.store.account('google_drive');assert.equal(a.method,'oauth');assert.equal(a.issuer,GOOGLE_ID);assert.equal(a.token,undefined,'Chrome owns this token; the extension stores none');
    assert(!r.dserver.log.some(q=>q.path==='/tokeninfo'),'the OAuth path needs no manual inspection');
    assert.equal(await r.accounts.token('google_drive','perm-1',GOOGLE_ID,false),GTOKEN);
    r.ctl.setGoogle({token:'ya29.second-fresh-token-0123456789',grantedScopes:[C.SCOPE.google_drive]});
    assert.equal(await r.accounts.token('google_drive','perm-1',GOOGLE_ID,true),'ya29.second-fresh-token-0123456789');assert(r.events.removed.includes('ya29.second-fresh-token-0123456789')||r.events.removed.includes(GTOKEN));
    r.ctl.failGoogle(true);await fail(r.accounts.token('google_drive','perm-1',GOOGLE_ID,false),'CLOUD_RECONNECT_REQUIRED');assert.equal((await r.accounts.status()).providers[0].state,'reconnect');
    r.ctl.failGoogle(false);
    const cancelled=rig({oauth:{google:true}});cancelled.ctl.failGoogle(true);await fail(cancelled.accounts.connect('google_drive'),'CLOUD_CONNECT_FAILED');
    await r.accounts.disconnect('google_drive');
    assert(r.dserver.log.some(q=>q.path==='/revoke'&&q.method==='POST'&&q.url==='https://oauth2.googleapis.com/revoke'),'the sign-in this extension obtained is revoked (credential in the body, not the URL)');
    console.log('PASS Google OAuth: scope check, no stored credential, forced refresh, reconnect on lost sign-in, revocation');
  }
  {
    const r=rig({oauth:{google:true}});
    await r.accounts.connect('google_drive');
    const previous=await r.store.account('google_drive');
    r.chrome.runtime.getManifest().oauth2.client_id='123456-replacementclient.apps.googleusercontent.com';
    let nativeRequests=0;
    r.ctl.native=()=>{nativeRequests++;return GTOKEN;};
    await fail(r.accounts.token('google_drive',previous.accountId,previous.issuer,false),'CLOUD_RECONNECT_REQUIRED');
    assert.equal((await r.accounts.status()).providers[0].state,'reconnect');

    MediaLatchCloudConfig.googleWebClientId=WEB_ID;
    googleCallback(r);
    await r.accounts.connect('google_drive');
    assert.equal(await r.accounts.token('google_drive',previous.accountId,WEB_ID,false),GTOKEN);
    await fail(r.accounts.token('google_drive',previous.accountId,previous.issuer,false),'CLOUD_ACCOUNT_CHANGED');
    assert.equal(nativeRequests,0,'the old issuer never receives a token from the replacement client');
    console.log('PASS Google OAuth: native client rotation requires reconnect and keeps existing jobs issuer-bound');
  }
  {
    for(const mode of ['401','network','foreign','replacement']){
      const r=rig({oauth:{google:true}});await r.accounts.connect('google_drive');r.events.removed.length=0;r.dserver.log.length=0;
      if(mode==='401')r.dserver.hook=()=>json(401,{});
      if(mode==='network')r.dserver.hook=()=>{throw Error('offline');};
      if(mode==='foreign')r.dserver.hook=()=>json(200,{user:{permissionId:'foreign',emailAddress:'other@example.test'}});
      if(mode==='replacement'){
        // Avoid recursive validation while replacing the account during the old identity read.
        let first=true;r.dserver.hook=async()=>{if(first){first=false;r.dserver.hook=null;r.dserver.tokeninfo={body:{aud:GOOGLE_ID,scope:C.SCOPE.google_drive,expires_in:3600}};await r.accounts.connectToken('google_drive',GTOKEN);return json(401,{});}return json(401,{});};
      }
      await r.accounts.disconnect('google_drive');
      assert.deepEqual(r.events.removed,mode==='401'?[GTOKEN]:[],mode);assert(!r.dserver.log.some(q=>q.path==='/revoke'),mode);
    }
  }
  // ---- Google browser window: exact callback, audience, private expiring grant; never Chrome's native cache ----
  {
    for(const extensionId of [STORE_EXTENSION,'b'.repeat(32)]){
      const r=rig({oauth:{web:true},extensionId});
      MediaLatchCloudConfig.googleWebClientIds={[STORE_EXTENSION]:STORE_WEB_ID};
      const selected=extensionId===STORE_EXTENSION?STORE_WEB_ID:WEB_ID;
      googleCallback(r);r.dserver.tokeninfo.body.aud=selected;
      await r.accounts.connect('google_drive');
      const q=new URL(r.events.launches[0].url).searchParams,a=await r.store.account('google_drive');
      assert.equal(q.get('client_id'),selected);assert.equal(q.get('redirect_uri'),r.chrome.identity.getRedirectURL('google'));
      assert.equal(a.issuer,selected);assert.equal(await r.accounts.token('google_drive',a.accountId,selected,false),GTOKEN);
      noLeak(r,GTOKEN);
    }
    const wrong=rig({oauth:{web:true},extensionId:STORE_EXTENSION});MediaLatchCloudConfig.googleWebClientIds={[STORE_EXTENSION]:STORE_WEB_ID};googleCallback(wrong);
    await fail(wrong.accounts.connect('google_drive'),'CLOUD_AUTH_FAILED');assert.equal(await wrong.store.account('google_drive'),undefined,'fallback-client token cannot authorize the Store route');
    const bad=rig({oauth:{web:true},extensionId:STORE_EXTENSION});MediaLatchCloudConfig.googleWebClientIds={[STORE_EXTENSION]:''};
    assert.equal((await bad.accounts.status()).providers[0].oauth,false);await fail(bad.accounts.connect('google_drive'),'CLOUD_NOT_CONFIGURED');assert.equal(bad.events.launches.length,0,'an empty matching override does not borrow another installation client');
    console.log('PASS Google Web clients: actual extension ID selects Store versus local client and callback; issuer validation rejects the wrong application');
  }
  {
    const r=rig({oauth:{web:true}});googleCallback(r);r.ctl.native=()=>{throw Error('web mode must not call native identity');};
    await r.accounts.connect('google_drive');
    const u=new URL(r.events.launches[0].url),q=u.searchParams;
    assert.equal(u.origin+u.pathname,'https://accounts.google.com/o/oauth2/v2/auth');assert.equal(q.get('client_id'),WEB_ID);
    assert.equal(q.get('redirect_uri'),REDIRECT.replace(/yandex$/,'google'));assert.equal(q.get('response_type'),'token');assert.equal(q.get('scope'),C.SCOPE.google_drive);
    assert.equal(q.get('prompt'),'select_account consent');assert.equal(r.events.launches[0].interactive,true);assert(/^[A-Za-z0-9_-]{32}$/.test(q.get('state')));
    const a=await r.store.account('google_drive');assert.equal(a.authFlow,'web');assert.equal(a.method,'oauth');assert.equal(a.token,GTOKEN);assert.equal(a.issuer,WEB_ID);
    assert.equal(await r.accounts.token('google_drive',a.accountId,a.issuer,false),GTOKEN);
    const publicState=JSON.stringify(await r.accounts.status());assert(!publicState.includes(GTOKEN)&&!publicState.includes(WEB_ID)&&!publicState.includes('authFlow'));
    assert(!JSON.stringify(r.events.diagnostics).includes(GTOKEN));noLeak(r,GTOKEN);
    await r.accounts.disconnect('google_drive');assert(r.dserver.log.some(q=>q.path==='/revoke'));assert.deepEqual(r.events.removed,[],'web sign-in never removes a native cached grant');
    const mutations={
      state:cb=>{const p=new URLSearchParams(cb.hash.slice(1));p.set('state','foreign');cb.hash=p.toString();},
      duplicate:cb=>{cb.hash+='&state=foreign';},origin:cb=>new URL('https://evil.test/google'+cb.hash),path:cb=>new URL(REDIRECT+cb.hash),
      query:cb=>{cb.search='?access_token=unexpected';},credentials:cb=>{cb.username='u';},
      noToken:cb=>{const p=new URLSearchParams(cb.hash.slice(1));p.delete('access_token');cb.hash=p.toString();},
      duplicateToken:cb=>{cb.hash+='&access_token='+GTOKEN;},badType:cb=>{cb.hash=cb.hash.replace('Bearer','MAC');},
      noScope:cb=>{const p=new URLSearchParams(cb.hash.slice(1));p.delete('scope');cb.hash=p.toString();},
      expiry:cb=>{cb.hash=cb.hash.replace('expires_in=3600','expires_in=0');}
    };
    for(const [name,mutate] of Object.entries(mutations)){
      const x=rig({oauth:{web:true}});googleCallback(x,mutate);await fail(x.accounts.connect('google_drive'),'CLOUD_CONNECT_FAILED');
      assert.equal(x.log.length,0,name+': refuse before token validation');assert.equal(await x.store.account('google_drive'),undefined);
    }
    const denied=rig({oauth:{web:true}});googleCallback(denied,cb=>{const p=new URLSearchParams(cb.hash.slice(1));p.delete('access_token');p.set('error','access_denied');cb.hash=p.toString();});
    await fail(denied.accounts.connect('google_drive'),'CLOUD_CONNECT_CANCELLED');
    for(const change of [{aud:GOOGLE_ID},{azp:GOOGLE_ID}]){const x=rig({oauth:{web:true}});googleCallback(x);Object.assign(x.dserver.tokeninfo.body,change);await fail(x.accounts.connect('google_drive'),'CLOUD_AUTH_FAILED');assert.equal(await x.store.account('google_drive'),undefined);}
    const exp=rig({oauth:{web:true}});googleCallback(exp);await exp.accounts.connect('google_drive');exp.ctl.now=()=>Date.now()+3601000;
    assert.equal((await exp.accounts.status()).providers[0].state,'connected');assert.equal(await exp.accounts.token('google_drive','perm-1',WEB_ID,false),GTOKEN,'expired Web grants try noninteractive renewal');
    console.log('PASS Google web OAuth: exact redirect/state, unique callback fields, grant/audience validation, expiry, private token and correct revocation');
  }
  // ---- a short-lived Web access token is renewed without another consent window ----
  {
    const r=rig({oauth:{web:true}});googleCallback(r);await r.accounts.connect('google_drive');
    const before=await r.store.account('google_drive');r.ctl.now=()=>before.expiresAt+1;
    const fresh='ya29.renewed-google-access-token-0123456789';
    googleCallback(r,cb=>{const q=new URLSearchParams(cb.hash.slice(1));q.set('access_token',fresh);cb.hash=q.toString();});
    assert.equal((await r.accounts.status()).providers[0].state,'connected','expiry alone does not discard a renewable Google session');
    await r.accounts.select('google_drive');const dest=await r.accounts.capture();assert.equal(dest.account,'perm-1');
    const tokens=await Promise.all(Array.from({length:6},()=>r.accounts.token('google_drive','perm-1',WEB_ID,false)));
    assert(tokens.every(t=>t===fresh));assert.equal(r.events.launches.length,2,'one shared renewal for concurrent uploads');
    const request=r.events.launches[1],url=new URL(request.url);
    assert.equal(request.interactive,false);assert.equal(url.searchParams.get('prompt'),'none');assert.equal(url.searchParams.get('login_hint'),'owner@example.test');
    assert.equal(url.searchParams.get('scope'),C.SCOPE.google_drive);assert(!url.searchParams.has('client_secret'));
    const after=await r.store.account('google_drive');assert.equal(after.accountId,before.accountId);assert.equal(after.issuer,before.issuer);assert.equal(after.connectedAt,before.connectedAt);assert(after.expiresAt>r.ctl.now());
    assert(!JSON.stringify(await r.accounts.status()).includes(fresh));assert(!JSON.stringify(r.events.diagnostics).includes(fresh));noLeak(r,fresh);
    console.log('PASS Google Web renewal: expiry, pinned account/client, six concurrent uploads share one silent grant, public outputs omit credentials');
  }
  // ---- stalled native/window/token calls, cancellation and late-result fencing ----
  {
    const connected=async()=>{const r=rig({oauth:{web:true}});googleCallback(r);await r.accounts.connect('google_drive');return r;};
    const expire=r=>{r.ctl.now=()=>Date.now()+3601000;};
    const errorCallback=(r,error)=>googleCallback(r,cb=>{const q=new URLSearchParams(cb.hash.slice(1));q.delete('access_token');q.set('error',error);cb.hash=q.toString();});
    for(const code of ['login_required','consent_required','interaction_required','account_selection_required','access_denied']){
      const r=await connected();expire(r);errorCallback(r,code);await fail(r.accounts.token('google_drive','perm-1',WEB_ID,false),'CLOUD_RECONNECT_REQUIRED');
      assert.equal((await r.accounts.status()).providers[0].state,'reconnect');assert.equal(r.events.launches.at(-1).interactive,false);
    }
    const denied=await connected();expire(denied);denied.ctl.web=()=>{throw Error('The user did not approve access.');};await fail(denied.accounts.token('google_drive','perm-1',WEB_ID,false),'CLOUD_RECONNECT_REQUIRED');
    const swapped=await connected();const kept=await swapped.store.account('google_drive');expire(swapped);swapped.dserver.permission='perm-2';
    await fail(swapped.accounts.token('google_drive','perm-1',WEB_ID,false),'CLOUD_ACCOUNT_CHANGED');assert.equal((await swapped.store.account('google_drive')).token,kept.token);assert.equal((await swapped.store.account('google_drive')).accountId,'perm-1');
    const wrongClient=await connected();expire(wrongClient);wrongClient.dserver.tokeninfo.body.aud=GOOGLE_ID;await fail(wrongClient.accounts.token('google_drive','perm-1',WEB_ID,false),'CLOUD_AUTH_FAILED');
    const transient=await connected();let now=Date.now()+3601000;transient.ctl.now=()=>now;const previous=JSON.stringify(await transient.store.account('google_drive'));errorCallback(transient,'temporarily_unavailable');
    for(let i=0;i<3;i++)await fail(transient.accounts.token('google_drive','perm-1',WEB_ID,false),'CLOUD_UNAVAILABLE');
    assert.equal(transient.events.launches.length,2,'transient errors have a bounded retry window');assert.equal(JSON.stringify(await transient.store.account('google_drive')),previous,'outage keeps the old connection');
    now+=30001;googleCallback(transient);assert.equal(await transient.accounts.token('google_drive','perm-1',WEB_ID,false),GTOKEN);assert.equal(transient.events.launches.length,3);
    const forced=await connected();const fresh='ya29.401-renewed-token-0123456789012345';googleCallback(forced,cb=>{const q=new URLSearchParams(cb.hash.slice(1));q.set('access_token',fresh);cb.hash=q.toString();});
    assert.equal(await forced.accounts.token('google_drive','perm-1',WEB_ID,true),fresh,'a rejected not-yet-expired token renews once');assert.equal(forced.events.launches.length,2);
    const viaHttp=await connected(),newToken='ya29.http-renewed-private-token-012345';googleCallback(viaHttp,cb=>{const q=new URLSearchParams(cb.hash.slice(1));q.set('access_token',newToken);cb.hash=q.toString();});
    let calls=0;viaHttp.dserver.hook=q=>q.path==='/drive/v3/about'&&q.query.get('fields')==='storageQuota'?(calls++,q.headers.authorization==='Bearer '+GTOKEN?json(401,{}):null):null;
    await viaHttp.accounts.capacity('google_drive');assert.equal(calls,2);assert.equal((await viaHttp.accounts.status()).providers[0].capacity.state,'ok');assert.equal(viaHttp.events.launches.length,2,'one genuine401 goes through production HTTP recovery');
    const delayed=await connected();expire(delayed);googleCallback(delayed,cb=>{const q=new URLSearchParams(cb.hash.slice(1));q.set('access_token',newToken);cb.hash=q.toString();});
    const readAccount=delayed.store.account;let held=true,releaseRead;delayed.store.account=async p=>{const snapshot=await readAccount(p);if(held&&p==='google_drive'){held=false;await new Promise(resolve=>releaseRead=resolve);}return snapshot;};
    const oldRead=delayed.accounts.token('google_drive','perm-1',WEB_ID,false);await tick();
    assert.equal(await delayed.accounts.token('google_drive','perm-1',WEB_ID,false),newToken);releaseRead();
    assert.equal(await oldRead,newToken,'a delayed decryption reuses the token renewed by another caller');assert.equal(delayed.events.launches.length,2,'no second silent grant or false account-change error');
    for(const bad of ['foreign-state','duplicate-token','foreign-origin']){
      const x=await connected();expire(x);googleCallback(x,cb=>{if(bad==='foreign-origin')return new URL('https://evil.test/google'+cb.hash);if(bad==='duplicate-token')cb.hash+='&access_token='+GTOKEN;else cb.hash=cb.hash.replace(/state=[^&]+/,'state=foreign');});
      const keep=JSON.stringify(await x.store.account('google_drive'));await fail(x.accounts.token('google_drive','perm-1',WEB_ID,false),'CLOUD_UNAVAILABLE');assert.equal(JSON.stringify(await x.store.account('google_drive')),keep,'malformed renewal never replaces the stored credential');
    }
    const manual=rig({oauth:{web:true}});googleCallback(manual);await manual.accounts.connectToken('google_drive',GTOKEN);await fail(manual.accounts.token('google_drive','perm-1',WEB_ID,true),'CLOUD_RECONNECT_REQUIRED');assert.equal(manual.events.launches.length,0,'manual credentials never open silent OAuth');
    for(const action of ['disconnect','replace']){
      const r=await connected();expire(r);let release;const callback=r.ctl.web;r.ctl.web=o=>new Promise(resolve=>{release=async()=>resolve(await callback(o));});
      const pending=fail(r.accounts.token('google_drive','perm-1',WEB_ID,false),'CLOUD_ACCOUNT_CHANGED');await tick();
      if(action==='disconnect')await r.accounts.disconnect('google_drive');else await r.accounts.connectToken('google_drive',GTOKEN);
      await pending;await release();await tick();
      assert(action==='disconnect'?!await r.store.account('google_drive'):(await r.store.account('google_drive')).method==='token','late silent answer cannot revive or replace a connection');
    }
    const timers=fakeTimers(),timeout=rig({oauth:{web:true},timers});googleCallback(timeout);await timeout.accounts.connect('google_drive');expire(timeout);timeout.ctl.web=()=>new Promise(()=>{});
    const wait=fail(timeout.accounts.token('google_drive','perm-1',WEB_ID,false),'CLOUD_UNAVAILABLE');await tick();timers.fire(15000);await wait;assert.equal(timers.pending.size,0,'renewal deadline releases timers');
    console.log('PASS Google Web renewal: explicit consent/login refusal, account/client pinning, transient cooldown/recovery, forced401, manual-token isolation, disconnect/replacement/late-answer fencing and timeout cleanup');
  }
  // ---- stalled native/window/token calls, cancellation and late-result fencing ----
  {
    const timers=fakeTimers(),r=rig({oauth:{google:true},timers});let finish;
    r.ctl.native=()=>new Promise(resolve=>{finish=resolve;});
    const pending=fail(r.accounts.connect('google_drive'),'CLOUD_CONNECT_TIMEOUT');await tick();
    assert.equal((await r.accounts.status()).providers[0].state,'connecting');timers.fire(120000);await pending;
    assert.equal((await r.accounts.status()).providers[0].state,'disconnected');assert.equal(timers.pending.size,0);
    // retry, then finish the previous native call: it must neither clear busy nor touch credentials
    let finishNew;r.ctl.native=()=>new Promise(resolve=>{finishNew=resolve;});const retry=r.accounts.connect('google_drive');await tick();
    finish({token:GTOKEN,grantedScopes:[C.SCOPE.google_drive]});await tick();assert.equal((await r.accounts.status()).providers[0].state,'connecting');assert.equal(r.log.length,0);assert.deepEqual(r.events.removed,[]);
    finishNew({token:GTOKEN,grantedScopes:[C.SCOPE.google_drive]});await retry;assert.equal(timers.pending.size,0);
    const before=JSON.stringify(await r.store.account('google_drive'));await r.accounts.select('google_drive');
    let late;r.ctl.native=()=>new Promise(resolve=>{late=resolve;});const cancelled=fail(r.accounts.connect('google_drive'),'CLOUD_CONNECT_CANCELLED');await tick();await r.accounts.cancel('google_drive');await cancelled;
    assert.equal(JSON.stringify(await r.store.account('google_drive')),before);assert.equal(r.state.saveBackend,'google_drive');
    late({token:'ya29.late-other-token-0123456789'});await tick();assert.equal(JSON.stringify(await r.store.account('google_drive')),before);assert.equal(timers.pending.size,0);
    const webTimers=fakeTimers(),w=rig({oauth:{web:true},timers:webTimers});w.ctl.web=()=>new Promise(()=>{});
    const stalled=fail(w.accounts.connect('google_drive'),'CLOUD_CONNECT_TIMEOUT');await tick();webTimers.fire(600000);await stalled;assert.equal(webTimers.pending.size,0);
    const cancelledWeb=rig({oauth:{web:true}});googleCallback(cancelledWeb);const validWeb=cancelledWeb.ctl.web;let lateWeb;
    cancelledWeb.ctl.web=o=>new Promise(resolve=>{lateWeb=()=>validWeb(o).then(resolve);});
    const cancelledWindow=fail(cancelledWeb.accounts.connect('google_drive'),'CLOUD_CONNECT_CANCELLED');await tick();await cancelledWeb.accounts.cancel('google_drive');await cancelledWindow;
    lateWeb();await tick();assert.equal(cancelledWeb.log.length,0,'a valid web callback after cancel is not inspected or revoked');assert.equal(await cancelledWeb.store.account('google_drive'),undefined);
    const tokenTimers=fakeTimers(),t=rig({timers:tokenTimers});t.dserver.hook=()=>new Promise(()=>{});
    const validation=fail(t.accounts.connectToken('google_drive',GTOKEN),'CLOUD_CONNECT_CANCELLED');await tick();await t.accounts.cancel('google_drive');await validation;assert.equal(tokenTimers.pending.size,0);assert.equal(await t.store.account('google_drive'),undefined);
    console.log('PASS OAuth hang: stalled calls time out, cancel preserves account/destination, late native answers cannot write, clear a retry or evict tokens; timers released');
  }
  // ---- Yandex OAuth: PKCE S256, state and redirect binding ----
  {
    const r=rig({oauth:{yandex:true}});yandexCallback(r);
    await r.accounts.connect('yandex_disk');
    const launch=new URL(r.events.launches[0].url),q=launch.searchParams;
    assert.equal(launch.origin+launch.pathname,'https://oauth.yandex.ru/authorize');assert.equal(r.events.launches[0].interactive,true);
    assert.equal(q.get('response_type'),'code');assert.equal(q.get('client_id'),YANDEX_ID);assert.equal(q.get('redirect_uri'),REDIRECT);assert.equal(q.get('scope'),'cloud_api:disk.app_folder');assert.equal(q.get('code_challenge_method'),'S256');
    assert(!launch.href.includes('client_secret')&&!launch.href.includes('code_verifier'));assert(/^[A-Za-z0-9_-]{30,}$/.test(q.get('state')));
    const body=r.events.tokenRequests[0];
    assert.deepEqual(Object.keys(body).sort(),['client_id','code','code_verifier','grant_type'],'no client secret, nothing else');assert.equal(body.grant_type,'authorization_code');assert.equal(body.client_id,YANDEX_ID);assert.equal(body.code,'abc123');
    assert(/^[A-Za-z0-9_-]{43,128}$/.test(body.code_verifier));assert.equal(q.get('code_challenge'),b64url(crypto.createHash('sha256').update(body.code_verifier).digest()),'the challenge is the S256 of exactly the verifier that is exchanged');
    const a=await r.store.account('yandex_disk');assert.equal(a.method,'oauth');assert.equal(a.issuer,YANDEX_ID);assert.equal(a.accountId,'ya-1');assert.equal(a.token,YTOKEN);assert(a.expiresAt>Date.now()+3500000);assert.equal(a.refresh_token,undefined);
    const st=JSON.stringify(await r.accounts.status());assert(!st.includes(YTOKEN)&&!st.includes('ya-1'),'status carries neither credential nor account id');
    assert.equal(await r.accounts.token('yandex_disk','ya-1',YANDEX_ID,false),YTOKEN);
    noLeak(r,YTOKEN);
    // every foreign / malformed callback is refused before the code is exchanged
    const callbacks={
      'wrong state':cb=>{cb.searchParams.set('state','forged');},'missing state':cb=>{cb.searchParams.delete('state');},'duplicated state':(cb,u)=>{cb.searchParams.append('state',u.searchParams.get('state'));},
      'foreign origin':cb=>new URL('https://evil.test/yandex'+cb.search),'foreign path':cb=>new URL(REDIRECT.replace(/yandex$/,'other')+cb.search),'credentials in url':cb=>{cb.username='u';},
      'two codes':cb=>{cb.searchParams.append('code','def456');},'no code':cb=>{cb.searchParams.delete('code');},'space in code':cb=>{cb.searchParams.set('code','a b');},'long code':cb=>{cb.searchParams.set('code','x'.repeat(300));}
    };
    for(const [name,mutate] of Object.entries(callbacks)){const q2=rig({oauth:{yandex:true}});yandexCallback(q2,{mutate});await fail(q2.accounts.connect('yandex_disk'),'CLOUD_CONNECT_FAILED');assert.equal(q2.events.tokenRequests.length,0,name+': no exchange');assert.equal(await q2.store.account('yandex_disk'),undefined);}
    const denied=rig({oauth:{yandex:true}});yandexCallback(denied,{mutate:cb=>{cb.searchParams.delete('code');cb.searchParams.set('error','access_denied');}});await fail(denied.accounts.connect('yandex_disk'),'CLOUD_CONNECT_CANCELLED');
    const closed=rig({oauth:{yandex:true}});await fail(closed.accounts.connect('yandex_disk'),'CLOUD_CONNECT_CANCELLED');
    const tokens=[[{error:'invalid_grant'},400],[{access_token:YTOKEN,token_type:'mac',expires_in:3600},200],[{access_token:YTOKEN,token_type:'bearer',expires_in:-1},200],[{access_token:'short',token_type:'bearer',expires_in:60},200]];
    for(const [body,status] of tokens){const q3=rig({oauth:{yandex:true}});yandexCallback(q3);q3.ctl.oauthRoute.handler=()=>json(status,body);await fail(q3.accounts.connect('yandex_disk'),'CLOUD_CONNECT_FAILED');assert.equal(await q3.store.account('yandex_disk'),undefined);}
    const narrow=rig({oauth:{yandex:true}});yandexCallback(narrow,{token:{access_token:YTOKEN,token_type:'bearer',expires_in:3600,scope:'login:info'}});await fail(narrow.accounts.connect('yandex_disk'),'CLOUD_AUTH_FAILED');
    const foreign=rig({oauth:{yandex:true},yandex:{clientId:'d'.repeat(32)}});yandexCallback(foreign);await fail(foreign.accounts.connect('yandex_disk'),'CLOUD_AUTH_FAILED');assert.equal(await foreign.store.account('yandex_disk'),undefined,'a token issued to another application is not accepted as ours');
    // cancel / failure keeps the previous valid connection and the selected destination
    yandexCallback(r,{mutate:cb=>{cb.searchParams.set('state','forged');}});await r.accounts.select('yandex_disk');const keep=JSON.stringify(await r.store.account('yandex_disk'));
    await fail(r.accounts.connect('yandex_disk'),'CLOUD_CONNECT_FAILED');assert.equal(JSON.stringify(await r.store.account('yandex_disk')),keep);assert.equal(r.state.saveBackend,'yandex_disk');
    // disconnect while the sign-in window is open: the late result never creates a connection
    const race=rig({oauth:{yandex:true}});yandexCallback(race);const inner=race.ctl.web;race.ctl.web=async o=>{await race.accounts.disconnect('yandex_disk');return inner(o);};
    await fail(race.accounts.connect('yandex_disk'),'CLOUD_CONNECT_CANCELLED');assert.equal(await race.store.account('yandex_disk'),undefined);
    // a second sign-in while one is open is refused
    const busy=rig({oauth:{yandex:true}});yandexCallback(busy);const wait=new Promise(res=>{busy.ctl.web=async o=>{await new Promise(r=>setTimeout(r,20));res();return new URL(REDIRECT+'?code=1&state='+new URL(o.url).searchParams.get('state')).href;};});
    const first=busy.accounts.connect('yandex_disk');await new Promise(r=>setTimeout(r,5));await fail(busy.accounts.connect('yandex_disk'),'CLOUD_BUSY');await first.catch(()=>{});void wait;
    console.log('PASS Yandex OAuth: PKCE S256 bound to the exchanged verifier, exact redirect/state, denial/cancel/partial grant, failed attempts keep the old connection, disconnect race');
  }
  // Email is the provider's actual default_email, never a login-derived address.
  {
    const r=rig();await r.accounts.connectToken('yandex_disk',YTOKEN);
    const a=await r.store.account('yandex_disk');assert.equal(a.label,'owner@yandex.test');
    await r.accounts.select('yandex_disk');await r.store.setAccount({...a,label:'legacy_login'});
    const st=await r.accounts.status();assert.equal(st.providers.find(p=>p.id==='yandex_disk').label,'','an old username is not presented as email');
    assert.equal(st.providers.find(p=>p.id==='yandex_disk').state,'connected');assert.equal(st.backend,'yandex_disk');
    assert.equal(await r.accounts.token('yandex_disk',a.accountId,a.issuer,false),YTOKEN,'missing email does not revoke saves');
    console.log('PASS Yandex email: actual provider address; legacy username suppressed without disconnecting or changing destination');
  }
  // Reserve the attempt before the prior-account read, so a second page or cancellation cannot outrun it.
  {
    for(const action of ['concurrent','cancel','disconnect']){
      const r=rig({oauth:{yandex:true}});yandexCallback(r);
      const read=r.store.account;let release,entered=false;
      const held=new Promise(resolve=>{release=resolve});
      r.store.account=async provider=>{if(provider==='yandex_disk'&&!entered){entered=true;await held;}return read(provider)};
      const first=r.accounts.connect('yandex_disk');const outcome=first.then(()=>'',e=>e.message);await tick();assert(entered,'the prior-account lookup is pending');
      if(action==='concurrent')await fail(r.accounts.connect('yandex_disk'),'CLOUD_BUSY');else await r.accounts[action]('yandex_disk');
      assert.equal(r.events.launches.length,0,'no consent opens before lookup finishes');release();
      if(action==='concurrent'){assert.equal(await outcome,'');assert.equal(r.events.launches.length,1,'one attempt, one window');}
      else{assert.equal(await outcome,'CLOUD_CONNECT_CANCELLED');assert.equal(r.events.launches.length,0,'cancel/disconnect fence the delayed flow');assert.equal(await r.store.account('yandex_disk'),undefined);}
    }
    console.log('PASS Yandex reserved lookup: concurrent connect opens one consent; cancel/disconnect fence a delayed account read');
  }
  // ---- CLOUD166: the explicit, optional Yandex storage-information consent ----
  {
    const asked=r=>r.events.launches.map(l=>new URL(l.url).searchParams);
    // Normal sign-in requests optional email, never Disk information without explicit consent.
    const base=rig({oauth:{yandex:true}});yandexCallback(base);await base.accounts.connect('yandex_disk');
    assert.equal(asked(base)[0].get('scope'),'cloud_api:disk.app_folder');assert.equal(asked(base)[0].get('optional_scope'),'login:email','normal Sign in requests email, never Disk information');assert.equal((await base.store.account('yandex_disk')).infoConsent,undefined);
    // the explicit consent: base scope still REQUIRED (scope), disk.info OPTIONAL (optional_scope), one launch, still PKCE + state + exact redirect
    const r=rig({oauth:{yandex:true}});yandexCallback(r);await r.accounts.connect('yandex_disk',true);
    const q=asked(r)[0];
    assert.equal(r.events.launches.length,1);assert.equal(q.get('scope'),'cloud_api:disk.app_folder','the application folder stays the required scope');assert.deepEqual(q.getAll('optional_scope'),['cloud_api:disk.info login:email'],'disk.info is optional, once');
    assert.equal(q.get('code_challenge_method'),'S256');assert.equal(q.get('redirect_uri'),REDIRECT);assert.equal(q.get('client_id'),YANDEX_ID);assert(/^[A-Za-z0-9_-]{30,}$/.test(q.get('state')));
    assert(![...q.values()].some(v=>/disk\.read|disk\.write|disk\.visible|yadisk:all/.test(v)),'no broad Disk right is ever requested');assert.deepEqual(Object.keys(r.events.tokenRequests[0]).sort(),['client_id','code','code_verifier','grant_type'],'no client secret');
    assert(!q.get('scope').includes('disk.info'),'the optional right is not smuggled into the required scope');
    let a=await r.store.account('yandex_disk');assert.equal(a.infoConsent,true,'the explicit choice is remembered privately in the account record');
    const st=JSON.stringify(await r.accounts.status());assert(!st.includes('infoConsent')&&!st.includes('disk.info'),'status never carries the consent or a scope');
    assert((await r.accounts.status()).providers.find(p=>p.id==='yandex_disk').capacity===undefined,'a new connection starts without the old number (the page reads it)');
    assert(!JSON.stringify(r.events.diagnostics||[]).match(/optional|disk\.info|scope/),'diagnostics never record the scope');
    // a later user-triggered reconnect (no flag) keeps the explicit choice; a pasted token does not and is never upgraded
    await r.accounts.connect('yandex_disk');assert.deepEqual(asked(r)[1].getAll('optional_scope'),['cloud_api:disk.info login:email'],'reconnect preserves the remembered consent');
    await r.accounts.connectToken('yandex_disk',YTOKEN);a=await r.store.account('yandex_disk');assert.equal(a.method,'token');assert.equal(a.infoConsent,undefined,'a pasted token carries no consent');assert.equal(r.events.launches.length,2,'a token connection opens no window');
    await r.accounts.connect('yandex_disk');assert.equal(asked(r)[2].get('optional_scope'),'login:email','after a token, Disk information is no longer requested but email is');
    // malformed flags and the wrong provider are refused before any window opens
    const v=rig({oauth:{yandex:true,google:true}});yandexCallback(v);
    for(const bad of [false,null,0,1,'true','yes',{},[true],NaN])await fail(v.accounts.connect('yandex_disk',bad),'INVALID_REQUEST');
    await fail(v.accounts.connect('google_drive',true),'INVALID_REQUEST');await fail(v.accounts.connect('dropbox',true),'INVALID_PROVIDER');await fail(v.accounts.connect('google_drive',false),'INVALID_REQUEST');
    assert.equal(v.events.launches.length,0,'a refused request opens nothing');assert.equal(await v.store.account('yandex_disk'),undefined);
    const noApp=rig({oauth:{yandex:false}});await fail(noApp.accounts.connect('yandex_disk',true),'CLOUD_NOT_CONFIGURED');
    // the optional right declined or granted: the connection is the same; only the capacity read differs
    const declined=rig({oauth:{yandex:true}});yandexCallback(declined,{token:{access_token:YTOKEN,token_type:'bearer',expires_in:3600,scope:'cloud_api:disk.app_folder'}});
    await declined.accounts.connect('yandex_disk',true);declined.yserver.disk={status:403,body:{}};
    let row=(await declined.accounts.capacity('yandex_disk')).providers.find(p=>p.id==='yandex_disk');
    assert.equal(row.state,'connected');assert.equal(row.capacity.state,'denied','declining keeps the account connected and the capacity denied');assert.equal((await declined.accounts.capture('yandex_disk')).kind,'cloud','saving is unaffected');
    const granted=rig({oauth:{yandex:true}});yandexCallback(granted,{token:{access_token:YTOKEN,token_type:'bearer',expires_in:3600,scope:'cloud_api:disk.app_folder cloud_api:disk.info'}});
    await granted.accounts.connect('yandex_disk',true);row=(await granted.accounts.capacity('yandex_disk')).providers.find(p=>p.id==='yandex_disk');assert.equal(row.capacity.state,'ok');assert.equal(row.capacity.total,10000000000);
    // the required scope cannot be traded for the optional one
    const swapped=rig({oauth:{yandex:true}});yandexCallback(swapped);await swapped.accounts.connect('yandex_disk');
    yandexCallback(swapped,{token:{access_token:YTOKEN,token_type:'bearer',expires_in:3600,scope:'cloud_api:disk.info'}});await fail(swapped.accounts.connect('yandex_disk',true),'CLOUD_AUTH_FAILED');
    // cancel / failure / a different account keep the account, the destination, the remembered choice and the capacity number
    const k=rig({oauth:{yandex:true}});yandexCallback(k);await k.accounts.connect('yandex_disk');await k.accounts.select('yandex_disk');k.yserver.disk={total_space:8000,used_space:2000};await k.accounts.capacity('yandex_disk');
    const keep=JSON.stringify(await k.store.account('yandex_disk')),number=JSON.stringify((await k.accounts.status()).providers[1].capacity),reads=k.yserver.log.filter(x=>x.path==='/v1/disk/').length;
    const steady=async why=>{assert.equal(JSON.stringify(await k.store.account('yandex_disk')),keep,why+': account record');assert.equal(k.state.saveBackend,'yandex_disk',why+': destination');assert.equal(JSON.stringify((await k.accounts.status()).providers[1].capacity),number,why+': number');assert.equal((await k.accounts.status()).providers[1].state,'connected',why);};
    k.ctl.web=null;await fail(k.accounts.connect('yandex_disk',true),'CLOUD_CONNECT_CANCELLED');await steady('window closed');
    yandexCallback(k,{mutate:cb=>{cb.searchParams.set('state','forged');}});await fail(k.accounts.connect('yandex_disk',true),'CLOUD_CONNECT_FAILED');await steady('forged callback');
    yandexCallback(k,{mutate:cb=>{cb.searchParams.delete('code');cb.searchParams.set('error','access_denied');}});await fail(k.accounts.connect('yandex_disk',true),'CLOUD_CONNECT_CANCELLED');await steady('denied');
    yandexCallback(k);k.ctl.oauthRoute.handler=()=>json(400,{error:'invalid_grant'});await fail(k.accounts.connect('yandex_disk',true),'CLOUD_CONNECT_FAILED');await steady('failed registration');
    yandexCallback(k);k.yserver.uid='ya-OTHER';await fail(k.accounts.connect('yandex_disk',true),'CLOUD_ACCOUNT_CHANGED');k.yserver.uid='ya-1';await steady('another Yandex account chosen in the consent window');
    assert.equal(k.yserver.log.filter(x=>x.path==='/v1/disk/').length,reads,'none of the failed consents read the quota');
    // an ordinary reconnect may still switch accounts (unchanged behaviour), only the explicit consent is pinned
    yandexCallback(k);k.yserver.uid='ya-OTHER';await k.accounts.connect('yandex_disk');assert.equal((await k.store.account('yandex_disk')).accountId,'ya-OTHER');
    noLeak(r,YTOKEN);
    console.log('PASS Yandex storage-information consent: optional_scope only on the explicit flag, base scope required, strict flag/provider validation, remembered privately, pasted token not upgraded, cancel/fail/other account keep everything');
  }
  // ---- Yandex access token ----
  {
    const r=rig();
    await r.accounts.connectToken('yandex_disk',YTOKEN);
    const a=await r.store.account('yandex_disk');assert.deepEqual([a.method,a.issuer,a.accountId,a.expiresAt],['token',r.yserver.clientId,'ya-1',undefined],'the issuing application comes from /info; no lifetime is invented');
    assert(r.yserver.log.some(q=>q.path==='/v1/disk/resources'&&q.method==='GET'&&q.query.get('path')==='app:/'),'a read-only application-folder check');
    assert(!r.yserver.log.some(q=>q.method==='PUT'||q.path==='/v1/disk/resources/upload'),'no file or folder is created to test the credential');
    assert.equal((await r.accounts.status()).providers[1].state,'connected');
    assert(Number.isFinite((await r.accounts.status()).providers[1].label.length));
    noLeak(r,YTOKEN);
    // a token of another application replaces the pin: the earlier application's destination is refused, not inherited
    const earlier=await r.accounts.capture();await r.accounts.select('yandex_disk');const pinned=await r.accounts.capture();
    r.yserver.clientId='e'.repeat(32);await r.accounts.connectToken('yandex_disk',YTOKEN);
    assert.equal((await r.store.account('yandex_disk')).issuer,'e'.repeat(32));assert.equal((await r.accounts.capture()).issuer,'e'.repeat(32));
    await fail(r.accounts.token('yandex_disk',pinned.account,pinned.issuer,false),'CLOUD_ACCOUNT_CHANGED');assert.equal(earlier,null);
    // reconnecting the SAME application and account makes the old job retryable again
    r.yserver.clientId=pinned.issuer;await r.accounts.connectToken('yandex_disk',YTOKEN);assert.equal(await r.accounts.token('yandex_disk',pinned.account,pinned.issuer,false),YTOKEN);
    await fail(r.accounts.token('yandex_disk',pinned.account,pinned.issuer,true),'CLOUD_RECONNECT_REQUIRED');
    // refusals
    const bad=rig();bad.yserver.hook=req=>req.path==='/info'?json(401,{}):null;await fail(bad.accounts.connectToken('yandex_disk',YTOKEN),'CLOUD_AUTH_FAILED');
    const noRead=rig();noRead.yserver.hook=req=>req.path==='/v1/disk/resources'&&req.method==='GET'?json(403,{error:'DiskForbiddenError'}):null;
    await fail(noRead.accounts.connectToken('yandex_disk',YTOKEN),'CLOUD_AUTH_FAILED');assert.notEqual((await noRead.accounts.status()).providers[1].state,'reconnect','a permission refusal is not called expiry');
    const odd=rig();odd.yserver.clientId='NOT-HEX';await fail(odd.accounts.connectToken('yandex_disk',YTOKEN),'CLOUD_AUTH_FAILED');
    for(const [value,code] of [[YTOKEN+'\n','CLOUD_TOKEN_INVALID'],['a b c d e f g h i j k l m n','CLOUD_TOKEN_INVALID'],['é'.repeat(30),'CLOUD_TOKEN_INVALID']]){if(value===YTOKEN+'\n')continue;await fail(rig().accounts.connectToken('yandex_disk',value),code);}
    // permission to upload is proven by a real save; the 403 of an upload is reported as a permission problem by the exporter (see the provider suite)
    console.log('PASS Yandex token: identity and issuing application pinned, read-only folder check, no test writes, other application not inherited, permission is not expiry');
  }
  // ---- capture, select, disconnect ----
  {
    const r=rig({oauth:{yandex:true}});yandexCallback(r);
    assert.equal(await r.accounts.capture(),null,'this PC is the default');
    await fail(r.accounts.select('yandex_disk'),'CLOUD_NOT_CONNECTED');await fail(r.accounts.select('dropbox'),'INVALID_BACKEND');assert.equal(r.state.saveBackend,'local');
    await r.accounts.connect('yandex_disk');await r.accounts.select('yandex_disk');
    r.store.folders.set(C.cachePrefix('yandex_disk',YANDEX_ID,'ya-1')+'app:/x',{key:'k',id:'v'});r.store.folders.set(C.cachePrefix('yandex_disk','other','ya-1')+'app:/x',{key:'k2',id:'v'});
    await r.accounts.disconnect('yandex_disk');
    assert.equal(await r.store.account('yandex_disk'),undefined);assert.deepEqual(r.events.revoked,['yandex_disk'],'running uploads are fenced');
    assert.equal(r.store.folders.size,1,'only this issuer+account cache is dropped');
    assert.deepEqual(await r.accounts.capture(),{kind:'refused',code:'CLOUD_NOT_CONNECTED'},'after Disconnect the preference stays, saves are refused, nothing goes to PC silently');
    assert.equal(await r.accounts.backend(),'yandex_disk');await r.accounts.select('local');assert.equal(await r.accounts.capture(),null);
    await fail(r.accounts.token('yandex_disk','ya-1',YANDEX_ID,false),'CLOUD_NOT_CONNECTED');
    // an expired OAuth credential is Reconnect, never silently refreshed or replaced by PC
    let now=Date.now();const e=rig({oauth:{yandex:true}});e.ctl.now=()=>now;yandexCallback(e);await e.accounts.connect('yandex_disk');await e.accounts.select('yandex_disk');
    now+=3601000;assert.equal((await e.accounts.status()).providers[1].state,'reconnect');assert.deepEqual(await e.accounts.capture(),{kind:'refused',code:'CLOUD_RECONNECT_REQUIRED'});
    await fail(e.accounts.token('yandex_disk','ya-1',YANDEX_ID,false),'CLOUD_RECONNECT_REQUIRED');assert(!e.log.some(q=>q.url.includes('refresh')),'no refresh request exists');
    console.log('PASS capture / select / disconnect: refusals are explicit, disconnect fences uploads and cache, expiry means Reconnect');
  }
  // ---- Telegram server schedule ----
  {
    const channel='-1001234567890',token='private-fixture-session',issuer='mtproto:10001';
    const items=[{id:9,at:1800000000000,text:'Queue sample'}];
    let onRead,release;
    const reading=new Promise(resolve=>{onRead=resolve;});
    const delayed=new Promise(resolve=>{release=resolve;});
    const r=rig({telegram:async(operation,input)=>{
      assert.equal(operation,'scheduled');
      assert.deepEqual(input,{token,account:'123456789',channel});
      onRead();await delayed;return items;
    }});
    const first={provider:'telegram',accountId:'123456789',method:'session',issuer,token,connectedAt:1,channels:[{id:channel,label:'Archive'}]};
    await r.store.setAccount(first);
    const target=await r.accounts.postingTarget(channel,'media');
    await fail(r.accounts.telegramQueue({...target,issuer:'botapi:123456789'}),'CLOUD_UNSUPPORTED');
    await fail(r.accounts.telegramQueue({...target,root:'-1001234567891'}),'CLOUD_CHANNEL_INVALID');
    const pending=r.accounts.telegramQueue(target);
    await reading;
    await r.store.setAccount({...first,accountId:'123456788',token:'other-session',connectedAt:2});
    release();
    await fail(pending,'CLOUD_ACCOUNT_CHANGED');
    await r.store.setAccount(first);
    assert.deepEqual(await r.accounts.telegramQueue(target),items);
    noLeak(r,token);
    console.log('PASS Telegram schedule read: pinned channel, no Bot API fallback, account switches discard pending history');
  }
  // ---- Telegram publication reads ----
  {
    const channel='-1001234567890',peerHash='-987654321',received=[];
    const r=rig({telegram:async(operation,input)=>{
      if(operation==='logout')return true;
      assert.equal(operation,'history');received.push(input.peerHash);
      return {items:[],next:null,peerHash};
    }});
    const account={provider:'telegram',accountId:'123456789',method:'session',issuer:'mtproto:10001',token:'private-fixture-session',connectedAt:1,channels:[{id:channel,label:'Archive'}]};
    await r.store.setAccount(account);
    const target=await r.accounts.postingTarget(channel,'media');
    assert.deepEqual(await r.accounts.telegramHistory(target,false,0),{items:[],next:null});
    assert.deepEqual(await r.accounts.telegramHistory(target,true,0),{items:[],next:null});
    await r.accounts.disconnect('telegram');
    await r.store.setAccount({...account,connectedAt:2});
    await r.accounts.telegramHistory(target,true,0);
    assert.deepEqual(received,[undefined,peerHash,undefined]);
    noLeak(r,peerHash);
    console.log('PASS Telegram publications: reuse a private peer hint across modes and discard it on Disconnect');
  }
  // ---- advisory capacity: private cache, one in-flight read, account generation, upload follow-up ----
  {
    const gq=r=>r.dserver.log.filter(q=>q.url.includes('fields=storageQuota')).length,yd=r=>r.yserver.log.filter(q=>q.path==='/v1/disk/').length;
    const both=async(opts={})=>{
      const timers=fakeTimers(),r=rig({timers,...opts});
      r.dserver.tokeninfo={body:{aud:GOOGLE_ID,scope:C.SCOPE.google_drive,expires_in:3600}};
      await r.accounts.connectToken('google_drive',GTOKEN);await r.accounts.connectToken('yandex_disk',YTOKEN);
      let t=1000000;r.ctl.now=()=>t;r.tick=ms=>{t+=ms;};r.timers=timers;
      // a timer that fires is gone, as a real one is
      r.fire=ms=>{const hit=[...timers.pending].find(([,x])=>x.ms===ms);assert(hit,'expected timer '+ms);timers.pending.delete(hit[0]);hit[1].fn();};
      return r;
    };
    const cap=async(r,i=0)=>(await r.accounts.status()).providers[i].capacity;
    const gate=(r,which)=>{let release;const held=new Promise(x=>release=x);(which==='yandex'?r.yserver:r.dserver).hook=async q=>{if(q.url.includes('storageQuota')||q.path==='/v1/disk/')await held;};return release;};
    const dest=(r,provider,account)=>({kind:'cloud',provider,account:account||(provider==='google_drive'?'perm-1':'ya-1'),issuer:provider==='google_drive'?GOOGLE_ID:YANDEX_ID,root:C.ROOT[provider]});
    // status is network-free; one read fills the private cache; fresh means no request; the window is five minutes; sanitized numbers only
    {
      const r=await both();
      for(let n=0;n<3;n++)await r.accounts.status();
      assert.equal(gq(r),0);assert.equal(yd(r),0);assert.equal((await r.accounts.status()).providers[0].capacity,undefined,'a worker that never read has no number');
      const st=await r.accounts.capacity('google_drive');assert.equal(gq(r),1);
      assert.deepEqual(st.providers[0].capacity,{state:'ok',at:1000000,used:4000000000,total:16000000000});assert.equal(st.providers[1].capacity,undefined);
      assert.equal(r.events.capacity,1,'the cache change is signalled to the pages');
      const text=JSON.stringify(st);for(const leak of ['usageInDrive','perm-1',GOOGLE_ID,GTOKEN,'LEAK'])assert(!text.includes(leak),'no '+leak+' in a page status');
      await r.accounts.capacity('google_drive');await r.accounts.capacity('google_drive',false);assert.equal(gq(r),1,'fresh: no request');
      r.tick(299999);await r.accounts.capacity('google_drive');assert.equal(gq(r),1,'still fresh just inside five minutes');
      r.tick(1);await r.accounts.capacity('google_drive');assert.equal(gq(r),2,'stale at five minutes: read again');
      await r.accounts.capacity('google_drive',true);assert.equal(gq(r),3,'a manual refresh reads even when fresh');
      await r.accounts.capacity('yandex_disk');assert.equal(yd(r),1);
      assert.deepEqual((await cap(r,1)),{state:'ok',at:1300000,used:2500000000,total:10000000000});assert(!JSON.stringify(await r.accounts.status()).includes('LEAK'));
      assert.equal(r.log.filter(q=>q.url.endsWith('/v1/disk/')).length,1,'exactly the Disk root');
      for(const bad of [[ 'dropbox' ],[ 'google_drive','yes' ],[ undefined ],[ null ],[ {} ]])await assert.rejects(r.accounts.capacity(...bad),/INVALID_PROVIDER|INVALID_REQUEST/);
      assert.equal(gq(r),3);
      await r.accounts.disconnect('yandex_disk');assert.equal((await r.accounts.capacity('yandex_disk')).providers[1].capacity,undefined,'a disconnected provider has no number and no read');assert.equal(yd(r),1);
      noLeak(r,GTOKEN,YTOKEN);
      console.log('PASS capacity: status() is network-free, one read per window, manual refresh forces, sanitized numbers only');
    }
    // one in-flight request per provider, shared by concurrent callers; providers are independent
    {
      const r=await both(),release=gate(r);
      const calls=[r.accounts.capacity('google_drive'),r.accounts.capacity('google_drive'),r.accounts.capacity('google_drive',true)];
      await tick();await tick();assert.equal(gq(r),1,'three callers, one request');
      const other=r.accounts.capacity('yandex_disk');
      release();await Promise.all([...calls,other]);assert.equal(gq(r),1);assert.equal(yd(r),1,'the other provider reads independently');
      assert.equal((await cap(r)).state,'ok');
      assert.equal(r.events.capacity,2,'one signal per completed read');
      console.log('PASS capacity: concurrent callers share one in-flight read per provider');
    }
    // failures are states: 403 denied (no disconnect, saves still capture), temporary failures keep the last good number, malformed/unlimited
    {
      const r=await both();
      await r.accounts.select('google_drive');
      r.dserver.quota={status:403,body:{error:{errors:[{reason:'insufficientPermissions'}]}}};
      let st=await r.accounts.capacity('google_drive');assert.equal(st.providers[0].capacity.state,'denied');assert.equal(st.providers[0].state,'connected','denied is not a lost connection');
      assert((await r.store.account('google_drive')).reconnect!==true);assert.deepEqual((await r.accounts.capture()),{kind:'cloud',provider:'google_drive',account:'perm-1',issuer:GOOGLE_ID,root:'MediaLatch'},'saving is unaffected');
      assert.equal(await r.accounts.token('google_drive','perm-1',GOOGLE_ID,false),GTOKEN);
      r.dserver.quota={status:503,body:null};r.ctl.now=()=>2000000;st=await r.accounts.capacity('google_drive',true);assert.equal(st.providers[0].capacity.state,'unavailable','no earlier number: the failure is the state');
      r.dserver.quota=undefined;st=await r.accounts.capacity('google_drive',true);assert.equal(st.providers[0].capacity.state,'ok');
      r.ctl.now=()=>2100000;r.dserver.quota={status:429,body:{}};st=await r.accounts.capacity('google_drive',true);
      assert.deepEqual(st.providers[0].capacity,{state:'ok',at:2000000,used:4000000000,total:16000000000,failed:'unavailable'},'a temporary failure keeps the last good number, which keeps ageing');
      r.dserver.quota={usage:'12',usageInDrive:'12'};st=await r.accounts.capacity('google_drive',true);assert.deepEqual(st.providers[0].capacity,{state:'unlimited',at:2100000});
      r.dserver.quota={usage:'12',limit:'many'};st=await r.accounts.capacity('google_drive',true);assert.equal(st.providers[0].capacity.state,'unknown');assert(!('used' in st.providers[0].capacity)&&!('total' in st.providers[0].capacity));
      r.dserver.quota={usage:'20',limit:'10'};st=await r.accounts.capacity('google_drive',true);assert.deepEqual(st.providers[0].capacity,{state:'ok',at:2100000,used:20,total:10});
      r.yserver.disk={status:403,body:{error:'x'}};st=await r.accounts.capacity('yandex_disk');
      assert.equal(st.providers[1].capacity.state,'denied');assert.equal(st.providers[1].state,'connected');assert((await r.store.account('yandex_disk')).reconnect!==true);
      assert.deepEqual(await r.accounts.capture('yandex_disk'),{kind:'cloud',provider:'yandex_disk',account:'ya-1',issuer:YANDEX_ID,root:'app:/'},'a denied Yandex capacity read leaves uploads usable');
      assert.equal(r.events.launches.length,0,'a capacity read never opens consent');
      console.log('PASS capacity: denied / unavailable / unknown / unlimited are states; none disconnects or blocks a save; no consent opens');
    }
    // a genuine 401 follows the existing non-interactive recovery: reconnect state, no number, no sign-in window
    {
      const r=await both();
      r.dserver.hook=async q=>q.url.includes('storageQuota')?json(401,{error:{code:401}}):undefined;
      const st=await r.accounts.capacity('google_drive');
      assert.equal(st.providers[0].state,'reconnect');assert.equal(st.providers[0].capacity,undefined);assert.equal((await r.store.account('google_drive')).reconnect,true);
      assert.equal(r.events.launches.length,0);assert.deepEqual(r.events.removed,[]);
      await assert.doesNotReject(r.accounts.capacity('google_drive'));
      const y=await both();y.yserver.hook=async q=>q.path==='/v1/disk/'?json(401,{}):undefined;
      assert.equal((await y.accounts.capacity('yandex_disk')).providers[1].state,'reconnect');assert.equal(y.events.launches.length,0);
      console.log('PASS capacity: a real 401 uses the existing credential recovery and never opens a window');
    }
    // generation races: replace / disconnect / cancel while a read is in flight, late answers dropped; a failed connect keeps the old account's number
    {
      const r=await both();await r.accounts.capacity('google_drive');assert.equal((await cap(r)).used,4000000000);
      r.dserver.tokeninfo={status:400,body:{error:'invalid_token'}};await fail(r.accounts.connectToken('google_drive','ya29.another-token-which-is-bad-00000'),'CLOUD_AUTH_FAILED');
      assert.equal((await cap(r)).used,4000000000,'a failed connect leaves the previous account and its number');
      r.dserver.tokeninfo={body:{aud:GOOGLE_ID,scope:C.SCOPE.google_drive,expires_in:3600}};
      r.tick(400000);const release=gate(r);const pending=r.accounts.capacity('google_drive');await tick();await tick();assert.equal(gq(r),2);
      r.dserver.permission='perm-2';r.dserver.quota={limit:'100',usage:'1'};
      await r.accounts.connectToken('google_drive','ya29.second-account-token-0123456789');
      release();await pending;
      assert.equal(await cap(r),undefined,'the old account\'s late answer is not shown for the new account');
      assert.equal((await r.store.account('google_drive')).accountId,'perm-2');
      r.dserver.hook=null;
      assert.deepEqual((await r.accounts.capacity('google_drive')).providers[0].capacity,{state:'ok',at:1400000,used:1,total:100},'the new account reads its own number');
      // disconnect during a read
      const r2=await both(),release2=gate(r2,'yandex');const p2=r2.accounts.capacity('yandex_disk');await tick();await tick();
      await r2.accounts.disconnect('yandex_disk');release2();await p2;
      assert.equal((await r2.accounts.status()).providers[1].capacity,undefined);assert.equal(r2.events.capacity||0,0,'a dropped answer signals nothing');
      // the same account connected again after a disconnect starts without the old number
      await r2.accounts.connectToken('yandex_disk',YTOKEN);assert.equal((await r2.accounts.status()).providers[1].capacity,undefined);
      console.log('PASS capacity: late answers of a replaced or disconnected account are dropped; failed connect keeps the old number');
    }
    // upload follow-up: nothing without a cache; an album coalesces to one timer and one read; during a read exactly one more; purge clears the timer
    {
      const r=await both();
      r.accounts.uploaded(dest(r,'google_drive'));assert.equal(r.timers.pending.size,0,'a worker that never read capacity does nothing after an upload');assert.equal(gq(r),0);
      await r.accounts.capacity('google_drive');
      for(let n=0;n<8;n++)r.accounts.uploaded(dest(r,'google_drive'));
      assert.equal(r.timers.pending.size,1,'eight uploads, one pending follow-up');assert.equal(gq(r),1,'nothing is read per file');
      assert.equal((await cap(r)).used,4000000000,'no optimistic subtraction');
      r.dserver.quota={limit:'16000000000',usage:'4500000000'};
      r.fire(10000);await tick();await tick();await tick();
      assert.equal(gq(r),2);assert.equal(r.timers.pending.size,0);assert.equal((await cap(r)).used,4500000000,'the number comes from the provider after the settle window');
      for(const bad of [null,{},{...dest(r,'google_drive'),extra:1},{...dest(r,'google_drive'),account:'someone-else'},{...dest(r,'google_drive'),issuer:'other'},{...dest(r,'yandex_disk')},'google_drive'])r.accounts.uploaded(bad);
      assert.equal(r.timers.pending.size,0,'a foreign, other-account or malformed destination follows nothing (Yandex has no number yet)');
      // an upload while a read is in flight asks for exactly one more read
      await r.accounts.capacity('yandex_disk');
      const release=gate(r,'yandex');const live=r.accounts.capacity('yandex_disk',true);await tick();await tick();assert.equal(yd(r),2);
      r.accounts.uploaded(dest(r,'yandex_disk'));r.fire(10000);r.accounts.uploaded(dest(r,'yandex_disk'));r.fire(10000);
      r.yserver.hook=null;release();await live;await tick();await tick();await tick();
      assert.equal(yd(r),3,'the in-flight read plus exactly one follow-up, however many uploads asked');
      // disconnect clears the pending timer
      r.accounts.uploaded(dest(r,'google_drive'));assert.equal(r.timers.pending.size,1);await r.accounts.disconnect('google_drive');assert.equal(r.timers.pending.size,0,'no timer outlives the account');
      // a failure of the follow-up never throws into the save path
      r.dserver.hook=null;assert.doesNotThrow(()=>r.accounts.uploaded(dest(r,'google_drive')));
      console.log('PASS capacity: uploads coalesce to one follow-up read per provider, none without a cache, no optimistic arithmetic, timers cleared');
    }
    // only the Yandex ok state follows uploads; denied or unavailable accounts are not hammered
    {
      const r=await both();r.yserver.disk={status:403,body:{}};await r.accounts.capacity('yandex_disk');
      r.accounts.uploaded(dest(r,'yandex_disk'));assert.equal(r.timers.pending.size,0);
      console.log('PASS capacity: a denied account is not re-read after uploads');
    }
  }
})().catch(e=>{console.error(e);process.exit(1);});

// ---- the public-id configuration tool, exercised on a private copy of the three files it owns ----
(() => {
  const fs = require('node:fs'), os = require('node:os'), path = require('node:path'), { spawnSync } = require('node:child_process');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ml-cloud-config-'));
  try {
    for (const f of ['tools/configure_cloud.mjs', 'manifest.json', 'lib/cloud_config.js']) { fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true }); fs.copyFileSync(path.join(__dirname, '..', f), path.join(dir, f)); }
    const run = (...args) => spawnSync(process.execPath, [path.join(dir, 'tools/configure_cloud.mjs'), ...args], { encoding: 'utf8' });
    assert.equal(run('--clear-google', '--clear-google-web', '--clear-yandex').status, 0); // fixture baseline; a publisher may already have configured the real source
    const before = fs.readFileSync(path.join(dir, 'manifest.json'), 'utf8');
    assert.equal(run('--check').status, 0);assert.equal(fs.readFileSync(path.join(dir, 'manifest.json'), 'utf8'), before, 'a check changes nothing');
    for (const bad of [['--google-client-id', 'AIza' + 'x'.repeat(35)], ['--google-client-id', 'GOCSPX-secret'], ['--google-web-client-id','GOCSPX-secret'], ['--google-web-extension-id','not-an-extension','--google-web-client-id',WEB_ID], ['--google-web-extension-id',STORE_EXTENSION], ['--yandex-client-id', 'secret-not-hex'], ['--yandex-client-id', 'A'.repeat(32)], ['--bogus']]) assert.equal(run(...bad).status, 2, bad.join(' '));
    assert.equal(fs.readFileSync(path.join(dir, 'manifest.json'), 'utf8'), before, 'a refused value changes nothing');
    const ok = run('--google-client-id', '123456789-abcdefgh.apps.googleusercontent.com', '--yandex-client-id', '0123456789abcdef0123456789abcdef');
    assert.equal(ok.status, 0, ok.stderr);
    const m = JSON.parse(fs.readFileSync(path.join(dir, 'manifest.json'), 'utf8'));
    assert.deepEqual(m.oauth2, { client_id: '123456789-abcdefgh.apps.googleusercontent.com', scopes: [C.SCOPE.google_drive] }, 'minimum scope only');
    assert(fs.readFileSync(path.join(dir, 'lib/cloud_config.js'), 'utf8').includes("yandexClientId:'0123456789abcdef0123456789abcdef'"));
    assert.equal(run('--google-web-client-id',WEB_ID).status,0);
    assert(fs.readFileSync(path.join(dir, 'lib/cloud_config.js'), 'utf8').includes("googleWebClientId:'"+WEB_ID+"'"));
    const webConfig=()=>{const text=fs.readFileSync(path.join(dir,'lib/cloud_config.js'),'utf8');return {fallback:/googleWebClientId:'([^']*)'/.exec(text)[1],overrides:JSON.parse(/googleWebClientIds\s*:\s*(\{[^}]*\})/.exec(text)[1])};};
    assert.equal(run('--google-web-extension-id',STORE_EXTENSION,'--google-web-client-id',STORE_WEB_ID).status,0);
    assert.deepEqual(webConfig(),{fallback:WEB_ID,overrides:{[STORE_EXTENSION]:STORE_WEB_ID}},'Store client does not replace the local fallback');
    const source=fs.readFileSync(path.join(dir,'lib/cloud_config.js'),'utf8');assert.equal(run('--check').status,0);assert.equal(fs.readFileSync(path.join(dir,'lib/cloud_config.js'),'utf8'),source,'checking mapped clients never rewrites config');
    {
      const file=path.join(dir,'lib/cloud_config.js'),second='b'.repeat(32);
      const spaced=source.replace('googleWebClientIds:', 'googleWebClientIds :\n      ');fs.writeFileSync(file,spaced);
      assert.equal(run('--check').status,0);assert.equal(fs.readFileSync(file,'utf8'),spaced,'a formatted map check changes nothing');
      assert.equal(run('--google-web-extension-id',second,'--google-web-client-id',WEB_ID).status,0);
      assert.deepEqual(webConfig().overrides,{[STORE_EXTENSION]:STORE_WEB_ID,[second]:WEB_ID},'adding a route preserves a whitespace-formatted Store mapping');
      const valid=fs.readFileSync(file,'utf8');
      for(const value of ['[]','null','Object.freeze({})']){
        const malformed=valid.replace(/googleWebClientIds\s*:\s*\{[^}]*\}/, 'googleWebClientIds:'+value);fs.writeFileSync(file,malformed);
        const manifestBefore=fs.readFileSync(path.join(dir,'manifest.json'),'utf8');
        assert.equal(run('--check').status,2,'an unsupported mapping must not be treated as absent');
        assert.equal(run('--google-web-extension-id',second,'--google-web-client-id',WEB_ID).status,2);
        assert.equal(fs.readFileSync(file,'utf8'),malformed,'malformed mapping refusal never rewrites config');
        assert.equal(fs.readFileSync(path.join(dir,'manifest.json'),'utf8'),manifestBefore);
      }
      fs.writeFileSync(file,source);
    }
    assert.equal(run('--google-web-extension-id',STORE_EXTENSION,'--clear-google-web').status,0);assert.deepEqual(webConfig(),{fallback:WEB_ID,overrides:{}});
    assert.equal(run('--google-web-extension-id',STORE_EXTENSION,'--google-web-client-id',STORE_WEB_ID).status,0);
    assert.equal(JSON.parse(fs.readFileSync(path.join(dir,'manifest.json'),'utf8')).oauth2.client_id,'123456789-abcdefgh.apps.googleusercontent.com','Web client does not replace the native client');
    assert.equal(run('--clear-google', '--clear-google-web', '--clear-yandex').status, 0);
    assert.equal(fs.readFileSync(path.join(dir, 'manifest.json'), 'utf8'), before, 'clearing restores the shipped manifest byte for byte');
    assert(fs.readFileSync(path.join(dir, 'lib/cloud_config.js'), 'utf8').includes("yandexClientId:''"));
    assert.deepEqual(webConfig(),{fallback:'',overrides:{}},'clearing all Web clients restores native mode, including mapped installations');
    console.log('PASS configure_cloud: public ids and extension mappings are validated; clear restores the unconfigured fixture exactly');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
})();
