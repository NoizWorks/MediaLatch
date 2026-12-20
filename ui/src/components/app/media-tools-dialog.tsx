import {useEffect,useRef,useState} from "react"
import {Dialog} from "radix-ui"
import {DatabaseSearch,Fingerprint,Images,ScanSearch,X} from "lucide-react"
import {Button} from "@/components/ui/button"
import {MediaThumbnail,readPreview} from "@/components/app/media-thumbnail"
import {savedMediaFile} from "@/components/app/image-preview"
import {useI18n} from "@/hooks/use-i18n"
import {getEnv} from "@/lib/env"
import "../../../../offscreen/image_convert.js"

export type MediaTool='find'|'similar'|'convert'
export type ToolFile={id:string;op:string;filename:string}
type Match=ToolFile & {distance:number}
const searchSites=[
  {label:'Google Lens',Icon:ScanSearch,action:'https://lens.google.com/v3/upload',field:'encoded_image'},
  {label:'Yandex Images',Icon:Images,action:'https://yandex.com/images/search?rpt=imageview',field:'upfile'},
  {label:'SauceNAO',Icon:Fingerprint,action:'https://saucenao.com/search.php',field:'file'},
  {label:'IQDB',Icon:DatabaseSearch,action:'https://iqdb.org/',field:'file'},
] as const
type SearchImage={file:File;width:number;height:number}

function submitImage(query:SearchImage,site:typeof searchSites[number]) {
  const form=document.createElement('form'),input=document.createElement('input'),transfer=new DataTransfer()
  form.method='post';form.action=site.action;form.target='_blank';form.rel='noopener noreferrer';form.enctype='multipart/form-data';form.hidden=true
  input.type='file';input.name=site.field;transfer.items.add(query.file);input.files=transfer.files
  form.append(input)
  if(site.field==='upfile')for(const [name,value] of [['original_width',query.width],['original_height',query.height],['prg',1]] as const){
    const field=document.createElement('input')
    field.type='hidden';field.name=name;field.value=String(value);form.append(field)
  }
  document.body.append(form)
  try{form.requestSubmit()}finally{form.remove()}
}

function SourceSearch({file,onStatus,loadPreview}:{file:ToolFile;onStatus:(key:string|null)=>void;loadPreview?:()=>Promise<string>}) {
  const {t}=useI18n(),[query,setQuery]=useState<SearchImage|null>(null),[state,setState]=useState<'loading'|'ready'|'unavailable'|'failed'>('loading')
  useEffect(()=>{
    onStatus(state==='loading'?'mediaTools.loading':state==='unavailable'?'mediaTools.noPreview':state==='failed'?'mediaTools.failed':null)
  },[state,onStatus])
  useEffect(()=>{
    let active=true
    void (async()=>{
      const data=await (loadPreview?loadPreview():readPreview(file.id,file.op,true))
      if(!data)throw Error('PREVIEW_UNAVAILABLE')
      const bytes=Uint8Array.from(atob(data.slice(data.indexOf(',')+1)),c=>c.charCodeAt(0)),image=await createImageBitmap(new Blob([bytes],{type:'image/webp'}))
      try{
        if(!image.width || !image.height || image.width>640 || image.height>640)throw Error('PREVIEW_UNAVAILABLE')
        const canvas=new OffscreenCanvas(image.width,image.height),context=canvas.getContext('2d',{alpha:false})
        if(!context)throw Error('PREVIEW_UNAVAILABLE')
        context.fillStyle='#fff';context.fillRect(0,0,image.width,image.height);context.drawImage(image,0,0)
        const blob=await canvas.convertToBlob({type:'image/jpeg',quality:.9})
        if(blob.type!=='image/jpeg' || !blob.size)throw Error('PREVIEW_UNAVAILABLE')
        if(active){setQuery({file:new File([blob],'image.jpg',{type:'image/jpeg'}),width:image.width,height:image.height});setState('ready')}
      }finally{image.close()}
    })().catch(()=>{if(active)setState('unavailable')})
    return ()=>{active=false}
  },[file.id,file.op,loadPreview])
  return <div className="space-y-3">
    <p className="text-sm text-muted-foreground">{t('mediaTools.findHint')}</p>
    <div data-slot="media-tool-actions" aria-busy={state==='loading'} className="grid grid-cols-2 gap-2">
      {searchSites.map(site=>{
        const Icon=site.Icon
        return <Button key={site.label} type="button" size="sm" variant="outline" disabled={!query} onClick={()=>{if(query)try{submitImage(query,site);setState('ready')}catch{setState('failed')}}}>
          <Icon aria-hidden="true" className="size-4"/>{site.label}
        </Button>
      })}
    </div>
  </div>
}

