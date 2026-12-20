'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const {createHash,randomBytes} = require('node:crypto');
const capture = require('../lib/video_frame_capture.js');
require('../lib/folder_path.js');
require('../lib/cloud_destination.js');
require('../lib/cloud_telegram.js');
require('../lib/video_frame_files.js');
require('../lib/media_guard.js');
require('../offscreen/staging.js');
require('../worker/download_manager.js');

function page() {
  const video = (size, area, props={}) => ({tagName:'VIDEO',isConnected:true,readyState:2,videoWidth:size[0],videoHeight:size[1],
    currentSrc:'blob:preview',currentTime:65.8,paused:false,ended:false,rect:{width:area[0],height:area[1]},getBoundingClientRect(){return this.rect;},getRootNode:()=>({}),...props});
  const insufficient = video([3840,2160],[1200,1200],{readyState:1});
  const noPixels = video([0,0],[1200,1200]);
  const hidden = video([3840,2160],[1200,1200],{checkVisibility:()=>false});
  const offscreen = video([3840,2160],[0,0]);
  const paused = video([1920,1080],[700,400],{paused:true});
  const small = video([1280,720],[100,100]);
  const playing = video([3840,2160],[300,300]);
  const container = {getRootNode:()=>({})};
  paused.getRootNode=()=>({host:container});
  const document = {fullscreenElement:null,querySelectorAll:()=>[insufficient,noPixels,hidden,offscreen,small,playing,{shadowRoot:{querySelectorAll:()=>[paused]}}]};
  const calls=[];
  class Canvas {
    constructor(w,h) { this.width=w;this.height=h;calls.push(['canvas',w,h]); }
    getContext() { return {drawImage:(...args)=>calls.push(['draw',...args])}; }
    async convertToBlob(options) { calls.push(options.type);return new Blob(['frame']); }
  }
  class Observer {
    constructor(cb) { this.cb=cb;this.targets=[];queueMicrotask(()=>cb(this.targets.map(target=>({target,intersectionRect:target.rect})))); }
    observe(target) { this.targets.push(target); }
    disconnect() {}
  }
  const world = vm.createContext({document,OffscreenCanvas:Canvas,IntersectionObserver:Observer,Blob,
    setTimeout:(fn,n)=>n===90000 ? 0 : setTimeout(fn,n),clearTimeout});
  const run = vm.runInContext(`(${capture})`, world);
  return {run,world,document,calls,Canvas,container,paused,small,playing};
}

async function selection() {
  const {run,world,document,calls,Canvas,container,paused,small,playing}=page();
  assert.equal((await run('probe','playing')).priority,2);
  assert.equal((await run('encode','playing')).width,3840);
  assert.deepEqual(calls.slice(0,3),[['canvas',3840,2160],['draw',playing,0,0,3840,2160],'image/png']);
  document.fullscreenElement=container;
  assert.equal((await run('probe','fullscreen')).priority,3);
  assert.equal((await run('encode','fullscreen')).width,1920);
  document.fullscreenElement=null; small.ended=true;playing.paused=true;
  assert.equal((await run('probe','paused')).priority,1);
  assert.equal((await run('encode','paused')).width,1920);
  world.__medialatchInlineFrame={ref:new WeakRef(small),source:small.currentSrc,stream:small.srcObject};
  small.srcObject={};
  assert.equal(await run('inline','changed'),null);
  delete small.srcObject;
  assert.equal((await run('inline','inline')).priority,4);
  assert.equal((await run('encode','inline')).width,1280);
  small.srcObject={};
  assert.equal((await run('encode','inline')).error,'VIDEO_FRAME_EMPTY');
  world.__imageSaverContextTarget={at:Date.now(),captureSelection:()=>({element:playing})};
  assert.equal((await run('context','context','blob:preview')).priority,4);
  playing.mediaKeys={};
  assert.equal((await run('encode','context')).error,'VIDEO_FRAME_PROTECTED');
  assert.equal(calls.filter(x=>x[0]==='canvas').length,4);
  playing.mediaKeys=null;
  world.OffscreenCanvas=class extends Canvas { async convertToBlob() { throw new DOMException('cross-origin','SecurityError'); }};
  document.createElement=()=>assert.fail('No DOM fallback on a tainted canvas');
  assert.equal((await run('encode','context')).error,'VIDEO_FRAME_PROTECTED');
  world.OffscreenCanvas=undefined;
  document.createElement=tag=>{
    assert.equal(tag,'canvas');
    const canvas=new Canvas(0,0);
    canvas.toBlob=(resolve,type)=>{assert.equal(type,'image/png'); assert.equal(canvas.width,3840);resolve(new Blob(['frame']));};
    return canvas;
  };
  assert.equal((await run('encode','context')).width,3840);
  playing.currentSrc='blob:replaced';
  assert.equal((await run('encode','context')).error,'VIDEO_FRAME_EMPTY');
  await run('release','context');
  assert.equal(await run('chunk','context',0),null);
  document.querySelectorAll=()=>[{shadowRoot:{querySelectorAll:()=>[paused]}}];
  assert.equal(await run('presence',null),true);
  document.querySelectorAll=()=>[];
  assert.equal(await run('presence',null),false);
  assert.equal(await run('probe','missing'),null);
}

