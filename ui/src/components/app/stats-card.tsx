import { ChevronDown, CircleCheck, CircleHelp, FileDown, Film, HardDrive, Image, Info, Shield, Video, SquarePlay } from "lucide-react"
import { Alert, AlertDescription } from "@/components/ui/alert"
import { Skeleton } from "@/components/ui/skeleton"
import { Button } from "@/components/ui/button"
import { DisclosureSummary } from "@/components/ui/disclosure-summary"
import { HelpTip } from "@/components/ui/help-tip"
import { useI18n } from "@/hooks/use-i18n"
import { cn } from "@/lib/utils"

/* eslint-disable @typescript-eslint/no-explicit-any */
// One small local mark per real metric and type; the icons carry no data of their own.
const TYPE_ICON: Record<string, typeof Image> = { pic: Image, video: Video, gif: Film, unknown: CircleHelp }

/** The reason behind "Unknown result" in a small help control: hover and keyboard focus open it, Escape closes it, a tap or Enter/Space toggles it (a tooltip alone ignores touch). */
function UnknownHelp() {
  const { t } = useI18n()
  return (
    <HelpTip
      label={t("stats.unknownHelp")}
      triggerSlot="unknown-help"
      side="top"
      align="center"
      triggerClassName="-my-1 pointer-coarse:-my-2.5"
      contentClassName="max-w-[min(18rem,var(--radix-tooltip-content-available-width))]"
    >
      {t("stats.unknownReason")}
    </HelpTip>
  )
}

/** Keep verified type evidence separate from filename hints; only a positive confirmed count is green. */
function Evidence({ row, count }: { row: any; count: (n: number) => string }) {
  const { t } = useI18n()
  return <dl className="ml-evidence-facts text-xs leading-5 text-muted-foreground">
    <div className="ml-evidence-row" data-slot="evidence-verified"><dt>{t('stats.verifiedType')}</dt><dd><b className="ml-evidence-count tabular-nums" data-verified={row.verified>0}>{count(row.verified)}</b></dd></div>
    <div className="ml-evidence-row" data-slot="evidence-hinted"><dt>{t('stats.filenameType')}</dt><dd><b className="ml-evidence-count tabular-nums">{count(row.hinted)}</b></dd></div>
  </dl>
}

