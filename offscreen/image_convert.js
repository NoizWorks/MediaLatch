// A bounded disposable image copy; the caller owns the returned Blob.
(function(root){
  const MAX_BYTES=32*1024*1024, MAX_PIXELS=16000000, MAX_SIDE=8192;
  function webpSize(b){
    const v=new DataView(b.buffer,b.byteOffset,b.byteLength), tag=p=>String.fromCharCode(...b.subarray(p,p+4));
    if(b.length<20 || tag(0)!=='RIFF' || tag(8)!=='WEBP' || v.getUint32(4,true)+8!==b.length)return null;
    let frame=null, extended=null;
    for(let p=12;p<b.length;){
      if(p+8>b.length)return null;
      const type=tag(p),n=v.getUint32(p+4,true),s=p+8,end=s+n;
      if(end>b.length || end+(n&1)>b.length || type==='ANIM' || type==='ANMF')return null;
      if(type==='VP8X'){
        if(extended || n!==10 || (b[s]&2))return null;
        extended=[1+b[s+4]+b[s+5]*256+b[s+6]*65536,1+b[s+7]+b[s+8]*256+b[s+9]*65536];
      } else if(type==='VP8 '){
        if(frame || n<10 || b[s+3]!==157 || b[s+4]!==1 || b[s+5]!==42)return null;
        frame=[v.getUint16(s+6,true)&16383,v.getUint16(s+8,true)&16383];
      } else if(type==='VP8L'){
        if(frame || n<5 || b[s]!==47)return null;
        frame=[1+b[s+1]+(b[s+2]&63)*256,1+(b[s+2]>>6)+b[s+3]*4+(b[s+4]&15)*1024];
      }
      p=end+(n&1);
    }
    if(!frame || extended && (frame[0]!==extended[0] || frame[1]!==extended[1]))return null;
    const [w,h]=frame;return w && h && w<=MAX_SIDE && h<=MAX_SIDE && w*h<=MAX_PIXELS?frame:null;
  }
  // Accept only matching declared image sizes in a still AVIF container.
  function avifSize(b){
    const v=new DataView(b.buffer,b.byteOffset,b.byteLength),tag=p=>String.fromCharCode(...b.subarray(p,p+4));
    function boxes(start,end){
      const list=[];
      for(let p=start;p<end;){
        if(p+8>end || list.length>=4096)return null;
        const n=v.getUint32(p),type=tag(p+4);
        if(n<8 || p+n>end)return null; // Reject size-zero and extended-size boxes.
        list.push({type,start:p+8,end:p+n});p+=n;
      }
      return list;
    }
    const top=boxes(0,b.length);if(!top)return null;
    const ftyps=top.filter(x=>x.type==='ftyp'),metas=top.filter(x=>x.type==='meta');
    if(ftyps.length!==1 || metas.length!==1 || top.some(x=>['moov','moof','mfra'].includes(x.type)))return null;
    const f=ftyps[0];if(f.end-f.start<12 || (f.end-f.start-8)%4)return null;
    const brands=[tag(f.start)];for(let p=f.start+8;p<f.end;p+=4)brands.push(tag(p));
    if(!brands.includes('avif') || brands.includes('avis'))return null;
    const meta=metas[0];if(meta.end-meta.start<4 || v.getUint32(meta.start)!==0)return null;
    const children=boxes(meta.start+4,meta.end),iprps=children?.filter(x=>x.type==='iprp');
    if(iprps?.length!==1)return null;
    const properties=boxes(iprps[0].start,iprps[0].end),ipcos=properties?.filter(x=>x.type==='ipco');
    if(ipcos?.length!==1)return null;
    const entries=boxes(ipcos[0].start,ipcos[0].end),sizes=entries?.filter(x=>x.type==='ispe');
    if(!sizes?.length)return null;
    let dimensions;
    for(const size of sizes){
      if(size.end-size.start!==12 || v.getUint32(size.start)!==0)return null;
      const w=v.getUint32(size.start+4),h=v.getUint32(size.start+8);
      if(!w || !h || w>MAX_SIDE || h>MAX_SIDE || w*h>MAX_PIXELS || dimensions && (w!==dimensions[0] || h!==dimensions[1]))return null;
      dimensions=[w,h];
    }
    return dimensions;
  }
  async function convert(file,format,{bitmap=root.createImageBitmap,Canvas=root.OffscreenCanvas}={}){
    if(!['auto','png','jpeg'].includes(format))throw Error('CONVERT_FORMAT');
    if(!['image/webp','image/avif'].includes(file?.type) || !file.size || file.size>MAX_BYTES)throw Error('CONVERT_UNSUPPORTED');
    const bytes=new Uint8Array(await file.arrayBuffer());
    const dimensions=file.type==='image/webp'?webpSize(bytes):avifSize(bytes);
    if(!dimensions)throw Error('CONVERT_UNSUPPORTED');
    let image,canvas;
    try{
      image=await bitmap(file);const [declaredW,declaredH]=dimensions, w=image.width, h=image.height;
      if(!((w===declaredW && h===declaredH) || (w===declaredH && h===declaredW)))throw Error('CONVERT_INVALID');
      canvas=new Canvas(w,h);const ctx=canvas.getContext('2d',{willReadFrequently:format==='auto'});
      if(!ctx)throw Error('CONVERT_FAILED');
      ctx.drawImage(image,0,0);
      let type=format==='png'?'image/png':'image/jpeg';
      if(format==='auto'){
        const pixels=ctx.getImageData(0,0,w,h).data;
        for(let i=3;i<pixels.length;i+=4)if(pixels[i]!==255){type='image/png';break;}
      }
      if(type==='image/jpeg'){
        ctx.globalCompositeOperation='destination-over';ctx.fillStyle='#fff';ctx.fillRect(0,0,w,h);
      }
      const output=await canvas.convertToBlob({type,quality:.92});
      const head=new Uint8Array(await output.slice(0,8).arrayBuffer());
      const valid=type==='image/png'?head.length===8 && [137,80,78,71,13,10,26,10].every((b,i)=>head[i]===b):head[0]===255 && head[1]===216 && head[2]===255;
      if(output.type!==type || !output.size || output.size>MAX_BYTES || !valid)throw Error('CONVERT_FAILED');
      return output;
    }finally{image?.close();if(canvas){canvas.width=0;canvas.height=0;}}
  }
  root.MediaLatchImageConvert={webpSize,avifSize,convert};
})(globalThis);
