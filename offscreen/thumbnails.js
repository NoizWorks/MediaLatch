// Decode only a captured validated local File, using its own short-lived URL.
(function(root) {
  async function still(file,mime) {
    if(mime==='image/jpeg')return true;
    if(!['image/png','image/webp'].includes(mime))return false;
    try {
      const b=new Uint8Array(await file.arrayBuffer()),v=new DataView(b.buffer,b.byteOffset,b.byteLength);
      const ascii=(i,n)=>String.fromCharCode(...b.subarray(i,i+n));
      if(mime==='image/png') {
        if(b.length<8 || ascii(0,8)!=='\x89PNG\r\n\x1a\n')return false;
        for(let i=8;i+12<=b.length;){const n=v.getUint32(i),type=ascii(i+4,4);if(n>b.length-i-12 || type==='acTL')return false;if(type==='IEND')return true;i+=n+12;}return false;
      }
      if(b.length<12 || ascii(0,4)!=='RIFF' || ascii(8,4)!=='WEBP' || v.getUint32(4,true)+8!==b.length)return false;
      let i=12;for(;i+8<=b.length;){const n=v.getUint32(i+4,true),type=ascii(i,4);if(n>b.length-i-8 || type==='ANIM' || type==='ANMF' || (type==='VP8X' && n>=1 && (b[i+8]&2)))return false;i+=8+n+(n&1);}return i===b.length;
    }catch{return false;}
  }
  function hashPixels(pixels) {
    let hash='';for(let y=0;y<8;y++)for(let x=0;x<8;x++){
      const l=i=>{const a=pixels[i+3];return (299*(pixels[i]*a+255*(255-a))+587*(pixels[i+1]*a+255*(255-a))+114*(pixels[i+2]*a+255*(255-a)));};
      hash+=l((y*9+x)*4)>l((y*9+x+1)*4)?'1':'0';
    }
    return Array.from({length:16},(_,i)=>parseInt(hash.slice(i*4,i*4+4),2).toString(16)).join('');
  }
  function create(d={document:globalThis.document,URL:globalThis.URL}) {
    let active=0;
    function run(file,mime,large) {
      return new Promise(resolve=>{
        let element,url,timer,done=false;
        let eligible=Promise.resolve(false);
        const finish=value=>{
          if(done)return;done=true;clearTimeout(timer);
          if(element){element.onload=element.onerror=element.onloadeddata=null;element.removeAttribute('src');if(mime.startsWith('video/')){element.pause();element.load();}}
          if(url)d.URL.revokeObjectURL(url);resolve(value);
        };
        const capture=()=>{
          try {
            const w=element.videoWidth || element.naturalWidth,h=element.videoHeight || element.naturalHeight;
            if(!w || !h || w*h>16000000)return finish(null);
            let hash;try{if(!['image/jpeg','image/png','image/webp'].includes(mime))throw Error('NO_STILL_HASH');const sample=d.document.createElement('canvas');sample.width=9;sample.height=8;const ctx=sample.getContext('2d');if(typeof ctx.getImageData==='function'){ctx.drawImage(element,0,0,9,8);hash=hashPixels(ctx.getImageData(0,0,9,8).data);}sample.width=sample.height=0;}catch{}
            const canvas=d.document.createElement('canvas'),ratio=Math.min((large?640:128)/w,(large?640:128)/h,1);
            canvas.width=Math.max(1,Math.round(w*ratio));canvas.height=Math.max(1,Math.round(h*ratio));
            canvas.getContext('2d').drawImage(element,0,0,canvas.width,canvas.height);
            if(large){
              let gallery=null;
              for(const quality of [.86,.74,.6]){
                const value=canvas.toDataURL('image/webp',quality);
                if(value.length<=180000 && value.startsWith('data:image/webp;base64,')){gallery=value;break;}
              }
              const small=d.document.createElement('canvas'),r=Math.min(128/canvas.width,128/canvas.height,1);
              small.width=Math.max(1,Math.round(canvas.width*r));small.height=Math.max(1,Math.round(canvas.height*r));
              small.getContext('2d').drawImage(canvas,0,0,small.width,small.height);canvas.width=canvas.height=0;
              const data=small.toDataURL('image/webp',.65);small.width=small.height=0;
              const result={data:data.length<=22000 && data.startsWith('data:image/webp;base64,')?data:null,large:gallery};
              return void Promise.race([eligible,new Promise(resolve=>setTimeout(()=>resolve(false),100))]).then(ok=>finish(ok && hash?{...result,hash}:result),()=>finish(result));
            }
            const data=canvas.toDataURL('image/webp',0.65);canvas.width=canvas.height=0;
            finish(data.length<=22000 && data.startsWith('data:image/webp;base64,')?data:null);
          }catch{finish(null);}
        };
        try {
          if(!/^(image\/(jpeg|png|gif|webp|avif)|video\/(mp4|webm))$/.test(mime) || (mime.startsWith('image/') && file.size>32*1024*1024))return finish(null);
          eligible=still(file,mime);
          element=d.document.createElement(mime.startsWith('video/')?'video':'img');
          timer=setTimeout(()=>finish(null),4000);
          element.onerror=()=>finish(null);
          if(mime.startsWith('video/')){element.muted=true;element.preload='auto';element.playsInline=true;element.onloadeddata=capture;}
          else element.onload=capture;
          url=d.URL.createObjectURL(file);element.src=url;
        }catch{finish(null);}
      });
    }
    // shortcut: busy/slow previews keep type tiles; add bounded snapshots only if complete preview coverage becomes a requirement.
    // A queued OPFS File can be invalidated by normal export cleanup, so start immediately or skip.
    return {render(file,mime,large=false){
      if(active>=2)return Promise.resolve(null);
      active++;return run(file,mime,large===true).finally(()=>{active--;});
    }};
  }
  root.MediaLatchThumbnailDecoder={create,still,hashPixels};
})(globalThis);
