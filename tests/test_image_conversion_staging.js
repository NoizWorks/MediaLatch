'use strict';
const assert=require('node:assert/strict');
require('../lib/media_sources.js');require('../offscreen/staging.js');require('../worker/download_manager.js');
const png=Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),Buffer.alloc(50)]), webp=Buffer.concat([Buffer.from('RIFFxxxxWEBP'),Buffer.alloc(30)]);
const wait=()=>new Promise(r=>setTimeout(r,5));
(async()=>{
 const files=new Map(),urls=[];
 const dir={getDirectoryHandle:async()=>dir,getFileHandle:async(id,{create}={})=>{
  if(!files.has(id)){if(!create)throw Object.assign(Error('missing'),{name:'NotFoundError'});files.set(id,new Blob());}
  return {getFile:async()=>files.get(id),createWritable:async()=>{let data=[];return {write:async x=>data.push(x),close:async()=>files.set(id,new Blob(data)),abort:async()=>{}}}};
 },removeEntry:async id=>{files.delete(id)}};
 let conversions=0;
 globalThis.MediaLatchImageConvert={convert:async(file,format)=>{conversions++;assert.equal(file.type,'image/webp');assert.equal(format,'auto');return new Blob([png],{type:'image/png'});}};
 const d={directory:async()=>dir,origin:'chrome-extension://test',fetch:async()=>new Response(webp),sniff:p=>p[0]===137?'image/png':'image/webp',malformed:()=>false,url:b=>{urls.push(b);return 'blob:test/'+urls.length},revoke:()=>{}};
 const s=MediaLatchStaging.createStaging(d),job={id:'job-copy',source:'https://media.test/x',expectedMime:'image/webp'};
 let result=await s.stage(job);assert.equal(result.mime,'image/webp');assert.equal(conversions,0);assert.equal(files.has(job.id+'.image'),false);await s.remove(job.id);
 result=await s.stage({...job,imageConversion:'auto'});assert.deepEqual([result.mime,result.size,result.converted],['image/png',png.length,true]);
 assert.deepEqual(Buffer.from(await files.get(job.id).arrayBuffer()),webp);
 const restart=MediaLatchStaging.createStaging(d);assert(await restart.verify(job.id,png.length,'image/png',undefined,true));
 await restart.fileUrl(job.id,'image/png',undefined,true);assert.deepEqual(Buffer.from(await urls.at(-1).arrayBuffer()),png);
 await restart.remove(job.id);assert.equal(files.size,0);
 for(const [error,expected] of [['CONVERT_UNSUPPORTED','CONVERT_UNSUPPORTED'],['unexpected decoder details','CONVERT_FAILED']]){
  globalThis.MediaLatchImageConvert.convert=async()=>{throw Error(error)};
  result=await s.stage({...job,imageConversion:'auto'});assert.deepEqual([result.mime,result.converted,result.conversionFallback],['image/webp',undefined,expected]);await s.remove(job.id);
 }
 let state={jobs:[],paused:false},exported,verified;
 const deps={store:{get:async()=>structuredClone(state),set:async value=>{state=structuredClone(value)}},id:()=> 'one',sleep:wait,
  stage:async j=>{assert.equal(j.imageConversion,'auto');return {size:png.length,mime:'image/png',converted:true}},verify:async j=>{verified=j.converted;return true},
  fileUrl:async(id,mime,j)=>{assert.equal(j.converted,true);return 'blob:owned'},remove:async()=>{},abort:async()=>{},stop:async()=>{},
  export:async(url,name,j)=>{exported={name,mime:j.mime,total:j.total,converted:j.converted};return 1},
  search:async()=>({id:1,state:'complete',filename:exported.name})};
 const manager=MediaLatchDownloads.createManager(deps);await manager.ready;
 await manager.enqueue({url:'https://media.test/x.webp',filename:'folder/name.webp'},{imageConversion:'auto'});
 for(let i=0;i<100 && !exported;i++)await wait();
 assert.deepEqual(exported,{name:'folder/name.png',mime:'image/png',total:png.length,converted:true});
 for(let i=0;i<100 && state.jobs[0]?.state!=='complete';i++)await wait();
 const recovered={...state,paused:true,jobs:[{...state.jobs[0],state:'queued',prepared:true,error:'',exportUrl:''}]};state=recovered;
 const manager2=MediaLatchDownloads.createManager(deps);await manager2.ready;assert.equal(verified,true);
 state={jobs:[{...recovered.jobs[0],state:'queued',prepared:false,source:'https://media.test/x.webp',filename:'folder/name.png',sourceFilename:'folder/name.webp',exportUrl:''}],paused:false};
 deps.stage=async()=>({size:webp.length,mime:'image/webp'});deps.fileUrl=async()=> 'blob:original';
 exported=null;const manager3=MediaLatchDownloads.createManager(deps);await manager3.ready;
 for(let i=0;i<100 && !exported;i++)await wait();
 assert.deepEqual(exported,{name:'folder/name.webp',mime:'image/webp',total:webp.length,converted:false});

 console.log('PASS conversion staging: opt-in, sibling/original, fallback, restart verification, output URL and queue metadata');
})().catch(e=>{console.error(e);process.exitCode=1});
