const assert=require('node:assert/strict');
const crypto=require('node:crypto'),fs=require('node:fs'),path=require('node:path'),zlib=require('node:zlib');
require('../worker/toolbar_badge.js');
function decodeRgbaPng(buf){
  assert.deepEqual([...buf.subarray(0,8)],[0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a],'Valid PNG signature');
  let pos=8,w=0,h=0,depth=0,ct=0;const idat=[];
  while(pos<buf.length){
    const len=buf.readUInt32BE(pos),type=buf.subarray(pos+4,pos+8).toString('ascii'),data=buf.subarray(pos+8,pos+8+len);
    if(type==='IHDR'){w=data.readUInt32BE(0);h=data.readUInt32BE(4);depth=data[8];ct=data[9];}
    else if(type==='IDAT')idat.push(data);
    pos+=12+len;
  }
  assert.equal(depth,8);assert.equal(ct,6,'Small toolbar icons retain 8-bit RGBA alpha');
  const raw=zlib.inflateSync(Buffer.concat(idat)),stride=w*4,rgba=Buffer.alloc(w*h*4),prev=Buffer.alloc(stride),cur=Buffer.alloc(stride);
  const paeth=(a,b,c)=>{const p=a+b-c,pa=Math.abs(p-a),pb=Math.abs(p-b),pc=Math.abs(p-c);return pa<=pb&&pa<=pc?a:pb<=pc?b:c;};
  for(let y=0;y<h;y++){
    const f=raw[y*(stride+1)];
    for(let i=0;i<stride;i++){
      const x=raw[y*(stride+1)+1+i],a=i>=4?cur[i-4]:0,b=prev[i],c=i>=4?prev[i-4]:0;
      cur[i]=(x+(f===1?a:f===2?b:f===3?((a+b)>>1):f===4?paeth(a,b,c):0))&255;
    }
    cur.copy(prev);cur.copy(rgba,y*stride);
  }
  return {w,h,rgba,px:(x,y)=>{const i=(y*w+x)*4;return [rgba[i],rgba[i+1],rgba[i+2],rgba[i+3]];}};
}
function fixture(){
  const state={downloads:0,pending:0,resolving:0,failures:0},writes=[],timers=new Map();
  let text='',color='',clock=0,seq=0,read=async()=>({...state});
  const badge=globalThis.MediaLatchToolbarBadge.create({
    action:{getBadgeText:async()=>text,setBadgeText:async v=>{text=v.text;writes.push(text);},setBadgeBackgroundColor:async v=>{color=v.color;}},
    readState:()=>read(),setTimer:(fn,delay)=>{const id=++seq;timers.set(id,{fn,time:clock+delay});return id;},clearTimer:id=>timers.delete(id)
  });
  return {state,badge,writes,get text(){return text;},get color(){return color;},read:fn=>{read=fn;},advance:async ms=>{clock+=ms;for(const[id,t]of [...timers])if(t.time<=clock){timers.delete(id);t.fn();}for(let i=0;i<12;i++)await Promise.resolve();}};
}
(async()=>{
  const f=fixture();f.state.downloads=2;await f.badge.set('DL','#9333ea');
  f.state.downloads=1;await f.badge.flash('OK','#22c55e');await f.badge.refresh();
  assert.deepEqual(f.writes,['DL'],'A peer completion cannot flash OK over active downloads');
  f.state.resolving=1;await f.badge.set('...','#9333ea');assert.equal(f.text,'DL','Activity cannot regress to resolving between items');
  f.state.downloads=0;f.state.resolving=0;await f.badge.refresh();await f.advance(699);assert.equal(f.text,'DL','Short idle gaps do not clear the indicator');
  f.state.pending=1;await f.badge.refresh();await f.advance(1);assert.equal(f.text,'DL','A queued acquisition cancels the stale idle clear');
  f.state.pending=0;await f.badge.flash('OK','#22c55e');assert.equal(f.text,'OK');
  await f.badge.refresh();await f.advance(2499);assert.equal(f.text,'OK','A refresh cannot cancel the result lifetime');
  await f.advance(1);await f.advance(700);assert.equal(f.text,'','The completed series clears once after its result interval');
  const e=fixture();await e.badge.flash('AUTH','#f59e0b');e.state.failures=1;
  await e.badge.refresh();await e.advance(2499);assert.equal(e.text,'AUTH');await e.advance(1);assert.equal(e.text,'!','Unseen failure survives flash expiry');
  const mixed=fixture();await mixed.badge.flash('ERR','#ef4444');mixed.state.downloads=1;
  await mixed.badge.set('DL','#9333ea');await mixed.badge.flash('OK','#22c55e');
  assert.equal(mixed.text,'ERR','Peer progress and completion preserve a readable error');
  mixed.state.downloads=0;await mixed.badge.flash('OK','#22c55e');
  assert.equal(mixed.text,'ERR','The last successful peer cannot shorten the error interval');
  mixed.state.downloads=1;
  await mixed.advance(2500);assert.equal(mixed.text,'DL','Busy state returns after the error interval');
  const race=fixture();let resolve;race.read(()=>new Promise(r=>{resolve=r;}));
  const old=race.badge.refresh();await Promise.resolve();await race.badge.set('DL','#9333ea');resolve({downloads:0,pending:0,resolving:0,failures:0});await old;
  assert.equal(race.text,'DL','A delayed idle snapshot cannot overwrite newer activity');
  const repeat=fixture();repeat.state.pending=1;await repeat.badge.refresh();for(let i=0;i<30;i++)await repeat.badge.refresh();assert.deepEqual(repeat.writes,['DL'],'Identical refreshes do not rewrite browser text');
  const icon=globalThis.MediaLatchToolbarBadge.installThemeIcon;
  const flush=async()=>{for(let i=0;i<24;i++)await Promise.resolve();};
  const icons=[];let changed,releaseRead;
  const init=icon({action:{setIcon:async({path})=>icons.push(path)},storage:{local:{get:()=>new Promise(r=>{releaseRead=r;})},onChanged:{addListener:cb=>{changed=cb;}}}});
  await flush();
  changed({uiTheme:{newValue:'sakura'}},'local');
  releaseRead({uiTheme:'violet'});await init;
  assert.equal(icons.at(-1)[32],'icons/sakura-32.png','A stale initial read cannot overwrite the newer theme');
  const {normalizeTheme}=await import('../ui/src/core/theme.js');
  const prefixes={sakura:'sakura',obsidian:'red',dark:'dark',light:'light'};
  for(const theme of ['sakura','red','dark','light','blue','violet','obsidian','invalid',undefined]){
    changed({uiTheme:{newValue:theme}},'local');await flush();
    const prefix=prefixes[normalizeTheme(theme)];
    assert.deepEqual(icons.at(-1),Object.fromEntries([16,32,48].map(size=>[size,`icons/${prefix}-${size}.png`])));
  }
  const before=icons.length;changed({uiTheme:{newValue:'blue'}},'session');await flush();assert.equal(icons.length,before);
  let releaseIcon,hold=false,fail=false,logged=0,notify;const serial=[];
  await icon({action:{setIcon:async({path})=>{serial.push(path[16]);if(hold){hold=false;await new Promise(r=>{releaseIcon=r;});}if(fail)throw Error('controlled');}},storage:{local:{get:async()=>({uiTheme:'violet'})},onChanged:{addListener:cb=>{notify=cb;}}},log:()=>logged++});
  hold=true;notify({uiTheme:{newValue:'sakura'}},'local');await flush();
  notify({uiTheme:{newValue:'dark'}},'local');notify({uiTheme:{newValue:'light'}},'local');releaseIcon();await flush();
  assert.equal(serial.at(-1),'icons/light-16.png','Serialized icon writes finish with the latest saved theme');
  assert(!serial.includes('icons/dark-16.png'),'Superseded pending writes are skipped');
  fail=true;notify({uiTheme:{newValue:'dark'}},'local');await flush();assert.equal(logged,1);
  fail=false;notify({uiTheme:{newValue:'sakura'}},'local');await flush();assert.equal(serial.at(-1),'icons/sakura-16.png');
  const fallback=[];await icon({action:{setIcon:async({path})=>fallback.push(path[16])},storage:{local:{get:async()=>{throw Error('unreadable');}}}});
  assert.deepEqual(fallback,['icons/red-16.png'],'Unreadable storage uses the Obsidian icon');
  const manifest=require('../manifest.json');
  const fresh=[];await icon({action:{setIcon:async({path})=>fresh.push(path)},storage:{local:{get:async defaults=>defaults}}});
  assert.deepEqual(fresh,[manifest.action.default_icon],'A fresh profile uses the same icon before and after worker startup');
  await icon({action:{},storage:{}});
  for(const theme of ['red','blue','dark','light','sakura'])for(const size of [16,32,48]){
    const png=fs.readFileSync(path.join(__dirname,`../icons/${theme}-${size}.png`));
    assert.equal(png.subarray(1,4).toString(),'PNG');assert.equal(png.readUInt32BE(16),size);assert.equal(png.readUInt32BE(20),size);
  }
  for(const size of [16,32,48,128]){
    const png=fs.readFileSync(path.join(__dirname,`../icons/${size}.png`));
    assert.equal(png.subarray(1,4).toString(),'PNG');assert.equal(png.readUInt32BE(16),size);assert.equal(png.readUInt32BE(20),size);
  }
  const lum=([r,g,b])=>0.2126*r+0.7152*g+0.0722*b;
  for(const size of [16,32]){
    const digests=new Set(),samples={};
    for(const theme of ['violet','blue','dark','light','red','sakura']){
      const prefix=theme==='violet'?'':theme+'-';
      const buf=fs.readFileSync(path.join(__dirname,`../icons/${prefix}${size}.png`));
      digests.add(crypto.createHash('sha256').update(buf).digest('hex'));
      const img=decodeRgbaPng(buf);
      assert.equal(img.w,size);assert.equal(img.h,size);
      assert.deepEqual([img.px(0,0)[3],img.px(size-1,0)[3],img.px(0,size-1)[3],img.px(size-1,size-1)[3]],[0,0,0,0],`${prefix}${size}.png keeps transparent squircle corners`);
      let minX=size,minY=size,maxX=-1,maxY=-1;
      for(let y=0;y<size;y++)for(let x=0;x<size;x++)if(img.px(x,y)[3]>0){if(x<minX)minX=x;if(y<minY)minY=y;if(x>maxX)maxX=x;if(y>maxY)maxY=y;}
      assert.deepEqual([minX,minY,maxX,maxY],[0,0,size-1,size-1],`${prefix}${size}.png fills the pixel grid without inset blur`);
      const leftStem=size===16?img.px(2,7):img.px(6,14),rightStem=size===16?img.px(13,7):img.px(25,14),shaft=size===16?img.px(7,8):img.px(15,16);
      const gapL=size===16?img.px(6,7):img.px(13,15),gapR=size===16?img.px(9,7):img.px(18,15);
      assert.deepEqual(leftStem,[255,255,255,255],`${prefix}${size}.png left M stem is crisp white`);
      assert.deepEqual(rightStem,[255,255,255,255],`${prefix}${size}.png right M stem is crisp white`);
      assert(Math.min(shaft[0],shaft[1],shaft[2])>=225&&shaft[3]===255,`${prefix}${size}.png center arrow shaft stays bright and opaque`);
      assert(gapL[3]===255&&gapR[3]===255&&lum(leftStem)-lum(gapL)>=95&&lum(rightStem)-lum(gapR)>=95,`${prefix}${size}.png preserves negative space beside arrow shaft`);
      samples[theme]=gapL;
    }
    assert.equal(digests.size,6,`All 6 palettes produce distinct ${size}px PNGs`);
    assert(samples.red[0]>samples.red[2]*2,`${size}px red theme stays crimson-dominant`);
    assert(samples.blue[2]>samples.blue[0]*3,`${size}px blue theme stays blue-dominant`);
    assert(Math.max(samples.dark[0],samples.dark[1],samples.dark[2])-Math.min(samples.dark[0],samples.dark[1],samples.dark[2])<=8,`${size}px dark theme stays neutral graphite`);
    assert(lum(samples.light)>lum(samples.violet),`${size}px light theme stays visibly brighter than default violet`);
  }
  const toolbarSvg=fs.readFileSync(path.join(__dirname,'../icons/toolbar-source.svg'),'utf8');
  for(const theme of ['violet','blue','dark','light','red','sakura'])assert(toolbarSvg.includes(`id="theme-${theme}"`),`toolbar-source.svg defines ${theme}`);
  assert(!toolbarSvg.includes('fill-opacity="0.35"'),'toolbar-source.svg removes the muddy inner dark box');
  const {parsePathSegments,parseToolbarSource,renderIcon}=await import('../tools/generate-toolbar-icons.mjs');
  assert.deepEqual(parsePathSegments('M1 2H3V4L5 6z'),[[1,2,3,2],[3,2,3,4],[3,4,5,6],[5,6,1,2]]);
  for(const input of ['M0 0C1 2 3 4 5 6','M0 0m1 1','M0 0L1','M0L1 2'])assert.throws(()=>parsePathSegments(input),/SVG path/,'Unsupported or incomplete paths must fail instead of silently changing the icon');
  for(const [before,after] of [['width="32" height="32"','width="NaN" height="32"'],['width="32" height="32"','width="32" width="31" height="32"'],['stop-color="#9333ea"','stop-color="#9333ea" stop-opacity="0.5"'],['stroke-width="2.65"','stroke-width="2.65" opacity="0.5"'],['stroke-width="2.65"','stroke-width="NaN"'],['data-bezel-32="0.22"','data-bezel-32="1.2"'],['x2="100%"','x2="50%"'],['stroke-linecap="round"','stroke-linecap="square"'],['<g id="master-32" data-size="32">','<g id="master-32" data-size="32" transform="translate(1)">'],['<g id="master-32" data-size="32">','<g id="master-32" data-size="32"><circle/>'],['<g id="master-32" data-size="32">','<g id="master-32" data-size="32"><g>']]){
    assert(toolbarSvg.includes(before));assert.throws(()=>parseToolbarSource(toolbarSvg.replace(before,after)),/toolbar SVG/,'Unsupported geometry must fail before any PNG is written');
  }
  const source=parseToolbarSource(toolbarSvg);
  for(const size of [16,32,48])for(const theme of size===48?['sakura']:['violet','blue','dark','light','red','sakura']){
    const png=fs.readFileSync(path.join(__dirname,`../icons/${theme==='violet'?'':theme+'-'}${size}.png`));
    const decoded=decodeRgbaPng(png),rgba=renderIcon(source.masters[Math.min(size,32)],source.themes[theme],size);
    for(let y=0;y<size;y++)for(let x=0;x<size;x++)assert.deepEqual([...rgba.subarray((y*size+x)*4,(y*size+x+1)*4)],decoded.px(x,y),'SVG master reproduces committed pixels independently of PNG compression');
  }
  console.log('PASS toolbar badge concurrency, result lifetime and theme icon synchronization');
})().catch(error=>{console.error(error);process.exitCode=1;});
