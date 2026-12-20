import {useEffect,useRef,useState,type ReactNode} from 'react'
import {ChartColumn, Clock, Database, Download, FolderOpen, Images, RefreshCw, LoaderCircle, Trash2} from 'lucide-react'
import {DisclosureSummary} from '@/components/ui/disclosure-summary'
import {Button} from '@/components/ui/button'
import {Alert, AlertDescription} from '@/components/ui/alert'
import {Select, SelectContent, SelectItem, SelectTrigger, SelectValue} from '@/components/ui/select'
import {HelpTip} from '@/components/ui/help-tip'
import {useI18n} from '@/hooks/use-i18n'
import {useStore} from '@/hooks/use-store'
import {formatBytes as bytes} from '@/core/present.js'
import {formatCapacity} from '@/core/cloud.js'
import {createStatistics, PREVIEW_LIMITS} from '@/core/statistics.js'

type StatisticsController=ReturnType<typeof createStatistics>
type CacheUsage=Awaited<ReturnType<StatisticsController['cache']>>
const backupKinds=[{kind:'statistics',Icon:ChartColumn},{kind:'history',Icon:Clock}] as const

function PreviewCache({controller,active,cache,onCacheChange}:{controller:StatisticsController;active:boolean;cache:CacheUsage|null;onCacheChange:(cache:CacheUsage)=>void}) {
  const {t,lang,plural}=useI18n()
  const [position,setPosition]=useState(0),[busy,setBusy]=useState(false),[error,setError]=useState(false)
  const [limitOpen,setLimitOpen]=useState(false)
  const pending=useRef(false),ticket=useRef(0)
  useEffect(()=>()=>{ticket.current++},[])
  const inspect=async(clear=false,limit:number|null|undefined=undefined)=>{
    if(pending.current || clear && cache?.count===0)return
    pending.current=true;setBusy(true);setError(false)
    const version=++ticket.current
    try {
      const result=await controller.cache(clear,limit)
      if(ticket.current===version){onCacheChange(result);setPosition(PREVIEW_LIMITS.indexOf(result.limit))}
    } catch {
      if(ticket.current===version)setError(true)
      // Persistence can succeed before IndexedDB pruning fails. Re-read the committed preference.
      if(limit!==undefined)try{const result=await controller.cache();if(ticket.current===version){onCacheChange(result);setPosition(PREVIEW_LIMITS.indexOf(result.limit))}}catch{}
    } finally {pending.current=false;if(ticket.current===version)setBusy(false)}
  }
  useEffect(()=>{if(active)void inspect()},[active,controller]) // One real usage read per disclosure opening.
  const choose=(next:number)=>{if(pending.current || !cache)return;setPosition(next);if(PREVIEW_LIMITS[next]!==cache.limit)void inspect(false,PREVIEW_LIMITS[next])}
  const limitText=(value:number|null)=>value===null?t('data.cacheUnlimited'):formatCapacity(value*1024*1024,lang)
  const statusText=cache?`${bytes(cache.originalBytes,lang)} · ${plural('count.item',cache.count)} · ${t('data.cacheAgeShort')}`:error?'—':t('stats.loading')
  return <section className="ml-cache-panel" data-slot="preview-cache" aria-busy={busy}>
    <div className="ml-cache-heading">
      <span className="ml-backup-icon" aria-hidden="true"><Images className="size-4"/></span>
      <div className="min-w-0">
        <h3>{t('data.cacheTitleShort')}</h3>
        <p className="mt-0.5 text-xs leading-4 text-muted-foreground tabular-nums wrap-anywhere" role="status" data-slot="cache-status" aria-label={cache?`${t('data.cacheLimit')}: ${limitText(cache.limit)} · ${bytes(cache.originalBytes,lang)} · ${t('data.cacheSize',{n:cache.count,size:bytes(cache.bytes,lang)})}`:undefined}>{statusText}</p>
      </div>
    </div>
    <div className="ml-cache-controls max-w-full flex-wrap justify-end">
      <Select value={String(position)} open={limitOpen} onOpenChange={open=>{if(!open || !pending.current)setLimitOpen(open)}} onValueChange={value=>choose(Number(value))} disabled={!cache}>
        <SelectTrigger id="previewCacheLimit" data-slot="preview-cache-limit" size="sm" className="ml-cache-limit-control" aria-label={`${t('data.cacheLimit')}: ${limitText(PREVIEW_LIMITS[position])}`} aria-describedby="previewCacheSafety" aria-disabled={busy || !cache} title={limitText(PREVIEW_LIMITS[position])}><SelectValue>{PREVIEW_LIMITS[position]===null?'∞':limitText(PREVIEW_LIMITS[position])}</SelectValue></SelectTrigger>
        <SelectContent position="popper" side="bottom" align="end" sideOffset={6} collisionPadding={8} scrollButtons={false} data-slot="cache-limit-menu" className="min-w-48 text-xs">
          {PREVIEW_LIMITS.map((limit:number|null,i:number)=><SelectItem key={limit ?? 'unlimited'} value={String(i)} data-cache-limit={i}>{limitText(limit)}</SelectItem>)}
        </SelectContent>
      </Select>
      <Button type="button" variant="ghost" size="icon-xs" className="ml-cache-action size-8" data-slot="cache-refresh" aria-disabled={busy} aria-label={t('data.cacheInspect')} onClick={()=>void inspect()}>{busy?<LoaderCircle className="motion-safe:animate-spin"/>:<RefreshCw/>}</Button>
      <Button type="button" variant="ghost" size="sm" aria-describedby="previewCacheSafety" aria-disabled={busy || cache?.count===0} className="ml-cache-action h-8 px-[10px] text-xs aria-disabled:opacity-50" data-slot="cache-clear" aria-label={t('data.cacheClear')} onClick={()=>void inspect(true)}>{t('data.cacheClearShort')}</Button>
    </div>
    <p id="previewCacheSafety" className="sr-only">{t('data.cachePolicy')}</p>
    {error?<p className="basis-full text-xs text-danger" role="alert">{t('data.cacheFailed')}</p>:null}
  </section>
}

