// Capture the built UI with neutral local fixtures. No account, worker or live-site acceptance is implied.
// NODE_PATH=<existing Playwright> MEDIALATCH_BROWSER=<Chromium> node tools/capture-listing.cjs
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),http=require('node:http'),assert=require('node:assert/strict');
const {chromium}=require('playwright');
const root=path.resolve(__dirname,'..'),version=JSON.parse(fs.readFileSync(path.join(root,'manifest.json'))).version;
const out=path.join(root,'docs/assets/v'+version.replaceAll('.',''));let origin;
const mime={'.html':'text/html','.js':'text/javascript','.css':'text/css','.png':'image/png','.svg':'image/svg+xml'};
const hashes={},images=[],badgeChecks=[],changelogChecks=[];
const hash=bytes=>crypto.createHash('sha256').update(bytes).digest('hex');
function allowedFile(requestPath){
  try {
    const file=path.resolve(root,'.'+decodeURIComponent(new URL(requestPath,'http://localhost').pathname));
    const relative=path.relative(root,file).replaceAll('\\','/');
    return /^(popup|lib|icons|ui\/preview)\//.test(relative)?file:null;
  }catch{return null;}
}
async function screenshot(page,name){
  await page.waitForLoadState('networkidle');
  await page.evaluate(()=>document.fonts.ready);
  await page.waitForTimeout(300);
  const size=page.viewportSize();
  assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'horizontal overflow: '+name);
  const bytes=await page.screenshot({path:path.join(out,name+'.jpg'),type:'jpeg',quality:96,animations:'disabled'});
  images.push({file:name+'.jpg',...size,sha256:hash(bytes)});
}
async function main(){
  assert(process.env.MEDIALATCH_BROWSER,'Set MEDIALATCH_BROWSER; no browser is installed implicitly.');
  assert.equal(allowedFile('/popup/popup.html'),path.join(root,'popup/popup.html'));
  for(const requestPath of ['/popup/..%2flocal-notes/ACTIVE_TASK.json','/popup/..%5clocal-notes/ACTIVE_TASK.json','/popup/../local-notes/ACTIVE_TASK.json','/popup/%E0%A4%A'])assert.equal(allowedFile(requestPath),null,'reject '+requestPath);
  fs.mkdirSync(out,{recursive:true});
  const browser=await chromium.launch({executablePath:process.env.MEDIALATCH_BROWSER,headless:true});
  const server=http.createServer((request,response)=>{
    const file=allowedFile(request.url);
    if(!file || !fs.existsSync(file) || !fs.statSync(file).isFile()){response.writeHead(404).end();return;}
    let body=fs.readFileSync(file);hashes[path.relative(root,file).replaceAll('\\','/')]=hash(body);
    if(/^popup\/(popup|quick)\.html$/.test(path.relative(root,file).replaceAll('\\','/')))body=Buffer.from(body.toString().replace('<head>','<head><script src="/ui/preview/mock-chrome.js"></script>'));
    response.writeHead(200,{'Content-Type':mime[path.extname(file)] || 'application/octet-stream','Cache-Control':'no-store'}).end(body);
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));origin='http://127.0.0.1:'+server.address().port;
  try {
    for(const lang of ['en','ru']){
      const context=await browser.newContext({viewport:{width:1280,height:800},deviceScaleFactor:1});
      await context.addInitScript(config=>{window.__MEDIALATCH_PREVIEW_CONFIG=config;},{version,lang,theme:'violet'});
      await context.route('**/*',route=>new URL(route.request().url()).origin===origin?route.continue():route.abort());
      let page=await context.newPage();const errors=[];page.on('pageerror',e=>errors.push(e.message));
      page.on('dialog',async dialog=>{if(dialog.type()==='beforeunload')await dialog.accept();else {errors.push('Unexpected dialog: '+dialog.type());await dialog.dismiss();}});
      await page.goto(origin+'/popup/popup.html?scenario=showcase#history');
      for(const [name,section] of [['statistics','history'],['downloads','downloads'],['saving','saving'],['notifications','notifications'],['links','embed']]){
        await page.evaluate(section=>{location.hash=section;},section);
        await page.waitForFunction(section=>document.querySelector('[data-section="'+section+'"]')?.getAttribute('data-state')==='active',section);
        await page.locator('header').waitFor();
        await screenshot(page,name+'-'+lang);
      }
      await page.evaluate(()=>{location.hash='updates';});
      const history=page.locator('[data-slot="changelog-page"]'),controls=page.locator('[data-slot="changelog-pagination"] button');
      await history.waitFor();assert.equal(await history.getAttribute('data-version'),version);
      assert(await controls.first().isDisabled());await controls.last().focus();await page.keyboard.press('Enter');
      await page.waitForFunction(version=>document.querySelector('[data-slot="changelog-page"]')?.getAttribute('data-version')!==version,version);
      const older=await history.getAttribute('data-version');await controls.first().click();
      await page.waitForFunction(version=>document.querySelector('[data-slot="changelog-page"]')?.getAttribute('data-version')===version,version);
      changelogChecks.push({lang,latest:version,older,returned:await history.getAttribute('data-version')});
      for(const theme of ['violet','red','blue','dark','light'])for(const width of [1280,390]){
        const probe=await browser.newContext({viewport:{width,height:800},deviceScaleFactor:1});
        await probe.addInitScript(config=>{window.__MEDIALATCH_PREVIEW_CONFIG=config;},{version,lang,theme});
        await probe.route('**/*',route=>new URL(route.request().url()).origin===origin?route.continue():route.abort());
        const check=await probe.newPage();await check.goto(origin+'/popup/popup.html?scenario=showcase#downloads');
        const badge=check.locator('[data-slot="downloads-count"]');await badge.scrollIntoViewIfNeeded();
        const result=await badge.evaluate(el=>{
          const s=getComputedStyle(el),r=el.getBoundingClientRect(),canvas=document.createElement('canvas');canvas.width=canvas.height=1;const g=canvas.getContext('2d');
          const luminance=color=>{g.clearRect(0,0,1,1);g.fillStyle=color;g.fillRect(0,0,1,1);return [...g.getImageData(0,0,1,1).data].slice(0,3).map(v=>{v/=255;return v<=.04045?v/12.92:((v+.055)/1.055)**2.4;}).reduce((sum,v,i)=>sum+v*[.2126,.7152,.0722][i],0);};
          const a=luminance(s.color),b=luminance(s.backgroundColor);
          return {font:parseFloat(s.fontSize),width:r.width,height:r.height,color:s.color,background:s.backgroundColor,contrast:(Math.max(a,b)+.05)/(Math.min(a,b)+.05),text:el.textContent};
        });
        assert(result.font>=11 && result.height>=16 && result.width>=20 && result.contrast>=4.5,'download count visibility '+theme+' '+width+': '+JSON.stringify(result));
        assert.equal(result.text,'6');badgeChecks.push({lang,theme,viewport:width,...result});
        await probe.close();
      }
      await page.evaluate(()=>{location.hash='downloads';});
      await page.waitForFunction(()=>document.querySelector('[data-section="downloads"]')?.getAttribute('data-state')==='active');
      await page.locator('[data-slot="media-thumbnail"] img').first().waitFor();
      await page.evaluate(async()=>{
        const canvas=document.createElement('canvas');canvas.width=960;canvas.height=600;const g=canvas.getContext('2d');
        const sky=g.createLinearGradient(0,0,0,600);sky.addColorStop(0,'#3e427e');sky.addColorStop(.6,'#b796d2');sky.addColorStop(1,'#4e7595');g.fillStyle=sky;g.fillRect(0,0,960,600);
        g.fillStyle='#f5d7a0';g.beginPath();g.arc(730,145,57,0,7);g.fill();
        for(const [fill,offset] of [['#4b567c',0],['#293c61',115],['#172e4b',240]]){g.fillStyle=fill;g.beginPath();g.moveTo(0,440+offset/3);g.lineTo(190,180+offset);g.lineTo(380,370+offset/3);g.lineTo(560,230+offset);g.lineTo(960,490+offset/3);g.lineTo(960,600);g.lineTo(0,600);g.fill();}
        const blob=await new Promise(resolve=>canvas.toBlob(resolve,'image/png'));
        await globalThis.MediaLatchThumbnails.originals(indexedDB).put('job-g1','op-showcase-1',blob,'image/png');
      });
      await page.locator('[data-slot="media-thumbnail"]').first().locator('..').click();
      await page.locator('[data-slot="image-preview"] img').waitFor();await screenshot(page,'viewer-'+lang);
      const quick=await browser.newContext({viewport:{width:360,height:600},deviceScaleFactor:1});
      await quick.addInitScript(config=>{window.__MEDIALATCH_PREVIEW_CONFIG=config;},{version,lang,theme:'violet'});
      await quick.route('**/*',route=>new URL(route.request().url()).origin===origin?route.continue():route.abort());
      page=await quick.newPage();page.on('pageerror',e=>errors.push(e.message));await page.goto(origin+'/popup/quick.html?scenario=showcase');
      await page.locator('[data-slot="media-thumbnail"] img').first().waitFor();
      const gear=page.locator('[data-slot="quick-settings"]');
      await page.waitForTimeout(350); // Measure hover after the popup's entrance has settled.
      const gearBox=await gear.boundingBox();
      await gear.hover();await page.waitForTimeout(220);assert.deepEqual(await gear.boundingBox(),gearBox,'gear hover keeps the click target stationary');
      const glyph=await gear.locator('svg').evaluate(el=>{const m=new DOMMatrixReadOnly(getComputedStyle(el).transform);return {a:m.a,b:m.b,c:m.c,d:m.d,e:m.e,f:m.f};});
      assert(glyph.a>=1 && glyph.a<=1.081 && glyph.a===glyph.d && [glyph.b,glyph.c,glyph.e,glyph.f].every(n=>n===0),'gear glyph may scale gently, never rotate or drift');
      await page.mouse.move(359,599);await page.waitForTimeout(220);await gear.focus();assert.deepEqual(await gear.boundingBox(),gearBox,'gear focus keeps the click target stationary');
      await page.mouse.move(359,599);await gear.blur();await screenshot(page,'popup-'+lang);
      assert.deepEqual(errors,[],'render errors: '+lang);await quick.close();await context.close();
    }
    const logo=fs.readFileSync(path.join(root,'icons/128.png')).toString('base64');
    for(const [name,width,height] of [['promo-small',440,280],['promo-marquee',1400,560]]){
      const page=await browser.newPage({viewport:{width,height},deviceScaleFactor:1});
      await page.setContent('<html><body style="margin:0;background:radial-gradient(ellipse at 50% 20%,#352052,#0c0914 75%);color:#f4effc;display:grid;place-content:center;height:100vh;text-align:center;font-family:Arial,sans-serif"><img style="margin:auto" width="'+Math.round(height*.4)+'" src="data:image/png;base64,'+logo+'"><h1 style="font-size:'+Math.round(height*.13)+'px;margin:12px 0 8px;letter-spacing:-1px">MediaLatch</h1><div style="color:#b9aad4;font-size:'+Math.round(height*.044)+'px">JPG &nbsp; PNG &nbsp; GIF &nbsp; MP4</div></body></html>');
      await screenshot(page,name);
      await page.close();
    }
    fs.writeFileSync(path.join(out,'provenance.json'),JSON.stringify({version,scope:'Built UI with deterministic local fixtures; no native-extension or live-site acceptance.',images,badge_checks:badgeChecks,changelog_checks:changelogChecks,source_files:hashes},null,2)+'\n');
    console.log(JSON.stringify({version,output:path.relative(root,out),images:images.length}));
  }finally{await browser.close();server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}
}
main().catch(e=>{console.error(e);process.exitCode=1;});
