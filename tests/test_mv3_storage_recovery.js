// Recovery regressions: production components, deterministic injected failures; native evidence is separate.
'use strict';
const assert=require('node:assert/strict');
require('../lib/feedback.js');require('../worker/download_manager.js');require('../worker/feedback_tracker.js');
const FB=ImageSaverFeedback,tests=[];let failed=0;
const test=(name,fn)=>tests.push([name,fn]);
test('manager retries a rejected initial read without replacing unread jobs or exporting',async()=>{
 let unavailable=true,reads=0,writes=0,exports=0;
 let stored={paused:true,jobs:[{id:'held',op:'op-held',site:'x',filename:'held.png',state:'complete',received:42,total:42,prepared:false,source:'',exportUrl:'',downloadId:73}],batches:[]};
 const manager=MediaLatchDownloads.createManager({store:{get:async()=>{reads++;if(unavailable)throw Error('READ_UNAVAILABLE');return structuredClone(stored)},set:async v=>{writes++;stored=structuredClone(v)}},id:()=> 'unexpected',sleep:async()=>{},export:async()=>{exports++;throw Error('Unexpected export')}});
 await assert.rejects(manager.ready,/READ_UNAVAILABLE/);assert.equal(writes,0);unavailable=false;
 const results=await Promise.all([manager.list(),manager.list()]);assert.equal(reads,2);assert.equal(results[0].jobs[0].downloadId,73);assert.equal(results[1].jobs[0].state,'complete');assert.equal(stored.jobs[0].id,'held');assert.equal(exports,0);
});
test('manager retries only final startup commit after a transient write rejection',async()=>{
 let reads=0,writes=0,unavailable=true;
 const manager=MediaLatchDownloads.createManager({store:{get:async()=>{reads++;return {jobs:[],batches:[],paused:true}},set:async()=>{writes++;if(unavailable)throw Error('WRITE_UNAVAILABLE')}},id:()=> 'unused',sleep:async()=>{}});
 await assert.rejects(manager.ready,/WRITE_UNAVAILABLE/);unavailable=false;
 assert.equal((await manager.list()).paused,true);assert.equal(reads,1);assert.equal(writes,2);
});
for(const backend of ['native','directory'])test('feedback retries temporary '+backend+' outcome lookup on next access',async()=>{
 let unavailable=true,lookups=0,delivered=0;
 const id='op-deferred-'+backend,now=1700000000000;
 const record={id,createdAt:now,updatedAt:now,state:'saving',site:'x',filename:'held.png',filenameKind:'intended',downloadId:backend==='native'?73:null};
 const data={[ImageSaverFeedbackTracker.STORAGE_KEY]:{v:FB.SCHEMA_VERSION,ops:[record]}};
 const lookup=async()=>{lookups++;if(unavailable)throw Error('LOOKUP_UNAVAILABLE');return {state:'complete',id:73,filename:'actual.png',fileSize:42,output:{type:'pic',ext:'.png',evidence:'verified_mime',mime:'image/png',sizeBytes:42,sizeKind:'measured'}}};
 const deps={storage:{get:async k=>structuredClone(data[k]),set:async(k,v)=>{data[k]=structuredClone(v)}},now:()=>now+1000,genId:()=> 'op-new',getDownloadItem:lookup,...(backend==='directory'?{getFileExportItem:lookup}:{}),onFinished:async()=>{delivered++},notify:async()=>{},log:()=>{}};
 let tracker=ImageSaverFeedbackTracker.createTracker(deps);await tracker.ready();assert.equal((await tracker.get(id)).state,'saving');unavailable=false;
 assert.equal((await tracker.get(id)).state,'complete');await tracker.flush();assert.equal(delivered,1);
 assert.equal((await tracker.get(id)).filename,'actual.png');assert.equal(delivered,1);
 tracker=ImageSaverFeedbackTracker.createTracker(deps);await tracker.ready();await tracker.flush();assert.equal((await tracker.get(id)).state,'complete');assert.equal(delivered,1);assert(lookups>=2);
});
for(const backend of ['native','directory'])for(const fault of ['lookup','receipt','recoverAttempt','attach','complete','commit'])test('manager resumes '+backend+' startup after '+fault+' failure without replaying completed work',async()=>{
 let unavailable=true,reads=0,writes=0,exports=0,initialized=0;const calls={},receipts=new Map();
 const jobs=['settled','interrupted'].map((id,i)=>{
  const downloadId=backend==='native'?73+i:'file:'+id,exportUrl='blob:owned-'+id;
  receipts.set(downloadId,{id:downloadId,url:exportUrl,state:'complete',filename:'actual-'+id+'.png'});
  return {id,op:'op-'+id,site:'x',filename:id+'.png',state:'exporting',prepared:true,source:'https://media.test/'+id+'?signature=EXACT',exportUrl,downloadId,total:42,batch:{id:'batch-held',i},...(backend==='directory'?{directoryId:'chosen'}:{})};
 });
 let stored={paused:true,jobs,batches:[{id:'batch-held',site:'x',createdAt:1,slots:jobs.map(j=>({s:'active',job:j.id,op:j.op}))}]};
 const invoke=(name,id)=>{
  if(unavailable && fault===name && id==='interrupted')throw Error('RESTORE_UNAVAILABLE');
  const key=name+':'+id;calls[key]=(calls[key]||0)+1;
 };
 const deps={store:{get:async()=>{reads++;return structuredClone(stored)},set:async value=>{writes++;if(unavailable && fault==='commit')throw Error('RESTORE_UNAVAILABLE');stored=structuredClone(value)}},
  search:async(id)=>{const job=jobs.find(j=>j.downloadId===id);invoke((calls['lookup:'+job.id]||0)?'receipt':'lookup',job.id);return receipts.get(id)},
  remove:async id=>invoke('remove',id),recoverAttempt:async j=>{invoke('recoverAttempt',j.id);return 'recovered-'+j.id},attach:async j=>invoke('attach',j.id),complete:async j=>invoke('complete',j.id),
  initialized:()=>{initialized++},id:()=> 'unexpected',sleep:async()=>{},export:async()=>{exports++;throw Error('Unexpected export')}};
 const manager=MediaLatchDownloads.createManager(deps);
 await assert.rejects(manager.ready,/RESTORE_UNAVAILABLE/);assert.equal(initialized,0);assert.equal(exports,0);
 await assert.rejects(manager.list(),/RESTORE_UNAVAILABLE/);assert.equal(initialized,0);
 unavailable=false;
 const results=await Promise.all([manager.list(),manager.list(),manager.ready.then(()=>manager.list())]);
 assert.equal(reads,1,'partially reconciled jobs must not be replaced by stale disk state');assert.equal(initialized,1);assert.equal(exports,0);
 for(const state of results){assert.equal(state.paused,true);assert.equal(state.jobs.length,2);assert.equal(state.batches[0].saved,2);assert(state.jobs.every(j=>j.state==='complete' && j.filename==='actual-'+j.id+'.png'));assert(!JSON.stringify(state).includes('signature=EXACT'));}
 for(const id of ['settled','interrupted']){
  for(const name of ['recoverAttempt','attach','complete','remove'])assert.equal(calls[name+':'+id],1,name+' must not replay after a later successful checkpoint');
  const saved=stored.jobs.find(j=>j.id===id);assert.equal(saved.op,'recovered-'+id);assert.equal(saved.source,'');assert.equal(saved.exportUrl,'');assert.equal(saved.prepared,false);assert.equal(saved.downloadId,backend==='native'?(id==='settled'?73:74):'file:'+id);
 }
 assert.equal(writes,fault==='commit'?3:1);
});
test('manager retries a stop failure while retaining the earlier queued feedback attempt',async()=>{
 let unavailable=true,reads=0,attempts=0,stops=0,failed=0,exports=0;
 let stored={paused:true,batches:[],jobs:[{id:'queued',op:'old',filename:'queued.png',state:'queued',prepared:false,source:'https://media.test/a?signature=EXACT'},{id:'receiving',op:'op-receiving',filename:'partial.png',state:'receiving',prepared:false,source:'https://media.test/b'}]};
 const manager=MediaLatchDownloads.createManager({store:{get:async()=>{reads++;return structuredClone(stored)},set:async value=>{stored=structuredClone(value)}},recoverAttempt:async()=>{attempts++;return 'fresh-op'},stop:async()=>{stops++;if(unavailable)throw Error('STOP_UNAVAILABLE')},remove:async()=>{},failed:async()=>{failed++},id:()=> 'unexpected',sleep:async()=>{},export:async()=>{exports++}});
 await assert.rejects(manager.ready,/STOP_UNAVAILABLE/);unavailable=false;await manager.list();
 assert.equal(reads,1);assert.equal(attempts,1);assert.equal(stops,2);assert.equal(exports,0);assert.equal(stored.jobs[0].op,'fresh-op');assert.equal(stored.jobs[0].state,'queued');assert.equal(stored.jobs[1].error,'WORKER_RESTARTED');assert.equal(failed,0);
});
test('manager retries a failed directory outcome callback before exposing completed startup',async()=>{
 let unavailable=true,reports=0,initialized=0,writes=0;
 const job={id:'directory-failed',op:'op-directory',filename:'held.png',state:'exporting',prepared:true,source:'https://media.test/a',exportUrl:'blob:held',downloadId:'file:directory-failed',directoryId:'chosen'};
 const manager=MediaLatchDownloads.createManager({store:{get:async()=>({jobs:[structuredClone(job)],paused:true,batches:[]}),set:async()=>{writes++}},search:async()=>({id:job.downloadId,state:'interrupted',error:'DIRECTORY_WRITE_FAILED'}),remove:async()=>{},failed:async()=>{if(unavailable)throw Error('REPORT_UNAVAILABLE');reports++},initialized:()=>{initialized++},sleep:async()=>{}});
 await assert.rejects(manager.ready,/REPORT_UNAVAILABLE/);assert.equal(writes,0);assert.equal(initialized,0);unavailable=false;
 const state=await manager.list();assert.equal(state.jobs[0].state,'failed');assert.equal(state.jobs[0].error,'DIRECTORY_WRITE_FAILED');assert.equal(reports,1);assert.equal(writes,1);assert.equal(initialized,1);
});

