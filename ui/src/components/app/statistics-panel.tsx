import { memo, useCallback, useEffect, useRef, useState } from "react"
import {createPortal} from "react-dom"
import { Popover as PopoverPrimitive } from "radix-ui"
import {DownloadsPanel} from "@/components/app/downloads-panel"
import {RoutingSummary,VolumeSummary} from "@/components/app/overview-summary"
import {createDownloads} from "@/core/downloads.js"
import type {DownloadJob} from "../../../../lib/download_contracts"
import type {SettingsController} from "@/components/app/settings-panels"
import {ArrowUpRight, ChartColumn, ChevronDown, CirclePause, Trash2 } from "lucide-react"
import { Alert, AlertDescription } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible"
import { Label } from "@/components/ui/label"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Switch } from "@/components/ui/switch"
import { Skeleton } from "@/components/ui/skeleton"
import { StatsCard } from "@/components/app/stats-card"
import { SiteMark } from "@/components/app/site-mark"
import { type createStatistics, topSites } from "@/core/statistics.js"
import { formatBytes, statsView } from "@/core/present.js"
import { useI18n } from "@/hooks/use-i18n"
import { useStore, useStoreValue } from "@/hooks/use-store"
import { getEnv } from "@/lib/env"
import { SectionHeader } from "@/components/app/section"
import { ActivityPanel } from "@/components/app/activity-panel"
import { ProjectSupport } from "@/components/app/project-support"
import { useActionNotification } from "@/components/app/action-notifications"

