import {lazy,memo,Suspense,useEffect,useLayoutEffect,useRef,useState,type KeyboardEvent,type ReactNode} from "react"
import {FileImage,FileVideo,Play} from "lucide-react"
import {Tooltip,TooltipContent,TooltipTrigger} from "@/components/ui/tooltip"
import {useI18n} from "@/hooks/use-i18n"
import {getEnv} from "@/lib/env"
import {cn} from "@/lib/utils"
import "../../../../lib/thumbnails.js"
import {useFailureMotion} from "@/hooks/use-failure-motion"
import type {DownloadJob} from "../../../../lib/download_contracts"

const ImagePreview=lazy(()=>import("@/components/app/image-preview").then(m=>({default:m.ImagePreview})))
const PREVIEW_STATES=["ready","exporting","complete"]
// One in-page read per job preview: a row and its collapsed group stack share it. Bounded; a THUMBNAIL_CHANGED event for that
// job drops it. Only the worker's own local preview cache is asked (THUMBNAIL_GET); no site or CDN image is ever requested.
const reads=new Map<string,Promise<string>>()
const resolved=new Map<string,string>()
type PreviewChange={action?:string;id?:string;op?:string;reset?:boolean}
const subscribers=new Set<(message:PreviewChange)=>void>()
let detachListener: (()=>void) | undefined

function previewChanged(message:PreviewChange) {
  if(message?.action!=="THUMBNAIL_CHANGED")return
  if(message.reset){
    reads.clear()
    resolved.clear()
  }else if(message.id && message.op){
    const key=message.id+"|"+message.op
    for(const variant of [key,key+"|large"]){
      reads.delete(variant)
      resolved.delete(variant)
    }
  }
  for(const notify of subscribers)notify(message)
}

function subscribePreview(notify:(message:PreviewChange)=>void) {
  if(!subscribers.size){
    const event=getEnv().chrome.runtime.onMessage
    event?.addListener(previewChanged)
    detachListener=()=>event?.removeListener(previewChanged)
  }
  subscribers.add(notify)
  return ()=>{
    subscribers.delete(notify)
    if(subscribers.size)return
    detachListener?.()
    detachListener=undefined
    reads.clear()
    resolved.clear()
  }
}

/** Keep invalidating the page cache even when no thumbnail is mounted. */
export function usePreviewCache(){
  useLayoutEffect(()=>subscribePreview(()=>{}),[])
}
export function readPreview(id:string,op:string,large=false):Promise<string>{
  const key=id+"|"+op+(large?"|large":"")
  const cached=reads.get(key)
  if(cached)return cached
  const chrome=getEnv().chrome
  const p:Promise<string>=Promise.resolve(chrome.runtime.sendMessage({action:"THUMBNAIL_GET",id,op,...large?{large:true}:{}})).then((response:{success?:boolean;data?:string}|undefined)=>{
    const valid=Reflect.get(globalThis,"MediaLatchThumbnails").valid
    return response?.success && valid(response.data,large)?response.data as string:""
  },()=>"")
  reads.set(key,p)
  // Invalidation or eviction must also prevent an older response from repopulating the synchronous cache.
  void p.then(data=>{if(reads.get(key)!==p)return;if(data)resolved.set(key,data);else{reads.delete(key);resolved.delete(key)}})
  while(reads.size>200){const oldest=reads.keys().next().value!;reads.delete(oldest);resolved.delete(oldest)}
  return p
}

/** The local preview of a job whose bytes are prepared or saved, or "" (none, evicted, older history, other states). */
export function useThumbnail(id:string|undefined,op:string|undefined,state:string,large=false) {
  const key=id?.startsWith("job-") && op && PREVIEW_STATES.includes(state)?id+"|"+op+(large?"|large":""):""
  const [src,setSrc]=useState(()=>key?resolved.get(key)??"":"")
  useEffect(()=>{
    if(!key || !id || !op){setSrc("");return}
    setSrc(resolved.get(key)??"")
    let stopped=false,revision=0
    const read=()=>{const attempt=++revision;void readPreview(id,op,large).then(data=>{if(!stopped && revision===attempt)setSrc(data)})}
    const unsubscribe=subscribePreview(message=>{
      if(message.reset){revision++;setSrc("")}
      else if(message.id===id && message.op===op)read()
    })
    read()
    return ()=>{stopped=true;unsubscribe()}
  },[id,op,state,large,key])
  return src
}