for(const backend of ['native','directory'])test('manager retries '+backend+' completion after a lost callback reply without duplicate history',async()=>{
 const data={},now=1700000000000;let finished=0,notified=0,callbacks=0,attaches=0,exports=0;
 const receipt={id:backend==='native'?91:'file:ack-held',url:'blob:ack-held',filename:'actual.png',state:'complete',fileSize:42};
 const trackerDeps={storage:{get:async k=>structuredClone(data[k]),set:async(k,v)=>{data[k]=structuredClone(v)}},now:()=>now,genId:()=> 'op-ack',getDownloadItem:async()=>receipt,onFinished:async()=>{finished++},notify:async()=>{notified++},log:()=>{}};
 let tracker=ImageSaverFeedbackTracker.createTracker(trackerDeps);await tracker.ready();
 const op=await tracker.begin({sourceUrl:'https://media.test/held.png',site:'x',expectedType:'image'});await tracker.stage(op,'saving');
 const output={mime:'image/png',type:'pic',evidence:'verified_mime',sizeBytes:42,sizeKind:'measured'};
 let stored={paused:true,batches:[],jobs:[{id:'ack-held',op,site:'x',filename:'held.png',state:'exporting',prepared:true,source:'https://media.test/held.png',exportUrl:receipt.url,downloadId:receipt.id,total:42,mime:'image/png',...(backend==='directory'?{directoryId:'chosen'}:{})}]};
 const manager=MediaLatchDownloads.createManager({store:{get:async()=>structuredClone(stored),set:async value=>{stored=structuredClone(value)}},search:async()=>receipt,remove:async()=>{},recoverAttempt:async j=>j.op,
  attach:async j=>{attaches++;return backend==='native'?tracker.attachDownload(j.op,j.downloadId,{output}):tracker.stage(j.op,'saving',{output})},
  complete:async(j,item)=>{callbacks++;if(backend==='native')await tracker.downloadTerminal(j.downloadId,'complete');else await tracker.completeFile(j.op,item,output);if(callbacks===1)throw Error('CALLBACK_REPLY_LOST')},
  sleep:async()=>{},export:async()=>{exports++}});
 await assert.rejects(manager.ready,/CALLBACK_REPLY_LOST/);await tracker.flush();assert.equal(finished,1);
 const result=await manager.list();await tracker.flush();assert.equal(result.jobs[0].state,'complete');assert.equal(callbacks,2);assert.equal(attaches,1);assert.equal(exports,0);assert.equal(finished,1);assert.equal(notified,1);
 assert.equal((await tracker.get(op)).state,'complete');assert.equal(stored.jobs[0].op,op);assert.equal(stored.jobs[0].source,'');
 tracker=ImageSaverFeedbackTracker.createTracker(trackerDeps);await tracker.ready();await tracker.flush();assert.equal(finished,1);assert.equal((await tracker.get(op)).state,'complete');
});

(async()=>{for(const [name,fn] of tests){try{await fn();console.log('PASS '+name)}catch(e){failed++;console.error('FAIL '+name+'\n'+e.stack)}}console.log((tests.length-failed)+'/'+tests.length+' recovery checks passed');if(failed)process.exitCode=1;})().catch(e=>{console.error(e);process.exitCode=1});
