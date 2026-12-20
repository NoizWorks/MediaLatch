import {useCallback,useEffect,useState,type MouseEvent} from "react"
import {ArrowUpRight,Send} from "lucide-react"
import {TactileFolder as Folder,TactileSettings as Settings} from "@/components/ui/tactile-icons"
import {Button} from "@/components/ui/button"
import {TooltipProvider} from "@/components/ui/tooltip"
import {AmbientRibbon} from "@/components/app/ambient-ribbon"
import {DestinationChooser} from "@/components/app/destination-chooser"
import {DownloadsPanel} from "@/components/app/downloads-panel"
import {QueueFilters} from "@/components/app/queue-filters"
import {BrandMark} from "@/components/app/brand"
import {ProjectSupport} from "@/components/app/project-support"
import {ActionNotifications} from "@/components/app/action-notifications"
import {usePreviewCache} from "@/components/app/media-thumbnail"
import {VideoFrameActions} from "@/components/app/video-frame"
import type {createQuick} from "@/core/quick.js"
import {createSettings} from "@/core/settings.js"
import {THEMES,createTheme} from "@/core/theme.js"
import {useCloud} from "@/hooks/use-cloud"
import {useI18n} from "@/hooks/use-i18n"
import {useSavedSettings} from "@/hooks/use-saved-settings"
import {useStore,useStoreValue} from "@/hooks/use-store"
import {useDownloads} from "@/hooks/use-downloads"
import {useTheme} from "@/hooks/use-theme"
import {getEnv} from "@/lib/env"
export type QuickController=ReturnType<typeof createQuick>
const ROUTE_LOADING={getState:()=>({status:"loading",providers:[]}),subscribe:()=>()=>{}}
type DraftSummary={count:number;sources:Set<string>;attachments:Set<string>}

