import { useEffect, useState } from "react"
import { Bug, Copy, Download, RefreshCw, Search, Trash2, X } from "lucide-react"

import { Alert, AlertDescription } from "@/components/ui/alert"
import { Badge } from "@/components/ui/badge"
import {Checkbox} from "@/components/ui/checkbox"
import { Button } from "@/components/ui/button"
import { DisclosureSummary } from "@/components/ui/disclosure-summary"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Skeleton } from "@/components/ui/skeleton"
import { Switch } from "@/components/ui/switch"
import { Panel, SectionHeader } from "@/components/app/section"
import { LEVELS, SOURCES, clock, collapseRepeats, groupEvents, createDebug } from "@/core/debug.js"
import { formatBytes } from "@/core/present.js"
import { useI18n } from "@/hooks/use-i18n"
import { useStore } from "@/hooks/use-store"
import { getEnv } from "@/lib/env"
import { cn } from "@/lib/utils"

/* eslint-disable @typescript-eslint/no-explicit-any */
type Controller = ReturnType<typeof createDebug>

const MAX_ROWS = 500
// The level is the severity the producer chose; the outcome is a separate field. Each keeps its own tone, so an info event is never shown as OK or START.
const LEVEL_TONE: Record<string, string> = { debug: "border-sub-edge bg-muted text-muted-foreground", info: "border-sky-400/35 bg-sky-500/15 text-sky-700 dark:text-sky-300", warn: "border-warning/35 bg-warning/15 text-warning", error: "border-danger/40 bg-danger/15 text-danger" }
const OUT_TONE: Record<string, string> = { ok: "text-success", start: "text-muted-foreground", info: "text-muted-foreground", failed: "font-semibold text-danger", refused: "font-semibold text-danger", timeout: "text-warning", skipped: "text-muted-foreground" }

/** `repeat` is set for a run of identical consecutive events shown as this one row: how many, and its first/last event. */
function EventRow({ ev, repeat }: { ev: any; repeat?: { count: number; last: any } }) {
  const { t } = useI18n()
  const details = ev.d ? Object.entries(ev.d) : []
  const times = repeat && repeat.count > 1 ? [ev.t, repeat.last.t] : []
  const repeatLabel = times.length ? t("debug.repeat", { n: repeat!.count, from: clock(Math.min(...times)), to: clock(Math.max(...times)) }) : ""
  const ids = [ev.cid ? ["click", ev.cid] : null, ev.op ? ["op", ev.op] : null, ev.tab !== undefined ? ["tab", ev.tab] : null, ev.frame !== undefined ? ["frame", ev.frame] : null, ev.page ? ["page", ev.page] : null].filter(Boolean) as [string, any][]
  return (
    <li className="px-3 py-1.5 pr-5 text-[13px] leading-5 odd:bg-muted/30 hover:bg-accent/45" data-slot="debug-event" data-out={ev.out}>
      <details>
        <summary className="flex cursor-pointer list-none flex-wrap items-center gap-x-3 gap-y-0.5 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring md:grid md:grid-cols-[6rem_8rem_7.5rem_minmax(0,1fr)_minmax(0,auto)] [&::-webkit-details-marker]:hidden">
          <span className="font-mono text-xs text-muted-foreground tabular-nums">{clock(ev.t)}</span>
          <span className={cn("w-fit min-w-14 rounded-md border px-1.5 py-0.5 text-center text-[11px] leading-4 font-semibold", LEVEL_TONE[ev.lvl])}>{t(`debug.level.${ev.lvl}`)}</span>
          <span className="truncate text-muted-foreground">{t(`debug.source.${ev.src}`)}</span>
          <span className="min-w-0 truncate font-mono text-xs">{ev.comp}.{ev.act}{ev.why ? <span className="text-muted-foreground"> · {ev.why}</span> : null}</span>
          <span className={cn("inline-flex items-center gap-1.5 text-xs font-medium", OUT_TONE[ev.out])}>{ev.out}{repeatLabel ? <span data-slot="debug-repeat" title={repeatLabel} className="rounded-full border border-sub-edge bg-muted px-1.5 py-0.5 font-mono text-[10px] font-semibold text-foreground tabular-nums"><span aria-hidden="true">×{repeat!.count}</span><span className="sr-only">{repeatLabel}</span></span> : null}</span>
        </summary>
        <dl className="mt-1.5 mb-1 grid grid-cols-[max-content_1fr] gap-x-3 gap-y-0.5 rounded-lg border border-sub-edge bg-(--sub-to) px-2.5 py-2 font-mono text-xs" aria-label={t("debug.details")}>
          {ids.concat(details).map(([k, v]) => (
            <div key={k} className="contents">
              <dt className="text-muted-foreground">{k}</dt>
              <dd className="break-all">{String(v)}</dd>
            </div>
          ))}
        </dl>
      </details>
    </li>
  )
}

