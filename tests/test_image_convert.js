'use strict';
const assert=require('node:assert/strict');require('../offscreen/image_convert');
const C=MediaLatchImageConvert;
function chunk(tag,data){const b=Buffer.alloc(8+data.length+(data.length&1));b.write(tag);b.writeUInt32LE(data.length,4);Buffer.from(data).copy(b,8);return b;}
function webp(...chunks){const body=Buffer.concat([Buffer.from('WEBP'),...chunks]),header=Buffer.alloc(8);header.write('RIFF');header.writeUInt32LE(body.length,4);return Buffer.concat([header,body]);}
const vp8=chunk('VP8 ',[0,0,0,157,1,42,2,0,3,0]), extended=chunk('VP8X',[0,0,0,0,1,0,0,2,0,0]);
const data=webp(extended,vp8), file=new Blob([data],{type:'image/webp'});
function box(tag,...parts){const payload=Buffer.concat(parts),b=Buffer.alloc(8);b.writeUInt32BE(payload.length+8);b.write(tag,4);return Buffer.concat([b,payload]);}
function ispe(w,h){const b=Buffer.alloc(12);b.writeUInt32BE(w,4);b.writeUInt32BE(h,8);return box('ispe',b);}
function avif({brand='avif',compatible='mif1',sizes=[ispe(2,3)],extra=[]}={}){
 return Buffer.concat([box('ftyp',Buffer.from(brand),Buffer.alloc(4),Buffer.from(compatible)),box('meta',Buffer.alloc(4),box('iprp',box('ipco',...sizes))),...extra]);
}

(async()=>{
 assert.deepEqual(C.webpSize(data),[2,3]);
 assert.equal(C.webpSize(webp(extended,vp8,chunk('ANIM',[]))),null);
 const animated=Buffer.from(extended);animated[8]=2;assert.equal(C.webpSize(webp(animated,vp8)),null);
 assert.equal(C.webpSize(webp(chunk('VP8X',[0,0,0,0,2,0,0,2,0,0]),vp8)),null);
 assert.equal(C.webpSize(data.subarray(0,data.length-1)),null);
 const still=avif();assert.deepEqual(C.avifSize(still),[2,3]);
 assert.equal(C.avifSize(avif({brand:'avis',compatible:'avif'})),null);
 assert.equal(C.avifSize(avif({brand:'mif1',compatible:'avis'})),null);
 assert.equal(C.avifSize(avif({brand:'mif1',compatible:'mif1'})),null);
 assert.deepEqual(C.avifSize(avif({sizes:[ispe(2,3),ispe(2,3)]})),[2,3]);
 assert.equal(C.avifSize(avif({sizes:[ispe(2,3),ispe(3,2)]})),null);
 assert.equal(C.avifSize(avif({brand:'avif',compatible:'avis'})),null);
 assert.equal(C.avifSize(avif({sizes:[ispe(9000,3)]})),null);
 assert.equal(C.avifSize(avif({extra:[box('moov')]})),null);
 assert.equal(C.avifSize(still.subarray(0,still.length-1)),null);

 let alpha=255,closed=0,canvas,painted=0,canvasSize;
 class Canvas{constructor(w,h){this.width=w;this.height=h;canvasSize=[w,h];canvas=this;}getContext(){return {drawImage(){},getImageData(){return {data:new Uint8Array([1,2,3,alpha])}},fillRect(){painted++}}}async convertToBlob({type}){return new Blob([type==='image/png'?new Uint8Array([137,80,78,71,13,10,26,10]):new Uint8Array([255,216,255])],{type});}}
 const deps={Canvas,bitmap:async()=>({width:2,height:3,close(){closed++}})};
 assert.equal((await C.convert(file,'auto',deps)).type,'image/jpeg');assert.equal(painted,1);assert.equal(canvas.width,0);assert.deepEqual(canvasSize,[2,3]);
 alpha=0;assert.equal((await C.convert(file,'auto',deps)).type,'image/png');assert.equal(painted,1);
 assert.equal((await C.convert(new Blob([avif({sizes:[ispe(2,3),ispe(2,3)]})],{type:'image/avif'}),'auto',deps)).type,'image/png');
 assert.equal((await C.convert(file,'png',deps)).type,'image/png');assert.equal((await C.convert(file,'jpeg',deps)).type,'image/jpeg');assert.equal(closed,5);
 const rotated={...deps,bitmap:async()=>({width:3,height:2,close(){closed++}})};
 assert.equal((await C.convert(file,'auto',rotated)).type,'image/png');assert.deepEqual(canvasSize,[3,2]);
 assert.equal((await C.convert(new Blob([still],{type:'image/avif'}),'jpeg',rotated)).type,'image/jpeg');assert.deepEqual(canvasSize,[3,2]);
 await assert.rejects(C.convert(new Blob([data],{type:'image/avif'}),'auto',deps),/CONVERT_UNSUPPORTED/);
 await assert.rejects(C.convert(new Blob([webp(animated,vp8)],{type:'image/webp'}),'auto',deps),/CONVERT_UNSUPPORTED/);
 await assert.rejects(C.convert(file,'auto',{...deps,bitmap:async()=>({width:100,height:3,close(){closed++}})}),/CONVERT_INVALID/);
 await assert.rejects(C.convert(new Blob([still],{type:'image/avif'}),'auto',{...deps,bitmap:async()=>({width:3,height:3,close(){closed++}})}),/CONVERT_INVALID/);
 assert.deepEqual(Buffer.from(await file.arrayBuffer()),data);
 console.log('PASS image conversion: bounded static WebP/AVIF, animation refusal, alpha routing, output signatures, original preservation');
})().catch(e=>{console.error(e);process.exitCode=1});
