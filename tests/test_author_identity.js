// Persistent account identity: exact selected-post ownership, string precision and durable metadata.
// Synthetic metadata/DOM/storage only; live and installed-browser acceptance are separate.
const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
require('../lib/feedback.js');require('../worker/feedback_tracker.js');require('../worker/download_manager.js');require('../lib/sites.js');const FB=ImageSaverFeedback;
assert.equal(FB.safeAuthor('x',{site:'x',id:'Old_Name',userId:'18446744073709551615'}).userId,'18446744073709551615');
for(const userId of ['18446744073709551616','0','01','-2','1e10',1234567890123456789,'https://evil.test'])assert.equal(FB.safeAuthor('x',{site:'x',id:'alice',userId}).userId,undefined);
for(const [site,id,userId] of [['reddit','artist','t2_abc12'],['pixiv','12345','12345'],['vk','alias','-12345'],['instagram','artist','12345678901234567890'],['tiktok','artist','12345678901234567890'],['redgifs','artist','confirmed_account_12']])assert.equal(FB.safeAuthor(site,{site,id,userId}).userId,userId);
assert.equal(FB.safeAuthor('pixiv',{site:'pixiv',id:'12345',userId:'99999'}).userId,'12345');
assert.equal(FB.safeAuthor('vk',{site:'vk',id:'-12345',userId:'99999'}).userId,'-12345');
assert.equal(FB.mergeAuthor({site:'x',id:'old',userId:'123'}, {site:'x',id:'new',userId:'123'}).id,'new');
assert.equal(FB.mergeAuthor({site:'x',id:'old',userId:'123'}, {site:'x',id:'old'}).userId,'123');
assert.equal(FB.sameAuthor({site:'x',id:'old',userId:'123'}, {site:'x',id:'new',userId:'123'}),true);
assert.equal(FB.sameAuthor({site:'x',id:'old',userId:'123'}, {site:'x',id:'old',userId:'456'}),false);
const code=fs.readFileSync('worker/download_paths.js','utf8');
const sandbox={console,URL,FeedbackLib:FB,MediaLatchSites,setTimeout,clearTimeout};vm.createContext(sandbox);vm.runInContext(code+';globalThis.readIdentity=readXAccountIdentity;globalThis.selectedIdentity=selectedXAccount;',sandbox);
function anchor(handle,postId,tweet){return {parentElement:null,getAttribute:()=>`https://x.com/${handle}/status/${postId}`,__reactProps$test:{tweet}};}
const tweet=(id,userId,handle)=>({rest_id:id,core:{user_results:{result:{rest_id:userId,legacy:{screen_name:handle}}}}});
const post='2108779775812927788',uid='1122334455667788990';
let anchors=[anchor('alice',post,tweet(post,uid,'alice'))];sandbox.document={querySelectorAll:()=>anchors};
assert.equal(sandbox.readIdentity(post,'alice').userId,uid);
anchors=[anchor('alice',post,{...tweet('999','555','neighbor'),quoted_status_result:{result:tweet(post,uid,'alice')}})];assert.equal(sandbox.readIdentity(post,'alice').userId,uid);
anchors=[anchor('alice',post,tweet('999',uid,'alice'))];assert.equal(sandbox.readIdentity(post,'alice'),null);
anchors=[anchor('alice',post,tweet(post,uid,'bob'))];assert.equal(sandbox.readIdentity(post,'alice'),null);
anchors=[anchor('alice',post,tweet(post,uid,'alice')),anchor('alice',post,tweet(post,'555','alice'))];assert.equal(sandbox.readIdentity(post,'alice'),null);
anchors=[anchor('alice',post,tweet(post,1122334455667788990,'alice'))];assert.equal(sandbox.readIdentity(post,'alice'),null);
(async()=>{
 let injected; sandbox.chrome={scripting:{executeScript:async x=>{injected=x;return [{documentId:'doc-1',result:{userId:uid,handle:'alice'}}];}}};
 const a=await sandbox.selectedIdentity({authorDocumentId:'doc-1'},{id:7},{authorPostUrl:`https://x.com/alice/status/${post}`,tweetId:post});assert.equal(a.userId,uid);assert.equal(injected.world,'MAIN');assert.deepEqual(Array.from(injected.target.documentIds),['doc-1']);
 injected=null;const legacy=await sandbox.selectedIdentity({},{id:7},{authorPostUrl:`https://x.com/alice/status/${post}`});assert.equal(legacy.userId,undefined);assert.equal(injected,null);
 sandbox.chrome.scripting.executeScript=async()=>[{documentId:'other-document',result:{userId:uid,handle:'alice'}}];assert.equal((await sandbox.selectedIdentity({authorDocumentId:'doc-1'},{id:7},{authorPostUrl:`https://x.com/alice/status/${post}`})).userId,undefined);
 let stored={jobs:[{id:'identity39',op:'op-identity39',site:'x',filename:'identity.jpg',state:'complete',author:{site:'x',id:'old',userId:uid}}],paused:true,batches:[]},serial=0;
 const deps={store:{get:async()=>structuredClone(stored),set:async x=>{stored=structuredClone(x);}},id:()=>String(++serial),sleep:async()=>{}};
 let manager=MediaLatchDownloads.createManager(deps);await manager.ready;
 assert.equal((await manager.list()).jobs[0].author.userId,uid);
 const batch=await manager.openBatch('x',2);await manager.bindSlot({id:batch,i:0},'batch-op-1');await manager.bindSlot({id:batch,i:1},'batch-op-2');
 await manager.setAuthor('batch-op-1',{site:'x',id:'old',userId:uid});await manager.setAuthor('batch-op-2',{site:'x',id:'renamed',userId:uid});
 assert.equal((await manager.list()).batches[0].author.userId,uid);
 manager=MediaLatchDownloads.createManager(deps);await manager.ready;assert.equal((await manager.list()).batches[0].author.userId,uid);
 await manager.setAuthor('batch-op-2',{site:'x',id:'renamed',userId:'555'});assert.equal((await manager.list()).batches[0].author,undefined);
 const storage={};const trackerDeps={storage:{get:async k=>storage[k],set:async(k,v)=>{storage[k]=structuredClone(v);}},now:()=>1700000000000,genId:()=> 'op-identity39',getDownloadItem:async()=>null,peekEarlyTerminal:()=>undefined,notify:async()=>{},log:()=>{}};
 let tracker=ImageSaverFeedbackTracker.createTracker(trackerDeps);
 const op=await tracker.begin({site:'x',pageUrl:'https://x.com/old/status/'+post,author:{site:'x',id:'old',userId:uid}});
 await tracker.stage(op,'resolving',{author:{site:'x',id:'old'}});await tracker.flush();
 tracker=ImageSaverFeedbackTracker.createTracker(trackerDeps);const record=(await tracker.list()).find(r=>r.id===op);assert.equal(record.author.userId,uid);
 const publicReport=JSON.stringify(FB.buildReport(record));assert(!publicReport.includes(uid));
 console.log('PASS persistent author identity validation, exact post binding, ambiguity, precision and document pinning');
})().catch(e=>{console.error(e);process.exitCode=1});