/** The type of a file from its name, as the short badge text (JPG, PNG, GIF, MP4…); undefined when unknown. */
export function fileType(filename:string) {
  const ext=/\.(jpe?g|png|gif|webp|avif|bmp|mp4|webm|mov|m4v)$/i.exec(filename)?.[1]?.toUpperCase()
  return ext==="JPEG"?"JPG":ext
}

export function canQuickLook({archived,local,state,id,op,filename}:{archived?:boolean;local:boolean;state:string;id?:string;op?:string;filename:string}) {
  return !archived && local && state==='complete' && !!id && !!op && /\.(jpe?g|png|gif|webp|avif|bmp|mp4)$/i.test(filename)
}

export function openQuickLookFromRow(event:KeyboardEvent<HTMLElement>) {
  if(event.key!==' ' || event.target!==event.currentTarget || event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || event.nativeEvent.isComposing)return
  const preview=event.currentTarget.querySelector<HTMLButtonElement>('[data-quick-look-trigger]')
  if(!preview)return
  event.preventDefault()
  if(!event.repeat)preview.click()
}

/** Decorative local preview; failure/eviction/older history keeps a type tile. A confirmed complete save has no corner mark (its Saved text carries the accent); every other state keeps its overlay. */
export const MediaThumbnail=memo(function MediaThumbnail({id,op,filename,state,archived=false,local=true,large=false,sizeLabel,durationLabel,compact=false,typeBadge=true,animateOnHover=false,children}:{id?:string;op?:string;filename:string;state:string;archived?:boolean;local?:boolean;large?:boolean;sizeLabel?:string;durationLabel?:string;compact?:boolean;typeBadge?:boolean;animateOnHover?:boolean;children:ReactNode}) {
  const failureMotion=useFailureMotion(state)
  const src=useThumbnail(!archived?id:undefined,op,state,large)
  const reveal=useRef(!src)
  const [broken,setBroken]=useState("")
  const [portraitSrc,setPortraitSrc]=useState("")
  const {t}=useI18n()
  const ext=fileType(filename)
  const Icon=ext && ["MP4","WEBM","MOV","M4V"].includes(ext)?FileVideo:FileImage
  const shown=src && src!==broken?src:""
  const [open,setOpen]=useState(false)
  const wasOpen=useRef(false)
  const [full,setFull]=useState(false),[error,setError]=useState(false)
  // images/GIF and MP4 open the original viewer (the worker admits them by verified type); other video containers keep the hover preview only
  // a file that lives in a cloud account has no local original to open
  const canOpen=canQuickLook({archived,local,state,id,op,filename})
  const hoverGif=animateOnHover && canOpen && ext==="GIF"
  const [active,setActive]=useState(false)
  const hoverTarget=useRef<HTMLButtonElement>(null)
  const [original,setOriginal]=useState<{key:string;url:string}|null>(null)
  const [unavailable,setUnavailable]=useState(false)
  const interaction=useRef({pointer:false,focus:false})
  const originalKey=id+"|"+op
  useEffect(()=>{
    if(!hoverGif || !active || !id || !op)return
    let stopped=false,url=""
    setUnavailable(false)
    void (async()=>{
      try{
        const check=await getEnv().chrome.runtime.sendMessage({action:"IMAGE_PREVIEW_CHECK",id,op})
        if(!check?.success || check.id!==id || check.op!==op)throw Error("unavailable")
        const {savedMediaFile}=await import("@/components/app/image-preview")
        const file=await savedMediaFile({...check,id,op})
        if(!(file instanceof Blob) || file.type.toLowerCase()!=="image/gif" || file.size>128*1024*1024)throw Error("unavailable")
        if(stopped)return
        url=URL.createObjectURL(file)
        setOriginal({key:originalKey,url})
      }catch{if(!stopped)setUnavailable(true)}
    })()
    return ()=>{stopped=true;if(url)URL.revokeObjectURL(url);setOriginal(null)}
  },[hoverGif,active,id,op,originalKey])
  useEffect(()=>{
    if(!hoverGif)return
    const hide=()=>{if(document.hidden){interaction.current={pointer:false,focus:false};setActive(false)}}
    document.addEventListener("visibilitychange",hide)
    return ()=>document.removeEventListener("visibilitychange",hide)
  },[hoverGif])
  const updateInteraction=(kind:"pointer"|"focus",value:boolean)=>{
    interaction.current[kind]=value
    setActive(interaction.current.pointer || interaction.current.focus)
  }
  useEffect(()=>{
    if(!hoverGif)return
    const card=hoverTarget.current?.closest('[data-job]')
    if(!card)return
    const enter=()=>updateInteraction("pointer",true),leave=()=>updateInteraction("pointer",false)
    card.addEventListener('pointerenter',enter)
    card.addEventListener('pointerleave',leave)
    return ()=>{card.removeEventListener('pointerenter',enter);card.removeEventListener('pointerleave',leave)}
  },[hoverGif,id,op])
  const animated=hoverGif && active && original?.key===originalKey && original.url!==broken?original.url:""
  const tileSrc=hoverGif?animated:shown
  const quick=getEnv().location?.pathname?.endsWith("/quick.html")
  const boundary=quick&&open?document.getElementById("quickMain"):null
  const thumbnailImage=useRef<HTMLImageElement>(null)
  const [previewSize,setPreviewSize]=useState<{src:string;width:number;height:number}|null>(null)
  const image=thumbnailImage.current
  const dimensions=previewSize?.src===shown?previewSize:image?.getAttribute("src")===shown&&image.complete&&image.naturalWidth?{width:image.naturalWidth,height:image.naturalHeight}:null
  const openFull=async()=>{setOpen(false);setError(false);if(quick){try{const r=await getEnv().chrome.runtime.sendMessage({action:"IMAGE_PREVIEW_OPEN",id,op});if(!r?.success)setError(true);else getEnv().window.close()}catch{setError(true)}}else setFull(true)}
  const isPortrait=large && !!tileSrc && portraitSrc===tileSrc
  const gifFallback=(!tileSrc&&ext==="GIF")
  const hasTypeBadge=typeBadge && (!compact || !shown) && !!(ext || sizeLabel) && (!gifFallback || !!sizeLabel)
  const tile=<span ref={failureMotion} data-slot="media-thumbnail" data-gif-fallback={gifFallback||undefined} data-has-type-badge={hasTypeBadge?"":undefined} className={cn("relative flex shrink-0 items-center justify-center rounded-[10px] border border-(--media-rim) bg-linear-to-br from-(--sub-from) to-(--select-bg) text-muted-foreground shadow-[inset_0_1px_0_var(--rim-top),0_2px_6px_rgb(0_0_0/0.22)]",large?"aspect-[16/10] w-full":"size-14")} aria-hidden="true">
    {tileSrc?<span data-slot="thumbnail-image" className="size-full overflow-hidden rounded-[inherit]"><img ref={thumbnailImage} key={tileSrc} src={tileSrc} data-portrait={isPortrait?"true":undefined} width={56} height={56} loading="lazy" decoding="async" alt="" className="size-full rounded-[inherit] object-cover" onLoad={e=>{if(large)setPortraitSrc(e.currentTarget.naturalHeight>e.currentTarget.naturalWidth?tileSrc:'');if(quick&&open)setPreviewSize({src:shown,width:e.currentTarget.naturalWidth,height:e.currentTarget.naturalHeight});if(reveal.current){e.currentTarget.dataset.ready="";reveal.current=false}}} onError={()=>{setBroken(tileSrc);if(hoverGif)setUnavailable(true)}}/></span>:gifFallback?<span data-slot="gif-fallback-label" className="rounded-[5px] bg-ring/15 px-1.5 py-1 text-[10px] leading-3 font-semibold tracking-wide text-ring">GIF</span>:large && ext && !hasTypeBadge?<span data-slot="file-fallback-label" className="text-xs font-semibold">{ext}</span>:<Icon className="size-5"/>}
    {hoverGif && !animated?<span data-slot="gif-hover-prompt" className="absolute grid place-items-center gap-1 text-center"><Play className="size-5 fill-current"/><span>{unavailable?t('mediaTools.noOriginal'):t('downloads.gifHover')}</span></span>:null}
    {shown && Icon===FileVideo && (compact || large)?<span data-slot="thumbnail-play" className={cn("pointer-events-none absolute grid place-items-center rounded-full bg-black/45 text-white",large?"size-8 border border-white/25":"size-5")}><Play className={cn("fill-current",large?"size-3.5":"size-2.5")}/></span>:null}
    {hasTypeBadge?<span data-slot="type-badge" className="absolute bottom-1 left-1 rounded-[5px] bg-black/75 px-1 py-px text-[10px] leading-3.5 font-semibold tracking-[0.02em] text-white tabular-nums ring-1 ring-white/15">{[gifFallback&&!large?'':ext,sizeLabel,large&&Icon===FileVideo?durationLabel:undefined].filter(Boolean).join(' · ')}</span>:null}
    {state==="complete"?null:<span className={cn("absolute flex size-5 items-center justify-center rounded-full bg-card ring-1 ring-sub-edge [&_svg]:size-4",large?"top-1.5 right-1.5":"-top-1.5 -right-1.5")}>{children}</span>}
  </span>
  const trigger=<button ref={hoverTarget} type="button" data-slot="thumbnail-trigger" data-quick-look-trigger={canOpen?"":undefined} className={cn("shrink-0 rounded-[10px] outline-offset-2 focus-visible:outline-2 focus-visible:outline-ring",large&&"block w-full")} aria-label={t('downloads.preview',{name:filename})} title={canOpen?t(ext==='MP4'?'viewer.openVideo':'viewer.open'):undefined} onPointerEnter={()=>{if(hoverGif)updateInteraction("pointer",true)}} onPointerLeave={event=>{if(hoverGif&&!event.currentTarget.closest('[data-job]')?.contains(event.relatedTarget as Node|null))updateInteraction("pointer",false)}} onFocus={()=>{if(hoverGif)updateInteraction("focus",true)}} onBlur={e=>{if(hoverGif && !e.currentTarget.contains(e.relatedTarget))updateInteraction("focus",false)}} onPointerDown={()=>{wasOpen.current=open}} onClick={e=>{e.preventDefault();if(canOpen)void openFull();else setOpen(!(e.detail?wasOpen.current:open))}}>{tile}</button>
  return <>{shown && !hoverGif?<Tooltip open={open} onOpenChange={setOpen} delayDuration={quick?160:undefined} disableHoverableContent={quick||undefined}>
    <TooltipTrigger asChild>{trigger}</TooltipTrigger>
    {!quick||dimensions?<TooltipContent data-slot="media-hover-preview" style={{pointerEvents:"none"}} side={quick?"right":undefined}
      collisionBoundary={boundary??undefined} collisionPadding={quick?8:undefined} sticky={quick?"always":undefined} hideWhenDetached={quick||undefined}
      className={cn("p-1.5",quick?"max-w-[min(20rem,var(--radix-tooltip-content-available-width))]":"max-w-[min(20rem,calc(100vw-2rem))]")}>
      <img src={shown} alt={filename} width={quick?dimensions?.width:undefined} height={quick?dimensions?.height:undefined} loading={quick?"eager":"lazy"} decoding="async" className={cn("max-w-full rounded object-contain",quick?"h-auto w-auto max-h-[min(18rem,calc(var(--radix-tooltip-content-available-height)-1rem))]":"max-h-72")}/>
    </TooltipContent>:null}
  </Tooltip>:canOpen?trigger:tile}{hoverGif && unavailable?<span role="status" className="sr-only">{t('mediaTools.noOriginal')}</span>:null}{error?<span role="status" className="text-xs text-danger">{t('viewer.failed')}</span>:null}{full && id && op?<Suspense fallback={null}><ImagePreview id={id} op={op} filename={filename} onClose={()=>setFull(false)}/></Suspense>:null}</>
})