/** Four overview cards preserve the five real measures; image and loop percentages use saved files as their denominator. */
function OverviewHighlights({view,onShowFailures}:{view:any;onShowFailures?:()=>void}) {
  const {t,plural,locale}=useI18n(),count=(n:number)=>n.toLocaleString(locale)
  const value=(key:string)=>view.highlights.find((v:any)=>v.key===key)?.value ?? 0
  const outcome=(key:string)=>view.tiles.find((v:any)=>v.key===key)?.value ?? 0
  const saved=value('saved'),pic=value('pic'),video=value('video'),gif=value('gif')
  const rate=view.highlights.find((v:any)=>v.key==='rate')?.value ?? null
  const ratio=(n:number)=>saved?Math.min(100,n/saved*100):0
  const total=outcome('total')
  const failureLabel=t('overview.failedCount',{n:count(outcome('failed'))})
  const failure=onShowFailures&&outcome('failed')>0?<Button type="button" variant="link" size="xs" data-slot="overview-failures" className="h-auto min-h-0 p-0 font-normal text-danger pointer-coarse:min-h-11" aria-label={`${failureLabel} · ${t('overview.openFailures')}`} title={t('overview.retainedFailuresHint')} onClick={onShowFailures}>{failureLabel}</Button>:<span>{failureLabel}</span>
  const savedShare=total?Math.min(100,saved/total*100):0
  const cards=[{key:'saved',label:t('stats.savedTotal'),Icon:FileDown},{key:'pic',label:t('stats.type.pic'),Icon:Image},{key:'loops',label:t('overview.videos'),Icon:SquarePlay},{key:'rate',label:t('stats.successRate'),Icon:CircleCheck}]
  // One figure size for all four cards; units are smaller grey suffixes, except the Video/GIF words that key the two-part bar.
  return <ul aria-live="polite" data-slot="stat-highlights" data-overview="true" className="grid grid-cols-1 gap-2.5 @min-[20.5rem]/overview:grid-cols-2 @min-[56rem]/overview:grid-cols-4 sm:gap-4">
    {cards.map(({key,label,Icon})=>{
      const figure=key==='saved'?saved:key==='pic'?pic:key==='loops'?video+gif:rate
      return <li key={key} data-highlight={key} data-active={figure!==null&&figure>0?"true":undefined} className="ml-surface ml-stat-card relative flex min-w-0 flex-col gap-0.5 px-3 py-2 sm:px-4">
      <p className="flex min-h-5 items-center gap-2 text-[13px] leading-5 text-muted-foreground"><Icon className="size-4 shrink-0" aria-hidden="true"/><span className="min-w-0 wrap-anywhere">{label}</span></p>
      {key==='loops'?<p className="flex flex-wrap items-baseline gap-x-2 gap-y-1 tabular-nums">
        <span data-measure="video" className="inline-flex min-w-0 max-w-full flex-wrap items-baseline gap-x-1.5"><span className="ml-metric-figure" data-zero={video===0}>{count(video)}</span><span className="ml-metric-unit">{t('stats.type.video')}</span></span>
        <span className="text-muted-foreground">/</span>
        <span data-measure="gif" className="inline-flex min-w-0 max-w-full flex-wrap items-baseline gap-x-1.5"><span className="ml-metric-figure" data-zero={gif===0}>{count(gif)}</span><span className="ml-metric-unit">GIF</span></span>
      </p>:<p className="flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-1">
        <span className="ml-metric-figure" data-zero={figure===0} data-unknown={figure===null}>{figure===null?'—%':`${count(figure)}${key==='rate'?'%':''}`}</span>
        {key==='saved'?<span className="ml-metric-unit">{plural('stats.files',saved)}</span>:null}
        {key==='saved' && saved>0 && view.volume?<span data-slot="kpi-volume" className="ml-kpi-badge max-w-full tabular-nums wrap-anywhere" title={t('stats.volume')}><span className="sr-only">{t('stats.volume')}{': '}</span>{view.volumePartial?'≥ ':''}{view.volume}</span>:null}
        {key==='pic' && saved>0?<span className="ml-kpi-badge tabular-nums" data-zero={pic===0}>{count(Math.round(ratio(pic)*10)/10)}%</span>:null}
      </p>}
      <div data-slot="kpi-bar" className="ml-track mt-auto flex h-1 shrink-0 overflow-hidden rounded-full" aria-hidden="true">
        <span className={cn('h-full rounded-full',key==='rate'?'bg-success':key==='loops'?'bg-(--activity-video)':'ml-bar')} style={{width:`${key==='rate'?(rate ?? 0):key==='saved'?savedShare:ratio(key==='pic'?pic:video)}%`}} />
        {key==='loops'?<span data-type="gif" className="h-full rounded-full bg-pink-400" style={{width:`${ratio(gif)}%`}}/>:null}
      </div>
      <p className="flex flex-wrap items-baseline gap-x-1 text-xs leading-4 text-muted-foreground">{key==='saved'||key==='rate'?<><span>{key==='saved'?plural('count.operation',total):t('overview.cancelledCount',{n:count(outcome('cancelled'))})}</span><span aria-hidden="true">·</span>{failure}</>:key==='pic'?t('overview.verified',{n:view.types.find((v:any)=>v.key==='pic')?.verified ?? 0}):t('overview.verified',{n:(view.types.find((v:any)=>v.key==='video')?.verified ?? 0)+(view.types.find((v:any)=>v.key==='gif')?.verified ?? 0)})}</p>
    </li>})}
  </ul>
}

/** The statistics figures. The view model is built by statsView(); unknown stays unknown. The section title and the one-row
 * controls (site, recording, clear) are drawn by the statistics panel. First view: four cards and the connected overview;
 * outcomes, type evidence and byte coverage stay mounted in a collapsed disclosure. */
