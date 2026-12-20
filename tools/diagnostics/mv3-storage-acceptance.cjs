// Standalone installed-extension acceptance; requires Playwright and an extension-capable Chromium.
// MEDIALATCH_BROWSER=/path/to/chromium node tools/diagnostics/mv3-storage-acceptance.cjs [case-name | name,name | prefix-*]
// (--browser=<exe> and --playwright=<module dir> may replace MEDIALATCH_BROWSER and NODE_PATH.) Roadmap lifecycle/recheck cases are the p1-* group.
// Use NODE_PATH for an existing Playwright installation. No dependency installation is implicit.
'use strict';
const fs = require('node:fs'), path = require('node:path'), os = require('node:os');
const http = require('node:http'), crypto = require('node:crypto'), assert = require('node:assert/strict');
const {execFileSync} = require('node:child_process');
const flag = name => process.argv.find(arg => arg.startsWith('--' + name + '='))?.slice(name.length + 3);
const {chromium} = require(flag('playwright') || 'playwright'); // --playwright=<module dir> replaces NODE_PATH
const browserPath = flag('browser') || process.env.MEDIALATCH_BROWSER || undefined; // --browser=<exe> replaces MEDIALATCH_BROWSER
const root = path.resolve(__dirname, '../..');
const checks = path.join(root, 'local-notes/checks');
fs.mkdirSync(checks, {recursive:true});
const evidence = fs.mkdtempSync(path.join(checks, 'mv3-storage-'));
console.log('Evidence:', path.relative(root,evidence));
const manifest = JSON.parse(fs.readFileSync(path.join(root,'manifest.json'),'utf8'));
const sha = bytes => crypto.createHash('sha256').update(bytes).digest('hex');
const png = fs.readFileSync(path.join(root, 'icons/128.png'));
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
async function until(fn, label, timeout = 15000) {
  const end = Date.now() + timeout;
  do { const value = await fn(); if (value) return value; await sleep(80); } while (Date.now() < end);
  throw Error('Timeout: ' + label);
}
const report = {
  sourceCandidate:'sourceHashes covers selected diagnostic files, not the complete installed runtime; sourceCommit alone does not identify uncommitted changes.',
  sourceCommit:execFileSync('git',['rev-parse','HEAD'],{cwd:root,encoding:'utf8'}).trim(),
  sourceHashes:Object.fromEntries(['background.js','manifest.json','worker/offscreen.js','worker/download_manager.js','worker/feedback_tracker.js','offscreen.js','offscreen/staging.js','lib/export_directory.js','tools/diagnostics/mv3-storage-acceptance.cjs'].map(file => [file,sha(fs.readFileSync(path.join(root,file)))])),
  method:'Actual installed extension in disposable profiles; local HTTP, native session/IndexedDB/OPFS, CDP-forced worker/offscreen termination. Explicit debugger barriers are visible below. Directory target is a second OPFS directory, not an external OS picker grant. Not signed-in provider acceptance or natural eviction.',
  cases:[]
};
const sourceMap=process.env.MEDIALATCH_SOURCE_MAP;
if(sourceMap){
  const bytes=fs.readFileSync(path.resolve(root,sourceMap)),snapshot=JSON.parse(bytes);
  report.completeSourceHashes=Object.fromEntries(Object.entries(snapshot.sha256).map(([file,expected])=>{
    const actual=sha(fs.readFileSync(path.join(root,file)));assert.equal(actual,expected,'Source map mismatch: '+file);return [file,actual];
  }));
  report.sourceMapSha256=sha(bytes);
  report.sourceCandidate='Verified supplied source inventory plus selected diagnostic hashes; sourceCommit alone does not identify uncommitted changes.';
}
// Case selector: one name, a comma-separated list, or a trailing-* prefix (for example `p1-*`); no argument runs every case.
const wanted = process.argv.slice(2).find(arg => !arg.startsWith('--'));
const selected = name => !wanted || wanted.split(',').some(pattern => pattern.endsWith('*') ? name.startsWith(pattern.slice(0,-1)) : pattern === name);
async function scenario(name, body, {timeout=65000}={}) {
  if (!selected(name)) return;
  console.log('START', name);
  const temp = fs.mkdtempSync(path.join(os.tmpdir(),'ml-mv3-acceptance-'));
  const entry = {name,passed:false,requests:{},workerStops:0,offscreenStops:0};
  const sockets = new Set(), held = new Set();
  let context, server, worker;
  const deadline = setTimeout(() => context?.close().catch(()=>{}), timeout);
  try {
    let hold = true;
    server = http.createServer(async (req,res) => {
      const route = new URL(req.url,'http://localhost').pathname;
      entry.requests[route] = (entry.requests[route] || 0) + 1;
      const bmp = route.startsWith('/large-');
      const width = route.includes('96') ? 4096 : 1024, height = 8192;
      const size = bmp ? 54 + width * height * 3 : png.length;
      res.writeHead(200,{'content-type':bmp?'image/bmp':'image/png','content-length':size,'cache-control':'no-store'});
      if (!bmp) {
        res.write(png.subarray(0,1024));
        if (route === '/hold.png' && hold) await new Promise(resolve => {held.add(resolve);res.on('close',()=>{held.delete(resolve);resolve();});});
        if (!res.destroyed) res.end(png.subarray(1024));
        return;
      }
      const header = Buffer.alloc(54);header.write('BM');header.writeUInt32LE(size,2);header.writeUInt32LE(54,10);header.writeUInt32LE(40,14);header.writeInt32LE(width,18);header.writeInt32LE(height,22);header.writeUInt16LE(1,26);header.writeUInt16LE(24,28);header.writeUInt32LE(size-54,34);
      const chunk = Buffer.alloc(65536,0x44), digest = crypto.createHash('sha256').update(header);res.write(header);
      let sent=54;
      while(sent<size && !res.destroyed) {
        const bytes=chunk.subarray(0,Math.min(chunk.length,size-sent));digest.update(bytes);
        if (!res.write(bytes)) await new Promise(resolve=>{const done=()=>{res.off('drain',done);res.off('close',done);resolve();};res.once('drain',done);res.once('close',done);});
        sent+=bytes.length;await sleep(1);
      }
      if(!res.destroyed){entry.expected={bytes:size,sha256:digest.digest('hex')};res.end();}
    });
    server.on('connection',socket=>{sockets.add(socket);socket.on('close',()=>sockets.delete(socket));});
    await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
    const base='http://127.0.0.1:'+server.address().port;
    context=await chromium.launchPersistentContext(path.join(temp,'profile'),{headless:true,executablePath:browserPath,args:['--disable-extensions-except='+root,'--load-extension='+root,'--disable-features=DisableLoadExtensionCommandLineSwitch','--no-first-run','--no-proxy-server']});
    report.browser=context.browser().version();
    async function readyWorker(){
      const current=await until(async()=>{
        for(const candidate of context.serviceWorkers().filter(item=>item.url().startsWith('chrome-extension://')&&item.url().endsWith('/background.js'))){
          const identity=await candidate.evaluate(()=>({name:chrome.runtime.getManifest().name,localized:chrome.i18n.getMessage('extensionName'),version:chrome.runtime.getManifest().version,ready:typeof downloadManager!=='undefined'&&Boolean(downloadManager)})).catch(()=>null);
          if(identity&&identity.name===(manifest.name==='__MSG_extensionName__'?identity.localized:manifest.name)&&identity.version===manifest.version&&identity.ready)return candidate;
        }
      },'initialized MediaLatch worker');
      await current.evaluate(()=>downloadManager.ready);return current;
    }
    worker=await readyWorker();
    const origin='chrome-extension://'+new URL(worker.url()).host;
    await worker.evaluate(async()=>{await chrome.storage.local.set({firstRunGuideDismissed:true,saveDirectoryId:'directory-mv3-proof'});await downloadManager.ready;globalThis.__acceptanceOwner=acquireOffscreenTask();await ensureOffscreenDocument();});
    let page=await context.newPage();await page.goto(origin+'/popup/quick.html'); // reopenBrowser() replaces it: files()/staged() always use the live page
    await page.addScriptTag({url:origin+'/lib/export_directory.js'});
    await page.evaluate(async()=>{if(!MediaLatchDirectory.validId('directory-mv3-proof'))throw Error('Invalid fixture directory');const directory=await(await navigator.storage.getDirectory()).getDirectoryHandle('mv3-chosen',{create:true});await MediaLatchDirectory.database(indexedDB).set('directory-mv3-proof',directory);});
    const cdp=await context.newCDPSession(page), browserCdp=await context.browser().newBrowserCDPSession(), versions=new Map(),stoppedVersions=new Set();
    cdp.on('ServiceWorker.workerVersionUpdated',({versions:list})=>list.forEach(version=>{versions.set(version.versionId,version);if(version.runningStatus==='stopped')stoppedVersions.add(version.versionId);}));
    await cdp.send('ServiceWorker.enable');
    await cdp.send('Browser.setDownloadBehavior',{behavior:'allow',downloadPath:path.join(temp,'downloads')});
    let target, session, sequence=0;const pending=new Map();
    cdp.on('Target.receivedMessageFromTarget',event=>{const reply=JSON.parse(event.message),promise=pending.get(reply.id);if(!promise || promise.session!==event.sessionId)return;pending.delete(reply.id);clearTimeout(promise.timer);reply.error?promise.reject(Error(JSON.stringify(reply.error))):promise.resolve(reply.result);});
    async function attach(){target=(await cdp.send('Target.getTargets')).targetInfos.find(item=>item.url===origin+'/offscreen.html');assert(target,'offscreen target');session=(await cdp.send('Target.attachToTarget',{targetId:target.targetId,flatten:false})).sessionId;}
    async function offCall(method,params={}) {
      const id=++sequence;
      const answer=new Promise((resolve,reject)=>{const timer=setTimeout(()=>{pending.delete(id);reject(Error('Offscreen command timeout: '+method));},10000);pending.set(id,{session,resolve,reject,timer});});
      await cdp.send('Target.sendMessageToTarget',{sessionId:session,message:JSON.stringify({id,method,params})});return answer;
    }
    async function off(expression){const result=await offCall('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true});if(result.exceptionDetails)throw Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text);return result.result?.value;}
    await attach();
    async function reopenBrowser(){
      await context.close();
      context=await chromium.launchPersistentContext(path.join(temp,'profile'),{headless:true,executablePath:browserPath,args:['--disable-extensions-except='+root,'--load-extension='+root,'--disable-features=DisableLoadExtensionCommandLineSwitch','--no-first-run','--no-proxy-server']});
      worker=await readyWorker();const reopened=await context.newPage();await reopened.goto(origin+'/popup/quick.html');
      // The download directory override is per browser run: confine post-restart downloads to the disposable directory too.
      await (await context.newCDPSession(reopened)).send('Browser.setDownloadBehavior',{behavior:'allow',downloadPath:path.join(temp,'downloads')});page=reopened;return reopened;
    }
    async function reloadFromManager(){
      const before=worker;let closed=false;before.once('close',()=>{closed=true;});
      const manager=await context.newPage();await manager.goto('chrome://extensions/');
      const toggle=manager.locator('extensions-toolbar #devMode');
      if(!await toggle.evaluate(el=>el.checked))await toggle.click();
      const button=manager.locator('extensions-item[id="'+new URL(origin).host+'"] #dev-reload-button');
      await button.waitFor({state:'visible'});await button.click();
      await until(()=>closed,'old worker closed by extension-manager Reload');
      worker=await readyWorker();
      page=await context.newPage();await page.goto(origin+'/popup/quick.html');
      await page.addScriptTag({url:origin+'/lib/export_directory.js'});await manager.close();
      entry.extensionManagerReloads=(entry.extensionManagerReloads||0)+1;
      return page;
    }
    const state=()=>worker.evaluate(()=>downloadManager.list());
    async function job(op){return until(async()=> (await state()).jobs.find(item=>item.op===op),'enqueued job');}
    async function enqueue(route,mime='image/png',filename='photo.png') {return worker.evaluate(async ({url,base,mime,filename})=>{const op=await fbBegin({sourceUrl:url,expectedType:'image'});void managedDownload({url,filename:'SavedImages/'+filename},op,mime,0,base).catch(error=>{globalThis.__acceptanceError=error.message;});return op;},{url:base+route,base,mime,filename});}
    async function settled(id,stateName){return until(async()=>{const item=(await state()).jobs.find(item=>item.id===id);return item?.state===stateName&&!item.ready?item:null;},stateName+' '+id,20000);}
    async function stopWorker(){await worker.evaluate(()=>{globalThis.__acceptanceOldVM=true;});const version=await until(()=>[...versions.values()].find(item=>item.scriptURL===worker.url()&&item.runningStatus==='running'),'running worker');stoppedVersions.delete(version.versionId);await cdp.send('ServiceWorker.stopWorker',{versionId:version.versionId});await until(()=>stoppedVersions.has(version.versionId),'stopped worker event');entry.workerStops++;}
    async function stopOffscreen(){const current=(await cdp.send('Target.getTargets')).targetInfos.find(item=>item.url===origin+'/offscreen.html');if(!current){entry.offscreenAlreadyClosed=(entry.offscreenAlreadyClosed || 0)+1;return;}assert.equal((await cdp.send('Target.closeTarget',{targetId:current.targetId})).success,true);await until(async()=>!(await cdp.send('Target.getTargets')).targetInfos.some(item=>item.targetId===current.targetId),'destroyed offscreen');entry.offscreenStops++;}
    async function wake(){await page.evaluate(()=>chrome.runtime.sendMessage({action:'DOWNLOADS_LIST'}));worker=await readyWorker();assert.equal(await worker.evaluate(()=>typeof globalThis.__acceptanceOldVM),'undefined');await worker.evaluate(()=>downloadManager.ready);}
    async function files(){return page.evaluate(async()=>{const list=[];const target=await(await navigator.storage.getDirectory()).getDirectoryHandle('mv3-chosen');try{const directory=await target.getDirectoryHandle('SavedImages');for await(const [name,handle] of directory.entries()){const file=await handle.getFile();list.push({name,bytes:[...new Uint8Array(await file.arrayBuffer())]});}}catch(error){if(error.name!=='NotFoundError')throw error;}return list;});}
    async function staged(){return page.evaluate(async()=>{const list=[];try{const directory=await(await navigator.storage.getDirectory()).getDirectoryHandle('medialatch-downloads');for await(const [name,handle] of directory.entries())list.push({name,bytes:(await handle.getFile()).size});}catch(error){if(error.name!=='NotFoundError')throw error;}return list;});}
    function pngProof(list){assert.equal(list.length,1,'exactly one exported file');assert.equal(list[0].bytes.length,png.length);assert.equal(sha(Buffer.from(list[0].bytes)),sha(png));return {name:list[0].name,bytes:png.length,sha256:sha(png)};}
    async function processMemory(){try{const {processInfo}=await browserCdp.send('SystemInfo.getProcessInfo');const ids=processInfo.map(item=>Number(item.id)).filter(Number.isSafeInteger);if(process.platform!=='win32')return {unavailable:'RSS sampler currently Windows only'};const text=execFileSync('powershell.exe',['-NoProfile','-NonInteractive','-Command',`Get-Process -Id ${ids.join(',')} -ErrorAction SilentlyContinue | Select-Object Id,WorkingSet64,PrivateMemorySize64 | ConvertTo-Json -Compress`],{encoding:'utf8'});const values=JSON.parse(text);const list=Array.isArray(values)?values:[values];return {rssBytes:list.reduce((n,item)=>n+item.WorkingSet64,0),privateBytes:list.reduce((n,item)=>n+item.PrivateMemorySize64,0),processes:list.length};}catch(error){return {unavailable:error.message};}}
    await body({entry,worker:()=>worker,page,cdp,off,offCall,attach,state,job,enqueue,settled,stopWorker,stopOffscreen,wake,files,staged,pngProof,processMemory,temp,reopenBrowser,reloadFromManager,releaseHttp(){hold=false;for(const release of held)release();held.clear();}});
    entry.passed=true;console.log('PASS',name);
  } catch(error) {entry.error=error.stack;entry.lastState=await Promise.race([worker?.evaluate(()=>downloadManager.list()).catch(()=>null),sleep(1500).then(()=>null)]);console.error('FAIL',name,error.stack,JSON.stringify(entry.lastState));process.exitCode=1;}
  finally {
    clearTimeout(deadline);await context?.close().catch(()=>{});for(const release of held)release();for(const socket of sockets)socket.destroy();if(server?.listening)await new Promise(resolve=>server.close(resolve));
    const resolved=path.resolve(temp);assert.equal(path.dirname(resolved),path.resolve(os.tmpdir()));assert(path.basename(resolved).startsWith('ml-mv3-acceptance-'));if(entry.passed)fs.rmSync(resolved,{recursive:true,force:true,maxRetries:10,retryDelay:100});else entry.retainedProfile=resolved;
    report.cases.push(entry);fs.writeFileSync(path.join(evidence,wanted?'native-'+wanted.replace(/[^a-z0-9,.-]/gi,'_')+'.json':'native.json'),JSON.stringify(report,null,2)+'\n');
  }
}
(async()=>{
  await scenario('p1-manager-reload-continuity',async t=>{
    await t.worker().evaluate(async()=>{await chrome.storage.local.set({historyEnabled:true,uiLanguage:'ru',subfolder:'SavedImages'});globalThis.__reloadSentinel=true;});
    const first=await t.job(await t.enqueue('/reload-before.png','image/png','reload-before.png'));await t.settled(first.id,'complete');
    await t.worker().evaluate(()=>feedbackTracker.flush());t.pngProof(await t.files());
    const reopened=await t.reloadFromManager();
    const identity=await t.worker().evaluate(async()=>({sentinel:globalThis.__reloadSentinel===true,local:await chrome.storage.local.get(['historyEnabled','uiLanguage','saveDirectoryId']),success:(await statistics.list()).stats.success}));
    assert.equal(identity.sentinel,false);assert.equal(identity.local.uiLanguage,'ru');assert.equal(identity.local.historyEnabled,true);assert.equal(identity.local.saveDirectoryId,'directory-mv3-proof');assert.equal(identity.success,1);
    assert.equal((await t.state()).jobs.find(j=>j.id===first.id).state,'complete');t.pngProof(await t.files());
    t.entry.directory=await reopened.evaluate(async()=>{const h=await MediaLatchDirectory.database(indexedDB).get('directory-mv3-proof');return {name:h.name,permission:await h.queryPermission({mode:'readwrite'})};});
    assert.equal(t.entry.directory.permission,'granted');
    const second=await t.job(await t.enqueue('/reload-after.png','image/png','reload-after.png'));await t.settled(second.id,'complete');
    assert.equal((await t.files()).length,2);assert.equal(t.entry.requests['/reload-before.png'],1);assert.equal(t.entry.requests['/reload-after.png'],1);
    await t.worker().evaluate(()=>feedbackTracker.flush());assert.equal((await t.worker().evaluate(()=>statistics.list())).stats.success,2);
    t.entry.outcome='Actual extension-manager Reload retained preferences, history, counters and OPFS directory handle; a second export succeeded without repeating the first. External OS picker grants are separate.';
  },{timeout:100000});
  await scenario('p1-directory-recheck-late-proof',async t=>{
    await t.worker().evaluate(()=>chrome.storage.local.set({historyEnabled:true}));
    await t.off(`(()=>{const create=FileSystemFileHandle.prototype.createWritable;FileSystemFileHandle.prototype.createWritable=async function(...args){const stream=await create.apply(this,args);if(this.name==='late-proof.png')stream.close=async()=>{globalThis.__lateClose=true;await new Promise(()=>{});};return stream;};return true;})()`);
    const first=await t.job(await t.enqueue('/late-proof.png','image/png','late-proof.png'));
    await until(()=>t.off('globalThis.__lateClose'),'uncommitted close');await t.stopWorker();await t.stopOffscreen();await t.wake();
    await until(async()=>(await t.state()).jobs.find(j=>j.id===first.id&&j.error==='EXPORT_UNCERTAIN'),'uncertain row');
    await assert.rejects(t.worker().evaluate(id=>downloadManager.command('checkExport',id),first.id),/EXPORT_UNCERTAIN/);
    const write=async bytes=>t.page.evaluate(async({op,bytes})=>{const db=MediaLatchDirectory.database(indexedDB),r=await db.byOp(op);let h=await db.get(r.directoryId);const p=r.filename.split('/');for(const n of p.slice(0,-1))h=await h.getDirectoryHandle(n);const writer=await(await h.getFileHandle(p.at(-1))).createWritable();await writer.write(new Uint8Array(bytes));await writer.close();},{op:first.op,bytes:[...bytes]});
    // Fixture only: a changed file must refuse; only bytes equal to the retained source can prove completion.
    const changed=Buffer.from(png);changed[changed.length-1]^=1;await write(changed);
    await assert.rejects(t.worker().evaluate(id=>downloadManager.command('checkExport',id),first.id),/EXPORT_UNCERTAIN/);
    await write(png);
    await t.worker().evaluate(id=>{
      const confirm=feedbackTracker.confirmExport.bind(feedbackTracker);
      feedbackTracker.confirmExport=async(...args)=>{const result=await confirm(...args);globalThis.__lateProofConfirmed=true;await new Promise(()=>{});return result;};
      void downloadManager.command('checkExport',id).catch(()=>{});
    },first.id);
    await until(()=>t.worker().evaluate(()=>globalThis.__lateProofConfirmed),'durable confirmation before queue completion');
    assert.equal((await t.state()).jobs.find(j=>j.id===first.id).state,'failed');
    await t.reopenBrowser();t.entry.fullBrowserRestarts=1;
    assert.equal((await t.state()).jobs.find(j=>j.id===first.id).state,'failed','recheck survives a browser stop before the terminal queue write');
    await t.worker().evaluate(id=>downloadManager.command('checkExport',id),first.id);
    await t.settled(first.id,'complete');t.pngProof(await t.files());assert.deepEqual(await t.staged(),[]);assert.equal(t.entry.requests['/late-proof.png'],1);
    await t.worker().evaluate(()=>feedbackTracker.flush());
    t.entry.feedback=await t.worker().evaluate(op=>feedbackTracker.get(op),first.op).then(r=>({state:r?.state,code:r?.failure?.code||''}));assert.equal(t.entry.feedback.state,'complete');
    t.entry.statistics=(await t.worker().evaluate(()=>statistics.list())).stats;assert.equal(t.entry.statistics.total,1);assert.equal(t.entry.statistics.success,1);
    t.entry.outcome='Check refused blank and changed targets; exact retained bytes reconciled once, with no fetch/export retry or overwrite by the command.';
  });
  for (const stopped of ['worker','offscreen']) await scenario('receiving-'+stopped,async t=>{
    const first=await t.job(await t.enqueue('/hold.png'));
    await until(async()=>{const item=(await t.state()).jobs.find(item=>item.id===first.id);return item?.state==='receiving'&&item.received>0;},'receiving barrier');
    if(stopped==='worker'){await t.stopWorker();await t.wake();}else await t.stopOffscreen();
    const failed=await t.settled(first.id,'failed');t.entry.interruption=failed.error;
    assert.deepEqual(await t.files(),[]);t.releaseHttp();
    await t.worker().evaluate(id=>downloadManager.command('retry',id),first.id);
    await t.settled(first.id,'complete');t.entry.file=t.pngProof(await t.files());
    assert.equal(t.entry.requests['/hold.png'],2,'one interrupted fetch plus one explicit retry');assert.deepEqual(await t.staged(),[]);
  });
  for (const phase of ['validating','prepared']) for (const stopped of ['worker','offscreen']) await scenario(phase+'-'+stopped,async t=>{
    if(phase==='validating')await t.off(`(()=>{const close=FileSystemWritableFileStream.prototype.close;globalThis.__acceptanceRestore=()=>{FileSystemWritableFileStream.prototype.close=close;};FileSystemWritableFileStream.prototype.close=async function(){globalThis.__acceptanceGate='validating';await new Promise(resolve=>globalThis.__acceptanceRelease=resolve);return close.call(this);};return true;})()`);
    else await t.off(`(()=>{const staging=getStaging(),fileUrl=staging.fileUrl;globalThis.__acceptanceRestore=()=>{staging.fileUrl=fileUrl;};staging.fileUrl=async(...args)=>{const url=await fileUrl(...args);globalThis.__acceptanceGate='prepared';await new Promise(resolve=>globalThis.__acceptanceRelease=resolve);return url;};return true;})()`);
    const first=await t.job(await t.enqueue('/'+phase+'.png'));
    await until(()=>t.off('globalThis.__acceptanceGate'),'interruption barrier '+phase);
    assert.equal((await t.state()).jobs.find(j=>j.id===first.id).state,phase==='prepared'?'ready':'validating');
    if(stopped==='worker'){await t.stopWorker();await t.off('globalThis.__acceptanceRestore();globalThis.__acceptanceRelease();true');await t.wake();}else await t.stopOffscreen();
    const failed=await until(async()=>{const j=(await t.state()).jobs.find(j=>j.id===first.id);return j?.state==='failed'?j:null;},'interrupted '+phase);
    t.entry.interruption=failed.error;assert.equal(failed.ready,phase==='prepared');assert.deepEqual(await t.files(),[]);
    await t.worker().evaluate(id=>downloadManager.command('retry',id),first.id);
    await t.settled(first.id,'complete');t.entry.file=t.pngProof(await t.files());
    assert.equal(t.entry.requests['/'+phase+'.png'],phase==='prepared'?1:2,'prepared bytes retry locally; interrupted validation reacquires only on explicit retry');
    assert.deepEqual(await t.staged(),[]);
  });
  for (const destroy of [false,true]) await scenario('cleanup-'+(destroy?'worker-and-offscreen':'worker'),async t=>{
    await t.off(`(()=>{const staging=getStaging(),remove=staging.remove;globalThis.__acceptanceRestore=()=>{staging.remove=remove;};staging.remove=async(...args)=>{await remove(...args);globalThis.__acceptanceGate='removed';await new Promise(resolve=>globalThis.__acceptanceRelease=resolve);};return true;})()`);
    const first=await t.job(await t.enqueue('/cleanup.png'));
    await until(()=>t.off('globalThis.__acceptanceGate'),'cleanup committed');
    assert.equal((await t.state()).jobs.find(j=>j.id===first.id).state,'complete');
    await t.stopWorker();if(destroy)await t.stopOffscreen();else await t.off('globalThis.__acceptanceRelease();true');
    // Restore the fixture wrapper before recovery retries cleanup in the surviving document.
    if(!destroy)await t.off('globalThis.__acceptanceRestore();true');
    await t.wake();await t.settled(first.id,'complete');t.entry.file=t.pngProof(await t.files());
    assert.equal(t.entry.requests['/cleanup.png'],1);assert.deepEqual(await t.staged(),[]);
  });
  await scenario('native-id-directory-unavailable',async t=>{
    await t.worker().evaluate(async()=>{await chrome.storage.local.set({saveDirectoryId:''});directoryStore.byUrl=async()=>{throw Error('STORAGE_FAILED');};});
    const first=await t.job(await t.enqueue('/native-id.png'));
    const complete=await t.settled(first.id,'complete');assert(Number.isInteger(complete.downloadId));
    const item=await t.worker().evaluate(async id=>(await chrome.downloads.search({id}))[0],complete.downloadId);
    assert.equal(item.state,'complete');const file=path.resolve(item.filename),directory=path.resolve(t.temp,'downloads');assert(file.startsWith(directory+path.sep));
    const bytes=fs.readFileSync(file);assert.deepEqual(bytes,png);t.entry.file={bytes:bytes.length,sha256:sha(bytes)};
    assert.equal(t.entry.requests['/native-id.png'],1);assert.deepEqual(await t.staged(),[]);assert.equal((await t.state()).paused,false);
  });
  for (const destroy of [false,true]) await scenario('export-'+(destroy?'worker-and-offscreen':'worker'),async t=>{
    await t.off(`(()=>{const factory=MediaLatchDirectory.database;MediaLatchDirectory.database=(...args)=>{const store=factory(...args),put=store.put;store.put=async record=>{const answer=await put(record);if(record.state==='complete'){globalThis.__acceptanceGate='receipt-committed';await new Promise(resolve=>globalThis.__acceptanceRelease=resolve);}return answer;};return store;};return true;})()`);
    const first=await t.job(await t.enqueue('/export.png'));
    await until(()=>t.off('globalThis.__acceptanceGate'),'committed export receipt');
    await t.stopWorker();if(destroy)await t.stopOffscreen();else await t.off('globalThis.__acceptanceRelease();true');
    await t.wake();await t.settled(first.id,'complete');t.entry.file=t.pngProof(await t.files());
    assert.equal(t.entry.requests['/export.png'],1);assert.deepEqual(await t.staged(),[]);
  });
  await scenario('cancel-and-repeat',async t=>{
    const first=await t.job(await t.enqueue('/hold.png'));
    await until(async()=>{const item=(await t.state()).jobs.find(item=>item.id===first.id);return item?.received>0;},'receiving before cancel');
    await t.worker().evaluate(id=>downloadManager.command('cancel',id),first.id);await t.settled(first.id,'cancelled');
    assert.deepEqual(await t.files(),[]);assert.deepEqual(await t.staged(),[]);
    await t.stopWorker();await t.stopOffscreen();await t.wake();await t.settled(first.id,'cancelled');
    t.releaseHttp();const repeated=await t.job(await t.enqueue('/hold.png'));assert.notEqual(repeated.id,first.id);await t.settled(repeated.id,'complete');
    t.entry.file=t.pngProof(await t.files());assert.equal(t.entry.requests['/hold.png'],2);assert.deepEqual(await t.staged(),[]);
  });
  for(const size of [24,96]) await scenario('resources-'+size+'MiB',async t=>{
    await t.worker().evaluate(()=>chrome.storage.local.set({saveDirectoryId:''}));
    await t.off(`(()=>{globalThis.__acceptanceBuffers={maxChunkBytes:0,wholeBodyReads:0,largeBlobReads:0};
      const write=FileSystemWritableFileStream.prototype.write;FileSystemWritableFileStream.prototype.write=function(chunk){globalThis.__acceptanceBuffers.maxChunkBytes=Math.max(globalThis.__acceptanceBuffers.maxChunkBytes,chunk?.byteLength||0);return write.call(this,chunk);};
      const body=Response.prototype.arrayBuffer;Response.prototype.arrayBuffer=function(){globalThis.__acceptanceBuffers.wholeBodyReads++;return body.call(this);};
      const blob=Blob.prototype.arrayBuffer;Blob.prototype.arrayBuffer=function(){if(this.size>1048576)globalThis.__acceptanceBuffers.largeBlobReads++;return blob.call(this);};
      const staging=getStaging(),fileUrl=staging.fileUrl;globalThis.__acceptanceRestore=()=>{staging.fileUrl=fileUrl;};staging.fileUrl=async(...args)=>{const url=await fileUrl(...args);globalThis.__acceptanceGate='staged';await new Promise(resolve=>globalThis.__acceptanceRelease=resolve);return url;};return true;})()`);
    const baseline={heap:await t.offCall('Runtime.getHeapUsage'),storage:await t.page.evaluate(()=>navigator.storage.estimate()),process:await t.processMemory()};
    const samples=[];let sampling=true;
    const sampler=(async()=>{while(sampling){samples.push(await t.offCall('Runtime.getHeapUsage'));await sleep(150);}})();
    sampler.catch(()=>{}); // Keep early CDP failures handled until the original promise is awaited below.
    try{
      const current=await t.job(await t.enqueue('/large-'+size+'.bmp','image/bmp','large.bmp'));
      await until(()=>t.off('globalThis.__acceptanceGate'),'large file staged',30000);
      const prepared={heap:await t.offCall('Runtime.getHeapUsage'),storage:await t.page.evaluate(()=>navigator.storage.estimate()),process:await t.processMemory(),files:await t.staged(),buffers:await t.off('globalThis.__acceptanceBuffers')};
      assert.equal(prepared.files.length,1);assert.equal(prepared.files[0].bytes,t.entry.expected.bytes);assert(prepared.buffers.maxChunkBytes>0);assert.equal(prepared.buffers.wholeBodyReads,0);assert.equal(prepared.buffers.largeBlobReads,0);
      await t.off('globalThis.__acceptanceRelease();true');const complete=await t.settled(current.id,'complete');assert(Number.isInteger(complete.downloadId));
      sampling=false;await sampler;
      const after={storage:await t.page.evaluate(()=>navigator.storage.estimate()),process:await t.processMemory()};assert.deepEqual(await t.staged(),[]);
      const item=await t.worker().evaluate(async id=>(await chrome.downloads.search({id}))[0],complete.downloadId);
      assert.equal(item.state,'complete');const file=path.resolve(item.filename),directory=path.resolve(t.temp,'downloads');assert(file.startsWith(directory+path.sep),'download confined to disposable directory');
      const digest=crypto.createHash('sha256');for await(const chunk of fs.createReadStream(file))digest.update(chunk);
      const actual={bytes:fs.statSync(file).size,sha256:digest.digest('hex')};assert.deepEqual(actual,t.entry.expected);
      t.entry.file=actual;t.entry.measurements={baseline,prepared,after,heapSamples:samples,sampledPeakJsHeapBytes:Math.max(...samples.map(item=>item.usedSize))};
      assert.equal(t.entry.requests['/large-'+size+'.bmp'],1);
    }finally{sampling=false;await sampler;}
  });
  for(const fault of ['read','write']) await scenario('storage-manager-'+fault,async t=>{
    t.entry.component=await t.worker().evaluate(async fault=>{
      const name='mv3-manager-'+fault,store=MediaLatchDownloads.database({open:(_,v)=>indexedDB.open(name,v)});
      const raw=fault==='read'?store.get:store.set;let unavailable=true,calls=0;
      if(fault==='read')store.get=async()=>{calls++;if(unavailable)throw Error('INJECTED_IDB_READ');return raw.call(store);};
      else store.set=async value=>{calls++;if(unavailable)throw new DOMException('Injected quota rejection','QuotaExceededError');return raw.call(store,value);};
      const manager=MediaLatchDownloads.createManager({store,id:()=>crypto.randomUUID(),sleep:ms=>new Promise(r=>setTimeout(r,ms))});
      let firstError='';try{await manager.ready;}catch(e){firstError=e.message;}if(!firstError)throw Error('Fault did not reach startup');
      unavailable=false;const list=await manager.list();if(list.jobs.length!==0 || list.paused)throw Error('Incorrect restored queue');
      const persisted=await store.get();if(!persisted || persisted.jobs.length!==0)throw Error('Restored state not durably committed');
      return {firstError,calls,persistedJobs:persisted.jobs.length,method:'Production manager/database with native IndexedDB; explicit dependency fault, not physical full disk'};
    },fault);
    assert.equal(t.entry.component.persistedJobs,0);
  });
  await scenario('quota-stage-explicit-retry',async t=>{
    await t.off(`(()=>{const write=FileSystemWritableFileStream.prototype.write;globalThis.__acceptanceRestore=()=>FileSystemWritableFileStream.prototype.write=write;FileSystemWritableFileStream.prototype.write=async function(){throw new DOMException('Injected OPFS quota failure','QuotaExceededError');};return true;})()`);
    const first=await t.job(await t.enqueue('/quota.png'));const failed=await t.settled(first.id,'failed');t.entry.error=failed.error;
    assert.deepEqual(await t.files(),[]);assert.deepEqual(await t.staged(),[]);await t.off('globalThis.__acceptanceRestore();true');
    await t.worker().evaluate(id=>downloadManager.command('retry',id),first.id);await t.settled(first.id,'complete');
    t.entry.file=t.pngProof(await t.files());assert.equal(t.entry.requests['/quota.png'],2);assert.deepEqual(await t.staged(),[]);
    t.entry.method='Injected writable-stream QuotaExceededError, not physical disk exhaustion';
  });
  await scenario('cleanup-failure-restart',async t=>{
    await t.off(`(()=>{getStaging().remove=async()=>{throw Error('INJECTED_REMOVE_FAILURE');};return true;})()`);
    const first=await t.job(await t.enqueue('/cleanup-failure.png'));
    await until(async()=>{const state=await t.worker().evaluate(()=>MediaLatchDownloads.database(indexedDB).get());const job=state.jobs.find(j=>j.id===first.id);return job?.state==='complete' && (job.cleanup===true || job.prepared===true);},'durable cleanup obligation');
    const before=(await t.state()).jobs.find(j=>j.id===first.id);assert.equal(before.state,'complete');assert.equal((await t.staged()).length,1);
    await t.stopWorker();await t.stopOffscreen();await t.wake();await t.settled(first.id,'complete');
    assert.deepEqual(await t.staged(),[]);t.entry.file=t.pngProof(await t.files());assert.equal(t.entry.requests['/cleanup-failure.png'],1);
  });
  for(const backend of ['native','directory'])await scenario('feedback-lookup-'+backend,async t=>{
    if(backend==='native')await t.worker().evaluate(()=>chrome.storage.local.set({saveDirectoryId:''}));
    const first=await t.job(await t.enqueue('/lookup.png'));const complete=await t.settled(first.id,'complete');
    t.entry.recovery=await t.worker().evaluate(async ({backend,op,downloadId})=>{
      const key='mv3-feedback-'+backend,clock=Date.now(),stats=MediaLatchStatistics.createStatistics({indexedDB:{open:(_,v)=>indexedDB.open('mv3-stats-'+backend,v)},legacy:async()=>null,isEnabled:async()=>true});
      const record={id:op,createdAt:clock,updatedAt:clock,state:'saving',site:'x',filename:'lookup.png',filenameKind:'intended',downloadId:backend==='native'?downloadId:null};
      await chrome.storage.session.set({[key]:{v:ImageSaverFeedback.SCHEMA_VERSION,ops:[record]}});
      let unavailable=true,lookups=0;
      const native=async id=>{lookups++;if(unavailable)throw Error('INJECTED_LOOKUP_FAILURE');return (await chrome.downloads.search({id}))[0] || null;};
      const directory=async id=>{lookups++;if(unavailable)throw Error('INJECTED_RECEIPT_FAILURE');const r=await directoryStore.byOp(id);if(!r)return null;return {...await searchDirectoryExport(r.id,r.exportUrl),output:{type:'pic',ext:'.png',evidence:'verified_mime',mime:r.mime,sizeBytes:r.size,sizeKind:'measured'}};};
      const deps={storage:{get:async()=> (await chrome.storage.session.get(key))[key],set:async(_,v)=>chrome.storage.session.set({[key]:v})},genId:()=>crypto.randomUUID(),getDownloadItem:native,...(backend==='directory'?{getFileExportItem:directory}:{}),onFinished:r=>stats.record(r),notify:async()=>{}};
      let tracker=ImageSaverFeedbackTracker.createTracker(deps);await tracker.ready();if((await tracker.get(op)).state!=='saving')throw Error('Fault did not defer outcome');unavailable=false;
      if((await tracker.get(op)).state!=='complete')throw Error('Outcome remained stuck');await tracker.flush();
      tracker=ImageSaverFeedbackTracker.createTracker(deps);await tracker.ready();await tracker.flush();
      const totals=await stats.list();if(totals.stats.success!==1)throw Error('Missing/duplicate contribution '+totals.stats.success);
      return {state:(await tracker.get(op)).state,lookups,success:totals.stats.success,method:'Actual owned native download/directory receipt, native session and IndexedDB; explicit one-outcome lookup fault'};
    },{backend,op:first.op,downloadId:complete.downloadId});
    assert.equal(t.entry.requests['/lookup.png'],1);assert.deepEqual(await t.staged(),[]);
  });
  await scenario('browser-reopen-native',async t=>{
    await t.worker().evaluate(()=>chrome.storage.local.set({saveDirectoryId:'',historyEnabled:true}));
    const first=await t.job(await t.enqueue('/browser-reopen.png'));const complete=await t.settled(first.id,'complete');
    await t.worker().evaluate(()=>feedbackTracker.flush());await t.worker().evaluate(()=>downloadManager.command('pause'));
    const before=await t.worker().evaluate(async id=>({item:(await chrome.downloads.search({id}))[0],stats:(await statistics.list()).stats}),complete.downloadId);
    assert.equal(before.stats.success,1);const file=path.resolve(before.item.filename);assert(file.startsWith(path.resolve(t.temp,'downloads')+path.sep));assert.deepEqual(fs.readFileSync(file),png);
    await t.reopenBrowser();const list=await t.state(),restored=list.jobs.find(j=>j.id===first.id);assert.equal(restored.state,'complete');assert.equal(restored.downloadId,complete.downloadId);assert.equal(list.paused,true);
    const after=await t.worker().evaluate(async id=>({item:(await chrome.downloads.search({id}))[0],stats:(await statistics.list()).stats}),complete.downloadId);
    assert.equal(after.item.state,'complete');assert.deepEqual(after.stats,before.stats);assert.deepEqual(fs.readFileSync(file),png);
    assert.equal(t.entry.requests['/browser-reopen.png'],1);t.entry.file={bytes:png.length,sha256:sha(png),downloadId:complete.downloadId};t.entry.fullBrowserRestarts=1;
  });
  await scenario('feedback-session-read-recovery',async t=>{
    t.entry.beforeRestart=await t.worker().evaluate(async()=>{
      const key='mv3-unread-session',now=Date.now();await chrome.storage.session.set({[key]:{v:ImageSaverFeedback.SCHEMA_VERSION,ops:[{id:'op-old-read',createdAt:now,updatedAt:now,state:'complete',site:'x',downloadId:null}]}});
      let unavailable=true;
      const deps={storage:{get:async()=>{if(unavailable)throw Error('INJECTED_SESSION_READ');return (await chrome.storage.session.get(key))[key]},set:async(_,v)=>chrome.storage.session.set({[key]:v})},genId:()=> 'op-new-read',getDownloadItem:async()=>null};
      const tracker=ImageSaverFeedbackTracker.createTracker(deps);await tracker.ready();const op=await tracker.begin({site:'x'});
      if((await chrome.storage.session.get(key))[key].ops.length!==1)throw Error('Unread state overwritten');unavailable=false;
      const merged=await tracker.list();await tracker.flush();if(merged.length!==2)throw Error('Recovery lost an operation');return {op,stored:(await chrome.storage.session.get(key))[key].ops.length};
    });
    await t.stopWorker();await t.wake();
    t.entry.afterRestart=await t.worker().evaluate(async()=>{
      const key='mv3-unread-session';const tracker=ImageSaverFeedbackTracker.createTracker({storage:{get:async()=> (await chrome.storage.session.get(key))[key],set:async(_,v)=>chrome.storage.session.set({[key]:v})},genId:()=>crypto.randomUUID(),getDownloadItem:async()=>null});
      const list=await tracker.list();if(list.length!==2 || !list.some(r=>r.id==='op-old-read') || !list.some(r=>r.id==='op-new-read'))throw Error('Merged state not durable');return {records:list.length,newState:list.find(r=>r.id==='op-new-read').state};
    });
  });
  await scenario('statistics-outage-retention-restart',async t=>{
    t.entry.beforeRestart=await t.worker().evaluate(async()=>{
      const key='mv3-pending-statistics',dbName='mv3-pending-statistics-db',stats=MediaLatchStatistics.createStatistics({indexedDB:{open:(_,v)=>indexedDB.open(dbName,v)},legacy:async()=>null,isEnabled:async()=>true});
      await stats.list();const put=IDBObjectStore.prototype.put;IDBObjectStore.prototype.put=function(...args){if(this.transaction.db.name===dbName)throw new DOMException('Injected statistics storage rejection','QuotaExceededError');return put.apply(this,args);};
      let n=0;const tracker=ImageSaverFeedbackTracker.createTracker({storage:{get:async()=> (await chrome.storage.session.get(key))[key],set:async(_,v)=>chrome.storage.session.set({[key]:v})},genId:()=> 'op-pending-'+(++n),getDownloadItem:async()=>null,onFinished:r=>stats.record(r),notify:async()=>{}});
      for(let i=0;i<25;i++){const op=await tracker.begin({site:'x'});await tracker.fail(op,{code:'NO_MEDIA'});}await tracker.flush();
      const stored=(await chrome.storage.session.get(key))[key].ops;if(stored.length!==25 || stored.some(r=>!r.historyPending))throw Error('Pending contributions pruned');return {pending:stored.length,normalLimit:ImageSaverFeedback.LIMITS.maxOps};
    });
    await t.stopWorker();await t.wake();
    t.entry.afterRestart=await t.worker().evaluate(async()=>{
      const key='mv3-pending-statistics',stats=MediaLatchStatistics.createStatistics({indexedDB:{open:(_,v)=>indexedDB.open('mv3-pending-statistics-db',v)},legacy:async()=>null,isEnabled:async()=>true});
      const old=(await chrome.storage.session.get(key))[key].ops;
      const deps={storage:{get:async()=> (await chrome.storage.session.get(key))[key],set:async(_,v)=>chrome.storage.session.set({[key]:v})},now:()=>Date.now()+25*3600000,genId:()=>crypto.randomUUID(),getDownloadItem:async()=>null,onFinished:r=>stats.record(r),notify:async()=>{}};
      let tracker=ImageSaverFeedbackTracker.createTracker(deps);await tracker.ready();await tracker.flush();for(const record of old)await stats.record(record);
      tracker=ImageSaverFeedbackTracker.createTracker(deps);await tracker.ready();await tracker.flush();const state=await stats.list();if(state.stats.total!==25 || state.stats.failed!==25)throw Error('Lost/duplicate statistics '+JSON.stringify(state.stats));
      return {total:state.stats.total,failed:state.stats.failed,ageHours:25,method:'Actual native IDB transaction aborts and session data; forced worker restart; injected25h clock shift, not elapsed wall time'};
    });
  });
  // ---- ROADMAP97 P1 additions. Bounds: real installed extension, disposable profile, loopback HTTP; the "chosen directory" is an OPFS
  // directory registered in the extension's private IndexedDB, NOT an OS picker grant; Chromium's own download is the real native path.
  // No physical disk is filled, no injected quota stands in for it here, and the full browser restarts are real process restarts of the profile.
  const downloadedFiles=t=>{const dir=path.join(t.temp,'downloads');return fs.existsSync(dir)?fs.readdirSync(dir).map(name=>{const file=path.join(dir,name),bytes=fs.readFileSync(file);return {name,bytes:bytes.length,sha256:sha(bytes)};}):[];};
  await scenario('p1-native-export-browser-restart',async t=>{
    await t.worker().evaluate(()=>chrome.storage.local.set({saveDirectoryId:'',historyEnabled:true}));
    await t.worker().evaluate(async()=>{await statistics.list();const original=chrome.downloads.download.bind(chrome.downloads);globalThis.__acceptanceAdmitted=null;chrome.downloads.download=async options=>{const id=await original(options);await chrome.downloads.pause(id).catch(()=>{});globalThis.__acceptanceAdmitted=id;return id;};});
    const first=await t.job(await t.enqueue('/large-96.bmp','image/bmp','large.bmp'));
    await until(async()=>(await t.state()).jobs.find(j=>j.id===first.id && j.state==='exporting' && Number.isInteger(j.downloadId)),'admitted native export',60000);
    const admitted=await t.worker().evaluate(async()=>{const id=globalThis.__acceptanceAdmitted,item=(await chrome.downloads.search({id}))[0];return {id,state:item.state,paused:item.paused,received:item.bytesReceived,total:item.totalBytes};});
    assert.equal(admitted.state,'in_progress','the native export must still be in progress when the browser closes');
    t.entry.beforeRestart=admitted;
    await t.reopenBrowser();t.entry.fullBrowserRestarts=1;
    const after=await until(async()=>(await t.state()).jobs.find(j=>j.id===first.id && !['receiving','validating'].includes(j.state)),'job restored after the browser restart');
    const item=await t.worker().evaluate(async id=>(await chrome.downloads.search({id}))[0]||null,admitted.id);
    t.entry.afterRestart={jobState:after.state,jobError:after.error,downloadState:item?.state||null,downloadError:item?.error||null,canResume:item?.canResume??null,retainedBytes:after.ready};
    assert.notEqual(after.state,'complete','a download that was in progress cannot already be a complete job');
    if(after.state==='exporting'){t.entry.branch='the browser kept the download; explicit resume';await t.worker().evaluate(id=>chrome.downloads.resume(id),admitted.id);}
    else{t.entry.branch='export marked interrupted; explicit Retry from retained bytes';assert.equal(after.state,'failed');assert.equal(after.ready,true,'the staged bytes are retained for a local retry');await t.worker().evaluate(id=>downloadManager.command('retry',id),first.id);}
    const complete=await until(async()=>(await t.state()).jobs.find(j=>j.id===first.id && j.state==='complete'),'export completed after recovery',90000);
    const item2=await t.worker().evaluate(async id=>(await chrome.downloads.search({id}))[0],complete.downloadId);assert.equal(item2.state,'complete');
    assert(path.resolve(item2.filename).startsWith(path.resolve(t.temp,'downloads')+path.sep),'the recovered download stays in the disposable directory: '+item2.filename);
    const finals=downloadedFiles(t).filter(f=>!/\.crdownload$/i.test(f.name));
    assert.equal(finals.length,1,'exactly one completed output file: '+JSON.stringify(finals));assert.deepEqual({bytes:finals[0].bytes,sha256:finals[0].sha256},t.entry.expected);
    t.entry.file={bytes:finals[0].bytes,sha256:finals[0].sha256,partialLeftovers:downloadedFiles(t).filter(f=>/\.crdownload$/i.test(f.name)).length};
    assert.equal(t.entry.requests['/large-96.bmp'],1,'the source is fetched once; recovery reuses the retained bytes');
    await until(async()=>(await t.worker().evaluate(()=>statistics.list())).stats.success===1,'one statistics contribution',20000);
    assert.deepEqual(await t.staged(),[]);t.entry.statisticsSuccess=1;
  },{timeout:150000});
  for(const committed of [true,false]) await scenario('p1-directory-close-uncertain-'+(committed?'committed':'uncommitted'),async t=>{
    // The gate sits at the writable's close() of the export target only (not the staging writes): bytes are either already committed or not.
    await t.off(`(()=>{const create=FileSystemFileHandle.prototype.createWritable;FileSystemFileHandle.prototype.createWritable=async function(...args){const stream=await create.apply(this,args);if(this.name!=='uncertain.png')return stream;const close=stream.close.bind(stream);stream.close=async()=>{${committed?'await close();':''}globalThis.__acceptanceGate='close-started';await new Promise(resolve=>globalThis.__acceptanceRelease=resolve);};return stream;};return true;})()`);
    const first=await t.job(await t.enqueue('/uncertain-'+committed+'.png','image/png','uncertain.png'));
    await until(()=>t.off('globalThis.__acceptanceGate'),'close started');
    const receipt=await t.page.evaluate(op=>MediaLatchDirectory.database(indexedDB).byOp(op),first.op);
    assert.equal(receipt.state,'writing','no receipt is complete before close() returns');t.entry.receiptBeforeKill=receipt.state;
    await t.stopWorker();await t.stopOffscreen();await t.wake();
    if(committed){
      await t.settled(first.id,'complete');t.entry.file=t.pngProof(await t.files());
      const stored=await t.page.evaluate(op=>MediaLatchDirectory.database(indexedDB).byOp(op),first.op);assert.equal(stored.state,'complete','exact-byte reconciliation promoted the receipt');
      assert.equal(t.entry.requests['/uncertain-true.png'],1);assert.deepEqual(await t.staged(),[]);
      t.entry.outcome='committed bytes were reconciled by exact comparison: one file, no duplicate write, no refetch';
    }else{
      const failed=await until(async()=>(await t.state()).jobs.find(j=>j.id===first.id && j.state==='failed'),'uncertain export row');t.entry.error=failed.error;assert.equal(failed.error,'EXPORT_UNCERTAIN');assert.equal(failed.ready,true,'bytes stay retained for the user');
      const listed=await t.files();assert.equal(listed.length,1,'one claimed target and no duplicate');assert.equal(listed[0].bytes.length,0,'the target never received committed bytes');
      await assert.rejects(t.worker().evaluate(id=>downloadManager.command('retry',id),first.id),/EXPORT_UNCERTAIN/);
      t.entry.retry='refused while the receipt is uncertain (conservative; nothing is overwritten)';
      await t.worker().evaluate(id=>downloadManager.command('remove',id),first.id);assert.deepEqual(await t.staged(),[],'removing the uncertain row discards the retained bytes');
      t.entry.outcome='uncommitted close stays uncertain and visible; retry refused; explicit remove cleans staging; the blank claimed target is left for the user';
      assert.equal(t.entry.requests['/uncertain-false.png'],1);
    }
  });
  await scenario('p1-statistics-pending-browser-restart',async t=>{
    await t.worker().evaluate(()=>chrome.storage.local.set({saveDirectoryId:'',historyEnabled:true}));
    await t.worker().evaluate(async()=>{await statistics.list();globalThis.__statsOutage=true;const put=IDBObjectStore.prototype.put;IDBObjectStore.prototype.put=function(...args){if(globalThis.__statsOutage && this.transaction.db.name==='medialatch-statistics')throw new DOMException('Injected statistics storage rejection','QuotaExceededError');return put.apply(this,args);};});
    const first=await t.job(await t.enqueue('/stats-restart.png'));const complete=await t.settled(first.id,'complete');
    await t.worker().evaluate(()=>feedbackTracker.flush());
    // A raw read-only transaction observes the stored totals without passing through the injected write outage.
    t.entry.beforeRestart=await t.worker().evaluate(async()=>({pendingRecords:(await feedbackTracker.list()).filter(r=>r.historyPending===true).length,success:await new Promise((resolve,reject)=>{const open=indexedDB.open('medialatch-statistics',1);open.onerror=()=>reject(open.error);open.onsuccess=()=>{const db=open.result,get=db.transaction('totals').objectStore('totals').get('current');get.onsuccess=()=>{db.close();resolve(get.result?.stats?.success||0);};get.onerror=()=>reject(get.error);};})}));
    assert.equal(t.entry.beforeRestart.success,0,'the outage keeps the contribution out of statistics');assert(t.entry.beforeRestart.pendingRecords>=1,'the obligation is pending');
    // The contribution that could not be written waits in a private aggregate-only outbox in chrome.storage.local, which a full browser restart keeps.
    t.entry.outboxBeforeRestart=await t.worker().evaluate(async()=>{const v=(await chrome.storage.local.get('imageSaverStatisticsPendingV1')).imageSaverStatisticsPendingV1;return {items:v?.items?.length||0,keys:Object.keys(v?.items?.[0]||{}).sort(),text:JSON.stringify(v)};});
    assert(!/http|\.png|filename|downloadId|noticeTarget/.test(t.entry.outboxBeforeRestart.text),'the stored item has no address, filename or route');delete t.entry.outboxBeforeRestart.text;
    assert.equal(t.entry.outboxBeforeRestart.items,1,'the failed contribution is stored once in the durable outbox');assert.deepEqual(t.entry.outboxBeforeRestart.keys,['createdAt','id','output','site','state']);
    await t.reopenBrowser();t.entry.fullBrowserRestarts=1;
    t.entry.sessionAfterRestart=await t.worker().evaluate(async()=>Object.keys(await chrome.storage.session.get(null)).length);
    const recovered=await until(async()=>{const s=(await t.worker().evaluate(()=>statistics.list())).stats;return s.success>=1?s:null;},'statistics recovered after the full restart',20000);
    t.entry.afterRestart={success:recovered.success,downloadId:complete.downloadId};
    assert.equal(recovered.success,1,'the pending contribution is counted exactly once after the full browser restart');
    t.entry.outboxReleased=await t.worker().evaluate(async()=>!(await chrome.storage.local.get('imageSaverStatisticsPendingV1')).imageSaverStatisticsPendingV1);assert.equal(t.entry.outboxReleased,true,'the outbox is released after the committed write');
    t.entry.outcome='recovered: the pending contribution was counted once after the full browser restart, then a genuine save made it two';
    const afterSave=await t.job(await t.enqueue('/stats-after.png'));await t.settled(afterSave.id,'complete');
    await until(async()=>(await t.worker().evaluate(()=>statistics.list())).stats.success===2,'recording works normally after the restart',20000);
    await sleep(1500); // the CDP worker-stop helper is bound to the pre-restart browser, so no further worker restart is claimed here
    const finalStats=(await t.worker().evaluate(()=>statistics.list())).stats;
    assert.equal(finalStats.success,2,'no extra contribution appears afterwards');t.entry.finalStats={success:finalStats.success,total:finalStats.total};
    assert.equal(t.entry.requests['/stats-restart.png'],1);assert.deepEqual(await t.staged(),[]);
  },{timeout:120000});
  assert(report.cases.length,'Unknown case name');assert(report.cases.every(item=>item.passed),'Native acceptance failed');
  console.log(report.cases.length+'/'+report.cases.length+' native cases passed');
})().catch(error=>{console.error(error);process.exitCode=1;});