/** A collapsed group shows its cached previews and explicit total count, including when every preview is present. */
export const ThumbnailStack=memo(function ThumbnailStack({jobs,count,limit=3,className,fallback,expanded}:{jobs:{id:string;op?:string|null;state:string;archived?:boolean}[];count:number;limit?:number;className?:string;fallback?:ReactNode;expanded?:boolean}) {
  const candidates=jobs.filter(j=>!j.archived && j.id.startsWith("job-") && j.op && PREVIEW_STATES.includes(j.state)).slice(0,Math.min(limit,3))
  const c0=candidates[0],c1=candidates[1],c2=candidates[2]
  const s0=useThumbnail(c0?.id,c0?.op ?? undefined,c0?.state ?? "")
  const s1=useThumbnail(c1?.id,c1?.op ?? undefined,c1?.state ?? "")
  const s2=useThumbnail(c2?.id,c2?.op ?? undefined,c2?.state ?? "")
  const [broken,setBroken]=useState<Record<string,string>>({})
  const srcs=[s0,s1,s2]
  const rendered:ReactNode[]=[]
  for(let i=0;i<candidates.length;i++){
    const j=candidates[i],src=srcs[i]
    if(src && broken[j.id]!==src){
      rendered.push(<img key={j.id} src={src} alt="" width={28} height={28} loading="lazy" decoding="async" data-slot="stack-thumb" onError={()=>setBroken(prev=>prev[j.id]===src?prev:{...prev,[j.id]:src})} className={cn("size-7 rounded-md object-cover ring-2 ring-(--sub-to)",i>0&&"-ml-2.5")}/>)
    }
  }
  const thumbCount=rendered.length
  return <span data-slot="thumbnail-stack" data-expanded={expanded} data-has-thumbs={thumbCount>0?"":undefined} aria-hidden="true" className={cn("flex shrink-0 items-center",className)}>
    {expanded===undefined?rendered:<span data-slot="site-stack-previews" data-thumbs={thumbCount||undefined} className="flex items-center">{rendered}</span>}
    {fallback}
    {count>0?<span data-slot={expanded?'site-count':'stack-count'} className="flex h-7 min-w-7 items-center justify-center rounded-md border border-sub-edge bg-(--select-bg) px-1 text-[11px] font-semibold text-foreground tabular-nums ring-2 ring-(--sub-to) not-first:ml-1.5">{count}</span>:null}
  </span>
})

