'use strict';
// Cloud providers: the production Drive / Yandex clients and the exporter against fake servers that follow the vendors' documented contracts.
const assert=require('node:assert/strict');
const crypto=require('node:crypto');
for(const f of ['folder_path','cloud_destination','cloud_http','cloud_drive','cloud_yandex','cloud_export'])require('../lib/'+f);
const {memoryStore,driveServer,yandexServer,json}=require('./helpers/cloud_fakes.cjs');
const C=MediaLatchCloud;
const ISSUER='123456-abcdefgh.apps.googleusercontent.com',YID='a'.repeat(32);
const MIB=1048576;
const blobOf=(n,seed=7)=>new Blob([Buffer.alloc(n,seed)]);
const sha=async blob=>crypto.createHash('sha256').update(Buffer.from(await blob.arrayBuffer())).digest('hex');
const until=async fn=>{for(let n=0;n<400;n++){const v=await fn();if(v)return v;await new Promise(r=>setTimeout(r,2));}throw Error('timed out');};
const dest=(provider,account)=>({kind:'cloud',provider,account:account||(provider==='google_drive'?'perm-1':'ya-1'),issuer:provider==='google_drive'?ISSUER:YID,root:C.ROOT[provider]});
const job=(n,provider,size,filename='SavedImages/author/photo.png')=>({id:'job-'+n,op:'op-'+n,filename,total:size,mime:'image/png',destination:dest(provider)});

function rig({server,provider,store=memoryStore(),files=new Map(),put,token,now}){
  const tokens=[];
  const exporter=MediaLatchCloudExport.createCloudExporter({store,FolderPath:ImageSaverFolderPath,file:async (id,converted)=>{const f=files.get(converted?id+'.image':id);if(!f)throw Error('NotFoundError');return f;},
    fetch:server.fetch,sleep:async()=>{},put,digest:b=>crypto.subtle.digest('SHA-256',b),now,
    token:token||(async(p,a,i,force)=>{tokens.push({p,a,i,force});return provider==='google_drive'?'ya29.fake-access-token-value':'y0_valid_token_value_1234567890';})});
  return {exporter,store,files,tokens,add(id,blob){files.set(id,blob);}};
}
const finish=async(r,id)=>until(async()=>{const i=await r.exporter.search('cloud:'+id);return i.state!=='in_progress'?i:null;});