export function LocalData({controller,active,onRestored,children}:{controller:StatisticsController;active:boolean;onRestored:()=>void;children?:ReactNode}) {
  const s=useStore(controller.store),{t,lang,plural}=useI18n(),inputs=useRef<Record<string,HTMLInputElement|null>>({})
  const [open,setOpen]=useState(true)
  const [cache,setCache]=useState<CacheUsage|null>(null)
  const [confirm,setConfirm]=useState(false)
  const clearRef=useRef<HTMLButtonElement>(null)
  useEffect(()=>{
    if(!active || !open){setConfirm(false);return}
    if(!confirm)return
    const timer=setTimeout(()=>{
      if(document.activeElement?.getAttribute('data-slot')==='statistics-clear-cancel')clearRef.current?.focus()
      setConfirm(false)
    },4000)
    return ()=>clearTimeout(timer)
  },[active,open,confirm])
  const prepare=async(kind:string,file?:File)=>{
    if(!file)return
    try { if(file.size>32*1024*1024)throw Error(); await controller.prepareRestore(kind,await file.text()) }
    catch { controller.transferError() }
  }
  const download=async(kind:string)=>{
    const text=await controller.exportData(kind);if(!text)return
    try { const url=URL.createObjectURL(new Blob([text],{type:'application/json'})),a=document.createElement('a');a.href=url;a.download=`medialatch-${kind}-${new Date().toISOString().slice(0,10)}.json`;document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),60000) }
    catch { controller.transferError() }
  }
  return <div className="ml-disclosure-shell relative" data-slot="local-data-shell">
    <details open={open} className="ml-surface" data-slot="local-data" onToggle={e=>setOpen(e.currentTarget.open)}>
    <DisclosureSummary icon={<Database/>} aria-label={t('data.title')} className="min-h-11 px-4 py-2 [&>span:first-child]:size-6">
      <span className="ml-backup-title-row">
        <span className="min-w-0 wrap-anywhere">{t('data.title')}</span>
      </span>
    </DisclosureSummary>
    <div className="@container/backups border-t border-sub-edge px-4 py-4" aria-busy={s.transferBusy}>
      <p className="ml-backup-intro sr-only" title={t('data.hint')} aria-label={t('data.hint')}>{t('data.hintCompact')}</p>
      <div className="ml-backup-grid" data-slot="backup-cards">
        {backupKinds.map(({kind,Icon})=><section key={kind} className="ml-backup-card" data-backup={kind}>
          <div className="ml-backup-tile-head">
          <span className="ml-backup-icon" aria-hidden="true"><Icon className="size-4"/></span>
          <h3 title={t('data.'+kind)}>{t('data.'+kind)}</h3>
          </div>
          <p className="ml-backup-description sr-only">{t('data.'+kind+'Short')}</p>
          <div className={kind==='statistics'?"ml-backup-actions ml-backup-actions-stats":"ml-backup-actions"}>
            <Button type="button" variant="outline" size="sm" className="ml-backup-export" aria-label={`${t('data.export')} · ${t('data.'+kind)}`} disabled={s.transferBusy} onClick={()=>void download(kind)}><Download/>{t('data.exportShort')}</Button>
            <label className="ml-backup-import">
              <FolderOpen className="size-4 shrink-0" aria-hidden="true"/>{t('data.importShort')}
              <input ref={el=>{inputs.current[kind]=el}} type="file" accept="application/json,.json" aria-label={`${t('data.import')} · ${t('data.'+kind)}`} className="absolute inset-0 size-full cursor-pointer opacity-0" disabled={s.transferBusy} onChange={e=>{const file=e.currentTarget.files?.[0];e.currentTarget.value='';void prepare(kind,file)}}/>
            </label>
            {kind==='statistics'?<>
              <Button
                ref={clearRef}
                type="button"
                variant="ghost"
                size="sm"
                className={confirm?"ml-backup-clear ml-backup-clear-confirm":"ml-backup-clear"}
                aria-label={t(confirm?'statistics.confirmClear':'statistics.clear')}
                title={t('statistics.clear')}
                disabled={s.clearing || s.transferBusy}
                data-slot={confirm?'statistics-clear-confirm':'statistics-clear'}
                onClick={()=>{if(!confirm){setConfirm(true);return}setConfirm(false);void controller.clear()}}
              >
                <Trash2 className="shrink-0"/>{t(confirm?'statistics.confirmClear':'statistics.clearShort')}
              </Button>
              {confirm?<Button type="button" variant="ghost" size="sm" className="ml-backup-cancel" data-slot="statistics-clear-cancel" onClick={()=>{setConfirm(false);clearRef.current?.focus()}}>{t('statistics.cancelClear')}</Button>:null}
            </>:null}
          </div>
        </section>)}
        {children}
        <PreviewCache controller={controller} active={active && open} cache={cache} onCacheChange={setCache}/>
      </div>
      {active&&s.error==='statistics.clearFailed'?<Alert variant="destructive" role="alert" className="mt-3"><AlertDescription>{t(s.error)}</AlertDescription></Alert>:null}
      <p role="status" className="empty:hidden mt-3 text-xs text-muted-foreground">{s.cleared?t('statistics.cleared'):''}</p>
      {s.pendingRestore?<div className="ml-sub mt-3 space-y-2 p-3" data-slot="data-confirm">
        <p className="text-sm">{t(s.pendingRestore.kind==='statistics'?'data.confirmStats':'data.confirmHistory',{n:s.pendingRestore.count})}</p>
        <div className="flex flex-wrap gap-2"><Button type="button" size="sm" disabled={s.transferBusy} onClick={()=>{void controller.restoreData().then(ok=>{if(ok){onRestored();inputs.current[s.pendingRestore!.kind]?.focus()}})}}>{t(s.pendingRestore.kind==='statistics'?'data.replace':'data.add')}</Button><Button type="button" variant="outline" size="sm" disabled={s.transferBusy} onClick={()=>{const kind=s.pendingRestore!.kind;controller.cancelRestore();inputs.current[kind]?.focus()}}>{t('data.cancel')}</Button></div>
      </div>:null}
      {s.transferError?<Alert variant="destructive" role="alert" className="mt-3"><AlertDescription>{t(s.transferError)}</AlertDescription></Alert>:null}
      <p role="status" className="empty:hidden mt-3 text-xs text-muted-foreground">{s.transferBusy?t('data.working'):s.transferStatus?t(s.transferStatus):''}</p>
    </div>
  </details>
  <div className="ml-disclosure-addon">
    <HelpTip label={t('data.title')} triggerSlot="local-data-help-trigger" contentSlot="local-data-help" align="end" scrollable>
      <p>{t('data.hint')}</p>
      <dl className="mt-2 space-y-2 border-t border-sub-edge pt-2">
        {backupKinds.map(({kind})=><div key={kind}>
          <dt className="font-semibold">{t('data.'+kind)}</dt>
          <dd>{t('data.'+kind+'Summary')}</dd>
        </div>)}
        <div>
          <dt className="font-semibold">{t('settings.transferShort')}</dt>
          <dd><p>{t('settings.transferHint')}</p><p>{t('settings.importDrop')}</p></dd>
        </div>
        <div>
          <dt className="font-semibold">{t('data.cacheTitleShort')}</dt>
          <dd className="space-y-1">
            <p>{t('data.cachePolicy')}</p>
            {cache?<><div className="ml-cache-help-heading">
              <p className="ml-cache-readout" data-slot="cache-usage"><strong>{bytes(cache.originalBytes,lang)}</strong><span> · {plural('count.item',cache.count)}</span></p>
              <span className="ml-cache-age">{t('data.cacheAgeShort')}</span>
            </div><p className="tabular-nums">{t('data.cacheThumbnailUsage',{size:bytes(cache.thumbnailBytes,lang)})}</p></>:null}
          </dd>
        </div>
      </dl>
    </HelpTip>
  </div>
  </div>
}