function QuickTheme({theme}:{theme:ReturnType<typeof createTheme>}) {
  const s=useStore(theme.store),{t}=useI18n()
  const next=THEMES[(THEMES.indexOf(s.theme)+1)%THEMES.length]
  const label=t('quick.cycleTheme',{current:t('theme.'+s.theme),next:t('theme.'+next)})
  return <Button variant="ghost" size="icon" data-slot="quick-theme" className="size-8 rounded-[9px] p-0" disabled={!s.ready || s.saving} aria-label={label} title={label} onClick={()=>void theme.setTheme(next)}><BrandMark className="size-8"/></Button>
}
function QuickThemeError({theme}:{theme:ReturnType<typeof createTheme>}) {
  const s=useStore(theme.store),{msg}=useI18n()
  return s.error?<p role="status" data-slot="quick-theme-error" className="px-3 pb-2 text-xs text-danger">{msg(s.error)}</p>:null
}
function QuickFolderPreview({quick}:{quick:QuickController}) {
  const {t,lang}=useI18n(),prefs=useSavedSettings()
  const [settings,setSettings]=useState<ReturnType<typeof createSettings>|null>(null)
  useEffect(()=>{
    const controller=createSettings({chrome:getEnv().chrome,FolderPath:getEnv().FolderPath})
    setSettings(controller)
    return ()=>controller.dispose()
  },[])
  const example=prefs&&settings&&settings.preview(lang,settings.savedProfile({...prefs,saveBackend:'local'}))
  const separator=example&&!example.error?example.text.lastIndexOf('/'):-1
  const path=example&&separator>=0?example.text.slice(0,separator).replaceAll('/',' › '):''
  return <div data-slot="quick-local-route">
    <Folder aria-hidden="true" className="size-3.5 shrink-0 text-muted-foreground"/>
    <span className="min-w-0 flex-1 truncate" title={path||undefined}>{path||t('cloud.configureFolder')}</span>
    <Button type="button" size="xs" variant="ghost" title={t('cloud.configureFolder')} onClick={()=>void quick.openSettings('saving')}>{t('quick.rules')}<ArrowUpRight aria-hidden="true"/></Button>
  </div>
}
/** Header/search/footer surround one scrolling queue in the fixed-height browser popup. */
export function QuickApp({quick}:{quick:QuickController}) {
  usePreviewCache()
  const theme=useTheme(),cloud=useCloud(),downloads=useDownloads(),{t}=useI18n()
  const routeLoading=useStoreValue<{status:string},boolean>(cloud?.store??ROUTE_LOADING,s=>s.status==="loading")
  const telegram=useStoreValue<{providers:any[]},{id:string;label:string}|undefined>(cloud?.store??ROUTE_LOADING,s=>{
    const account=s.providers.find(provider=>provider.id==='telegram'&&provider.state==='connected')
    return account?.channels?.find((channel:{id:string})=>channel.id===account.channel)
  })
  const [drafts,setDrafts]=useState<DraftSummary|null>(null),draftCount=drafts?.count??0
  useEffect(()=>{
    const runtime=getEnv().chrome.runtime
    let active=true,reading=false,pending=false
    const read=async()=>{
      if(reading){pending=true;return}
      reading=true
      try {
        const r=await runtime.sendMessage({action:'POSTS_COUNT'})
        if(active&&!pending&&r?.success&&Number.isSafeInteger(r.count))setDrafts({
          count:r.count,
          sources:new Set(r.sources??[]),
          attachments:new Set(r.attachments?.map(({jobId,op}:{jobId:string;op:string})=>JSON.stringify([jobId,op]))??[]),
        })
      }catch{}finally{
        reading=false
        if(active&&pending){pending=false;void read()}
      }
    }
    const changed=(message:any,sender:any)=>{
      if(message?.action==='POSTS_CHANGED'&&sender?.id===runtime.id&&sender.id&&!sender.tab&&
        ['background.js','offscreen.html'].some(page=>sender.url===runtime.getURL(page)))void read()
    }
    runtime.onMessage?.addListener(changed)
    void read()
    return()=>{active=false;runtime.onMessage?.removeListener(changed)}
  },[])
  const openOperation=useCallback((id:string)=>quick.openSettings('downloads',id),[quick])
  const hasDraft=useCallback((id:string,op?:string,url?:string)=>!!drafts&&(drafts.attachments.has(JSON.stringify([id,op]))||drafts.sources.has(getEnv().FB.safePostUrl(url))),[drafts])
  const [headerActions,setHeaderActions]=useState<HTMLDivElement|null>(null)
  const [headerCount,setHeaderCount]=useState<HTMLDivElement|null>(null)
  function restoreDisclosureFocus(event:MouseEvent<HTMLElement>) {
    const trigger=(event.target as Element).closest?.<HTMLButtonElement>('button[aria-expanded="true"]:is([data-slot="site-toggle"],[data-slot="batch-toggle"])')
    if(!trigger || trigger.disabled || event.defaultPrevented)return
    const panel=trigger.closest('[data-slot="collapsible"]')?.querySelector(':scope > [data-preserve-content]')
    if(panel?.contains(trigger.ownerDocument.activeElement))trigger.focus({preventScroll:true})
  }
  useEffect(()=>{
    const win=getEnv().window
    const search=(event:KeyboardEvent)=>{
      if(event.defaultPrevented || event.isComposing || win.document.querySelector('[data-file-info-modal]'))return
      const target=event.target instanceof win.HTMLElement?event.target as HTMLElement:null
      const slash=event.key==='/' && !event.ctrlKey && !event.metaKey && !event.altKey
        && !target?.closest('input,textarea,select,[contenteditable]:not([contenteditable="false"]),[role="combobox"],[role="menu"],[role="listbox"],[role="dialog"]')
        && !win.document.querySelector('[role="dialog"],[role="menu"],[role="listbox"]')
      if(!slash)return
      const field=win.document.getElementById('quickSearch')
      if(field&&!(field as HTMLInputElement).disabled){event.preventDefault();field.focus()}
    }
    win.addEventListener('keydown',search)
    return ()=>win.removeEventListener('keydown',search)
  },[])
  return <ActionNotifications><TooltipProvider skipDelayDuration={0}><div className="flex w-[424px] max-w-full flex-col bg-(--pq-bg) relative isolate" data-popup="quick">
    <AmbientRibbon/>
    <header className="flex min-h-13 shrink-0 items-center gap-2 px-3 py-1.5">
      {theme?<QuickTheme theme={theme}/>:<BrandMark className="size-8"/>}
      <div className="min-w-0 flex-1">
        <h1 className="text-[14px] leading-5 font-semibold tracking-[-0.01em]">MediaLatch</h1>
        <div ref={setHeaderCount} data-slot="quick-count" className="flex min-w-0 min-h-4"/>
      </div>
      <div role="group" aria-label={t('quick.controls')} data-slot="quick-actions" className="flex shrink-0 items-center gap-1.5">
        <div ref={setHeaderActions} className="flex items-center gap-1.5"/>
        <Button id="openSettingsButton" variant="outline" size="icon" data-slot="quick-settings" className="size-7 rounded-full" aria-label={t('quick.settings')} title={t('quick.settings')} onClick={()=>void quick.openSettings('saving')}><span data-slot="quick-settings-icon" aria-hidden="true" className="inline-flex size-4 shrink-0 items-center justify-center"><Settings/></span></Button>
      </div>
    </header>
    {theme?<QuickThemeError theme={theme}/>:null}
    {/* Where NEW saves go (applies at once; queued saves keep theirs). */}
    <div className="shrink-0" data-slot="quick-destination" data-starting={routeLoading||undefined}>
      {cloud?<DestinationChooser cloud={cloud} compact onManage={()=>void quick.openSettings('storage')} localPreview={<QuickFolderPreview quick={quick}/>}/>:null}
    </div>
    <VideoFrameActions telegram={telegram}/>
    <div className="min-h-8.5 shrink-0 px-3">{downloads?<QueueFilters controller={downloads} id="quickSearch" compact/>:null}</div>
    <main id="quickMain" aria-label={t('downloads.heading')} tabIndex={0} onClickCapture={restoreDisclosureFocus} className="mx-3 mt-2.5 min-h-0 overscroll-y-contain" data-slot="downloads-scroll-area">
      {downloads?<DownloadsPanel controller={downloads} headerActions={headerActions} headerCount={headerCount} onOpenOperation={openOperation} hasDraft={hasDraft}/>:null}
    </main>
    <ProjectSupport downloads={downloads} active={!routeLoading} allowed={!routeLoading} compact />
    <footer className="ml-quick-footer shrink-0 border-t border-(--pq-line-soft) px-3 py-2" data-has-drafts={draftCount>0 || undefined}>
      <Button data-slot="manager-button" size="sm" className="min-h-8.5 h-auto min-w-0 flex-1 rounded-full text-xs font-semibold" aria-label={t('downloads.open')} title={t('downloads.open')} onClick={()=>void quick.openSettings('downloads')}>{t('downloads.open')}<ArrowUpRight/></Button>
      <Button data-slot="quick-posts" size="sm" variant="outline" className="h-8.5 w-fit min-w-0 max-w-[48%] shrink-0 justify-center gap-1.5 rounded-full px-3 text-xs" onClick={()=>void quick.openSettings('posting')}><Send/>{t(draftCount>0?'quick.drafts':'quick.posts',{count:draftCount})}</Button>
    </footer>
  </div></TooltipProvider></ActionNotifications>
}