function DebugBody({ controller }: { controller: Controller }) {
  const s: any = useStore(controller.store)
  const { t, msg, lang } = useI18n()
  const [grouped,setGrouped]=useState(false)
  const [hideRoutine,setHideRoutine]=useState(true)
  const shown = controller.visible()
  const rows = shown.filter((ev:any)=>!hideRoutine||!(ev.comp==='offscreen'&&ev.act==='request'&&ev.out==='start'&&['debug','info'].includes(ev.lvl))).slice(0, MAX_ROWS)

  return (
    <section data-slot="debug" className="space-y-4">
      <SectionHeader icon={<Bug/>} title={t("debug.title")} description={t("section.debug")} />
      <Panel>
        <div className="flex flex-wrap items-start gap-4 px-4 py-3.5 sm:px-5">
          <div className="min-w-0 flex-1 basis-72 space-y-1.5">
            <Label htmlFor="debugEnabledSwitch" className="cursor-pointer flex-wrap gap-x-2 text-[15px] leading-5 font-semibold">{t("debug.switch")} <span className="text-xs font-normal text-muted-foreground">{t("debug.switchHint")}</span></Label>
            <p className="text-xs leading-[18px] text-muted-foreground">{t("debug.desc")}</p>
          </div>
          <div className="ms-auto flex max-w-full flex-wrap items-center justify-end gap-2.5">
            <Switch id="debugEnabledSwitch" checked={s.enabled} disabled={!s.prefReady} onCheckedChange={(v) => { void controller.setEnabled(v) }} />
            <Badge variant="outline" data-recording={s.enabled ? "true" : "false"} className={cn("gap-1.5 px-3 py-1 text-[13px]", s.enabled ? "border-success/45 bg-success/12 text-success" : "border-sub-edge text-muted-foreground")} data-slot="debug-recording"><span aria-hidden="true" data-slot="debug-recording-dot" className={cn("size-2 rounded-full",s.enabled?"bg-success":"bg-muted-foreground")}/>{t(s.enabled?"debug.recording":"debug.notRecording")}</Badge>
            <p className="flex flex-wrap items-center gap-2 text-xs tabular-nums" data-slot="debug-counts">
              <span data-slot="debug-kept" data-nonzero={s.retained > 0 ? "true" : "false"} title={t('debug.capacity',{used:formatBytes(s.bytes,lang),limit:formatBytes(s.maxBytes,lang)})} className={cn("rounded-full border px-2.5 py-0.5", s.retained > 0 ? "border-success/35 bg-success/12 font-semibold text-success" : "border-sub-edge bg-muted font-normal text-muted-foreground")}>{t("debug.kept", { n: s.retained })}</span><span className="sr-only"> · </span>
              <span data-slot="debug-dropped" data-nonzero={s.dropped > 0 ? "true" : "false"} className={cn("rounded-full border px-2.5 py-0.5", s.dropped > 0 ? "border-warning/35 bg-warning/12 font-semibold text-warning" : "border-sub-edge bg-muted font-normal text-muted-foreground")}>{t("debug.dropped", { n: s.dropped })}</span><span className="sr-only"> · </span>
              <span data-slot="debug-expired" data-nonzero={s.expired > 0 ? "true" : "false"} className={cn("rounded-full border border-sub-edge bg-muted px-2.5 py-0.5 text-muted-foreground", s.expired > 0 ? "font-medium" : "font-normal")}>{t("debug.expired", { n: s.expired })}</span>
              {s.retained > s.persisted ? <span className="font-normal text-muted-foreground"><span className="sr-only"> · </span>{t("debug.unsaved", { n: s.retained - s.persisted })}</span> : null}
            </p>
          </div>
        </div>
      </Panel>
      {s.prefError ? (
        <Alert variant="destructive" role="alert"><AlertDescription>{msg(s.prefError)}</AlertDescription></Alert>
      ) : null}
      {s.storageError ? (
        <Alert variant="destructive" role="alert"><AlertDescription>{t("debug.error.storage")}</AlertDescription></Alert>
      ) : null}

      <Panel>
        <div className="@container grid grid-cols-1 gap-3 px-4 py-3.5 sm:px-5" data-slot="debug-toolbar">
          <div className="ml-debug-search-row" data-slot="debug-search-row">
            <div className="relative min-w-0 flex-1 basis-72">
              <Label htmlFor="debugSearch" className="sr-only">{t("debug.search")}</Label>
              <Input id="debugSearch" type="search" value={s.filters.q} placeholder={t("debug.search")} className="h-9 pr-9 pl-8" onChange={(e) => controller.setFilters({ q: e.target.value })} />
              {s.filters.q?<Button type="button" variant="ghost" size="icon-sm" className="absolute top-0.5 right-0.5 size-8" data-slot="debug-clear-search" aria-label={t("debug.clearSearch")} onClick={()=>{controller.setFilters({q:""});document.getElementById("debugSearch")?.focus()}}><X/></Button>:null}
              <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
            </div>
          <div className="flex flex-wrap items-center justify-end gap-2" data-slot="debug-actions">
              <Button type="button" variant="outline" size="icon" aria-label={t("debug.refresh")} title={t("debug.refresh")} onClick={() => { void controller.sync(false) }}><RefreshCw /></Button>
              <Button type="button" variant="outline" size="sm" className="h-9" disabled={!shown.length} onClick={() => { void controller.copyReport(t) }}><Copy />{t("debug.copy")}</Button>
              <Button type="button" variant="outline" size="sm" className="h-9" disabled={!shown.length} onClick={() => { controller.downloadJson() }}><Download />{t("debug.export")}</Button>
              {/* the short word keeps the toolbar on one row; the name and tooltip keep the scope: this journal only */}
              <Button type="button" variant="outline" size="sm" className="h-9 border-danger/45 text-danger hover:border-danger hover:bg-danger/10 hover:text-danger" disabled={s.clearing || s.retained===0} aria-label={t("debug.clear")} title={t("debug.clear")} onClick={() => { void controller.clear() }}><Trash2 />{t("debug.clearShort")}</Button>
          </div>
          </div>
          <div className="grid min-w-0 grid-cols-1 items-center gap-3 min-[34rem]:grid-cols-2 @min-[54rem]:grid-cols-[auto_minmax(0,1fr)_190px_auto]" data-slot="debug-filters">
          <div className="flex items-center gap-2" data-slot="debug-routine-filter"><Checkbox id="debugHideRoutine" aria-describedby="debugHideRoutineHint" checked={hideRoutine} onCheckedChange={v=>setHideRoutine(v===true)}/><Label htmlFor="debugHideRoutine" className="cursor-pointer text-xs font-medium">{t('debug.hideRoutine')}</Label><span id="debugHideRoutineHint" className="sr-only">{t('debug.hideRoutineHint')}</span></div>
            {/* Presentation only: grouping changes how the kept events are listed, never what is recorded, filtered, copied or exported. */}
            <div className="flex h-9 items-center gap-2" data-slot="debug-group">
              <Checkbox id="debugGroupCheckbox" checked={grouped} onCheckedChange={v=>setGrouped(v===true)} />
              <Label htmlFor="debugGroupCheckbox" className="cursor-pointer text-xs font-medium">{t("debug.groupOperations")}</Label>
            </div>
            <div className="w-[190px] max-w-full">
              <Label htmlFor="debugSource" className="sr-only">{t("debug.filter.source")}</Label>
              <Select value={s.filters.source} onValueChange={(v) => controller.setFilters({ source: v })}>
                <SelectTrigger id="debugSource" className="h-auto min-h-9 w-full whitespace-normal text-left"><SelectValue>{t("debug.filter.source")}: {t(s.filters.source==='all'?'debug.filter.all':`debug.source.${s.filters.source}`)}</SelectValue></SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">{t("debug.filter.all")}</SelectItem>
                  {SOURCES.map((x: string) => <SelectItem key={x} value={x}>{t(`debug.source.${x}`)}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            <div className="min-w-0">
              <Label htmlFor="debugLevel" className="sr-only">{t("debug.filter.level")}</Label>
              <Select value={s.filters.level} onValueChange={(v) => controller.setFilters({ level: v })}>
                <SelectTrigger id="debugLevel" className="h-auto min-h-9 w-full whitespace-normal text-left"><SelectValue>{t("debug.filter.level")}: {t(s.filters.level==='all'?'debug.filter.all':`debug.level.${s.filters.level}`)}</SelectValue></SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">{t("debug.filter.all")}</SelectItem>
                  {LEVELS.map((x: string) => <SelectItem key={x} value={x}>{t(`debug.level.${x}`)}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>

            </div>

          <p role="status" aria-live="polite" data-slot="debug-notice" className={cn("empty:hidden text-xs",s.noticeType === "error" ? "text-danger" : "text-muted-foreground",s.status!=="loading"&&!s.events.length&&s.notice==='debug.cleared'&&"sr-only")}>{msg(s.notice)}</p>
        </div>
      </Panel>
      {s.error ? (
        <Alert variant="destructive" role="alert"><AlertDescription>{msg(s.error)}</AlertDescription></Alert>
      ) : null}

      <div data-slot="debug-list" aria-live="off">
        {s.status === "loading" ? (
          <div className="space-y-2" aria-hidden="true"><Skeleton className="h-8 w-full" /><Skeleton className="h-8 w-full" /></div>
        ) : null}
        {s.status !== "loading" && !s.events.length ? (
          <div className="ml-surface space-y-2 px-4 py-8 text-center text-sm text-muted-foreground" data-slot="debug-empty">
            <svg className="mx-auto mb-3 size-10 rounded-xl border border-sub-edge bg-muted p-2.5 text-ring" aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="m4 17 6-6-6-6" />
              <path className="ml-debug-terminal-cursor" d="M12 19h8" />
            </svg>
            <p className="font-medium text-foreground">{t("debug.empty")}</p>
            <p className="text-xs">{t(s.enabled?'debug.emptyAction':'debug.emptyHint')}</p>
            {!s.enabled?<Button type="button" size="sm" data-slot="debug-start-recording" disabled={!s.prefReady} onClick={()=>{void controller.setEnabled(true);document.getElementById('debugEnabledSwitch')?.focus()}}>{t('debug.startRecording')}</Button>:null}
          </div>
        ) : null}
        {s.events.length && !rows.length ? <p className="ml-surface px-4 py-6 text-center text-sm text-muted-foreground" data-slot="debug-nomatch">{t("debug.noMatch")}</p> : null}
        {rows.length ? (
          <>
            <p className="mb-2 text-[13px] text-muted-foreground tabular-nums" data-slot="debug-shown">{t("debug.shown", { n: rows.length, total: s.events.length })}</p>
            <div role="region" tabIndex={0} aria-label={t("debug.title")} className="ml-surface max-h-[min(65dvh,42rem)] overflow-y-auto overscroll-contain" data-slot="debug-scroll"><div aria-hidden="true" className="sticky top-0 z-10 hidden grid-cols-[6rem_8rem_7.5rem_minmax(0,1fr)_minmax(0,auto)] gap-x-3 border-b border-sub-edge bg-popover px-3 py-2 pr-5 text-[11px] font-semibold text-muted-foreground md:grid" data-slot="debug-columns"><span>{t("debug.col.time")}</span><span>{t("debug.col.level")}</span><span>{t("debug.col.source")}</span><span>{t("debug.col.event")}</span><span>{t("debug.col.outcome")}</span></div>{grouped ? <div data-slot="debug-groups">{groupEvents(rows).map((group:any)=><details key={group.key} open className="border-b border-sub-edge"><DisclosureSummary className="min-h-9 rounded-none px-3 py-1.5 font-mono text-xs break-all">{group.key || t('debug.ungrouped')} · {group.events.length}</DisclosureSummary><ul className="divide-y divide-sub-edge" data-slot="debug-events">{group.events.map((ev:any)=><EventRow key={`${ev.seq || ev.t}-${ev.comp}-${ev.act}`} ev={ev}/>)}</ul></details>)}</div> : <ul className="divide-y divide-sub-edge" data-slot="debug-events">{collapseRepeats(rows).map(({ ev, last, count }: any) => <EventRow key={`${last.seq || last.t}-${ev.comp}-${ev.act}`} ev={ev} repeat={{ count, last }} />)}</ul>}</div>
          </>
        ) : null}
      </div>
    </section>
  )
}

/** The opt-in debug journal (DEBUG-MENU-01): live events, filters, readable copy, JSON export and clear. */
export function DebugPanel() {
  const [controller, setController] = useState<Controller | null>(null)
  useEffect(() => {
    const env = getEnv()
    const c = createDebug({ chrome: env.chrome, navigator: env.navigator, document: env.window?.document, URL: env.window?.URL })
    setController(c)
    void c.start().catch(() => {})
    return () => c.dispose()
  }, [])
  if (!controller) return <Skeleton className="h-40 w-full" aria-hidden="true" />
  return <DebugBody controller={controller} />
}
