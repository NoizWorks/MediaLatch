import { isMotionReduced } from "@/core/motion.js"
import {useEffect,useLayoutEffect,useRef,useState} from "react"
import {flushSync} from "react-dom"
import {Dialog} from "radix-ui"
import {X,Maximize,ImagePlus,ChevronLeft,ChevronRight} from "lucide-react"
import {Button} from "@/components/ui/button"
import {useI18n} from "@/hooks/use-i18n"
import {getEnv} from "@/lib/env"
import "../../../../lib/thumbnails.js"
import "../../../../lib/export_directory.js"
import "../../../../lib/cloud_yandex.js"
import "../../../../lib/folder_path.js"

/** The worker has already authorized this exact retained job/operation. No site URL or disk path is accepted. */
export async function savedMediaFile(check:any){
  const cache=Reflect.get(globalThis,"MediaLatchThumbnails"),directory=Reflect.get(globalThis,"MediaLatchDirectory"),storedOp=check.previewOp || check.op;
  return check.directory?directory.createExporter({store:directory.database(indexedDB),FolderPath:Reflect.get(globalThis,"ImageSaverFolderPath")}).preview("file:"+check.id,storedOp):cache.originals(indexedDB).get(check.id,storedOp);
}
type Item={id?:string;op?:string;filename?:string}
// Same as --motion-overlay-out in index.css: the exit renders before unmount.
const VIEWER_EXIT_MS=160
// Card chrome around the media (px): header row incl. its border, media-area padding per side, the card border, and the narrowest
// card that keeps the toolbar (title, previous/next, fit, close) usable.
const HEADER=61,PAD=16,BORDER=2,MIN_CARD=340
/** The viewer card: the media at fit (never upscaled) plus its chrome, centred within the viewport's gaps. A portrait or small file gets
 * a narrow card instead of a wide empty theater; before the dimensions are known the card has a modest default size. */
