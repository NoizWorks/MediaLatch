'use strict';
// The cloud-destination page controller (ui/src/core/cloud.js): sanitized status, immediate destination choice, serialized actions, and no credential retention.
const assert=require('node:assert/strict');
const worker={id:'extension',url:'chrome-extension://extension/background.js'};

function chromeMock(route){
  const messages=[],listeners=[],watchers=[];
  const chrome={runtime:{id:worker.id,getURL:p=>`chrome-extension://extension/${p}`,sendMessage:async m=>{messages.push(JSON.parse(JSON.stringify(m)));return route(m);},onMessage:{addListener:l=>listeners.push(l),removeListener:l=>{const i=listeners.indexOf(l);if(i>=0)listeners.splice(i,1);}}},
    storage:{onChanged:{addListener:l=>watchers.push(l),removeListener:l=>{const i=watchers.indexOf(l);if(i>=0)watchers.splice(i,1);}},local:{set:async()=>{throw Error('the cloud controller never writes settings');}}}};
  return {chrome,messages,listeners,watchers};
}
const status=(over={})=>({success:true,backend:'local',providers:[{id:'google_drive',oauth:true,state:'disconnected',method:'',label:''},{id:'yandex_disk',oauth:false,state:'not_configured',method:'',label:''}],...over});
const tick=()=>new Promise(r=>setTimeout(r,2));

