const assert=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs');
require('../lib/cloud_destination');require('../lib/posting_store');require('../lib/posting');require('../worker/posting');require('../worker/posting_overlay');
const idb=require('./helpers/idb.cjs'),CHAT='-1001234567890',id='post-00000000-0000-4000-8000-000000000199';
(async()=>{
  require('../lib/i18n');for(const lang of ['en','ru'])assert(ImageSaverI18n.STRINGS[lang]['posting.error.EXPORT_UNCERTAIN']?.length>40);
  {
    const {createPosts}=await import('../ui/src/core/posts.js');let row={id,revision:1,state:'draft',text:'Saved locally',includeSource:false,delivery:'media',channel:CHAT,items:[]},reads=0;
    const controller=createPosts({runtime:{sendMessage:async m=>{if(m.action==='POSTS_LIST'){reads++;return {success:true,drafts:[row]};}if(m.action==='POSTS_PUBLISH'){row={...row,revision:4,error:'CLOUD_UNAVAILABLE'};return {success:false,error:row.error};}throw Error(m.action);}}});
    await controller.load();assert.equal(await controller.act('POSTS_PUBLISH',{id,revision:1}),null);
    assert.equal(reads,2);assert.equal(controller.store.getState().drafts[0].revision,4);assert.equal(controller.store.getState().drafts[0].text,'Saved locally');assert.equal(controller.store.getState().error,'CLOUD_UNAVAILABLE');assert.equal(controller.store.getState().busy,false);controller.dispose();
    console.log('PASS posting215: rejected publication reloads the retained draft and its current revision, with a visible failure and no success result');
  }
  const value={text:'<script> & text',fandom:'<HSR>',translator:'A & B',tags:'#art',author:'<artist>',source:'https://x.com/a/status/123',includeSource:true,creditMode:'linked_author',language:'ru'};
  const rendered=MediaLatchPosts.render(value);assert(rendered.text.includes('Автор: <artist>'));assert(rendered.html.includes('&lt;script&gt; &amp; text'));assert(rendered.html.includes('<a href="https://x.com/a/status/123">&lt;artist&gt;</a>'));assert(!rendered.html.includes('<script>'));
  assert.equal(MediaLatchPosts.render({...value,source:'javascript:alert(1)'}).html.includes('<a'),false);
  assert.equal(MediaLatchPosts.render({...value,source:'https://u:secret@x.com/'}).text.includes('secret'),false);
  assert(MediaLatchPosts.render({...value,creditMode:'raw_url'}).text.includes('https://x.com/a/status/123'));
  assert.equal(MediaLatchPosts.render({text:'legacy',source:'https://x.com/a',includeSource:true}).text,'legacy\n\nhttps://x.com/a');
  assert.throws(()=>MediaLatchPosts.edits({text:'x',includeSource:true,delivery:'media',channel:CHAT,spoiler:'yes'}),/POST_INVALID/);
  console.log('PASS publisher caption: escaped structured credits, visible count, safe links and legacy plain fallback');
  {
    const P=MediaLatchPosts,url='https://example.org/art?one=1&two=2#part';
    const wrapped=P.wrapLink('Hello world!',6,11,url,'🎨 & <art>');
    const parsed=P.inline(wrapped.value);assert.equal(parsed.text,'Hello 🎨 & <art>!');assert.equal(parsed.parts[1].url,url);assert(parsed.html.includes('one=1&amp;two=2'));
    assert.equal(wrapped.caret,wrapped.value.length-1);
    assert.throws(()=>P.wrapLink(wrapped.value,8,9,url,'nested'),/POST_LINK_INVALID/);
    for(const bad of ['javascript:alert(1)','http://example.org','https://user:password@example.org','https://example.org/a\n']){
      assert.equal(P.linkUrl(bad),'');assert.throws(()=>P.wrapLink('x',0,1,bad,'x'),/POST_LINK_INVALID/);
      assert(!P.inline('<a href="'+bad+'">click</a>').html.includes('<a href='));
    }
    assert(P.inline('<img src=x onerror=alert(1)>').html.startsWith('&lt;img'));
    const draft={...value,text:wrapped.value,textFormat:'links',author:'artist',authorProfile:'https://x.com/artist',shareSource:'https://fixupx.com/a/status/123',authorLinkText:'Author: {author}',authorLinkTarget:'profile',signatureText:'Our channel',signatureUrl:'https://t.me/channel',embedTarget:'signature',embedSmall:true,embedAbove:false};
    const caption=P.render(draft);assert(caption.text.startsWith('Hello 🎨 & <art>!'));assert(caption.text.endsWith('Our channel'));assert(caption.html.includes('href="https://x.com/artist">Author: artist</a>'));assert(caption.html.endsWith('<a href="https://t.me/channel">Our channel</a>'));assert(caption.text.length<caption.html.length);
    assert.equal(P.authorTarget({...draft,authorLinkTarget:'post'}),value.source);assert.equal(P.authorTarget({...draft,authorLinkTarget:'share'}),draft.shareSource);assert.equal(P.authorTarget({...draft,authorProfile:''}),value.source);
    assert.deepEqual(caption.linkPreview,{is_disabled:false,url:draft.signatureUrl,prefer_small_media:true,prefer_large_media:false,show_above_text:false});
    assert.deepEqual(P.previewOptions({...draft,embedTarget:'none',hideLinkPreview:false}),{is_disabled:true});assert.deepEqual(P.previewOptions({...draft,signatureUrl:''}),{is_disabled:true});
    assert(P.render({...draft,signatureUrl:''}).html.endsWith('Our channel'));
    assert(P.render({...draft,textFormat:'plain'}).text.startsWith(wrapped.value),'legacy plain text keeps markup literal');
    assert.throws(()=>P.edits({text:'x',includeSource:true,channel:CHAT,delivery:'media',signatureUrl:'javascript:bad'}),/POST_LINK_INVALID/);
    assert.equal(P.edits({text:'x',includeSource:true,channel:CHAT,delivery:'media',authorLinkText:'*****',creditMode:'raw_url'}).creditMode,'linked_author','restored custom labels select the effective credit mode');
    const linked=P.wrapLink('art',0,3,'https://example.org/art#section',"Artist's #art").value;
    const moved=P.extractTags(linked+' #outside #outside',true);assert.deepEqual(moved.tags,['#outside']);assert.equal(moved.text,linked);assert.equal(P.inline(moved.text).parts[0].url,'https://example.org/art#section');
  }
  console.log('PASS posting209 links: safe flat anchors, selection boundaries, visible caption, source/profile/share targets and channel signature');
  const database=idb(),store=MediaLatchPosts.database(database),files=new Map();let seq=200,valid=true,now=10000,failRemove=false;
  const uuid=()=> '00000000-0000-4000-8000-'+String(++seq).padStart(12,'0');
  const engine=MediaLatchPosting.create({store,id:uuid,now:()=>now,verify:async i=>valid&&files.get(i.id)?.size===i.size,remove:async i=>{if(failRemove)throw Error('STORAGE_FAILED');files.delete(i)}});
  await store.change(id,()=>({id,state:'draft',text:'caption',includeSource:false,channel:CHAT,delivery:'media',items:[],revision:1,updatedAt:now}));
  let p=await engine.reserve(id,{name:'translated.png',size:4,mime:'image/png'},1),lease=p.upload;files.set(lease.id,new Blob(['png!']));
  assert.equal(p.items.length,0);await assert.rejects(engine.remove(id),/POST_BUSY/);
  p=await engine.commit(id,lease.id);assert.equal(p.items[0].id,lease.id);assert.equal(p.text,'caption');
  const old=p.items[0];p=await engine.reserve(id,{name:'bad.png',size:4,mime:'image/png',replace:old.id},p.revision);files.set(p.upload.id,new Blob(['bad!']));valid=false;
  await assert.rejects(engine.commit(id,p.upload.id),/POST_FILE_INVALID/);assert.equal((await store.get(id)).items[0].id,old.id);assert(files.has(old.id));valid=true;
  p=await store.get(id);await assert.rejects(engine.reserve(id,{name:'../bad.png',size:1,mime:'image/png'},p.revision),/POST_INVALID/);
  p=await engine.reserve(id,{name:'edited.png',size:5,mime:'image/png',replace:old.id},p.revision);files.set(p.upload.id,new Blob(['png!!']));failRemove=true;
  p=await engine.commit(id,p.upload.id);assert.equal(p.items[0].name,'edited.png');assert.equal(p.garbage[0].id,old.id);assert(files.has(old.id));failRemove=false;await engine.list();assert(!files.has(old.id));assert.equal((await store.get(id)).garbage.length,0);
  p=await store.get(id);const next=await engine.reserve(id,{name:'pending.png',size:10,mime:'image/png'},p.revision);files.set(next.upload.id,new Blob(['temporary']));now+=900001;await engine.list();assert.equal((await store.get(id)).upload,undefined);assert(!files.has(next.upload.id));
  console.log('PASS file editing: reserved worker ids, byte quota, failed replacement preserves original, cleanup debt and abandoned-lease recovery');
  {
    const selectionStore=MediaLatchPosts.database(idb()),bytes=new Map(),items=[1,2].map(()=>({id:'job-post-'+uuid(),state:'ready',name:'photo.png',mime:'image/png',size:4}));let refuseRemoval=false;
    for(const item of items)bytes.set(item.id,new Blob(['png!']));
    await selectionStore.change(id,()=>({id,state:'draft',text:'Keep caption',includeSource:false,channel:CHAT,delivery:'document',publishMode:'text',items,excludedItems:[items[0].id],revision:1,updatedAt:now}));
    const editing=MediaLatchPosting.create({store:selectionStore,id:uuid,now:()=>now,verify:async i=>bytes.get(i.id)?.size===i.size,remove:async key=>bytes.delete(key)});
    const selectedRuntime=MediaLatchPostRuntime.create({store:selectionStore,now:()=>now,request:async(action,m)=>{assert.equal(action,'STAGING_REMOVE');if(refuseRemoval)throw Error('STORAGE_FAILED');bytes.delete(m.id);return {success:true};}});
    let current=await editing.reserve(id,{name:'replacement.png',size:4,mime:'image/png',replace:items[0].id},1),newId=current.upload.id;
    bytes.set(newId,new Blob(['png!']));current=await editing.commit(id,newId);
    const {createPosts}=await import('../ui/src/core/posts.js'),controller=createPosts({runtime:{sendMessage:async m=>{assert.equal(m.action,'POSTS_LIST');return {success:true,drafts:[await selectionStore.get(id)]};}}});
    await controller.load();let reopened=controller.store.getState().drafts[0];
    assert.deepEqual(reopened.excludedItems,[newId]);assert.equal(reopened.items[0].id,newId);assert(!bytes.has(items[0].id));assert.equal(reopened.delivery,'document');assert.equal(reopened.publishMode,'text');assert.equal(reopened.text,'Keep caption');
    assert.deepEqual(MediaLatchPosts.selectedItems(reopened).map(i=>i.id),[items[1].id]);
    refuseRemoval=true;await assert.rejects(selectedRuntime.dropItem(id,newId,current.revision),/STORAGE_FAILED/);
    current=await selectionStore.get(id);assert.deepEqual(current.excludedItems,[newId]);assert(current.items.some(i=>i.id===newId));assert(bytes.has(newId));
    refuseRemoval=false;await selectedRuntime.dropItem(id,newId,current.revision);await controller.load();reopened=controller.store.getState().drafts[0];controller.dispose();
    assert.deepEqual(reopened.excludedItems,[]);assert.deepEqual(reopened.items.map(i=>i.id),[items[1].id]);assert(!bytes.has(newId));assert.equal(reopened.delivery,'document');assert.equal(reopened.publishMode,'text');
    console.log('PASS mass217: excluded replacements stay excluded across controller reload; failed removal retains the reference, successful removal prunes it durably; text-only keeps document delivery');
  }
  // Expiry must claim the exact lease before deleting bytes; a commit or a later reservation cannot be swept by a stale list.
  {
    const raceStore=MediaLatchPosts.database(idb()),bytes=new Map();let release,removing,verify,checked;
    const removed=new Promise(r=>removing=r),verifyStarted=new Promise(r=>checked=r);
    const race=MediaLatchPosting.create({store:raceStore,id:uuid,now:()=>now,verify:async()=>{checked();return new Promise(r=>verify=r)},remove:async key=>{removing();await new Promise(r=>release=r);bytes.delete(key)}});
    await raceStore.change(id,()=>({id,state:'draft',items:[],revision:1,updatedAt:now}));
    const reserved=await race.reserve(id,{name:'race.png',size:4,mime:'image/png'},1),key=reserved.upload.id;bytes.set(key,new Blob(['png!']));
    const commit=race.commit(id,key);await verifyStarted;now+=900001;
    const sweep=race.list();await removed;
    verify(true);await assert.rejects(commit,/POST_CHANGED/);
    await assert.rejects(race.commit(id,key),/POST_CHANGED/);
    await assert.rejects(race.reserve(id,{name:'later.png',size:4,mime:'image/png'},(await raceStore.get(id)).revision),/POST_CHANGED/);
    assert.equal((await raceStore.get(id)).items.length,0);assert(bytes.has(key));
    release();await sweep;assert(!bytes.has(key));
    const later=await race.reserve(id,{name:'later.png',size:4,mime:'image/png'},(await raceStore.get(id)).revision);
    assert.equal((await raceStore.get(id)).upload.id,later.upload.id);
    // The inverse ordering: once the verified item wins the transaction, an old expired snapshot cannot claim it.
    const originalAll=raceStore.all;let stale=true;
    raceStore.all=async()=>stale?(stale=false,[{...reserved,upload:{...reserved.upload,createdAt:0}}]):originalAll();
    await race.list();assert.equal((await raceStore.get(id)).upload.id,later.upload.id);
  }
  console.log('PASS lease races: expiry excludes an in-flight commit and cannot delete a newer upload reservation');
  const runtime=MediaLatchPostRuntime.create({store,id:uuid,status:async()=>({providers:[{id:'telegram',state:'connected',channel:CHAT}]}),now:()=>now});
  p=await store.get(id);await runtime.save(id,{...MediaLatchPosts.edits({...p,translator:'Translator'}),translator:'Translator'},p.revision);
  const fresh=await runtime.begin();assert.equal(fresh.translator,'Translator');assert.equal(await store.translator('-1009999999999'),null);
  await assert.rejects(runtime.reorder(id,['forged'],(await store.get(id)).revision),/POST_INVALID/);
  p=await store.get(id);const reordered=await runtime.reorder(id,p.items.map(i=>i.id).reverse(),p.revision);assert.equal(reordered.items.length,p.items.length);
  console.log('PASS defaults and edits: private per-channel translator, exact media permutation and revision guards');
  {
    const localeStore=MediaLatchPosts.database(idb());let language='ru';
    const localized=MediaLatchPostRuntime.create({store:localeStore,id:uuid,status:async()=>({providers:[]}),preferences:{get:async()=>({uiLanguage:language})}});
    const draft=await localized.begin();assert.equal(draft.language,'ru');
    language='en';assert.equal((await localized.begin()).language,'en');
    const saved=await localized.save(draft.id,{...MediaLatchPosts.edits(draft),text:'Edited after switching UI'},draft.revision);assert.equal(saved.language,'ru');
    const restarted=MediaLatchPostRuntime.create({store:localeStore,request:async action=>{assert.equal(action,'STAGING_POST_LIST');return {drafts:await localeStore.all()};}});assert.equal((await restarted.list()).find(p=>p.id===draft.id).language,'ru');
    console.log('PASS draft language: initialized once from UI preference; saved edits and worker reload preserve the draft language');
  }
  // UI205: defaults persist locally, per-channel overrides win, and completed jobs supply trusted credits.
  const defaultsDb=idb(),defaultsStore=MediaLatchPosts.database(defaultsDb);
  const defaults={postingTranslatorDefault:'Default credit',keepOtherPreference:true},prefs={get:async()=>({...defaults}),remove:async keys=>{for(const key of keys)delete defaults[key];}};
  const defaultsRuntime=MediaLatchPostRuntime.create({store:defaultsStore,id:uuid,status:async()=>({providers:[]}),preferences:prefs,now:()=>now});
  const noChannel=await defaultsRuntime.begin();assert.equal(noChannel.translator,'Default credit');
  await defaultsRuntime.save(noChannel.id,{...MediaLatchPosts.edits(noChannel),translator:'Updated credit'},noChannel.revision);assert.equal((await defaultsStore.channelDefaults()).translator,'Updated credit');assert.deepEqual(defaults,{keepOtherPreference:true});
  let channel='-1009999999999';
  const channelDefaults=MediaLatchPostRuntime.create({store:defaultsStore,id:uuid,preferences:prefs,status:async()=>({providers:[{id:'telegram',state:'connected',channel}]})});
  const emptyCredit=await channelDefaults.begin();await channelDefaults.save(emptyCredit.id,{...MediaLatchPosts.edits(emptyCredit),translator:''},emptyCredit.revision);
  channel=CHAT;const otherCredit=await channelDefaults.begin();await channelDefaults.save(otherCredit.id,{...MediaLatchPosts.edits(otherCredit),translator:'Updated credit'},otherCredit.revision);
  channel='-1009999999999';assert.equal((await channelDefaults.begin()).translator,'');
  channel='-1009999999998';assert.equal((await channelDefaults.begin()).translator,'Updated credit');
  console.log('PASS translator defaults: explicit empty channel credit survives another channel update; only a missing preference falls back');
  {
    const a=await channelDefaults.begin(),style={...MediaLatchPosts.edits(a),authorLinkText:'*****',signatureText:'Channel A',signatureUrl:'https://t.me/a',embedTarget:'signature',embedSmall:false,embedAbove:true};
    await channelDefaults.save(a.id,style,a.revision);const aChannel=channel;
    channel='-1009999999997';const b=await channelDefaults.begin();assert.equal(b.signatureText,'');assert.equal(b.authorLinkText,'');
    await channelDefaults.save(b.id,{...MediaLatchPosts.edits(b),signatureText:'Channel B'},b.revision);
    channel=aChannel;const restored=await channelDefaults.begin();assert.equal(restored.signatureText,'Channel A');assert.equal(restored.embedAbove,true);assert.equal(restored.embedSmall,false);assert.equal(restored.authorLinkText,'*****');
    await channelDefaults.save(restored.id,{...MediaLatchPosts.edits(restored),signatureText:'',signatureUrl:''},restored.revision);assert.equal((await channelDefaults.begin()).signatureText,'');
    const broken=MediaLatchPostRuntime.create({store:defaultsStore,id:uuid,status:async()=>({providers:[]}),preferences:prefs});
    const p=await broken.begin();
    defaultsDb.onPut=value=>{if(value.id==='post-defaults-v1')defaultsDb.fail=true;};
    const saved=await broken.save(p.id,{...MediaLatchPosts.edits(p),text:'Keep edit'},p.revision);assert.equal(saved.defaultsError,'POST_DEFAULTS_FAILED');assert.equal((await defaultsStore.get(p.id)).revision,saved.revision);assert.equal((await defaultsStore.get(p.id)).text,'Keep edit');defaultsDb.onPut=null;
  }
  {
    const migrationDb=idb(),migrationStore=MediaLatchPosts.database(migrationDb);
    const legacy={postingChannelDefaults:{[CHAT]:{signatureText:'Private signature'},invalid:{signatureText:'Ignore'}},postingTranslatorDefault:'Translator',safePreference:true};
    let refuseCleanup=true;
    const preferences={get:async()=>({...legacy}),remove:async keys=>{if(refuseCleanup)throw Error('STORAGE_FAILED');for(const key of keys)delete legacy[key];}};
    const reconnect=()=>MediaLatchPostRuntime.create({store:migrationStore,preferences,target:async()=>({}),status:async()=>({providers:[]})});
    const migrating=reconnect();migrationDb.fail=true;
    await assert.rejects(migrating.migrateDefaults(),/STORAGE_FAILED/);
    assert.equal(legacy.postingChannelDefaults[CHAT].signatureText,'Private signature');
    assert.equal((await migrating.defaults(CHAT)).signatureText,'Private signature');
    assert.deepEqual(Object.keys((await migrationStore.channelDefaults()).channels),[CHAT]);
    await migrating.saveDefaults(CHAT,{signatureText:'Edited privately'});
    refuseCleanup=false;const restarted=reconnect();
    assert.equal((await restarted.defaults(CHAT)).signatureText,'Edited privately');
    assert.equal((await restarted.defaults('')).translator,'Translator');
    assert.deepEqual(legacy,{safePreference:true});
    console.log('PASS package B migration: aborted IDB write keeps legacy data; interrupted cleanup never reimports old values');
  }
  console.log('PASS posting209 defaults: isolated channel styles, explicit clearing and draft retention when preferences fail');
  {
    require('../lib/feedback');
    const captured=await defaultsRuntime.begin({source:'https://x.com/home',collecting:true});
    await defaultsStore.change(captured.id,p=>{p.source='https://x.com/proven/status/123';return p});
    await defaultsRuntime.finish(captured.id);const complete=await defaultsStore.get(captured.id);
    assert.equal(complete.shareSource,'https://fixupx.com/proven/status/123');assert.equal(MediaLatchPosts.authorTarget({...complete,authorLinkTarget:'share'}),complete.shareSource);
    let denied=false;const fallback=MediaLatchPostRuntime.create({store:defaultsStore,id:uuid,status:async()=>({providers:[]}),preferences:{get:async()=>{if(denied)throw Error('STORAGE_FAILED');return {}}}});
    const pending=await fallback.begin({source:'https://x.com/proven/status/456',collecting:true});denied=true;await fallback.finish(pending.id);const done=await defaultsStore.get(pending.id);
    assert.equal(done.collecting,false);assert(!fallback.collecting.has(pending.id));assert.equal(done.shareSource,done.source,'unreadable optional mirror preferences fall back to canonical proof');
    delete globalThis.ImageSaverFeedback;
  }
  console.log('PASS posting209 captured source: share target is derived from final worker-proven post before opening the editor');
  const fromFile=await defaultsRuntime.fromSave({state:'complete',postUrl:'https://x.com/original/status/123',author:{id:'original',name:'Original Artist'}});
  assert.equal(fromFile.author,'Original Artist');assert.equal(fromFile.source,'https://x.com/original/status/123');assert.equal(fromFile.creditMode,'linked_author');assert.equal(fromFile.translator,'Updated credit');assert.equal(fromFile.items.length,0);
  for(const job of [null,{state:'failed'},{state:'complete',archived:true}])await assert.rejects(defaultsRuntime.fromSave(job),/POST_FILE_INVALID/);
  // Exercise the actual message branch, not a duplicate dispatcher. Renderer metadata never supplies a source or authority.
  const commands=fs.readFileSync(require.resolve('../worker/posting_commands.js'),'utf8'),start=commands.indexOf("  if(m.action==='POSTS_FROM_SAVE')"),end=commands.indexOf("  if(m.action==='POSTS_COUNT')",start);
  const handler=vm.runInNewContext('(function(m,sender,respond){const own=sender?.id===chrome.runtime.id,url=sender.url?.split(/[?#]/)[0];'+commands.slice(start,end)+'})',{chrome:{runtime:{id:'own',getURL:p=>'chrome-extension://own/'+p}},posts:{fromSave:async job=>{assert.equal(job.postUrl,'https://x.com/trusted/status/1');return fromFile;}},downloadManager:{preview:()=>null},downloadManagerSnapshot:async()=>({jobs:[{id:'job-owned',op:'op-owned',state:'complete',postUrl:'https://x.com/trusted/status/1'}]})});
  const ask=(m,sender)=>new Promise(resolve=>handler(m,sender,resolve));
  const request={action:'POSTS_FROM_SAVE',id:'job-owned',op:'op-owned',postUrl:'https://untrusted.invalid/',author:{name:'fake'}};
  assert.equal((await ask(request,{id:'own',url:'chrome-extension://own/popup/quick.html'})).success,true);
  for(const sender of [{id:'foreign',url:'chrome-extension://own/popup/quick.html'},{id:'own',url:'https://x.com/'},{id:'own',url:'chrome-extension://own/popup/preview.html'}])assert.equal((await ask(request,sender)).error,'FORBIDDEN');
  assert.equal((await ask({...request,op:'forged'},{id:'own',url:'chrome-extension://own/popup/popup.html'})).success,false);
  const overlayCalls=[],captureContext={posts:{begin:async()=>({id:fromFile.id})},postOverlays:{open:async(id,sender)=>overlayCalls.push({kind:'overlay',id,sender})},openPostingEditor:async id=>overlayCalls.push({kind:'manager',id}),logInlinePosting:()=>{},crypto};
  vm.createContext(captureContext);
  vm.runInContext(fs.readFileSync(require.resolve('../worker/posting_overlay.js'),'utf8'),captureContext);
  const bg=fs.readFileSync(require.resolve('../background.js'),'utf8');
  vm.runInContext(bg.slice(bg.indexOf('const postingCaptures='),bg.indexOf('function inlineCloudPage(')),captureContext);
  const capture={saveTarget:'draft',postSource:'https://x.com/a/status/1'};await captureContext.captureInlineDestination(capture);assert.equal(overlayCalls[0].kind,'overlay');await captureContext.captureInlineDestination(capture);assert.equal(overlayCalls.length,1);
  await captureContext.captureInlineDestination({...capture,postManager:true});assert.equal(overlayCalls[1].kind,'manager');
  console.log('PASS UI205 saved-file draft admission: exact owned completed job, no renderer URL authority, local credit default and no automatic publication');
  let sent=[],saved={},loading,removed,proof=true;const c={runtime:{id:'own',getURL:p=>'chrome-extension://own/'+p},storage:{session:{get:async()=>saved,set:async v=>{saved=v}}},scripting:{executeScript:async()=>{}},tabs:{get:async()=>({url:'https://x.com/a/status/123'}),sendMessage:async(tab,m)=>{sent.push(m);return {success:proof}},onRemoved:{addListener:f=>removed=f},onUpdated:{addListener:f=>loading=f}}};
  const overlay=MediaLatchPostOverlay.create(c),sender={tab:{id:7,url:'https://x.com/a/status/123'},url:'https://x.com/a/status/123'};await overlay.open(id,sender);const token=sent.find(m=>m.action==='MEDIALATCH_POST_SHOW').token;
  const frame={id:'own',url:'chrome-extension://own/popup/preview.html#post:'+token,tab:{id:7},frameId:2,documentId:'child'};
  assert.equal(await overlay.authorize({token},frame),id);
  for(const overrides of [{id:'foreign'},{url:'https://x.com/'},{tab:{id:8}},{frameId:0},{documentId:'replaced'}])await assert.rejects(overlay.authorize({token},{...frame,...overrides}),/FORBIDDEN/);
  await assert.rejects(overlay.authorize({token:'00000000-0000-4000-8000-000000000000'},frame),/FORBIDDEN/);proof=false;await assert.rejects(overlay.authorize({token},frame),/FORBIDDEN/);proof=true;
  const removeCalls=[],presetCalls=[],listenerStart=commands.lastIndexOf('if(chrome.runtime?.onMessage?.addListener)',start);
  const listenerEnd=commands.indexOf('\n});',end)+4;
  let onMessage;
  c.runtime.onMessage={addListener:f=>{onMessage=f}};
  vm.runInNewContext(commands.slice(listenerStart,listenerEnd),{chrome:c,MediaLatchPosts,postOverlays:overlay,posts:{remove:async(...args)=>removeCalls.push(args),savePreset:async(...args)=>{presetCalls.push(args);return {items:[],defaults:{}};}}});
  const remove={action:'POSTS_REMOVE',id,token,revision:9};
  const removeRequest=(m,sender=frame)=>new Promise(resolve=>onMessage(m,sender,resolve));
  for(const m of [{...remove,id:fromFile.id},{...remove,id:undefined},{...remove,revision:'9'},{...remove,token:'00000000-0000-4000-8000-000000000000'}]){
    assert.equal((await removeRequest(m)).error,'FORBIDDEN');
  }
  assert.equal((await removeRequest(remove,{...frame,documentId:'replaced'})).error,'FORBIDDEN');
  assert.deepEqual(removeCalls,[]);
  assert.equal((await removeRequest(remove)).success,true);
  assert.deepEqual(removeCalls,[[id,9,'draft']]);
  const manager={id:'own',url:'chrome-extension://own/popup/popup.html'};
  assert.equal((await removeRequest({action:'POSTS_REMOVE',id},manager)).error,'POST_INVALID');
  assert.equal((await removeRequest({action:'POSTS_REMOVE',id,revision:9},manager)).success,true);
  assert.equal((await removeRequest({action:'POSTS_REMOVE',id,revision:9,publishedOnly:true},manager)).success,true);
  assert.deepEqual(removeCalls,[[id,9,'draft'],[id,9,'any'],[id,9,'published']]);
  for(const action of ['POSTS_PRESET_SAVE','POSTS_PRESET_REMOVE','POSTS_PRESET_DEFAULT'])assert.equal((await removeRequest({action,token,id,revision:9})).error,'FORBIDDEN');
  assert.equal(presetCalls.length,0);
  assert.equal((await removeRequest({action:'POSTS_PRESET_CREATE',token,id,revision:9,presetId:'must-not-forward',name:'Style',channel:CHAT,value:{text:'must-be-stripped-by-service'}})).success,true);
  assert.equal(presetCalls[0][0].presetId,undefined);assert.equal(presetCalls[0][1].id,id);assert.equal(presetCalls[0][1].revision,9);
  assert.equal((await removeRequest({action:'POSTS_PRESET_CREATE',token,id:fromFile.id,revision:9})).error,'FORBIDDEN');
  await overlay.close(token);await assert.rejects(overlay.authorize({token},frame),/FORBIDDEN/);assert(sent.some(m=>m.action==='MEDIALATCH_POST_HIDE'));
  await overlay.open(id,sender);const second=sent.filter(m=>m.action==='MEDIALATCH_POST_SHOW').at(-1).token;loading(7,{status:'loading'});await new Promise(r=>setImmediate(r));await assert.rejects(overlay.authorize({token:second},frame),/FORBIDDEN/);
  console.log('PASS embedded capability: exact draft/tab/frame document, parent proof, close/navigation invalidation and no generic CRUD access');
})().catch(e=>{console.error(e);process.exitCode=1});
