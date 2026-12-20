// A bounded, disposable Telegram photo copy. Staged originals are never overwritten.
(function(root){
  function size(bytes,mime){
    const v=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength),tag=o=>String.fromCharCode(...bytes.slice(o,o+4));
    if(mime==='image/png'&&bytes.length>=24&&v.getUint32(0)===0x89504e47&&tag(12)==='IHDR')return [v.getUint32(16),v.getUint32(20)];
    if(mime==='image/jpeg'&&bytes[0]===255&&bytes[1]===216){
      for(let at=2;at+4<bytes.length;){if(bytes[at++]!==255)return;while(bytes[at]===255)at++;const mark=bytes[at++];if(mark===217||mark===218)return;if(mark===216||mark===1||mark>=208&&mark<=215)continue;const length=v.getUint16(at);if(length<2||at+length>bytes.length)return;if([192,193,194,195,197,198,199,201,202,203,205,206,207].includes(mark)&&length>=7)return [v.getUint16(at+5),v.getUint16(at+3)];at+=length;}
    }
    if(mime==='image/webp'&&bytes.length>=30&&tag(0)==='RIFF'&&tag(8)==='WEBP'){
      if(tag(12)==='VP8X'&&!(bytes[20]&2))return [1+bytes[24]+bytes[25]*256+bytes[26]*65536,1+bytes[27]+bytes[28]*256+bytes[29]*65536];
      if(tag(12)==='VP8 '&&bytes[23]===157&&bytes[24]===1&&bytes[25]===42)return [v.getUint16(26,true)&16383,v.getUint16(28,true)&16383];
      if(tag(12)==='VP8L'&&bytes[20]===47)return [1+bytes[21]+(bytes[22]&63)*256,1+(bytes[22]>>6)+bytes[23]*4+(bytes[24]&15)*1024];
    }
  }
  async function optimize(blob,{bitmap=root.createImageBitmap,Canvas=root.OffscreenCanvas}={}){
    let image,canvas;
    try{
      if(!['image/png','image/jpeg','image/webp'].includes(blob.type)||blob.size<=0||blob.type!=='image/webp'&&blob.size<=10000000||blob.size>50000000)return null;
      const dimensions=size(new Uint8Array(await blob.slice(0,262144).arrayBuffer()),blob.type);
      if(!dimensions)return null;const [w,h]=dimensions;
      if(!w||!h||w*h>40000000||Math.max(w,h)>16384||Math.max(w,h)/Math.min(w,h)>20)return null;
      const ratio=Math.min(1,4096/Math.max(w,h)),width=Math.max(1,Math.floor(w*ratio)),height=Math.max(1,Math.floor(h*ratio));
      image=await bitmap(blob,{resizeWidth:width,resizeHeight:height,resizeQuality:'high'});canvas=new Canvas(width,height);
      const context=canvas.getContext('2d');if(!context)return null;context.fillStyle='#fff';context.fillRect(0,0,width,height);context.drawImage(image,0,0,width,height);
      for(const quality of [.92,.8,.65]){const copy=await canvas.convertToBlob({type:'image/jpeg',quality});if(copy.type==='image/jpeg'&&copy.size>0&&copy.size<=9500000)return copy;}
    }catch{}finally{image?.close();if(canvas){canvas.width=0;canvas.height=0;}}
    return null;
  }
  root.MediaLatchPostPhoto={size,optimize};
})(globalThis);
