// Classic worker module: cloud accounts (OAuth sign-in or an advanced pasted access token; disconnect; reconnect), the nonsecret destination
// preference, the destination a save captures and the token provider the offscreen uploader asks for. Credentials live only in the private
// cloud store; nothing here returns one to an extension page, a content script or a log. The OAuth public client IDs come from manifest.oauth2
// (Google) and lib/cloud_config.js (Yandex); a missing ID disables only the OAuth button, never the access-token path.
(function(root){
  const BACKENDS=Object.freeze(['local',...root.MediaLatchCloud.SAVE_PROVIDERS]);
  // Older Google clients (including OAuth Playground) have a numeric id without the hyphenated suffix.
  const GOOGLE_CLIENT=/^[0-9]{6,}(?:-[a-z0-9]{8,})?\.apps\.googleusercontent\.com$/, YANDEX_CLIENT=/^[0-9a-f]{32}$/;
  const SKEW=60000, FLOW_MS=600000, RENEW_MS=15000, RENEW_RETRY_MS=30000, MAX_LIFETIME=400*86400000;
  // One freshness window for the capacity number (the page's ui/src/core/cloud.js repeats it, pinned equal by a test) and the single follow-up wait after uploads.
  const CAPACITY_FRESH_MS=300000, CAPACITY_SETTLE_MS=10000;
  const CHANNEL_FRESH_MS=3600000,CHANNEL_RETRY_MS=300000;
  const PUBLICATION_PEER_TTL_MS=600000;
  const TELEGRAM_PEER_HASH=/^-?\d{1,19}$/;
  const TELEGRAM_LOGOUT_MS=8000;
  // Printable token characters only: whitespace, CR/LF and control characters can never reach a header.
  const TOKEN_CHARS=/^[A-Za-z0-9._~+\/=-]{20,2048}$/, GOOGLE_API_KEY=/^AIza[0-9A-Za-z_-]{35}$/;
  const validTelegramApp=app=>Number.isSafeInteger(app?.apiId) && app.apiId>0 && app.apiId<=2147483647 && typeof app.apiHash==='string' && /^[a-f0-9]{32}$/.test(app.apiHash);
  const b64url=bytes=>btoa(String.fromCharCode(...bytes)).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');
  function create(d){
    const C=root.MediaLatchCloud,now=d.now || Date.now,chromeApi=d.chrome;
    const http=root.MediaLatchCloudHttp.createHttp({fetch:d.fetch,sleep:d.sleep});
    const connecting=new Map(),renewing=new Map(),renewBackoff=new Map(),generation=Object.fromEntries(C.PROVIDERS.map(p=>[p,0]));
    const capacityCache=new Map(),capacityReads=new Map(),settling=new Map(),publicationPeers=new Map();
    const schedule=d.setTimeout || setTimeout,unschedule=d.clearTimeout || clearTimeout;
    let commit=Promise.resolve(),pinWrites=Promise.resolve(),verifiedGoogle=null,telegramRead=null,telegramRetryAt=0;
    const exclusive=fn=>{const p=commit.then(fn);commit=p.catch(()=>{});return p;};
    const changed=()=>{try{d.changed?.();}catch(_){}};
    const log=(phase,out,why)=>{try{d.log?.(phase,out,why);}catch(_){}};
    const live=a=>!a || (!a.signal.aborted && (a.renew?renewing:connecting).get(a.provider)===a && generation[a.provider]===a.generation);
    const guard=a=>{if(!live(a))throw Error('CLOUD_CONNECT_CANCELLED');};
    // Chrome owns the consent window; cancellation fences its eventual answer, not the browser window itself.
    async function bounded(run,ms,signal){
      let timer,onAbort;
      try{
        if(signal?.aborted)throw Error('CLOUD_CONNECT_CANCELLED');
        return await Promise.race([Promise.resolve().then(()=>{if(signal?.aborted)throw Error('CLOUD_CONNECT_CANCELLED');return run();}),new Promise((_,reject)=>{
          timer=schedule(()=>reject(Error('CLOUD_CONNECT_TIMEOUT')),ms);
          onAbort=()=>reject(Error('CLOUD_CONNECT_CANCELLED'));signal?.addEventListener('abort',onAbort,{once:true});
        })]);
      }finally{unschedule(timer);if(onAbort)signal?.removeEventListener('abort',onAbort);}
    }
    const flowError=e=>Error(['CLOUD_CONNECT_CANCELLED','CLOUD_CONNECT_TIMEOUT'].includes(e?.message)?e.message:/did not approve|cancel|denied/i.test(String(e?.message))?'CLOUD_CONNECT_CANCELLED':'CLOUD_CONNECT_FAILED');
    const manifest=()=>chromeApi.runtime.getManifest?.() || {};
    const googleClient=()=>{const o=manifest().oauth2;return d.storeIdentityMatches!==false && o && GOOGLE_CLIENT.test(o.client_id || '') && Array.isArray(o.scopes) && o.scopes.includes(C.SCOPE.google_drive)?o.client_id:'';};
    const googleWebClient=()=>{const c=root.MediaLatchCloudConfig,id=c?.googleWebClientIds?.[chromeApi.runtime.id]??c?.googleWebClientId;return typeof id==='string' && GOOGLE_CLIENT.test(id)?id:'';};
    const yandexClient=()=>YANDEX_CLIENT.test(root.MediaLatchCloudConfig?.yandexClientId || '')?root.MediaLatchCloudConfig.yandexClientId:'';
    /** Whether the one-click OAuth sign-in can run in this build (the public application identifier is configured). */
    const webAvailable=()=>d.storeIdentityMatches!==false && Boolean(chromeApi.identity?.launchWebAuthFlow && chromeApi.identity?.getRedirectURL);
    const oauthAvailable=provider=>provider==='google_drive'?Boolean(googleWebClient()?webAvailable():googleClient() && chromeApi.identity?.getAuthToken):provider==='yandex_disk'?Boolean(yandexClient() && webAvailable()):false;
    const expired=a=>Number.isFinite(a.expiresAt) && !(a.expiresAt>now()+SKEW);
    const renewable=a=>a.provider==='google_drive' && a.method==='oauth' && a.authFlow==='web' && a.issuer===googleWebClient() && webAvailable();
    const needsReconnect=a=>a.reconnect===true || (expired(a) && !renewable(a));
    const telegramChannels=a=>root.MediaLatchCloudTelegram.channels(a.channels,a.method==='session'?Infinity:undefined);
    /** Expiry alone keeps a renewable session connected; token() checks it lazily. Status never opens OAuth or returns credentials. */
    async function stateOf(provider){
      const oauth=oauthAvailable(provider);
      if(connecting.has(provider))return {id:provider,oauth,state:'connecting',method:'',label:''};
      const a=await d.store.account(provider);
      if(!a)return {id:provider,oauth,state:oauth || provider==='mega' || provider==='telegram'?'disconnected':'not_configured',method:'',label:''};
      const state=needsReconnect(a)?'reconnect':'connected',cap=state==='connected'?capacityOf(provider,a):null;
      const label=provider==='yandex_disk'?root.MediaLatchCloudYandex.emailLabel(a.label):String(a.label || '');
      return {id:provider,oauth,state,method:a.method==='session'?'session':a.method==='token'?'token':'oauth',label,...(cap?{capacity:cap}:{}),...(provider==='telegram'?{channels:telegramChannels(a),channel:a.channel || '',delivery:a.delivery==='media'?'media':'document',connectedAt:a.connectedAt}:{})};
    }

    // ----- Advisory account capacity: in-memory only, pinned to provider + account + issuer + generation, read on request, never on status() -----
    /** The cached answer of the account that is connected NOW, reduced to a state, byte counts and the read time. A cache of any other account or generation is invisible. */
    function capacityOf(provider,a){
      const e=capacityCache.get(provider);
      if(!e || e.gen!==generation[provider] || e.account!==a.accountId || e.issuer!==a.issuer)return null;
      return {state:e.state,at:e.at,...(e.state==='ok'?{used:e.used,total:e.total}:{}),...(e.failed?{failed:e.failed}:{})};
    }
    /** Drops the cache, the in-flight read and the pending post-upload read of a provider whose account was replaced or removed. */
    function purgeCapacity(provider){
      if(provider==='telegram'){telegramRead?.controller.abort();telegramRead=null;telegramRetryAt=0;publicationPeers.clear();}
      capacityCache.delete(provider);
      const r=capacityReads.get(provider);capacityReads.delete(provider);r?.controller.abort();
      const t=settling.get(provider);settling.delete(provider);if(t!==undefined)unschedule(t);
    }
    async function readCapacity(provider,a,gen,rec){
      const base={http,account:a.accountId,signal:rec.controller.signal,token:force=>token(provider,a.accountId,a.issuer,force)};
      const client=provider==='mega'?root.MediaLatchCloudMega.createMega({...base,mega:d.mega}):provider==='google_drive'?root.MediaLatchCloudDrive.createDrive(base):root.MediaLatchCloudYandex.createYandex({...base,clientId:a.issuer});
      let got;
      try{got=await client.capacity();}
      catch(e){
        // A lost credential or account is the connection's own business (token() already recorded it): no capacity, and no stale number of that account.
        if(provider==='mega' && e.message==='CLOUD_AUTH_FAILED'){await markReconnect(a,gen);got=null;}
        else if(['CLOUD_RECONNECT_REQUIRED','CLOUD_ACCOUNT_CHANGED','CLOUD_NOT_CONNECTED'].includes(e.message))got=null;
        else if(e.message==='CANCELLED')return;
        else got={state:'unavailable'};
      }
      // A late answer of a replaced or disconnected account (or of a read that purge aborted) is dropped unseen.
      if(rec.controller.signal.aborted || generation[provider]!==gen || capacityReads.get(provider)!==rec)return;
      const before=capacityCache.get(provider);
      if(!got)capacityCache.delete(provider);
      // A temporary failure keeps the last good number (it ages into "stale"); denied or unreadable answers replace it.
      else if(got.state==='unavailable' && before?.gen===gen && before.state==='ok')capacityCache.set(provider,{...before,failed:'unavailable'});
      else capacityCache.set(provider,{...got,gen,account:a.accountId,issuer:a.issuer,at:now()});
      try{d.capacityChanged?.();}catch(_){}
    }
    /** One in-flight read per provider; callers share it. `follow` (an upload settled while it ran) asks for exactly one more read afterwards. Failures are states, never throws. */
    async function refreshCapacity(provider,force=false,follow=false){
      if(!C.isProvider(provider))throw Error('INVALID_PROVIDER');
      if(provider==='telegram')return;
      const gen=generation[provider],a=await d.store.account(provider);
      if(!a || needsReconnect(a) || generation[provider]!==gen)return;
      const live=capacityReads.get(provider);
      if(live){if(follow)live.again=true;return live.promise;}
      const e=capacityCache.get(provider);
      if(!force && e && e.gen===gen && e.account===a.accountId && e.issuer===a.issuer && now()-e.at<CAPACITY_FRESH_MS)return;
      const rec={controller:new AbortController(),again:false};
      capacityReads.set(provider,rec);
      rec.promise=(async()=>{
        try{do{rec.again=false;await readCapacity(provider,a,gen,rec);}while(rec.again && capacityReads.get(provider)===rec && generation[provider]===gen);}
        finally{if(capacityReads.get(provider)===rec)capacityReads.delete(provider);}
      })();
      return rec.promise;
    }
    /** Advisory refresh from a trusted UI. Answers with the sanitized, cache-only status. */
    async function capacity(provider,force){
      if(force!==undefined && typeof force!=='boolean')throw Error('INVALID_REQUEST');
      await refreshCapacity(provider,force===true);
      return status();
    }
    /** A cloud upload was confirmed. Only a worker that already holds this account's good number follows it up, and only once per settle window per provider:
     *  an album costs one read, a fresh worker none. Nothing is subtracted locally and nothing here can fail or delay the save. */
    function uploaded(destination){
      if(!C.validDestination(destination))return;
      const p=destination.provider,e=capacityCache.get(p);
      if(!e || e.state!=='ok' || e.gen!==generation[p] || e.account!==destination.account || e.issuer!==destination.issuer || settling.has(p))return;
      settling.set(p,schedule(()=>{settling.delete(p);void refreshCapacity(p,true,true).catch(()=>{});},CAPACITY_SETTLE_MS));
    }
    async function backend(){
      const {saveBackend}=await chromeApi.storage.local.get({saveBackend:'local'});
      return BACKENDS.includes(saveBackend)?saveBackend:'local';
    }
    async function pinChannel(id,pinned){
      if(typeof id!=='string' || !C.CHANNEL.test(id) || typeof pinned!=='boolean')throw Error('CLOUD_CHANNEL_INVALID');
      const key=C.TELEGRAM_PINS_KEY;
      const write=pinWrites.then(async()=>{
        const storage=chromeApi.storage.local;
        const raw=(await storage.get(key))[key];
        let pins=C.telegramPins(raw);
        if(pinned && !pins.includes(id)){
          const account=await d.store.account('telegram');
          const available=account && telegramChannels(account);
          if(!available?.some(channel=>channel.id===id))throw Error('CLOUD_CHANNEL_INVALID');
          // At the limit, reclaim pins from a previous channel list before rejecting the request.
          if(pins.length===C.TELEGRAM_PINS_MAX) pins=pins.filter(pin=>available.some(channel=>channel.id===pin));
          if(pins.length===C.TELEGRAM_PINS_MAX)throw Error('CLOUD_CHANNEL_LIMIT');
          pins.push(id);
        }
        if(!pinned)pins=pins.filter(pin=>pin!==id);
        if(!Array.isArray(raw) || raw.length!==pins.length || pins.some((pin,i)=>raw[i]!==pin))await storage.set({[key]:pins});
        return pins;
      });
      pinWrites=write.catch(()=>{});
      return write;
    }
    async function status(){
      const providers=await Promise.all(C.PROVIDERS.map(stateOf));
      return {backend:await backend(),providers};
    }
    /** The refusal code of a provider that cannot take a save right now, or ''. */
    async function refusal(provider){
      const a=await d.store.account(provider);
      if(!a)return oauthAvailable(provider) || provider==='mega' || provider==='telegram'?'CLOUD_NOT_CONNECTED':'CLOUD_NOT_CONFIGURED';
      return needsReconnect(a)?'CLOUD_RECONNECT_REQUIRED':'';
    }
    async function select(next){
      if(!BACKENDS.includes(next))throw Error('INVALID_BACKEND');
      if(next!=='local'){const why=await refusal(next);if(why)throw Error(why);}
      await chromeApi.storage.local.set({saveBackend:next});
      changed();
    }
    /** The destination one save captures with its folder/name policy: null = this PC; a cloud object; or a refusal that is never turned into PC. */
    async function capture(capturedBackend){
      const choice=capturedBackend===undefined?await backend():capturedBackend;
      if(choice==='local')return null;
      if(choice==='telegram')return {kind:'refused',code:'CLOUD_UNSUPPORTED'};
      if(!C.isProvider(choice))return {kind:'refused',code:'CLOUD_NOT_CONNECTED'};
      const a=await d.store.account(choice);
      const why=!a?(oauthAvailable(choice) || choice==='mega' || choice==='telegram'?'CLOUD_NOT_CONNECTED':'CLOUD_NOT_CONFIGURED'):needsReconnect(a)?'CLOUD_RECONNECT_REQUIRED':'';
      if(why)return {kind:'refused',code:why};
      return {kind:'cloud',provider:choice,account:a.accountId,issuer:a.issuer,root:C.ROOT[choice]};
    }

    // ----- Google: native Chrome identity, or a separately configured browser OAuth window for forks without GAIA -----
    const removeCached=token=>token?bounded(()=>new Promise(resolve=>{try{const r=chromeApi.identity.removeCachedAuthToken({token},()=>resolve());if(r?.then)r.then(()=>resolve(),()=>resolve());}catch(_){resolve();}}),5000).catch(()=>{}):Promise.resolve();
    async function googleToken(interactive,attempt){
      guard(attempt);
      const r=await bounded(()=>chromeApi.identity.getAuthToken({interactive}),interactive?120000:15000,attempt?.signal);
      guard(attempt);
      const token=typeof r==='string'?r:r?.token;
      if(typeof token!=='string' || token.length<10 || token.length>4096)throw Error('CLOUD_CONNECT_FAILED');
      return {token,granted:Array.isArray(r?.grantedScopes)?r.grantedScopes:null};
    }
    async function connectGoogle(attempt){
      if(googleWebClient())return connectGoogleWeb(attempt);
      let granted;
      log('google.native','info');
      try{granted=await googleToken(true,attempt);}catch(e){throw flowError(e);}
      if(granted.granted && !granted.granted.includes(C.SCOPE.google_drive)){await removeCached(granted.token);throw Error('CLOUD_AUTH_FAILED');}
      let who;
      try{who=await root.MediaLatchCloudDrive.createDrive({http,signal:attempt.signal,account:'',token:async force=>{guard(attempt);if(force){await removeCached(granted.token);return (await googleToken(false,attempt)).token;}return granted.token;}}).identity();}
      catch(e){if(live(attempt))await removeCached(granted.token);throw e;}
      return {accountId:who.id,label:who.label,issuer:googleClient(),method:'oauth'};
    }
    async function connectGoogleWeb(attempt,pin){
      const clientId=googleWebClient(),redirect=chromeApi.identity.getRedirectURL('google');
      const state=b64url(crypto.getRandomValues(new Uint8Array(24)));
      const params={client_id:clientId,redirect_uri:redirect,response_type:'token',scope:C.SCOPE.google_drive,state,prompt:pin?'none':'select_account consent'};
      if(pin && typeof pin.label==='string' && /^[^\s@]{1,64}@[^\s@]{1,190}$/.test(pin.label))params.login_hint=pin.label;
      const url='https://accounts.google.com/o/oauth2/v2/auth?'+new URLSearchParams(params);
      log(pin?'google.renew':'google.window','info');
      let answered;
      try{answered=await bounded(()=>chromeApi.identity.launchWebAuthFlow({url,interactive:!pin,...(pin?{abortOnLoadForNonInteractive:false,timeoutMsForNonInteractive:RENEW_MS}:{})}),pin?RENEW_MS:FLOW_MS,attempt.signal);}
      catch(e){
        if(!pin)throw flowError(e);
        // Chrome reports an interactive login/consent page this way for a noninteractive flow; network/timeout errors remain retryable.
        throw Error(e.message==='CLOUD_CONNECT_CANCELLED'?e.message:/user did not approve|interaction required|not signed in|user is not signed/i.test(String(e.message))?'CLOUD_RECONNECT_REQUIRED':'CLOUD_UNAVAILABLE');
      }
      guard(attempt);
      let token,seconds;
      try{
        const u=new URL(answered),r=new URL(redirect),q=new URLSearchParams(u.hash.slice(1));
        const one=k=>q.getAll(k).length===1?q.get(k):null;
        if(u.origin!==r.origin || u.pathname!==r.pathname || u.username || u.password || u.search || one('state')!==state)throw Error();
        if(q.has('error')){
          const error=one('error');
          if(q.has('access_token'))throw Error();
          if(pin && ['login_required','interaction_required','consent_required','account_selection_required','access_denied'].includes(error))throw Error('CLOUD_RECONNECT_REQUIRED');
          if(pin && ['server_error','temporarily_unavailable'].includes(error))throw Error('CLOUD_UNAVAILABLE');
          throw Error(error==='access_denied'?'DENIED':'');
        }
        token=cleanToken('google_drive',one('access_token'));seconds=Number(one('expires_in'));
        if(one('token_type')?.toLowerCase()!=='bearer' || !Number.isFinite(seconds) || seconds<=0 || !one('scope')?.split(/\s+/).includes(C.SCOPE.google_drive))throw Error();
      }catch(e){throw Error(['CLOUD_RECONNECT_REQUIRED','CLOUD_UNAVAILABLE'].includes(e.message)?e.message:e.message==='DENIED'?'CLOUD_CONNECT_CANCELLED':'CLOUD_CONNECT_FAILED');}
      log('google.validate','info');
      const got=await tokenGoogle(token,clientId,attempt.signal);guard(attempt);
      if(pin && got.accountId!==pin.accountId)throw Error('CLOUD_ACCOUNT_CHANGED');
      return {...got,method:'oauth',authFlow:'web',expiresAt:Math.min(got.expiresAt,now()+Math.min(seconds*1000,MAX_LIFETIME))};
    }

    function stopRenewal(provider){
      const pending=renewing.get(provider);renewing.delete(provider);pending?.controller.abort();
      renewBackoff.delete(provider);
    }
    async function renewGoogle(a,force){
      const provider=a.provider,gen=generation[provider],same=r=>r?.generation===gen && r.account===a.accountId && r.issuer===a.issuer && r.token===a.token;
      if(connecting.has(provider))throw Error('CLOUD_BUSY');
      const active=renewing.get(provider);if(active)return active.promise;
      const backoff=renewBackoff.get(provider);if(same(backoff) && now()<backoff.until)throw Error('CLOUD_UNAVAILABLE');
      const controller=new AbortController(),attempt={provider,controller,signal:controller.signal,generation:gen,renew:true};
      renewing.set(provider,attempt);
      attempt.promise=(async()=>{
        try{
          // Decryption may have finished after another caller renewed. Reuse that current grant, never fail it as an account change.
          const current=await d.store.account(provider);guard(attempt);
          if(!current || current.accountId!==a.accountId || current.issuer!==a.issuer || current.connectedAt!==a.connectedAt)throw Error('CLOUD_ACCOUNT_CHANGED');
          if(current.reconnect===true)throw Error('CLOUD_RECONNECT_REQUIRED');
          if(!expired(current) && (!force || current.token!==a.token))return current.token;
          a=current;
          const got=await bounded(()=>connectGoogleWeb(attempt,a),RENEW_MS,attempt.signal);
          await exclusive(async()=>{
            guard(attempt);const current=await d.store.account(provider);guard(attempt);
            if(!current || current.accountId!==a.accountId || current.issuer!==a.issuer || current.token!==a.token || current.connectedAt!==a.connectedAt)throw Error('CLOUD_ACCOUNT_CHANGED');
            await d.store.setAccount({...current,token:got.token,expiresAt:got.expiresAt,label:got.label});
          });
          renewBackoff.delete(provider);
          log('google.renew','ok');changed();return got.token;
        }catch(e){
          const terminal=['CLOUD_RECONNECT_REQUIRED','CLOUD_ACCOUNT_CHANGED','CLOUD_AUTH_FAILED'].includes(e.message);
          if(live(attempt)){
            if(terminal)await markReconnect(a,gen);
            else renewBackoff.set(provider,{generation:gen,account:a.accountId,issuer:a.issuer,token:a.token,until:now()+RENEW_RETRY_MS});
          }
          const code=terminal?e.message:e.message==='CLOUD_CONNECT_CANCELLED'?'CLOUD_ACCOUNT_CHANGED':e.message==='STORAGE_FAILED'?'STORAGE_FAILED':'CLOUD_UNAVAILABLE';
          log('google.renew','failed',code);throw Error(code);
        }finally{controller.abort();if(renewing.get(provider)===attempt)renewing.delete(provider);}
      })();
      return attempt.promise;
    }

    // ----- Yandex: authorization code + PKCE S256 through launchWebAuthFlow (no client secret) -----
    // Email is optional for the account label; opts.info adds optional Disk information only after its explicit consent. The application folder stays required.
    // `opts.pin`: the account an explicit consent must come back as; a different Yandex account is refused, never swapped in.
    async function connectYandex(attempt,opts={}){
      const clientId=yandexClient(),redirect=chromeApi.identity.getRedirectURL('yandex');
      const state=b64url(crypto.getRandomValues(new Uint8Array(24))),verifier=b64url(crypto.getRandomValues(new Uint8Array(64)));
      const challenge=b64url(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(verifier))));
      const url='https://oauth.yandex.ru/authorize?'+new URLSearchParams({response_type:'code',client_id:clientId,redirect_uri:redirect,state,code_challenge:challenge,code_challenge_method:'S256',scope:C.SCOPE.yandex_disk,optional_scope:opts.info?C.INFO_SCOPE.yandex_disk+' login:email':'login:email',force_confirm:'yes'});
      guard(attempt);log('yandex.window','info');
      let answered;
      try{answered=await bounded(()=>chromeApi.identity.launchWebAuthFlow({url,interactive:true}),FLOW_MS,attempt.signal);}
      catch(e){throw flowError(e);}
      guard(attempt);
      // The callback must be exactly this extension's redirect, carry this flow's state once, and either a code or an error: anything else is foreign.
      let code;
      try{
        const u=new URL(answered),r=new URL(redirect);
        if(u.origin!==r.origin || u.pathname!==r.pathname || u.username || u.password)throw Error();
        const q=u.searchParams,all=k=>q.getAll(k);
        if(all('state').length!==1 || all('state')[0]!==state)throw Error();
        if(all('error').length)throw Error(all('error')[0]==='access_denied'?'DENIED':'');
        if(all('code').length!==1 || !/^[\x21-\x7e]{1,256}$/.test(all('code')[0]))throw Error();
        code=all('code')[0];
      }catch(e){throw Error(e.message==='DENIED'?'CLOUD_CONNECT_CANCELLED':'CLOUD_CONNECT_FAILED');}
      const res=await http.call({url:'https://oauth.yandex.ru/token',method:'POST',api:'yandex_oauth',retry:false,signal:attempt.signal,headers:{'Content-Type':'application/x-www-form-urlencoded'},
        body:new URLSearchParams({grant_type:'authorization_code',code,client_id:clientId,code_verifier:verifier}).toString()});
      const b=res.body;
      if(res.status!==200 || !b || String(b.token_type).toLowerCase()!=='bearer' || typeof b.access_token!=='string' || b.access_token.length<10 || b.access_token.length>4096 || !Number.isFinite(b.expires_in) || b.expires_in<=0)throw Error('CLOUD_CONNECT_FAILED');
      // The grant is narrower than requested only when a scope is reported; the application folder must still be in it.
      if(typeof b.scope==='string' && b.scope && !b.scope.split(/\s+/).includes(C.SCOPE.yandex_disk))throw Error('CLOUD_AUTH_FAILED');
      const token=b.access_token;
      const who=await root.MediaLatchCloudYandex.createYandex({http,signal:attempt.signal,account:'',clientId,token:async()=>token}).identity();
      if(opts.pin && opts.pin.accountId!==who.id)throw Error('CLOUD_ACCOUNT_CHANGED');
      // Declining the optional right is not a failure: the connection is exactly the base one and the capacity read simply stays denied.
      return {accountId:who.id,label:who.label,issuer:clientId,token,method:'oauth',expiresAt:now()+Math.min(b.expires_in*1000,MAX_LIFETIME),...(opts.info?{infoConsent:true}:{})};
    }

    // ----- Advanced: a pasted access token, validated with the vendor's own calls before anything is stored -----
    /** The bounded credential text, or a catalogue refusal. An API key is not a user credential and is named as such. */
    function cleanToken(provider,raw){
      if(typeof raw!=='string' || raw.length>4096)throw Error('CLOUD_TOKEN_INVALID');
      const token=raw.trim();
      if(provider==='google_drive' && GOOGLE_API_KEY.test(token))throw Error('CLOUD_TOKEN_API_KEY');
      if(!TOKEN_CHARS.test(token))throw Error('CLOUD_TOKEN_INVALID');
      return token;
    }
    // A provider that refuses the credential is "not accepted", never "reconnect": there was no connection to renew.
    const refused=e=>e.message==='CLOUD_RECONNECT_REQUIRED'?Error('CLOUD_AUTH_FAILED'):e;
    async function tokenGoogle(token,expectedClient,signal){
      try{
        // Google's access-token inspection: POST, the credential in Authorization, no query and no body (never a URL).
        const res=await http.call({url:'https://oauth2.googleapis.com/tokeninfo',method:'POST',api:'google_tokeninfo',retry:false,signal,auth:{scheme:'Bearer',token:async()=>token},headers:{'Content-Type':'application/x-www-form-urlencoded;charset=UTF-8'}});
        const b=res.body,seconds=Number(b?.expires_in);
        if(res.status===400 || res.status===401)throw Error('CLOUD_AUTH_FAILED');
        if(res.status!==200 || !b)throw Error(res.status===200?'CLOUD_PROTOCOL':'CLOUD_UNAVAILABLE');
        const scopes=typeof b.scope==='string'?b.scope.split(/\s+/):[];
        if(typeof b.aud!=='string' || !GOOGLE_CLIENT.test(b.aud) || !Number.isFinite(seconds) || seconds<=0)throw Error('CLOUD_AUTH_FAILED');
        if(expectedClient && (b.aud!==expectedClient || (b.azp!==undefined && b.azp!==expectedClient)))throw Error('CLOUD_AUTH_FAILED');
        // drive.file is the minimum that can create files; the broader Drive scope also can. Anything else cannot upload.
        if(!scopes.includes(C.SCOPE.google_drive) && !scopes.includes('https://www.googleapis.com/auth/drive'))throw Error('CLOUD_AUTH_FAILED');
        const who=await root.MediaLatchCloudDrive.createDrive({http,signal,account:'',token:async()=>token}).identity();
        return {accountId:who.id,label:who.label,issuer:b.aud,token,method:'token',expiresAt:now()+Math.min(seconds*1000,MAX_LIFETIME)};
      }catch(e){throw refused(e);}
    }
    async function tokenYandex(token,signal){
      try{
        const y=root.MediaLatchCloudYandex.createYandex({http,signal,account:'',clientId:'',token:async()=>token});
        const who=await y.identity();
        // /info exposes neither the granted Disk scopes nor the token lifetime: this read-only check shows the Disk API accepts the token; upload access is proven by a real save.
        await y.probe();
        return {accountId:who.id,label:who.label,issuer:who.clientId,token,method:'token'};
      }catch(e){throw refused(e);}
    }

    async function telegramLogout(record){
      if(record?.method!=='session')return 'not-needed';
      if(!record.token)return 'unconfirmed';
      try{
        const confirmed=await bounded(()=>d.telegram('logout',{token:record.token,account:record.accountId}),TELEGRAM_LOGOUT_MS);
        return confirmed===true?'confirmed':'unconfirmed';
      }catch(_){return 'unconfirmed';}
    }
    async function establish(provider,flow){
      stopRenewal(provider);
      const controller=new AbortController(),attempt={provider,controller,signal:controller.signal,generation:generation[provider]};
      let got,installed=false,oldTelegram;
      connecting.set(provider,attempt);changed();log(provider+'.connect','info');
      try{
        got=await bounded(()=>flow(attempt),FLOW_MS,attempt.signal);
        // A disconnect that arrived while the account window or validation was open cancels this connection. A failed or cancelled attempt never reaches this point,
        // so the previous account, credential and destination stay exactly as they were.
        await exclusive(async()=>{
          guard(attempt);
          const previous=await d.store.account(provider);
          guard(attempt);
          const record={provider,accountId:got.accountId,issuer:got.issuer,method:got.method,label:got.label,connectedAt:now(),...(got.authFlow?{authFlow:got.authFlow}:{}),...(got.infoConsent?{infoConsent:true}:{}),...(got.token?{token:got.token}:{}),...(got.expiresAt?{expiresAt:got.expiresAt}:{})};
          if(provider==='telegram'){
            const same=previous?.accountId===got.accountId && previous.issuer===got.issuer;
            if(got.method==='session'){
              record.channels=got.channels;
              record.channel=same && got.channels.some(c=>c.id===previous.channel)?previous.channel:'';
              record.channelsAt=now();
            }else{
              const next=same?telegramChannels(previous).filter(c=>c.id!==got.channel.id):[];
              if(next.length>=root.MediaLatchCloudTelegram.MAX_CHANNELS)throw Error('CLOUD_CHANNEL_LIMIT');
              record.channels=[...next,got.channel];record.channel=got.channel.id;
            }
            record.delivery=same && previous.delivery==='media'?'media':'document';
            telegramRetryAt=0;
          }
          try{await d.store.setAccount(record);}catch(_){throw Error('STORAGE_FAILED');}
          installed=true;
          if(provider==='telegram' && previous?.method==='session' && previous.token!==record.token)oldTelegram=previous;
          generation[provider]++;if(provider==='google_drive')verifiedGoogle=null;
          purgeCapacity(provider);
          if(connecting.get(provider)===attempt)connecting.delete(provider);
          if(previous && (previous.accountId!==got.accountId || previous.issuer!==got.issuer))await d.store.dropFolders(C.cachePrefix(provider,previous.issuer,previous.accountId)).catch(()=>{});
        });
        log(provider+'.connect','ok');
      }catch(e){log(provider+'.connect','failed',C.code(e,'CLOUD_CONNECT_FAILED'));throw e;}
      finally{
        controller.abort();if(connecting.get(provider)===attempt)connecting.delete(provider);changed();
        if(provider==='telegram' && !installed)await telegramLogout(got);
      }
      if(provider==='telegram')return {local:'replaced',remote:await telegramLogout(oldTelegram)};
    }
    async function cancel(provider){
      if(!C.isProvider(provider))throw Error('INVALID_PROVIDER');
      await exclusive(()=>{const a=connecting.get(provider),r=renewing.get(provider);if(!a && !r)return;generation[provider]++;purgeCapacity(provider);stopRenewal(provider);connecting.delete(provider);a?.controller.abort();changed();});
    }
    /** `info` is absent (the normal sign-in with optional email) or exactly `true` (the explicit Yandex storage-information consent, from a click only); anything else, or `true` for another provider, is refused.
     *  The explicit consent keeps the connected account (another account is refused). Its choice is remembered privately in the account record, so a later user-triggered
     *  reconnect asks again; a pasted token or a base sign-in without a record of it never asks for the extra right. */
    async function connect(provider,info){
      if(!C.isProvider(provider))throw Error('INVALID_PROVIDER');
      if(info!==undefined && (info!==true || provider!=='yandex_disk'))throw Error('INVALID_REQUEST');
      if(!oauthAvailable(provider))throw Error('CLOUD_NOT_CONFIGURED');
      if(connecting.has(provider))throw Error('CLOUD_BUSY');
      if(provider==='google_drive')return establish(provider,connectGoogle);
      await establish(provider,async attempt=>{
        const previous=await d.store.account(provider);guard(attempt);
        return connectYandex(attempt,{info:info===true || previous?.infoConsent===true,pin:info===true?previous:null});
      });
    }
    /** `raw` is a credential: it is validated, stored privately and never returned, logged or placed in an error. */
    async function connectToken(provider,raw){
      if(!C.isProvider(provider))throw Error('INVALID_PROVIDER');
      if(provider==='mega' || provider==='telegram')throw Error('INVALID_REQUEST');
      const token=cleanToken(provider,raw);
      if(connecting.has(provider))throw Error('CLOUD_BUSY');
      await establish(provider,a=>provider==='google_drive'?tokenGoogle(token,undefined,a.signal):tokenYandex(token,a.signal));
    }
    async function connectMega(credentials){
      if(!credentials || typeof credentials!=='object' || typeof credentials.email!=='string' || !/^[^\s@]{1,64}@[^\s@]{1,190}$/.test(credentials.email) ||
        typeof credentials.password!=='string' || !credentials.password.length || credentials.password.length>1024 || credentials.code!==undefined && (typeof credentials.code!=='string' || credentials.code && !/^[0-9]{6}$/.test(credentials.code)))throw Error('CLOUD_LOGIN_INVALID');
      if(connecting.has('mega'))throw Error('CLOUD_BUSY');
      await establish('mega',async a=>{
        const got=await d.mega('login',{email:credentials.email,password:credentials.password,code:credentials.code || ''},{signal:a.signal});
        if(!got || !C.ACCOUNT.test(got.accountId) || got.issuer!=='megajs:1' || got.method!=='session' || typeof got.token!=='string' || got.token.length>4096 || typeof got.label!=='string' || got.label.length>254)throw Error('CLOUD_AUTH_FAILED');
        return got;
      });
    }
    async function connectTelegram(raw,channel){
      const destination=root.MediaLatchCloudTelegram.parseChannelInput(channel);
      if(connecting.has('telegram'))throw Error('CLOUD_BUSY');
      return establish('telegram',async a=>{
        const previous=await d.store.account('telegram');guard(a);
        const value=raw===undefined || raw===''?previous?.method==='token'?previous.token:undefined:raw;
        const token=root.MediaLatchCloudTelegram.cleanToken(value);
        const client=root.MediaLatchCloudTelegram.createTelegram({http,fetch:d.fetch,token:async()=>token,signal:a.signal});
        const who=await client.identity();
        if(destination.toLowerCase()===who.label.toLowerCase())throw Error('CLOUD_CHANNEL_IS_BOT');
        const target=await client.channel(destination,who.id);
        return {accountId:who.id,label:who.label,issuer:'botapi:'+who.id,method:'token',token,channel:target};
      });
    }
    async function connectTelegramAccount(credentials={}){
      if(!validTelegramApp(credentials))throw Error('CLOUD_TELEGRAM_API_INVALID');
      const {apiId,apiHash,phone}=credentials;
      if(phone!==undefined && (typeof phone!=='string' || !/^\+[1-9][0-9]{6,14}$/.test(phone)))throw Error('CLOUD_TELEGRAM_PHONE_INVALID');
      if(connecting.has('telegram'))throw Error('CLOUD_BUSY');
      return establish('telegram',async a=>{
        a.telegramId=crypto.randomUUID();
        a.telegramByPhone=phone!==undefined;
        const got=await d.telegram(a.telegramByPhone?'login-phone':'login',{id:a.telegramId,apiId,apiHash,...(a.telegramByPhone?{phone}:{})},{signal:a.signal});
        if(!got || typeof got.id!=='string' || !/^[1-9][0-9]{0,18}$/.test(got.id) || typeof got.token!=='string' || got.token.length<10 || got.token.length>4096 || typeof got.label!=='string' || !Array.isArray(got.channels))throw Error('CLOUD_AUTH_FAILED');
        return {accountId:got.id,issuer:'mtproto:'+apiId,method:'session',label:got.label.slice(0,128),token:got.token,channels:telegramChannels({method:'session',channels:got.channels})};
      });
    }
    async function telegramLoginStatus(){
      const attempt=connecting.get('telegram');
      if(!attempt?.telegramId)return {stage:'waiting'};
      const state=await d.telegram('status',{id:attempt.telegramId});
      if(!live(attempt))return {stage:'waiting'};
      if(!attempt.telegramByPhone && state?.stage==='qr' && typeof state.qr==='string' && state.qr.length<=100000 && /^data:image\/gif;base64,[A-Za-z0-9+/]+={0,2}$/.test(state.qr) && Number.isSafeInteger(state.expiresAt))return {stage:'qr',qr:state.qr,expiresAt:state.expiresAt};
      if(attempt.telegramByPhone && ['code','invalid_code','resending'].includes(state?.stage) && ['app','sms','email','call','sms_text'].includes(state.delivery)){
        return {stage:state.stage,delivery:state.delivery,...(Number.isSafeInteger(state.resendAt)?{resendAt:state.resendAt}:{})};
      }
      return {stage:['password','invalid_password','finishing'].includes(state?.stage)?state.stage:'waiting'};
    }
    async function telegramLoginCode(code){
      const attempt=connecting.get('telegram');
      if(!attempt?.telegramByPhone || typeof code!=='string' || !code.trim() || code.length>128 || /[\u0000-\u001f\u007f]/.test(code))throw Error('CLOUD_LOGIN_INVALID');
      await d.telegram('code',{id:attempt.telegramId,code:code.trim()});
    }
    async function telegramLoginResend(){
      const attempt=connecting.get('telegram');
      if(!attempt?.telegramByPhone || !attempt.telegramId || !live(attempt))throw Error('CLOUD_LOGIN_INVALID');
      await d.telegram('resend',{id:attempt.telegramId});
    }
    async function telegramLoginPassword(password){
      const id=connecting.get('telegram')?.telegramId;
      if(!id || typeof password!=='string' || !password || password.length>1024)throw Error('CLOUD_LOGIN_INVALID');
      await d.telegram('password',{id,password});
    }
    async function selectChannel(id){
      await exclusive(async()=>{
        if(connecting.has('telegram'))throw Error('CLOUD_BUSY');
        const a=await d.store.account('telegram');
        if(!a || needsReconnect(a))throw Error('CLOUD_NOT_CONNECTED');
        if(typeof id!=='string' || !telegramChannels(a).some(c=>c.id===id))throw Error('CLOUD_CHANNEL_INVALID');
        await d.store.setAccount({...a,channel:id});
      });changed();
    }
    /** Channel identity is advisory: refresh only on an owning UI request, never while sending or reading cached status. */
    function refreshTelegramChannels(force=false){
      if(typeof force!=='boolean')return Promise.reject(Error('INVALID_REQUEST'));
      if(telegramRead)return telegramRead.promise;
      if(!force && now()<telegramRetryAt)return Promise.resolve();
      const rec={controller:new AbortController(),promise:null};telegramRead=rec;
      rec.promise=(async()=>{
        const gen=generation.telegram,a=await d.store.account('telegram');
        if(!a || needsReconnect(a) || connecting.has('telegram') || rec.controller.signal.aborted || generation.telegram!==gen)return;
        const currentMatches=current=>!rec.controller.signal.aborted && generation.telegram===gen && current && current.accountId===a.accountId && current.issuer===a.issuer && current.connectedAt===a.connectedAt && current.token===a.token && !needsReconnect(current);
        if(a.method==='session'){
          if(!force && Number.isSafeInteger(a.channelsAt) && now()-a.channelsAt<CHANNEL_FRESH_MS)return;
          telegramRetryAt=now()+CHANNEL_RETRY_MS;
          let got;
          try{got=await d.telegram('channels',{token:a.token,account:a.accountId},{signal:rec.controller.signal});}
          catch(e){if(e.message==='CLOUD_RECONNECT_REQUIRED')await markReconnect(a,gen);throw e;}
          if(got?.id!==a.accountId || !Array.isArray(got.channels))throw Error('CLOUD_PROTOCOL');
          const channels=telegramChannels({...a,channels:got.channels});
          await exclusive(async()=>{
            const current=await d.store.account('telegram');
            if(!currentMatches(current))return;
            await d.store.setAccount({...current,channels,channelsAt:now(),channel:channels.some(c=>c.id===current.channel)?current.channel:''});
            changed();
          });
          return;
        }
        const targets=telegramChannels(a).filter(c=>{const raw=a.channels.find(r=>r.id===c.id);return force || !Number.isSafeInteger(raw.avatarAt) || raw.avatarAt>now() || now()-raw.avatarAt>=CHANNEL_FRESH_MS;});
        if(!targets.length)return;
        telegramRetryAt=now()+CHANNEL_RETRY_MS;
        const client=root.MediaLatchCloudTelegram.createTelegram({http,fetch:d.fetch,token:()=>token('telegram',a.accountId,a.issuer),signal:rec.controller.signal}),updates=new Map();
        let cursor=0;const timer=schedule(()=>rec.controller.abort(),30000);
        try{
          await Promise.all([0,1].map(async()=>{while(cursor<targets.length && !rec.controller.signal.aborted){const c=targets[cursor++];let got;
            try{got=await client.channel(c.id,a.accountId,true);}catch(_){}
            if(rec.controller.signal.aborted)return;
            updates.set(c.id,{...c,...got,avatarAt:now()-(got && Object.hasOwn(got,'avatar')?0:CHANNEL_FRESH_MS-CHANNEL_RETRY_MS)});
          }}));
          await exclusive(async()=>{
            const current=await d.store.account('telegram');
            if(!currentMatches(current))return;
            if(updates.size){await d.store.setAccount({...current,channels:current.channels.map(c=>updates.get(c.id) || c)});changed();}
          });
        }finally{unschedule(timer);}
      })().finally(()=>{rec.controller.abort();if(telegramRead===rec)telegramRead=null;});
      return rec.promise;
    }
    async function postingTarget(channel,delivery){
      const a=await d.store.account('telegram');
      if(!a || needsReconnect(a))throw Error('CLOUD_NOT_CONNECTED');
      if(!telegramChannels(a).some(c=>c.id===channel) || !['document','media'].includes(delivery))throw Error('CLOUD_CHANNEL_INVALID');
      return {kind:'cloud',provider:'telegram',account:a.accountId,issuer:a.issuer,root:channel,delivery};
    }
    async function telegramReadChannel(target,operation,options={}){
      if(target.provider!=='telegram' || !target.issuer.startsWith('mtproto:'))throw Error('CLOUD_UNSUPPORTED');
      const started=generation.telegram;
      const a=await d.store.account('telegram');
      if(!a || a.accountId!==target.account || a.issuer!==target.issuer || a.method!=='session' || generation.telegram!==started)throw Error('CLOUD_ACCOUNT_CHANGED');
      if(!telegramChannels(a).some(c=>c.id===target.root))throw Error('CLOUD_CHANNEL_INVALID');
      const session=await token('telegram',target.account,target.issuer,false);
      if(generation.telegram!==started)throw Error('CLOUD_ACCOUNT_CHANGED');
      const result=await d.telegram(operation,{...options,token:session,account:target.account,channel:target.root});
      const current=await d.store.account('telegram');
      if(generation.telegram!==started || !current || current.accountId!==target.account || current.issuer!==target.issuer || current.connectedAt!==a.connectedAt || current.token!==session || needsReconnect(current) || !telegramChannels(current).some(c=>c.id===target.root))throw Error('CLOUD_ACCOUNT_CHANGED');
      return result;
    }
    async function telegramQueue(target){
      const result=await telegramReadChannel(target,'scheduled');
      if(!Array.isArray(result))throw Error('CLOUD_PROTOCOL');
      return result;
    }
    async function telegramHistory(target,scheduled,offset,coverIds){
      const started=generation.telegram;
      const key=JSON.stringify([target.account,target.issuer,target.root]);
      const cached=publicationPeers.get(key);
      const peerHash=cached?.gen===started && cached.until>now()?cached.hash:undefined;
      let result;
      try{result=await telegramReadChannel(target,'history',{scheduled,offset,peerHash,coverIds});}
      catch(error){if(publicationPeers.get(key)===cached)publicationPeers.delete(key);throw error;}
      if(!Array.isArray(result?.items))throw Error('CLOUD_PROTOCOL');
      if(generation.telegram!==started)throw Error('CLOUD_ACCOUNT_CHANGED');
      publicationPeers.delete(key);
      if(typeof result.peerHash==='string' && TELEGRAM_PEER_HASH.test(result.peerHash)){
        publicationPeers.set(key,{gen:started,hash:result.peerHash,until:now()+PUBLICATION_PEER_TTL_MS});
        if(publicationPeers.size>64)publicationPeers.delete(publicationPeers.keys().next().value);
      }
      return {items:result.items,next:result.next};
    }
    async function selectTelegramDelivery(delivery){
      if(!['document','media'].includes(delivery))throw Error('INVALID_REQUEST');
      await exclusive(async()=>{
        if(connecting.has('telegram'))throw Error('CLOUD_BUSY');
        const a=await d.store.account('telegram');
        if(!a || needsReconnect(a))throw Error('CLOUD_NOT_CONNECTED');
        await d.store.setAccount({...a,delivery});
      });changed();
    }
    async function disconnect(provider){
      if(!C.isProvider(provider))throw Error('INVALID_PROVIDER');
      await cancel(provider);
      const a=await exclusive(async()=>{
        generation[provider]++;purgeCapacity(provider);
        try{const old=await d.store.account(provider);await d.store.dropAccount(provider);return old;}
        catch(error){if(provider==='telegram')throw Error('CLOUD_TELEGRAM_DISCONNECT_FAILED');throw error;}
      });
      const stopped=generation[provider];if(provider==='google_drive')verifiedGoogle=null;
      try{await d.revokeUploads?.(provider);}catch(_){}
      if(a){
        await d.store.dropFolders(C.cachePrefix(provider,a.issuer,a.accountId)).catch(()=>{});
        if(provider==='mega' && a.token)await d.mega('logout',{session:a.token,account:a.accountId},{}).catch(()=>{});
        // Only the sign-in this extension itself obtained is revoked; a token the user supplied belongs to them and is merely forgotten here.
        if(provider==='google_drive' && a.method!=='token'){
          try{
            const stillDisconnected=async()=>!(await d.store.account(provider)) && generation[provider]===stopped;
            const token=a.authFlow==='web'?a.token:(await googleToken(false)).token;
            let who;
            try{who=await root.MediaLatchCloudDrive.createDrive({http,token:async()=>token}).identity();}
            catch(e){
              if(e.message==='CLOUD_RECONNECT_REQUIRED' && a.authFlow!=='web' && await stillDisconnected())await removeCached(token);
              throw e;
            }
            if(who.id===a.accountId && await stillDisconnected()){
              if(a.authFlow!=='web'){
                await removeCached(token);
                if(!await stillDisconnected())return changed();
              }
              await d.fetch('https://oauth2.googleapis.com/revoke',{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams({token}).toString(),credentials:'omit',redirect:'error',signal:AbortSignal.timeout(15000)}).catch(()=>{});
            }
          }catch(_){}
        }
      }
      const result=provider==='telegram'?{local:'cleared',remote:await telegramLogout(a)}:undefined;
      changed();
      return result;
    }
    /** The token the offscreen uploader may use: only for the exact account and issuing application the operation pinned, only while still connected. */
    async function token(provider,account,issuer,force){
      if(!C.isProvider(provider) || typeof account!=='string' || typeof issuer!=='string')throw Error('CLOUD_NOT_CONNECTED');
      const started=generation[provider];
      const a=await d.store.account(provider);
      if(generation[provider]!==started)throw Error('CLOUD_ACCOUNT_CHANGED');
      if(!a)throw Error('CLOUD_NOT_CONNECTED');
      if(a.accountId!==account || a.issuer!==issuer)throw Error('CLOUD_ACCOUNT_CHANGED');
      if(needsReconnect(a)){await markReconnect(a,started);throw Error('CLOUD_RECONNECT_REQUIRED');}
      if(renewable(a) && (expired(a) || force))return renewGoogle(a,force);
      // A pasted token or Yandex grant cannot be silently upgraded to a different authorization flow.
      if(a.token && force){await markReconnect(a,started);throw Error('CLOUD_RECONNECT_REQUIRED');}
      if(a.token)return a.token;
      if(provider!=='google_drive' || a.issuer!==googleClient() || !chromeApi.identity?.getAuthToken){await markReconnect(a,started);throw Error('CLOUD_RECONNECT_REQUIRED');}
      try{
        const pin=async granted=>{
          if(granted.granted && !granted.granted.includes(C.SCOPE.google_drive))throw Error('CLOUD_AUTH_FAILED');
          if(verifiedGoogle?.token!==granted.token || verifiedGoogle.account!==account || verifiedGoogle.issuer!==issuer){
            const who=await root.MediaLatchCloudDrive.createDrive({http,token:async()=>granted.token}).identity();
            if(who.id!==account)throw Error('CLOUD_ACCOUNT_CHANGED');
            verifiedGoogle={token:granted.token,account,issuer};
          }
          const current=await d.store.account(provider);
          if(generation[provider]!==started || !current || current.accountId!==account || current.issuer!==issuer)throw Error('CLOUD_ACCOUNT_CHANGED');
          return granted.token;
        };
        let granted=await googleToken(false);await pin(granted);
        if(force){await removeCached(granted.token);verifiedGoogle=null;granted=await googleToken(false);}
        return await pin(granted);
      }catch(e){await markReconnect(a,started);throw Error(e.message==='CLOUD_ACCOUNT_CHANGED'?'CLOUD_ACCOUNT_CHANGED':'CLOUD_RECONNECT_REQUIRED');}
    }
    async function markReconnect(a,started=generation[a.provider]){
      if(a.reconnect===true)return;
      await exclusive(async()=>{const current=await d.store.account(a.provider);if(generation[a.provider]===started && current && current.accountId===a.accountId && current.issuer===a.issuer && current.token===a.token && current.connectedAt===a.connectedAt && current.reconnect!==true)await d.store.setAccount({...current,reconnect:true});});
      changed();
    }
    return {oauthAvailable,status,select,capture,postingTarget,telegramQueue,telegramHistory,connect,connectToken,connectMega,connectTelegram,connectTelegramAccount,telegramLoginStatus,telegramLoginCode,telegramLoginResend,telegramLoginPassword,selectChannel,selectTelegramDelivery,refreshTelegramChannels,pinChannel,cancel,disconnect,token,refusal,backend,capacity,uploaded};
  }
  root.MediaLatchCloudAccounts={create,BACKENDS,CAPACITY_FRESH_MS};
})(globalThis);
