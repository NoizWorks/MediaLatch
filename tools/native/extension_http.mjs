// Native boundary check: the REAL extension in a real Chromium-family browser against a local HTTPS fixture that behaves like the VK photo CDN, over the browser's real
// HTTP cache. Mocks cannot show how Chrome's cache turns a 1-byte Range probe into a later full GET: this does. No framework: Node + the DevTools protocol.
//
//   MEDIALATCH_BROWSER=<chrome|chromium|helium executable> node tools/native/extension_http.mjs [--root <extension dir>] [--require-browser] [--out <result.json>]
// Add --store for an extracted, minified package. Run public UI/IPC and download cases without source-only hooks.
//
// Needs `openssl` (a throwaway certificate) and a browser that honours --load-extension (Chromium, Chrome for Testing, Helium; branded Chrome 137+ needs the
// DisableLoadExtensionCommandLineSwitch override passed below). Without a browser it prints NOT RUN and exits 0 unless --require-browser is given.
// What it does NOT prove: the live VK CDN, signed-in pages, audio, or the browser's native context-menu GUI (the menu click is the registered handler called after a
// real right-press). Cases: cacheable-206 probe whose cache continuation fails, Range ignored, HTML/truncated bodies, a true 429 (probe and transfer), both entry points.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import https from 'node:https';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import { historyStorageCases, historyStorageReadback } from './history_storage.mjs';
import { postingStorageCases, postingStorageReadback } from './posting_storage.mjs';
import { checkDraftOrder } from './draft_order.mjs';
import frameZip from '../../tests/helpers/frame-zip.cjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const fixtureRoot = path.join(here, '..', '..', 'tests', 'fixtures', 'generic-media');
const arg = (name) => { const i = process.argv.indexOf(name); return i < 0 ? null : (process.argv[i + 1] ?? true); };
const root = path.resolve(arg('--root') || path.join(here, '..', '..'));
const store = process.argv.includes('--store');
if (store && (typeof arg('--root') !== 'string' || arg('--media-tools-only'))) throw Error('--store requires --root and the public test matrix');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function findBrowser() {
  const env = process.env.MEDIALATCH_BROWSER;
  if (env) return fs.existsSync(env) ? env : null;
  const home = process.env.LOCALAPPDATA || '';
  const list = process.platform === 'win32'
    ? [path.join(home, 'imput', 'Helium', 'Application', 'chrome.exe'), 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe']
    : ['/usr/bin/chromium', '/usr/bin/chromium-browser', '/usr/bin/google-chrome', '/Applications/Chromium.app/Contents/MacOS/Chromium'];
  return list.find((p) => fs.existsSync(p)) || null;
}
function findOpenssl() {
  // Git for Windows ships openssl in <root>/usr/bin; `git --exec-path` is <root>/mingw64/libexec/git-core (or <root>/libexec/git-core), so try both depths when openssl is not on PATH.
  const exec = spawnSync('git', ['--exec-path'], { encoding: 'utf8' }).stdout?.trim() || '';
  const bundled = exec ? [path.join(exec, '..', '..', '..', 'usr', 'bin', 'openssl.exe'), path.join(exec, '..', '..', 'usr', 'bin', 'openssl.exe')] : [];
  for (const bin of [process.env.OPENSSL, 'openssl', ...bundled, 'C:\\Program Files\\Git\\usr\\bin\\openssl.exe']) {
    if (bin && spawnSync(bin, ['version'], { stdio: 'ignore' }).status === 0) return bin;
  }
  return null;
}

const browser = findBrowser(), openssl = findOpenssl();
if (!browser || !openssl) {
  const why = !browser ? 'no browser (set MEDIALATCH_BROWSER)' : 'no openssl (set OPENSSL)';
  console.log(`NOT RUN: ${why}`);
  process.exit(arg('--require-browser') ? 1 : 0);
}

// ---- the fixture: vk.ru pages and a VK photo CDN host, one TLS server ----
const PHOTO_HOST = 'sun9-52.userapi.com', SIGN = '?sign=EXACT%2BKEEP';
const image = fs.readFileSync(path.join(root, 'icons', '128.png'));
const etag = '"' + crypto.createHash('md5').update(image).digest('hex') + '"', modified = 'Tue, 04 Apr 2023 13:03:34 GMT';
const pixivPath = '/img-zip-ugoira/img/2026/10/13/1_ugoira16x16.zip', pixivQuery = '?sig=FIXTURE%2BONLY';
const pixivFrames = [{file:'000000.png', delay:40}, {file:'000001.png', delay:90}];
const pixivZip = frameZip(pixivFrames.map(f => f.file).reverse(), name => ({
  bytes: fs.readFileSync(path.join(root, 'icons', name === pixivFrames[0].file ? 'red-16.png' : 'blue-16.png')),
  method: name === pixivFrames[0].file ? 0 : 8,
}));
const pixivRequests = [];
const log = []; // every request the BROWSER EXTENSION made (page image loads are not counted)
const heldBodies = new Map(); // selected source-close fixture: finish the body only after the source tab is gone

// One handler, one behaviour per file name (/impg/<mode>-<n>.png): `cdn` is the demonstrated VK behaviour.
function cdn(req, res, mode) {
  const range = /^bytes=(\d+)-(\d*)$/.exec(req.headers.range || '');
  const base = { 'content-type': 'image/png', etag, 'last-modified': modified, 'cache-control': 'max-age=2592000', 'access-control-allow-origin': '*', 'access-control-expose-headers': 'content-length,content-range' };
  const send = (status, headers, body) => { res.writeHead(status, { 'content-length': body ? body.length : 0, ...headers }); res.end(body); };
  if (req.method === 'HEAD') return mode === 'cdn' || mode === 'rate-probe' || mode === 'range-ignored' ? send(404, { 'content-type': 'text/html' }) : send(200, { ...base, 'content-length': image.length });
  if (mode === 'rate-probe' || (mode === 'rate' && !range)) return send(429, { 'content-type': 'text/plain', 'retry-after': '3600' });
  if (mode === 'html') return send(200, { 'content-type': 'image/png' }, Buffer.from('<!doctype html><title>blocked</title>'));
  if (mode === 'truncated' && !range) { // promises the whole image, delivers half, then drops the connection
    res.writeHead(200, { ...base, 'content-length': image.length }); res.write(image.subarray(0, image.length >> 1));
    return setTimeout(() => res.socket.destroy(), 20);
  }
  if (mode === 'slow-close' && !range) {
    res.writeHead(200, { ...base, 'content-length': image.length }); res.write(image.subarray(0, image.length >> 1));
    heldBodies.set(req.url, () => res.end(image.subarray(image.length >> 1)));
    res.once('close', () => heldBodies.delete(req.url));
    return;
  }
  if (range && mode !== 'range-ignored') {
    const a = Number(range[1]), b = range[2] === '' ? image.length - 1 : Math.min(Number(range[2]), image.length - 1);
    // A conditional revalidation of a cached range is answered 304; the continuation of a partly cached body is what the CDN got wrong (here: 429).
    if (req.headers['if-none-match'] === etag && a === 0) return send(304, base);
    if (a > 0 && mode === 'cdn') return send(429, { 'content-type': 'text/plain' });
    return send(206, { ...base, 'content-range': `bytes ${a}-${b}/${image.length}` }, image.subarray(a, b + 1));
  }
  return send(200, base, image); // a full GET (and a probe the CDN answers in full)
}
// A vkvideo.ru clip page in the observed shape (data-snap-key wrapper, the centered item, the video in clipcontainer-video) whose own client answers
// shortVideo.getDownloadUrl like VK by the last digit of the clip number: 1 a file, 2 an API refusal (guest: error 15), 3 an address that serves HTML instead of an MP4.
const CLIP_FILE = 'vre.okcdn.ru', video = fs.readFileSync(path.join(fixtureRoot, 'video-a.mp4'));
const clipUrl = (n) => `https://${CLIP_FILE}/recoding/clip-${n}.mp4${SIGN}`;
const clipPage = (n) => `<!doctype html><html><head><style>html,body{margin:0;background:#222}#it{position:relative;width:450px;height:500px;margin:30px 100px}video{display:block;width:450px;height:500px;background:#345}</style></head><body>` +
  `<div data-testid="clips_feed"><div data-snap-key="-1_${n}"><div data-testid="clips-carousel-vertical-item" id="it"><div data-testid="clips-feed-item"><div style="position:relative">` +
  `<div data-testid="clipcontainer-video"><div><video src="blob:https://vkvideo.ru/clip-${n}"></video></div></div><div data-testid="clipcontainer-center" style="position:absolute;inset:0"></div></div></div></div></div>` +
  `<script>window.vkApi={api:async(m,p)=>{if(m!=='shortVideo.getDownloadUrl'||p.owner_id!==-1||p.video_id!==${n}||p.quality!=='1080p')throw{type:'api_error',error:{error_code:100}};if(${n}%10===2)throw{type:'api_error',error:{error_code:15,error_msg:'Access denied'}};return{download_url:${JSON.stringify(clipUrl(n))}}}}</script></body></html>`;
const page = (n, mode) => `<!doctype html><html><head><style>html,body{margin:0;background:#222;min-height:1000px}#layer{position:relative;margin:50px 150px;width:600px;height:800px;overflow:hidden}img{display:block;width:600px;height:800px}</style></head><body><div id="layer"><img id="photo" src="https://${PHOTO_HOST}/impg/${mode}-${n}.png${SIGN}"></div></body></html>`;
const photoUrl = (mode, n) => `https://${PHOTO_HOST}/impg/${mode}-${n}.png${SIGN}`;

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'medialatch-native-'));
const results = [];
const reverseSearches=[];
let proc, server, ws;
const cleanup = async () => {
  try { ws?.close(); } catch (_) {}
  if (proc && proc.exitCode === null) { proc.kill(); await sleep(600); }
  server?.closeAllConnections?.(); server?.close();
  try { fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); } catch (_) {}
};