function SimilarImages({file}:{file:ToolFile}) {
  const {t}=useI18n(),[matches,setMatches]=useState<Match[]|null>(null),[index,setIndex]=useState(0),[error,setError]=useState(false)
  useEffect(()=>{
    let active=true
    void Promise.resolve(getEnv().chrome.runtime.sendMessage({action:'SIMILAR_IMAGES',id:file.id,op:file.op})).then(r=>{
      if(!r?.success || !Array.isArray(r.matches))throw Error('SIMILAR_IMAGES_FAILED')
      if(active)setMatches(r.matches)
    }).catch(()=>{if(active)setError(true)})
    return ()=>{active=false}
  },[file.id,file.op])
  if(error)return <p role="alert" className="text-sm text-danger">{t('mediaTools.failed')}</p>
  if(!matches?.length)return <p role="status" className="text-sm text-muted-foreground">{t(matches?'mediaTools.noMatches':'mediaTools.loading')}</p>
  return <div className="space-y-3">
    <div className="grid grid-cols-2 gap-2">{[file,matches[index]].map(item=><div key={item.id} className="ml-sub min-w-0 rounded-xl p-2"><MediaThumbnail {...item} state="complete" local={false} large>{null}</MediaThumbnail><p className="mt-1 truncate text-xs" title={item.filename}>{item.filename}</p></div>)}</div>
    {matches.length>1?<label className="grid min-w-0 gap-1 text-xs text-muted-foreground">{t('mediaTools.compareWith')}<select className="min-w-0 rounded-[10px] border border-input bg-(--sub-to) p-2 text-sm text-foreground" value={index} onChange={event=>setIndex(Number(event.target.value))}>{matches.map((match,i)=><option key={match.id} value={i}>{match.filename}</option>)}</select></label>:null}
  </div>
}

type Format='auto'|'png'|'jpeg'
type SavePicker=(options:{suggestedName:string})=>Promise<{createWritable():Promise<{write(blob:Blob):Promise<void>;close():Promise<void>;abort():Promise<void>}>}>
function ConvertedCopy({file}:{file:ToolFile}) {
  const {t}=useI18n(),[format,setFormat]=useState<Format>('auto'),[copy,setCopy]=useState<Blob|null>(null),[status,setStatus]=useState('loading')
  const formatRef=useRef(format)
  useEffect(()=>{
    let active=true
    void (async()=>{
      const check=await getEnv().chrome.runtime.sendMessage({action:'IMAGE_PREVIEW_CHECK',id:file.id,op:file.op})
      if(!check?.success || check.id!==file.id || check.op!==file.op)throw Error('PREVIEW_UNAVAILABLE')
      const original=await savedMediaFile(check)
      if(!original)throw Error('PREVIEW_UNAVAILABLE')
      const converter=Reflect.get(globalThis,'MediaLatchImageConvert')
      const blob=await converter.convert(original,format)
      if(active){setCopy(blob);setStatus('ready')}
    })().catch(error=>{if(active)setStatus(error?.message==='PREVIEW_UNAVAILABLE'?'noOriginal':error?.message==='CONVERT_UNSUPPORTED'?'unsupported':'failed')})
    return ()=>{active=false}
  },[file.id,file.op,format])
  const changeFormat=(value:Format)=>{if(value===formatRef.current)return;formatRef.current=value;setCopy(null);setStatus('loading');setFormat(value)}
  const save=async()=>{
    if(!copy || status==='saving')return
    const filename=file.filename.replace(/\.[^.]+$/,'')+(copy.type==='image/png'?'.png':'.jpg')
    setStatus('saving')
    try{
      const picker=Reflect.get(window,'showSaveFilePicker') as SavePicker|undefined
      if(!picker){setStatus('saveUnavailable');return}
      const handle=await picker.call(window,{suggestedName:filename}),writer=await handle.createWritable()
      try{await writer.write(copy);await writer.close()}catch(error){await writer.abort().catch(()=>{});throw error}
      setStatus('saved')
    }catch(error){setStatus((error as Error).name==='AbortError'?'ready':'failed')}
  }
  return <div className="space-y-3">
    <fieldset className="flex flex-wrap gap-2" disabled={status==='saving'}><legend className="sr-only">{t('mediaTools.format')}</legend>{(['auto','png','jpeg'] as const).map(value=><Button key={value} size="sm" type="button" variant="outline" aria-pressed={format===value} onClick={()=>changeFormat(value)}>{value==='auto'?t('mediaTools.auto'):value==='jpeg'?'JPG':'PNG'}</Button>)}</fieldset>
    {status!=='ready'?<p role={status==='failed'?'alert':'status'} className={status==='failed'?'text-sm text-danger':'text-sm text-muted-foreground'}>{t('mediaTools.'+status)}</p>:null}
    <Button type="button" size="sm" disabled={!copy || status==='saving'} onClick={()=>void save()}>{t('mediaTools.saveCopy')}</Button>
  </div>
}

