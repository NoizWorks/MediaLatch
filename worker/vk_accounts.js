// Worker-only OAuth and API queue. No token is returned to an editor or an offscreen document.
(function(root){
  const DEFAULT_IMPLICIT_CLIENT='7556576',REPLACED_CLIENTS=new Set(['6121396','5776857','7799655','7793118']);
  const MAX_POSTPONED_PAGES=10;
  function create({vault,session,identity,windows,tabs,alarms,fetch,storeIdentityMatches=true,changed=()=>{},now=Date.now,sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms))}){
    const VK=root.MediaLatchVK,api=VK.api({fetch,now,sleep}),PENDING='vkOAuthPendingV1';
    async function request(...args){
      try{return await api(...args);}
      catch(e){
        if(e?.message==='VK_API_ERROR')root.dbg?.('vk','api','failed','VK_API_ERROR',{apiCode:e.vkErrorCode,action:e.vkMethod});
        throw e;
      }
    }
    let mutation=Promise.resolve(),connectionMutation=Promise.resolve(),pendingMutation=Promise.resolve(),refreshing,connecting=false,finishing=null,generation=0,lastError='';
    const busy=()=>connecting||finishing!==null;
    const pendingLock=fn=>{const p=pendingMutation.then(fn);pendingMutation=p.catch(()=>{});return p;};
    const lock=fn=>{const p=mutation.then(fn);mutation=p.catch(()=>{});return p;};
    const connectionLock=fn=>{const p=connectionMutation.then(fn);connectionMutation=p.catch(()=>{});return p;};
    const token=value=>typeof value==='string'&&/^[A-Za-z0-9._~-]{10,4096}$/.test(value);
    const random=()=>Array.from(crypto.getRandomValues(new Uint8Array(32)),b=>b.toString(16).padStart(2,'0')).join('');
    const safeError=e=>/^VK_[A-Z_]+$|^STORAGE_[A-Z_]+$/.test(e?.message)?e.message:'VK_AUTH';
    const expires=n=>Number.isSafeInteger(n)&&n>=0&&n<=366*86400?n?now()+n*1000:0:NaN;
    const appId=id=>typeof id==='string'&&/^[1-9][0-9]{0,14}$/.test(id);
    function implicitUrl(clientId,state){
      const url=new URL('https://oauth.vk.ru/authorize');
      url.search=new URLSearchParams({client_id:clientId,display:'page',redirect_uri:'https://oauth.vk.ru/blank.html',scope:'wall,photos,video,docs,groups,offline',response_type:'token',v:VK.VERSION,state});
      return url.href;
    }
    function callback(value){
      try{
        const url=new URL(value);
        if(['https://oauth.vk.ru','https://oauth.vk.com'].includes(url.origin)&&url.pathname==='/blank.html'&&!url.username&&!url.password)return new URLSearchParams(url.hash.slice(1));
      }catch{}
      return null;
    }
    const matches=(q,state)=>q.getAll('state').length===1&&q.get('state')===state;
    function implicitCredentials(q,state){
      if(!matches(q,state)||q.has('error')||!/^\d+$/.test(q.get('expires_in')||''))throw VK.fail('VK_AUTH');
      const accessToken=q.get('access_token'),userId=q.get('user_id'),expiresAt=expires(Number(q.get('expires_in')));
      if(!token(accessToken)||!Number.isFinite(expiresAt))throw VK.fail('VK_AUTH');
      return {accessToken,userId,expiresAt};
    }
    async function destinations(accessToken){
      const users=await request('users.get',{},accessToken),user=users?.[0];
      if(!user||!Number.isSafeInteger(user.id)||user.id<=0)throw VK.fail('VK_AUTH');
      const label=[user.first_name,user.last_name].filter(x=>typeof x==='string').join(' ').slice(0,128)||'VK',channels=[];
      for(let offset=0;offset<20000;offset+=1000){
        const groups=await request('groups.get',{extended:1,filter:'admin,editor',fields:'photo_100,screen_name,can_post',count:1000,offset},accessToken);
        if(!Array.isArray(groups?.items)||!Number.isSafeInteger(groups.count))throw VK.fail('VK_PROTOCOL');
        for(const group of groups.items)if(Number.isSafeInteger(group.id)&&group.id>0&&group.can_post===1&&typeof group.name==='string')channels.push({id:'vk:-'+group.id,platform:'vk',label:group.name.slice(0,128),username:typeof group.screen_name==='string'?group.screen_name:'club'+group.id,photo:VK.photoUrl(group.photo_100)});
        if(offset+groups.items.length>=groups.count||!groups.items.length)break;
      }
      return {userId:String(user.id),label,channels};
    }
    const community=id=>typeof id==='string'&&/^vk:-[1-9][0-9]{0,14}$/.test(id);
    const channels=a=>Array.isArray(a?.channels)?a.channels.filter(c=>community(c?.id)):[];
    const pins=a=>Array.isArray(a?.pins)?[...new Set(a.pins.filter(community))].slice(0,20):[];
    async function status(){
      if(!storeIdentityMatches)return {state:'disconnected',label:'',channels:[],pins:[],error:'VK_AUTH',redirectUri:''};
      const redirectUri=identity?.getRedirectURL?.('vk') || '';
      try{const a=await vault.get(),pending=(await session.get(PENDING))[PENDING];return {state:busy()||pending?'connecting':a?'connected':'disconnected',label:a?.label || '',channels:channels(a),pins:pins(a),connectionId:a?.connectionId||a?.issuer,error:lastError,redirectUri};}
      catch(e){return {state:'disconnected',label:'',channels:[],pins:[],error:safeError(e),redirectUri};}
    }
    async function exchange(params,state){
      const data=await VK.json(fetch,'https://id.vk.ru/oauth2/auth',{method:'POST',body:new URLSearchParams({...params,state})});
      if(data?.error||data?.state!==state||!token(data?.access_token)||!token(data?.refresh_token)||!Number.isFinite(expires(data.expires_in)))throw VK.fail('VK_AUTH');
      return data;
    }
    async function install(credentials,ticket,reconnect){
      if(!token(credentials.accessToken))throw VK.fail('VK_AUTH');
      const profile=await destinations(credentials.accessToken);
      if(credentials.userId&&String(credentials.userId)!==profile.userId)throw VK.fail('VK_AUTH');
      return connectionLock(()=>lock(async()=>{
        if(ticket!==generation)throw VK.fail('VK_CANCELLED');
        const current=await vault.get();if(ticket!==generation)throw VK.fail('VK_CANCELLED');
        if(reconnect&&(current?.issuer!==reconnect.issuer||profile.userId!==reconnect.account))throw VK.fail('VK_ACCOUNT_CHANGED');
        if(reconnect&&!profile.channels.some(c=>c.id===reconnect.channel))throw VK.fail('VK_DESTINATION');
        await vault.set({...credentials,...profile,pins:current?.userId===profile.userId?pins(current):[],issuer:reconnect?.issuer||'vk:'+crypto.randomUUID(),...reconnect?{connectionId:reconnect.connectionId}:{}});
        lastError='';changed();
      }));
    }
    async function clearPending(close=true,expected){
      const p=(await session.get(PENDING))[PENDING];if(expected&&p?.state!==expected.state)return false;
      await session.remove(PENDING);await alarms?.clear('medialatch-vk-oauth').catch(()=>{});
      if(close&&Number.isSafeInteger(p?.windowId))await windows.remove(p.windowId).catch(()=>{});return true;
    }
    async function connect({flow,clientId,accessToken,reconnect}){
      if(!storeIdentityMatches)throw VK.fail('VK_AUTH');
      if(busy()||(await session.get(PENDING))[PENDING]||busy())throw VK.fail('VK_BUSY');
      const ticket=++generation;connecting=true;lastError='';changed();
      try{
        if(accessToken!==undefined){await install({accessToken,flow:'manual',expiresAt:0},ticket);return;}
        if(!appId(clientId)||!['pkce','implicit'].includes(flow))throw VK.fail('VK_APP_ID');
        const state=random();
        if(flow==='implicit'){
          // Open blank first: persist the owned window/tab before navigation can finish OAuth.
          const win=await windows.create({url:'about:blank',type:'popup',width:760,height:760});
          const tabId=win?.tabs?.[0]?.id;if(!Number.isSafeInteger(tabId)){await windows.remove(win.id).catch(()=>{});throw VK.fail('VK_AUTH');}
          const pending={state,clientId,windowId:win.id,tabId,expires:now()+600000,ticket,reconnect};
          try{await pendingLock(async()=>{
            if(ticket!==generation)throw VK.fail('VK_CANCELLED');
            await session.set({[PENDING]:pending});
            if(ticket!==generation)throw VK.fail('VK_CANCELLED');
            await alarms?.create('medialatch-vk-oauth',{when:now()+600000});
            if(ticket!==generation)throw VK.fail('VK_CANCELLED');
            await tabs.update(tabId,{url:implicitUrl(clientId,state)});
            if(ticket!==generation)throw VK.fail('VK_CANCELLED');
          });}catch(e){await pendingLock(()=>clearPending(false,pending)).catch(()=>{});await windows.remove(win.id).catch(()=>{});throw e;}return;
        }
        const verifier=random(),hash=new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(verifier))),challenge=btoa(String.fromCharCode(...hash)).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');
        const redirectUri=identity.getRedirectURL('vk'),url=new URL('https://id.vk.ru/authorize');
        url.search=new URLSearchParams({client_id:clientId,redirect_uri:redirectUri,response_type:'code',scope:'wall photos video docs groups',state,code_challenge:challenge,code_challenge_method:'S256'});
        const returned=await identity.launchWebAuthFlow({url:url.href,interactive:true});let result;try{result=new URL(returned);}catch{throw VK.fail('VK_CANCELLED');}
        const expected=new URL(redirectUri),query=result.searchParams;
        if(result.origin!==expected.origin||result.pathname!==expected.pathname||query.getAll('state').length!==1||query.get('state')!==state||query.has('error')||!query.get('code')||query.get('code').length>4096||!query.get('device_id')||query.get('device_id').length>1024)throw VK.fail('VK_AUTH');
        const data=await exchange({grant_type:'authorization_code',client_id:clientId,redirect_uri:redirectUri,code:query.get('code'),device_id:query.get('device_id'),code_verifier:verifier},state);
        await install({accessToken:data.access_token,refreshToken:data.refresh_token,expiresAt:expires(data.expires_in),userId:data.user_id,deviceId:query.get('device_id'),redirectUri,clientId,flow},ticket,reconnect);
      }catch(e){const error=safeError(e);if(ticket===generation)lastError=error;throw VK.fail(error);}
      finally{if(ticket===generation)connecting=false;changed();}
    }
    async function reconnect(channel){
      const a=await vault.get();
      if(!community(channel)||!channels(a).some(c=>c.id===channel))throw VK.fail('VK_DESTINATION');
      const {issuer,userId:account}=a,flow=a.flow==='pkce'?'pkce':'implicit';
      const clientId=flow==='implicit'&&(!appId(a.clientId)||REPLACED_CLIENTS.has(a.clientId))?DEFAULT_IMPLICIT_CLIENT:a.clientId;
      const connectionId='vk:'+crypto.randomUUID();
      await connect({flow,clientId,reconnect:{issuer,account,channel,connectionId}});
      return connectionId;
    }
    function withReconnect(connectionId,send){
      return connectionLock(async()=>{
        if(typeof connectionId!=='string'||!/^vk:[a-f0-9-]{36}$/.test(connectionId)||(await vault.get())?.connectionId!==connectionId)throw VK.fail('VK_ACCOUNT_CHANGED');
        return send();
      });
    }
    async function complete(tabId,value){
      const q=callback(value);if(!q)return;
      const ticket=generation;
      let claimed=false;
      try{
        const pending=await pendingLock(async()=>{
          const p=(await session.get(PENDING))[PENDING];if(!p||p.tabId!==tabId||ticket!==generation)return null;
          if(q.getAll('state').length===1&&q.get('state')!==p.state)return null;
          finishing=ticket;claimed=true;
          await clearPending(true,p);return p;
        });
        if(!pending||ticket!==generation)return;
        if(pending.expires<=now())throw VK.fail('VK_AUTH');
        const credentials=implicitCredentials(q,pending.state);
        if(!/^\d+$/.test(credentials.userId||''))throw VK.fail('VK_AUTH');
        await install({...credentials,flow:'implicit',clientId:pending.clientId},ticket,pending.reconnect);
      }catch(e){if(ticket===generation)lastError=safeError(e);}
      finally{if(claimed&&finishing===ticket){finishing=null;changed();}}
    }
    async function account(){
      if(!storeIdentityMatches)throw VK.fail('VK_AUTH');
      let a=await vault.get();if(!a)throw VK.fail('VK_AUTH');
      if(a.flow==='implicit'){
        if(a.expiresAt>0&&a.expiresAt<=now())throw VK.fail('VK_AUTH');
        return a;
      }
      if(a.expiresAt&&a.expiresAt<=now()+60000){
        if(a.flow!=='pkce'||!a.refreshToken)throw VK.fail('VK_AUTH');
        if(!refreshing)refreshing=lock(async()=>{
          const current=await vault.get();if(!current||current.issuer!==a.issuer)throw VK.fail('VK_ACCOUNT_CHANGED');
          if(current.expiresAt>now()+60000)return current;
          const state=random(),data=await exchange({grant_type:'refresh_token',client_id:current.clientId,redirect_uri:current.redirectUri,device_id:current.deviceId,refresh_token:current.refreshToken},state);
          if(String(data.user_id)!==current.userId)throw VK.fail('VK_ACCOUNT_CHANGED');
          const next={...current,accessToken:data.access_token,refreshToken:data.refresh_token,expiresAt:expires(data.expires_in)};await vault.set(next);return next;
        }).finally(()=>{refreshing=null;});
        a=await refreshing;
      }
      return a;
    }
    async function target(channel,delivery){const a=await account();if(!community(channel)||!channels(a).some(c=>c.id===channel)||!['media','document'].includes(delivery))throw VK.fail('VK_DESTINATION');return {provider:'vk',account:a.userId,issuer:a.issuer,root:channel,delivery};}
    function coverOf(attachments){
      if(!Array.isArray(attachments))return '';
      for(const item of attachments){
        const media=item?.[item.type];
        const sizes=media?.sizes || media?.image || media?.preview?.photo?.sizes || media?.photo?.sizes;
        if(!Array.isArray(sizes))continue;
        const urls=sizes.map(s=>({width:s?.width,url:VK.photoUrl(s?.url || s?.src)})).filter(s=>s.url && Number.isSafeInteger(s.width) && s.width>0);
        urls.sort((a,b)=>Math.abs(a.width-640)-Math.abs(b.width-640));
        if(urls.length)return urls[0].url;
      }
      return '';
    }
    async function readWall(channel,scheduled,offset,count,pinned){
      const a=await account();
      if(pinned&&(a.userId!==pinned.account||a.issuer!==pinned.issuer))throw VK.fail('VK_ACCOUNT_CHANGED');
      if(!community(channel)||!channels(a).some(c=>c.id===channel))throw VK.fail('VK_DESTINATION');
      const id=VK.owner(channel);
      const before=async()=>{const current=await vault.get();if(current?.issuer!==a.issuer || !channels(current).some(c=>c.id===channel))throw VK.fail('VK_ACCOUNT_CHANGED');};
      const response=await request('wall.get',{owner_id:id,filter:scheduled?'postponed':'all',count,offset},a.accessToken,before);
      await before();
      if(!Array.isArray(response?.items)||!Number.isSafeInteger(response.count)||response.count<0||response.items.length>count)throw VK.fail('VK_PROTOCOL');
      return response;
    }
    async function scheduledSlots(target){
      if(target?.provider!=='vk')throw VK.fail('VK_DESTINATION');
      const owner=VK.owner(target.root),seen=new Set(),slots=[];
      let total;
      for(let pageIndex=0,offset=0;pageIndex<MAX_POSTPONED_PAGES;pageIndex++){
        if(pageIndex)await sleep(350);
        const page=await readWall(target.root,true,offset,100,target).catch(e=>{
          if(e?.message==='VK_NETWORK')throw VK.fail('VK_UNAVAILABLE');
          throw e;
        });
        if(pageIndex&&(page.count!==total||offset+page.items.length>total))throw VK.fail('VK_UNAVAILABLE');
        total=page.count;
        for(const post of page.items){
          if(post?.owner_id!==owner||!Number.isSafeInteger(post.id)||post.id<=0||seen.has(post.id))throw VK.fail('VK_PROTOCOL');
          seen.add(post.id);
          if(post.is_deleted)continue;
          if(!Number.isSafeInteger(post.date)||post.date<=0||post.date>8640000000000)throw VK.fail('VK_PROTOCOL');
          slots.push(post.date*1000);
        }
        offset+=page.items.length;
        if(offset>=page.count)return slots;
        if(!page.items.length)break;
      }
      throw VK.fail('VK_UNAVAILABLE');
    }
    async function publicationPage(channel,scheduled,offset){
      const response=await readWall(channel,scheduled,offset,16),id=VK.owner(channel);
      const cutoff=now()-14*86400000;
      let agedOut=false;
      const items=response.items.filter(p=>{
        if(p?.owner_id!==id || !Number.isSafeInteger(p.id) || p.id<=0 || !Number.isSafeInteger(p.date) || p.date<=0 || p.date>8640000000000 || p.is_deleted)return false;
        if(!scheduled && p.date*1000<cutoff){
          // VK may put an old pinned post ahead of the recent posts.
          if(!p.is_pinned)agedOut=true;
          return false;
        }
        return true;
      }).map(p=>({
        key:'post:'+p.id,at:p.date*1000,text:typeof p.text==='string'?p.text.slice(0,15900):'',
        image:coverOf(p.attachments)||coverOf(p.copy_history?.[0]?.attachments),
        url:scheduled?'':'https://vk.ru/wall'+id+'_'+p.id,
      }));
      if(scheduled)items.sort((a,b)=>a.at-b.at);
      const end=offset+response.items.length;
      return {items,next:!agedOut&&response.items.length&&end<response.count?end:null};
    }
    async function call(target,method,params){
      const a=await account();if(a.userId!==target?.account||a.issuer!==target?.issuer||!community(target.root)||!channels(a).some(c=>c.id===target.root))throw VK.fail('VK_ACCOUNT_CHANGED');
      const n=VK.owner(target.root);
      if(!['photos.getWallUploadServer','photos.saveWallPhoto','docs.getWallUploadServer','docs.save','video.save','wall.post'].includes(method)||!params||typeof params!=='object'||JSON.stringify(params).length>131072)throw VK.fail('VK_DESTINATION');
      if(method==='wall.post'&&params.owner_id!==n||params.group_id!==undefined&&params.group_id!==-n||method!=='wall.post'&&method!=='docs.save'&&((n<0)!==Object.hasOwn(params,'group_id')))throw VK.fail('VK_DESTINATION');
      return request(method,params,a.accessToken,async()=>{const current=await vault.get();if(!current||current.issuer!==a.issuer||!channels(current).some(c=>c.id===target.root))throw VK.fail('VK_ACCOUNT_CHANGED');});
    }
    async function editTarget(root,originalAccount){
      const a=await account();if(a.userId!==originalAccount)throw VK.fail('VK_ACCOUNT_CHANGED');
      if(VK.owner(root)>=0)throw VK.fail('VK_DESTINATION');
      const profile=await destinations(a.accessToken),current=await vault.get();
      if(!current||current.issuer!==a.issuer||profile.userId!==a.userId)throw VK.fail('VK_ACCOUNT_CHANGED');
      if(!profile.channels.some(c=>c.id===root))throw VK.fail('VK_DESTINATION');
      return {root,account:a.userId,issuer:a.issuer};
    }
    async function editCall(target,postId,message,extraParams){
      const a=await account(),owner=VK.owner(target.root);
      if(owner>=0||a.userId!==target.account||a.issuer!==target.issuer||!Number.isSafeInteger(postId)||postId<=0)throw VK.fail('VK_ACCOUNT_CHANGED');
      const before=async()=>{const current=await vault.get();if(!current||current.issuer!==target.issuer)throw VK.fail('VK_ACCOUNT_CHANGED');};
      if(message===undefined)return request('wall.getById',{posts:owner+'_'+postId},a.accessToken,before);
      const params={owner_id:owner,post_id:postId,message};
      if(extraParams!==undefined){
        if(!extraParams||typeof extraParams!=='object'||Array.isArray(extraParams))throw VK.fail('VK_DESTINATION');
        const {attachments,signed,copyright}=extraParams;
        const validUrl=value=>{try{const u=new URL(value);return typeof value==='string'&&value.length<=2048&&!/[\s,\x00-\x1f\x7f]/.test(value)&&!u.username&&!u.password&&['http:','https:'].includes(u.protocol);}catch{return false;}};
        const validAttachment=value=>{const match=/^(?:photo|video|doc|audio|poll|album)(-?[1-9][0-9]{0,15})_([1-9][0-9]{0,15})(?:_[A-Za-z0-9_-]{1,256})?$/.exec(value);return match?Number.isSafeInteger(Number(match[1]))&&Number.isSafeInteger(Number(match[2])):validUrl(value);};
        if(attachments!==undefined){if(typeof attachments!=='string'||attachments.length>22000||attachments&&attachments.split(',').some(v=>!validAttachment(v)))throw VK.fail('VK_DESTINATION');params.attachments=attachments;}
        if(signed!==undefined){if(signed!==0&&signed!==1)throw VK.fail('VK_DESTINATION');params.signed=signed;}
        if(copyright!==undefined){if(copyright!==''&&!validUrl(copyright))throw VK.fail('VK_DESTINATION');params.copyright=copyright;}
      }
      return request('wall.edit',params,a.accessToken,before);
    }
    async function refresh(){const a=await account(),profile=await destinations(a.accessToken);if(profile.userId!==a.userId)throw VK.fail('VK_ACCOUNT_CHANGED');await lock(async()=>{const current=await vault.get();if(current?.issuer!==a.issuer)throw VK.fail('VK_ACCOUNT_CHANGED');await vault.set({...current,...profile});});changed();}
    async function pinnedIssuer(channel){
      const a=await vault.get();if(!a||typeof a.issuer!=='string'||!a.issuer||connecting||(await session.get(PENDING))[PENDING]||!pins(a).includes(channel)||!channels(a).some(c=>c.id===channel))throw VK.fail('VK_DESTINATION');return a.issuer;
    }
    async function withPinned(channel,fn,issuer){
      const expected=issuer || await pinnedIssuer(channel);
      return lock(async()=>{const current=await vault.get();if(current?.issuer!==expected)throw VK.fail('VK_ACCOUNT_CHANGED');if(connecting||(await session.get(PENDING))[PENDING]||!pins(current).includes(channel)||!channels(current).some(c=>c.id===channel))throw VK.fail('VK_DESTINATION');return fn();});
    }
    async function pin(channel,pinned,onlyPinned=false){
      const a=await account();if(!community(channel)||typeof pinned!=='boolean')throw VK.fail('VK_DESTINATION');
      const result=await lock(async()=>{
        const current=await vault.get();if(current?.issuer!==a.issuer)throw VK.fail('VK_ACCOUNT_CHANGED');
        const available=new Set(channels(current).map(c=>c.id));
        if(!available.has(channel))throw VK.fail('VK_DESTINATION');
        const saved=pins(current);
        if(onlyPinned&&(!saved.includes(channel)||pinned!==false))throw VK.fail('VK_DESTINATION');
        if(saved.includes(channel)===pinned)return saved;
        const next=saved.filter(id=>id!==channel&&available.has(id));
        if(pinned){if(next.length>=20)throw VK.fail('VK_PIN_LIMIT');next.push(channel);}
        await vault.set({...current,pins:next});return next;
      });changed();return result;
    }
    function stopped(ticket,error){if(ticket===generation){connecting=false;finishing=null;lastError=error;changed();}}
    async function disconnect(){const ticket=++generation;await lock(()=>vault.drop());await pendingLock(()=>clearPending());stopped(ticket,'');}
    async function cancel(){const ticket=++generation;await pendingLock(()=>clearPending());stopped(ticket,'VK_CANCELLED');}
    async function removed(windowId){await pendingLock(async()=>{const p=(await session.get(PENDING))[PENDING];if(p?.windowId!==windowId)return;const ticket=++generation;await clearPending(false,p);stopped(ticket,'VK_CANCELLED');});}
    return {connect,reconnect,withReconnect,status,target,call,editTarget,editCall,publicationPage,scheduledSlots,refresh,pin,pinnedIssuer,withPinned,disconnect,complete,cancel,removed};
  }
  root.MediaLatchVKAccounts={create};
})(globalThis);