/* eslint-disable @typescript-eslint/no-explicit-any */
const RecentDownloads=memo(DownloadsPanel)
const NO_DOWNLOADS={getState:()=>({jobs:[] as DownloadJob[]}),subscribe:()=>()=>{}}
type OverviewProps={settings:SettingsController;downloads:ReturnType<typeof createDownloads>|null;preferences:Record<string,any>|null|undefined;volumeHost:HTMLDivElement|null;wide:boolean;visible:boolean;section?:string;supportActive?:boolean;supportAllowed?:boolean;onNavigate:(section:string)=>void}
function Body({controller,settings,downloads,preferences,volumeHost,wide,visible,onNavigate,section,supportActive=false,supportAllowed=false}:OverviewProps & {controller:ReturnType<typeof createStatistics>}) {
  const state = useStore(controller.store)
  const hasTransfers=useStoreValue(downloads?(downloads.view??downloads.store):NO_DOWNLOADS,s=>s.jobs.some(j=>!['complete','failed','cancelled','queued'].includes(j.state)))
  const openDownloads=useCallback(()=>onNavigate('downloads'),[onNavigate])
  const pendingFailureFocus=useRef(false)
  const failureFrame=useRef(0)
  const cancelFailureFocus=useCallback(()=>{if(failureFrame.current){getEnv().window.cancelAnimationFrame?.(failureFrame.current);failureFrame.current=0}},[])
  const focusFailedFilter=useCallback(()=>{
    cancelFailureFocus()
    const win=getEnv().window
    let tries=0
    const attempt=()=>{
      failureFrame.current=0
      const target=win.document.querySelector('[data-slot="downloads-failed-filter"]') as HTMLElement | null
      if(target && !target.closest('[hidden],[inert]')){pendingFailureFocus.current=false;target.focus();return}
      if(++tries<20)failureFrame.current=win.requestAnimationFrame(attempt)
      else pendingFailureFocus.current=false
    }
    failureFrame.current=win.requestAnimationFrame(attempt)
  },[cancelFailureFocus])
  useEffect(()=>cancelFailureFocus,[cancelFailureFocus])
  useEffect(()=>{if(section==='downloads' && pendingFailureFocus.current)focusFailedFilter()},[section,focusFailedFilter])
  const { t, lang } = useI18n()
  const siteOptionLabel=(id:string)=>{const key='statistics.site.'+id,localized=t(key);return localized===key?id:localized}
  const sites: Record<string, any> = state.sites
  // A site view shows only that site's bucket: a missing bucket is an error, never the all-sites figures under a site label.
  const view: any = statsView(getEnv().FB, state.site === "all" ? state.stats : sites[state.site], state.status === "loading" ? "loading" : state.status === "error" ? "error" : "ok", state.enabled, lang)
  const totalSaved = view.highlights?.find((entry: {key:string}) => entry.key === 'saved')?.value ?? 0
  if (view.state === "empty" && state.site !== "all") view.message = t("statistics.emptySite")
  const showPaused = Boolean(view.disabledNote) && view.state !== "loading" && view.state !== "error"
  return <section className="@container/overview space-y-2" data-slot="statistics">
    <SectionHeader
      icon={<ChartColumn/>}
      title={t("overview.title")}
      description={
        <span className="ml-overview-subtitle-stack" data-paused={showPaused ? "true" : "false"}>
          <span className="ml-overview-subtitle-default" aria-hidden={showPaused || undefined}>
            {t("overview.subtitle")}
          </span>
          <span
            className="ml-overview-subtitle-paused"
            aria-hidden={!showPaused || undefined}
            title={showPaused ? view.disabledNote : undefined}
          >
            <CirclePause className="size-3.5 shrink-0" aria-hidden="true" />
            {showPaused
              ? <span data-slot="disabled-note" className="min-w-0 wrap-anywhere">{view.disabledNote}</span>
              : <span className="min-w-0 wrap-anywhere">{t("statistics.disabled")}</span>}
          </span>
        </span>
      }
    >
      <div className="ml-sub flex max-w-full flex-wrap items-center gap-x-3 gap-y-2 rounded-xl px-3 py-1.5" data-slot="statistics-toolbar">
        <div className="flex max-w-full min-w-0 items-center gap-2.5" data-slot="statistics-site">
          <Label htmlFor="statisticsSite" className="shrink-0 text-sm font-normal text-muted-foreground">{t("statistics.site")}</Label>
          <Select value={state.site} disabled={!Object.keys(sites).length} onValueChange={v => controller.selectSite(v)}>
            <SelectTrigger id="statisticsSite" size="sm" className="min-w-0 max-w-full sm:w-[150px]"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="all">{t("statistics.site.all")}</SelectItem>
              {Object.keys(sites).filter(id => sites[id].total > 0 || id === state.site).map(id => <SelectItem key={id} value={id}>{siteOptionLabel(id)}</SelectItem>)}
            </SelectContent>
          </Select>
        </div>
        <div className="flex min-w-0 items-center gap-2.5">
          <Label htmlFor="statisticsEnabled" className="cursor-pointer text-sm">{t("statistics.record")}</Label>
          <Switch id="statisticsEnabled" checked={state.enabled} disabled={!state.prefReady || state.saving} onCheckedChange={v => { void controller.setEnabled(v) }} />
        </div>
        <span aria-hidden="true" className="hidden h-4 w-px shrink-0 bg-sub-edge sm:block" />
        <OverviewClearButton controller={controller} disabled={state.clearing || state.transferBusy} clearing={state.clearing} cleared={state.cleared} />
      </div>
    </SectionHeader>
    <StatsCard view={view} onShowFailures={downloads?()=>{downloads.setFilters({status:'failed',q:'',media:'all'});pendingFailureFocus.current=true;onNavigate('downloads');if(section===undefined || section==='downloads')focusFailedFilter()}:undefined}>{details=>
      <div className="grid items-start gap-3 xl:grid-cols-2" data-slot="overview-columns">
        <div className="flex min-w-0 flex-col gap-2" data-slot="overview-summary-column">
          <div className="ml-surface min-w-0" data-slot="overview-activity-card">
            <ActivityPanel enabled={state.enabled} site={state.site} status={state.status} activity={state.activity} totalSaved={totalSaved}/>
            <TopSites sites={sites} selectedSite={state.site} details={details} onSelect={id=>controller.selectSite(id)}/>
          </div>
          <RoutingSummary settings={settings} preferences={preferences} active={visible} onNavigate={onNavigate}/>
        </div>
        <div className="flex min-w-0 flex-col gap-2" data-slot="overview-downloads-column">
          {downloads && visible?<div className="ml-surface flex min-w-0 flex-col" data-slot="overview-queue-card">
            <RecentDownloads controller={downloads} overview visible={visible&&hasTransfers} compactRecent={preferences?.overviewCompactDownloads===true} onOpenOperation={openDownloads}/>
            <footer className="mt-auto flex min-h-10 shrink-0 items-center justify-end border-t border-sub-edge px-3 py-1" data-slot="overview-queue-footer">
              <Button type="button" variant="ghost" size="sm" onClick={()=>onNavigate('downloads')}>{t('overview.viewAllDownloads')}<ArrowUpRight aria-hidden="true"/></Button>
            </footer>
          </div>:null}
        </div>
      </div>
    }</StatsCard>
    {/* Saved volume lives under the section navigation on wide pages (every section); narrow pages show it here only. */}
    {wide?(volumeHost?createPortal(<VolumeSummary compact target={section==='downloads'?'saving':'downloads'} stats={state.stats} recording={state.enabled} onNavigate={onNavigate}/>,volumeHost):null):<VolumeSummary stats={state.stats} recording={state.enabled} onNavigate={onNavigate}/>}
    {state.imported ? <p className="text-xs text-muted-foreground">{t("statistics.imported", { n: state.imported })}</p> : null}
    {state.error&&(state.error!=='statistics.clearFailed'||visible)&&!(view.state === "error" && state.error === "statistics.loadFailed") ? <Alert variant="destructive" role="alert"><AlertDescription>{t(state.error)}</AlertDescription></Alert> : null}
    <ProjectSupport downloads={downloads} active={supportActive} allowed={visible && supportAllowed} />
  </section>
}
// Use one denominator for the entire ranking, including sites below the visible top five.
function TopSites({ sites, selectedSite, details, onSelect }: { sites:Record<string,any>; selectedSite:string; details:React.ReactNode; onSelect: (id: string) => void }) {
  const [open,setOpen]=useState(false)
  const { t, plural, locale, lang } = useI18n()
  const all = topSites(sites, Infinity)
  const savedTotal = all.reduce((total,row)=>total+row.saved,0)
  const knownBytesOf = (id:string)=>{const n=sites[id]?.size?.knownBytes;return Number.isFinite(n) && n>=0?n:null}
  const measuredOf = (id:string,saved:number)=>{const m=sites[id]?.size?.measuredCount;return knownBytesOf(id)!==null && Number.isFinite(m) && m>0?Math.min(saved,m):0}
  const byteTotal = all.reduce((total,row)=>total+(knownBytesOf(row.id) || 0),0)
  const byVolume = byteTotal>0 && all.every(row=>measuredOf(row.id,row.saved)===row.saved)
  const rows = (byVolume ? [...all].sort((a,b)=>(knownBytesOf(b.id) || 0)-(knownBytesOf(a.id) || 0) || b.saved-a.saved || a.id.localeCompare(b.id)) : all).slice(0,5)
  return <Collapsible open={open} onOpenChange={setOpen} data-slot="top-sites" className="space-y-1.5 border-t border-sub-edge px-4 py-2">
    <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
      <h3 className="min-w-0 text-[15px] leading-5 font-semibold">{t("overview.platforms")}</h3>
      {details?<CollapsibleTrigger asChild><Button type="button" size="xs" variant="outline" className="shrink-0" data-slot="platform-details-toggle">{t('stats.details')}<ChevronDown aria-hidden="true" data-slot="disclosure-chevron"/></Button></CollapsibleTrigger>:null}
    </div>
    {!rows.length?<p className="py-2 text-xs text-muted-foreground">{t('overview.platformEmpty')}</p>:null}
    {rows.length?<>
      <p className="sr-only" data-slot="platform-share-basis">{t(byVolume?'overview.shareVolume':'overview.shareFiles')}</p>
      <ol className="grid gap-y-1 text-sm">{rows.map(row => {
        const knownBytes=knownBytesOf(row.id)
        const measuredCount=measuredOf(row.id,row.saved)
        const rawShare=byVolume?((knownBytes || 0)/byteTotal):(savedTotal>0?row.saved/savedTotal:0)
        const share=Number.isFinite(rawShare)?Math.max(0,Math.min(1,rawShare)):0
        const percent=share.toLocaleString(locale,{style:'percent',maximumFractionDigits:1})
        const key='statistics.site.'+row.id
        const localized=t(key)
        const site=row.id==='x'?'x.com':localized===key?row.id:localized
        const selected=selectedSite===row.id
        return <li key={row.id} className="min-w-0">
          <button type="button" className={selected?"ml-sub ml-selected w-full text-left":"ml-sub w-full text-left"} data-slot="platform-row" data-site={row.id} data-selected={selected?"true":undefined} aria-current={selected?"true":undefined} aria-label={`${t('statistics.topSiteOpen',{site,n:row.saved.toLocaleString(locale)})} · ${t(byVolume?'overview.shareVolume':'overview.shareFiles')} ${percent}`} onClick={()=>onSelect(row.id)}>
            <span className="flex min-w-0 flex-wrap items-center justify-between gap-x-2 gap-y-1">
              <span className="flex min-w-0 flex-1 items-center gap-2"><SiteMark site={row.id} className="size-[22px] shrink-0" /><span className="flex min-w-0 flex-wrap items-baseline gap-x-1.5 gap-y-0.5"><span className="min-w-0 font-semibold wrap-anywhere">{site}</span><span className="whitespace-nowrap text-xs font-normal text-muted-foreground tabular-nums" data-slot="platform-files">· {row.saved.toLocaleString(locale)} {plural('stats.files',row.saved)}</span></span></span>
              <span className="ml-auto flex shrink-0 flex-wrap items-center justify-end gap-1.5 text-xs tabular-nums text-muted-foreground">
                {measuredCount>0?<span className="font-semibold text-foreground" data-slot="platform-volume">{measuredCount<row.saved?'≥ ':''}{formatBytes(knownBytes!,lang)}</span>:null}
                <span className="ml-platform-share" data-zero={share===0}>{percent}</span>
              </span>
            </span>
            <span className="ml-track block h-1 overflow-hidden rounded-full" aria-hidden="true"><span data-slot="stat-bar" className="ml-bar block h-full rounded-full" style={{width:`${share*100}%`}}/></span>
          </button>
        </li>
      })}</ol>
    </>:null}
    {details?<CollapsibleContent forceMount hidden={!open} data-slot="stats-details-disclosure">{details}</CollapsibleContent>:null}
  </Collapsible>
}
const OverviewClearButton = memo(function OverviewClearButton({
  controller,
  disabled,
  clearing,
  cleared,
}: {
  controller: ReturnType<typeof createStatistics>
  disabled: boolean
  clearing: boolean
  cleared: boolean
}) {
  const { t } = useI18n()
  const notify = useActionNotification()
  const clearedHere = useRef(false)
  useEffect(() => {
    if (!clearedHere.current || clearing) return
    clearedHere.current = false
    if (cleared) notify(t("statistics.cleared"))
  }, [clearing, cleared, notify, t])
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          data-slot="overview-statistics-clear"
          className="ml-stats-clear-trigger size-8 rounded-lg"
          disabled={disabled}
          aria-label={t("statistics.clear")}
          title={t("statistics.clear")}
        >
          <Trash2 aria-hidden="true" />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" collisionPadding={12} aria-label={t("statistics.clear")} data-slot="overview-statistics-clear-dialog">
        <p className="wrap-anywhere text-xs leading-5">{t("statistics.confirmClear")}</p>
        <div className="mt-3 flex flex-wrap justify-end gap-2">
          <PopoverPrimitive.Close asChild>
            <Button type="button" variant="outline" size="sm" data-slot="overview-statistics-clear-cancel">{t("data.cancel")}</Button>
          </PopoverPrimitive.Close>
          <PopoverPrimitive.Close asChild>
            <Button
              type="button"
              variant="destructive"
              size="sm"
              data-slot="overview-statistics-clear-confirm"
              disabled={disabled}
              onClick={() => {
                clearedHere.current = true
                void controller.clear()
              }}
            >
              {t("statistics.clearShort")}
            </Button>
          </PopoverPrimitive.Close>
        </div>
      </PopoverContent>
    </Popover>
  )
})
export function StatisticsPanel({controller,...props}:OverviewProps & {controller:ReturnType<typeof createStatistics>|null}) {
  return controller ? <Body controller={controller} {...props} /> : <Skeleton className="h-40" />
}
