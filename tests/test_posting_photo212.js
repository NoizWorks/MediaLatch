'use strict';
const assert=require('node:assert/strict');require('../offscreen/post_photo');
const P=MediaLatchPostPhoto;
function png(w,h){const a=new Uint8Array(24),v=new DataView(a.buffer);v.setUint32(0,0x89504e47);a.set(Buffer.from('IHDR'),12);v.setUint32(16,w);v.setUint32(20,h);return a;}
const big=(w,h)=>new Blob([png(w,h),new Uint8Array(10000000)],{type:'image/png'});
(async()=>{
 assert.deepEqual(P.size(png(5000,4000),'image/png'),[5000,4000]);
 const jpeg=new Uint8Array([255,216,255,192,0,7,8,0,30,0,20,0]);assert.deepEqual(P.size(jpeg,'image/jpeg'),[20,30]);
 const webp=new Uint8Array(30);webp.set(Buffer.from('RIFF'),0);webp.set(Buffer.from('WEBPVP8X'),8);webp[24]=19;webp[27]=29;assert.deepEqual(P.size(webp,'image/webp'),[20,30]);webp[20]=2;assert.equal(P.size(webp,'image/webp'),undefined);
 let calls=0,closed=0,canvas,lastOptions,qualities=[],fail=false;
 class Canvas{constructor(w,h){this.width=w;this.height=h;canvas=this;}getContext(){return {fillRect(){},drawImage(){}};}async convertToBlob({quality}){qualities.push(quality);return new Blob([new Uint8Array(fail?9600000:quality===.92?9600000:1000)],{type:'image/jpeg'});}}
 const options={Canvas,bitmap:async(blob,o)=>{calls++;lastOptions=o;return {close(){closed++}};}};
 const original=big(5000,4000),before=await original.slice(0,24).arrayBuffer(),copy=await P.optimize(original,options);
 assert.equal(copy.type,'image/jpeg');assert.equal(copy.size,1000);assert.deepEqual(qualities,[.92,.8]);assert.equal(lastOptions.resizeWidth,4096);assert.equal(lastOptions.resizeHeight,3276);assert.equal(canvas.width,0);assert.equal(canvas.height,0);assert.equal(closed,1);assert.deepEqual(await original.slice(0,24).arrayBuffer(),before);assert.equal(original.size,10000024);
 assert.equal(await P.optimize(big(50000,40000),options),null);assert.equal(await P.optimize(big(20000,10),options),null);assert.equal(await P.optimize(new Blob(['small'],{type:'image/png'}),options),null);assert.equal(calls,1);
 webp[20]=0;const small=new Blob([webp],{type:'image/webp'});qualities=[];assert.equal((await P.optimize(small,options)).type,'image/jpeg');assert.equal(closed,2);
 assert.equal(await P.optimize(new Blob([],{type:'image/webp'}),options),null);assert.equal(await P.optimize(new Blob([webp,new Uint8Array(50000000)],{type:'image/webp'}),options),null);
 assert.equal(await P.optimize(small,{...options,bitmap:async()=>{throw Error('decode')}}),null);
 fail=true;qualities=[];assert.equal(await P.optimize(original,options),null);assert.deepEqual(qualities,[.92,.8,.65]);assert.equal(closed,3);assert.equal(canvas.width,0);
 assert.deepEqual(new Uint8Array(await small.arrayBuffer()),webp);
 console.log('PASS posting212 photo: bounded headers/decode, resized disposable JPEG, quality cap/fallback and unchanged original');
})().catch(e=>{console.error(e);process.exitCode=1});
