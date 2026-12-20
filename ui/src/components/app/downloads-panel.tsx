import {createPortal} from "react-dom"
import {cloneElement,lazy,memo,Suspense,useCallback,useEffect,useId,useLayoutEffect,useMemo,useRef,useState} from "react"
import {Ban, Clock, FolderLock, Images, Inbox, Layers, ListChecks, MoreHorizontal, Pause, Play, Send, Settings2, TriangleAlert, XCircle} from "lucide-react"
import {TactileCheck as Check,TactileChevron as ChevronDown,TactileClose as X,TactileDownload as Download,TactileExternal as ExternalLink,TactileFolder as Folder,TactileGallery as LayoutGrid,TactileLink as Link,TactileList as List,TactileRetry as RotateCcw,TactileSearch as Search,TactileSpinner as Loader2,TactileTrash as Trash2} from "@/components/ui/tactile-icons"
import {Dialog,DropdownMenu as MenuPrimitive,Popover as PopoverPrimitive} from "radix-ui"
import {Button} from "@/components/ui/button"
import {Checkbox} from "@/components/ui/checkbox"
import {DropdownMenu,DropdownMenuCheckboxItem,DropdownMenuContent,DropdownMenuTrigger} from "@/components/ui/dropdown-menu"
import {Collapsible, CollapsibleContent, CollapsibleTrigger} from "@/components/ui/collapsible"
import {Alert, AlertDescription} from "@/components/ui/alert"
import {SectionHeader} from "@/components/app/section"
import {createDownloads,downloadSite,folderLocation,groupDownloads,historyWindow,jobActions,matchingJobs,preparedStorage,recordsById,showDownloadInFolder} from "@/core/downloads.js"
import {EMPTY_SELECTION,displayedDownloadIds,isSelectionEscapeBlocked,partitionSelectedForRemoval,reconcileSelection,selectAllMatching,selectedSourceOperations,toggleSelectionCard,toggleSelectionItem,type DownloadSelectionState} from "@/core/downloadSelection.js"
import {watchStorage} from "@/core/keys.js"
import {useStore,useStoreValue} from "@/hooks/use-store"
import {useI18n} from "@/hooks/use-i18n"
import {getEnv} from "@/lib/env"
import {cn} from "@/lib/utils"
import {createFeedbackList} from "@/core/feedbackList.js"
import {SiteMark} from "@/components/app/site-mark"
import {Label} from "@/components/ui/label"
import {Segmented} from "@/components/ui/segmented"
import {BatchMiniThumbs,canQuickLook,fileType,MediaThumbnail,openQuickLookFromRow,ThumbnailStack} from "@/components/app/media-thumbnail"
import type {MediaTool,ToolFile} from "@/components/app/media-tools-dialog"
import {QueueFilters} from "@/components/app/queue-filters"
import {FileName} from "@/components/app/file-name"
import {HelpTip} from "@/components/ui/help-tip"
import {Popover,PopoverContent,PopoverTrigger} from "@/components/ui/popover"
import {FileInfoPopover} from "@/components/app/file-info-popover"
import {GalleryFileTitle,ResultRow} from "@/components/app/result-row"
import {AuthorLink} from "@/components/app/author-link"
import {MetaLine,SavedDot} from "@/components/app/meta-line"
import {useActionNotification} from "@/components/app/action-notifications"
import {copyText,copySourceLink,sourceLink,jobFailure,rowParts,formatBytes as bytes,formatTime,formatDateTime,formatDuration} from "@/core/present.js"
import type {DownloadBatch,DownloadJob} from "../../../../lib/download_contracts"
/* eslint-disable @typescript-eslint/no-explicit-any */
const TERMINAL=['complete','failed','cancelled']
const COMPACT_RECENT_KEY='overviewCompactDownloads'
const LARGE_HISTORY=100
const MediaToolsDialog=lazy(()=>import('@/components/app/media-tools-dialog').then(m=>({default:m.MediaToolsDialog})))
/** A cloud job says what is really happening to the file: uploading, then saved to that provider once the cloud confirmed it. */
const stateText=(t:(key:string,vars?:any)=>string,j:any)=>j.location==='cloud' && (j.state==='exporting' || j.state==='complete')?t('cloud.job.'+j.state,{provider:t('cloud.name.'+j.cloud)}):t(`downloads.${j.state==='receiving'&&!j.received?'waitingServer':j.state}`)
const whereText=(t:(key:string,vars?:any)=>string,j:any)=>j.location==='cloud'?t('cloud.name.'+j.cloud):j.location==='directory'?t('cloud.where.directory'):j.location==='browser'?t('cloud.where.browser'):''
// The producer samples at least every 250 ms while bytes arrive; a sample older than this is stale (no speed or estimate).
const FRESH_MS=2000
function ConfirmPublished({channel,busy,onConfirm}:{channel:string;busy:boolean;onConfirm:()=>void}) {
  const {t}=useI18n()
  const [armed,setArmed]=useState(false)
  return <div data-slot="mark-publication" className="flex flex-wrap items-center gap-2 text-xs">
    {armed?<p role="status" className="text-warning">{t('posting.confirmPublished',{channel})}</p>:null}
    <Button size="xs" variant="outline" disabled={busy} onClick={()=>armed?onConfirm():setArmed(true)}>{t(armed?'posting.confirmPublishedAction':'posting.markPublished')}</Button>
    {armed?<Button size="xs" variant="ghost" disabled={busy} onClick={()=>setArmed(false)}>{t('data.cancel')}</Button>:null}
  </div>
}
function TransferAmounts({job,flowing=false}:{job:DownloadJob;flowing?:boolean}) {
  const {t,lang}=useI18n()
  const uploading=job.location==='cloud'&&job.state==='exporting'
  const remaining=flowing&&job.total?Math.ceil((job.total-job.received)/job.speed):null
  return <p className="text-xs leading-4 text-muted-foreground tabular-nums">{bytes(uploading?(job.uploaded||0):job.received,lang)} / {job.total?bytes(job.total,lang):t('downloads.unknown')}{flowing?` · ${t('downloads.speed',{speed:bytes(job.speed,lang)})}`:''}{remaining!==null?` · ${t('downloads.remaining',{duration:formatDuration(remaining,lang)})}`:''}</p>
}
function JobTransfer({job,controller,visible}:{job:DownloadJob;controller:ReturnType<typeof createDownloads>;visible:boolean}) {
  const live=useStoreValue(controller.store,()=>controller.job?.(job.id))
  const j=live?.op===job.op&&live?.state===job.state?live:job
  const {t}=useI18n(),[,refresh]=useState(0)
  const expires=j.state==='receiving'&&j.speed>0&&Number.isFinite(j.speedAt)?Number(j.speedAt)+FRESH_MS:0
  useEffect(()=>{
    if(!visible||!expires)return
    const doc=getEnv().window.document
    let timer:ReturnType<typeof setTimeout>|undefined
    const schedule=()=>{const remaining=expires-Date.now();if(!doc.hidden&&remaining>0)timer=setTimeout(()=>refresh(n=>n+1),remaining)}
    const visibility=()=>{clearTimeout(timer);if(!doc.hidden){refresh(n=>n+1);schedule()}}
    schedule()
    doc.addEventListener('visibilitychange',visibility)
    return ()=>{clearTimeout(timer);doc.removeEventListener('visibilitychange',visibility)}
  },[expires,visible])
  const flowing=Date.now()<expires,uploading=j.location==='cloud'&&j.state==='exporting',uploaded=j.uploaded||0
  const value=j.state==='receiving'&&j.total?j.received:uploading&&j.total&&uploaded>0?uploaded:undefined
  return <><div data-slot="progress" data-indeterminate={value===undefined?"true":undefined} className="relative">
    <progress aria-label={t(uploading?'cloud.uploadProgress':'downloads.progress')} max={(j.state==='receiving'||uploading)&&j.total?j.total:1} value={value}/>
    {visible&&j.total&&((flowing&&j.state==='receiving')||(uploading&&uploaded>0))?<span data-slot="progress-sheen" aria-hidden="true" style={{width:`${Math.min(100,(uploading?uploaded:j.received)/j.total*100)}%`}}><i/></span>:null}
  </div>{j.received>0&&(!uploading||j.cloud!=='yandex_disk')?<TransferAmounts job={j} flowing={flowing}/>:null}</>
}
type FeedbackController=ReturnType<typeof createFeedbackList>
// Icon and tone per job state; every other (preparing or post-transfer) state spins.
const JOB_ICONS:Record<string,[React.ComponentType<{className?:string}>,string]>={failed:[XCircle,"text-danger"],cancelled:[Ban,"text-muted-foreground"],queued:[Clock,"text-muted-foreground"],receiving:[Download,"text-ring"]}
/** A job's state as an icon; the state is also written out in the row, so colour is never the only signal. */
function JobIcon({state}:{state:string}) {
  const [Icon,tone]=JOB_ICONS[state] || [Loader2,"animate-spin text-ring motion-reduce:animate-none"]
  return <span key={state} data-slot="state-icon" className="flex items-center justify-center" aria-hidden="true"><Icon className={cn("size-4",tone)}/></span>
}
const MENU_ITEM="flex min-h-9 cursor-default items-center gap-2 rounded-lg px-2.5 py-1.5 text-sm outline-hidden select-none focus:bg-accent focus:text-accent-foreground [&_svg]:size-4 [&_svg]:text-muted-foreground"
const TOOLS_ICONS={similar:Images,convert:Download}
/** File and source actions share one menu so the row keeps its width for metadata. */
function SourceMenu({post,full,quick,tools,onTool,onCopy}:{post:string;full:boolean;quick:boolean;tools:Exclude<MediaTool,'find'>[];onTool:(tool:MediaTool,opener:HTMLButtonElement|null)=>void;onCopy:()=>void}) {
  const {t}=useI18n(),trigger=useRef<HTMLButtonElement>(null)
  const selectedTool=useRef<MediaTool|null>(null)
  return <DropdownMenu>
    <DropdownMenuTrigger asChild><Button ref={trigger} variant={full||quick?"outline":"ghost"} size="icon-sm" className={full||quick?"rounded-full":"h-7 w-7 rounded-full"} data-slot={post?'source-menu':'media-tools-menu'} aria-label={t('quick.moreActions')} title={t('quick.moreActions')}><MoreHorizontal/></Button></DropdownMenuTrigger>
    <DropdownMenuContent align="end" className="min-w-56" data-quick-source-menu={quick?"":undefined} onCloseAutoFocus={event=>{
      const tool=selectedTool.current
      if(!tool)return
      selectedTool.current=null
      event.preventDefault()
      trigger.current?.focus({preventScroll:true})
      onTool(tool,trigger.current)
    }}>
      {post?<><MenuPrimitive.Item className={MENU_ITEM} onSelect={onCopy}><Link aria-hidden="true"/>{t('downloads.copySource')}</MenuPrimitive.Item>
        <MenuPrimitive.Separator className="mx-1 my-1 h-px"/>
        <MenuPrimitive.Item asChild className={MENU_ITEM}><a href={post} target="_blank" rel="noopener noreferrer"><ExternalLink aria-hidden="true"/>{t('downloads.openSource')}</a></MenuPrimitive.Item></>:null}
      {post&&tools.length?<MenuPrimitive.Separator className="mx-1 my-1 h-px"/>:null}
      {tools.map(tool=>{const Icon=TOOLS_ICONS[tool];return <MenuPrimitive.Item key={tool} data-slot={'media-tool-'+tool} className={MENU_ITEM} onSelect={()=>{selectedTool.current=tool}}><Icon aria-hidden="true"/>{t('mediaTools.'+tool)}</MenuPrimitive.Item>})}
    </DropdownMenuContent>
  </DropdownMenu>
}
function FolderAction({job,onStatus,label=false}:{job:any;onStatus:(failed:boolean)=>void;label?:boolean}) {
  const {t}=useI18n(),location=folderLocation(job),[busy,setBusy]=useState(false)
  if(!location)return null
  if(location==='directory')return <Popover><PopoverTrigger asChild><Button type="button" variant="outline" size="icon-sm" data-slot="folder-limited" className="rounded-full text-muted-foreground" aria-label={t('downloads.folderLimited')} title={t('downloads.folderLimited')}><FolderLock/></Button></PopoverTrigger><PopoverContent data-slot="folder-limit-info" aria-label={t('downloads.folderLimited')} className="space-y-1.5 text-xs leading-[18px]"><p className="font-semibold">{t('downloads.folderLimited')}</p><p className="text-muted-foreground">{t('downloads.folderLimitHint')}</p></PopoverContent></Popover>
  return <Button type="button" variant="outline" size={label?'sm':'icon-sm'} data-slot="folder-show" className={cn("rounded-full",label&&"h-7 min-w-0 text-xs")} disabled={busy} aria-label={t('downloads.showFolder')} title={t('downloads.showFolder')} onClick={async()=>{setBusy(true);onStatus(false);try{await showDownloadInFolder(job,getEnv().chrome)}catch{onStatus(true)}finally{setBusy(false)}}}><Folder/>{label?<span className="truncate">{t('cloud.where.browser')}</span>:null}</Button>
}
function PostDraftAction({job,icon=false,compact=false,hasDraft=false}:{job:any;icon?:boolean;compact?:boolean;hasDraft?:boolean}) {
  const {t}=useI18n(),[busy,setBusy]=useState(false),[error,setError]=useState(false)
  const sent=compact && !job.manualPublication && job.state==='complete' && job.location==='cloud' && job.cloud==='telegram'
  const label=[sent?stateText(t,job):'',hasDraft?t('quick.relatedDraft'):'',t('posting.fromSave')].filter(Boolean).join(' · ')
  const glyph=compact
    ? <span data-slot="draft-glyph" aria-hidden="true" className="inline-flex size-4">{busy
        ? <Loader2 data-slot="draft-spinner" className="motion-safe:animate-spin"/>
        : sent ? <Check data-slot="draft-confirmed"/> : <Send data-slot="draft-plane"/>}</span>
    : sent ? <Check/> : <Send/>
  return <span className={icon?"inline-flex items-center":"block"}><Button type="button" variant="outline" size={icon?'icon-sm':'sm'} data-slot="job-create-draft" data-sent={sent || undefined} data-has-draft={hasDraft || undefined} className={icon?'rounded-full':'w-full'} disabled={busy} aria-busy={busy} aria-label={label} title={label} onClick={async()=>{setBusy(true);setError(false);try{const {draftFromSave}=await import('@/core/posts.js');await draftFromSave(getEnv().chrome,job,getEnv().navigator.storage)}catch{setError(true)}finally{setBusy(false)}}}>{glyph}{icon?null:t('posting.fromSave')}</Button>{error?<span role="status" className="ml-1 text-xs text-danger">{t('posting.error.POST_FAILED')}</span>:null}</span>
}
/** New requests and notification targets reveal their group; progress keeps the user's choice. */
function useGroupDisclosure(remaining:number,createdAt:number,focused:boolean,initial=false,groupKey?:string,onDisclosureChange?:(key:string,open:boolean|null)=>void,choices?:Record<string,boolean>,command?:{revision:number;open:boolean},hiddenByFilter=false) {
  const reveal=remaining>0 || focused || initial
  const [open,setOpen]=useState(groupKey&&choices?.[groupKey]!==undefined?choices[groupKey]:reveal)
  const [prevMeta,setPrevMeta]=useState({createdAt,hiddenByFilter})
  let currentOpen=open
  if(createdAt!==prevMeta.createdAt || hiddenByFilter!==prevMeta.hiddenByFilter){
    const restored=prevMeta.hiddenByFilter&&!hiddenByFilter
    setPrevMeta({createdAt,hiddenByFilter})
    if(createdAt>prevMeta.createdAt || (restored&&reveal)){
      currentOpen=true
      if(!open)setOpen(true)
    }
  }
  const updateOpen=useCallback((next:boolean)=>{
    setOpen(next)
    if(groupKey && onDisclosureChange)onDisclosureChange(groupKey,next)
  },[groupKey,onDisclosureChange])
  useEffect(()=>{if(focused)updateOpen(true)},[focused,updateOpen])
  useEffect(()=>{if(command)updateOpen(command.open)},[command,updateOpen])
  useEffect(()=>{
    if(!groupKey || !onDisclosureChange)return
    onDisclosureChange(groupKey,currentOpen)
    return ()=>onDisclosureChange(groupKey,null)
  },[groupKey,onDisclosureChange,currentOpen])
  return [currentOpen,(next:boolean)=>{if(groupKey&&choices)choices[groupKey]=next;updateOpen(next)}] as const
}
/** One post batch ("Save all"): counts only. "Saved" is what the browser or the chosen folder confirmed; a batch with nothing left is
 * finished, which is not the same as every file saved. No bytes, speed or ETA is aggregated across files. */
