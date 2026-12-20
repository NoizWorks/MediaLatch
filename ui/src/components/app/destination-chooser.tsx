import {useEffect,useId,useLayoutEffect,useRef,useState,type KeyboardEvent,type ReactNode} from "react"
import {Check,ChevronDown,Cloud,KeyRound,LoaderCircle,Monitor,RefreshCw,Send,TriangleAlert} from "lucide-react"
import {Button} from "@/components/ui/button"
import {Label} from "@/components/ui/label"
import {Segmented} from "@/components/ui/segmented"
import {Select,SelectContent,SelectItem,SelectTrigger,SelectValue} from "@/components/ui/select"
import {StorageMark} from "@/components/app/storage-mark"
import {ChannelAvatar,ChannelPicker} from "@/components/app/telegram-channel"
import {useVKAccount} from "@/components/app/vk-account"
import {BACKENDS,capacityExact,capacityFigures,capacityView,formatCapacity,usable,type createCloud} from "@/core/cloud.js"
import {useI18n} from "@/hooks/use-i18n"
import {useStore} from "@/hooks/use-store"
import {cn} from "@/lib/utils"
import {getEnv} from "@/lib/env"

export type CloudController=ReturnType<typeof createCloud>

function PopupCloudMenu({id,label,title,selected,disabled,busy,trigger,children,onOpen,onChoose}:{id:string;label:string;title?:string;selected:boolean;disabled:boolean;busy:boolean;trigger:ReactNode;children:ReactNode;onOpen:()=>void;onChoose:(value:string)=>void}) {
  const button=useRef<HTMLButtonElement>(null),menu=useRef<HTMLDivElement>(null)
  const [open,setOpen]=useState(false)
  const typeahead=useRef({query:'',at:0})
  const focusLast=useRef(false)
  const items=(popup:HTMLDivElement|null)=>Array.from(popup?.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')??[])
  useLayoutEffect(()=>{
    if(!open)return
    const options=items(menu.current)
    const item=focusLast.current?options.at(-1):options.find(option=>option.getAttribute('aria-checked')==='true')??options[0]
    const target=item??menu.current
    target?.focus({preventScroll:true})
  },[open])
  const close=(restore:boolean)=>{
    menu.current?.hidePopover()
    if(restore)button.current?.focus({preventScroll:true})
  }
  const show=(last=false)=>{
    const anchor=button.current,popup=menu.current
    if(!anchor||!popup||disabled)return
    const rect=anchor.getBoundingClientRect()
    popup.style.setProperty('--cloud-top',rect.bottom+6+'px')
    popup.style.setProperty('--cloud-right',anchor.ownerDocument.documentElement.clientWidth-rect.right+'px')
    focusLast.current=last
    const showPopover=popup.showPopover as (options:{source:HTMLElement})=>void
    showPopover.call(popup,{source:anchor})
    typeahead.current={query:'',at:0}
    onOpen()
  }
  const navigate=(event:KeyboardEvent<HTMLDivElement>)=>{
    if(event.key==='Escape'||(event.key==='Tab'&&event.shiftKey)){
      event.preventDefault()
      event.stopPropagation()
      close(true)
      return
    }
    const options=items(menu.current),current=options.indexOf(event.target as HTMLButtonElement)
    if(event.key==='Enter'||event.key===' '){
      if(current>=0){event.preventDefault();if(!event.repeat)options[current].click()}
      return
    }
    if(event.altKey||event.ctrlKey||event.metaKey||!options.length)return
    const n=options.length
    let next=event.key==='Home'?options[0]:event.key==='End'?options[n-1]:
      event.key==='ArrowDown'?options[(current+1)%n]:event.key==='ArrowUp'?options[(current<0?n-1:current+n-1)%n]:undefined
    if(!next&&event.key.length===1){
      const now=performance.now(),key=event.key.toLocaleLowerCase()
      const query=now-typeahead.current.at<500?typeahead.current.query+key:key
      typeahead.current={query,at:now}
      const prefix=[...query].every(char=>char===key)?key:query
      next=Array.from({length:n},(_,i)=>options[(current+i+1)%n]).find(item=>item.textContent.trim().toLocaleLowerCase().startsWith(prefix))
    }
    if(next){event.preventDefault();next.focus()}
  }
  return <>
    <Button ref={button} id={id} type="button" variant="outline" size="sm" data-slot="destination-select" data-state={open?'open':'closed'} data-active={selected||undefined} disabled={disabled} aria-busy={busy} aria-label={label} title={title} aria-haspopup="menu" aria-expanded={open} aria-controls={id+'Menu'} popoverTarget={id+'Menu'} className="text-xs"
      onClick={event=>{event.preventDefault();if(open)close(true);else show()}}
      onKeyDown={event=>{
        if(!['Enter',' ','ArrowDown','ArrowUp'].includes(event.key))return
        event.preventDefault()
        if(event.repeat)return
        if(open){if(event.key==='Enter'||event.key===' ')close(true);else items(menu.current).at(event.key==='ArrowUp'?-1:0)?.focus()}
        else show(event.key==='ArrowUp')
      }}>{trigger}<ChevronDown data-slot="select-chevron" aria-hidden="true"/></Button>
    <div ref={menu} id={id+'Menu'} popover="auto" role={open?'menu':undefined} aria-labelledby={id} aria-hidden={!open} inert={!open} tabIndex={-1}
      className="ml-floating-surface ml-route-menu" data-quick-cloud-menu="" data-side="bottom" data-state={open?'open':'closed'} data-destination-menu={open||undefined}
      onBeforeToggle={event=>setOpen(event.newState==='open')} onKeyDown={navigate}
      onBlur={event=>{if(event.relatedTarget&&!event.currentTarget.contains(event.relatedTarget)&&event.relatedTarget!==button.current)close(false)}}
      onClick={event=>{
        const item=(event.target as Element).closest<HTMLButtonElement>('button[data-cloud-value]')
        if(!open||!item||item.disabled)return
        close(true)
        onChoose(item.dataset.cloudValue!)
      }}>{children}</div>
  </>
}

function PopupPostingPicker({providers,onManage,disabled}:{providers:any[];onManage?:()=>void;disabled:boolean}){
  const {t}=useI18n(),vk=useVKAccount('quick')
  const [choice,setChoice]=useState<string|undefined>(undefined),[busy,setBusy]=useState(false),[error,setError]=useState('')
  const ticket=useRef(0),saving=useRef(false)
  const telegram=providers.find(p=>p.id==='telegram'&&p.state==='connected')
  const vkChannels=vk.value.state==='connected'?vk.value.channels:[]
  const channels=[...(telegram?.channels||[]),...vkChannels]
  const active=channels.find(ch=>ch.id===(choice??telegram?.channel))
  const label=t('posting.popupTarget')+(active?' · '+active.label:'')
  const issue=error||vk.value.error
  const issueLabel=/^(?:VK_(?:AUTH|DESTINATION|RECONNECT|PERMISSION|ACCOUNT_CHANGED|CAPTCHA|RATE_LIMIT)|CLOUD_CHANNEL_INVALID)$/.test(issue)?'posting.error.'+issue:'posting.channelUnavailable'
  useEffect(()=>{
    const chrome=getEnv().chrome
    let live=true
    const load=async()=>{
      if(saving.current)return
      const current=++ticket.current
      try{
        const r=await chrome.runtime.sendMessage({action:'POSTS_POPUP_DESTINATION'})
        if(live&&current===ticket.current&&r?.success)setChoice(r.channel)
      }catch{}
    }
    const changed=(m:any,sender:any)=>{
      if(['CLOUD_CHANGED','POSTS_CHANGED'].includes(m?.action)&&sender?.id===chrome.runtime.id&&!sender.tab&&sender.url===chrome.runtime.getURL('background.js'))void load()
    }
    void load()
    chrome.runtime.onMessage?.addListener(changed)
    return()=>{live=false;chrome.runtime.onMessage?.removeListener(changed)}
  },[])
  async function select(channel:string){
    if(saving.current)return
    saving.current=true
    const current=++ticket.current
    setBusy(true);setError('')
    try{
      const r=await getEnv().chrome.runtime.sendMessage({action:'POSTS_POPUP_DESTINATION',channel})
      if(!r?.success){setError(r?.error||'POST_FAILED');return}
      if(current===ticket.current)setChoice(r.channel)
    }catch{setError('POST_FAILED')}finally{saving.current=false;setBusy(false)}
  }
  return <>{channels.length?<ChannelPicker channels={channels} value={active?.id} compact size="sm" activateSelected onManage={onManage}
    vkPins={vk.value.pins} onVKPin={async(channel,pinned)=>{if(!await vk.act('POSTS_VK_PIN',{channel,pinned}))throw Error('POST_FAILED')}}
    onSelect={select} disabled={disabled||busy||vk.busy} data-slot="quick-posting-target" aria-label={label} title={label} aria-busy={busy}
    className="text-xs"><span className="inline-flex min-w-0 items-center gap-1.5">{active?<ChannelAvatar channel={active} className="size-4 shrink-0"/>:<Send aria-hidden="true" className="size-4 shrink-0"/>}<span className="truncate leading-[1.35]">{active?.username?'@'+active.username:active?.label||t('posting.popupTarget')}</span></span></ChannelPicker>:null}
    {issue?<p role="status" data-slot="quick-posting-error" className="px-2 pb-1 text-xs text-warning">{t(issueLabel)}</p>:null}</>
}

/** A compact choice of where NEW saves go. Immediate (it is not part of the Saving / Embed drafts); an unusable choice says so and offers Manage or an explicit return to this PC. */
/** `scope` makes the control ids unique on a page that shows the chooser more than once (Storage and Saving). */
export function DestinationChooser({ cloud, onManage, compact = false, errors = true, scope = compact ? "quick" : "saving", localPreview }: { cloud: CloudController | null; onManage?: () => void; compact?: boolean; errors?: boolean; scope?: string; localPreview?: ReactNode }) {
  if (!cloud) return null
  return <Chooser cloud={cloud} onManage={onManage} compact={compact} errors={errors} scope={scope} localPreview={localPreview} />
}
function Chooser({ cloud, onManage, compact, errors, scope, localPreview }: { cloud: CloudController; onManage?: () => void; compact: boolean; errors: boolean; scope: string; localPreview?: ReactNode }) {
  const { t, msg, lang } = useI18n()
  const s: any = useStore(cloud.store)
  const name = (b: string) => t("cloud.name." + b)
  const ok = usable(s, s.backend)
  const cap = s.providers.find((p: any) => p.id === s.backend && p.state === "connected")?.capacity
  const cloudSelected=s.backend!=='local'
  const quotaProvider = compact && s.status === "ready" && ok && cloudSelected ? s.backend : ''
  const checkingQuota = !!s.capacityBusy[quotaProvider]
  const quota = capacityView(quotaProvider ? cap : undefined, { checking: checkingQuota, failedFor: s.capacityFailedFor[quotaProvider] })
  const quotaMessage = quotaProvider && !quota.figures ? t('cloud.capacity.'+quota.status) : ''
  useEffect(()=>{if(quotaProvider)void cloud.refreshSelectedCapacity()},[cloud,quotaProvider])
  const RouteGroup=compact?Segmented:'div'
  const state = s.providers.find((p: any) => p.id === s.backend)?.state || "disconnected"
  const loading = s.status === "loading"
  const destinations=BACKENDS.filter(b=>(!compact || b!=="local") && (b==="local" || usable(s,b) || b===s.backend))
  const hasConnectedCloud=compact && !loading && destinations.some(b=>usable(s,b))
  const disabled=loading || !!s.busy
  const destinationId=scope+"Destination"
  const manageLabel=<span className="inline-flex items-center gap-2"><KeyRound className="size-4" />{t("cloud.add")}</span>
  const options=destinations.map(b=>{
    const available=usable(s,b)
    const row=s.providers.find((p: any)=>p.id===b)
    const cached=compact&&row?.state==='connected'?capacityView(row.capacity,{checking:!!s.capacityBusy[b],failedFor:s.capacityFailedFor[b]}):null
    const quotaLabel=cached?.figures?t('cloud.capacity.freeShort',{free:formatCapacity(cached.figures.free,lang)}):cached?t('cloud.capacity.'+cached.status):''
    const content=<span className="inline-flex min-w-0 flex-1 items-center gap-2 [&_svg]:size-4 [&_img]:size-4">
      {compact?<span data-slot="route-provider-icon"><StorageMark provider={b}/></span>:<StorageMark provider={b}/>}
      <span className="min-w-0">{name(b)}{!available && row ? ` · ${t("cloud.state." + row.state)}` : ""}</span>
      {cached?<span data-slot="cloud-menu-quota" data-capacity={cached.status} className={cn("ml-auto max-w-[55%] text-right text-[11px] leading-4 tabular-nums",cached.figures&&!cached.note?"text-success":"text-muted-foreground")}>{quotaLabel}{cached.note?<span className="block text-[10px]">{t('cloud.capacity.'+cached.note)}</span>:null}</span>:null}
    </span>
    const unavailable=!available && b!==s.backend
    return compact?<button key={b} type="button" role="menuitemradio" aria-checked={s.backend===b} tabIndex={-1} data-state={s.backend===b?'checked':'unchecked'} data-cloud-value={b} disabled={unavailable} data-slot="select-item" className="relative flex w-full items-center text-left outline-none disabled:opacity-50">
      {content}
      {s.backend===b?<span data-slot="select-item-indicator" aria-hidden="true" className="absolute grid place-items-center"><Check className="size-4"/></span>:null}
    </button>:<SelectItem key={b} value={b} disabled={unavailable}>{content}</SelectItem>
  })
  if(s.status === "error")return <div data-slot="destination-chooser" role="alert" className="space-y-2 text-xs">
    <p>{t("cloud.loadFailed")}</p>
    <div className={compact ? "grid grid-cols-[auto_minmax(0,1fr)] gap-2 [&>button]:h-auto [&>button]:min-h-8 [&>button]:whitespace-normal" : "flex flex-wrap gap-2"} data-slot="destination-fallback-actions">
      <Button type="button" size="sm" variant="outline" onClick={() => void cloud.load()}><RefreshCw />{t("cloud.retry")}</Button>
      <Button type="button" size="sm" variant="outline" disabled={!!s.busy} onClick={() => void cloud.select("local")}><Monitor />{t("cloud.usePc")}</Button>
    </div>
  </div>
  return <div data-slot="destination-chooser" data-compact={compact ? "true" : undefined} className={cn("space-y-1.5", compact && "min-w-0")}>
    <RouteGroup {...(compact?{staticSelection:true}:{})} data-slot={compact?"quick-route":undefined} className={cn("flex min-w-0 flex-wrap items-center", compact ? "ml-quick-route gap-x-1.5 gap-y-1.5" : "gap-x-3 gap-y-1.5")}>
      <Label id={scope + "DestinationLabel"} htmlFor={scope + "Destination"} className={cn("shrink-0 font-semibold", compact ? "sr-only" : "text-[15px] leading-5")}>{t(compact ? "quick.destination" : "cloud.destination")}</Label>
      {compact?<Button type="button" size="sm" variant="outline" data-slot="route-local" className={cn("h-8 min-w-0 w-full gap-1 rounded-lg px-1.5 text-xs",!loading&&s.backend==='local'&&"ml-selected")} aria-label={t('cloud.name.local')} title={t('cloud.name.local')} aria-pressed={!loading&&s.backend==='local'} disabled={loading||!!s.busy} onClick={()=>void cloud.select('local')}><Monitor/>{t('quick.pc')}</Button>:null}
      {compact?<PopupPostingPicker providers={s.providers} onManage={onManage} disabled={loading||!!s.busy}/>:null}
      {compact?<PopupCloudMenu id={destinationId} label={t('quick.destination')+': '+(cloudSelected?name(s.backend):t('cloud.chooseCloud'))}
        title={cloudSelected?name(s.backend):undefined} selected={cloudSelected} disabled={disabled} busy={s.busy==="select"||loading}
        onOpen={async()=>{await cloud.load();void cloud.refreshStale()}}
        onChoose={value=>{if(value==='manage')onManage?.();else if(value!==s.backend)void cloud.select(value)}}
        trigger={<span key={s.backend} data-slot="cloud-route-label" className="inline-flex min-w-0 items-center gap-1.5 [&_svg]:size-4 [&_img]:size-4 [&_img]:shrink-0">{cloudSelected?<StorageMark provider={s.backend}/>:<Cloud aria-hidden="true" className="size-4 shrink-0"/>}<span className="truncate">{cloudSelected?t(s.backend==='mega'?'cloud.name.mega':'cloud.short.'+s.backend):t('quick.cloud')}</span></span>}>
        <div role="group">{options}</div>
        {onManage?<>{hasConnectedCloud?<div role="separator" data-slot="select-separator" className="h-px"/>:null}<button type="button" role="menuitem" tabIndex={-1} data-cloud-value="manage" data-slot="select-item" className="relative flex w-full items-center text-left outline-none">{manageLabel}</button></>:null}
      </PopupCloudMenu>:<Select value={s.backend} onValueChange={value=>value==="manage"?onManage?.():void cloud.select(value)} disabled={disabled}>
        <SelectTrigger id={destinationId} size="sm" data-slot="destination-select" aria-busy={s.busy==="select"||loading} className="h-10 min-w-0 max-w-full flex-1 basis-56 sm:max-w-xs">
          <SelectValue placeholder={name("local")}/>
        </SelectTrigger>
        <SelectContent side="bottom" collisionPadding={8} data-destination-menu>
          {options}
          {onManage?<SelectItem value="manage" className="mt-1 border-t border-sub-edge">{manageLabel}</SelectItem>:null}
        </SelectContent>
      </Select>}
      {s.busy === "select" ? <LoaderCircle data-slot={compact?"route-busy":undefined} aria-hidden="true" className="size-4 motion-safe:animate-spin text-muted-foreground" /> : null}
    </RouteGroup>
    {!compact ? <p className="text-xs leading-[18px] text-muted-foreground">{t("cloud.destinationHint")}</p> : null}
    {compact&&ok?<div data-slot="quick-route-status">
      {quotaProvider?<QuickQuota key={quotaProvider} figures={quota.figures} used={cap?.used} provider={quotaProvider} message={quotaMessage} note={quota.note} checking={checkingQuota} selecting={!!s.busy} onRefresh={()=>void cloud.refreshCapacity(quotaProvider)}/>
        :s.status==='ready'&&s.backend==='local'?localPreview:null}
    </div>:null}
    {s.status === "ready" && !ok ? <div role="status" data-slot="destination-unusable" className="space-y-1.5 rounded-lg border border-sub-edge bg-(--sub-to) p-2.5 text-xs leading-[18px]">
      <p className="flex items-start gap-1.5"><TriangleAlert aria-hidden="true" className="mt-0.5 size-3.5 shrink-0 text-warning" /><span>{t("cloud.needsConnect", { name: name(s.backend), state: t("cloud.state." + state) })}</span></p>
      <div className="flex flex-wrap gap-2">
        {onManage ? <Button type="button" size="sm" variant="outline" onClick={onManage}>{t("cloud.manage")}</Button> : null}
        <Button type="button" size="sm" variant="ghost" disabled={!!s.busy} onClick={() => void cloud.select("local")}><Monitor />{t("cloud.usePc")}</Button>
      </div>
    </div> : null}
    {errors && s.error ? <p role="alert" data-slot="cloud-error" className={cn("text-danger",compact?"wrap-anywhere px-3 pt-1 pb-2.5 text-[11.5px] leading-snug":"text-xs")}>{msg(s.error)}</p> : null}
  </div>
}

function QuickQuota({figures,used,provider,message,note,checking,selecting,onRefresh}:{figures:ReturnType<typeof capacityFigures>;used:number;provider:string;message:string;note:string;checking:boolean;selecting:boolean;onRefresh:()=>void}) {
  const {t,lang}=useI18n()
  const noteId=useId()
  const free=figures?formatCapacity(figures.free,lang):'',text=figures?t('cloud.capacity.free',{free,total:formatCapacity(figures.total,lang)}):'',end=text.indexOf(free)+free.length
  const disabled=checking || selecting
  const label=t('cloud.capacity.refresh',{name:t('cloud.name.'+provider)})
  const warning=note?t('cloud.capacity.'+note):''
  return <div data-slot="quick-quota" data-has-warning={warning ? "true" : undefined} data-tone={figures?(figures.ratio>=.95?'critical':figures.ratio>=.8?'warning':'ok'):undefined}>
    <div data-slot="quick-quota-copy" role="status">
      {figures?<>
        <div data-slot="quick-quota-line">
          <span data-slot="quick-quota-dot" aria-hidden="true"/>
          <p data-slot="destination-capacity" className="truncate" title={text}><strong>{text.slice(0,end)}</strong><span>{text.slice(end)}</span></p>
          <span data-slot="quick-quota-meta">
            <span data-slot="quick-quota-used">{t('cloud.capacity.usedShort',{used:formatCapacity(used,lang)})}</span>
            <span role="meter" data-slot="quick-quota-meter" aria-label={t('cloud.name.'+provider)} aria-valuemin={0} aria-valuemax={100} aria-valuenow={figures.ratio*100} aria-valuetext={t('cloud.capacity.meter',{used:capacityExact(used,lang),total:capacityExact(figures.total,lang)})}><span style={{transform:figures.ratio>0?`scaleX(max(${figures.ratio}, var(--quota-min-scale)))`:'scaleX(0)'}}/></span>
          </span>
        </div>
        {warning?<div data-slot="quick-quota-warning-row"><span id={noteId} data-slot="quick-quota-warning"><TriangleAlert aria-hidden="true" className="size-3 shrink-0"/>{warning}</span></div>:null}
        {checking?<span className="sr-only">{t('cloud.capacity.checking')}</span>:null}
      </>:<p data-slot="destination-capacity-status" className="truncate text-muted-foreground" title={message}>{message}</p>}
    </div>
    <Button type="button" size="icon-xs" variant="ghost" data-slot="quick-quota-refresh" className="shrink-0" aria-label={label} aria-describedby={warning?noteId:undefined} title={label} aria-busy={checking} aria-disabled={disabled} onClick={()=>{if(!disabled)onRefresh()}}>
      {checking?<LoaderCircle aria-hidden="true" className="motion-safe:animate-spin"/>:<RefreshCw aria-hidden="true"/>}
    </Button>
  </div>
}

export function ChannelChooser({cloud,s,scope}:{cloud:CloudController;s:any;scope:string}) {
  const {t}=useI18n(),p=s.providers.find((p:any)=>p.id==='telegram')
  if(p?.state!=='connected')return null
  if(!p.channels?.length)return <div className="flex min-w-0 items-center gap-2"><p className="text-xs text-muted-foreground">{t('cloud.telegram.noWritable')}</p><Button type="button" size="icon-sm" variant="ghost" disabled={s.channelsBusy} aria-label={t('cloud.telegram.refreshChannels')} onClick={()=>void cloud.refreshChannels(true)}><RefreshCw aria-hidden="true"/></Button></div>
  const stacked=scope==='storage'
  return <div data-slot="telegram-channel" className={cn("min-w-0 gap-x-2 gap-y-1.5",stacked?"grid grid-cols-[minmax(0,1fr)_auto] items-center":"flex items-center")}>
    <Label htmlFor={scope+'Channel'} className={cn("text-xs leading-4",stacked&&"col-span-full")}>{t('cloud.telegram.channel')}</Label>
    <ChannelPicker id={scope+'Channel'} channels={p.channels} value={p.channel} onSelect={v=>void cloud.selectChannel(v)} disabled={!!s.busy} size={stacked?'default':'sm'} className={cn("min-w-0 flex-1 text-xs",stacked&&"w-full")}/>
    <Button type="button" size={stacked?'icon':'icon-sm'} variant="ghost" disabled={s.channelsBusy} aria-label={t('cloud.telegram.refreshChannels')} onClick={()=>void cloud.refreshChannels(true)}><RefreshCw aria-hidden="true"/></Button>
  </div>
}