try {
  const key = path.join(tmp, 'key.pem'), cert = path.join(tmp, 'cert.pem');
  assert.equal(spawnSync(openssl, ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', key, '-out', cert, '-days', '1', '-subj', '/CN=medialatch-native'], { stdio: 'ignore' }).status, 0, 'openssl certificate');
  // A certificate with errors is never cached by Chrome, so --ignore-certificate-errors would hide exactly what is tested: trust this one by its key hash instead.
  const spki = crypto.createHash('sha256').update(new crypto.X509Certificate(fs.readFileSync(cert)).publicKey.export({ type: 'spki', format: 'der' })).digest('base64');
  let n = 0;
  server = https.createServer({ key: fs.readFileSync(key), cert: fs.readFileSync(cert) }, (req, res) => {
    const u = new URL(req.url, 'https://x');
    if (req.headers.host === 'i.pximg.net') {
      pixivRequests.push({ method: req.method, path: u.pathname + u.search });
      if (u.pathname !== pixivPath || u.search !== pixivQuery) { res.writeHead(404); return res.end(); }
      res.writeHead(200, { 'content-type': 'application/zip', 'content-length': pixivZip.length });
      return res.end(req.method === 'HEAD' ? undefined : pixivZip);
    }
    if(['saucenao.com','iqdb.org'].includes(req.headers.host)){
      if(req.method!=='POST'){res.writeHead(204);res.end();return;}
      let bytes=Buffer.alloc(0);req.on('data',chunk=>{bytes=Buffer.concat([bytes,chunk]);});
      req.on('end',()=>{reverseSearches.push({host:req.headers.host,method:req.method,type:req.headers['content-type'],bytes,referer:req.headers.referer});res.writeHead(200,{'content-type':'text/html'});res.end('<!doctype html><title>Local image search fixture</title>');});return;
    }
    const storageScripts={'/__medialatch-native/manager.js':'worker/download_manager.js','/__medialatch-native/thumbnails.js':'lib/thumbnails.js','/__medialatch-native/thumbnail-decoder.js':'offscreen/thumbnails.js',...Object.fromEntries(['lib/posting_store.js','lib/posting.js','worker/posting.js','offscreen/post_photo.js','offscreen/staging.js'].map(p=>['/__medialatch-native/'+(p==='worker/posting.js'?'worker-posting.js':p.split('/').at(-1)),p]))};
    if(Object.hasOwn(storageScripts,u.pathname)){res.writeHead(200,{'content-type':'text/javascript'});return res.end(fs.readFileSync(path.join(root,storageScripts[u.pathname])));}
    if(u.pathname==='/__medialatch-native/history'){res.writeHead(200,{'content-type':'text/html'});return res.end('<!doctype html>'+Object.keys(storageScripts).map(p=>'<script src="'+p+'"></script>').join(''));}
    if (req.headers.host?.startsWith('x.com')) { res.writeHead(200, { 'content-type': 'text/html' }); return res.end('<!doctype html><title>Local X fixture</title>'); }
    if (req.headers.host?.startsWith('video.twimg.com')) {
      log.push({ method: req.method, range: req.headers.range || '', path: u.pathname, query: u.search });
      res.writeHead(200, { 'content-type': 'video/mp4', 'content-length': video.length, 'access-control-allow-origin': '*' });
      return res.end(req.method === 'HEAD' ? undefined : video);
    }
    if (req.headers.host?.startsWith('vkvideo.ru')) { const m = /^\/clip-1_(\d+)$/.exec(u.pathname); res.writeHead(200, { 'content-type': 'text/html' }); return res.end(m ? clipPage(Number(m[1])) : '<!doctype html>'); }
    const clip = req.headers.host?.startsWith(CLIP_FILE) ? /^\/recoding\/clip-(\d+)\.mp4$/.exec(u.pathname) : null;
    if (clip) { // the clip host: records the request, serves an MP4 (clip 1) or an HTML body under a video type (clip 3); a HEAD or a Range would be visible in the log
      log.push({ method: req.method, range: req.headers.range || '', cond: Boolean(req.headers['if-none-match'] || req.headers['if-range']), path: u.pathname, query: u.search });
      const body = Number(clip[1]) % 10 === 3 ? Buffer.from('<!doctype html><title>503</title>') : video;
      res.writeHead(200, { 'content-type': 'video/mp4', 'content-length': body.length }); return res.end(req.method === 'HEAD' ? undefined : body);
    }
    if (req.headers.host?.startsWith('vk.ru')) { const m = /^\/photo-([\w-]+?)-(\d+)$/.exec(u.pathname); res.writeHead(200, { 'content-type': 'text/html' }); return res.end(m ? page(m[2], m[1]) : '<!doctype html>'); }
    if (req.headers['sec-fetch-dest'] !== 'image') log.push({ method: req.method, range: req.headers.range || '', cond: Boolean(req.headers['if-none-match'] || req.headers['if-range']), path: u.pathname, query: u.search, mode: /^\/impg\/([\w-]+?)-\d+\.png$/.exec(u.pathname)?.[1] });
    // the page itself always gets the real picture (its decoded <img> is what the control needs); only the extension's requests meet the broken behaviour
    return cdn(req, res, req.headers['sec-fetch-dest'] === 'image' ? 'page' : /^\/impg\/([\w-]+?)-\d+\.png$/.exec(u.pathname)?.[1] || '');
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const port = server.address().port;

  const profile = path.join(tmp, 'profile'), downloads = path.join(tmp, 'files');
  fs.mkdirSync(path.join(profile, 'Default'), { recursive: true }); fs.mkdirSync(downloads);
  fs.writeFileSync(path.join(profile, 'Default', 'Preferences'), JSON.stringify({ download: { default_directory: downloads, prompt_for_download: false, directory_upgrade: true } }));
  proc = spawn(browser, [...(process.env.CI ? ['--no-sandbox'] : []), `--user-data-dir=${profile}`, '--remote-debugging-port=0', '--headless=new', '--no-first-run', '--no-default-browser-check', '--no-proxy-server', '--disable-sync', '--disable-component-update',
    `--disable-extensions-except=${root}`, `--load-extension=${root}`, '--disable-features=DisableLoadExtensionCommandLineSwitch', `--ignore-certificate-errors-spki-list=${spki}`,
    `--host-resolver-rules=MAP vk.ru 127.0.0.1:${port}, MAP ${PHOTO_HOST} 127.0.0.1:${port}, MAP vkvideo.ru 127.0.0.1:${port}, MAP ${CLIP_FILE} 127.0.0.1:${port}, MAP x.com 127.0.0.1:${port}, MAP video.twimg.com 127.0.0.1:${port}, MAP saucenao.com 127.0.0.1:${port}, MAP iqdb.org 127.0.0.1:${port}, MAP i.pximg.net 127.0.0.1:${port}`, 'about:blank'], { stdio: 'ignore' });

  // ---- DevTools protocol over the browser WebSocket ----
  let endpoint = '';
  for (let i = 0; i < 100 && !endpoint; i++) { await sleep(150); try { const [p, w] = fs.readFileSync(path.join(profile, 'DevToolsActivePort'), 'utf8').split('\n'); if (p && w) endpoint = `ws://127.0.0.1:${p}${w}`; } catch (_) {} }
  assert(endpoint, 'the browser did not open its DevTools port');
  ws = new WebSocket(endpoint); await new Promise((r, j) => { ws.onopen = r; ws.onerror = j; });
  const pending = new Map(), workerErrors = []; let seq = 0, sw = null;
  ws.onmessage = (e) => {
    const m = JSON.parse(e.data), p = m.id && pending.get(m.id);
    if (m.method === 'Runtime.exceptionThrown' && m.sessionId === sw && workerErrors.length < 5) workerErrors.push((m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text).slice(0, 1200));
    if (p) { pending.delete(m.id); m.error ? p.reject(new Error(m.error.message)) : p.resolve(m.result); }
  };
  const send = (method, params = {}, sessionId) => new Promise((resolve, reject) => { const id = ++seq; pending.set(id, { resolve, reject }); ws.send(JSON.stringify({ id, method, params, sessionId })); });
  const evaluate = async (session, expression) => {
    const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }, session);
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
    return r.result.value;
  };
  const expected = JSON.parse(fs.readFileSync(path.join(root, 'manifest.json'), 'utf8')), unrelated = new Set();
  const names = expected.name === '__MSG_extensionName__'
    ? fs.readdirSync(path.join(root, '_locales')).map(lang => JSON.parse(fs.readFileSync(path.join(root, '_locales', lang, 'messages.json'), 'utf8')).extensionName.message)
    : [expected.name];
  // Chrome for Testing can have built-in extensions with their own background.js.
  for (let i = 0; i < 100 && !sw; i++) {
    await sleep(150);
    const targets = (await send('Target.getTargets')).targetInfos.filter(x => x.type === 'service_worker' && x.url.startsWith('chrome-extension://') && x.url.endsWith('/background.js') && !unrelated.has(x.targetId));
    for (const t of targets) {
      const session = (await send('Target.attachToTarget', { targetId: t.targetId, flatten: true })).sessionId;
      await send('Runtime.runIfWaitingForDebugger', {}, session);
      const identity = await evaluate(session, '({ name: chrome.runtime.getManifest().name, version: chrome.runtime.getManifest().version })').catch(() => null);
      if (identity && names.includes(identity.name) && identity.version === expected.version) { sw = session; break; }
      await send('Target.detachFromTarget', { sessionId: session });
      if (identity) unrelated.add(t.targetId);
    }
  }
  assert(sw, 'the extension service worker did not start (does this browser honour --load-extension?)');
  await send('Runtime.enable', {}, sw);
  await send('Runtime.runIfWaitingForDebugger', {}, sw);
  const worker = await evaluate(sw, '({ name: chrome.runtime.getManifest().name, version: chrome.runtime.getManifest().version, url: self.location.href })');
  assert(names.includes(worker.name) && worker.version === expected.version, `unexpected extension worker: ${JSON.stringify(worker)}`);
  assert(await evaluate(sw,"(async()=>{const name='medialatch-native-alarm';try{await chrome.alarms.create(name,{when:Date.now()+60000});const alarm=await chrome.alarms.get(name);return alarm?.name===name&&Number.isFinite(alarm.scheduledTime);}finally{await chrome.alarms.clear(name);}})()"),'native extension can create and inspect a browser alarm');
  results.push({name:'posting212: native alarm API and scheduling permission are available; fixture alarm cleared without sending',passed:true});
  if (store) {
    console.log('Store: testing through extension pages and runtime messages. Source-only factory, worker, menu and storage probes excluded.');
    await evaluate(sw, "chrome.storage.local.set({uiLanguage:'en',debugEnabled:true,firstRunGuideDismissed:true,whatsNewSeenVersion:chrome.runtime.getManifest().version})");
  } else {
  const {targetId:postingTarget}=await send('Target.createTarget',{url:worker.url.replace(/background\.js$/,'offscreen.html')});
  try{
    const session=(await send('Target.attachToTarget',{targetId:postingTarget,flatten:true})).sessionId;
    let loaded=false;for(let i=0;i<100;i++){if(await evaluate(session,"typeof getPosting==='function'").catch(()=>false)){loaded=true;break;}await sleep(50);}
    assert(loaded,'posting215: actual offscreen factory loaded');
    assert(await evaluate(session,"(async()=>{const original=MediaLatchPosting.create;let options;try{MediaLatchPosting.create=d=>{options=d;return original(d);};getPosting();}finally{MediaLatchPosting.create=original;}return await(await options.fetch('data:text/plain,posting-native-receiver')).text()==='posting-native-receiver';})()"),'posting215: actual factory uses native Window.fetch with a valid receiver');
    results.push({name:'posting215: real offscreen factory preserves native Window.fetch receiver; data URL only, no Telegram or account request',passed:true});
    console.log('PASS posting215: real offscreen factory preserves native Window.fetch receiver');
    const media=await evaluate(session,`(async()=>{
      const canvas=new OffscreenCanvas(32,32),ctx=canvas.getContext('2d');ctx.fillRect(0,0,16,32);
      const webp=await canvas.convertToBlob({type:'image/webp'}),png=await MediaLatchImageConvert.convert(webp,'auto');
      const check=await createImageBitmap(png);try{return {format:png.type,width:check.width,height:check.height};}finally{check.close();}
    })()`);
    assert.deepEqual(media,{format:'image/png',width:32,height:32},'native WebP decoding preserves transparency in Auto');
    results.push({name:'media tools: real transparent WebP converts to PNG',passed:true});
    const still=fs.readFileSync(path.join(fixtureRoot,'avif','avif-pic-small.avif'));
    const box=tag=>still.indexOf(Buffer.from(tag))-4;
    const ipma=box('ipma'), count=ipma+18;
    assert(still.readUInt32BE(ipma)===23 && still[count]===4,'AVIF fixture has one item with four properties');
    const avif=Buffer.concat([still.subarray(0,ipma),Buffer.from('0000000969726f7401','hex'),still.subarray(ipma,ipma+23),Buffer.from([0x85]),still.subarray(ipma+23)]);
    avif[count+9]=5;
    for(const [offset,delta] of [[box('meta'),10],[box('iprp'),10],[box('ipco'),9],[ipma+9,1],[box('iloc')+22,10]])avif.writeUInt32BE(avif.readUInt32BE(offset)+delta,offset);
    const rotated=await evaluate(session,`(async()=>{
      const blob=await(await fetch('data:image/avif;base64,${avif.toString('base64')}')).blob();
      const png=await MediaLatchImageConvert.convert(blob,'png');
      const image=await createImageBitmap(png);try{return [png.type,image.width,image.height];}finally{image.close();}
    })()`);
    assert.deepEqual(rotated,['image/png',160,240],'oriented AVIF must keep its rotated dimensions');
    results.push({name:'media tools: actual AVIF rotation survives conversion',passed:true});
  }finally{await send('Target.closeTarget',{targetId:postingTarget}).catch(()=>{});}
  let ready = false;
  for (let i = 0; i < 100 && !ready; i++) { ready = await evaluate(sw, "typeof downloadManager !== 'undefined' && Boolean(downloadManager)").catch(() => false); if (!ready) await sleep(150); }
  assert(ready, `extension manager did not initialize: ${JSON.stringify({ worker, workerErrors })}`);
  await evaluate(sw, 'downloadManager.ready.then(() => true)');
  await evaluate(sw, `chrome.storage.local.set({ uiLanguage: 'en', debugEnabled: true }).then(() => true)`);

  // Drive the real privileged worker-to-offscreen conversion, with a two-frame CDN fixture and private-file readback.
  const pixiv = await evaluate(sw, `(async () => {
    const source = 'generated-gif:' + crypto.randomUUID();
    const id = MediaLatchFrameFiles.jobId(source), root = () => navigator.storage.getDirectory();
    const owner = acquireOffscreenTask();
    try {
      await ensureOffscreenDocument();
      const result = await offscreenRequest({action:'CONVERT_PIXIV_UGOIRA_TO_GIF',
        url:${JSON.stringify('https://i.pximg.net' + pixivPath + pixivQuery)}, source,
        animation:{illustId:'1', mimeType:'image/png', frames:${JSON.stringify(pixivFrames)}}});
      if (!result?.success) throw Error('Pixiv conversion: ' + result?.error);
      const file = await MediaLatchFrameFiles.read(root, source, id);
      return {duration:result.durationMs, size:result.size, bytes:[...new Uint8Array(await file.arrayBuffer())]};
    } finally {
      try { await MediaLatchFrameFiles.remove(root, id); } finally { await releaseOffscreenTask(owner); }
    }
  })()`);
  const gif = Buffer.from(pixiv.bytes), gce = Buffer.from([0x21,0xf9,0x04]), delays = [];
  for (let at = gif.indexOf(gce); at !== -1; at = gif.indexOf(gce, at + gce.length)) delays.push(gif.readUInt16LE(at + 4) * 10);
  assert.equal(gif.length, pixiv.size);
  assert.equal(gif.subarray(0, 6).toString(), 'GIF89a');
  assert.deepEqual([gif.readUInt16LE(6), gif.readUInt16LE(8), pixiv.duration, gif.at(-1)], [16, 16, 130, 0x3b]);
  assert.deepEqual(delays, [40, 90], 'GIF contains both frames with distinct delays');
  assert.deepEqual(pixivRequests.filter(r => r.method === 'GET'), [{method:'GET', path:pixivPath + pixivQuery}]);
  results.push({name:'Pixiv Ugoira: native offscreen encodes both frames and stages the GIF',passed:true});
  console.log('PASS Pixiv Ugoira: native worker, decoder, encoder and private file readback');

  // Test actual extension page widths and localization without changing the owner browser.
  for (const lang of ['en', 'ru']) {
    await evaluate(sw, `chrome.storage.local.set({uiLanguage:${JSON.stringify(lang)}})`);
    for (const [page, width, height] of [['quick.html',424,540], ['popup.html',390,800], ['popup.html',1440,900]]) {
      const {targetId} = await send('Target.createTarget', {url:'about:blank'});
      try {
        const session = (await send('Target.attachToTarget', {targetId, flatten:true})).sessionId;
        await send('Emulation.setDeviceMetricsOverride', {width, height, deviceScaleFactor:1, mobile:false}, session);
        await send('Page.navigate', {url:new URL('popup/' + page, worker.url).href}, session);
        let dimensions;
        for (let i = 0; i < 50 && !dimensions; i++) {
          dimensions = await evaluate(session, `(() => {
            if (document.documentElement.lang !== ${JSON.stringify(lang)} || !document.querySelector('#root')?.firstElementChild) return null;
            return [innerWidth, document.documentElement.scrollWidth];
          })()`).catch(() => null);
          if (!dimensions) await sleep(100);
        }
        assert(dimensions?.[0] === width && dimensions[1] <= width + 1,
          `Concept B: ${page} ${lang} at ${width}px must mount without horizontal overflow (got ${JSON.stringify(dimensions)})`);
        results.push({name:`Concept B: ${page} ${lang} at ${width}px fits the viewport`,passed:true});
      } finally { await send('Target.closeTarget', {targetId}).catch(() => {}); }
    }
  }
  await evaluate(sw, "chrome.storage.local.set({uiLanguage:'en'})");
  console.log('PASS Concept B: 6 localized layouts in Chromium');


  await checkDraftOrder({ root, workerUrl:worker.url, send, evaluate, sleep, path, readFile:fs.readFileSync });
  results.push({name:'Draft order: pointer and keyboard changes persist after reopening',passed:true});
  console.log('PASS Draft order: pointer and keyboard changes persist after reopening');

  }
  async function open(mode, clip) {
    const id = clip || ++n, { targetId } = await send('Target.createTarget', { url: 'about:blank' });
    const session = (await send('Target.attachToTarget', { targetId, flatten: true })).sessionId;
    await send('Page.enable', {}, session);
    if (id === 1) console.log(`Native fixture viewport: ${JSON.stringify(await evaluate(session, '[innerWidth, innerHeight]'))} -> 900x800`);
    // Fixed fixture coordinates must stay inside the viewport on every headless platform.
    await send('Emulation.setDeviceMetricsOverride', { width: 900, height: 800, deviceScaleFactor: 1, mobile: false }, session);
    let nav; // the extension's first-run tab can pre-empt the first navigations after start-up: retry those
    for (let i = 0; i < 6; i++) { nav = await send('Page.navigate', { url: clip ? `https://vkvideo.ru/clip-1_${clip}` : `https://vk.ru/photo-${mode}-${id}` }, session); if (!nav.errorText) break; await sleep(1000); }
    assert(!nav.errorText, `navigation: ${nav.errorText}`); await sleep(1800);
    await send('Page.bringToFront', {}, session);
    return { id, mode, session, targetId, clip, url: clip ? clipUrl(clip) : photoUrl(mode, id) };
  }
  const mouse = (s, type, x, y, button = 'none') => send('Input.dispatchMouseEvent', { type, x, y, button, clickCount: button === 'none' ? 0 : 1, buttons: button === 'left' ? 1 : button === 'right' ? 2 : 0 }, s.session);
  async function inline(s) {
    if (s.clip) { // the clip's own Copy/Download rail, shown on hover in the upper-left corner of the clip: its second button is Download
      await mouse(s, 'mouseMoved', 325, 280);
      let b = null;
      for (let i = 0; i < 30 && !b; i++) { await sleep(150); b = await evaluate(s.session, `(() => { const e = document.querySelectorAll('.ml-vkclip-rail button')[1], x = e && e.getBoundingClientRect(); return x && x.width > 0 ? [x.x + x.width / 2, x.y + x.height / 2] : null; })()`); }
      assert(b, 'the clip rail did not appear'); await sleep(300);
      await mouse(s, 'mouseMoved', b[0], b[1]); await mouse(s, 'mousePressed', b[0], b[1], 'left'); await mouse(s, 'mouseReleased', b[0], b[1], 'left');
      return;
    }
    await mouse(s, 'mouseMoved', 450, 450);
    let r = null;
    for (let i = 0; i < 30 && !r; i++) { await sleep(150); r = await evaluate(s.session, `(() => { const h = document.querySelector('[data-image-saver-inline="vk"]'); const b = h && h.getBoundingClientRect(); return b && b.width > 0 ? [b.x, b.y] : null; })()`); }
    assert(r, `${s.mode}: the inline control did not appear (${await evaluate(s.session, `JSON.stringify({ href: location.href, viewport: [innerWidth, innerHeight], hit: document.elementFromPoint(450, 450)?.tagName, img: [...document.images].map((i) => [i.complete, i.naturalWidth, i.getBoundingClientRect().width]), host: Boolean(document.querySelector('[data-image-saver-inline]')), vis: document.visibilityState, focus: document.hasFocus() })`)})`);
    await sleep(1700); // the control's own click guard
    await mouse(s, 'mouseMoved', r[0] + 16, r[1] + 16); await mouse(s, 'mousePressed', r[0] + 16, r[1] + 16, 'left'); await mouse(s, 'mouseReleased', r[0] + 16, r[1] + 16, 'left');
  }
  async function menu(s) { // a real right-press arms the page capture; the registered menu handler then receives the browser's click info
    const at = s.clip ? [325, 280] : [450, 450];
    await mouse(s, 'mouseMoved', ...at); await sleep(300);
    await mouse(s, 'mousePressed', ...at, 'right'); await mouse(s, 'mouseReleased', ...at, 'right'); await sleep(300);
    if (s.clip) return void await evaluate(sw, `chrome.tabs.query({ url: 'https://vkvideo.ru/*' }).then((tabs) => onContextMenuClicked({ menuItemId: 'save-image-item', frameId: 0, pageUrl: 'https://vkvideo.ru/clip-1_${s.clip}' }, tabs.find((t) => t.url.endsWith('_${s.clip}'))).then(() => true))`);
    await evaluate(sw, `chrome.tabs.query({ url: 'https://vk.ru/*' }).then((tabs) => onContextMenuClicked({ menuItemId: 'save-image-item', srcUrl: ${JSON.stringify(s.url)}, pageUrl: 'https://vk.ru/photo-${s.mode}-${s.id}', frameId: 0, mediaType: 'image' }, tabs.find((t) => t.url.endsWith('-${s.id}'))).then(() => true))`);
  }
  const {targetId:settingsTarget}=await send('Target.createTarget',{url:worker.url.replace(/background\.js$/, 'popup/popup.html#saving')});
  const settingsSession=(await send('Target.attachToTarget',{targetId:settingsTarget,flatten:true})).sessionId;
  try {
    const session=settingsSession;
    await send('Page.enable',{},session);await send('Page.bringToFront',{},session);
    let metrics;
    for(let i=0;i<100 && !metrics;i++){
      metrics=await evaluate(session,`(() => {const box=document.querySelector('#askMp4Format'),label=document.querySelector('label[for="askMp4Format"]');if(!box || box.disabled || !label)return null;const b=box.getBoundingClientRect(),l=label.getBoundingClientRect();return {checked:box.getAttribute('aria-checked'),divider:getComputedStyle(box.parentElement).borderBottomWidth,boxCenter:b.y+b.height/2,labelCenter:l.y+l.height/2};})()`).catch(()=>null);
      if(!metrics)await sleep(100);
    }
    assert(metrics && metrics.checked==='true' && metrics.divider==='0px' && Math.abs(metrics.boxCenter-metrics.labelCenter)<=1,'Saving checkbox is enabled and vertically centered on its label');
    results.push({name:'Saving checkbox alignment (native layout)',passed:true,metrics});console.log('PASS Saving checkbox alignment (native layout)');
  } finally {if (!store) await send('Target.closeTarget',{targetId:settingsTarget}).catch(()=>{});}
  // Native choice UI only: trusted pointer/keyboard input in an isolated visible fixture; no site/account acceptance claim.
  if(!arg('--media-tools-only')){
  if (!store) for(const choice of ['mp4','gif','cancel','navigate','spa']) {
    const s=await open('choice'),op='native-choice-'+choice;
    try {
      await mouse(s,'mousePressed',400,300,'left');await mouse(s,'mouseReleased',400,300,'left');
      await evaluate(sw,`chrome.storage.local.set({uiLanguage:${JSON.stringify(choice==='gif'?'ru':'en')},uiTheme:${JSON.stringify(choice==='gif'?'light':'red')}})`);
      await evaluate(sw,`chrome.tabs.query({url:'https://vk.ru/*'}).then(tabs=>{const tab=tabs.find(t=>t.url.endsWith('-${s.id}'));registerMediaChoice('${op}',{frameId:0,pageUrl:tab.url},tab);globalThis.__nativeChoice=null;void chooseMp4Output('${op}').then(value=>globalThis.__nativeChoice=value,error=>globalThis.__nativeChoice=error.message);return true;})`);
      let button;
      const find=(node)=>node.nodeName==='BUTTON' && node.attributes?.includes('data-format') && node.attributes?.includes(choice==='gif'?'gif':'mp4')?node:[...(node.children||[]),...(node.shadowRoots||[])].map(find).find(Boolean);
      for(let i=0;i<80 && !button;i++){button=find((await send('DOM.getDocument',{depth:-1,pierce:true},s.session)).root);if(!button)await sleep(50);}
      assert(button,'the real closed-shadow choice appeared');
      const {model}=await send('DOM.getBoxModel',{nodeId:button.nodeId},s.session),q=model.border;
      assert(q[0]>=8 && q[0]<900 && q[1]>=300 && q[1]<700,'popover is anchored near the trusted click and within the viewport');
      const {object}=await send('DOM.resolveNode',{nodeId:button.nodeId},s.session);
      await send('Runtime.callFunctionOn',{objectId:object.objectId,functionDeclaration:'function(){this.click()}'},s.session);
      assert.equal(await evaluate(sw,'__nativeChoice'),null,'synthetic page click cannot choose a format');
      if(choice==='cancel')await send('Input.dispatchKeyEvent',{type:'keyDown',key:'Escape',code:'Escape',windowsVirtualKeyCode:27},s.session);
      else if(choice==='navigate')await send('Page.navigate',{url:'about:blank'},s.session);
      else if(choice==='spa')await evaluate(s.session,"history.pushState({},'', '/different-post')");
      else {const x=(q[0]+q[4])/2,y=(q[1]+q[5])/2;await mouse(s,'mousePressed',x,y,'left');await mouse(s,'mouseReleased',x,y,'left');}
      let result=null;for(let i=0;i<80 && result===null;i++){result=await evaluate(sw,'__nativeChoice');if(result===null)await sleep(50);}
      assert.equal(result,['cancel','navigate','spa'].includes(choice)?'CANCELLED':choice,'trusted selection or cancellation reaches the worker');
      results.push({name:'format choice UI: '+choice,passed:true});console.log('PASS format choice UI: '+choice);
    } finally {await evaluate(sw,`forgetMediaChoice('${op}')`).catch(()=>{});await send('Target.closeTarget',{targetId:s.targetId}).catch(()=>{});}
  }
  await evaluate(sw,"chrome.storage.local.set({uiLanguage:'en',askMp4Format:false})"); // request-contract fixtures below exercise the documented disabled behavior
  const files = async () => (await evaluate(sw, `chrome.downloads.search({ state: 'complete', orderBy: ['startTime'] }).then((d) => d.map((x) => x.filename))`)).filter((f) => path.resolve(f).startsWith(path.resolve(downloads)));
  const journal = async (since) => {
    const log = store ? await evaluate(settingsSession,"chrome.runtime.sendMessage({action:'DEBUG_LIST'})") : await evaluate(sw,'debugJournal.list()');
    const events = Array.isArray(log) ? log : log.events;
    assert(Array.isArray(events),'debug journal unavailable');
    return events.filter(e=>e.seq>since).map(e=>({seq:e.seq,fail:e.why||'',ev:[e.comp,e.act,e.out,e.why||''].join('.')+(e.d?' '+JSON.stringify(e.d):'')}));
  };
  const mine = (s) => log.filter((r) => r.path === (s.clip ? `/recoding/clip-${s.clip}.mp4` : `/impg/${s.mode}-${s.id}.png`));
  const shape = (s) => mine(s).map((r) => `${r.method}${r.range ? ' ' + r.range : ''}${r.cond ? ' cond' : ''}`);

  const only = process.env.NATIVE_ONLY; // debugging aid: run the cases of one fixture mode; NATIVE_VERBOSE=1 prints the extension's journal events per case
  async function run(name, mode, via, expect) {
    if ((only && mode !== only) || (store && via==='menu')) return;
    await evaluate(sw, `chrome.storage.local.set({askMp4Format:${Boolean(expect.splitEnabled)},filenameTemplate:${JSON.stringify(expect.filenameTemplate || 'original')}})`);
    const s = await open(mode, expect.clip), before = (await files()).length, mark = Math.max(0, ...(await journal(0)).map((e) => e.seq));
    if (via === 'inline') await inline(s); else await menu(s);
    if (expect.closeSource) {
      const url = new URL(s.url), key = url.pathname + url.search;
      for (let i = 0; i < 100 && !heldBodies.has(key); i++) await sleep(50);
      assert(heldBodies.has(key), 'the exact selected response has started and its body is not yet complete');
      const finishBody = heldBodies.get(key);
      await send('Target.closeTarget', { targetId: s.targetId });
      finishBody();
    }
    for (let i = 0; i < 40 && (await files()).length === before && !expect.refused; i++) await sleep(150);
    await sleep(expect.refused ? 2500 : 400);
    const saved = (await files()).slice(before), reason = (await journal(mark)).map((e) => e.fail).filter(Boolean);
    const record = { name, mode, via, requests: shape(s), saved: saved.length, ...(expect.closeSource ? {sourceClosedBeforeBodyComplete:true} : {}), failures: [...new Set(reason)], events: process.env.NATIVE_VERBOSE ? (await journal(mark)).map((e) => e.ev) : undefined };
    try {
      if (expect.splitEnabled) {
        const root=(await send('DOM.getDocument',{depth:-1,pierce:true},s.session)).root;
        const picker=node=>node.nodeName==='BUTTON' && node.attributes?.includes('data-format') || [...(node.children || []),...(node.shadowRoots || [])].some(picker);
        assert(!picker(root),'no format picker for VK');
      }
      assert(mine(s).every((r) => r.query === SIGN), 'the exact signed address travels unchanged');
      assert.deepEqual(record.requests, expect.requests, 'request sequence');
      if (expect.refused) { assert.equal(saved.length, 0, 'nothing is exported'); assert(record.failures.some((w) => expect.refused.includes(w)), `failure ${expect.refused} recorded, got ${record.failures}`); }
      else { assert.equal(saved.length, 1, 'one completed file'); const bytes = expect.clip ? video : image; assert(fs.readFileSync(saved[0]).equals(bytes), 'exact bytes'); record.sha256 = crypto.createHash('sha256').update(fs.readFileSync(saved[0])).digest('hex'); record.file = path.basename(saved[0]); if (expect.file) assert.equal(record.file, expect.file, 'file name'); }
      record.passed = true;
    } catch (e) { record.passed = false; record.error = e.message; }
    await send('Target.closeTarget', { targetId: s.targetId }).catch(() => {}); // one page per case: the menu handler finds its tab by address
    results.push(record); console.log(`${record.passed ? 'PASS' : 'FAIL'} ${name}: ${record.requests.join(' | ')}${record.passed ? '' : '  <- ' + record.error}`);
    if (record.events) console.log(record.events.join('\n'));
  }

  const probe = 'GET bytes=0-0', full = 'GET';
  // Actual module Workers under the installed extension's CSP, with neither credentials nor network.
  if (!only || only === 'mega') {
    const {targetId}=await send('Target.createTarget',{url:worker.url.replace('background.js','offscreen.html')});
    try {
      const s=(await send('Target.attachToTarget',{targetId,flatten:true})).sessionId;
      await send('Runtime.enable',{},s);await sleep(300);
      const probes=[['offscreen/mega_worker.mjs',{action:'login',input:{email:'invalid',password:''}},'CLOUD_LOGIN_INVALID']];
      // Packaged runtimes exclude diagnostic code. The source run covers the extra crypto fixture.
      const cryptoFixture='tools/native/mega_crypto_worker.mjs';
      if(fs.existsSync(path.join(root,cryptoFixture)))probes.unshift([cryptoFixture,null,'ok']);
      for(const [file,input,expected] of probes){
        const value=await evaluate(s,`new Promise((resolve,reject)=>{const w=new Worker(chrome.runtime.getURL(${JSON.stringify(file)}),{type:'module'});const t=setTimeout(()=>{w.terminate();reject(Error('MEGA Worker timeout'));},10000);w.onerror=e=>{clearTimeout(t);w.terminate();reject(Error(e.message));};w.onmessage=e=>{clearTimeout(t);w.terminate();resolve(e.data);};if(${JSON.stringify(input)})w.postMessage(${JSON.stringify(input)});})`);
        assert(expected==='ok'?value.ok===true:value.event==='error' && value.code===expected,JSON.stringify(value));
        const name='MEGA CSP Worker: '+file;results.push({name,passed:true});console.log('PASS '+name);
      }
    }finally{await send('Target.closeTarget',{targetId}).catch(()=>{});}
  }
  // The demonstrated failure: HEAD refused, a cacheable 206 probe, and a CDN that answers the cache's continuation request with 429.
  await run('cacheable 206 probe, failing cache continuation: complete file (inline)', 'cdn', 'inline', { requests: ['HEAD', probe, full] });
  await run('the same photo through the browser menu entry point', 'cdn', 'menu', { requests: ['HEAD', probe, full] });
  await run('Range ignored by the CDN (200): complete file', 'range-ignored', 'inline', { requests: ['HEAD', probe, full] });
  await run('source tab closes during receiving: exact file still completes', 'slow-close', 'inline', { requests: ['HEAD', full], closeSource: true });
  await run('metadata name omits CDN basename in the actual saved file', 'range-ignored', 'inline', { requests: ['HEAD', probe, full], filenameTemplate: 'site-original', file: 'vk.png' });
  await run('same metadata name gets a safe browser collision number', 'range-ignored', 'inline', { requests: ['HEAD', probe, full], filenameTemplate: 'site-original', file: 'vk (1).png' });
  await run('HTML body after a successful preflight: refused, nothing exported', 'html', 'inline', { requests: ['HEAD', full], refused: ['INVALID_MEDIA'] });
  await run('truncated body: one retry, then refused without exporting', 'truncated', 'inline', { requests: ['HEAD', full, full], refused: ['INCOMPLETE_BODY', 'NETWORK_ERROR', 'DOWNLOAD_FAILED'] });
  await run('true 429 on the transfer: one request, no retry, nothing exported', 'rate', 'inline', { requests: ['HEAD', full], refused: ['RATE_LIMIT'] });
  await run('true 429 on the probe: no transfer, nothing exported', 'rate-probe', 'inline', { requests: ['HEAD', probe], refused: ['RATE_LIMIT'] });
  // VK Clips: the page's own Download API names the file; one complete GET (no HEAD, no Range, no probe), complete MP4 bytes, named by the clip; VK's refusal is final.
  await run('clip Download (inline): the file named by the page API, one complete GET, exact MP4 bytes', 'clip', 'inline', { clip: 1, requests: [full], file: 'clip-1_1.mp4' });
  await run('clip browser menu: the same clip through the registered menu handler', 'clip', 'menu', { clip: 11, requests: [full], file: 'clip-1_11.mp4' });
  await run('VK inline with split enabled: original MP4 and no picker', 'clip', 'inline', {clip:21,splitEnabled:true,requests:[full],file:'clip-1_21.mp4'});
  await run('VK menu with split enabled: original MP4 and no picker', 'clip', 'menu', {clip:31,splitEnabled:true,requests:[full],file:'clip-1_31.mp4'});
  await run('clip refused by VK (API error 15): no transfer, no playback fallback, nothing exported', 'clip', 'inline', { clip: 2, requests: [], refused: ['UNSUPPORTED_SOURCE'] });
  await run('clip address that serves HTML: refused by the staged transfer, nothing exported', 'clip', 'inline', { clip: 3, requests: [full], refused: ['INVALID_MEDIA'] });
  if(!only || only==='range-ignored'){
    const {targetId}=await send('Target.createTarget',{url:worker.url.replace(/background\.js$/,'popup/popup.html#downloads')});
    try{
      const session=(await send('Target.attachToTarget',{targetId,flatten:true})).sessionId;
      let loaded=false;for(let i=0;i<100;i++){if(await evaluate(session,"typeof chrome?.runtime?.sendMessage==='function'").catch(()=>false)){loaded=true;break;}await sleep(50);}
      assert(loaded,'the real extension page has runtime messaging');
      const selected=await evaluate(session,"chrome.runtime.sendMessage({action:'DOWNLOADS_LIST'}).then(s=>s.jobs.filter(j=>j.state==='complete'&&!j.archived&&j.verifiedMime==='image/png').slice(0,2))");
      assert.equal(selected.length,2,'selected-draft fixture needs two actual completed PNG saves');
      const message={action:'POSTS_FROM_SAVES',files:selected.map(({id,op})=>({id,op}))};
      const result=await evaluate(session,`chrome.runtime.sendMessage(${JSON.stringify(message)})`);
      assert(result?.success,'installed selected draft admission: '+result?.error);
      assert.deepEqual(result.draft.items.map(i=>i.name),selected.map(j=>j.filename));
      const hashes=await evaluate(session,`(async()=>{const dir=await(await navigator.storage.getDirectory()).getDirectoryHandle('medialatch-downloads');return Promise.all(${JSON.stringify(result.draft.items.map(i=>i.id))}.map(async id=>{const f=await(await dir.getFileHandle(id)).getFile();return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',await f.arrayBuffer())),b=>b.toString(16).padStart(2,'0')).join('');}));})()`);
      assert(hashes.every(h=>h===crypto.createHash('sha256').update(image).digest('hex')),'both draft files keep the real saved original bytes');
      const again=await evaluate(session,`chrome.runtime.sendMessage(${JSON.stringify(message)})`);
      assert.equal(again.draft.id,result.draft.id,'a repeated real runtime request reuses the draft');
      const remove={action:'POSTS_REMOVE',id:again.draft.id,revision:again.draft.revision};
      const stale=await evaluate(session,`chrome.runtime.sendMessage(${JSON.stringify({...remove,revision:remove.revision-1})})`);
      assert.equal(stale?.error,'POST_CHANGED','installed worker refuses stale deletion');
      assert((await evaluate(session,`chrome.runtime.sendMessage(${JSON.stringify(remove)})`))?.success,'real worker removes the confirmed revision and its copies');
      const remains=await evaluate(session,`(async()=>{const dir=await(await navigator.storage.getDirectory()).getDirectoryHandle('medialatch-downloads');return Promise.all(${JSON.stringify(result.draft.items.map(i=>i.id))}.map(async id=>{try{await dir.getFileHandle(id);return true;}catch(e){if(e.name!=='NotFoundError')throw e;return false;}}));})()`);
      assert(remains.every(v=>!v),'real worker cleanup removes every copied OPFS file');
      results.push({name:'posting247: installed full-page IPC imports two real saves through the actual offscreen adapter, reuses one draft and cleans copies',passed:true});
      console.log('PASS posting247: installed full-page IPC, exact originals, one reusable draft, cleanup');
    }finally{await send('Target.closeTarget',{targetId}).catch(()=>{});}
  }
  // Direct worker entry retains real offscreen decoding/encoding and managed export; it does not prove X's inline controls.
  if (!store && (!only || only === 'x')) {
    const page='https://x.com/native/status/123', url='https://video.twimg.com/tweet_video/native.mp4'+SIGN;
    const {targetId}=await send('Target.createTarget',{url:page});
    try {
      const session=(await send('Target.attachToTarget',{targetId,flatten:true})).sessionId;
      await send('Page.enable',{},session); await send('Page.bringToFront',{},session); await sleep(1000);
      await evaluate(sw,"chrome.storage.local.set({askMp4Format:true})");
      for(const format of ['mp4','gif']) {
        const before=(await files()).length;
        const result=await evaluate(sw,`(async()=>{const tabs=await chrome.tabs.query({url:'https://x.com/*'}),tab=tabs.find(t=>t.url===${JSON.stringify(page)});const op=await fbBegin({pageUrl:${JSON.stringify(page)},sourceUrl:${JSON.stringify(url)}},tab);registerMediaChoice(op,{frameId:0},tab);try{return await executeXTweetVideoGifDownload(${JSON.stringify(url)},{askMp4Format:false,animationFormat:${JSON.stringify(format)},inlineFormat:${JSON.stringify(format)}},{pageUrl:${JSON.stringify(page)},feedbackOp:op});}finally{forgetMediaChoice(op);}})()`);
        assert(result.success,`X ${format} worker request: ${JSON.stringify(result)}`);
        for(let i=0;i<200 && (await files()).length===before;i++)await sleep(150);
        const saved=(await files()).slice(before);assert.equal(saved.length,1,`X ${format}: one completed file`);
        const bytes=fs.readFileSync(saved[0]);
        if(format==='mp4')assert(bytes.equals(video),'X original MP4 bytes');
        else {assert.equal(bytes.subarray(0,6).toString(),'GIF89a','X converted GIF signature');assert.equal(bytes.at(-1),0x3b,'X converted GIF trailer');assert.equal(path.extname(saved[0]),'.gif');}
        const tree=(await send('DOM.getDocument',{depth:-1,pierce:true},session)).root;
        const picker=node=>node.nodeName==='BUTTON' && node.attributes?.includes('data-format') || [...(node.children || []),...(node.shadowRoots || [])].some(picker);
        assert(!picker(tree),'X explicit worker request shows no picker');
        results.push({name:`X worker explicit ${format}: real output, no picker`,passed:true});console.log(`PASS X worker explicit ${format}: real output, no picker`);
      }
      assert(log.filter(r=>r.path==='/tweet_video/native.mp4').every(r=>r.query===SIGN),'X exact signed address');
    } finally {await send('Target.closeTarget',{targetId}).catch(()=>{});}
  }
  if (!store) {
  const {targetId:storageTarget}=await send('Target.createTarget',{url:'about:blank'});
  try{
    const storageSession=(await send('Target.attachToTarget',{targetId:storageTarget,flatten:true})).sessionId;
    await send('Page.enable',{},storageSession);
    await send('Page.navigate',{url:'https://vk.ru/__medialatch-native/history'},storageSession);
    const storageReady=async()=>{
      for(let i=0;i<100;i++){if(await evaluate(storageSession,"!globalThis.__storageReload && typeof MediaLatchDownloads==='object' && typeof MediaLatchThumbnails==='object' && typeof MediaLatchPosts==='object' && typeof MediaLatchStaging==='object'").catch(()=>false))return;await sleep(50);}
      throw Error('native history fixture scripts did not load');
    };
    await storageReady();
    const storageResults=await evaluate(storageSession,`(${historyStorageCases.toString()})()`);
    storageResults.push(...await evaluate(storageSession,`(${postingStorageCases.toString()})()`));
    await evaluate(storageSession,'globalThis.__storageReload=true');await send('Page.reload',{},storageSession);
    await storageReady();storageResults.push(await evaluate(storageSession,`(${historyStorageReadback.toString()})()`));
    storageResults.push(await evaluate(storageSession,`(${postingStorageReadback.toString()})()`));
    for(const name of storageResults){results.push({name:'history: '+name,passed:true});console.log('PASS history: '+name);}
  }finally{await send('Target.closeTarget',{targetId:storageTarget}).catch(()=>{});}
  }
  }
  if (store) {
    await send('Target.closeTarget',{targetId:settingsTarget});
    assert.equal(workerErrors.length,0,'no worker exceptions');
  } else {
  const avif=fs.readFileSync(path.join(fixtureRoot,'avif','avif-pic-small.avif'));
  const data='data:image/avif;base64,'+avif.toString('base64'),name='media-tools-native.avif';
  const operation=await evaluate(sw,`(async()=>{
    const op=await fbBegin({sourceUrl:'https://example.test/media-tools.avif'});
    await chrome.storage.local.set({imageConversion:'auto',firstRunGuideDismissed:true,whatsNewSeenVersion:chrome.runtime.getManifest().version});
    try{await managedDownload({url:${JSON.stringify(data)},filename:${JSON.stringify(name)}},op,'image/avif');return op;}
    finally{await chrome.storage.local.remove('imageConversion');}
  })()`);
  let savedMedia;
  for(let n=0;n<60&&!savedMedia;n++){await sleep(100);savedMedia=await evaluate(sw,`downloadManager.list().then(s=>s.jobs.find(j=>j.op===${JSON.stringify(operation)}&&j.state==='complete'))`);}
  assert.equal(savedMedia?.filename,'media-tools-native.jpg');assert.equal(savedMedia?.verifiedMime,'image/jpeg');
  assert.equal(fs.readFileSync(path.join(downloads,savedMedia.filename)).subarray(0,3).toString('hex'),'ffd8ff');
  results.push({name:'media tools: opt-in AVIF goes through the real queue and writes matching JPEG bytes and extension',passed:true});
  const {targetId:toolsTarget}=await send('Target.createTarget',{url:worker.url.replace(/background\.js$/,'popup/popup.html#downloads')});
  try{
    const session=(await send('Target.attachToTarget',{targetId:toolsTarget,flatten:true})).sessionId;
    const selector=JSON.stringify(`[data-job="${savedMedia.id}"]`),row=`document.querySelector(${selector})`;
    const findButton=`${row}?.querySelector('[data-slot="media-tool-find"]')`;
    const wait=async expression=>{for(let n=0;n<75;n++){const value=await evaluate(session,`Boolean(${expression})`).catch(()=>false);if(value)return value;await sleep(80);}const state=await evaluate(session,`({active:document.activeElement?.outerHTML?.slice(0,400),menus:[...document.querySelectorAll('[role="menu"],[role="dialog"]')].map(e=>e.textContent.slice(0,400))})`);throw Error('media tools UI did not reach '+expression+' '+JSON.stringify(state));};
    const press=async(key,code,windowsVirtualKeyCode)=>{for(const type of ['keyDown','keyUp'])await send('Input.dispatchKeyEvent',{type,key,code,windowsVirtualKeyCode},session);};
    const screenshot=async name=>{const out=arg('--out');if(typeof out!=='string')return;const shot=await send('Page.captureScreenshot',{format:'png',captureBeyondViewport:false},session);fs.writeFileSync(path.join(path.dirname(out),name+'.png'),Buffer.from(shot.data,'base64'));};
    const click=async expression=>{const point=await evaluate(session,`(()=>{const el=${expression};el.scrollIntoView({block:'center'});const r=el.getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2};})()`);for(const type of ['mousePressed','mouseReleased'])await send('Input.dispatchMouseEvent',{type,...point,button:'left',clickCount:1},session);};
    await wait(`${row}?.getAttribute('aria-keyshortcuts')==='Space'`);
    for(const width of [390,1440]){
      await send('Emulation.setDeviceMetricsOverride',{width,height:800,deviceScaleFactor:1,mobile:false},session);
      await evaluate(session,`${row}.focus()`);
      await press(' ','Space',32);
      await wait(`document.querySelector('[data-slot="image-preview-original"]')?.naturalWidth>0`);
      assert(await evaluate(session,`(()=>{const r=document.querySelector('[data-slot="image-preview"]').getBoundingClientRect();return r.width>0&&r.left>=0&&r.right<=innerWidth+1&&r.top>=0&&r.bottom<=innerHeight+1;})()`),'preview fits the manager viewport');
      await screenshot('media-tools-quick-look-'+width);
      await press('Escape','Escape',27);
      await wait(`!document.querySelector('[data-slot="image-preview"]')&&document.activeElement===${row}`);
      results.push({name:`media tools: Quick Look displays the actual file at ${width}px and returns focus on Escape`,passed:true});
    }
    assert(!(await evaluate(session,`Boolean(${findButton})`)),'the Downloads row leaves Find original to the toolbar popup');
    await send('Page.navigate',{url:worker.url.replace(/background\.js$/,'popup/quick.html')},session);
    await send('Emulation.setDeviceMetricsOverride',{width:424,height:540,deviceScaleFactor:1,mobile:false},session);
    for(const site of ['SauceNAO','IQDB']){
      await send('Page.bringToFront',{},session);
      await wait(findButton);
      await click(findButton);
      const button=`[...document.querySelectorAll('[data-slot="media-tool-dialog"] button')].find(b=>b.textContent===${JSON.stringify(site)})`;
      await wait(`${button}&&!${button}.disabled`);
      assert(await evaluate(session,`(()=>{const el=document.querySelector('[data-slot="media-tool-dialog"]'),r=el.getBoundingClientRect();return el.scrollWidth<=el.clientWidth+1&&r.left>=0&&r.right<=innerWidth+1&&r.top>=0&&r.bottom<=innerHeight+1;})()`),'image tools fit the viewport without horizontal overflow');
      await screenshot('media-tools-search-'+site);
      assert.equal(reverseSearches.length,site==='SauceNAO'?0:1,'opening the search panel makes no external query');
      await click(button);
      for(let n=0;n<60 && reverseSearches.length<(site==='SauceNAO'?1:2);n++)await sleep(100);
      assert.equal(reverseSearches.length,site==='SauceNAO'?1:2,'explicit search sends exactly one image');
      const request=reverseSearches.at(-1),body=request.bytes.toString('latin1');
      assert.equal(request.method,'POST');assert.match(request.type,/^multipart\/form-data; boundary=/);
      assert.match(body,/name="file"; filename="image.jpg"/);assert(!body.includes(name) && !body.includes('example.test') && !request.referer,'only anonymized image bytes leave the extension');
      results.push({name:`media tools: ${site} gets one anonymized JPEG only after explicit confirmation (local HTTP fixture)`,passed:true});
      await send('Page.bringToFront',{},session);
      await press('Escape','Escape',27);await wait(`!document.querySelector('[data-slot="media-tool-dialog"]')`);
    }
    await wait(findButton);
    await click(findButton);
    await wait(`document.querySelector('[data-slot="media-tool-dialog"]')`);
    assert(await evaluate(session,`(()=>{const r=document.querySelector('[data-slot="media-tool-dialog"]').getBoundingClientRect();return r.left>=0&&r.right<=424&&r.top>=0&&r.bottom<=540&&document.documentElement.scrollWidth<=424;})()`),'file tool dialog fits the 424px popup');
    await screenshot('media-tools-popup-424');
    assert.equal(reverseSearches.length,2,'opening a popup tool does not repeat the search');
    results.push({name:'media tools: Find original is available in the native 424px popup without horizontal overflow',passed:true});
  }finally{await send('Target.closeTarget',{targetId:toolsTarget}).catch(()=>{});}
  }
} catch (e) {
  results.push({ name: 'harness', passed: false, error: e.stack });
  console.error(e.stack);
} finally {
  await cleanup();
}
const out = arg('--out');
if (typeof out === 'string') fs.writeFileSync(out, JSON.stringify({ root, browser: path.basename(browser), mode:store?'store':'source', results }, null, 2) + '\n');
const failed = results.filter((r) => !r.passed).length;
console.log(`${results.length - failed}/${results.length} native cases passed`);
process.exit(failed || !results.length ? 1 : 0);