(async()=>{
  const {createCloud,usable,BACKENDS}=await import('../ui/src/core/cloud.js');
  {
    const m=chromeMock(()=>status({backend:'dropbox',providers:[{id:'google_drive',oauth:true,state:'bogus',method:'weird',label:'x'.repeat(500)},{id:'rogue',state:'connected'},{id:'yandex_disk',oauth:'yes',state:'connected',method:'token',label:'me',token:'LEAK',account:'LEAK'}]}));
    const c=createCloud({chrome:m.chrome});assert.equal(c.store.getState().status,'loading');await c.load();
    const s=c.store.getState();
    assert.equal(s.status,'ready');assert.equal(s.backend,'local','an unknown backend is this PC');
    assert.deepEqual(s.providers.map(p=>p.id),['google_drive','yandex_disk','mega','telegram'],'unknown providers are dropped');
    assert.equal(s.providers[0].state,'disconnected');assert.equal(s.providers[0].method,'');assert.equal(s.providers[0].label.length,120);
    assert.deepEqual(s.providers[1],{id:'yandex_disk',oauth:false,state:'connected',method:'token',label:'me'},'only the sanitized fields are kept');
    assert(!JSON.stringify(s).includes('LEAK'));
    assert(usable(s,'local')&&usable(s,'yandex_disk')&&!usable(s,'google_drive'));assert.deepEqual([...BACKENDS],['local','google_drive','yandex_disk','mega']);
    c.dispose();assert.equal(m.listeners.length,0);assert.equal(m.watchers.length,0);
    console.log('PASS controller: status is sanitized to provider state, method and a display label');
  }
  {
    // choosing a destination: immediate, one at a time, a refusal keeps the previous choice and says why
    let backend='local',gate,fail='';
    const m=chromeMock(async msg=>{
      if(msg.action==='CLOUD_SELECT'){await gate;if(fail)return {success:false,error:fail};backend=msg.backend;}
      return status({backend,providers:[{id:'google_drive',oauth:true,state:'connected',method:'oauth',label:'a@b'},{id:'yandex_disk',oauth:true,state:'reconnect',method:'token',label:''}]});
    });
    const c=createCloud({chrome:m.chrome});await c.load();
    let release;gate=new Promise(r=>release=r);
    const first=c.select('google_drive');await tick();assert.equal(c.store.getState().busy,'select');
    assert.equal(await c.select('local'),false,'a second action while one runs is ignored');assert.equal(await c.connect('google_drive'),false);
    release();assert.equal(await first,true);assert.equal(c.store.getState().backend,'google_drive');assert.equal(c.store.getState().busy,'');
    gate=Promise.resolve();fail='CLOUD_RECONNECT_REQUIRED';
    assert.equal(await c.select('yandex_disk'),false);let s=c.store.getState();
    assert.equal(s.backend,'google_drive','a refused choice leaves the previous destination');assert.deepEqual(s.error,{key:'cloud.error.CLOUD_RECONNECT_REQUIRED'});
    fail='SOMETHING <script>alert(1)</script>';await c.select('yandex_disk');assert.deepEqual(c.store.getState().error,{key:'cloud.error.CLOUD_FAILED'},'raw text never reaches the page');
    c.clearError();assert.equal(c.store.getState().error,null);
    assert.equal(await c.select('dropbox'),false);assert.equal(m.messages.filter(x=>x.action==='CLOUD_SELECT').length,3,'an unknown backend is not even sent');
    c.dispose();
    console.log('PASS controller: destination choice is immediate, serialized, and a refusal keeps the old choice with a catalogue message');
  }
  {
    // the access token passes through once and is held nowhere
    const SECRET='ya29.manual-secret-token-value-0123456789';let reply=status();
    const m=chromeMock(msg=>msg.action==='CLOUD_CONNECT_TOKEN'?reply:status());
    const c=createCloud({chrome:m.chrome});await c.load();const seen=[];c.store.subscribe(()=>seen.push(JSON.stringify(c.store.getState())));
    reply=status({providers:[{id:'google_drive',oauth:true,state:'connected',method:'token',label:'me'},{id:'yandex_disk',oauth:false,state:'not_configured',method:'',label:''}]});
    assert.equal(await c.connectToken('google_drive',SECRET),true);
    assert.deepEqual(m.messages.filter(x=>x.action==='CLOUD_CONNECT_TOKEN'),[{action:'CLOUD_CONNECT_TOKEN',provider:'google_drive',token:SECRET}]);
    assert(!seen.some(x=>x.includes(SECRET))&&!JSON.stringify(c.store.getState()).includes(SECRET),'no state ever contains the credential');
    reply={success:false,error:'CLOUD_TOKEN_API_KEY'};assert.equal(await c.connectToken('google_drive',SECRET),false);
    assert.deepEqual(c.store.getState().error,{key:'cloud.error.CLOUD_TOKEN_API_KEY'});assert(!JSON.stringify(c.store.getState()).includes(SECRET));
    assert.equal(await c.connectToken('dropbox',SECRET),false);assert.equal(await c.connectToken('google_drive',12345),false);
    // OAuth connect and disconnect send only the provider
    reply=status();await c.connect('yandex_disk');await c.disconnect('google_drive');
    assert.deepEqual(m.messages.slice(-4).filter(x=>x.action==='CLOUD_CONNECT'||x.action==='CLOUD_DISCONNECT'),[{action:'CLOUD_CONNECT',provider:'yandex_disk'},{action:'CLOUD_DISCONNECT',provider:'google_drive'}]);
    c.dispose();
    console.log('PASS controller: an access token is forwarded once and never kept, shown or echoed');
  }
  {
    let state='connected',remote='unconfirmed',localFailure=false;
    const m=chromeMock(msg=>{
      if(msg.action==='CLOUD_DISCONNECT' && localFailure)return {success:false,error:'CLOUD_TELEGRAM_DISCONNECT_FAILED'};
      if(msg.action==='CLOUD_DISCONNECT')state='disconnected';
      if(msg.action==='CLOUD_CONNECT_TELEGRAM_ACCOUNT')state='connected';
      const local=msg.action==='CLOUD_DISCONNECT'?'cleared':msg.action==='CLOUD_CONNECT_TELEGRAM_ACCOUNT'?'replaced':null;
      return status({providers:[{id:'telegram',state,method:'session'}],...(local?{telegramLogout:{local,remote}}:{})});
    });
    const c=createCloud({chrome:m.chrome});
    await c.load();
    localFailure=true;
    assert.equal(await c.disconnect('telegram'),false);
    assert.equal(c.store.getState().error.key,'cloud.error.CLOUD_TELEGRAM_DISCONNECT_FAILED');
    assert.equal(c.store.getState().telegramLogoutUnconfirmed,false);
    localFailure=false;
    assert.equal(await c.disconnect('telegram'),true);
    assert.equal(c.store.getState().telegramLogoutUnconfirmed,true);
    assert.equal(c.store.getState().providers.find(p=>p.id==='telegram').state,'disconnected');
    await c.load();
    assert.equal(c.store.getState().telegramLogoutUnconfirmed,true,'status refresh retains the warning');
    assert.equal(await c.connectTelegramAccount(54321,'f'.repeat(32)),true);
    assert.equal(c.store.getState().providers.find(p=>p.id==='telegram').state,'connected');
    assert.equal(c.store.getState().telegramLogoutUnconfirmed,true);
    remote='confirmed';
    assert.equal(await c.disconnect('telegram'),true);
    assert.equal(c.store.getState().telegramLogoutUnconfirmed,false);
    c.dispose();
    console.log('PASS controller: local removal failure, remote logout warning on disconnect/replacement, and confirmation');
  }
  {
    let finishOld,finishNew,count=0,latest=null;
    const m=chromeMock(msg=>msg.action==='CLOUD_CONNECT'?new Promise(resolve=>{if(++count===1)finishOld=resolve;else finishNew=resolve;}):msg.action==='CLOUD_CAPACITY_REFRESH' && latest?latest:status());
    const c=createCloud({chrome:m.chrome});await c.load();
    const old=c.connect('google_drive');await tick();assert.equal(c.store.getState().busyAction,'CLOUD_CONNECT');
    assert.equal(await c.cancel('yandex_disk'),false,'cancel cannot interrupt a different provider');
    assert.equal(await c.cancel('google_drive'),true);assert.equal(await old,false,'cancel releases the local pending action without waiting for a browser answer');
    assert.equal(c.store.getState().busy,'');assert.equal(c.store.getState().error,null);
    const next=c.connect('google_drive');await tick();
    finishOld(status({backend:'yandex_disk'}));await tick();assert.equal(c.store.getState().busy,'google_drive');assert.equal(c.store.getState().backend,'local');
    latest=status({providers:[{id:'google_drive',oauth:true,state:'connected',method:'oauth',label:'new'}]});
    finishNew(latest);assert.equal(await next,true);assert.equal(c.store.getState().providers[0].label,'new');
    c.dispose();
    const stuck=chromeMock(()=>new Promise(()=>{})),closed=createCloud({chrome:stuck.chrome});const read=closed.load();const sign=closed.connect('google_drive');closed.dispose();await read;assert.equal(await sign,false,'closing the page releases all local timers and pending waits');
    const timeout=chromeMock(m=>m.action==='CLOUD_CONNECT'?{success:false,error:'CLOUD_CONNECT_TIMEOUT'}:status());const t=createCloud({chrome:timeout.chrome});await t.load();assert.equal(await t.connect('google_drive'),false);assert.equal(t.store.getState().error.key,'cloud.error.CLOUD_CONNECT_TIMEOUT');assert.equal(t.store.getState().busy,'');t.dispose();
    console.log('PASS controller: cancel is available while connecting, stale answers cannot change a retry, dispose releases waits, timeout is retryable');
  }
  {
    // another page / the worker changing things refreshes this page; an older answer never overwrites a newer one
    let backend='local',slow=null;
    const m=chromeMock(async msg=>{if(msg.action==='CLOUD_STATUS'){const snapshot=backend;if(slow){await slow;slow=null;}return status({backend:snapshot});}return status();});
    const c=createCloud({chrome:m.chrome});await c.load();
    backend='google_drive';
    const beforeBroadcast=m.messages.length;
    for(const sender of [undefined,{...worker,id:'other'},{id:worker.id},{...worker,tab:{id:1}},{...worker,url:m.chrome.runtime.getURL('popup/popup.html')}])m.listeners[0]({action:'CLOUD_CHANGED'},sender);
    await tick();assert.equal(m.messages.length,beforeBroadcast,'missing, foreign and non-worker senders cannot refresh the cloud page');
    for(const l of m.listeners)l({action:'CLOUD_CHANGED'},worker);await tick();await tick();assert.equal(c.store.getState().backend,'google_drive','the worker broadcast refreshes the page');
    backend='yandex_disk';for(const l of m.watchers)l({saveBackend:{newValue:'yandex_disk'}},'local');await tick();await tick();assert.equal(c.store.getState().backend,'yandex_disk','a destination chosen on another page appears here');
    for(const l of m.watchers)l({somethingElse:{}},'local');for(const l of m.listeners)l({action:'OTHER'});
    const before=m.messages.length;await tick();assert.equal(m.messages.length,before,'unrelated changes cause no request');
    let release;slow=new Promise(r=>release=r);backend='local';const a=c.load();backend='google_drive';const b=c.load();release();await Promise.all([a,b]);await tick();
    assert.equal(c.store.getState().backend,'google_drive','a read requested during a read runs again, so the page ends on the newest answer');
    // a failed read keeps what was shown; before any answer it is an error state
    const down=chromeMock(async()=>{throw Error('worker gone');});const d=createCloud({chrome:down.chrome});await d.load();assert.equal(d.store.getState().status,'error');d.dispose();
    const keep=chromeMock(async msg=>({success:false,error:'FORBIDDEN'}));const k=createCloud({chrome:keep.chrome});await k.load();assert.equal(k.store.getState().status,'error');k.dispose();
    c.dispose();
    console.log('PASS controller: worker and storage changes refresh the page; reads cannot go backwards; failures are an error state');
  }
  {
    // advisory capacity: sanitized per connected provider, its own busy flag, newest-status-wins, entry refresh only for missing/stale numbers
    for(const f of ['cloud_destination','cloud_http'])require('../lib/'+f);require('../worker/cloud_accounts');
    const {CAPACITY_FRESH_MS,capacityFigures,capacityFresh}=await import('../ui/src/core/cloud.js');
    assert.equal(CAPACITY_FRESH_MS,MediaLatchCloudAccounts.CAPACITY_FRESH_MS,'the page and the worker share one five-minute window');assert.equal(CAPACITY_FRESH_MS,300000);
    const at=Date.now();
    const row=(id,capacity,state='connected')=>({id,oauth:true,state,method:'token',label:id+'@x',...(capacity?{capacity}:{})});
    const withCap=(g,y)=>status({backend:'google_drive',providers:[row('google_drive',g),row('yandex_disk',y)]});
    {
      const m=chromeMock(()=>withCap({state:'ok',at,used:3,total:10,token:'LEAK',account:'LEAK'},{state:'ok',at,used:-1,total:10}));
      const c=createCloud({chrome:m.chrome});await c.load();const s=c.store.getState();
      assert.deepEqual(s.providers[0].capacity,{state:'ok',at,used:3,total:10},'only state, bytes and the read time survive');
      assert.deepEqual(s.providers[1].capacity,{state:'unknown',at},'a negative count is unknown, never zero');
      assert(!JSON.stringify(s).includes('LEAK'));assert.deepEqual(s.capacityBusy,{});
      for(const [cap,want] of [[{state:'ok',at,used:1.5,total:10},'unknown'],[{state:'ok',at,used:1,total:'10'},'unknown'],[{state:'ok',at,used:1},'unknown'],[{state:'ok',at,used:Infinity,total:5},'unknown'],[{state:'ok',at,used:2**53,total:5},'unknown'],[{state:'bogus',at,used:1,total:5},'unknown'],[{state:'unlimited',at},'unlimited'],[{state:'denied',at},'denied'],[{state:'unavailable',at,failed:'unavailable'},'unavailable']]){
        const k=chromeMock(()=>withCap(cap));const d=createCloud({chrome:k.chrome});await d.load();assert.equal(d.store.getState().providers[0].capacity.state,want,JSON.stringify(cap));
        assert(!('used' in d.store.getState().providers[0].capacity)||want==='ok','no byte counts outside ok');d.dispose();k.listeners.length=0;
      }
      for(const cap of [{state:'ok',used:1,total:2},{state:'ok',at:0,used:1,total:2},{state:'ok',at:'now',used:1,total:2},'text',5,[],null]){
        const k=chromeMock(()=>withCap(cap));const d=createCloud({chrome:k.chrome});await d.load();assert.equal(d.store.getState().providers[0].capacity,undefined,'no valid read time: no number: '+JSON.stringify(cap));d.dispose();
      }
      const off=chromeMock(()=>status({providers:[row('google_drive',{state:'ok',at,used:1,total:2},'reconnect'),row('yandex_disk',{state:'ok',at,used:1,total:2},'disconnected')]}));
      const o=createCloud({chrome:off.chrome});await o.load();assert(o.store.getState().providers.every(p=>p.capacity===undefined),'a capacity of an account that is not connected is never kept');o.dispose();
      assert.deepEqual(capacityFigures({state:'ok',used:3,total:10,at}),{free:7,total:10,ratio:0.3});
      assert.deepEqual(capacityFigures({state:'ok',used:20,total:10,at}),{free:0,total:10,ratio:1},'over the limit: free is 0 and the meter is full, never negative');
      assert.deepEqual(capacityFigures({state:'ok',used:0,total:0,at}),{free:0,total:0,ratio:1});
      for(const c of [undefined,null,{state:'unlimited',at},{state:'unknown',at},{state:'denied',at},{state:'unavailable',at}])assert.equal(capacityFigures(c),null,'only an ok read has figures');
      assert(capacityFresh({at},at)&&capacityFresh({at},at+299999)&&!capacityFresh({at},at+300000)&&!capacityFresh({at},at-1)&&!capacityFresh(undefined,at),'five minutes, from the read time, never from the future');
      c.dispose();
    }
    {
      // its own busy flag: choosing a destination still works, nothing is disabled, the answer lands
      let hold,backend='google_drive',cap=undefined;
      const m=chromeMock(async msg=>{
        if(msg.action==='CLOUD_CAPACITY_REFRESH'){await hold;cap={state:'ok',at:Date.now(),used:1,total:4};}
        if(msg.action==='CLOUD_SELECT')backend=msg.backend;
        return status({backend,providers:[row('google_drive',cap),row('yandex_disk')]});
      });
      const c=createCloud({chrome:m.chrome});await c.load();
      let release;hold=new Promise(r=>release=r);
      const first=c.refreshCapacity('google_drive');await tick();
      let s=c.store.getState();assert.deepEqual(s.capacityBusy,{google_drive:true});assert.equal(s.busy,'','a capacity read is not a connection action');assert.equal(s.busyAction,'');
      assert.deepEqual(m.messages.at(-1),{action:'CLOUD_CAPACITY_REFRESH',provider:'google_drive',force:true});
      assert.equal(await c.refreshCapacity('google_drive'),false,'one read per provider at a time');assert.equal(m.messages.filter(x=>x.action==='CLOUD_CAPACITY_REFRESH').length,1);
      assert.equal(await c.select('yandex_disk'),true,'destinations stay usable while a capacity read runs');
      assert.equal(c.store.getState().backend,'yandex_disk');
      release();assert.equal(await first,true);s=c.store.getState();
      assert.equal(s.backend,'yandex_disk','the capacity answer cannot overwrite a newer selection');assert.deepEqual(s.capacityBusy,{google_drive:false});
      await c.load();assert.deepEqual(c.store.getState().providers[0].capacity.used,1,'the number arrives with the newer status (the worker also broadcasts CLOUD_CHANGED)');
      assert.equal(await c.refreshCapacity('dropbox'),false);assert.equal(await c.refreshCapacity('yandex_disk'),true,'a connected provider can be read');
      assert.equal(m.messages.filter(x=>x.action==='CLOUD_CAPACITY_REFRESH').length,2,'an unknown provider is not even sent');
      c.dispose();
    }
    {
      // not connected: nothing is sent; a failed read is not an error banner and clears its flag; dispose mid-read is quiet
      const m=chromeMock(()=>status());const c=createCloud({chrome:m.chrome});await c.load();
      assert.equal(await c.refreshCapacity('google_drive'),false);assert.equal(m.messages.filter(x=>x.action==='CLOUD_CAPACITY_REFRESH').length,0);c.dispose();
      let fail=true,never;const k=chromeMock(async msg=>{if(msg.action==='CLOUD_CAPACITY_REFRESH'){if(never)return never;if(fail)return {success:false,error:'FORBIDDEN'};}return withCap();});
      const d=createCloud({chrome:k.chrome});await d.load();
      assert.equal(await d.refreshCapacity('google_drive'),false);assert.equal(d.store.getState().error,null,'a failed advisory read raises no banner');assert.deepEqual(d.store.getState().capacityBusy,{google_drive:false});assert.equal(d.store.getState().status,'ready');
      never=new Promise(()=>{});const pending=d.refreshCapacity('google_drive');await tick();d.dispose();assert.equal(await pending,false);
      const seen=[];d.store.subscribe(()=>seen.push(1));await tick();assert.equal(seen.length,0,'a disposed controller changes nothing');
    }
    {
      // entering Storage reads only connected providers whose number is missing or stale; fresh ones and others send nothing
      const old=Date.now()-CAPACITY_FRESH_MS-1;
      const m=chromeMock(msg=>msg.action==='CLOUD_CAPACITY_REFRESH'?withCap({state:'ok',at:Date.now(),used:1,total:2},{state:'denied',at:Date.now()}):withCap({state:'ok',at:old,used:1,total:2},undefined));
      const c=createCloud({chrome:m.chrome});await c.load();
      await c.refreshStale();
      assert.deepEqual(m.messages.filter(x=>x.action==='CLOUD_CAPACITY_REFRESH').map(x=>[x.provider,x.force]),[['google_drive',false],['yandex_disk',false]],'stale and missing are read, without forcing');
      const before=m.messages.length;await c.refreshStale();assert.equal(m.messages.length,before,'fresh numbers (even a denied one) cost no request');
      for(const l of m.listeners)l({action:'CLOUD_CHANGED'},worker);await tick();await tick();
      assert.equal(m.messages.filter(x=>x.action==='CLOUD_CAPACITY_REFRESH').length,2,'a worker broadcast reloads the status only; it never starts a read');
      c.dispose();
      console.log('PASS capacity controller: sanitized figures, clamped free space, five-minute window, own busy flag, entry reads only missing/stale, no banner for a failed read');
    }
  }
  {
    // CLOUD166: capacity units. Pinned literals (not the formatter on both sides): a 5 TiB Google plan is "5 TB", 17.37 GiB less is ~4.98 TB, in 1024 steps with at most two decimals.
    const {formatCapacity,capacityExact}=await import('../ui/src/core/cloud.js'),{formatBytes}=await import('../ui/src/core/present.js');
    const TIB=1024**4,GIB=1024**3,NB=' ';
    assert.equal(formatCapacity(5497558138880,'en'),'5'+NB+'TB');assert.equal(formatCapacity(5497558138880,'ru'),'5'+NB+'ТБ');
    const free=5497558138880-Math.round(17.37*GIB);
    assert.equal(formatCapacity(free,'en'),'4.98'+NB+'TB');assert.equal(formatCapacity(free,'ru'),'4,98'+NB+'ТБ');assert.notEqual(formatCapacity(free,'en'),formatCapacity(5*TIB,'en'),'free is distinct from the 5 TB total');
    assert.equal(formatBytes(5497558138880,'en'),'5.5'+NB+'TB','file sizes keep the decimal formatter: this is the "5.5 TB of 5.5 TB" the owner reported');
    for(const [n,want] of [[0,'0'+NB+'B'],[1,'1'+NB+'B'],[1023,'1023'+NB+'B'],[1024,'1'+NB+'KB'],[1536,'1.5'+NB+'KB'],[1024**2,'1'+NB+'MB'],[10*GIB,'10'+NB+'GB'],[Math.round(2.346*GIB),'2.35'+NB+'GB'],[Math.round(1.004*GIB),'1'+NB+'GB'],[1024**5,'1'+NB+'PB'],[1024**5*3000,'3000'+NB+'PB'],
      [1024**3-1,'1'+NB+'GB'],[1024**4-1,'1'+NB+'TB'],[1023.5*1024,'1023.5'+NB+'KB'],[1024**2-1,'1'+NB+'MB']])assert.equal(formatCapacity(n,'en'),want,'en '+n);
    assert.equal(formatCapacity(1536,'ru'),'1,5'+NB+'КБ');assert.equal(formatCapacity(0,'ru'),'0'+NB+'Б');assert.equal(formatCapacity(1234*GIB,'ru'),'1,21'+NB+'ТБ');assert.equal(formatCapacity(10*GIB,'xx'),'10'+NB+'GB','an unknown language uses English');
    for(const n of [1,17,1023,1025,1024**2+1,GIB+1])assert(!/^0(?:[.,]0+)? /.test(formatCapacity(n,'en')),'a tiny positive amount is never a false zero: '+n);
    assert.equal(capacityExact(5497558138880,'en'),'5,497,558,138,880'+NB+'B');assert.equal(capacityExact(5497558138880-Math.round(17.37*GIB),'ru'),(5497558138880-Math.round(17.37*GIB)).toLocaleString('ru-RU')+NB+'Б');assert.equal(capacityExact(12,'en'),'12'+NB+'B');
    console.log('PASS capacity units: 1024 steps, two decimals, 5497558138880 is 5 TB / 5 ТБ, the owner\'s 4.98 TB differs from 5 TB, no false zero, files stay decimal');
  }
  {
    // CLOUD166: the explicit Yandex storage-information consent and the automatic read after any connection
    const at=Date.now(),row=(id,state,capacity)=>({id,oauth:true,state,method:'oauth',label:id+'@x',...(capacity?{capacity}:{})});
    const connected=capacity=>status({providers:[row('google_drive','connected',{state:'ok',at,used:1,total:4}),row('yandex_disk','connected',capacity)]});
    let capacity={state:'denied',at},fail='',gate;
    const m=chromeMock(async msg=>{
      if(msg.action==='CLOUD_CONNECT'){await gate;if(fail)return {success:false,error:fail};capacity=undefined;return connected(undefined);}
      if(msg.action==='CLOUD_CAPACITY_REFRESH'){capacity={state:'denied',at:Date.now()};return connected(capacity);}
      return connected(capacity);
    });
    const c=createCloud({chrome:m.chrome});await c.load();
    assert.deepEqual(c.store.getState().infoAsked,{});
    assert.equal(await c.allowCapacity('google_drive'),false);assert.equal(await c.allowCapacity('dropbox'),false);assert.equal(await c.allowCapacity(undefined),false);
    assert.equal(m.messages.filter(x=>x.action==='CLOUD_CONNECT').length,0,'the consent exists for Yandex only: nothing is sent for another provider');
    // a normal reconnect never carries the flag
    assert.equal(await c.connect('yandex_disk'),true);
    assert.deepEqual(m.messages.filter(x=>x.action==='CLOUD_CONNECT'),[{action:'CLOUD_CONNECT',provider:'yandex_disk'}],'Sign in stays base-only');assert.deepEqual(c.store.getState().infoAsked,{});
    assert.deepEqual(m.messages.filter(x=>x.action==='CLOUD_CAPACITY_REFRESH'),[{action:'CLOUD_CAPACITY_REFRESH',provider:'yandex_disk',force:false}],'a finished connection reads its missing number once, unforced, without another click');
    // the explicit consent
    m.messages.length=0;capacity={state:'denied',at};
    let release;gate=new Promise(r=>release=r);const asking=c.allowCapacity('yandex_disk');await tick();
    assert.equal(c.store.getState().busy,'yandex_disk');assert.equal(await c.allowCapacity('yandex_disk'),false,'a second click while the window is open does not launch another');
    release();assert.equal(await asking,true);
    assert.deepEqual(m.messages.map(x=>x.action==='CLOUD_CONNECT'?[x.action,x.provider,x.info]:[x.action,x.provider,x.force]),[['CLOUD_CONNECT','yandex_disk',true],['CLOUD_CAPACITY_REFRESH','yandex_disk',false]],'one consent launch, then one automatic read');
    let s=c.store.getState();assert.deepEqual(s.infoAsked,{yandex_disk:true},'the page remembers that it asked, so a still-denied answer can say so');assert.equal(s.providers[1].capacity.state,'denied');assert.equal(s.busy,'');assert.equal(s.error,null);
    // cancelled / failed consent keeps the account, the number and asks nothing more
    m.messages.length=0;capacity={state:'ok',at:Date.now(),used:1,total:2};c.store.setState({infoAsked:{}});await c.load();gate=Promise.resolve();fail='CLOUD_CONNECT_CANCELLED';
    assert.equal(await c.allowCapacity('yandex_disk'),false);s=c.store.getState();
    assert.deepEqual(s.error,{key:'cloud.error.CLOUD_CONNECT_CANCELLED'});assert.deepEqual(s.infoAsked,{},'a cancelled consent is not "asked"');assert.equal(s.providers[1].state,'connected');assert.equal(s.providers[1].capacity.state,'ok');
    assert.equal(m.messages.filter(x=>x.action==='CLOUD_CAPACITY_REFRESH').length,0,'no capacity read after a failed consent');
    c.dispose();
    // a pasted-token connection reads its number the same way
    let tokenCap;const t=chromeMock(msg=>{if(msg.action==='CLOUD_CAPACITY_REFRESH')tokenCap={state:'ok',at:Date.now(),used:2,total:8};return status({providers:[row('google_drive',msg.action==='CLOUD_STATUS'?'disconnected':'connected',tokenCap),row('yandex_disk','disconnected')]});});
    const k=createCloud({chrome:t.chrome});await k.load();assert.equal(await k.connectToken('google_drive','ya29.token-value-0123456789'),true);
    assert.equal(t.messages.filter(x=>x.action==='CLOUD_CAPACITY_REFRESH').length,1);assert(!JSON.stringify(t.messages.filter(x=>x.action==='CLOUD_CAPACITY_REFRESH')).includes('ya29'));k.dispose();
    console.log('PASS capacity consent: Yandex only, one launch, one automatic read, cancel keeps account and number, Sign in stays base-only');
  }
  {
    // the destination is not a portable setting: export never carries it and an import cannot switch cloud saving on
    require('../lib/folder_path');const {createSettings}=await import('../ui/src/core/settings.js');
    const local={saveBackend:'google_drive',subfolder:'SavedImages',saveDirectoryId:'directory-x'},sets=[];
    const chrome={storage:{local:{get:async d=>Object.fromEntries(Object.keys(d||{}).map(k=>[k,k in local?local[k]:d[k]])),set:async v=>{sets.push(v);Object.assign(local,v);}},onChanged:{addListener(){},removeListener(){}}},runtime:{}};
    const settings=createSettings({chrome,FolderPath:globalThis.ImageSaverFolderPath});
    const text=await settings.exportPortable();assert(text&&!text.includes('saveBackend')&&!text.includes('google_drive')&&!text.includes('directory-x'));
    const doc=JSON.parse(text);doc.settings.saveBackend='yandex_disk';
    await settings.prepareImport(JSON.stringify(doc));
    assert(settings.store.getState().transfer.error&&!settings.store.getState().transfer.preview,'a document carrying the destination is rejected as a whole');assert.equal(local.saveBackend,'google_drive');assert(!sets.some(s=>'saveBackend' in s));
    console.log('PASS settings transfer: the destination is neither exported nor importable');
  }
})().catch(e=>{console.error(e);process.exit(1);});