/** Stacked 22×22 (-6px overlap, max 3) mini-preview strip for collapsed album/batch headers (Concept B). */
export const BatchMiniThumbs=memo(function BatchMiniThumbs({jobs}:{jobs:{id:string;op?:string|null;state:string;archived?:boolean}[]}) {
  const candidates=jobs.filter(j=>!j.archived && j.id.startsWith("job-") && j.op && PREVIEW_STATES.includes(j.state)).slice(0,3)
  const c0=candidates[0],c1=candidates[1],c2=candidates[2]
  const s0=useThumbnail(c0?.id,c0?.op ?? undefined,c0?.state ?? "")
  const s1=useThumbnail(c1?.id,c1?.op ?? undefined,c1?.state ?? "")
  const s2=useThumbnail(c2?.id,c2?.op ?? undefined,c2?.state ?? "")
  const [broken,setBroken]=useState<Record<string,string>>({})
  const srcs=[s0,s1,s2]
  const rendered:ReactNode[]=[]
  for(let i=0;i<candidates.length;i++){
    const j=candidates[i],src=srcs[i]
    if(src && broken[j.id]!==src){
      rendered.push(<span key={j.id} data-slot="batch-mini-thumb" className="ml-batch-mini-thumb"><img src={src} alt="" width={22} height={22} loading="lazy" decoding="async" onError={()=>setBroken(prev=>prev[j.id]===src?prev:{...prev,[j.id]:src})}/></span>)
    }
  }
  if(!rendered.length)return null
  return <span data-slot="batch-mini-thumbs" aria-hidden="true" className="ml-batch-mini-thumbs">{rendered}</span>
})