export function viewerFrame(media:{width:number;height:number},viewport:{width:number;height:number}) {
  const gap=viewport.width>=1024?40:viewport.width>=640?24:12
  const maxW=Math.max(0,viewport.width-2*gap),maxH=Math.max(0,viewport.height-2*gap)
  if(!media.width || !media.height)return {width:Math.min(maxW,560),height:Math.min(maxH,420)}
  const scale=Math.min(1,(maxW-2*PAD-BORDER)/media.width,(maxH-HEADER-2*PAD-BORDER)/media.height)
  return {
    width:Math.min(maxW,Math.max(Math.min(MIN_CARD,maxW),Math.ceil(media.width*scale)+2*PAD+BORDER)),
    height:Math.min(maxH,Math.ceil(media.height*scale)+2*PAD+BORDER+HEADER),
  }
}
export function ImagePreview({id,op,filename,token,onClose,onClosing}:Item & {filename:string;token?:string;onClose:()=>void;onClosing?:()=>void}) {
  const {t}=useI18n(),[open,setOpen]=useState(true),[item,setItem]=useState<Item>({id,op}),[resolved,setResolved]=useState<Item>({id,op}),[gallery,setGallery]=useState<Item[]>([])
  const [src,setSrc]=useState(""),[kind,setKind]=useState<"image"|"video">("image"),[name,setName]=useState(filename),[status,setStatus]=useState("loading"),[zoom,setZoom]=useState<number|null>(null),[size,setSize]=useState({width:0,height:0}),[bounds,setBounds]=useState({width:0,height:0})
  const [win,setWin]=useState(()=>({width:window.innerWidth,height:window.innerHeight}))
  const fileInput=useRef<HTMLInputElement>(null),image=useRef<HTMLImageElement>(null),video=useRef<HTMLVideoElement>(null),object=useRef("")
  const track=useRef<HTMLDivElement>(null),drag=useRef<{x:number;y:number;left:number;top:number;swipe:boolean;dx:number;dy:number}|null>(null)
  const selection=useRef(0),direction=useRef(0),transition=useRef<ViewTransition|null>(null)
  const [viewport,setViewport]=useState<HTMLDivElement|null>(null)
  const opener=useRef(document.activeElement as HTMLElement|null),anchor=useRef<{x:number;y:number;clientX:number;clientY:number}|null>(null),chosen=useRef(false)
  const fit=size.width?Math.min(1,Math.max(1,bounds.width-2*PAD)/size.width,Math.max(1,bounds.height-2*PAD)/size.height):1,scale=kind==="video"?fit:zoom ?? fit
  const frame=viewerFrame(size,win)
  const index=gallery.findIndex(g=>g.id===(item.id || resolved.id) && g.op===(item.op || resolved.op))
  const navigate=(delta:number)=>{const next=gallery[index+delta];if(!next)return false;selection.current++;transition.current?.skipTransition();direction.current=delta;setItem(next);return true}
  // A replaced, closed or unmounted video stops at once and lets go of its source before the object URL is revoked.
  const stop=()=>{const v=video.current;if(v){v.pause();v.removeAttribute("src");v.load()}}
  const release=()=>{stop();if(object.current){URL.revokeObjectURL(object.current);object.current=""}}
  const show=async(file:Blob,version=selection.current)=>{
    const url=URL.createObjectURL(file)
    const valid=()=>version===selection.current && !closing.current
    const videoFile=file.type==="video/mp4",step=direction.current
    direction.current=0
    const animated=object.current && step && !videoFile && typeof document.startViewTransition==="function" &&
      !isMotionReduced(document)
    let dimensions={width:0,height:0}
    if(animated){
      const incoming=new Image()
      if(typeof incoming.decode==="function"){
        incoming.src=url
        try{
          await incoming.decode()
          dimensions={width:incoming.naturalWidth,height:incoming.naturalHeight}
        }catch{
          // The visible element owns the ordinary load-error state.
        }
      }
    }
    if(!valid()){URL.revokeObjectURL(url);return}
    const update=()=>{
      if(!valid()){URL.revokeObjectURL(url);return}
      release()
      if(track.current)track.current.style.transform=""
      object.current=url
      setKind(videoFile?"video":"image")
      setSize(dimensions)
      setSrc(url)
      setStatus("ready")
      setZoom(null)
    }
    if(animated && dimensions.width && !isMotionReduced(document)){
      document.documentElement.dataset.mediaTransition=step>0?'next':'previous'
      let current:ViewTransition
      try{current=document.startViewTransition(()=>flushSync(update))}
      catch{delete document.documentElement.dataset.mediaTransition;update();return}
      transition.current=current
      void current.finished.catch(()=>{}).finally(()=>{
        if(transition.current!==current)return
        transition.current=null
        delete document.documentElement.dataset.mediaTransition
      })
    }else update()
  }
  useEffect(()=>{
    const version=++selection.current
    let stopped=false;chosen.current=false;video.current?.pause();setStatus("loading");setName(item.filename || filename);setZoom(null)
    void (async()=>{
      try {
        const check=await getEnv().chrome.runtime.sendMessage({action:"IMAGE_PREVIEW_CHECK",id:item.id,op:item.op,token})
        if(!check?.success)throw Error("unavailable")
        if(stopped)return
        setResolved({id:check.id || item.id,op:check.op || item.op});setGallery(check.gallery || []);setName(check.filename || filename)
        const cache=Reflect.get(globalThis,"MediaLatchThumbnails")
        const storedOp=check.previewOp || check.op || item.op
        const file=await savedMediaFile({...check,id:check.id || item.id,op:storedOp})
        if(!file || !cache.originalMime(file.type))throw Error("unavailable")
        // a late answer for an earlier selection (or after a local file was chosen) never replaces the current one
        if(!stopped && !chosen.current)await show(file,version)
      }catch(e){if(!stopped && !chosen.current){release();setSrc("");setSize({width:0,height:0});if(track.current)track.current.style.transform="";setStatus((e as Error).message==="POST_ORIGINAL_UNVERIFIED"?"unverified":"unavailable")}}
    })()
    return ()=>{stopped=true}
    // release/show only touch refs and setters
    // eslint-disable-next-line react-hooks/exhaustive-deps
  },[item,filename,token])
  useEffect(()=>()=>{selection.current++;transition.current?.skipTransition();delete document.documentElement.dataset.mediaTransition;release()},[])
  // Capture the node while mounted: React clears refs before passive unmount cleanup.
  useLayoutEffect(()=>{const element=video.current;return()=>{if(element){element.pause();element.removeAttribute('src');element.load()}}},[src,kind])
  // An embedding host starts its own exit together with this one (once), not after it; playback stops when closing starts.
  const closing=useRef(false)
  useEffect(()=>{if(!open && !closing.current){closing.current=true;selection.current++;transition.current?.skipTransition();video.current?.pause();onClosing?.()}},[open,onClosing])
  useEffect(()=>{if(!open){const timer=setTimeout(onClose,isMotionReduced(document)?0:VIEWER_EXIT_MS);return ()=>clearTimeout(timer)}},[open,onClose])
  useEffect(()=>{const resize=()=>setWin({width:window.innerWidth,height:window.innerHeight});window.addEventListener('resize',resize);return ()=>window.removeEventListener('resize',resize)},[])
  useEffect(()=>{
    const v=viewport;if(!v)return
    const resize=()=>{
      const width=v.clientWidth,height=v.clientHeight
      setBounds(previous=>previous.width===width&&previous.height===height?previous:{width,height})
    }
    resize()
    const observer=typeof ResizeObserver==='undefined'?null:new ResizeObserver(resize);observer?.observe(v);window.addEventListener('resize',resize)
    return ()=>{observer?.disconnect();window.removeEventListener('resize',resize)}
  },[viewport])
  useEffect(()=>{
    const v=viewport;if(!v || !src || !size.width || kind==="video" || status==='loading')return
    const wheel=(event:WheelEvent)=>{
      event.preventDefault();const rect=image.current?.getBoundingClientRect();if(!rect)return
      anchor.current={x:(event.clientX-rect.left)/scale,y:(event.clientY-rect.top)/scale,clientX:event.clientX,clientY:event.clientY}
      setZoom(Math.max(Math.min(fit,.1),Math.min(8,scale*Math.exp(-event.deltaY*.0015))))
    }
    v.addEventListener('wheel',wheel,{passive:false});return ()=>v.removeEventListener('wheel',wheel)
  },[src,size.width,scale,fit,viewport,kind,status])
  useLayoutEffect(()=>{
    const a=anchor.current,v=viewport,rect=image.current?.getBoundingClientRect();anchor.current=null
    if(a && v && rect){v.scrollLeft+=rect.left+a.x*scale-a.clientX;v.scrollTop+=rect.top+a.y*scale-a.clientY}
  },[scale,viewport])
  const media=size.width?{width:size.width*scale,height:size.height*scale}:undefined
  return <Dialog.Root open={open} onOpenChange={setOpen}><Dialog.Portal>
    <Dialog.Overlay data-slot="image-preview-overlay" className="fixed inset-0 z-[80] bg-black/72"/>
    <Dialog.Content data-slot="image-preview" data-kind={kind} style={{width:frame.width,height:frame.height}} className="fixed inset-0 z-[81] m-auto flex min-h-0 max-w-full flex-col overflow-hidden border outline-none ml-floating-surface"
      onCloseAutoFocus={event=>{event.preventDefault();if(opener.current?.isConnected)opener.current.focus({preventScroll:true})}}
      onKeyDown={event=>{
        // native video controls keep their own arrow/space shortcuts; the gallery uses the arrows elsewhere
        if(event.target instanceof HTMLInputElement || event.target instanceof HTMLMediaElement)return
        if(event.key==='ArrowLeft' || event.key==='ArrowRight'){event.preventDefault();navigate(event.key==='ArrowLeft'?-1:1)}
      }}>
      <header className="flex h-[61px] shrink-0 items-center gap-2 border-b border-(--line-hairline) px-3 sm:px-4">
        <div className="min-w-0 flex-1"><Dialog.Title className="truncate text-sm font-semibold" title={name}>{name || t('viewer.title')}</Dialog.Title><Dialog.Description className="truncate text-xs text-muted-foreground">{size.width?size.width+' × '+size.height+' · '+Math.round(scale*100)+'%':t('viewer.title')}</Dialog.Description></div>
        {gallery.length>1?<span data-slot="viewer-position" aria-label={t('viewer.position',{current:index+1,total:gallery.length})} className="shrink-0 text-xs tabular-nums text-muted-foreground">{index+1} / {gallery.length}</span>:null}
        {kind==="image"?<Button variant="outline" size="sm" className="shrink-0" disabled={!src} aria-pressed={zoom===null} aria-label={zoom===null?'100%':t('viewer.fit')} onClick={()=>{anchor.current=null;setZoom(zoom===null?1:null);viewport?.scrollTo?.(0,0)}}><Maximize/><span className="hidden sm:inline">{zoom===null?'100%':t('viewer.fit')}</span></Button>:null}
        <Dialog.Close asChild><Button variant="ghost" size="icon" className="shrink-0" aria-label={t('viewer.close')} title={t('viewer.close')}><X/></Button></Dialog.Close>
      </header>
      <div className="relative min-h-0 flex-1">
      <div ref={setViewport} data-slot="image-preview-viewport" aria-busy={status==='loading'} className={kind==="video"?"absolute inset-0 overflow-auto overscroll-contain":"absolute inset-0 overflow-auto overscroll-contain cursor-grab touch-none active:cursor-grabbing"}
        onPointerDown={event=>{if(!src || kind==="video" || status==='loading' || event.button!==0)return;const v=event.currentTarget;drag.current={x:event.clientX,y:event.clientY,left:v.scrollLeft,top:v.scrollTop,swipe:zoom===null,dx:0,dy:0};if(track.current)track.current.style.transition='none';v.setPointerCapture(event.pointerId)}}
        onPointerMove={event=>{const d=drag.current;if(!d)return;d.dx=event.clientX-d.x;d.dy=event.clientY-d.y;if(d.swipe){const edge=d.dx>0?index<=0:index>=gallery.length-1;if(track.current && Math.abs(d.dx)>Math.abs(d.dy))track.current.style.transform=`translateX(${d.dx*(edge ? 0.2 : 1)}px)`}else{event.currentTarget.scrollLeft=d.left-d.dx;event.currentTarget.scrollTop=d.top-d.dy}}}
        onPointerUp={event=>{const d=drag.current;drag.current=null;if(event.currentTarget.hasPointerCapture(event.pointerId))event.currentTarget.releasePointerCapture(event.pointerId);if(d?.swipe){if(Math.abs(d.dx)>Math.min(80,Math.max(32,bounds.width*.18)) && Math.abs(d.dx)>Math.abs(d.dy)*1.2 && navigate(d.dx>0?-1:1))return;if(track.current){track.current.style.transition=isMotionReduced(document)?'none':'transform var(--motion-normal) var(--motion-enter)';track.current.style.transform=''}}}} onPointerCancel={()=>{drag.current=null;if(track.current)track.current.style.transform=''}}>
        <div ref={track} inert={status==='loading' && !!src} className="grid min-h-full min-w-full w-max place-items-center p-4">
          {src && kind==="video"
            ?<video key={src} ref={video} src={src} controls playsInline preload="metadata" aria-label={name} data-slot="media-preview-video" className="block max-w-none bg-black" style={media}
                onLoadedMetadata={event=>setSize({width:event.currentTarget.videoWidth,height:event.currentTarget.videoHeight})}
                onError={()=>{release();setSrc("");setStatus("video-error")}}/>
            :src?<img key={src} ref={image} src={src} alt={name} draggable={false} data-slot="image-preview-original" className="max-w-none select-none" style={media} onLoad={event=>setSize({width:event.currentTarget.naturalWidth,height:event.currentTarget.naturalHeight})} onError={()=>{release();setSrc("");setStatus("unavailable")}}/>
            :<div className="ml-sub max-w-sm space-y-3 px-4 py-3 text-center" role="status"><p className="text-sm text-muted-foreground">{t(status==='loading'?'viewer.loading':status==='video-error'?'viewer.videoError':status==='unverified'?'posting.error.POST_ORIGINAL_UNVERIFIED':'viewer.unavailable')}</p>{status!=='loading'?<Button variant="outline" onClick={()=>fileInput.current?.click()}><ImagePlus/>{t('viewer.choose')}</Button>:null}</div>}
        </div>
      </div>
      {gallery.length>1?<>
        <Button data-slot="viewer-previous" variant="outline" size="icon" className="absolute top-1/2 left-2 z-10 size-11 -translate-y-1/2" disabled={index<=0} aria-label={t('viewer.previous')} title={t('viewer.previous')} onClick={()=>navigate(-1)}><ChevronLeft className="size-5"/></Button>
        <Button data-slot="viewer-next" variant="outline" size="icon" className="absolute top-1/2 right-2 z-10 size-11 -translate-y-1/2" disabled={index<0 || index>=gallery.length-1} aria-label={t('viewer.next')} title={t('viewer.next')} onClick={()=>navigate(1)}><ChevronRight className="size-5"/></Button>
      </>:null}
      </div>
      <input ref={fileInput} type="file" accept="image/png,image/jpeg,image/gif,image/webp,image/avif,image/bmp,video/mp4" hidden onChange={event=>{const file=event.currentTarget.files?.[0];event.currentTarget.value="";if(file && Reflect.get(globalThis,"MediaLatchThumbnails").originalMime(file.type)){chosen.current=true;setName(file.name);void show(file,++selection.current)}}}/>
    </Dialog.Content>
  </Dialog.Portal></Dialog.Root>
}
