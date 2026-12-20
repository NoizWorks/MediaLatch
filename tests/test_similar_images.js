const assert=require('node:assert/strict');
require('../lib/thumbnails.js');require('../offscreen/thumbnails.js');
(async()=>{
  const {still,hashPixels}=MediaLatchThumbnailDecoder;
  const pixels=new Uint8Array(9*8*4);
  for(let y=0;y<8;y++)for(let x=0;x<9;x++){const i=(y*9+x)*4;pixels[i]=pixels[i+1]=pixels[i+2]=255-x*20;pixels[i+3]=255;}
  assert.equal(hashPixels(pixels),'ffffffffffffffff');pixels.fill(0);assert.equal(hashPixels(pixels),'0000000000000000','transparent pixels composite to white');
  const sig=Buffer.from([137,80,78,71,13,10,26,10]);
  const chunk=name=>Buffer.concat([Buffer.alloc(4),Buffer.from(name),Buffer.alloc(4)]);
  assert(await still(new Blob([sig,chunk('IEND')]),'image/png'));
  assert(!await still(new Blob([sig,chunk('acTL'),chunk('IEND')]),'image/png'));
  assert(!await still(new Blob([sig,Buffer.from([0,0,0,5,73,69,78,68])]),'image/png'));
  assert(!await still(new Blob(['GIF89a']),'image/gif'));assert(!await still(new Blob(['video']),'video/mp4'));assert(!await still(new Blob(['avif']),'image/avif'));
  const idb=require('./helpers/idb.cjs')(),store=MediaLatchThumbnails.database(idb),webp='data:image/webp;base64,'+Buffer.from('RIFF1234WEBPsample').toString('base64');
  const jobs=[{id:'job-a',op:'a',state:'complete',filename:'a.jpg'},{id:'job-b',op:'b',state:'complete',filename:'b.jpg'},{id:'job-c',op:'c',state:'complete',filename:'c.jpg'},{id:'job-old',op:'current',state:'complete'},{id:'job-wait',op:'wait',state:'exporting'},{id:'job-archive',op:'archive',state:'complete',archived:true}];
  for(const [id,op,hash] of [['job-a','a','0000000000000000'],['job-b','b','0000000000000003'],['job-c','c','0000000000000001'],['job-old','old','0000000000000000'],['job-wait','wait','0000000000000000'],['job-archive','archive','0000000000000000']])await store.put({id,op,hash,data:webp,createdAt:1});
  const cache=MediaLatchThumbnails.create({store,belongs:async(id,op)=>jobs.some(j=>j.id===id&&j.op===op),id:()=> 'token',acquire:()=>1,release:()=>{},changed:()=>{}});
  assert.deepEqual(await cache.similar('job-a','a',jobs),[{id:'job-c',op:'c',filename:'c.jpg',distance:1},{id:'job-b',op:'b',filename:'b.jpg',distance:2}]);
  assert.deepEqual(await cache.similar('job-a','wrong',jobs),[]);assert.deepEqual(await cache.similar('job-wait','wait',jobs),[]);
  const moreJobs=[], fingerprints=[];
  let random=0x12345678;
  for(let i=0;i<80;i++){
    random=(Math.imul(random,1664525)+1013904223)>>>0;
    const hash=i<25 ? (1n<<BigInt(i%10)).toString(16).padStart(16,'0') : (BigInt(random)<<32n | BigInt((random^0x5a5a5a5a)>>>0)).toString(16).padStart(16,'0');
    const j={id:'job-r'+String(i).padStart(2,'0'),op:'r'+i,state:'complete',filename:i+'.jpg'};
    moreJobs.push(j);fingerprints.push({id:j.id,op:j.op,hash,data:webp,createdAt:1});
  }
  for(const [suffix,hash] of [['ten','00000000000003ff'],['eleven','00000000000007ff'],['bad','000000000000000A'],['missing',undefined]]){
    const j={id:'job-'+suffix,op:suffix,state:'complete',filename:suffix};moreJobs.push(j);fingerprints.push({id:j.id,op:j.op,hash,data:webp,createdAt:1});
  }
  for(const row of fingerprints)await store.put(row);
  const allJobs=[...jobs,...moreJobs];
  const reference=fingerprints.filter(row=>/^[0-9a-f]{16}$/.test(row.hash)).map(row=>{
    let bits=BigInt('0x'+row.hash),distance=0;while(bits){distance++;bits&=bits-1n;}
    const j=moreJobs.find(item=>item.id===row.id);return {id:j.id,op:j.op,filename:j.filename,distance};
  }).filter(row=>row.distance<=10);
  reference.push({id:'job-c',op:'c',filename:'c.jpg',distance:1},{id:'job-b',op:'b',filename:'b.jpg',distance:2});
  reference.sort((a,b)=>a.distance-b.distance || a.id.localeCompare(b.id));
  assert.deepEqual(await cache.similar('job-a','a',allJobs),reference.slice(0,20),'deterministic hashes preserve distances, ties and top-20');
  const boundaries=await cache.similar('job-a','a',[jobs[0],...moreJobs.filter(j=>['job-ten','job-eleven','job-bad','job-missing'].includes(j.id))]);
  assert.deepEqual(boundaries,[{id:'job-ten',op:'ten',filename:'ten',distance:10}],'threshold is inclusive and malformed hashes are excluded');
  const token=cache.begin('job-a','a');await cache.finish(token,webp,null);assert.equal((await store.get('job-a')).hash,'0000000000000000','gallery refresh preserves fingerprint');
  await cache.forget('job-c');assert.equal((await cache.similar('job-a','a',jobs)).length,1);
  const fs=require('node:fs'),vm=require('node:vm'),source=fs.readFileSync('worker/download_jobs.js','utf8').replace(/\r\n/g,'\n');
  const start=source.indexOf("if(chrome.runtime?.onMessage?.addListener)chrome.runtime.onMessage.addListener((m,sender,respond)=>{\n  if(m?.action==='THUMBNAIL_RESULT')"),end=source.indexOf('downloadManager?.ready.catch',start);let listener;
  const context={chrome:{runtime:{id:'ext',getURL:p=>'chrome-extension://ext/'+p,onMessage:{addListener:f=>listener=f}}},thumbnailCache:cache,downloadManager:{list:async()=>({jobs})}};
  vm.runInNewContext(source.slice(start,end),context);
  const call=(m,sender)=>new Promise(resolve=>{if(listener(m,sender,resolve)===false)resolve(null)}),req={action:'SIMILAR_IMAGES',id:'job-a',op:'a'};
  assert.equal((await call(req,{id:'ext',url:'https://site.test',tab:{id:1}})).success,false);
  assert.equal((await call(req,{id:'ext',url:'chrome-extension://ext/offscreen.html'})).success,false);
  const result=await call(req,{id:'ext',url:'chrome-extension://ext/popup/popup.html'});assert.equal(result.success,true);assert.equal(result.matches.length,1);
  console.log('PASS similar: dHash, alpha, animation exclusion, identity, saved-job fencing, deletion, private cache and trusted IPC');
})().catch(e=>{console.error(e);process.exitCode=1});