function filenameAndManifest() {
  const name=MediaLatchFrameFiles.filename;
  const youtube='https://www.youtube.com/watch?v=test', frame={time:475.9,width:2560,height:1440};
  for (const counter of ['(1)', '(12)', '(99+)', '[3]']) {
    assert.equal(name(youtube, `${counter} A video - YouTube | YouTube`, frame), 'a-video_youtube_07-55_2560x1440.png');
  }
  assert.equal(name('https://m.x.com/a','My video / X',frame),'my-video_x_07-55_2560x1440.png');
  assert.equal(name('https://m.vk.com/a','Назва: 字/画 | VK',frame),'назва-字-画_vk_07-55_2560x1440.png');
  assert.equal(name('https://www.example.org/a',' <Попытка: A/B?* > ',{time:65.9,width:3840,height:2160}), 'попытка-a-b_example_01-05_3840x2160.png');
  for (const title of ['', '<>', '❤️', '(1) - YouTube']) {
    assert.equal(name(youtube,title,{time:3661,width:7680,height:4320}), 'youtube_01-01-01_7680x4320.png');
  }
  assert.equal(name(youtube,'❤️ किताब',frame),'किताब_youtube_07-55_2560x1440.png');
  assert.equal(name('https://www.example.co.uk/','x',{time:0,width:1,height:1}), 'x_example_00-00_1x1.png');
  const long=name('https://example.org/', '字'.repeat(200), {time:9,width:1920,height:1080});
  assert(/^字+_example_00-09_1920x1080\.png$/u.test(long) && Buffer.byteLength(long) <= ImageSaverFolderPath.LIMITS.segmentBytes);
  assert.equal(ImageSaverFolderPath.normalizeSegment(long),long);
  const fallback='youtube_07-55_2560x1440.png';
  assert.equal(name(youtube,'A video',frame,fallback.length),fallback);
  assert.equal(name(youtube,'A video',frame,fallback.length+2),'a_'+fallback);
  assert.throws(()=>name(youtube,'A video',frame,fallback.length-1),{message:'INVALID_FILENAME'});
  const frameTitle='Big Buck Bunny 60fps 4K - Official Blender Foundation Short Film - YouTube';
  const telegram=name(youtube,frameTitle,frame,undefined,'telegram');
  assert.equal(telegram,'big_buck_bunny_60fps_4k_official_ble_youtube_07_55_2560x1440.png');
  const telegramCjk=name(youtube,'画'.repeat(100),frame,undefined,'telegram');
  assert(Buffer.byteLength(telegramCjk)<=64 && telegramCjk.endsWith('_youtube_07_55_2560x1440.png'));
  const longHostSuffix='_07_55_2560x1440.png';
  assert.equal(name('https://'+'a'.repeat(50)+'.com/', '', frame, undefined, 'telegram'), 'a'.repeat(64-longHostSuffix.length)+longHostSuffix);

  const manifest=require('../manifest.json');
  const {permissions,host_permissions,optional_permissions,optional_host_permissions,content_scripts}=manifest;
  const access=[permissions,host_permissions,optional_permissions,optional_host_permissions,content_scripts.map(({js,...entry})=>entry)];
  // Fingerprint the full access configuration from the v3.1.3 baseline (27652cd).
  assert.equal(createHash('sha256').update(JSON.stringify(access)).digest('hex'),'74a541f6fcdc9b9d35d2d2741323e3a3f1d64ea1bf39cc033acd987357f6b079');
  assert(!manifest.permissions.includes('clipboardWrite'));
  assert(!manifest.host_permissions.some(host=>host.includes('youtube.com')));
  assert.deepEqual(manifest.commands,{'capture-video-frame':{suggested_key:{default:'Alt+Shift+S',mac:'Alt+Shift+S'},description:'Save video frame (PNG)'}});
  assert.equal(manifest.version, require('../ui/package.json').version);
  for (const file of ['background.js','lib/video_frame_capture.js','worker/video_frame_commands.js']) assert(!fs.readFileSync(file,'utf8').includes('captureVisibleTab'));
}