(async()=>{
  // ---- destination object, vendor endpoints and path rules ----
  {
    assert(C.validDestination(dest('google_drive')) && C.validDestination(dest('yandex_disk')));
    for(const bad of [null,{},{...dest('google_drive'),kind:'local'},{...dest('google_drive'),root:'Downloads'},{...dest('google_drive'),account:'a b'},{...dest('google_drive'),issuer:''},{...dest('google_drive'),extra:1},{kind:'cloud',provider:'google_drive',account:'x',root:'MediaLatch'},{...dest('yandex_disk'),provider:'dropbox'}])assert(!C.validDestination(bad),JSON.stringify(bad));
    assert.deepEqual(C.publicDestination(dest('google_drive')),{kind:'cloud',provider:'google_drive'},'pages see the provider only, never account or issuer');
    assert(C.apiUrl('google_drive','https://www.googleapis.com/drive/v3/files?q=1') && C.apiUrl('google_drive','https://www.googleapis.com/upload/drive/v3/files'));
    for(const url of ['http://www.googleapis.com/drive/v3/files','https://www.googleapis.com.evil.test/drive/v3/files','https://user:p@www.googleapis.com/drive/v3/files','https://www.googleapis.com:444/drive/v3/files','https://www.googleapis.com/oauth2/v1/tokeninfo','https://evil.test/drive/v3/files'])assert(!C.apiUrl('google_drive',url),url);
    assert(C.apiUrl('google_tokeninfo','https://oauth2.googleapis.com/tokeninfo') && !C.apiUrl('google_tokeninfo','https://oauth2.googleapis.com/tokeninfo/x') && !C.apiUrl('google_drive','https://oauth2.googleapis.com/tokeninfo'));
    assert(C.driveSession('https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&upload_id=AbC_123-xyz'));
    assert(C.driveSession('https://www.googleapis.com/upload/drive/v3/files?upload_id=AbC_123-xyz&upload_protocol=resumable'));
    const liveShape='https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&upload_id='+'A'.repeat(111)+'&session_crd='+'c'.repeat(83);
    assert(C.driveSession(liveShape),'recorded Google response shape, synthetic credentials');
    for(const value of ['', 'x'.repeat(1025), 'foreign/value', 'value%0A'])assert(!C.driveSession(liveShape.replace(/session_crd=.*$/,'session_crd='+value)),'bounded credential alphabet');
    assert(!C.driveSession(liveShape+'&session_crd=duplicate'),'session credential cannot be duplicated');
    assert(C.driveSession('https://www.googleapis.com/upload/drive/v3/files?fields=id%2Cname&supportsAllDrives=true&alt=json&uploadType=resumable&upload_id=AbC_123-xyz'));
    for(const suffix of ['&upload_id=other123456','&upload_protocol=media','&access_token=secret','&fields=https://evil.test','&supportsAllDrives=yes'])assert(!C.driveSession('https://www.googleapis.com/upload/drive/v3/files?upload_protocol=resumable&upload_id=AbC_123-xyz'+suffix),suffix);
    for(const url of ['https://evil.test/upload/drive/v3/files?uploadType=resumable&upload_id=AbC_123-xyz','https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&upload_id=AbC_123-xyz&x=1','https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable','https://www.googleapis.com/upload/drive/v3/files?uploadType=media&upload_id=AbC_123-xyz','https://u:p@www.googleapis.com/upload/drive/v3/files?uploadType=resumable&upload_id=AbC_123-xyz'])assert(!C.driveSession(url),url);
    assert(C.yandexUpload('https://uploader1d.dst.yandex.net/upload-target/abc?x=1') && C.yandexUpload('https://uploader29g.disk.yandex.net/upload-target/abc'));
    for(const url of ['https://uploader1d.dst.yandex.net:8443/upload-target/a','http://uploader1d.dst.yandex.net/upload-target/a','https://evil.test/upload-target/a','https://uploader1d.dst.yandex.net.evil.test/upload-target/a','https://u:p@uploader1d.dst.yandex.net/upload-target/a','https://yandex.net/upload-target/a','https://uploader1d.dst.yandex.net/other/a','https://cloud-api.yandex.net/upload-target/a'])assert(!C.yandexUpload(url),url);
    assert.deepEqual(C.parts('SavedImages/a/b.png',ImageSaverFolderPath),['SavedImages','a','b.png']);
    for(const bad of ['','/abs/x.png','a//b.png','../x.png','a/./b.png','a/b\\c.png','x'.repeat(300)])assert.throws(()=>C.parts(bad,ImageSaverFolderPath),/INVALID_FILENAME/,bad);
    console.log('PASS destination object, exact vendor endpoints and relative-path rules');
  }

  // ---- Google Drive ----
  const driveRig=(o={})=>{const server=o.server||driveServer();return {server,...rig({server,provider:'google_drive',...o})};};
  {
    const r=driveRig(),copy=blobOf(321),j={...job('converted','google_drive',copy.size,'SavedImages/art.png'),converted:true};
    r.add(j.id,blobOf(1024));r.add(j.id+'.image',copy);
    const id=await r.exporter.write(j,'blob:converted');
    assert.equal((await finish(r,j.id)).state,'complete');
    assert.equal((await r.store.receipt(id)).converted,true);
    assert.equal([...r.server.files.values()].find(f=>f.name==='art.png')?.size,copy.size);
    await assert.rejects(r.exporter.write({...j,converted:false},'blob:wrong'),/INVALID_DESTINATION/);
  }
  {
    const r=driveRig(),size=4*MIB+13;r.add('job-1',blobOf(size));
    const id=await r.exporter.write(job(1,'google_drive',size),'blob:one');
    assert.equal(id,'cloud:job-1','a private cloud receipt id, never a native download id or a folder receipt');
    const done=await finish(r,'job-1');
    assert.equal(done.state,'complete');assert.equal(done.filename,'SavedImages/author/photo.png');assert.equal(done.fileSize,size);
    const s=r.server,upload=[...s.files.values()].find(f=>f.name==='photo.png');
    assert(upload && upload.size===size,'file stored with the exact size');
    const chain=[];for(let p=upload.parents[0];p&&p!=='root';p=s.files.get(p)?.parents?.[0])chain.unshift(s.files.get(p)?.name);
    assert.deepEqual(chain,['MediaLatch','SavedImages','author'],'the shared relative path is created beneath the application root');
    assert.equal(s.files.get(chain.length&&upload.parents[0]).mimeType,'application/vnd.google-apps.folder');
    assert.deepEqual(s.chunks,[[0,4*MIB-1,size],[4*MIB,size-1,size]],'chunks are 256 KiB multiples and follow the server offset');
    const init=s.log.find(q=>q.method==='POST'&&q.path==='/upload/drive/v3/files');
    assert.equal(JSON.parse(init.body).id,upload.id,'the id was pre-generated for idempotence');assert.equal(init.headers['x-upload-content-length'],String(size));
    for(const q of s.log){assert.equal(new URL(q.url).origin,'https://www.googleapis.com','only the exact vendor origin is contacted');assert.equal(q.credentials,'omit');assert.equal(q.redirect,'error');assert(/^Bearer /.test(q.headers.authorization));}
    assert(r.tokens.every(t=>t.p==='google_drive'&&t.a==='perm-1'&&t.i===ISSUER),'token requests name the pinned provider, account and issuer');
    const stored=await r.store.receipt('cloud:job-1');assert.equal(stored.state,'complete');assert(!JSON.stringify(stored).includes('ya29'),'no credential in the receipt');
    // second save of the same name: no overwrite, the free " (1)" name, and the known folders cost no creation request
    const posts=s.log.filter(q=>q.method==='POST'&&q.path==='/drive/v3/files').length;
    r.add('job-2',blobOf(1000));await r.exporter.write(job(2,'google_drive',1000),'blob:two');assert.equal((await finish(r,'job-2')).filename,'SavedImages/author/photo (1).png');
    assert.equal(s.log.filter(q=>q.method==='POST'&&q.path==='/drive/v3/files').length,posts,'cached folder ids are reused');
    assert.equal([...s.files.values()].filter(f=>f.name==='photo.png').length,1,'the existing file was not touched');
    console.log('PASS Drive: pre-generated id, exact path under the app root, chunked resumable upload, collision name, folder cache, no leakage');
  }
  {
    // concurrent saves into one new folder create it once; Unicode and quotes in names are escaped, never concatenated into the query unescaped
    const r=driveRig(),a="SavedImages/Автор O'Neil/фото 😀.png",b="SavedImages/Автор O'Neil/второй.png";
    r.add('job-1',blobOf(500));r.add('job-2',blobOf(600));
    await Promise.all([r.exporter.write(job(1,'google_drive',500,a),'blob:a'),r.exporter.write(job(2,'google_drive',600,b),'blob:b')]);
    assert.equal((await finish(r,'job-1')).state,'complete');assert.equal((await finish(r,'job-2')).state,'complete');
    assert.equal([...r.server.files.values()].filter(f=>f.name==="Автор O'Neil").length,1,'same-parent concurrent creation produced one folder');
    assert.equal([...r.server.files.values()].filter(f=>f.name==='MediaLatch').length,1,'and one application root');
    console.log('PASS Drive: serialized same-parent folder creation, Unicode / quote escaping');
  }
  {
    // stale cache: a trashed leaf folder is detected and rebuilt, never reused
    const r=driveRig();r.add('job-1',blobOf(500));await r.exporter.write(job(1,'google_drive',500),'blob:1');await finish(r,'job-1');
    const leaf=[...r.server.files.values()].find(f=>f.name==='author');leaf.trashed=true;
    r.add('job-2',blobOf(500));await r.exporter.write(job(2,'google_drive',500),'blob:2');
    const second=await finish(r,'job-2');assert.equal(second.state,'complete');
    const fresh=[...r.server.files.values()].filter(f=>f.name==='author'&&!f.trashed);assert.equal(fresh.length,1,'a live replacement folder');
    assert.deepEqual([...r.server.files.values()].find(f=>f.name==='photo (1).png'||(f.name==='photo.png'&&f.parents[0]===fresh[0].id)).parents,[fresh[0].id],'the file went into the live folder');
    console.log('PASS Drive: stale / trashed cached folder is revalidated and recreated');
  }
  for(const change of ['move','rename'])for(const movedName of ['author','SavedImages','MediaLatch']){
    const r=driveRig();r.add('job-1',blobOf(500));await r.exporter.write(job(1,'google_drive',500),'blob:1');await finish(r,'job-1');
    const moved=[...r.server.files.values()].find(f=>f.name===movedName);assert(moved);if(change==='move')moved.parents=['outside-folder-123'];else moved.name='renamed';
    r.add('job-2',blobOf(500));await r.exporter.write(job(2,'google_drive',500),'blob:2');const receipt=await finish(r,'job-2');assert.equal(receipt.state,'complete');
    let node=r.server.files.get((await r.store.receipt('cloud:job-2')).fileId);const seen=[];
    while(node){seen.push(node.id);node=r.server.files.get(node.parents?.[0]);}
    assert(!seen.includes(moved.id),'new upload must not follow the moved '+movedName+' cache');
    assert(seen.length>=4,'configured root and folder chain remain intact');
    console.log('PASS Drive: '+change+'d '+movedName+' is not reused outside the configured tree');
  }
  {
    // response lost after the server applied the FINAL chunk: reconciled by the id, no duplicate, no second upload
    const r=driveRig(),size=300000;r.add('job-1',blobOf(size));let lost=0;
    r.server.hook=async(req,pass)=>{if(req.method==='PUT'&&req.headers['content-range']?.startsWith('bytes 0-')&&!lost){lost++;await pass();throw new TypeError('network');}};
    await r.exporter.write(job(1,'google_drive',size),'blob:1');
    assert.equal((await finish(r,'job-1')).state,'complete');assert.equal([...r.server.files.values()].filter(f=>f.name==='photo.png').length,1,'exactly one file');
    assert.equal(r.server.chunks.length,1,'the chunk was applied once and not re-sent');
    console.log('PASS Drive: lost response after the final chunk resolved by the server state');
  }
  {
    // every follow-up request fails after the final chunk: the pre-generated id decides (GET), else the outcome stays uncertain and nothing is repeated
    for(const lookupWorks of [true,false]){
      const r=driveRig(),size=300000;r.add('job-1',blobOf(size));let applied=false;
      r.server.hook=async(req,pass)=>{
        if(req.method==='PUT'&&req.path==='/upload/drive/v3/files'){if(!applied){applied=true;await pass();}throw new TypeError('network');}
        if(!lookupWorks&&applied&&req.method==='GET'&&/^\/drive\/v3\/files\/gen/.test(req.path))throw new TypeError('network');
      };
      await r.exporter.write(job(1,'google_drive',size),'blob:1');const out=await finish(r,'job-1');
      if(lookupWorks)assert.equal(out.state,'complete');
      else{assert.equal(out.state,'unknown');assert.equal(out.error,'EXPORT_UNCERTAIN');
        await assert.rejects(r.exporter.write(job(1,'google_drive',size),'blob:1'),/EXPORT_UNCERTAIN/,'an unproven upload blocks a second one');
        r.server.hook=null;assert.equal((await r.exporter.search('cloud:job-1')).state,'complete','a later look finds the exact id and settles it');}
      assert.equal([...r.server.files.values()].filter(f=>f.name==='photo.png').length,1);
    }
    console.log('PASS Drive: ambiguous completion is reconciled by id; unprovable stays uncertain and is never repeated');
  }
  {
    // session expiry restarts with the SAME id; quota, rate limit and token errors map to distinct catalogue codes
    const r=driveRig(),size=200000;r.add('job-1',blobOf(size));let expired=0;
    r.server.hook=async req=>{if(req.method==='PUT'&&req.path==='/upload/drive/v3/files'&&!expired){expired++;return json(404,{});}};
    await r.exporter.write(job(1,'google_drive',size),'blob:1');assert.equal((await finish(r,'job-1')).state,'complete');
    const inits=r.server.log.filter(q=>q.method==='POST'&&q.path==='/upload/drive/v3/files').map(q=>JSON.parse(q.body).id);
    assert.equal(inits.length,2);assert.equal(inits[0],inits[1],'a new session reuses the receipt id');
    const cases=[[403,{error:{errors:[{reason:'storageQuotaExceeded'}]}},'CLOUD_QUOTA'],[403,{error:{errors:[{reason:'insufficientPermissions'}]}},'CLOUD_AUTH_FAILED'],[429,{},'CLOUD_RATE_LIMIT'],[500,{},'CLOUD_UNAVAILABLE']];
    for(const [status,body,code] of cases){
      const q=driveRig();q.add('job-1',blobOf(1000));q.server.hook=async req=>{if(req.method==='POST'&&req.path==='/upload/drive/v3/files')return json(status,body);};
      await q.exporter.write(job(1,'google_drive',1000),'blob:1');const out=await finish(q,'job-1');
      assert.equal(out.state,'interrupted');assert.equal(out.error,code,String(status));
      q.server.hook=null;await q.exporter.write(job(1,'google_drive',1000),'blob:1');assert.equal((await finish(q,'job-1')).state,'complete','a known pre-commit failure retries without re-fetching media');
    }
    console.log('PASS Drive: session expiry reuses the id; quota / permission / rate / server errors are distinct and retryable');
  }
  {
    // credential handling: a 401 asks the worker for a forced refresh once; a refusal is a real reconnect error, never success
    const r=driveRig({token:async(p,a,i,force)=>{if(force)throw Error('CLOUD_RECONNECT_REQUIRED');return 'ya29.expired-token-value-xxxx';}});
    r.server.hook=async req=>{if(req.path==='/drive/v3/about')return json(401,{});};
    r.add('job-1',blobOf(1000));await r.exporter.write(job(1,'google_drive',1000),'blob:1');const out=await finish(r,'job-1');
    assert.equal(out.state,'interrupted');assert.equal(out.error,'CLOUD_RECONNECT_REQUIRED');assert(!r.server.log.some(q=>q.path.startsWith('/upload')),'no upload without a valid credential');
    // another account behind the same pinned destination: refused before any file or folder is touched
    const w=driveRig();w.server.permission='perm-OTHER';w.add('job-1',blobOf(1000));await w.exporter.write(job(1,'google_drive',1000),'blob:1');
    const wrong=await finish(w,'job-1');assert.equal(wrong.error,'CLOUD_ACCOUNT_CHANGED');assert.equal(w.server.files.size,0,'nothing was created in the other account');
    console.log('PASS Drive: 401 forced refresh then reconnect error; a different account is refused before any write');
  }
  {
    // server-supplied addresses and bodies are bounded and exact
    const r=driveRig();r.add('job-1',blobOf(1000));
    r.server.hook=async(req,pass)=>{if(req.method==='POST'&&req.path==='/upload/drive/v3/files'){const real=await pass();return new Response(null,{status:200,headers:{location:'https://evil.test/upload/drive/v3/files?uploadType=resumable&upload_id=AbC_123-xyz'}});}};
    await r.exporter.write(job(1,'google_drive',1000),'blob:1');assert.equal((await finish(r,'job-1')).error,'CLOUD_PROTOCOL');
    assert(!r.server.log.some(q=>q.url.startsWith('https://evil.test')),'no request ever reached a foreign address');
    const big=driveRig();big.add('job-1',blobOf(1000));big.server.hook=async req=>{if(req.path==='/drive/v3/about')return new Response('x'.repeat(300000),{status:200});};
    await big.exporter.write(job(1,'google_drive',1000),'blob:1');assert.equal((await finish(big,'job-1')).error,'CLOUD_PROTOCOL','oversize provider bodies are refused');
    const junk=driveRig();junk.add('job-1',blobOf(1000));junk.server.hook=async req=>{if(req.path==='/drive/v3/files'&&req.method==='GET'&&req.query.get('q')?.includes('mimeType='))return json(200,{files:[{id:'../../etc'},{id:{x:1}},{}]});};
    await junk.exporter.write(job(1,'google_drive',1000),'blob:1');assert.equal((await finish(junk,'job-1')).state,'complete','malformed ids in a listing are ignored and the folder is created');
    console.log('PASS Drive: foreign session address, oversize body and malformed listing entries refused');
  }
  {
    // cancel, restart resume
    const r=driveRig(),size=5*MIB;r.add('job-1',blobOf(size));let gate;
    r.server.hook=(req)=>{if(req.method==='PUT'&&req.path==='/upload/drive/v3/files'&&!gate){gate=true;return new Promise((_,reject)=>req.signal.addEventListener('abort',()=>reject(Object.assign(Error('aborted'),{name:'AbortError'}))));}};
    await r.exporter.write(job(1,'google_drive',size),'blob:1');
    assert.equal((await r.exporter.search('cloud:job-1')).state,'in_progress');
    await assert.rejects(r.exporter.write(job(1,'google_drive',size),'blob:1'),/EXPORT_BUSY/);
    await r.exporter.abort('job-1');const out=await r.exporter.search('cloud:job-1');assert.equal(out.state,'interrupted');assert.equal(out.error,'CANCELLED');
    assert.equal([...r.server.files.values()].filter(f=>f.name==='photo.png').length,0,'a cancelled upload leaves no file');
    // restart: the first exporter dies mid-upload (never settles); a new one resumes from the server offset
    const store=memoryStore(),files=new Map(),server=driveServer();let seen=0;
    const a=rig({server,provider:'google_drive',store,files});files.set('job-1',blobOf(size));
    server.hook=(req)=>{if(req.method==='PUT'&&req.path==='/upload/drive/v3/files'&&req.headers['content-range']?.startsWith('bytes '+4*MIB)&&!seen++)return new Promise(()=>{});};
    await a.exporter.write(job(1,'google_drive',size),'blob:1');await until(()=>server.chunks.length===1);
    const b=rig({server,provider:'google_drive',store,files});server.hook=null;
    await b.exporter.resume('cloud:job-1');
    await until(async()=>{const i=await b.exporter.search('cloud:job-1');return i.state==='complete';});
    assert.deepEqual(server.chunks,[[0,4*MIB-1,size],[4*MIB,size-1,size]],'the first chunk was not re-sent after the restart');
    assert.equal([...server.files.values()].filter(f=>f.name==='photo.png').length,1);
    console.log('PASS Drive: cancel leaves nothing; restart resumes from the server offset without a duplicate');
  }
  {
    // disconnect: revoke stops running uploads and they end failed with the access code
    const r=driveRig(),size=2*MIB;r.add('job-1',blobOf(size));
    r.server.hook=req=>{if(req.method==='PUT'&&req.path==='/upload/drive/v3/files')return new Promise((_,reject)=>req.signal.addEventListener('abort',()=>reject(Object.assign(Error('aborted'),{name:'AbortError'}))));};
    await r.exporter.write(job(1,'google_drive',size),'blob:1');await until(()=>r.server.sessions.size===1);
    await r.exporter.revoke('google_drive');const out=await r.exporter.search('cloud:job-1');
    assert.equal(out.state,'interrupted');assert.equal(out.error,'CLOUD_NOT_CONNECTED');
    console.log('PASS Drive: disconnect revokes running uploads as a failure, never a success');
  }

  // ---- Yandex Disk ----
  const yandexRig=(o={})=>{
    const server=o.server||yandexServer(),puts=[];
    const put=o.put||(async(href,blob,opts)=>{
      puts.push({href,size:blob.size,keys:Object.keys(opts).sort()});
      const path=new URL(href).searchParams.get('path');opts.onSent?.();opts.onProgress?.(blob.size);
      server.resources.set(path,{type:'file',size:blob.size,sha256:await sha(blob)});return {status:201};
    });
    return {server,puts,...rig({server,provider:'yandex_disk',put,...o})};
  };
  {
    const r=yandexRig(),size=70000;r.add('job-1',blobOf(size));
    await r.exporter.write(job(1,'yandex_disk',size),'blob:1');const out=await finish(r,'job-1');
    assert.equal(out.state,'complete');assert.equal(out.filename,'SavedImages/author/photo.png');
    assert.deepEqual([...r.server.resources.keys()],['app:/SavedImages','app:/SavedImages/author','app:/SavedImages/author/photo.png'],'folders in order, then the file, all beneath the application folder');
    assert.equal(r.puts.length,1);assert.equal(r.puts[0].href.startsWith('https://uploader1d.dst.yandex.net/upload-target/'),true);
    assert(!r.puts[0].keys.includes('headers')&&!r.puts[0].keys.includes('token'),'the uploader PUT is given no credential');
    assert(r.server.log.every(q=>q.headers.authorization&&new URL(q.url).origin!=='https://uploader1d.dst.yandex.net'),'OAuth only to the vendor API origins; the upload host never sees an API request');
    assert(r.server.log.filter(q=>q.path==='/v1/disk/resources/upload').every(q=>q.query.get('overwrite')==='false'),'the provider refuses overwrite');
    // same name again: the provider's refusal selects the next free name; known folders are not requested again
    const folderPuts=r.server.log.filter(q=>q.method==='PUT'&&q.path==='/v1/disk/resources').length;
    r.add('job-2',blobOf(10));await r.exporter.write(job(2,'yandex_disk',10),'blob:2');assert.equal((await finish(r,'job-2')).filename,'SavedImages/author/photo (1).png');
    assert.equal(r.server.log.filter(q=>q.method==='PUT'&&q.path==='/v1/disk/resources').length,folderPuts);
    console.log('PASS Yandex: ordered app-folder creation, provider-enforced no overwrite, credential-free uploader PUT, folder cache');
  }
  {
    // 202: accepted but not yet there; only an exact checksum match may call it stored
    const accepted=(late)=>{const server=yandexServer();return yandexRig({server,put:async(href,blob,o)=>{o.onSent?.();if(!late)server.resources.set(new URL(href).searchParams.get('path'),{type:'file',size:blob.size,sha256:await sha(blob)});return {status:202};}});};
    const ok=accepted(false);ok.add('job-1',blobOf(2000));await ok.exporter.write(job(1,'yandex_disk',2000),'blob:1');assert.equal((await finish(ok,'job-1')).state,'complete');
    const never=accepted(true);never.add('job-1',blobOf(2000));await never.exporter.write(job(1,'yandex_disk',2000),'blob:1');
    const out=await finish(never,'job-1');assert.equal(out.state,'unknown');assert.equal(out.error,'EXPORT_UNCERTAIN');
    console.log('PASS Yandex: 202 completes only on the exact bytes, otherwise stays uncertain');
  }
  {
    // ambiguous PUT (all bytes sent, no answer): one PUT only, uncertain, reconciled solely by SHA-256
    const state={};
    const r=yandexRig({put:async(href,blob,o)=>{state.path=new URL(href).searchParams.get('path');o.onSent?.();throw Error('CLOUD_UNAVAILABLE');}});
    r.add('job-1',blobOf(5000));await r.exporter.write(job(1,'yandex_disk',5000),'blob:1');
    const out=await finish(r,'job-1');assert.equal(out.state,'unknown');assert.equal(out.error,'EXPORT_UNCERTAIN');
    await assert.rejects(r.exporter.write(job(1,'yandex_disk',5000),'blob:1'),/EXPORT_UNCERTAIN/,'never a second upload');
    r.server.resources.set(state.path,{type:'file',size:5000,sha256:'0'.repeat(64)});
    assert.equal((await r.exporter.search('cloud:job-1')).state,'unknown','same size is not proof');
    r.server.resources.set(state.path,{type:'file',size:5000,sha256:await sha(blobOf(5000))});
    assert.equal((await r.exporter.search('cloud:job-1')).state,'complete','the exact bytes are');
    // Wall-clock absence never proves that a dispatched PUT failed.
    let clock=1000;const q=yandexRig({now:()=>clock,put:async(href,blob,o)=>{o.onSent?.();throw Error('CLOUD_UNAVAILABLE');}});
    q.add('job-1',blobOf(100));await q.exporter.write(job(1,'yandex_disk',100),'blob:1');assert.equal((await finish(q,'job-1')).state,'unknown');
    assert.equal((await q.exporter.search('cloud:job-1')).state,'unknown','too early to tell');
    clock=Date.now()+7200000;
    const later=await q.exporter.search('cloud:job-1');assert.equal(later.state,'unknown','absence after two hours still proves no terminal result');assert.equal(later.error,'EXPORT_UNCERTAIN');
    console.log('PASS Yandex: ambiguous PUT is never repeated or trusted on size; exact SHA-256 settles it');
  }
  {
    // known pre-commit failures retry; explicit provider statuses are distinct
    const r=yandexRig();let denied=true;
    r.server.hook=async q=>denied && q.path==='/v1/disk/resources/upload'?json(403,{}):undefined;
    r.add('job-1',blobOf(900));await r.exporter.write(job(1,'yandex_disk',900),'blob:1');const first=await finish(r,'job-1');assert.equal(first.state,'interrupted');assert.equal(first.error,'CLOUD_AUTH_FAILED');assert.equal(r.puts.length,0);
    denied=false;await r.exporter.write(job(1,'yandex_disk',900),'blob:1');assert.equal((await finish(r,'job-1')).state,'complete','a failure before PUT dispatch retries safely');
    for(const [status,code] of [[507,'CLOUD_QUOTA'],[413,'CLOUD_UPLOAD_FAILED'],[429,'CLOUD_RATE_LIMIT'],[503,'EXPORT_UNCERTAIN']]){
      const q=yandexRig({put:async(href,blob,o)=>{o.onSent?.();return {status};}});q.add('job-1',blobOf(900));await q.exporter.write(job(1,'yandex_disk',900),'blob:1');
      const out=await finish(q,'job-1');assert.equal(out.error,code,String(status));assert.equal(out.state,status>=500 && status!==507?'unknown':'interrupted','server errors cannot prove no write');
    }
    console.log('PASS Yandex: retry after a pre-commit failure; 507 / 413 / 429 / 503 are distinct explicit failures');
  }
  {
    // addresses, identity and cache
    const bad=yandexRig({server:yandexServer({href:'https://evil.test/upload-target/1'})});bad.add('job-1',blobOf(100));
    await bad.exporter.write(job(1,'yandex_disk',100),'blob:1');assert.equal((await finish(bad,'job-1')).error,'CLOUD_PROTOCOL');assert.equal(bad.puts.length,0,'nothing is sent to a foreign upload address');
    const other=yandexRig({server:yandexServer({uid:'ya-OTHER'})});other.add('job-1',blobOf(100));await other.exporter.write(job(1,'yandex_disk',100),'blob:1');
    assert.equal((await finish(other,'job-1')).error,'CLOUD_ACCOUNT_CHANGED');assert.equal(other.puts.length,0);assert.equal(other.server.resources.size,0);
    const app=yandexRig({server:yandexServer({clientId:'b'.repeat(32)})});app.add('job-1',blobOf(100));await app.exporter.write(job(1,'yandex_disk',100),'blob:1');
    assert.equal((await finish(app,'job-1')).error,'CLOUD_ACCOUNT_CHANGED','a credential from another application cannot inherit the pinned application folder');
    const stale=yandexRig();stale.add('job-1',blobOf(100));await stale.exporter.write(job(1,'yandex_disk',100),'blob:1');await finish(stale,'job-1');
    stale.server.resources.clear();stale.add('job-2',blobOf(100));await stale.exporter.write(job(2,'yandex_disk',100),'blob:2');
    assert.equal((await finish(stale,'job-2')).state,'complete','a deleted cached folder is recreated');assert(stale.server.resources.has('app:/SavedImages/author'));
    console.log('PASS Yandex: foreign address, other account, other application and stale folder cache');
  }
  {
    // the receipt contract: prompt id, progress, duplicate, cancel before the PUT, invalid input
    let release;const hold=new Promise(r=>release=r);
    const r=yandexRig({put:async(href,blob,o)=>{o.onProgress?.(40);await hold;if(o.signal.aborted)throw Error('CANCELLED');o.onSent?.();const path=new URL(href).searchParams.get('path');r.server.resources.set(path,{type:'file',size:blob.size,sha256:await sha(blob)});return {status:201};}});
    r.add('job-1',blobOf(100));const id=await r.exporter.write(job(1,'yandex_disk',100),'blob:1');
    assert.equal(id,'cloud:job-1');const mid=await until(async()=>{const i=await r.exporter.search(id);return i.state==='in_progress'?i:null;});assert.equal(mid.state,'in_progress');
    await assert.rejects(r.exporter.write(job(1,'yandex_disk',100),'blob:1'),/EXPORT_BUSY/);
    release();assert.equal((await finish(r,'job-1')).state,'complete');
    const c=yandexRig({put:async(href,blob,o)=>new Promise((_,reject)=>o.signal.addEventListener('abort',()=>reject(Error('CANCELLED'))))});
    c.add('job-1',blobOf(100));await c.exporter.write(job(1,'yandex_disk',100),'blob:1');await until(()=>c.server.log.some(q=>q.path==='/v1/disk/resources/upload'));await new Promise(r=>setTimeout(r,10));
    await c.exporter.abort('job-1');assert.equal((await c.exporter.search('cloud:job-1')).error,'EXPORT_UNCERTAIN');
    for(const bad of [{...job(1,'yandex_disk',100),destination:null},{...job(1,'yandex_disk',100),destination:{...dest('yandex_disk'),root:'x'}},{...job(1,'yandex_disk',100),id:'x/../y'}])await assert.rejects(c.exporter.write(bad,'blob:z'),/INVALID_DESTINATION/);
    await assert.rejects(c.exporter.write({...job(9,'yandex_disk',100),filename:'../escape.png'},'blob:y'),/INVALID_FILENAME/);
    await assert.rejects(c.exporter.write(job(8,'yandex_disk',99),'blob:y'),/PREPARED_FILE_MISSING|NotFound/);
    console.log('PASS exporter: prompt receipt id, live progress, duplicate / cancel / invalid input');
  }
  {
    // advisory capacity: strict numbers, Google total-usage semantics, unlimited vs malformed, isolated errors, exact Yandex root, no leakage
    const SECRET='ya29.capacity-secret-token-0123456789';
    const google=(server,tokens=[])=>MediaLatchCloudDrive.createDrive({http:MediaLatchCloudHttp.createHttp({fetch:server.fetch,sleep:async()=>{}}),account:'perm-1',cachePrefix:'g|',token:async f=>{tokens.push(f);return SECRET;}});
    const yandex=(server,tokens=[])=>MediaLatchCloudYandex.createYandex({http:MediaLatchCloudHttp.createHttp({fetch:server.fetch,sleep:async()=>{}}),account:'ya-1',clientId:YID,cachePrefix:'y|',token:async f=>{tokens.push(f);return 'y0_valid_token_value_1234567890';}});
    for(const [v,n] of [['0',0],['1',1],['9007199254740991',9007199254740991]])assert.equal(C.byteCount(v,'string'),n);
    for(const v of ['','-1','1.5','01','1e3',' 1','9007199254740992','99999999999999999','Infinity','NaN',1,null,undefined,{},[]])assert.equal(C.byteCount(v,'string'),null,'string form rejects '+String(v));
    for(const v of [0,1,10000000000])assert.equal(C.byteCount(v,'number'),v);
    for(const v of [-1,-0,1.5,Infinity,NaN,9007199254740992,'1',null,undefined,true])assert.equal(C.byteCount(v,'number'),null,'number form rejects '+String(v));
    // Google: limit - usage is the caller's arithmetic; the provider only sanitizes. usageInDrive is never the figure.
    const g=driveServer();
    assert.deepEqual(await google(g).capacity(),{state:'ok',used:4000000000,total:16000000000});
    const req=g.log.at(-1);assert.equal(req.url,'https://www.googleapis.com/drive/v3/about?fields=storageQuota');assert.equal(req.method,'GET');assert.equal(req.credentials,'omit');assert.equal(req.redirect,'error');
    g.quota={usage:'30',usageInDrive:'1'};assert.deepEqual(await google(g).capacity(),{state:'unlimited',used:30},'valid usage with no limit field is the provider\'s no-limit');
    g.quota={usage:'20',limit:'10'};assert.deepEqual(await google(g).capacity(),{state:'ok',used:20,total:10},'over-limit is reported as is; clamping is the display\'s job');
    for(const quota of [{usage:'5',limit:''},{usage:'5',limit:'-1'},{usage:'5',limit:'1.5'},{usage:'5',limit:null},{usage:'5',limit:5},{usage:'5',limit:'9007199254740993'},{usage:'5',limit:'abc'},{limit:'10'},{usage:'',limit:'10'},{usage:'-3',limit:'10'},{usage:3,limit:'10'},{usageInDrive:'4',limit:'10'},{}])
      {g.quota=quota;assert.deepEqual(await google(g).capacity(),{state:'unknown'},'malformed is unknown, never zero or unlimited: '+JSON.stringify(quota));}
    for(const body of [{},{storageQuota:null},{storageQuota:'x'},{storageQuota:[]}]){g.quota={status:200,body};assert.deepEqual(await google(g).capacity(),{state:'unknown'});}
    g.quota={status:200,body:null};assert.deepEqual(await google(g).capacity(),{state:'unknown'},'an empty body');
    // errors are states, isolated from the save path's auth mapping; none retries and none carries provider text
    for(const [status,body,state] of [[403,{error:{errors:[{reason:'insufficientPermissions'}],message:'LEAK'}},'denied'],[403,{error:{status:'PERMISSION_DENIED'}},'denied'],[403,{error:{errors:[{reason:'userRateLimitExceeded'}]}},'unavailable'],[429,{error:'LEAK'},'unavailable'],[500,null,'unavailable'],[503,{},'unavailable'],[404,{},'unknown'],[400,{},'unknown']]){
      const before=g.log.length;g.quota={status,body};const r=await google(g).capacity();
      assert.deepEqual(r,{state},status+' => '+state);assert.equal(g.log.length-before,1,'one request, no retry, no sleep');assert(!JSON.stringify(r).includes('LEAK'));
    }
    const net=driveServer();net.hook=async()=>{throw Error('offline');};assert.deepEqual(await google(net).capacity(),{state:'unavailable'});
    const big=driveServer();big.hook=async()=>new Response('x'.repeat(300000),{status:200});assert.deepEqual(await google(big).capacity(),{state:'unknown'},'an oversized body is unreadable, not a failure of the connection');
    // a genuine 401 asks for a forced credential once and then reports the connection; the quota read never turns it into a state
    const gone=driveServer();gone.hook=async()=>json(401,{error:{code:401}});const tokens=[];
    await assert.rejects(google(gone,tokens).capacity(),/CLOUD_RECONNECT_REQUIRED/);assert.deepEqual(tokens,[false,true]);
    const stop=new AbortController();stop.abort();await assert.rejects(MediaLatchCloudDrive.createDrive({http:MediaLatchCloudHttp.createHttp({fetch:g.fetch}),account:'perm-1',cachePrefix:'g|',signal:stop.signal,token:async()=>SECRET}).capacity(),/CANCELLED/);
    // Yandex: the exact /v1/disk/ root only; both numbers must be nonnegative safe integers; the account/uid part of the body never leaves
    const y=yandexServer();
    const got=await yandex(y).capacity();assert.deepEqual(got,{state:'ok',used:2500000000,total:10000000000});assert(!JSON.stringify(got).includes('LEAK'));
    const yreq=y.log.at(-1);assert.equal(yreq.url,'https://cloud-api.yandex.net/v1/disk/');assert.equal(yreq.headers.authorization,'OAuth y0_valid_token_value_1234567890');assert.equal(yreq.credentials,'omit');
    assert(C.apiUrl('yandex_disk','https://cloud-api.yandex.net/v1/disk/') && C.apiUrl('yandex_disk','https://cloud-api.yandex.net/v1/disk/resources?path=app%3A%2F'),'the existing validator accepts the root');
    for(const url of ['https://cloud-api.yandex.net/v1/disk','https://cloud-api.yandex.net/v1/','https://cloud-api.yandex.net/v1/diskX/','https://cloud-api.yandex.net/v2/disk/','https://cloud-api.yandex.net/disk/','http://cloud-api.yandex.net/v1/disk/','https://cloud-api.yandex.net.evil.test/v1/disk/','https://cloud-api.yandex.net:8443/v1/disk/','https://disk.yandex.ru/v1/disk/','https://login.yandex.ru/v1/disk/','https://user@cloud-api.yandex.net/v1/disk/'])assert(!C.apiUrl('yandex_disk',url),'rejected: '+url);
    for(const disk of [{total_space:'10',used_space:2},{total_space:10,used_space:'2'},{total_space:-1,used_space:0},{total_space:10,used_space:-1},{total_space:1.5,used_space:0},{total_space:10},{used_space:2},{total_space:null,used_space:null},{total_space:9007199254740992,used_space:1},{}])
      {y.disk=disk;assert.deepEqual(await yandex(y).capacity(),{state:'unknown'},JSON.stringify(disk));}
    y.disk={total_space:5,used_space:9};assert.deepEqual(await yandex(y).capacity(),{state:'ok',used:9,total:5});
    for(const [status,state] of [[403,'denied'],[429,'unavailable'],[500,'unavailable'],[502,'unavailable'],[404,'unknown'],[400,'unknown']]){const before=y.log.length;y.disk={status,body:{error:'LEAK',message:'LEAK'}};assert.deepEqual(await yandex(y).capacity(),{state});assert.equal(y.log.length-before,1);}
    const ygone=yandexServer();ygone.hook=async()=>json(401,{});const ytokens=[];await assert.rejects(yandex(ygone,ytokens).capacity(),/CLOUD_RECONNECT_REQUIRED/);assert.deepEqual(ytokens,[false,true]);
    console.log('PASS capacity providers: strict byte counts, Google limit/usage and unlimited vs malformed, Yandex exact root, denied/unavailable/auth isolated, no leakage');
  }
  {
    const s=yandexServer({clientId:YID});
    const client=MediaLatchCloudYandex.createYandex({http:MediaLatchCloudHttp.createHttp({fetch:s.fetch}),clientId:YID,token:async()=> 'y0_valid_token_value_1234567890'});
    for(const value of ['friend+tag@custom.example',undefined,'','owner','bad@','bad @example.test','bad\n@example.test',42,[], 'x'.repeat(255)+'@example.test']){
      s.hook=async req=>req.url.startsWith('https://login.yandex.ru/info')?json(200,{id:'ya-1',client_id:YID,login:'wrong_username',default_email:value}):null;
      const who=await client.identity();assert.equal(who.label,value==='friend+tag@custom.example'?value:'');assert.equal(who.id,'ya-1','email is optional for account identity');
    }
    console.log('PASS Yandex identity: default_email only, malformed/missing email stays empty, no username or guessed address');
  }
})().catch(e=>{console.error(e);process.exit(1);});
