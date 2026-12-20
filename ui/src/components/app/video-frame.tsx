import {useEffect,useRef,useState} from "react"
import {Camera,ChevronDown,Clipboard,ExternalLink} from "lucide-react"
import {DropdownMenu as Menu} from "radix-ui"
import {Button} from "@/components/ui/button"
import {DropdownMenu,DropdownMenuContent,DropdownMenuTrigger} from "@/components/ui/dropdown-menu"
import {useActionNotification} from "@/components/app/action-notifications"
import {useI18n} from "@/hooks/use-i18n"
import {getEnv} from "@/lib/env"

const command = 'capture-video-frame'
const errors:Record<string,string> = {VIDEO_FRAME_EMPTY:'videoFrame.empty', VIDEO_FRAME_PROTECTED:'videoFrame.protected', VIDEO_FRAME_FAILED:'videoFrame.failed'}

function useFrameShortcut() {
  const [shortcut,setShortcut]=useState('')
  useEffect(()=>{
    const {chrome,window}=getEnv()
    let live=true
    async function read() {
      try {
        const values=await chrome.commands?.getAll?.()
        if(live)setShortcut(values?.find((value:{name:string})=>value.name===command)?.shortcut??'')
      } catch (_) {}
    }
    void read()
    window.addEventListener('focus',read)
    return ()=>{live=false;window.removeEventListener('focus',read)}
  },[])
  return shortcut
}

export function VideoFrameShortcut() {
  const {t}=useI18n(),shortcut=useFrameShortcut(),notify=useActionNotification()
  return <section data-slot="video-frame-shortcut" className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-t border-(--surface-edge) px-4 py-3 sm:px-5">
    <div className="min-w-0">
      <h3 className="text-[15px] font-semibold">{t('inline.videoFrame')}</h3>
      {shortcut?<kbd className="rounded-full bg-muted px-2 py-1 text-xs text-foreground">{shortcut}</kbd>:<p className="text-xs text-muted-foreground">{t('videoFrame.noShortcut')}</p>}
    </div>
    <Button size="sm" type="button" variant="outline" onClick={async()=>{
      try { await getEnv().chrome.tabs.create({url:'chrome://extensions/shortcuts'}) }
      catch (_) { notify(t('videoFrame.shortcutFailed'),'error') }
    }}>{t('videoFrame.changeShortcut')}<ExternalLink aria-hidden="true"/></Button>
  </section>
}

type Frame = {width:number;height:number}

function pngFromPage(onFrame:(frame:Frame)=>void) {
  const {runtime}=getEnv().chrome
  return (async()=>{
    const frame=await runtime.sendMessage({action:'VIDEO_FRAME_COPY'})
    if(!frame?.success)throw Error(frame?.error || 'VIDEO_FRAME_FAILED')
    onFrame(frame)
    try {
      const parts:Uint8Array<ArrayBuffer>[]=[]
      let offset=0
      while(offset<frame.size) {
        const reply=await runtime.sendMessage({action:'VIDEO_FRAME_CHUNK',token:frame.token,offset})
        if(!reply?.success || !reply.data)throw Error('VIDEO_FRAME_FAILED')
        const bytes=Uint8Array.from(atob(reply.data),character=>character.charCodeAt(0))
        offset+=bytes.byteLength
        if(offset>frame.size)throw Error('VIDEO_FRAME_FAILED')
        parts.push(bytes)
      }
      return new Blob(parts,{type:'image/png'})
    } finally {
      await runtime.sendMessage({action:'VIDEO_FRAME_RELEASE',token:frame.token}).catch(()=>{})
    }
  })()
}

export function VideoFrameActions({telegram}:{telegram?:{id:string;label:string}}) {
  const {t}=useI18n(),shortcut=useFrameShortcut(),notify=useActionNotification()
  const locked=useRef(false),[busy,setBusy]=useState(false)
  async function run(copy:boolean, channel?:string) {
    if(locked.current)return
    locked.current=true;setBusy(true)
    let frame:Frame|undefined
    try {
      const {chrome,navigator,window}=getEnv()
      if(copy) {
        if (!navigator.clipboard?.write || !window.ClipboardItem) throw Error('CLIPBOARD_UNAVAILABLE')
        let captureError:unknown
        const png=pngFromPage(value=>{frame=value}).catch(error=>{captureError=error;throw error})
        void png.catch(()=>{})
        try {
          // Deliver the promised PNG to ClipboardItem during the click, before the frame is encoded or transferred.
          await navigator.clipboard.write([new window.ClipboardItem({'image/png':png})])
        } catch (_) { throw captureError || Error('CLIPBOARD_UNAVAILABLE') }
      } else {
        const result=await chrome.runtime.sendMessage({action:'VIDEO_FRAME_SAVE',...(channel?{channel}:{})})
        if(!result?.success)throw Error(result?.error || 'VIDEO_FRAME_FAILED')
        frame=result
      }
      if(frame)notify(t(copy?'videoFrame.copied':'videoFrame.queued',{size:`${frame.width}×${frame.height}`}))
    } catch (error) {
      const code=error instanceof Error?error.message:''
      const key=errors[code] || (code==='CLIPBOARD_UNAVAILABLE'?'videoFrame.clipboardFailed':/^CLOUD_[A-Z_]+$/.test(code)?'cloud.error.'+code:'videoFrame.failed')
      notify(t(key),'error')
    } finally {locked.current=false;setBusy(false)}
  }
  const destinations=t('cloud.destination')
  return <div data-slot="video-frame-actions" role="group" aria-label={t('videoFrame.title')} aria-busy={busy}
    className="mx-3 mb-1.5 flex shrink-0 flex-wrap items-center gap-x-1 gap-y-1 border-b border-(--pq-line-soft) pb-1.5">
    <div className="flex min-w-0 items-center">
      <Button type="button" size="xs" variant="ghost" data-slot="video-frame-save" disabled={busy} onClick={()=>void run(false)}>
        <Camera aria-hidden="true"/>{t('videoFrame.save')}
      </Button>
      {telegram?<DropdownMenu modal={false}>
        <DropdownMenuTrigger asChild><Button type="button" size="icon-xs" variant="ghost" disabled={busy} aria-label={destinations} title={destinations}><ChevronDown aria-hidden="true"/></Button></DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="max-w-72">
          <Menu.Item className="cursor-default rounded-lg px-2 py-1.5 text-xs outline-hidden focus:bg-accent focus:text-accent-foreground" onSelect={()=>void run(false,telegram.id)}>
            {t('videoFrame.sendTelegram',{channel:telegram.label})}
          </Menu.Item>
        </DropdownMenuContent>
      </DropdownMenu>:null}
    </div>
    <Button type="button" size="xs" variant="ghost" data-slot="video-frame-copy" disabled={busy} onClick={()=>void run(true)}>
      <Clipboard aria-hidden="true"/>{t('videoFrame.copy')}
    </Button>
    {shortcut?<kbd className="ml-auto shrink-0 px-1.5 text-[11px] tabular-nums text-muted-foreground">{shortcut}</kbd>:null}
  </div>
}