const BatchSummary=memo(function BatchSummary({batch:b,pending,busy,onCancel,focused,full,overview,initial,retryPending,onRetry,canRetry,jobs,onDisclosureChange,selectionControl,selected=false,choices,actions,filtered,hiddenByFilter,children}:{choices?:Record<string,boolean>;selectionControl?:React.ReactNode;selected?:boolean;batch:DownloadBatch;jobs:any[];pending:boolean;busy:boolean;onCancel:(e:React.MouseEvent<HTMLButtonElement>)=>void;focused:boolean;full:boolean;overview:boolean;initial:boolean;retryPending:boolean;onRetry:()=>void;canRetry:boolean;onDisclosureChange?:(key:string,open:boolean|null)=>void;actions?:React.ReactNode;filtered?:boolean;hiddenByFilter?:boolean;children:React.ReactNode}) {
  const {t,locale}=useI18n()
  const author=getEnv().FB.authorLabel(b.site,b.author)
  const nameId=useId(),[open,setOpen]=useGroupDisclosure(b.remaining,b.createdAt,focused,initial,'batch:'+b.id,onDisclosureChange,choices,undefined,hiddenByFilter)
  const outcome=b.saved===b.count && !b.partial?t('downloads.batch.allSaved',{count:b.count}):t('downloads.batch.saved',{saved:b.saved,count:b.count})
  const parts=[b.failed&&['failed',b.failed,"text-danger"],b.cancelled&&['cancelled',b.cancelled,""],b.skipped&&['skipped',b.skipped,""],b.remaining&&['remaining',b.remaining,""]].filter(Boolean) as [string,number,string][]
  const siteKey='downloads.batch.site.'+b.site,siteName=t(siteKey)
  const title=t('downloads.batch.title',{site:siteName===siteKey?getEnv().FB.siteLabel(b.site):siteName})
  const cancelLabel=`${t(pending?'downloads.batch.cancelling':'downloads.batch.cancel')}: ${title}`
  // Cancel remaining: offered while something of the batch is unfinished. It is only "busy" while its own request is pending (focusable, aria-disabled, like Retry), and
  // stays available afterwards so that a partly failed cancellation can be repeated, also from a reopened manager. "Cancelling" is said only while work that the
  // accepted cancellation covers is unfinished (b.cancelling); a file the user retried afterwards is not that.
  // When the button goes away while it has focus (the batch settled), focus moves to the summary instead of being lost.
  const summary=useRef<HTMLDivElement>(null)
  const cancelRef=useCallback((el:HTMLButtonElement|null)=>{
    const a=document.activeElement as HTMLElement|null
    if(!el && a?.getAttribute?.('data-slot')==='batch-cancel')(summary.current?.contains(a)?summary.current:a.closest('section'))?.focus()
  },[])
  const retryRef=useCallback((el:HTMLButtonElement|null)=>{
    if(!el && document.activeElement?.getAttribute('data-slot')==='batch-retry' && summary.current?.contains(document.activeElement))summary.current.focus()
  },[])
  return <li data-slot="batch-group" data-batch={b.id} className={cn("ml-list-post",selectionControl&&"ml-download-selectable")} data-selected={selected?"true":undefined} data-filtered={filtered||undefined} aria-hidden={filtered||undefined}>
    <Collapsible open={open} onOpenChange={setOpen}>
    <div ref={summary} tabIndex={-1} data-slot="batch-summary" data-batch={b.id} data-open={open?"":undefined} className="relative flex items-center gap-1 rounded-lg pr-1 text-xs leading-4 outline-none hover:bg-accent/35">
    {selectionControl?<span className="relative z-10 flex shrink-0 items-center pr-1.5">{selectionControl}</span>:null}
    <CollapsibleTrigger data-slot="batch-toggle" aria-labelledby={`${nameId}-action ${nameId}-summary${b.createdAt>0?` ${nameId}-time`:""}`} className={cn("flex min-w-0 flex-1 items-center border-0 bg-transparent p-0 text-left before:absolute before:inset-0 before:content-[''] focus-visible:-outline-offset-2",full?"gap-3.5":overview?"gap-3":"gap-2")}>
    <span id={`${nameId}-action`} className="sr-only">{t(open?'downloads.batch.hideFiles':'downloads.batch.showFiles')}{': '}</span>
    <ThumbnailStack jobs={jobs} count={b.count} limit={2} className="ml-list-post-stack" fallback={<Images data-slot="stack-fallback" className="size-4 shrink-0 text-ring"/>}/>
    <span className="min-w-0 flex-1 space-y-1">
    <span id={`${nameId}-summary`} role="status" className={cn("block tabular-nums",!full&&"text-xs leading-4")}>
      <span className="font-semibold break-words">{title}</span>{author?(full?<span data-slot="meta-author" className="ml-1.5 inline-flex max-w-[11rem] truncate align-baseline">{author}</span>:<span className="font-normal text-(--pq-meta)">{' · '}{author}</span>):null}
      {' · '}{full?outcome:<span className="font-medium">{outcome}</span>}
      {parts.map(([key,n,tone])=><span key={key} className={tone||"text-muted-foreground"}>{' · '}{t('downloads.batch.'+key,{n})}</span>)}
      {b.cancelling && !pending?<span className="text-muted-foreground">{' · '}{t('downloads.batch.cancelling')}</span>:null}
      {b.partial?<span className="text-muted-foreground">{' · '}{t('downloads.batch.partial')}</span>:null}
    </span>
    {!full && b.createdAt>0?<span id={`${nameId}-time`} className="block font-normal tabular-nums text-[11.5px] leading-4 text-(--pq-meta)">{formatTime(b.createdAt,locale)}</span>:null}
    </span>
    </CollapsibleTrigger>
    {!open?<BatchMiniThumbs jobs={jobs}/>:null}
    {full && b.createdAt>0?<span id={`${nameId}-time`} className="mr-1 hidden shrink-0 text-xs font-normal text-muted-foreground tabular-nums sm:inline">{formatDateTime(b.createdAt,locale)}</span>:null}
    {canRetry?<Button ref={retryRef} type="button" variant="ghost" size="icon-sm" disabled={busy} data-slot="batch-retry" aria-label={t('downloads.retryBatch')} title={t('downloads.retryBatch')} className="relative z-1" onClick={onRetry}>
      {retryPending?<Loader2 className="animate-spin motion-reduce:animate-none"/>:<RotateCcw/>}
    </Button>:null}
    {b.remaining>0?<Button ref={cancelRef} type="button" variant="ghost" size="icon-sm" data-slot="batch-cancel" aria-disabled={busy} aria-label={cancelLabel} title={cancelLabel} className="relative z-1 aria-disabled:opacity-60" onClick={onCancel}>
      {pending?<Loader2 className="animate-spin motion-reduce:animate-none" aria-hidden="true"/>:<Ban aria-hidden="true"/>}
    </Button>:null}
    {actions}
    <ChevronDown data-slot="batch-chevron" className="pointer-events-none size-3.5 shrink-0 text-muted-foreground transition-transform motion-reduce:transition-none" aria-hidden="true"/>
    </div>
    <CollapsibleContent forceMount hidden={!open}><div data-slot="batch-tray" className="ml-post-child-tray"><ul data-slot="batch-jobs" className="ml-list-post-children">{children}</ul></div></CollapsibleContent>
    </Collapsible>
  </li>
})
function MoreHistory({shown,total,onMore}:{shown:number;total:number;onMore:()=>void}) {
  const {t}=useI18n()
  return <div className="flex flex-wrap items-center gap-3" data-slot="history-window">
    <p role="status" className="text-xs text-muted-foreground">{t('downloads.window',{shown,total})}</p>
    <Button type="button" variant="outline" size="sm" onClick={onMore}>{t('downloads.more')}</Button>
  </div>
}
/** One disclosure per site for all single and batch saves. Only a new request reopens/promotes it. */
const SiteGroup=memo(function SiteGroup({site,label,createdAt,activityAt=createdAt,count,remaining,failed,focused,full,quick,gallery=false,columns=4,initial,jobs,summaryJobs=jobs,onDisclosureChange,choices,command,actions,filtered,hiddenByFilter,filterKey,children}:{choices?:Record<string,boolean>;command?:{revision:number;open:boolean};actions?:React.ReactNode;site:string;label:string;createdAt:number;activityAt?:number;count:number;remaining:number;failed:number;focused:boolean;full:boolean;quick:boolean;gallery?:boolean;columns?:number;initial:boolean;jobs:DownloadJob[];summaryJobs?:DownloadJob[];onDisclosureChange?:(key:string,open:boolean|null)=>void;filtered?:boolean;hiddenByFilter?:boolean;filterKey?:string;children:React.ReactNode|((open:boolean)=>React.ReactNode)}) {
  const {t,locale,lang}=useI18n()
  const nameId=useId()
  const [open,setOpen]=useGroupDisclosure(remaining,activityAt,focused,initial,'site:'+site,onDisclosureChange,choices,command,hiddenByFilter)
  const visited=useRef(open)
  useEffect(()=>{if(open)visited.current=true},[open])
  // Defer below-the-fold Popup rows until the 150 ms open fade finishes (or immediately on scroll) so opening a large group never stalls.
  const [revealing,setRevealing]=useState(false)
  const [prevOpen,setPrevOpen]=useState(open)
  let isRevealing=revealing
  if(quick && open!==prevOpen){
    const becameOpen=open && !prevOpen
    setPrevOpen(open)
    if(becameOpen && count>5){
      isRevealing=true
      if(!revealing)setRevealing(true)
    }else if(!open && revealing){
      isRevealing=false
      setRevealing(false)
    }
  }
  useEffect(()=>{
    if(!isRevealing)return
    const finish=()=>setRevealing(false)
    const timer=setTimeout(finish,180)
    const scroller=typeof document!=='undefined'?document.getElementById('quickMain'):null
    scroller?.addEventListener('scroll',finish,{passive:true,once:true})
    return ()=>{clearTimeout(timer);scroller?.removeEventListener('scroll',finish)}
  },[isRevealing,open])
  const {size,measured,completed,latest}=useMemo(()=>{
    let volume=0, measured=0, completed=0, latest=createdAt
    for (const job of summaryJobs) {
      latest=Math.max(latest,job.createdAt || 0)
      if (job.state!=='complete') continue
      completed++
      if (job.total!==null && Number.isSafeInteger(job.total) && job.total>=0) { volume+=job.total; measured++ }
    }
    return {size:measured?bytes(volume,lang):'',measured,completed,latest}
  },[summaryJobs,createdAt,lang])
  const separator=full?<span className="me-2 text-muted-foreground" aria-hidden="true">·</span>:'\u00a0·\u00a0'
  const heading=<>
        <span data-slot="site-tile" aria-hidden="true" className={cn("ml-sub flex shrink-0 items-center justify-center rounded-lg",full?"size-6":"size-7")}><SiteMark site={site} className="size-4" monogramFallback={quick}/></span>
        <span data-slot="site-header-text" className={cn("flex min-w-0 flex-1 items-baseline",quick?"gap-x-1":full?"flex-wrap gap-x-2 gap-y-0.5":"flex-wrap gap-x-1")}>
          <span id={`${nameId}-summary`} role="status" className={cn("text-[13px] leading-[18px] tabular-nums wrap-anywhere",full?"inline-flex min-w-0 flex-wrap items-baseline gap-x-2":"block")}><span className="font-semibold" data-slot="site-title">{label}</span>
            {count>0?<span className="sr-only">{' · '}{t('downloads.site.files',{n:count})}</span>:null}
            {remaining>0?<span className="whitespace-nowrap text-muted-foreground">{separator}{t('downloads.batch.remaining',{n:remaining})}</span>:null}
            {failed>0?<span className="whitespace-nowrap text-danger">{separator}{t('downloads.batch.failed',{n:failed})}</span>:null}
          </span>
          {latest>0?<span id={`${nameId}-time`} className="whitespace-nowrap text-[11.5px] leading-4 font-normal text-muted-foreground tabular-nums">{separator}{full?formatDateTime(latest,locale):formatTime(latest,locale)}</span>:null}
          {size?<span id={`${nameId}-size`} data-slot="site-size" className="whitespace-nowrap text-[11.5px] font-normal text-muted-foreground tabular-nums">{separator}{measured<completed?t('stats.size.atLeast',{size}):size}</span>:null}
        </span>
  </>
  const rendered=typeof children==='function'?(quick||open||visited.current?children(open):null):children
  return <li data-slot="site-group" data-site={site} data-expanded={quick?open:undefined} data-revealing={isRevealing?"":undefined} className={cn("download-group",full?!gallery&&"ml-surface overflow-hidden":!quick&&"overflow-clip rounded-xl border")} data-filtered={filtered||undefined} aria-hidden={filtered||undefined}>
    <Collapsible open={open} onOpenChange={setOpen}>
      <div className={cn("relative",full&&"flex items-center gap-2 px-3.5 py-2",gallery&&"ml-surface")} data-slot="site-heading" data-open={open?"":undefined}>
      {full?<>{heading}{actions}</>:null}
      <CollapsibleTrigger aria-labelledby={`${nameId}-action ${nameId}-summary${latest>0?` ${nameId}-time`:""}${size?` ${nameId}-size`:""}`} data-slot="site-toggle"
        className={cn("group flex min-w-0 items-center gap-2.5 text-left text-sm leading-5 focus-visible:-outline-offset-2",full?"shrink-0 before:absolute before:inset-0 before:content-['']":"w-full hover:bg-accent/35")}>
        <span id={`${nameId}-action`} className="sr-only">{t(open?'downloads.batch.hideFiles':'downloads.batch.showFiles')}{': '}</span>
        {full?null:heading}
        {quick||full?<ThumbnailStack jobs={jobs} count={count} limit={3} expanded={open}/>:<>
          {open?<span data-slot="site-count" aria-hidden="true" className="ml-selected shrink-0 rounded-full px-2 py-0.5 text-[10px]">{count}</span>:<ThumbnailStack jobs={jobs} count={count} limit={3}/>}
        </>}
        <span aria-hidden="true" className={cn("flex shrink-0 items-center justify-center rounded-full text-muted-foreground group-hover:text-foreground",full?"size-7":"size-6")}><ChevronDown className="size-4 transition-transform group-data-[state=open]:rotate-180 motion-reduce:transition-none"/></span>
      </CollapsibleTrigger>
      {full?null:actions}
      </div>
      <CollapsibleContent forceMount hidden={!open}>{gallery?<div data-slot="site-gallery-body" className="ml-site-gallery-body"><ul data-slot="download-jobs" className="ml-gallery-grid" data-columns={columns}>{rendered}</ul></div>:<ul data-slot="site-jobs" className="ml-download-list-body">{rendered}</ul>}</CollapsibleContent>
    </Collapsible>
  </li>
})
const QuickRow=memo(function QuickRow({cached,filtered,entering,offFold}:{cached:React.ReactElement;filtered:true|undefined;entering:'true'|undefined;offFold:true|undefined}) {
  return cloneElement(cached as React.ReactElement<Record<string,unknown>>,{'data-filtered':filtered,'aria-hidden':filtered,'data-entering':entering,'data-off-fold':offFold?'':undefined})
})
type QuickGroupParts={singles:DownloadJob[];batches:any[]}
const QuickSiteBody=memo(function QuickSiteBody({parts,quickRows,matchingIds,firstBatchId,batches,pendingBatch,pendingAction,busy,focusId,sJobs,onCancel,onRetry,loaded,seen,dormant}:{parts:QuickGroupParts;quickRows:Map<string,React.ReactElement>;matchingIds:Set<string>|null;firstBatchId?:string;batches:Map<string,DownloadBatch>;pendingBatch:string;pendingAction:string;busy:boolean;focusId:string;sJobs:DownloadJob[];onCancel:(e:React.MouseEvent<HTMLButtonElement>,b:DownloadBatch)=>void;onRetry:(id:string)=>void;loaded:boolean;seen:Map<string,boolean>;dormant:boolean}) {
  void dormant
  let visibleCount=0
  const renderQuick=(job:DownloadJob)=>{
    const cached=quickRows.get(job.id)
    if(!cached)return null
    const filtered=matchingIds&&!matchingIds.has(job.id)||undefined
    const offFold=!filtered && ++visibleCount>5 ? true : undefined
    const entering=loaded&&!seen.has(job.id)?'true':undefined
    return <QuickRow key={job.id} cached={cached} filtered={filtered} entering={entering} offFold={offFold}/>
  }
  return <>{parts.singles.map(renderQuick)}{parts.batches.map(entry=>{
    const b=entry.batch as DownloadBatch
    const matching=matchingIds?entry.jobs.filter((job:DownloadJob)=>matchingIds.has(job.id)):entry.jobs
    const focused=!!focusId && entry.jobs.some((j:DownloadJob)=>(j.op||j.id)===focusId)
    const canRetry=sJobs.some(j=>j.batch===b.id && jobActions(j).includes('retry'))
    return <BatchSummary key={entry.id} batch={b} pending={pendingBatch===b.id} busy={busy} onCancel={e=>onCancel(e,b)} focused={focused} full={false} overview={false} initial={entry.id===firstBatchId} canRetry={canRetry} retryPending={pendingBatch===b.id && pendingAction==='retryBatch'} onRetry={()=>onRetry(b.id)} jobs={matching} filtered={!!matchingIds&&!batches.has(b.id)} hiddenByFilter={!!matchingIds&&!batches.has(b.id)}>{entry.jobs.map(renderQuick)}</BatchSummary>
  })}</>
},(prev,next)=>next.dormant&&prev.dormant&&prev.parts===next.parts&&prev.quickRows===next.quickRows&&prev.pendingBatch===next.pendingBatch&&prev.pendingAction===next.pendingAction&&prev.busy===next.busy&&prev.focusId===next.focusId)
/** A job's error as a localized title/explanation (and, for a failed job on the full page, the next step), with the raw code kept on a small line.
 * A queued job that the manager retries itself (RATE_LIMIT) is not styled as a failure. */