export function MediaToolsDialog({tool,file,opener,onClose,onClosing,loadPreview}:{tool:MediaTool;file:ToolFile;opener:HTMLElement|null;onClose?:()=>void;onClosing?:()=>void;loadPreview?:()=>Promise<string>}) {
  const {t}=useI18n(),close=useRef<HTMLButtonElement>(null)
  const [open,setOpen]=useState(true),closing=useRef(false)
  const changeOpen=(next:boolean)=>{
    if(next||closing.current)return
    closing.current=true
    setOpen(false)
    onClosing?.()
  }
  const [status,setStatus]=useState<string|null>(tool==='find'?'mediaTools.loading':null)
  const [attempt,setAttempt]=useState(0)
  return <Dialog.Root open={open} onOpenChange={changeOpen}><Dialog.Portal>
    <Dialog.Overlay data-slot="media-tool-overlay" className="fixed inset-0 z-[70] bg-black/55"/>
    <Dialog.Content data-slot="media-tool-dialog" className="ml-floating-surface fixed top-1/2 left-1/2 z-[71] grid max-h-[calc(100dvh-24px)] w-[min(28rem,calc(100vw-24px))] -translate-x-1/2 -translate-y-1/2 gap-3 overflow-y-auto overscroll-contain border border-sub-edge bg-popover p-4 text-popover-foreground shadow-float" onOpenAutoFocus={event=>{event.preventDefault();close.current?.focus({preventScroll:true})}} onCloseAutoFocus={event=>{if(opener?.isConnected&&!opener.closest('[hidden],[inert]')){event.preventDefault();opener.focus({preventScroll:true})}onClose?.()}}>
      <header className="min-w-0"><Dialog.Title className="text-base font-semibold">{t('mediaTools.'+tool)}</Dialog.Title><Dialog.Description className="truncate text-xs text-muted-foreground" title={file.filename}>{file.filename}</Dialog.Description></header>
      {tool==='find'?<SourceSearch key={attempt} file={file} onStatus={setStatus} loadPreview={loadPreview}/>:tool==='similar'?<SimilarImages file={file}/>:<ConvertedCopy file={file}/>}
      <footer className="flex min-h-8 items-center justify-end gap-3">
        {tool==='find'?<p data-slot="media-tool-status" role={status==='mediaTools.failed'?'alert':'status'} className={status==='mediaTools.failed'?"min-w-0 flex-1 text-xs leading-4 text-danger":"min-w-0 flex-1 text-xs leading-4 text-muted-foreground"}>{status?t(status):''}</p>:null}
        {tool==='find'&&(status==='mediaTools.noPreview'||status==='mediaTools.failed')?<Button type="button" variant="outline" size="sm" onClick={()=>{setStatus('mediaTools.loading');setAttempt(value=>value+1)}}>{t('cloud.retry')}</Button>:null}
        <Dialog.Close asChild><Button ref={close} type="button" variant="ghost" size="sm"><X aria-hidden="true"/>{t('mediaTools.close')}</Button></Dialog.Close>
      </footer>
    </Dialog.Content>
  </Dialog.Portal></Dialog.Root>
}
