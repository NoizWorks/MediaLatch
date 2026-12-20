const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
require('../lib/thumbnails.js');
require('../lib/i18n.js');
async function main(){
  for(const strings of Object.values(ImageSaverI18n.STRINGS))assert(strings['data.cacheThumbnailUsage'].includes('{size}'),'thumbnail usage retains the measured-size placeholder in every locale');
  const {activityBuckets}=await import('../ui/src/core/activity.js');
  const {smoothPath}=await import('../ui/src/core/chart-path.js');
  assert.equal(smoothPath([],84),'');
  assert.equal(smoothPath([[0,84],[10,84]],84),'M0 84 C4.5 84 5.5 84 10 84');
  const coordinates=[[0,90],[10,84],[20,8],[30,84],[40,84]],path=smoothPath(coordinates,84);
  assert.equal((path.match(/ C/g)||[]).length,coordinates.length-1);
  const segments=[...path.matchAll(/C([^C]+)/g)].map(match=>match[1].trim().split(/\s+/).map(Number));
  for(let i=0;i<segments.length;i++){
    const [x0,inputY0]=coordinates[i],y0=Math.min(84,inputY0),[a,b,c,d,x1,y1]=segments[i];
    assert.equal(x1,coordinates[i+1][0]);assert.equal(y1,Math.min(84,coordinates[i+1][1]));
    assert.equal(a,x0+(x1-x0)*.45);assert.equal(c,x0+(x1-x0)*.55);assert.equal(b,y0);assert.equal(d,y1);
    for(let step=0;step<=100;step++){const t=step/100,q=1-t,y=q*q*q*y0+3*q*q*t*b+3*q*t*t*d+t*t*t*y1;assert(y<=84+1e-10&&y>=Math.min(y0,y1)-1e-10&&y<=Math.max(y0,y1)+1e-10,'a zero plateau or spike never overshoots its measured endpoints')}
  }
  const beforeTZ=process.env.TZ;process.env.TZ='America/New_York';
  try {
    const day=time=>{const d=new Date(time);return d.getFullYear()*10000+(d.getMonth()+1)*100+d.getDate()};
    for(const [date,hours] of [['2026-03-08T18:00:00-04:00',23],['2026-11-01T18:00:00-05:00',25]]){
      const now=Date.parse(date),days=activityBuckets(null,'7d',now);
      assert.equal(days.length,7);assert.equal((days.at(-1).end-days.at(-1).start)/3600000,hours);
      assert(days.every((b,i)=>!i || days[i-1].end===b.start),'calendar days stay contiguous across DST');
      const first=days[0].start,last=days.at(-1).start;
      const daily={
        [day(first)]:{x:{count:1,knownBytes:10,measuredCount:1,videoBytes:0}},
        [day(first-1)]:{x:{count:1,knownBytes:10,measuredCount:1,videoBytes:0}},
        [day(last)]:{x:{count:4,knownBytes:40,measuredCount:2,videoBytes:30}},
      };
      const buckets=activityBuckets({daily},'7d',now),current=buckets.at(-1);
      assert.equal(buckets[0].count,1);assert.equal(current.count,4);assert.equal(current.bytes,40);assert.equal(current.videoBytes,30);assert.equal(current.known,2,'missing and estimated bytes never become measured zero');
      assert.equal(activityBuckets({daily},'7d',now,'vk').reduce((n,b)=>n+b.count,0),0);
      const hours24=activityBuckets(null,'24h',now);assert.equal(hours24.length,24);assert(hours24.every(b=>b.end-b.start===3600000));
    }
    const now=Date.parse('2026-11-01T02:00:00-05:00');
    const counts=[1,2].map(count=>({x:{count,knownBytes:0,measuredCount:0,videoBytes:0}}));
    const hourly=Object.fromEntries(['2026-11-01T01:00:00-04:00','2026-11-01T01:00:00-05:00'].map((date,i)=>[Date.parse(date),counts[i]]));
    assert.deepEqual(activityBuckets({hourly},'24h',now).slice(-3).map(b=>b.count),[1,2,0],'the two repeated local hours stay distinct');
    assert.equal(activityBuckets(null,'30d',now).length,30);
  }finally{if(beforeTZ===undefined)delete process.env.TZ;else process.env.TZ=beforeTZ}

  const T=MediaLatchThumbnails,MIB=1024*1024,idb=require('./helpers/idb.cjs')(),cache=T.originals(idb),previousChrome=global.chrome;
  let limit=1024,failGet=false,failSet=false,writes=0,holdRead=null,reads=0;
  const storage={get:async defaults=>{reads++;if(failGet)throw Error('STORAGE_READ');const snapshot=limit;if(holdRead){const hold=holdRead;holdRead=null;await hold()}return {...defaults,[T.CACHE_LIMIT_KEY]:snapshot}},set:async values=>{if(failSet)throw Error('STORAGE_WRITE');limit=values[T.CACHE_LIMIT_KEY];writes++}};
  global.chrome={storage:{local:storage}};
  try {
    await cache.put('job-init','op-init',new Blob(['abc']),'image/png');
    const db=await new Promise(resolve=>{const q=idb.open('medialatch-original-previews');q.onsuccess=()=>resolve(q.result)});
    const seed=async(n,old=false)=>new Promise((resolve,reject)=>{const tx=db.transaction('files','readwrite'),s=tx.objectStore('files');tx.oncomplete=resolve;tx.onabort=reject;for(let i=0;i<n;i++)s.put({id:'job-size-'+i,op:'op-'+i,createdAt:Date.now()-i-(old?31*86400000:0),file:{size:120*MIB,type:'image/png'}})});
    await seed(5);await cache.trim();assert.equal((await cache.stats()).count,6,'1 GiB retains 600 MiB plus the tiny original');
    limit=512;await cache.trim();assert.equal((await cache.stats()).bytes,480*MIB+3,'lower cap trims oldest originals');
    limit=null;await seed(12);await cache.trim();assert.equal((await cache.stats()).count,13,'unbounded bytes retain files above 1 GiB');
    await seed(12,true);await cache.trim();assert.equal((await cache.stats()).count,1,'unbounded bytes still enforce 30 days');
    failGet=true;await assert.rejects(cache.put('job-no-pref','op',new Blob(['x']),'image/png'));assert.equal((await cache.stats()).count,1,'failed preference read does not delete existing cache');failGet=false;

    await cache.clear();limit=1024;await seed(4);
    const locks={tail:Promise.resolve(),request(name,work){assert.equal(name,'medialatch-original-previews');const pending=this.tail.then(work);this.tail=pending.catch(()=>{});return pending}};
    const realm=()=>vm.runInNewContext(fs.readFileSync('lib/thumbnails.js','utf8')+';MediaLatchThumbnails.originals(idb)',{idb,chrome:global.chrome,navigator:{locks}});
    const offscreenCache=realm(),workerCache=realm();
    let releaseRead,readStarted;const started=new Promise(resolve=>readStarted=resolve);
    holdRead=()=>{readStarted();return new Promise(resolve=>releaseRead=resolve)};
    const inserting=offscreenCache.put('job-race','op-race',{size:120*MIB,slice:()=>({size:120*MIB,type:'image/png'})},'image/png');await started;
    limit=512;const beforeTrim=reads,lowering=workerCache.trim();await Promise.resolve();await Promise.resolve();
    try {assert.equal(reads,beforeTrim,'the cap read and IDB commit share one lane across offscreen and worker realms')}finally{releaseRead()}
    await Promise.all([inserting,lowering]);assert((await cache.stats()).bytes<=512*MIB,'a stale-budget insert cannot outlive the lower-cap prune');

    const source=fs.readFileSync('worker/download_commands.js','utf8'),start=source.indexOf("    if(action==='PREVIEW_CACHE_INFO'"),end=source.indexOf("    if (action === 'DATA_BACKUP'",start);assert(start>0&&end>start);
    const sandbox={MediaLatchThumbnails:T,indexedDB:idb,previewCacheMutations:Promise.resolve(),thumbnailCache:{stats:async()=>({bytes:10,count:1}),clear:async()=>{}},chrome:{storage:{local:storage},runtime:{id:'own',getURL:p=>'chrome-extension://own/'+p,sendMessage:async()=>{}}}};
    vm.createContext(sandbox);vm.runInContext('handler=(message,sender,sendResponse)=>{const action=message.action;'+source.slice(start,end)+'}',sandbox);
    const ask=(message,page='popup/popup.html')=>new Promise(resolve=>sandbox.handler(message,{id:'own',url:'chrome-extension://own/'+page},resolve));
    const result=await ask({action:'PREVIEW_CACHE_LIMIT',limit:10240});assert.equal(result.success,true);assert.equal(result.limit,10240);assert.equal(result.thumbnailBytes,10);
    const before=writes;for(const invalid of [-1,0,1000,'1024',undefined])assert.equal((await ask({action:'PREVIEW_CACHE_LIMIT',limit:invalid})).success,false);assert.equal(writes,before);
    assert.equal((await ask({action:'PREVIEW_CACHE_LIMIT',limit:null},'popup/quick.html')).error,'FORBIDDEN');assert.equal(writes,before,'popup cannot alter cache policy');
    failSet=true;assert.equal((await ask({action:'PREVIEW_CACHE_LIMIT',limit:512})).success,false);assert.equal(limit,10240);failSet=false;
    await Promise.all([ask({action:'PREVIEW_CACHE_LIMIT',limit:1024}),ask({action:'PREVIEW_CACHE_LIMIT',limit:null})]);assert.equal(limit,null);
  }finally{if(previousChrome===undefined)delete global.chrome;else global.chrome=previousChrome}
  console.log('PASS Overview pulse: calendar/DST buckets, dedupe, real-byte coverage, cache caps/age, trusted sender, failed persistence and serialized updates');
}
main().catch(error=>{console.error(error);process.exitCode=1});