function SitePreviewTile({job,more}:{job:DownloadJob;more:number}) {
  const src=useThumbnail(job.id,job.op ?? undefined,job.state)
  const [broken,setBroken]=useState("")
  return <span className="ml-sub relative grid aspect-square min-w-0 place-items-center overflow-hidden rounded-lg text-muted-foreground" data-slot="site-preview-tile">
    {src && src!==broken
      ? <img src={src} alt="" width={52} height={52} loading="lazy" decoding="async" className="size-full object-cover" onError={()=>setBroken(src)}/>
      : <FileImage className="size-4"/>}
    {more>0?<span className="absolute inset-0 grid place-items-center bg-black/65 text-xs font-semibold text-white tabular-nums" data-slot="site-preview-more">+{more}</span>:null}
  </span>
}

export function SitePreviewStrip({jobs}:{jobs:DownloadJob[]}) {
  const shown=jobs.slice().sort((a,b)=>b.createdAt-a.createdAt).slice(0,5)
  return <span aria-hidden="true" className="col-span-full grid w-full max-w-[17.75rem] grid-cols-5 gap-1.5" data-slot="site-preview-strip">
    {shown.map((job,index)=><SitePreviewTile key={job.id} job={job} more={index===4?jobs.length-shown.length:0}/>)}
  </span>
}