function mockRoot() {
  const stores=new Map();
  const root=async()=>({getDirectoryHandle:async name=>{
    if (!stores.has(name)) stores.set(name,new Map());
    const data=stores.get(name);
    return {keys:()=>data.keys(),removeEntry:async key=>data.delete(key),getFileHandle:async (key,options)=>{
      if (options?.create && !data.has(key)) data.set(key,new Blob());
      if (!data.has(key)) throw new DOMException('Missing','NotFoundError');
      return {getFile:async()=>data.get(key),createWritable:async()=>{
        const parts=[];
        return {write:async part=>parts.push(part),close:async()=>data.set(key,new Blob(parts)),abort:async()=>{}};
      }};
    }};
  }});
  return {root,stores};
}

async function managedCapture() {
  const {root,stores}=mockRoot(), assets=globalThis.MediaLatchFrameFiles;
  const width=3840,height=2160;
  const {encodePng}=await import('../tools/generate-toolbar-icons.mjs');
  const rgba=randomBytes(width*height*4);
  for(let i=3;i<rgba.length;i+=4) {
    rgba[i]=255;
    rgba[i-2]=127;
  }
  const png=encodePng(width,height,rgba);
  assert(png.length >= 10_000_000 && png.length <= 25_000_000,`expected large 4K PNG, got ${png.length}`);
  const source='frame:01234567-abcd-4567-abcd-0123456789ab', id=assets.jobId(source), info={size:png.length,width,height};
  let chunks=0,revoked=0,exported;
  const read=async offset=>{chunks++;return png.subarray(offset,offset+768*1024).toString('base64');};
  await assert.rejects(assets.write(root,source,{...info,width:1920},read),{message:'VIDEO_FRAME_FAILED'});
  assert.equal(stores.get('medialatch-video-frames').size,0);
  chunks=0; await assets.write(root,source,info,read);
  assert.equal(chunks,Math.ceil(png.length/(768*1024)));

  const s=MediaLatchStaging.createStaging({directory:root,fetch:()=>assert.fail('Generated frame must never use the network'),origin:'chrome-extension://test',
    sniff:p=>p[0]===137?'image/png':'',malformed:()=>false,url:blob=>{exported=blob;return 'blob:test/one';},revoke:()=>{revoked++;}});
  await assert.rejects(s.stage({id:'job-other',source,expectedMime:'image/png'}),{message:'INVALID_SOURCE'});
  await assert.rejects(s.stage({id,source,expectedMime:'image/png',maxBytes:1024}),{message:'SIZE_EXCEEDED'});
  assert.equal((await assets.read(root,source,id)).size,png.length);
  const name='test_4k_00-00_3840x2160.png';
  let data={jobs:[],paused:true}, admitted=false;
  const deps={id:()=>assert.fail('Generated source determines the job ID'),store:{get:async()=>structuredClone(data),set:async v=>{data=structuredClone(v);}},
    stage:j=>s.stage(j),verify:j=>s.verify(j.id,j.total,j.mime),remove:s.remove,fileUrl:(id,mime)=>s.fileUrl(id,mime),
    sleep:ms=>new Promise(r=>setTimeout(r,Math.min(ms,10))),export:async (url,filename,j)=>{
      assert.equal(url,'blob:test/one');assert.equal(j.id,id);assert.equal(filename,name);return 1;
    },search:async()=>({id:1,state:'complete',filename:name})};
  const manager=MediaLatchDownloads.createManager(deps);
  void manager.enqueue({url:source,filename:name},{mime:'image/png',onAdmitted:()=>{admitted=true;}});
  for(let tries=0;!admitted && tries<100;tries++)await deps.sleep(5);
  assert(admitted && data.paused && data.jobs[0].state==='queued');
  // The service worker can be interrupted after admission and as staging starts.
  data.jobs[0].state='receiving';
  data.paused=false;
  const restarted=MediaLatchDownloads.createManager(deps);
  await restarted.ready;
  assert.equal((await restarted.list()).jobs[0].error,'WORKER_RESTARTED');
  assert.equal((await assets.read(root,source,id)).size,png.length);
  await restarted.command('retry',id);
  await restarted.drain();
  assert.equal((await restarted.list()).jobs[0].state,'complete');
  assert.equal((await restarted.list()).jobs[0].verifiedMime,'image/png');
  assert.deepEqual(Buffer.from(await exported.arrayBuffer()),png);
  assert.equal(revoked,1);
  assert.equal(stores.get('medialatch-video-frames').size,0);
  assert.equal(stores.get('medialatch-downloads').size,0);
  console.log(`PASS ${width}×${height} PNG, ${png.length} bytes in ${chunks} chunks, durable queue and staging cleanup`);
}

(async()=>{
  await selection();
  filenameAndManifest();
  await managedCapture();
  console.log('PASS video selection, protection, fallback, filenames and manifest');
})().catch(error=>{console.error(error);process.exitCode=1;});