export function StatsCard({ view,children,onShowFailures }: { view:any;children?:React.ReactNode | ((details:React.ReactNode)=>React.ReactNode);onShowFailures?:()=>void }) {
  const { t, locale } = useI18n()
  const count = (n: number) => (Number.isFinite(n) ? n.toLocaleString(locale) : String(n))
  const ok = view.state === "ok"
  const saved = view.tiles.find((tile: any) => tile.key === "success")?.value ?? 0
  // Detailed evidence stays available without repeating the KPI cards on first view.
  const breakdown = view.highlights && ok ? (
                <>
                  <ul data-slot="stat-tiles" className="ml-outcome-strip">
                    {view.tiles.map((tile: any) => (
                      <li key={tile.key} className="ml-sub ml-outcome-tile" data-stat={tile.key} data-active={tile.value>0?"true":undefined}>
                        <p className="ml-metric-figure" data-slot="value" data-zero={tile.value===0}>{count(tile.value)}</p>
                        <p className="ml-outcome-label" data-slot="label">{tile.key === "total" || tile.key === "cancelled" ? tile.label : t("stats.outcome." + tile.key)}{tile.key === "unknown" ? <UnknownHelp /> : null}</p>
                        <span className="ml-track ml-outcome-rail" data-slot="outcome-rail" aria-hidden="true"/>
                      </li>
                    ))}
                  </ul>
                  <div data-slot="stats-breakdown" className="grid gap-3">
                    <ul className="ml-evidence-grid" data-slot="type-evidence">
                      {view.types.filter((row: any) => row.key !== "unknown").map((row: any) => {
                        const Icon = TYPE_ICON[row.key]
                        return (
                          <li key={row.key} className="ml-sub min-w-0 space-y-2 p-2.5 text-[13px] leading-5" data-type={row.key}>
                            <div className="flex min-w-0 items-center gap-1"><Icon className="size-3 shrink-0 text-ring" aria-hidden="true"/><span className="min-w-0 truncate text-xs font-semibold" title={row.label}>{row.label}</span>{saved>0?<span className="ml-evidence-share ml-auto shrink-0 whitespace-nowrap tabular-nums" data-zero={row.value===0}>{(row.value/saved).toLocaleString(locale,{style:"percent",maximumFractionDigits:1})}</span>:null}</div>
                            <Evidence row={row} count={count} />
                          </li>
                        )
                      })}
                    </ul>
                  </div>
                </>
              ) : null
  const method = (
              <details data-slot="stats-method" className="ml-sub [--disclosure-radius:0.6875rem]"><DisclosureSummary icon={ok?<HardDrive/>:<CircleHelp/>} className="ml-stats-method" data-has-volume={ok||undefined}>
                {ok?<span data-slot="total-volume" className="contents">
                  <span className="flex flex-wrap items-center gap-1.5">{t('stats.volume')} <b className="ml-metric-pill text-ring" data-slot="volume-value">{view.volumePartial?t('stats.size.atLeast',{size:view.volume}):view.volume || t('stats.size.unknown')}</b></span>
                  <span className="block text-xs leading-[18px] font-normal text-muted-foreground" data-slot="size-text">{view.sizeText}</span>
                </span>:null}
                <span className={ok?"ml-metric-pill ml-method-control":""}>{t('stats.method')}{ok?<ChevronDown data-slot="disclosure-chevron" className="size-3.5 shrink-0" aria-hidden="true"/>:null}</span>
              </DisclosureSummary>
              <div data-slot="stats-notes" className="grid gap-3 border-t border-sub-edge px-4 py-3 @min-[40rem]/stats:grid-cols-[1fr_auto_1fr] @min-[40rem]/stats:gap-4">
                <code data-slot="rate-formula" className="col-span-full text-xs leading-5 text-foreground wrap-anywhere">{t('stats.rateFormula')}</code>
                <p className="flex min-w-0 items-start gap-3 text-xs leading-[18px] text-muted-foreground" data-slot="rate-definition"><Info className="mt-px size-4 shrink-0 text-ring" aria-hidden="true" /><span className="min-w-0">{view.rateDefinition}</span></p>
                <span className="h-px bg-border @min-[40rem]/stats:h-auto @min-[40rem]/stats:w-px" aria-hidden="true" />
                <p className="flex min-w-0 items-start gap-3 text-xs leading-[18px] text-muted-foreground" data-slot="scope-note"><Shield className="mt-px size-4 shrink-0 text-ring" aria-hidden="true" /><span className="min-w-0">{view.note}</span></p>
              </div>
              </details>
  )
  const detailsPanel = view.highlights ? (
    <div data-slot="stats-details" className="border-t border-sub-edge pt-3">
      <div data-slot="stats-details-frame" className="@container/stats">
        <div data-slot="stats-details-body" className="flex flex-col gap-3">{breakdown}{method}</div>
      </div>
    </div>
  ) : null
  return (
    <div data-slot="stats" className="space-y-2">
      {view.highlights?<OverviewHighlights view={view} onShowFailures={onShowFailures}/>:null}
      {view.state === "loading" ? (
        <div className="grid grid-cols-1 gap-4 min-[28rem]:grid-cols-2 xl:grid-cols-4" aria-hidden="true">
          {[0, 1, 2, 3].map((i) => <div key={i} className="ml-surface space-y-3 px-4 py-4"><Skeleton className="h-3 w-24" /><Skeleton className="h-9 w-16" /></div>)}
        </div>
      ) : null}
      {view.state === "loading" ? (
        <p className="text-sm text-muted-foreground" data-slot="stats-message">
          {view.message}
        </p>
      ) : null}
      {view.state === "empty" ? (
        <div data-slot="stats-empty" className={view.highlights ? "sr-only" : "ml-surface flex flex-wrap items-center gap-x-3 gap-y-3 px-5 py-4"}>
          <FileDown className="size-5 shrink-0 text-muted-foreground" aria-hidden="true" />
          <p className="min-w-0 flex-1 basis-56 text-[15px] leading-5 font-medium text-foreground" data-slot="stats-message">
            {view.message}
          </p>
        </div>
      ) : null}
      {view.state === "error" ? (
        <Alert variant="destructive" role="alert">
          <AlertDescription>{view.message}</AlertDescription>
        </Alert>
      ) : null}
      {typeof children==='function'?children(detailsPanel):<>{children}{detailsPanel}</>}

    </div>
  )
}
