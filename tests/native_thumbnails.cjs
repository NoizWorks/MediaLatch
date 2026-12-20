// Isolated installed-extension evidence; no signed-in browser or remote media.
const {chromium}=require('playwright');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const root=path.resolve(__dirname,'..'),out=path.join(root,'local-notes/checks/ui-refresh08/native');fs.mkdirSync(out,{recursive:true});
const temp=fs.mkdtempSync(path.join(os.tmpdir(),'ml-thumbnails-')),checks=[];
let context;
const pause=ms=>new Promise(r=>setTimeout(r,ms));
(async()=>{try{
  context=await chromium.launchPersistentContext(temp,{executablePath:process.env.MEDIALATCH_BROWSER,headless:true,acceptDownloads:true,args:[`--load-extension=${root}`,`--disable-extensions-except=${root}`,'--disable-features=DisableLoadExtensionCommandLineSwitch','--no-first-run','--disable-sync']});
  let worker;
  const {name}=require('../manifest.json');
  for(let i=0;i<120 && !worker;i++){for(const w of context.serviceWorkers())try{if(await w.evaluate(expected=>chrome.runtime.getManifest().name===(expected==='__MSG_extensionName__'?chrome.i18n.getMessage('extensionName'):expected) && typeof thumbnailCache!=='undefined',name))worker=w;}catch{}if(!worker)await pause(100);}
  assert(worker,'real service worker');const origin='chrome-extension://'+new URL(worker.url()).hostname;
  const page=await context.newPage();await page.route(/api\.github\.com/,r=>r.fulfill({status:200,body:'[]',contentType:'application/json'}));
  await worker.evaluate(()=>chrome.storage.local.set({firstRunGuideDismissed:true,uiTheme:'violet',uiLanguage:'en',historyEnabled:true,debugEnabled:true,xAuthorFolders:true,redditAuthorFolders:true,folderOrganizationMode:'by_site_and_type'}));
  await page.goto(`${origin}/popup/popup.html#downloads`);
  const cdp=await context.newCDPSession(page);await cdp.send('Browser.setDownloadBehavior',{behavior:'allow',downloadPath:path.join(temp,'files')});
  const fixtures=[['png',fs.readFileSync(path.join(root,'icons/128.png')),'image/png'],['gif',Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7','base64'),'image/gif'],['mp4',fs.readFileSync(path.join(root,'tests/fixtures/generic-media/video-a.mp4')),'video/mp4']];
  for(const [ext,bytes,mime] of fixtures){
    const start=Date.now(),op=await worker.evaluate(mime=>fbBegin({site:'x',postUrl:'https://x.com/fixture/status/123456',expectedType:mime.startsWith('video/')?'video':mime==='image/gif'?'gif':'image',author:{site:'x',id:'fixture',name:'Fixture'}}),mime);
    await worker.evaluate(async({data,mime,op,ext})=>{await downloadManager.enqueue({url:`data:${mime};base64,${data}`,filename:`preview.${ext}`},{op,mime,site:'x'});},{data:bytes.toString('base64'),mime,op,ext});
    let job;for(let i=0;i<150;i++){job=await worker.evaluate(async op=>(await downloadManager.list()).jobs.find(j=>j.op===op),op);if(['complete','failed'].includes(job?.state))break;await pause(50);}assert.equal(job.state,'complete',job.error);
    let data;
    for(let i=0;i<100;i++){data=await page.evaluate(async j=>(await chrome.runtime.sendMessage({action:'THUMBNAIL_GET',id:j.id,op:j.op})).data,job);if(data)break;await pause(50);}
    assert(data,'real local '+ext+' preview after successful export and staging removal');
    const dimensions=await page.evaluate(src=>new Promise((resolve,reject)=>{const img=new Image();img.onload=()=>resolve([img.naturalWidth,img.naturalHeight]);img.onerror=reject;img.src=src;}),data);assert(dimensions.every(n=>n>0 && n<=128));
    const item=await worker.evaluate(async id=>(await chrome.downloads.search({id}))[0],job.downloadId);
    assert.equal(item.state,'complete');const exported=fs.readFileSync(item.filename);assert.equal(crypto.createHash('sha256').update(exported).digest('hex'),crypto.createHash('sha256').update(bytes).digest('hex'));
    fs.writeFileSync(path.join(out,ext+'.webp'),Buffer.from(data.slice(23),'base64'));
    checks.push({name:ext+' real preview + byte-identical confirmed export',passed:true,dimensions,ms:Date.now()-start});
  }
  await page.addScriptTag({url:`${origin}/offscreen/thumbnails.js`});
  const afterDelete=await page.evaluate(async bytes=>{
    const root=await navigator.storage.getDirectory(),dir=await root.getDirectoryHandle('preview-lifetime',{create:true});
    const handle=await dir.getFileHandle('held',{create:true}),writer=await handle.createWritable();await writer.write(new Uint8Array(bytes));await writer.close();
    const file=await handle.getFile();await dir.removeEntry('held');
    const result=await MediaLatchThumbnailDecoder.create().render(file,'image/png');await root.removeEntry('preview-lifetime');return !!result;
  },[...fixtures[0][1]]);
  assert.equal(afterDelete,false,'invalidated OPFS File falls back safely');checks.push({name:'invalidated OPFS File settles without preview or export failure',passed:true});
  const j=await worker.evaluate(async()=>(await downloadManager.list()).jobs[0]);
  const wrong=await page.evaluate(async j=>chrome.runtime.sendMessage({action:'THUMBNAIL_GET',id:j.id,op:'other-op'}),j);assert.equal(wrong.data,null);
  await page.evaluate(async j=>chrome.runtime.sendMessage({action:'DOWNLOADS_COMMAND',command:'remove',id:j.id}),j);
  const removed=await page.evaluate(async j=>chrome.runtime.sendMessage({action:'THUMBNAIL_GET',id:j.id,op:j.op}),j);assert.equal(removed.data,null);checks.push({name:'attempt mismatch and committed record removal',passed:true});
  // The same production screens, themes/locales/large text, without a signed-in profile.
  const sections=['downloads','history','saving','notifications','embed','updates','debug'];
  const layouts=[];
  for(const theme of ['violet','red','blue','dark','light'])for(const lang of ['en','ru']){
    await worker.evaluate(p=>chrome.storage.local.set(p),{uiLanguage:lang,uiTheme:theme});
    for(const section of sections){
      await page.setViewportSize({width:1280,height:900});await page.goto(`${origin}/popup/popup.html#${section}`);await pause(120);
      const geometry=await page.evaluate(()=>({width:document.documentElement.clientWidth,scroll:document.documentElement.scrollWidth,active:document.querySelector('[role=tabpanel][data-state=active]')?.textContent.length}));
      assert(geometry.scroll<=geometry.width,`${section}/${theme}/${lang} desktop overflow`);layouts.push({section,theme,lang,width:1280,passed:true});
      if(section==='downloads' && await page.locator('[data-slot=site-toggle]').first().getAttribute('aria-expanded')==='false')await page.locator('[data-slot=site-toggle]').first().click();
      if(theme==='violet' && lang==='en')await page.screenshot({path:path.join(out,section+'.png')});
    }
    await page.setViewportSize({width:320,height:700});await page.goto(`${origin}/popup/popup.html#saving`);
    await page.evaluate(()=>{document.documentElement.style.fontSize='150%';});await pause(150);
    const narrow=await page.evaluate(()=>({width:document.documentElement.clientWidth,scroll:document.documentElement.scrollWidth,theme:document.getElementById('themeSelect').getBoundingClientRect().width}));
    assert(narrow.scroll<=narrow.width,`320px/150% ${theme}/${lang} overflow`);layouts.push({section:'saving',theme,lang,width:320,text:'150%',passed:true});
    if(theme==='violet')await page.screenshot({path:path.join(out,`narrow-${lang}.png`)});
  }
  await worker.evaluate(()=>chrome.storage.local.set({uiTheme:'violet',uiLanguage:'en'}));
  await page.setViewportSize({width:420,height:600});await page.goto(`${origin}/popup/quick.html`);await pause(200);if(await page.locator('[data-slot=site-toggle]').first().getAttribute('aria-expanded')==='false')await page.locator('[data-slot=site-toggle]').first().click();await page.locator('[data-popup=quick]').screenshot({path:path.join(out,'popup.png')});
  fs.writeFileSync(path.join(out,'layouts.json'),JSON.stringify(layouts,null,2));checks.push({name:'all seven full screens / five themes / two locales + narrow large-text shell',passed:true,count:layouts.length});
  // The actual IndexedDB implementation enforces eviction independently of the job-progress store.
  const bounds=await page.evaluate(async data=>{
    const store=MediaLatchThumbnails.database(indexedDB),limit=MediaLatchThumbnails.MAX_ENTRIES;
    await store.clear();
    for(let i=0;i<=limit;i++)await store.put({id:'job-bound-'+i,op:'fixture',data,createdAt:i});
    const first=await store.get('job-bound-0'),last=await store.get('job-bound-'+limit),{count}=await store.stats();
    await store.prune([]);
    return {evicted:!first&&count===limit,kept:!!last,pruned:(await store.stats()).count===0};
  },'data:image/webp;base64,'+Buffer.from('RIFF1234WEBPsample').toString('base64'));
  assert(bounds.evicted && bounds.kept && bounds.pruned);checks.push({name:'real IDB bounded eviction and prune',passed:true});

  console.log(JSON.stringify(checks));
}catch(e){checks.push({name:e.message,passed:false});console.error(e);process.exitCode=1;}finally{
  fs.writeFileSync(path.join(out,'results.json'),JSON.stringify(checks,null,2));await context?.close();
  const resolved=path.resolve(temp);if(resolved.startsWith(path.resolve(os.tmpdir())+path.sep) && path.basename(resolved).startsWith('ml-thumbnails-'))fs.rmSync(resolved,{recursive:true,force:true,maxRetries:5,retryDelay:200});
}})();