const EMPTY_RECORDS:any[]=[]
const EMPTY_UNREAD:string[]=[]
type DraftMatch=(id:string,op:string|undefined,source:string|undefined)=>boolean
const Body=memo(function Body({controller,feedback,records=EMPTY_RECORDS,unreadIds=EMPTY_UNREAD,focusId='',full=false,overview=false,compactRecent=false,visible=true,headerActions,headerCount,onOpenOperation,hasDraft}:{overview?:boolean;compactRecent?:boolean;controller:ReturnType<typeof createDownloads>;feedback?:FeedbackController;records?:any[];unreadIds?:string[];focusId?:string;full?:boolean;visible?:boolean;headerActions?:HTMLDivElement|null;headerCount?:HTMLDivElement|null;onOpenOperation?:(id:string)=>void | Promise<boolean>;hasDraft?:DraftMatch}) {
  const [mediaTool,setMediaTool]=useState<{tool:MediaTool;file:ToolFile;opener:HTMLButtonElement|null}|null>(null)
  const s=useStore(controller.view??controller.store),{t,lang,locale,plural}=useI18n()
  // Whether each row showed its Saved accent at this list's previous render: only a row seen without it that shows it now pops.
  // The full manager's row shows it from the operation record, the other rows from the job, so each is judged by its own condition.
  const seen=useRef(new Map<string,boolean>())
  // Track the complete list: filtering, collapsed groups and Load more do not make existing rows arrive or finish again.
  const loaded=useRef(false)
  const [retrying,setRetrying]=useState(false)
  const [grouping,setGrouping]=useState('site'),[view,setView]=useState('list'),[bulkCopy,setBulkCopy]=useState('')
  const [stageKey,setStageKey]=useState(0)
  const [groupCommand,setGroupCommand]=useState<{revision:number;open:boolean}>(),[columns,setColumns]=useState(4)
  const [albumIndex,setAlbumIndex]=useState<Record<string,number>>({})
  const gallery=full&&view==='gallery'
  const notify=useActionNotification()
  const [folderError,setFolderError]=useState('')
  const [knownDimensions,setKnownDimensions]=useState<Record<string,string>>({})
  const rememberDimensions=useCallback((id:string,op:string,width:number,height:number)=>{
    const key=JSON.stringify([id,op]),value=`${width}×${height}`
    setKnownDimensions(before=>before[key]===value?before:{...before,[key]:value})
  },[])
  const filtersRef=useRef<HTMLDivElement>(null)
  useLayoutEffect(()=>{
    const filters=filtersRef.current,section=filters?.closest('section')
    if(!filters || !section)return
    const measure=(height:number)=>section.style.setProperty('--download-filter-height',height+'px')
    const observer=typeof ResizeObserver==='function'?new ResizeObserver(([entry])=>measure(entry.borderBoxSize?.[0]?.blockSize??filters.getBoundingClientRect().height)):null
    measure(filters.getBoundingClientRect().height)
    observer?.observe(filters)
    return ()=>{observer?.disconnect();section.style.removeProperty('--download-filter-height')}
  },[full])
  const env=getEnv(),doc=env.window?.document
  const [recentPreferencePending,setRecentPreferencePending]=useState(false)
  const [recentPreferenceFailed,setRecentPreferenceFailed]=useState(false)
  const storage=env.chrome.storage
  useEffect(()=>{
    if(!overview||!recentPreferenceFailed)return
    return watchStorage(env.chrome,(changes:Record<string,unknown>,area:string)=>{
      if(area==='local'&&Object.hasOwn(changes,COMPACT_RECENT_KEY))setRecentPreferenceFailed(false)
    })
  },[env.chrome,overview,recentPreferenceFailed])
  const saveRecentPreference=async(compact:boolean)=>{
    setRecentPreferencePending(true)
    setRecentPreferenceFailed(false)
    try{
      await storage.local.set({[COMPACT_RECENT_KEY]:compact})
    }catch{setRecentPreferenceFailed(true)}
    finally{setRecentPreferencePending(false)}
  }
  const filtering=s.filters.status!=='all' || !!s.filters.q.trim() || (s.filters.media || 'all')!=='all'
  const filterKey=`${s.filters.status}\n${s.filters.q}\n${s.filters.media || 'all'}`
  const [expandedWindow,setExpandedWindow]=useState<{filter:string;limit:number}|null>(null)
  if(expandedWindow && expandedWindow.filter!==filterKey)setExpandedWindow(null)
  const allJobs=useMemo(()=>{
    const jobs=s.jobs.slice()
    // Keep old notification deep links inspectable even after their byte-queue record was removed.
    const focused=records.find(r=>r.id===focusId)
    if(focused && !s.removingIds?.includes(focused.id) && !s.dismissedIds?.includes(focused.id) && !s.jobs.some(j=>(j.op || j.id)===focusId))jobs.push({id:focused.id,op:focused.id,managed:false,filename:focused.filename || '',state:focused.state==='interrupted'?'failed':focused.state,received:0,total:null,speed:0,error:'',createdAt:focused.createdAt,site:focused.site || focused.sourceHost || '',author:focused.author})
    return jobs
  },[s.jobs,records,focusId,s.removingIds,s.dismissedIds])
  const recordIndex=useMemo(()=>recordsById(records),[records])
  const shownNow=useMemo(()=>{
    const shown=new Map<string,boolean>()
    for(const j of allJobs){const record=recordIndex.get(j.op || j.id);shown.set(j.id,record && feedback && full?record.state==='complete':j.state==='complete')}
    return shown
    // Filters and progress-clock ticks do not change this snapshot of the complete underlying list.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  },[s.jobs,records,full,feedback,focusId,s.removingIds,s.dismissedIds])
  useEffect(()=>{seen.current=shownNow;loaded.current=s.status==='ready'})
  const matches=useMemo(()=>matchingJobs(allJobs,recordIndex,s.filters),[allJobs,recordIndex,s.filters])
  const large=matches.length>LARGE_HISTORY,increment=LARGE_HISTORY
  const historyLimit=expandedWindow?.filter===filterKey?expandedWindow.limit:increment
  const moreHistory=useCallback(()=>setExpandedWindow({filter:filterKey,limit:historyLimit+increment}),[filterKey,historyLimit,increment])
  const windowed=useMemo(()=>overview?matches:historyWindow(matches,historyLimit,focusId),[overview,matches,historyLimit,focusId])
  // Retry stays busy until the read it requested has finished (load() also waits behind an automatic refresh in flight). It stays
  // focusable while busy (aria-disabled), and the alert holding it stays mounted until that result even if an older automatic read
  // succeeds meanwhile (then it says "Loading", not the old failure). A failed retry keeps focus on it; a successful one removes it,
  // so focus moves to the list.
  const retry=async(e:React.MouseEvent<HTMLButtonElement>)=>{
    if(retrying)return
    const list=e.currentTarget.closest('section')
    setRetrying(true)
    try{await controller.load()}finally{setRetrying(false)}
    if(controller.store.getState().status==='ready')list?.focus()
  }
  // A batch summary is shown while something of it is unfinished or one of its rows is still listed; rows keep their own actions.
  // Cancel remaining stays a button while its request is pending; a finished batch has none. After it was accepted the focus returns to the list instead of being lost.
  const cancelBatch=async(e:React.MouseEvent<HTMLButtonElement>,b:DownloadBatch)=>{
    if(s.busy || s.pendingBatch)return
    const list=e.currentTarget.closest('section')
    await controller.command('cancelBatch',b.id)
    if(list && (!document.activeElement || document.activeElement===document.body || !list.contains(document.activeElement)))list.focus()
  }
  const batches=useMemo(()=>{
    const memberBatches=new Set(windowed.map(j=>j.batch))
    return new Map<string,DownloadBatch>(s.batches.filter(b=>(!filtering&&b.remaining>0)||memberBatches.has(b.id)).map(b=>[b.id,b]))
  },[s.batches,filtering,windowed])
  const grouped=useMemo(()=>groupDownloads(windowed,[...batches.values()]),[windowed,batches])
  // Keep the bounded popup list mounted while filtering so clearing a filter doesn't rebuild every row.
  const quick=!full&&!overview
  const quickGroups=useMemo(()=>quick&&allJobs.length<=LARGE_HISTORY?groupDownloads(allJobs,s.batches):null,[quick,allJobs,s.batches])
  const quickParts=useMemo(()=>quickGroups?new Map<string,QuickGroupParts>(quickGroups.map(group=>[
    group.site,
    {singles:group.entries.filter(e=>!e.batch).flatMap(e=>e.jobs),batches:group.entries.filter(e=>!!e.batch)},
  ])):null,[quickGroups])
  const quickMatches=useMemo(()=>quickGroups&&filtering?new Map(grouped.map(group=>[group.site,group])):null,[quickGroups,filtering,grouped])
  const quickOrder=useMemo(()=>{
    if(!quickGroups||!quickMatches?.size)return quickGroups
    const bySite=new Map(quickGroups.map(group=>[group.site,group]))
    let index=0
    return quickGroups.map(group=>quickMatches.has(group.site)?bySite.get(grouped[index++].site)??group:group)
  },[quickGroups,quickMatches,grouped])
  const quickNoMatch=quickMatches?.size===0||undefined
  const quickJobMatches=useMemo(()=>quickMatches?.size?new Set(windowed.map(job=>job.id)):null,[quickMatches,windowed])
  const recent=overview&&compactRecent?grouped.flatMap(group=>group.entries)
    .sort((a,b)=>Number(b.remaining>0)-Number(a.remaining>0)||b.createdAt-a.createdAt||a.id.localeCompare(b.id))
    .slice(0,5):null
  const jobs=recent?recent.flatMap(entry=>entry.jobs):windowed
  const groups=recent?groupDownloads(jobs,recent.flatMap(entry=>entry.batch?[entry.batch]:[])):grouped
  const commonFolders=useMemo(()=>full?new Map(groups.flatMap(group=>{
    const saved=group.jobs.filter(j=>j.state==='complete'&&!j.archived)
    const first=saved.find(j=>folderLocation(j)==='browser')
    return first&&saved.every(j=>j.location==='browser')?[[group.site,first] as const]:[]
  })):new Map<string,DownloadJob>(),[full,groups])
  const newestSite=groups[0]?.site
  const recentSiteJobs=recent?new Map(grouped.map(group=>[group.site,group.jobs])):null
  if(overview)groups.sort((a,b)=>Number(b.remaining>0)-Number(a.remaining>0))
  const siteLabel=(site:string)=>{
    if(site==='unknown-site')return t('row.siteUnknown')
    if(site==='x')return 'x.com'
    const key='statistics.site.'+site,label=t(key)
    return label===key?site:label
  }
  const hasFocus=(list:typeof s.jobs)=>!!focusId && list.some(j=>(j.op || j.id)===focusId)
  const timelineEntries=full?groups.flatMap(g=>g.entries).sort((a,b)=>b.createdAt-a.createdAt||a.id.localeCompare(b.id)):[]
  const listedJobs=full?(grouping==='timeline'?timelineEntries:groups.flatMap(g=>[...g.entries.filter(e=>!e.batch),...g.entries.filter(e=>e.batch)])).flatMap(e=>e.jobs):[]
  const albumMembers=new Map<string,DownloadJob[]>()
  if(full)for(const job of listedJobs){
    if(!job.batch||!batches.has(job.batch))continue
    const members=albumMembers.get(job.batch)
    if(members)members.push(job)
    else albumMembers.set(job.batch,[job])
  }
  const galleryJobs=gallery?listedJobs.filter(j=>!j.batch||!albumMembers.has(j.batch)||albumMembers.get(j.batch)?.[0]===j).map(j=>{
    const members=j.batch?albumMembers.get(j.batch):undefined
    return members?.length?members[(albumIndex[j.batch!]||0)%members.length]:j
  }):[]
  const canSelect=full && !overview
  const [selecting,setSelecting]=useState(false)
  const [rawSelection,setRawSelection]=useState<DownloadSelectionState>(EMPTY_SELECTION)
  const [selectionBusy,setSelectionBusy]=useState<''|'copy'|'remove'|'draft'>('')
  const [confirmRemove,setConfirmRemove]=useState(false)
  const [selectionNotice,setSelectionNotice]=useState<{tone:'muted'|'danger';text:string;draftId?:string}|null>(null)
  const selectionRevision=useRef(0)
  const groupOpen=useRef<Record<string,boolean>>({})
  const visibleInGallery=(job:DownloadJob)=>grouping!=='site'||groupOpen.current['site:'+downloadSite(job.site)]!==false
  const gallerySelectionCards=gallery&&selecting?galleryJobs.filter(visibleInGallery).map(j=>(albumMembers.get(j.batch||'')||[j]).map(member=>member.id)):[]
  const [disclosureRevision,refreshSelection]=useState(0)
  const selectingRef=useRef(selecting)
  selectingRef.current=selecting
  const overviewChoices=useRef<Record<string,boolean>>({})
  const selectModeBtnRef=useRef<HTMLButtonElement>(null)
  const removeBtnRef=useRef<HTMLButtonElement>(null)
  const mountedRef=useRef(true)
  useEffect(()=>{mountedRef.current=true;return ()=>{mountedRef.current=false}},[])
  const handleDisclosureChange=useCallback((key:string,next:boolean|null)=>{
    const groups=groupOpen.current
    if(next===null){
      if(!Object.hasOwn(groups,key))return
      delete groups[key]
    }else{
      if(groups[key]===next)return
      groups[key]=next
    }
    if(full||selectingRef.current)refreshSelection(revision=>revision+1)
  },[full])
  const [selectionFilterKey,setSelectionFilterKey]=useState(filterKey)
  const validJobIds=useMemo(()=>new Set(allJobs.map((j:any)=>String(j.id))),[allJobs])
  const selection=useMemo(
    ()=>!canSelect || selectionFilterKey!==filterKey?EMPTY_SELECTION:reconcileSelection(rawSelection,validJobIds),
    [canSelect,selectionFilterKey,filterKey,rawSelection,validJobIds]
  )
  useEffect(()=>{
    if(selectionFilterKey!==filterKey){
      selectionRevision.current++
      setSelectionFilterKey(filterKey)
      setRawSelection(EMPTY_SELECTION)
      setConfirmRemove(false)
      setSelectionNotice(null)
      return
    }
    if(selection!==rawSelection){
      setRawSelection(selection)
      setConfirmRemove(false)
    }
  },[selectionFilterKey,filterKey,selection,rawSelection])
  const displayedIds=useMemo(
    ()=>canSelect && selecting && !gallery?displayedDownloadIds({jobs,batches:[...batches.values()],grouping,gallery,focusId,groupOpen:groupOpen.current}):[],
    [canSelect,selecting,jobs,batches,grouping,gallery,focusId,disclosureRevision]
  )
  const orderedSelectedUniverse=useMemo(()=>{
    if(!canSelect || !selection.ids.size)return []
    const seenIds=new Set<string>(),ordered:any[]=[]
    for(const list of [listedJobs,matches,allJobs]){
      for(const j of list)if(j?.id && !seenIds.has(j.id)){seenIds.add(j.id);ordered.push(j)}
    }
    return ordered
  },[canSelect,selection.ids.size,listedJobs,matches,allJobs])
  const {removableIds,retainedIds}=useMemo(
    ()=>canSelect?partitionSelectedForRemoval(orderedSelectedUniverse,selection.ids):{removableIds:[],retainedIds:[]},
    [canSelect,orderedSelectedUniverse,selection.ids]
  )
  const allMatchingSelected=matches.length>0 && matches.every((j:any)=>selection.ids.has(j.id))
  useEffect(()=>{
    if(!(canSelect && visible && selecting && doc))return
    let blocked=false
    const onCapture=(e:KeyboardEvent)=>{
      if(e.key==='Escape')blocked=isSelectionEscapeBlocked(e.target,doc)
    }
    const onBubble=(e:KeyboardEvent)=>{
      const wasBlocked=blocked;blocked=false
      if(e.key!=='Escape' || e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || e.isComposing || e.keyCode===229)return
      if(wasBlocked || isSelectionEscapeBlocked(e.target,doc))return
      e.preventDefault()
      selectionRevision.current++
      setConfirmRemove(false)
      setSelectionNotice(null)
      if(selection.ids.size>0 || selection.anchorId){
        setRawSelection(EMPTY_SELECTION)
      }else{
        const activeEl=doc.activeElement as HTMLElement|null
        const insideSelectionUi=Boolean(activeEl?.closest?.('[data-slot="download-selection-bar"],[data-slot="download-select-item"]'))
        if(insideSelectionUi)selectModeBtnRef.current?.focus()
        setSelecting(false)
      }
    }
    doc.addEventListener('keydown',onCapture,true)
    doc.addEventListener('keydown',onBubble)
    return ()=>{
      doc.removeEventListener('keydown',onCapture,true)
      doc.removeEventListener('keydown',onBubble)
    }
  },[canSelect,visible,selecting,doc,selection.ids.size,selection.anchorId])
  const toggleSelectMode=()=>{
    if(selectionBusy)return
    setConfirmRemove(false)
    setSelectionNotice(null)
    if(selecting){
      setRawSelection(EMPTY_SELECTION)
      setSelecting(false)
    }else{
      setSelecting(true)
    }
  }
  const handleSelectItem=(jobId:string,shiftKey:boolean,checked?:boolean)=>{
    if(selectionBusy)return
    setConfirmRemove(false)
    setSelectionNotice(null)
    setRawSelection(prev=>{
      const current=reconcileSelection(prev,validJobIds)
      return gallery?toggleSelectionCard(current,jobId,gallerySelectionCards,shiftKey,checked):toggleSelectionItem(current,jobId,displayedIds,shiftKey,checked)
    })
  }
  const handleSelectAll=()=>{
    if(selectionBusy || !matches.length)return
    setConfirmRemove(false)
    setSelectionNotice(null)
    setRawSelection(selectAllMatching(matches))
  }
  const handleClearSelection=()=>{
    if(selectionBusy)return
    setConfirmRemove(false)
    setSelectionNotice(null)
    setRawSelection(EMPTY_SELECTION)
  }
  const handleCopySelected=async()=>{
    if(selectionBusy || !selection.ids.size)return
    setConfirmRemove(false)
    const {sourceOps:ops,missingCount}=selectedSourceOperations(orderedSelectedUniverse,selection.ids,recordIndex,env.FB.safePostUrl)
    if(!ops.length){
      notify(t('downloads.selection.copyNone'),'error')
      return
    }
    setSelectionBusy('copy')
    setSelectionNotice(null)
    let skipped=missingCount
    const urls=new Set<string>()
    try{
      for(let i=0;i<ops.length;i+=6){
        const batch=await Promise.allSettled(ops.slice(i,i+6).map(op=>sourceLink(op,env)))
        for(const result of batch)if(result.status==='fulfilled' && result.value)urls.add(result.value);else skipped++
      }
      if(!urls.size)throw Error('SOURCE_UNAVAILABLE')
      await copyText([...urls].join('\n'),env.navigator)
      if(mountedRef.current)notify(t(skipped?'downloads.copyVisible.partial':'downloads.copyVisible.ok',{n:urls.size}))
    }catch{
      if(mountedRef.current)notify(t('downloads.copyVisible.error'),'error')
    }finally{
      if(mountedRef.current)setSelectionBusy('')
    }
  }
  const handleDraftSelected=async()=>{
    if(selectionBusy || !selection.ids.size || selection.ids.size>10)return
    setConfirmRemove(false)
    await openDraftFromJobs(orderedSelectedUniverse.filter(j=>selection.ids.has(j.id)),selection.ids.size,true)
  }
  const openDraftFromJobs=async(targets:DownloadJob[],expected:number,selectionAction=false)=>{
    setSelectionNotice(null)
    setSelectionBusy('draft')
    try{
      if(targets.length!==expected)throw Error('POST_CHANGED')
      const {draftFromSaves}=await import('@/core/posts.js')
      await draftFromSaves(env.chrome,targets)
      if(mountedRef.current && selectionAction)notify(t('downloads.selection.draftReady'))
    }catch(error){
      const e=error as Error & {failedIds?:string[];draftId?:string}
      const names=targets.filter(j=>e.failedIds?.includes(j.id)).map(j=>j.filename || j.id).join(', ')
      const known=e.message==='POST_FAILED'&&e.draftId || ['POST_LIMIT','POST_BUSY','POST_INTERRUPTED','POST_ORIGINAL_UNVERIFIED'].includes(e.message)
      const detail=e.message==='POST_EDITOR_UNAVAILABLE'?t('downloads.selection.draftOpenFailed'):e.message==='DIRECTORY_ACCESS_REQUIRED'?t('saving.directoryAccess'):e.message==='STORAGE_QUOTA'?t('failure.storageQuota.title')+'. '+t('failure.storageQuota.next'):t(known?'posting.error.'+e.message:'downloads.selection.draftFailed')
      if(mountedRef.current)setSelectionNotice({tone:'danger',text:(names?detail+' '+names:detail)+(e.draftId&&e.message!=='POST_FAILED'?' '+t('downloads.selection.draftRetained'):''),draftId:e.draftId})
    }finally{if(mountedRef.current)setSelectionBusy('')}
  }
  const removeHistoryRecords=async(ids:string[])=>{
    const result=await controller.command('removeMany',ids)
    if(!result || typeof result==='boolean')return {failedIds:ids,removedCount:0}
    if(result.removedCount && feedback)await feedback.start().catch(()=>{})
    return result
  }
  const handleRemoveSelected=async()=>{
    if(selectionBusy || s.busy || !removableIds.length)return
    if(!confirmRemove){
      setConfirmRemove(true)
      setSelectionNotice(null)
      return
    }
    const activeBefore=doc?.activeElement
    const hadBarFocus=Boolean(activeBefore && (activeBefore as HTMLElement).closest?.('[data-slot="download-selection-bar"]'))
    setConfirmRemove(false)
    setSelectionBusy('remove')
    setSelectionNotice(null)
    const targets=removableIds.slice()
    const preservedIneligible=retainedIds.slice()
    const revision=selectionRevision.current
    try{
      const {failedIds,removedCount}=await removeHistoryRecords(targets)
      if(!mountedRef.current)return
      const remainingSelected=new Set<string>([...preservedIneligible,...failedIds])
      if(revision===selectionRevision.current)setRawSelection(prev=>({
        ids:remainingSelected,
        anchorId:prev.anchorId && remainingSelected.has(prev.anchorId)?prev.anchorId:null,
      }))
      if(failedIds.length>0 && removedCount===0){
        setSelectionNotice({tone:'danger',text:t('downloads.selection.removedError',{kept:remainingSelected.size})})
      }else if(failedIds.length>0){
        setSelectionNotice({tone:'danger',text:t('downloads.selection.removedPartial',{removed:removedCount,kept:remainingSelected.size})})
      }else if(preservedIneligible.length>0){
        setSelectionNotice({tone:'muted',text:t('downloads.selection.removedSkipped',{removed:removedCount,kept:preservedIneligible.length})})
      }else{
        notify(t('downloads.selection.removedOk',{removed:removedCount}))
      }
    }finally{
      if(mountedRef.current){
        setSelectionBusy('')
        if(hadBarFocus && (!doc?.activeElement || doc.activeElement===doc.body || (doc.activeElement as HTMLButtonElement).disabled)){
          selectModeBtnRef.current?.focus()
        }
      }
    }
  }
  const finished=useMemo(()=>s.jobs.some((j:DownloadJob)=>TERMINAL.includes(j.state)&&j.error!=='EXPORT_UNCERTAIN'),[s.jobs])
  const queuePauseRef=useRef<HTMLButtonElement>(null)
  const clearingFinished=useRef(false)
  const retryable=useMemo(()=>full?s.jobs.filter(j=>jobActions(j).includes('retry')).length:0,[full,s.jobs])
  const pauseLabel=t(s.paused?'downloads.resume':'downloads.pause')
  // A row action: an icon button whose accessible name is also its tooltip.
  const rowAction=(label:string,command:Parameters<typeof controller.command>[0],id:string,icon:React.ReactNode)=><Button key={command} variant="outline" size="icon-sm" data-slot={`job-${command}`} className={full?"rounded-full":"size-7 rounded-full"} disabled={s.busy} aria-label={label} title={label} onClick={async(e)=>{
    const button=e.currentTarget,list=button.closest('section'),focused=document.activeElement===button
    await controller.command(command,id)
    if(focused && (document.activeElement===button || document.activeElement===document.body)) {if(button.isConnected)button.focus();else list?.focus()}
  }}>{icon}</Button>
  const queueControls=<>
    <Button ref={queuePauseRef} variant="outline" size={full?'sm':overview?'icon-sm':'icon'} data-slot="queue-pause" data-paused={full && s.paused ? "true" : undefined} className={full?"min-h-8 max-w-full text-left whitespace-normal":cn(overview?"size-8":"size-7","rounded-full border-(--pq-btn-line) bg-(--pq-btn)")} disabled={s.busy} aria-label={pauseLabel} title={pauseLabel} onClick={()=>void controller.command('pause',undefined)}>
      {s.paused?<Play/>:<Pause/>}{full?pauseLabel:null}
    </Button>
    {full && retryable>0?<Button variant="outline" size="sm" className="min-h-8 max-w-full text-left whitespace-normal text-danger border-danger/30" data-slot="retry-all" disabled={s.busy} onClick={()=>void controller.command('retryFailed',undefined)}><RotateCcw/>{t('downloads.retryAll',{n:retryable})}</Button>:null}
    <Popover>
      <PopoverTrigger asChild><Button variant="outline" size={full?'sm':overview?'icon-sm':'icon'} data-slot="queue-clear-finished" className={full?"min-h-8":cn(overview?"size-8":"size-7","rounded-full border-(--pq-btn-line) bg-(--pq-btn)")} disabled={s.busy || !finished} aria-label={t('downloads.clearFinished')} title={t('downloads.clearFinished')}><Trash2/>{full?t('statistics.clearShort'):null}</Button></PopoverTrigger>
      <PopoverContent align="end" collisionPadding={12} aria-label={t('downloads.clearFinished')} onCloseAutoFocus={event=>{
        if(!clearingFinished.current)return
        clearingFinished.current=false
        event.preventDefault()
      }}>
        <p className="wrap-anywhere text-xs leading-5">{t('downloads.clearFinished')}</p>
        <div className="mt-3 flex flex-wrap justify-end gap-2">
          <PopoverPrimitive.Close asChild><Button type="button" variant="outline" size="sm">{t('data.cancel')}</Button></PopoverPrimitive.Close>
          <PopoverPrimitive.Close asChild><Button type="button" variant="destructive" size="sm" data-slot="queue-clear-confirm" disabled={s.busy || !finished} onClick={async()=>{
            clearingFinished.current=true
            const doc=queuePauseRef.current?.ownerDocument
            await controller.command('clearFinished',undefined)
            if(doc?.activeElement===doc?.body)queuePauseRef.current?.focus()
          }}>{t('statistics.clearShort')}</Button></PopoverPrimitive.Close>
        </div>
      </PopoverContent>
    </Popover>
  </>
  const copySource=async(op:string)=>{
    try { await copySourceLink(op,env);notify(t('downloads.sourceCopied')) }
    catch { notify(t('downloads.copyFailed'),'error') }
  }
  const renderRow=(j:any)=>{
    const active=!TERMINAL.includes(j.state)
    // A file whose clear is pending (cleared rows leave the list at once; the mark only lets CSS ease them out, nothing waits for it).
    const removing=!!s.removingIds?.includes(j.id),entering=loaded.current && !seen.current.has(j.id)
    // The popup keeps a failed file on its status line: the received size is written there instead of a third line.
    const compactFailed=!full && j.state==='failed'
    const found=recordIndex.get(j.op || j.id)
    // D1: a job in the byte queue has its source; an operation record still at an earlier stage is shown as saving, with the job's (intended) name.
    const queued=active && j.managed!==false && found && ['resolving','converting'].includes(found.state)
    const record=found ? {...found,author:found.author || j.author,...(queued?{state:'saving'}:{}),...(active && !found.filename && j.filename?{filename:j.filename}:{})} : null
    const pop=shownNow.get(j.id)===true && seen.current.get(j.id)===false
    const author=env.FB.authorLabel(record?.site||j.site,record?.author||j.author)
    const post=env.FB.safePostUrl(record?.postUrl || j.postUrl)
    const batch=gallery && j.batch?batches.get(j.batch):undefined
    const position=batch && batch.count>1 && Number.isSafeInteger(j.batchIndex) && j.batchIndex>=0 && j.batchIndex<batch.count?j.batchIndex+1:0
    const album=batch?albumMembers.get(batch.id)||[]:[]
    const navigateAlbum=(direction:number)=>{if(!batch)return;const index=album.findIndex(item=>item.id===j.id);setAlbumIndex(before=>({...before,[batch.id]:(index+direction+album.length)%album.length}))}
    const albumGroup=gallery && album.length>1
    const albumSelected=albumGroup?album.filter(item=>selection.ids.has(item.id)).length:0
    const isSelected=canSelect && selecting && (albumGroup?albumSelected>0:selection.ids.has(j.id))
    const selectionFileName=(record && feedback && full?rowParts(env.FB,record,lang,true).name:'') || j.filename || t('downloads.pendingName')
    const selectionControl=canSelect && selecting?<Checkbox data-slot="download-select-item" className="ml-download-selection-check" checked={albumGroup?(albumSelected===album.length?true:albumSelected>0?"indeterminate":false):isSelected} disabled={selectionBusy==='remove' || selectionBusy==='draft'} aria-label={albumGroup?t('downloads.selection.selectPost',{n:album.length}):t('downloads.selection.selectFile',{name:selectionFileName})} onClick={e=>{if(e.shiftKey){e.preventDefault();handleSelectItem(j.id,true)}}} onCheckedChange={checked=>handleSelectItem(j.id,false,checked===true)}/>:undefined
    const failure=j.error==='DELETE_PENDING'?{title:t('downloads.deletePending'),explanation:'',next:'',code:j.error}:j.state==='failed' || (j.error && j.error!=='CANCELLED')?jobFailure(env.FB,j.error || record?.failure?.code || 'UNKNOWN',lang):null
    const tools:Exclude<MediaTool,'find'>[]=[]
    const nameFormat=fileType(j.filename || '')
    const nameKind=['MP4','WEBM','MOV','M4V'].includes(nameFormat||'')?'video':'image'
    const mime=j.verifiedMime || (nameFormat?nameKind+'/'+(nameFormat==='JPG'?'jpeg':nameFormat.toLowerCase()):'')
    const saved=j.state==='complete' && !j.archived && !!j.op
    const image=mime.startsWith('image/')
    const find=!full && !overview && saved && (image || mime.startsWith('video/'))
    const openTool=(tool:MediaTool,opener:HTMLButtonElement|null)=>setMediaTool({tool,opener,file:{id:j.id,op:j.op,filename:j.filename}})
    if(saved && image){
      if(['image/jpeg','image/png','image/webp'].includes(mime))tools.push('similar')
      if(full && j.location!=='cloud' && ['image/webp','image/avif'].includes(mime))tools.push('convert')
    }
    const actions=<div className="flex shrink-0 flex-nowrap items-center gap-0.5" data-slot="row-actions" data-compact={!full?"":undefined}>
      {j.state==='complete'&&!j.archived?<PostDraftAction job={j} icon compact={!full&&!overview} hasDraft={hasDraft?.(j.id,j.op,j.postUrl || record?.postUrl)}/>:null}
      <FolderAction job={j} onStatus={failed=>setFolderError(failed?j.id:'')}/>
      {jobActions(j).map(a=>a==='cancel'?rowAction(t('downloads.cancel'),a,j.id,<X/>):a==='retry'&&full?<Button key={a} type="button" size="sm" data-slot="job-retry" aria-label={t(j.ready?'downloads.exportAgain':'downloads.retry')} title={t(j.ready?'downloads.exportAgain':'downloads.retry')} disabled={s.busy} className="h-8 gap-1.5 px-2.5 text-xs max-sm:size-8 max-sm:px-0" onClick={()=>void controller.command('retry',j.id)}><RotateCcw/><span className="hidden sm:inline">{t(j.ready?'downloads.exportAgain':'downloads.retryShort')}</span></Button>:rowAction(t(a==='checkExport'?'downloads.checkExport':j.ready?'downloads.exportAgain':'downloads.retry'),a,j.id,<RotateCcw/>))}
      {full&&j.state==='failed'&&post?<Button asChild variant="outline" size="sm" className="h-8 px-2.5 text-xs max-sm:size-8 max-sm:px-0" data-slot="job-open-post"><a href={post} target="_blank" rel="noopener noreferrer" aria-label={t('downloads.openSource')} title={t('downloads.openSource')}><ExternalLink/><span className="hidden sm:inline">{t(lang==='en'?'debug.col.source':'downloads.postShort')}</span></a></Button>:null}
      {find?<Button type="button" variant="outline" size="icon-sm" className="rounded-full" data-slot="media-tool-find" aria-haspopup="dialog" aria-label={t('mediaTools.find')} title={t('mediaTools.find')} onClick={event=>openTool('find',event.currentTarget)}><Search aria-hidden="true"/></Button>:null}
      {post || tools.length ? <SourceMenu post={post} full={full} quick={!full&&!overview} tools={tools} onTool={openTool} onCopy={()=>void copySource(j.op || j.id)}/> : null}
      {full && !active?rowAction(t(j.managed===false?'downloads.removeRecord':'downloads.remove'),'remove',j.id,<Trash2/>):null}
    </div>
    // Only received bytes with a known total fill the bar; preparation, checking, the wait before saving and the export itself are
    // indeterminate, and a queued job has no bar, so a full bar is never shown for a file that is not saved yet.
    const previousSave=j.previousSavedAt!==undefined?<p data-slot="previous-save" className="text-xs text-muted-foreground" title={t('downloads.previousSaveHint')+' '+new Date(j.previousSavedAt).toLocaleString(locale)}>{full?t('downloads.previousSave',{date:new Date(j.previousSavedAt).toLocaleString(locale)}):t('downloads.previousSaveShort')}</p>:null
    const showTransfer=!gallery&&active&&j.state!=='queued'
    const showAmounts=(!active||j.state==='queued') && j.received>0 && !compactFailed && !gallery && (j.state!=='complete' || (record && !Number.isFinite(record.output?.sizeBytes)))
    const hasProgress=Boolean((full && !gallery && previousSave) || j.archived || showTransfer || folderError===j.id || (!gallery&&record&&active) || showAmounts || j.telegramChannel || j.manualPublication || (full && !gallery && j.state!=='failed' && failure) || (!gallery && j.managed===false && active))
    const progress=hasProgress?<div className="space-y-1.5">
      {full && !gallery?previousSave:null}
      {j.archived?<p className="text-xs text-muted-foreground">{t('data.archived')}</p>:null}
      {showTransfer?<JobTransfer job={j} controller={controller} visible={visible}/>:null}
      {folderError===j.id?<p role="alert" data-slot="folder-show-error" className="text-xs text-danger">{t('downloads.showFolderFailed')}</p>:null}
      {!gallery&&record && active?<p className="text-xs text-muted-foreground" role="status">{stateText(t,j)}</p>:null}
      {showAmounts?<TransferAmounts job={j}/>:null}
      {j.telegramChannel?<ConfirmPublished key={j.id+':'+j.op} channel={j.telegramChannel} busy={s.busy} onConfirm={()=>void controller.command('markPublished',j.id,j.op)}/>:null}
      {j.manualPublication?<p className="text-xs text-muted-foreground" role="status">{t('posting.manuallyPublished')}</p>:null}
      {full && !gallery && j.state!=='failed' && failure?<p className="text-xs text-warning" role="status">{failure.title}</p>:null}
      {!gallery && j.managed===false && active?<p className="text-xs text-muted-foreground">{t('downloads.preparingHint')}</p>:null}
    </div>:null
    const where=j.archived||full&&!gallery&&grouping==='site'&&commonFolders.has(downloadSite(j.site))?'':whereText(t,j)
    const destination=full && !gallery?<>{grouping==='timeline'?<span data-slot="job-site" className="inline-flex items-center gap-1"><SiteMark site={j.site} className="size-3.5"/>{siteLabel(j.site)}</span>:null}{where?<span className="hidden rounded-[5.5px] bg-foreground/[0.045] px-2 py-0.5 text-[11px] lg:inline">{where}</span>:null}</>:null
    const created=j.createdAt>0?formatTime(j.createdAt,locale):''
    const galleryFooter=gallery?<div data-slot="gallery-file-footer" className="ml-gallery-footer">
      <span data-slot="row-destination" className="min-w-0 text-xs text-muted-foreground tabular-nums" title={where||undefined}>
        {author?<span className="ml-gallery-author" data-slot="meta-author"><AuthorLink site={record?.site||j.site} author={record?.author||j.author} label={author}/></span>:failure?<span className="ml-gallery-status inline-flex items-center gap-1 truncate text-danger"><span className="size-1.5 shrink-0 rounded-full bg-danger" aria-hidden="true"/>{t('downloads.failed')}</span>:<span className="ml-gallery-status inline-flex items-center gap-1" title={where||t('cloud.where.browser')}><Folder className="size-3 shrink-0" aria-hidden="true"/><span className="truncate">{where||t('cloud.where.browser')}</span></span>}
      </span>
      <div className="flex shrink-0 flex-nowrap items-center gap-0.5" data-slot="row-actions">
        {j.state==='complete'&&!j.archived?<PostDraftAction job={j} icon hasDraft={hasDraft?.(j.id,j.op,j.postUrl||record?.postUrl)}/>:null}
        <FolderAction job={j} onStatus={failed=>setFolderError(failed?j.id:'')}/>
        {jobActions(j).includes('cancel')?rowAction(t('downloads.cancel'),'cancel',j.id,<X/>):null}
        {post||tools.length?<SourceMenu post={post} full quick={false} tools={tools} onTool={openTool} onCopy={()=>void copySource(j.op||j.id)}/>:null}
        {!active?rowAction(t(j.managed===false?'downloads.removeRecord':'downloads.remove'),'remove',j.id,<Trash2/>):null}
      </div>
    </div>:null
    const thumbnailBadge=gallery?<>{grouping==='timeline'?<span data-slot="gallery-site" className="ml-gallery-overlay ml-gallery-site" title={[siteLabel(j.site),where].filter(Boolean).join(" · ")}><SiteMark site={j.site} className="size-3.5"/><span className="truncate">{siteLabel(j.site)}</span></span>:null}{batch && position?<span data-slot="gallery-batch-position" data-interactive={album.length>1?"":undefined} className="ml-gallery-overlay ml-gallery-position">{album.length>1?<Button type="button" variant="ghost" size="icon-xs" aria-label={t('viewer.previous')} onClick={()=>navigateAlbum(-1)}><ChevronDown className="rotate-90"/></Button>:null}<span aria-hidden="true">{position}/{batch.count}</span><span className="sr-only">{t('downloads.batch.position',{position,count:batch.count})}</span>{album.length>1?<Button type="button" variant="ghost" size="icon-xs" aria-label={t('viewer.next')} onClick={()=>navigateAlbum(1)}><ChevronDown className="-rotate-90"/></Button>:null}</span>:null}</>:null
    const thumbnailOverlay=gallery && failure ?
      <div data-slot="gallery-error" className="absolute inset-0 flex flex-col items-center justify-center gap-1 rounded-[10px] bg-card px-2.5 pt-5 pb-2 text-center">
        <code data-slot="gallery-error-code" className="absolute top-1 right-1 max-w-[45%] truncate rounded bg-danger/10 px-1 font-mono text-[9px] leading-4 text-danger" title={failure.code}>{failure.code}</code>
        <TriangleAlert className="size-4 shrink-0 text-danger" aria-hidden="true"/>
        <p data-slot="job-error-summary" className="line-clamp-2 text-xs font-semibold leading-4 text-danger" title={[failure.title,failure.explanation].filter(Boolean).join(' · ')}>{failure.title}</p>
        <div className="flex flex-nowrap justify-center gap-1.5">
          {jobActions(j).includes('checkExport')?<Button type="button" variant="outline" size="sm" className="h-7 px-2.5 text-[11px]" data-slot="job-checkExport" disabled={s.busy} onClick={()=>void controller.command('checkExport',j.id)}><RotateCcw/>{t('downloads.checkExport')}</Button>:<Button type="button" size="sm" className="h-7 px-2.5 text-[11px]" data-slot="job-retry" aria-label={t('downloads.retry')} title={!jobActions(j).includes('retry')?jobFailure(env.FB,'SOURCE_EXPIRED',lang).explanation:undefined} disabled={s.busy||!jobActions(j).includes('retry')} onClick={()=>void controller.command('retry',j.id)}><RotateCcw/>{t('downloads.retryShort')}</Button>}
          {post?<Button asChild type="button" variant="outline" size="sm" className="h-7 px-2.5 text-[11px]" data-slot="job-open-post"><a href={post} target="_blank" rel="noopener noreferrer"><ExternalLink/>{t(lang==='en'?'debug.col.source':'downloads.postShort')}</a></Button>:null}
        </div>
      </div> : gallery && active ?
      <div data-slot="gallery-progress" className="absolute inset-0 flex flex-col items-center justify-center gap-1.5 rounded-[10px] px-3 pt-5 pb-2 text-center">
        <JobIcon state={j.state}/>
        <p className="max-w-full truncate text-xs font-semibold leading-4 text-foreground" role="status">{stateText(t,j)}</p>
        {j.state!=='queued'?<div className="w-full max-w-[14rem] space-y-1"><JobTransfer job={j} controller={controller} visible={visible}/></div>:null}
        {j.managed===false?<p className="line-clamp-1 text-[11px] text-muted-foreground">{t('downloads.preparingHint')}</p>:null}
      </div> : undefined
    if(record && feedback && full)return <ResultRow key={j.id} jobId={j.id} job={j} local={j.location!=='cloud'} record={record} env={{FB:env.FB,...feedback.env}} unread={unreadIds.includes(record.id)} defaultOpen={focusId===record.id} actions={galleryFooter || actions} grouped savedPop={pop} removing={removing} entering={entering} gallery={gallery} destination={destination} thumbnailBadge={thumbnailBadge} thumbnailOverlay={thumbnailOverlay} selectionControl={selectionControl} selected={isSelected}>{progress?<div data-slot="result-support" className={cn("pb-2",!gallery&&"pt-1.5 pl-[3.625rem]")}>{progress}</div>:null}</ResultRow>
    const inPost=!full && !!j.batch
    const name=j.filename || t('downloads.pendingName')
    // The popup keeps one status line per file; a failure's reason, code and the full report are one press away (info).
    const popupRow=!full&&!overview
    const info=<FileInfoPopover name={name} job={j} triggerSlot={gallery?'row-details-toggle':undefined} onOpenOperation={onOpenOperation} modal={popupRow} onDimensions={popupRow?rememberDimensions:undefined}/>
    // Received size of a failed popup file; a partial transfer keeps its total so nothing the third line said is lost.
    const failedSize=compactFailed && j.received>0?`${bytes(j.received,lang)}${j.total && j.total!==j.received?` / ${bytes(j.total,lang)}`:''}`:''
    const statusLine=<>{full&&j.state==='failed'&&failure?failure.title:stateText(t,j)}{!full && j.state==='failed' && failure?<span>{' · '}{failure.title}</span>:null}{author?(full?<span data-slot="meta-author" title={author} className="ml-1.5 inline-flex max-w-[11rem] truncate align-middle"><AuthorLink site={j.site} author={j.author} label={author}/></span>:<span>{' · '}<AuthorLink site={j.site} author={j.author} label={author}/></span>):null}</>
    const sizeLabel=gallery && j.state==='complete' && Number.isSafeInteger(j.total) && j.total>0?bytes(j.total,lang):undefined
    const summary=<><div className={gallery?"relative":"shrink-0"} data-slot={gallery?"gallery-media":undefined} data-has-error={gallery&&failure?"":undefined} data-has-progress={gallery&&!failure&&active?"":undefined} data-has-position={gallery&&batch&&position?"":undefined}>{gallery && selectionControl?<span className="ml-download-selection-card-check">{selectionControl}</span>:null}<MediaThumbnail archived={j.archived} id={j.id} op={j.op} filename={j.filename} state={j.state} local={j.location!=='cloud'} large={gallery} compact={!gallery} typeBadge={gallery||(!full&&!overview)} animateOnHover={gallery&&j.total>=8000000} sizeLabel={sizeLabel}>{j.state==="complete"?null:<JobIcon state={j.state}/>}</MediaThumbnail>{thumbnailBadge}{thumbnailOverlay}</div>{gallery?<GalleryFileTitle name={name} details={info} time={created} status={j.state==='complete'?<><SavedDot pop={pop} transient/><span className="sr-only">{stateText(t,j)}{sizeLabel?' · '+sizeLabel:''}</span></>:null}/>:<div className={cn("min-w-0 flex-1",overview?"flex flex-col justify-center":"space-y-0.5")}>
        <p className={cn("flex min-w-0 items-center gap-1 font-semibold",inPost?"text-[12.5px] leading-[17px]":"text-[13px] leading-[18px]")} data-slot="job-name"><FileName name={name} compact={!full&&!overview} hideTimestamp={full||overview}/>{info}</p>
        {!full?previousSave:null}
        <p className={cn(full?"text-[13px] leading-5":inPost?"truncate text-[11.5px] leading-4":"truncate text-xs leading-[18px]",failedSize&&"flex",j.state==='failed'?"text-danger":full?"text-muted-foreground":"text-(--pq-meta)")} role="status">{j.state==='complete'?<MetaLine pill quietStatus pop={full?pop:undefined} status={stateText(t,j)} author={author} site={j.site} authorData={j.author} size={j.received>0?bytes(j.received,lang):''} dimensions={popupRow?knownDimensions[JSON.stringify([j.id,j.op])]:undefined} cloud={!full&&j.location==='cloud'?j.cloud:undefined}/>:failedSize?<><span className="min-w-0 truncate">{statusLine}</span><span data-slot="failed-size" className="shrink-0 whitespace-pre tabular-nums">{' · '}{failedSize}</span></>:statusLine}</p>
      </div>}</>
    const quickLook=full && canQuickLook({...j,local:j.location!=='cloud',filename:name})
    return <li key={j.id} tabIndex={quickLook?0:undefined} aria-keyshortcuts={quickLook?'Space':undefined} onKeyDown={quickLook?openQuickLookFromRow:undefined} className={cn(gallery?"ml-sub rounded-xl border p-1.5 last:border-b":"space-y-2.5 border-b border-sub-edge bg-transparent py-3.5 last:border-b-0",!full&&"space-y-0 border-b-0 p-0",selectionControl&&"ml-download-selectable",quickLook&&"focus-visible:-outline-offset-2 focus-visible:outline-2 focus-visible:outline-ring")} data-job={j.id} data-selected={isSelected?"true":undefined} data-state={j.state} data-removing={removing?"true":undefined} data-entering={entering?"true":undefined} data-saved-pop={pop?"":undefined}>
      <div data-slot="job-content" className={cn("flex items-center",gallery?"flex-col items-stretch gap-1.5":full?"max-sm:flex-wrap sm:flex-nowrap gap-1.5":"gap-1")}>
        {!gallery && selectionControl?<span className="flex shrink-0 items-center pr-1">{selectionControl}</span>:null}
        <div data-slot="job-summary" className={cn("flex min-w-0 flex-1",gallery?"flex-col items-stretch gap-1":"items-center gap-3")}>{summary}</div>
        {destination?<span data-slot="row-destination" className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">{destination}</span>:null}
        {galleryFooter || <div className={cn("flex items-center",full?"ml-auto shrink-0 gap-1.5":"shrink-0")}>
          {full && created?<span className="mr-1 text-xs text-muted-foreground tabular-nums max-sm:hidden">{created}</span>:null}
          {actions}
        </div>}
      </div>
      {progress?<div className={cn("pl-[3.625rem]",gallery&&"pl-0",!full&&"mt-1.5 pl-[3.25rem]",inPost&&"pl-12")}>{progress}</div>:null}
    </li>
  }
  // Filter changes only the outer row attributes in the bounded popup. Keep the thumbnail and action subtrees stable.
  const quickRows=useMemo(()=>quickGroups?new Map(allJobs.map(job=>[job.id,renderRow(job)])):null,
    // Only the popup branch of renderRow is used here. Gallery and selection state belong to the full page.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [quickGroups,allJobs,recordIndex,controller,visible,t,lang,locale,notify,s.busy,s.removingIds,folderError,hasDraft,onOpenOperation,knownDimensions,rememberDimensions,env.FB,env.chrome,env.navigator])
  const row=(job:DownloadJob)=>{
    const cached=quickRows?.get(job.id)
    if(!cached)return renderRow(job)
    const filtered=quickJobMatches&&!quickJobMatches.has(job.id)||undefined
    const entering=loaded.current&&!seen.current.has(job.id)?'true':undefined
    return <QuickRow key={job.id} cached={cached} filtered={filtered} entering={entering} offFold={undefined}/>
  }
  const {retained,saved,savedItems,measuredCount,measuredBytes}=useMemo(()=>{
    const savedJobs=s.jobs.filter(j=>j.state==='complete')
    const savedBatches=full?new Set(s.batches.map(b=>b.id)):null
    let measuredCount=0,measuredBytes=0
    for(const j of savedJobs)if(Number.isSafeInteger(j.total)&&Number(j.total)>=0){measuredCount++;measuredBytes+=Number(j.total)}
    return {
      retained:full?preparedStorage(s.jobs):{count:0,bytes:0,unknown:0},
      saved:savedJobs.length,
      savedItems:full?new Set(savedJobs.map(j=>j.batch && savedBatches?.has(j.batch)?'batch:'+j.batch:'job:'+j.id)).size:0,
      measuredCount,measuredBytes,
    }
  },[s.jobs,s.batches,full])
  // The live saved counter (complete jobs of this controller's state). The popup shows it in its header, beside the brand; the manager beside its heading.
  const badge=s.status==='ready'?<span data-slot="saved-count" className={full?"ml-selected rounded-full px-3 py-1 text-[13px] leading-5 font-semibold tabular-nums":"flex min-w-0 items-center gap-1 text-[10px] leading-4 text-muted-foreground tabular-nums"}>
    {!full?<span aria-hidden="true" className={cn("size-1.5 shrink-0 rounded-full",s.paused?"bg-warning":"bg-success")}/>:null}
    <span aria-hidden={!full} className="truncate">{full?`${plural('count.item',savedItems)} · ${plural('count.file',saved)}`:measuredCount===saved && saved>0?t('quick.summary',{n:saved,size:bytes(measuredBytes,lang)}):t('quick.summaryUnknown',{n:saved})}</span>
    {!full?<span className="sr-only">{t('downloads.savedCount',{n:saved})}</span>:null}
  </span>:null
  const listError=s.error
  const sourceOps=full?[...new Set(listedJobs.filter(j=>(!gallery||visibleInGallery(j))&&env.FB.safePostUrl(recordIndex.get(j.op || j.id)?.postUrl || j.postUrl)).map(j=>j.op || j.id))]:[]
  const copyVisible=async()=>{
    if(bulkCopy==='busy'||!sourceOps.length)return
    setBulkCopy('busy');let skipped=0;const urls=new Set<string>()
    try{
      for(let i=0;i<sourceOps.length;i+=6){
        const batch=await Promise.allSettled(sourceOps.slice(i,i+6).map(op=>sourceLink(op,env)))
        for(const result of batch)if(result.status==='fulfilled'&&result.value)urls.add(result.value);else skipped++
      }
      if(!urls.size)throw Error('SOURCE_UNAVAILABLE')
      await copyText([...urls].join('\n'),env.navigator)
      notify(t('downloads.copyVisible.'+(skipped?'partial':'ok'),{n:urls.size}))
    }catch{notify(t('downloads.copyVisible.error'),'error')}
    finally{setBulkCopy('')}
  }
  const disclosureCallback=canSelect?handleDisclosureChange:undefined
  const batchTools=(batch:DownloadBatch)=>{
    const members=s.jobs.filter(j=>j.batch===batch.id).sort((a,b)=>(a.batchIndex??Infinity)-(b.batchIndex??Infinity) || a.createdAt-b.createdAt)
    const saved=members.filter(j=>j.state==='complete')
    const first=saved[0]
    const source=members.find(j=>env.FB.safePostUrl(recordIndex.get(j.op || j.id)?.postUrl || j.postUrl))
    const ids=new Set(members.map(j=>j.id))
    const {removableIds,retainedIds}=partitionSelectedForRemoval(members,ids)
    const busy=!!selectionBusy || s.busy
    const draftDisabled=busy || !saved.length || saved.length!==batch.saved || saved.length>10 || saved.some(j=>j.archived || !j.op)
    const btn=(action:string,label:string,icon:React.ReactNode,disabled:boolean,run:()=>void,tip=label)=>
      <Button type="button" data-slot={'batch-'+action} size="icon-sm" variant="ghost" className="ml-batch-action rounded-full"
        disabled={disabled} aria-label={label} title={tip} onClick={e=>{e.stopPropagation();run()}}>{icon}</Button>
    const status=(ok:boolean,key:string,n=1)=>setSelectionNotice({tone:ok?'muted':'danger',text:t(key,{n})})
    const remove=async()=>{
      if(busy || batch.remaining || retainedIds.length || !removableIds.length)return
      setSelectionBusy('remove')
      setSelectionNotice(null)
      try {
        const {failedIds,removedCount}=await removeHistoryRecords(removableIds)
        if(mountedRef.current)setSelectionNotice({tone:failedIds.length?'danger':'muted',text:t(
          failedIds.length?(removedCount?'downloads.selection.removedPartial':'downloads.selection.removedError'):'downloads.selection.removedOk',
          {removed:removedCount,kept:failedIds.length})})
      } finally {
        if(mountedRef.current){setSelectionBusy('');if(document.activeElement===document.body)selectModeBtnRef.current?.closest('section')?.focus()}
      }
    }
    return <div data-slot="batch-actions" className="relative z-1 flex shrink-0 items-center gap-0.5" onClick={e=>e.stopPropagation()}>
      {btn('draft',t('posting.fromSave'),<Send/>,draftDisabled,()=>void openDraftFromJobs(saved,batch.saved),draftDisabled?t('downloads.selection.draftHint'):undefined)}
      {btn('show-folder',t('downloads.showFolder'),<Folder/>,busy || !first || folderLocation(first)!=='browser',()=>void showDownloadInFolder(first,env.chrome).catch(()=>status(false,'downloads.showFolderFailed')))}
      {btn('copy',t('downloads.copySource'),<Link/>,busy || !source,()=>void copySourceLink(source!.op || source!.id,env).then(()=>status(true,'downloads.copyVisible.ok'),()=>status(false,'downloads.copyVisible.error')))}
      <Popover><PopoverTrigger asChild>
        <Button type="button" data-slot="batch-remove" size="icon-sm" variant="ghost" className="ml-batch-action rounded-full"
          disabled={busy || !!batch.remaining || !!retainedIds.length || !removableIds.length} aria-label={t('downloads.selection.removeRecords',{n:ids.size})} title={t('downloads.selection.removeRecords',{n:ids.size})}><Trash2/></Button>
      </PopoverTrigger><PopoverContent align="end" aria-label={t('downloads.selection.removeRecords',{n:ids.size})} className="space-y-2 text-xs">
        <p>{t('downloads.selection.removeHint')}</p>
        <PopoverPrimitive.Close asChild><Button type="button" size="sm" variant="outline" data-slot="batch-remove-confirm" disabled={busy} onClick={()=>void remove()}>{t('downloads.selection.confirmRemove',{n:ids.size})}</Button></PopoverPrimitive.Close>
      </PopoverContent></Popover>
    </div>
  }
  const batchRow=(entry:any,initial:boolean,matching=entry.jobs)=>{
    const selectedCount=entry.jobs.filter((j:any)=>selection.ids.has(j.id)).length;
    const selectionControl=canSelect&&selecting?<Checkbox data-slot="download-select-batch" className="ml-download-selection-check" checked={selectedCount===entry.jobs.length?true:selectedCount>0?"indeterminate":false} disabled={!!selectionBusy} aria-label={t("downloads.selection.selectPost",{n:entry.jobs.length})} onCheckedChange={checked=>{if(selectionBusy)return;setConfirmRemove(false);setSelectionNotice(null);setRawSelection(prev=>entry.jobs.reduce((next:DownloadSelectionState,j:any)=>toggleSelectionItem(next,j.id,displayedIds,false,checked===true),reconcileSelection(prev,validJobIds)))}}/>:undefined;
    return <BatchSummary choices={overview?overviewChoices.current:undefined} selectionControl={selectionControl} selected={!!selectionControl&&selectedCount>0} key={entry.id} batch={entry.batch} pending={s.pendingBatch===entry.batch.id} busy={s.busy} onCancel={e=>void cancelBatch(e,entry.batch)} focused={hasFocus(entry.jobs)} full={full} overview={overview} initial={initial} canRetry={s.jobs.some(j=>j.batch===entry.batch.id && jobActions(j).includes('retry'))} retryPending={s.pendingBatch===entry.batch.id && s.pendingAction==='retryBatch'} onRetry={()=>void controller.command('retryBatch',entry.batch.id)} jobs={matching} filtered={!!quickJobMatches&&!batches.has(entry.batch.id)} hiddenByFilter={!!quickMatches&&!batches.has(entry.batch.id)} onDisclosureChange={disclosureCallback} actions={full&&!entry.batch.remaining?batchTools(entry.batch):undefined}>{entry.jobs.map(row)}</BatchSummary>
  }
  const siteGroupActions=(siteId:string)=>{
    if(!full)return undefined
    const retryCount=s.jobs.filter(j=>downloadSite(j.site)===siteId&&jobActions(j).includes('retry')).length
    const common=commonFolders.get(siteId)
    return <div className="relative z-1 flex shrink-0 items-center gap-2" data-slot="site-actions">{retryCount?<Button type="button" variant="ghost" size="sm" className="h-7 gap-1 px-2 text-xs text-danger max-md:size-7 max-md:px-0" data-slot="site-retry" aria-label={t('downloads.retryAll',{n:retryCount})} title={t('downloads.retryAll',{n:retryCount})} disabled={s.busy} onClick={()=>void controller.command('retrySite',siteId)}><RotateCcw/><span className="hidden md:inline">{t('downloads.retryAll',{n:retryCount})}</span></Button>:null}{common?<span className="hidden lg:inline-flex"><FolderAction job={common} label onStatus={failed=>setFolderError(failed?common.id:'')}/></span>:null}</div>
  }
  const cancelBatchRef=useRef(cancelBatch);cancelBatchRef.current=cancelBatch
  const onQuickCancelBatch=useCallback((e:React.MouseEvent<HTMLButtonElement>,b:DownloadBatch)=>{void cancelBatchRef.current(e,b)},[])
  const onQuickRetryBatch=useCallback((id:string)=>{void controller.command('retryBatch',id)},[controller])
  const list=full&&grouping==='timeline'?null:<ul className={full||overview?"space-y-3":undefined} data-slot="download-jobs" data-filtered={quickNoMatch} aria-hidden={quickNoMatch}>{(quickOrder??groups).map(source=>{
    const match=quickMatches?.get(source.site),group=match??source
    const summaryJobs=recentSiteJobs?.get(group.site) ?? group.jobs
    const firstBatch=group.entries.find(e=>e.batch)
    const parts=quickParts?.get(source.site)
    const isHiddenGroup=!!quickMatches&&!match
    if(parts && quickRows){
      return <SiteGroup key={group.site} site={group.site} label={siteLabel(group.site)} createdAt={group.createdAt} activityAt={source.createdAt} count={summaryJobs.length} remaining={group.remaining} failed={group.failed} focused={hasFocus(group.jobs)} full={false} quick initial={group.site===newestSite} jobs={group.jobs} summaryJobs={summaryJobs} filtered={!!quickJobMatches&&!match} hiddenByFilter={isHiddenGroup} filterKey={filterKey}>
        {groupOpen=><QuickSiteBody parts={parts} quickRows={quickRows} matchingIds={quickJobMatches} firstBatchId={firstBatch?.id} batches={batches} pendingBatch={s.pendingBatch} pendingAction={s.pendingAction} busy={s.busy} focusId={focusId} sJobs={s.jobs} onCancel={onQuickCancelBatch} onRetry={onQuickRetryBatch} loaded={loaded.current} seen={seen.current} dormant={isHiddenGroup||!groupOpen}/>}
      </SiteGroup>
    }
    const singles=source.entries.filter(e=>!e.batch).flatMap(e=>e.jobs)
    const content=()=><>{singles.map(row)}{source.entries.map(entry=>entry.batch?batchRow(entry,!overview&&entry.id===firstBatch?.id,quickJobMatches?entry.jobs.filter(job=>quickJobMatches.has(job.id)):entry.jobs):null)}</>
    return <SiteGroup choices={overview?overviewChoices.current:undefined} command={full?groupCommand:undefined} actions={siteGroupActions(group.site)} key={group.site} site={group.site} label={siteLabel(group.site)} createdAt={group.createdAt} activityAt={source.createdAt} count={summaryJobs.length} remaining={group.remaining} failed={group.failed} focused={hasFocus(group.jobs)} full={full} quick={quick} initial={group.site===newestSite} jobs={group.jobs} summaryJobs={summaryJobs} filtered={!!quickJobMatches&&!match} hiddenByFilter={isHiddenGroup} onDisclosureChange={disclosureCallback}>
      {large?content:content()}
    </SiteGroup>
  })}</ul>
  const timeline=full&&grouping==='timeline'?<ul data-slot="download-jobs" className="ml-surface ml-download-list-body">{timelineEntries.map((entry,i)=>entry.batch?batchRow(entry,i===0):entry.jobs.map(row))}</ul>:null
  const galleryList=gallery?<>
    {[...batches.values()].some(b=>b.remaining>0||s.jobs.some(j=>j.batch===b.id&&jobActions(j).includes('retry')))?<div data-slot="gallery-batch-actions" className="flex flex-wrap gap-2">{[...batches.values()].map(b=>{
      const retry=s.jobs.some(j=>j.batch===b.id&&jobActions(j).includes('retry'));if(!b.remaining&&!retry)return null
      const label=t('downloads.batch.title',{site:t('downloads.batch.site.'+b.site)})
      return <div key={b.id} className="ml-sub flex flex-wrap items-center gap-2 rounded-lg px-3 py-2 text-xs"><span>{label} · {t('downloads.batch.saved',{saved:b.saved,count:b.count})}</span>{b.remaining>0?<Button size="sm" variant="outline" disabled={s.busy||!!s.pendingBatch} onClick={e=>void cancelBatch(e,b)}><Ban/>{t(s.pendingBatch===b.id?'downloads.batch.cancelling':'downloads.batch.cancel')}</Button>:null}{retry?<Button size="sm" variant="outline" disabled={s.busy||!!s.pendingBatch} onClick={()=>void controller.command('retryBatch',b.id)}><RotateCcw/>{t('downloads.retryBatch')}</Button>:null}</div>
    })}</div>:null}
    {grouping==='site'?<ul className="space-y-3" data-slot="gallery-site-groups">{groups.map(group=>{
      const members=galleryJobs.filter(job=>downloadSite(job.site)===group.site)
      return members.length?<SiteGroup command={groupCommand} actions={siteGroupActions(group.site)} key={group.site} site={group.site} label={siteLabel(group.site)} createdAt={group.createdAt} activityAt={group.createdAt} count={group.jobs.length} remaining={group.remaining} failed={group.failed} focused={hasFocus(group.jobs)} full quick={false} gallery columns={columns} initial jobs={group.jobs} summaryJobs={group.jobs} onDisclosureChange={disclosureCallback}>
        {members.map(row)}
      </SiteGroup>:null
    })}</ul>:<ul data-slot="download-jobs" className="ml-gallery-grid" data-columns={columns}>{galleryJobs.map(row)}</ul>}
  </>:null
  const failedCount=useMemo(()=>full?allJobs.filter(j=>j.state==='failed').length:0,[full,allJobs]),failedActive=s.filters.status==='failed'
  const anySiteOpen=groups.some(g=>groupOpen.current['site:'+g.site]!==false)
  const stageBody=overview&&groups.length>0?<div data-slot="overview-downloads-viewport" role="region" aria-label={t('downloads.heading')} tabIndex={0}
      className="ml-overview-downloads max-h-80 min-w-0 overflow-y-auto overscroll-contain">
      {list}
      <div className="ml-overview-downloads-fade" aria-hidden="true"/>
    </div>:gallery?galleryList:full&&grouping==='timeline'?timeline:list
  return <section aria-label={t(overview?'overview.recent':'downloads.heading')} tabIndex={-1} className={cn("outline-none",overview?"space-y-2 p-3":full?"space-y-4":"space-y-2.5",gallery&&"ml-downloads-gallery")} data-layout={full?view:undefined} data-grouping={full?grouping:undefined} data-paged-history={large&&!gallery?true:undefined} data-selecting={canSelect&&selecting?"true":undefined} data-queue={!full?'compact':undefined} data-slot={overview?'overview-queue':full?'results-section':undefined}>
    {mediaTool&&visible?<Suspense fallback={null}><MediaToolsDialog key={mediaTool.tool+':'+mediaTool.file.id} {...mediaTool} onClose={()=>setMediaTool(current=>current===mediaTool?null:current)}/></Suspense>:null}
    {overview?<><div className="flex flex-wrap items-center justify-between gap-2"><h3 className="flex items-center gap-2 text-[15px] font-semibold">{t('overview.recent')}<span className="ml-selected rounded-full px-2 py-0.5 text-[10px] font-normal tabular-nums">{t('overview.retained',{n:s.jobs.length})}</span></h3><div className="ms-auto flex items-center gap-2">
      <DropdownMenu><DropdownMenuTrigger asChild><Button type="button" variant="outline" size="icon-sm" data-slot="overview-downloads-settings" aria-label={t('overview.recentSettings')} title={t('overview.recentSettings')}><Settings2/></Button></DropdownMenuTrigger>
        <DropdownMenuContent align="end"><DropdownMenuCheckboxItem data-slot="overview-compact-downloads" checked={compactRecent} disabled={recentPreferencePending} onCheckedChange={checked=>void saveRecentPreference(checked)}>{t('overview.compactDownloads')}</DropdownMenuCheckboxItem></DropdownMenuContent>
      </DropdownMenu>{queueControls}</div></div><QueueFilters controller={controller} summary={compactRecent&&jobs.length<matches.length?<p role="status" data-slot="overview-compact-count" className="ms-auto text-end text-xs text-muted-foreground">{t('downloads.window',{shown:jobs.length,total:matches.length})}</p>:null}/>{s.filters.status!=='all'?<Button variant="outline" size="sm" data-slot="queue-status-reset" aria-label={`${t('downloads.resetFilters')}: ${t('downloads.filter.'+s.filters.status)}`} onClick={()=>{controller.setFilters({status:'all'});document.getElementById('globalSearch')?.focus()}}>{t('downloads.filter.'+s.filters.status)}<X/></Button>:null}<p data-slot="overview-scope" className="sr-only">{t('overview.scope')}</p>
      {recentPreferenceFailed?<p role="alert" className="text-xs text-danger">{t('settings.saveFailed')}</p>:null}
    </>:null}
    {!overview && (full
      ?<SectionHeader icon={<Download/>} title={t('downloads.heading')} titleAddon={badge} description={t('section.downloads')}><Button ref={selectModeBtnRef} type="button" variant="outline" size="sm" data-slot="downloads-select-mode" aria-pressed={selecting} disabled={!selecting && (!allJobs.length || !!selectionBusy)} title={t('downloads.selection.modeHint')} className="ml-download-selection-toggle min-h-8 max-w-full whitespace-normal" onClick={toggleSelectMode}><ListChecks/>{t('downloads.selection.mode')}</Button>{sourceOps.length?<Button type="button" variant="outline" size="sm" data-slot="copy-visible-links" disabled={bulkCopy==='busy'} title={t('downloads.copyVisibleHint')} onClick={()=>void copyVisible()}><Link/>{t('downloads.copyVisible')}</Button>:null}{queueControls}</SectionHeader>
      :<>{!headerActions?<div className="flex items-center justify-end gap-2">{headerCount?null:badge}{queueControls}</div>:null}{headerActions?createPortal(queueControls,headerActions):null}{headerCount&&badge?createPortal(badge,headerCount):null}</>)}
    {full?<div ref={filtersRef} data-slot="downloads-filters" className="ml-download-filter-tray flex flex-wrap items-center justify-between gap-2">
      <div data-slot="downloads-filter-group" className="flex flex-wrap items-center gap-2">
        <div className="ml-download-search-filters"><QueueFilters controller={controller}/></div>
        <Button type="button" variant="outline" size="sm" data-slot="downloads-failed-filter" data-empty={failedCount===0&&!failedActive?"true":undefined} aria-pressed={failedActive} className={cn("h-8 gap-1.5 text-xs",failedCount>0||failedActive?"text-danger border-danger/25":"text-muted-foreground")} onClick={()=>controller.setFilters({status:failedActive?'all':'failed'})}>{failedCount>0||failedActive?<span aria-hidden="true" className="size-1.5 rounded-full bg-danger"/>:null}{t('downloads.batch.failed',{n:failedCount})}</Button>
        {filtering?<Button variant="ghost" size="sm" className="h-8 text-xs" onClick={e=>{const list=e.currentTarget.closest('section');controller.setFilters({status:'all',q:'',media:'all'});list?.focus()}}>{t('downloads.resetFilters')}</Button>:null}
      </div>
      <div data-slot="downloads-view-controls" className="ms-auto flex flex-wrap items-center gap-2">
        <Segmented role="group" aria-label={t('downloads.grouping')} data-slot="downloads-grouping" className="flex gap-1 rounded-full p-1">{[['site',Layers],['timeline',Clock]].map(([key,Icon])=>{const Mark=Icon as typeof Layers;return <Button key={key as string} type="button" size="sm" variant="ghost" aria-pressed={grouping===key} onClick={()=>{if(grouping!==key){setGrouping(key as string);setStageKey(k=>k+1)}}}>{<Mark/>}{t('downloads.group.'+key)}</Button>})}</Segmented>
        <Segmented role="group" aria-label={t('downloads.view')} data-slot="downloads-view" className="flex gap-1 rounded-full p-1">{[['list',List],['gallery',LayoutGrid]].map(([key,Icon])=>{const Mark=Icon as typeof List;return <Button key={key as string} type="button" size="sm" variant="ghost" aria-pressed={view===key} onClick={()=>{if(view!==key){setView(key as string);setStageKey(k=>k+1)}}}>{<Mark/>}{t('downloads.view.'+key)}</Button>})}</Segmented>
        {gallery?<Segmented role="group" aria-label={t('downloads.grid')} data-slot="downloads-grid-size" className="flex gap-1 rounded-full p-1">{[3,4,5].map(n=><Button key={n} type="button" variant="ghost" size="sm" aria-pressed={columns===n} onClick={()=>setColumns(n)}>{n}×</Button>)}</Segmented>:null}
        {grouping==='site'&&groups.length?<Button type="button" variant="outline" size="sm" data-slot="downloads-collapse-all" data-collapsed={!anySiteOpen?"true":undefined} className="h-8 gap-1.5 text-xs" onClick={()=>{const open=!anySiteOpen;setGroupCommand(previous=>({revision:(previous?.revision||0)+1,open}))}}><ChevronDown className="ml-collapse-chevron"/>{t(anySiteOpen?'downloads.collapseAll':'downloads.expandAll')}</Button>:null}
      </div>
    </div>:null}
    {canSelect && selecting?<div role="region" aria-label={t('downloads.selection.barLabel')} data-slot="download-selection-bar" className="ml-download-selection-bar">
      <div className="ml-download-selection-summary">
        <span data-slot="selection-count" role="status" className="text-xs font-semibold tabular-nums">{t('downloads.selection.count',{n:selection.ids.size})}</span>
        {selection.ids.size>0 && retainedIds.length>0?<span data-slot="selection-eligibility" className="text-xs text-muted-foreground tabular-nums">{t('downloads.selection.ineligibleHint',{removable:removableIds.length,kept:retainedIds.length})}</span>:null}
        <span data-slot="selection-files-note" className="text-xs text-muted-foreground">{t('downloads.selection.keepFilesNote')}</span>
      </div>
      <div className="ml-download-selection-actions">
        <Button type="button" variant="outline" size="sm" data-slot="selection-select-all" disabled={!!selectionBusy || !matches.length || allMatchingSelected} onClick={handleSelectAll}>{t('downloads.selection.selectAll',{n:matches.length})}</Button>
        <Button type="button" variant="ghost" size="sm" data-slot="selection-clear" disabled={!!selectionBusy || !selection.ids.size} onClick={handleClearSelection}>{t('downloads.selection.clear')}</Button>
        <Button type="button" variant="outline" size="sm" data-slot="selection-copy-links" disabled={!!selectionBusy || !selection.ids.size} title={t('downloads.selection.copyHint')} onClick={()=>void handleCopySelected()}><Link/>{t('downloads.selection.copyLinks')}</Button>
        <Button type="button" variant="outline" size="sm" data-slot="selection-create-draft" aria-busy={selectionBusy==='draft'} aria-describedby="selection-draft-hint" disabled={!!selectionBusy || !selection.ids.size || selection.ids.size>10} onClick={()=>void handleDraftSelected()}>{selectionBusy==='draft'?<Loader2 className="animate-spin motion-reduce:animate-none" aria-hidden="true"/>:<Send/>}{t(selectionBusy==='draft'?'downloads.selection.preparingDraft':'downloads.selection.createDraft',{n:selection.ids.size})}</Button><HelpTip interactive triggerSlot="selection-draft-help" contentSlot="popover-content" align="end" label={t('stats.details')+' · '+t('downloads.selection.createDraft',{n:selection.ids.size})} contentAriaLabel={t('downloads.selection.createDraft',{n:selection.ids.size})}>{t('downloads.selection.draftHint')}</HelpTip>
        <Button ref={removeBtnRef} type="button" variant="outline" size="sm" data-slot="selection-remove-records" data-confirm={confirmRemove?"true":undefined} className={confirmRemove?"border-danger/40 text-danger hover:border-danger hover:bg-danger/10 hover:text-danger":undefined} disabled={!!selectionBusy || s.busy || !removableIds.length} title={t('downloads.selection.removeHint')} onClick={()=>void handleRemoveSelected()}><Trash2/>{t(confirmRemove?'downloads.selection.confirmRemove':'downloads.selection.removeRecords',{n:removableIds.length})}</Button>
        {confirmRemove?<Button type="button" variant="ghost" size="sm" data-slot="selection-remove-cancel" disabled={!!selectionBusy} onClick={()=>{setConfirmRemove(false);removeBtnRef.current?.focus()}}>{t('downloads.selection.cancelRemove')}</Button>:null}
      </div>
    </div>:null}
    {canSelect && selecting?<p id="selection-draft-hint" className="sr-only">{t('downloads.selection.draftHint')}</p>:null}
    {canSelect && selectionNotice?<div data-slot="download-selection-status" className={cn("text-xs wrap-anywhere",selectionNotice.tone==='danger'?"text-danger":"text-muted-foreground")}><p role="status">{selectionNotice.text}</p>{selectionNotice.draftId?<Button type="button" variant="outline" size="sm" onClick={async()=>{try{const r=await env.chrome.runtime.sendMessage({action:'POSTS_OPEN_MANAGER',id:selectionNotice.draftId});if(!r?.success)throw Error('POST_FAILED')}catch{setSelectionNotice(p=>p?{...p,text:t('downloads.selection.draftOpenFailed')+' '+t('downloads.selection.draftRetained')}:p)}}}>{t('downloads.selection.openDraft')}</Button>:null}</div>:null}
    {full && retained.count>0?<p data-slot="prepared-storage" className="text-xs text-muted-foreground" role="status">{t('downloads.preparedStorage',{n:retained.count,size:retained.unknown?t('downloads.sizeUnknown'):bytes(retained.bytes,lang)})}</p>:null}
    {full && s.retryOutcome?<p role="status" data-slot="retry-outcome" className={cn("text-sm",s.retryOutcome.refused?"text-danger":"text-muted-foreground")}>{t(s.retryOutcome.refused?'downloads.retryAllPartial':'downloads.retryAllDone',s.retryOutcome)}</p>:null}
    {full&&s.filters.status==='failed'?<p data-slot="retained-failures-hint" className="text-xs leading-5 text-muted-foreground">{t('overview.retainedFailuresHint')}</p>:null}
    {filtering && !jobs.length?<div role="status" data-slot="downloads-no-match" className="flex flex-wrap items-center justify-between gap-3 ml-surface p-4 text-sm text-muted-foreground"><span>{t('downloads.noMatch')}</span>{full?<Button type="button" variant="outline" size="sm" onClick={e=>{const list=e.currentTarget.closest('section');controller.setFilters({status:'all',q:'',media:'all'});list?.focus()}}>{t('downloads.resetFilters')}</Button>:null}</div>:null}
    {listError || retrying?<Alert variant={listError?"destructive":"default"} data-slot="downloads-error"><AlertDescription className="flex flex-wrap items-center gap-2">
      <span>{s.status!=='error' && retrying?t('downloads.loading'):t(listError)}</span>
      {s.status==='error' || retrying?<Button type="button" variant="outline" size="sm" aria-disabled={retrying} className="aria-disabled:opacity-50" onClick={retry}><RotateCcw/>{t('downloads.retryList')}</Button>:null}
    </AlertDescription></Alert>:null}
    {s.status==='loading'?<p className="flex items-center gap-2 text-xs text-muted-foreground"><Loader2 className="size-3.5 animate-spin motion-reduce:animate-none" aria-hidden="true"/>{t('downloads.loading')}</p>:null}
    {s.status==='ready' && !jobs.length && !batches.size && !filtering?<p data-slot="empty" className={cn("flex flex-col items-center gap-2.5 px-4 text-center text-sm text-muted-foreground",!full&&!overview?"py-8":"ml-surface py-8")}><span className="ml-sub flex size-11 items-center justify-center rounded-xl text-ring" aria-hidden="true"><Inbox className="size-5"/></span><span>{t('downloads.empty')}</span>{!overview?<span data-slot="quick-empty-hint" className="max-w-md text-xs leading-5">{t('quick.emptyHint')}</span>:null}</p>:null}
    {full&&stageKey>0?<div key={stageKey} className="ml-downloads-stage-enter">{stageBody}</div>:stageBody}
    {!overview&&jobs.length<matches.length?<MoreHistory shown={jobs.length} total={matches.length} onMore={moreHistory}/>:null}
  </section>
})
function DetailedBody({controller,focusId,visible}:{controller:ReturnType<typeof createDownloads>;focusId:string;visible:boolean}) {
  const [feedback]=useState(()=>{
    const {chrome,FB,navigator}=getEnv()
    return createFeedbackList({chrome,FB,navigator},{focusId,visible:false})
  })
  const records=useStoreValue(feedback.store,s=>s.records),unreadIds=useStoreValue(feedback.store,s=>s.unreadIds)
  const error=useStoreValue(feedback.store,s=>s.error),{msg}=useI18n()
  const visibleRef=useRef(visible);visibleRef.current=visible
  const updateVisibility=useCallback(()=>{
    const f=controller.store.getState().filters
    feedback.setVisible(visibleRef.current&&f.status==='all'&&!f.q.trim()&&(f.media||'all')==='all')
  },[controller,feedback])
  useEffect(()=>{
    const unsubscribe=(controller.view??controller.store).subscribe(updateVisibility)
    void feedback.start().catch(()=>{})
    return ()=>{unsubscribe();feedback.dispose()}
  },[controller,feedback,updateVisibility])
  useEffect(updateVisibility,[updateVisibility,visible])
  return <>{error?<Alert variant="destructive" className="mb-4"><AlertDescription>{msg(error)}</AlertDescription></Alert>:null}<Body controller={controller} feedback={feedback} records={records} unreadIds={unreadIds} focusId={focusId} visible={visible} full/></>
}
export function DownloadsPanel({full=false,overview=false,compactRecent=false,controller:external,focusId='',visible=true,headerActions,headerCount,onOpenOperation,hasDraft}:{controller?:ReturnType<typeof createDownloads>|null;overview?:boolean;compactRecent?:boolean;full?:boolean;focusId?:string;visible?:boolean;headerActions?:HTMLDivElement|null;headerCount?:HTMLDivElement|null;onOpenOperation?:(id:string)=>void | Promise<boolean>;hasDraft?:DraftMatch}) {
  const [owned,setOwned]=useState<ReturnType<typeof createDownloads>|null>(null)
  const c=external||owned
  useEffect(()=>{if(external)return;const controller=createDownloads({chrome:getEnv().chrome});setOwned(controller);void controller.load();return ()=>controller.dispose()},[external])
  return c?(full?<DetailedBody controller={c} focusId={focusId} visible={visible}/>:<Body controller={c} overview={overview} compactRecent={compactRecent} visible={visible} headerActions={headerActions} headerCount={headerCount} onOpenOperation={onOpenOperation} hasDraft={hasDraft}/>):null
}
