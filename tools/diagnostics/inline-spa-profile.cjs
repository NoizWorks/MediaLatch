'use strict';
// Production inline scripts on a synthetic SPA in a disposable browser; no signed-in or live-site performance claim.
const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict'), crypto = require('node:crypto');
const arg = name => process.argv.find(a => a.startsWith('--' + name + '='))?.slice(name.length + 3);
const root = path.resolve(__dirname, '../..');
const historyNavigation = process.argv.includes('--history');
const cpuProfile = process.argv.includes('--cpu');
const heapProfile = process.argv.includes('--heap');
const site = arg('site') || 'x';
const sites = {
  x: { file:'content_x.js', selector:'.image-saver-x-copy-wrap', url:'https://medialatch-fixture.test/home', card:i=>`<article data-testid="tweet"><a href="/fixture/status/${2113812173621449000n+BigInt(i)}"><time>now</time></a><div role="group"><button data-testid="reply"></button><button data-testid="retweet"></button><button data-testid="like"></button></div></article>` },
  instagram: { file:'content_instagram.js', selector:'.image-saver-ig-copy-wrap', url:'https://www.instagram.com/', card:i=>`<article><a href="/p/Post${i}/"><time>now</time></a><img width="640" height="480" src="data:,"><section style="display:flex;flex-direction:row"><div role="button"><svg aria-label="Like"></svg></div><div role="button"><svg aria-label="Comment"></svg></div></section></article>` },
  youtube: { file:'content_youtube.js', selector:'.image-saver-yt-copy-wrap', url:'https://www.youtube.com/shorts/s0000000000', card:i=>`<article><ytd-reel-video-renderer><a href="/shorts/s${String(i).padStart(10,'0')}">post</a><div id="actions"><button aria-label="Share"></button></div></ytd-reel-video-renderer></article>` },
};
assert(sites[site], 'Expected --site=x, instagram or youtube');
const fixture = sites[site];
const files = ['content/content_copy_kit.js', 'content/'+fixture.file];
async function main() {
  const { chromium } = require(arg('playwright') || 'playwright');
  const browser = await chromium.launch({ executablePath: arg('browser') || process.env.MEDIALATCH_BROWSER, headless: true });
  const samples = [];
  let currentPage,navigation=[];
  try {
    for (let sample = 0; sample < (cpuProfile?1:3); sample++) {
      const page = await browser.newPage();
      currentPage=page;navigation=[];
      await page.route('**/*', route => route.fulfill({ contentType: 'text/html', body: '<!doctype html><main></main>' }));
      page.on('request',request=>{if(request.isNavigationRequest())navigation.push({type:request.resourceType(),url:request.url()});});
      await page.goto(fixture.url);
      // Cold-browser initialization also reloaded a source-free control; keep it outside the measured window.
      await page.waitForTimeout(3000);
      await page.evaluate(cardSource => {
        const native = MutationObserver;
        window.profile = { scans: [], callbacks: 0, observers: 0 };
        window.MutationObserver = class extends native {
          constructor(cb) { super((...args) => { profile.callbacks++; cb(...args); }); this.active = false; }
          observe(...args) { if (!this.active) { profile.observers++; this.active = true; } return super.observe(...args); }
          disconnect() { if (this.active) { profile.observers--; this.active = false; } return super.disconnect(); }
        };
        window.chrome = { storage: { local: { get: (defaults, cb) => { cb?.(defaults); return Promise.resolve(defaults); } }, onChanged: { addListener() {} } } };
        window.card = (0,eval)('('+cardSource+')');
        document.querySelector('main').innerHTML = Array.from({ length: 200 }, (_, i) => card(i)).join('');
      }, fixture.card.toString());
      await page.addScriptTag({ content: fs.readFileSync(path.join(root, files[0]), 'utf8') });
      await page.evaluate(() => {
        const schedule = MediaLatchCopyKit.scheduler;
        MediaLatchCopyKit.scheduler = scan => schedule(target => { const start = performance.now(); try { return scan(target); } finally { profile.scans.push(performance.now() - start); } });
      });
      const source = fs.readFileSync(path.join(root, files[1]), 'utf8');
      await page.addScriptTag({ content: source });
      await page.waitForTimeout(200);
      const cdp=(cpuProfile||heapProfile)?await page.context().newCDPSession(page):null;
      if(cpuProfile){await cdp.send('Profiler.enable');await cdp.send('Profiler.start');}
      const baseline = await page.evaluate(selector => ({ observers: profile.observers, controls: document.querySelectorAll(selector).length, start: profile.scans.length }), fixture.selector);
      for (let round = 0; round < 30; round++) {
        await page.evaluate(({round,historyNavigation}) => {
          const cards = document.querySelectorAll('article');
          for (let n = 0; n < 20; n++) cards[(round * 20 + n) % 200].outerHTML = card(round * 20 + n);
          window.scrollTo(0, round * 10);
          if(historyNavigation)history.pushState({},'',location.pathname+'?fixture='+round);
          else window.dispatchEvent(new PopStateEvent('popstate'));
        }, {round,historyNavigation});
        if (round % 5 === 0) await page.addScriptTag({ content: source });
        await page.waitForTimeout(40);
      }
      await page.waitForTimeout(250);
      const result = await page.evaluate(({baseline,selector}) => {
        const workload = profile.scans.slice(baseline.start), sorted = [...workload].sort((a, b) => a - b);
        const end = { observers: profile.observers, controls: document.querySelectorAll(selector).length, callbacks: profile.callbacks };
        return { baseline, end, workloadScans: workload.length, totalScanMs: workload.reduce((a,b) => a+b, 0), medianScanMs: sorted[Math.floor(sorted.length/2)] || 0, p95ScanMs: sorted[Math.floor(sorted.length*.95)] || 0, maxScanMs: Math.max(0, ...workload), idleStart: profile.scans.length };
      }, {baseline,selector:fixture.selector});
      result.documentRequests=navigation.length;
      await page.waitForTimeout(500);
      result.idleScans = await page.evaluate(start => profile.scans.length - start, result.idleStart);
      if(heapProfile){
        await cdp.send('HeapProfiler.collectGarbage');
        result.retainedHeap=await cdp.send('Runtime.getHeapUsage');
        assert(result.retainedHeap.usedSize>0,'retained JS heap must be measurable');
      }
      if(cpuProfile){
        const {profile}=await cdp.send('Profiler.stop'),nodes=new Map(profile.nodes.map(n=>[n.id,n])),times=new Map();
        for(let i=0;i<(profile.samples||[]).length;i++){const frame=nodes.get(profile.samples[i]).callFrame,key=frame.functionName+':'+frame.lineNumber;times.set(key,(times.get(key)||0)+(profile.timeDeltas?.[i]||0)/1000);}
        result.cpuSelfMs=[...times].sort((a,b)=>b[1]-a[1]).slice(0,18);
      }
      console.log(JSON.stringify(result));
      assert.equal(result.baseline.controls, 200); assert.equal(result.end.controls, 200);
      assert.equal(result.end.observers, result.baseline.observers, 'reinjection/recycling cannot accumulate observers');
      assert.equal(result.idleScans, 0, 'own markup must settle without an idle scan loop');
      assert(result.workloadScans <= 120, '600 card replacements/30 routes stay coalesced');
      samples.push(result); await page.close();
    }
    const report = { site, navigation:historyNavigation?'actual history.pushState':'synthetic popstate events', method: `${samples.length} isolated Chromium page(s), production scripts in a synthetic main world; 200 cards, 600 replacements, 30 navigation/scroll cycles, six reinjections; not extension-world or live-site acceptance. Timings are observations, not a hardware-independent budget. Retained heap, when enabled, is post-GC page JS heap, not peak or whole-browser RAM.`, browser: browser.version(), sourceHashes: Object.fromEntries(files.map(file => [file, crypto.createHash('sha256').update(fs.readFileSync(path.join(root, file))).digest('hex')])), samples };
    const out = path.resolve(arg('out') || path.join(root, 'local-notes/checks/roadmap97-batch/spa-profile.json'));
    fs.writeFileSync(out, JSON.stringify(report, null, 2) + '\n');
    console.log(JSON.stringify(report));
  } catch(error) {
    const observed=await currentPage?.evaluate(()=>({url:location.href,title:document.title,hasProfile:typeof profile!=='undefined',articles:document.querySelectorAll('article').length,scripts:document.scripts.length})).catch(()=>null);
    const out=path.resolve(arg('out') || path.join(root,'local-notes/checks/roadmap98-all/spa-failed.json'));
    fs.writeFileSync(out+'.failure-'+Date.now()+'.json',JSON.stringify({error:error.message,navigation,observed,samples},null,2)+'\n');
    throw error;
  } finally { await browser.close(); }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
