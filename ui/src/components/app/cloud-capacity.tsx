import { useEffect, useState, type ReactNode } from "react"
import { ChevronRight, ExternalLink, LoaderCircle, RefreshCw, ShieldCheck } from "lucide-react"

import { Button } from "@/components/ui/button"
import { HelpTip } from "@/components/ui/help-tip"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import {StorageMark} from "@/components/app/storage-mark"
import type {CloudController} from "@/components/app/destination-chooser"
import { capacityExact, capacityFigures, capacityView, formatCapacity } from "@/core/cloud.js"
import { useI18n } from "@/hooks/use-i18n"
import { useStore } from "@/hooks/use-store"
import { cn } from "@/lib/utils"
import { getEnv } from "@/lib/env"
import type { DownloadsViewState } from "../../../../lib/download_contracts"

/* eslint-disable @typescript-eslint/no-explicit-any */
/** Official pages for the Yandex storage-information right: the list of the owner's OAuth applications (where the permission is switched on) and the Disk API access-rights documentation. Fixed destinations. */
export const YANDEX_APPS = "https://oauth.yandex.ru/"
export const YANDEX_ACCESS_DOCS = "https://yandex.com/dev/disk-api/doc/en/concepts/quickstart"
const SHOWN = ["connected", "reconnect", "connecting"]

/** Persistent account capacity of the connected clouds: a compact disclosure inside the saved-volume card, available outside every tab panel.
 *  The page reads missing or stale numbers once when it is entered or an account connects; switching sections never reads again. `active` is false behind the install welcome. */
export function CloudCapacity({ cloud, active }: { cloud: CloudController | null; active: boolean }) {
  if (!cloud) return null
  return <Summary cloud={cloud} active={active} />
}

function Summary({ cloud, active }: { cloud: CloudController; active: boolean }) {
  const { t, lang } = useI18n()
  const [side,setSide]=useState<"right"|"bottom">("bottom")
  useEffect(()=>{
    const media=getEnv().window?.matchMedia?.("(min-width:768px)")
    if(!media)return
    const update=()=>setSide(media.matches?"right":"bottom")
    update()
    media.addEventListener("change",update)
    return()=>media.removeEventListener("change",update)
  },[])
  const s: any = useStore(cloud.store)
  const ready = s.status === "ready"
  const connected = s.providers.filter((p: any) => p.state === "connected").map((p: any) => p.id + ":" + p.label).join("|")
  useEffect(() => { if (active && ready && connected) void cloud.refreshStale() }, [cloud, active, ready, connected])
  const rows = s.providers.filter((p: any) => p.id !== "telegram" && SHOWN.includes(p.state))
  if (!ready || !rows.length) return null
  const exact = rows.map((p: any) => ({ p, figures: p.state === "connected" ? capacityFigures(p.capacity) : null })).filter((row: any) => row.figures)
  const provider=rows.find((p:any)=>p.id===s.backend)||rows.find((p:any)=>p.state==='connected')||rows[0]
  const cached=capacityView(provider.state==='connected'?provider.capacity:undefined,{checking:!!s.capacityBusy?.[provider.id],failedFor:s.capacityFailedFor?.[provider.id]})
  const compactText=provider.state!=='connected'?t('cloud.state.'+provider.state):cached.figures?t('cloud.capacity.freeShort',{free:formatCapacity(cached.figures.free,lang)}):t('cloud.capacity.'+cached.status)
  return <section data-slot="cloud-capacity-summary" aria-labelledby="cloudCapacityTitle" className="min-w-0 p-2 md:border-t md:border-sub-edge">
    <Popover>
      <PopoverTrigger asChild><Button type="button" variant="ghost" data-slot="capacity-toggle" className="h-auto min-h-10 w-full justify-start gap-2 px-1 py-1.5 text-left">
        <span className="min-w-0 flex-1 space-y-1 whitespace-normal"><span id="cloudCapacityTitle" className="block text-xs font-semibold">{t("cloud.capacity.title")}</span><span data-slot="sidebar-capacity-text" data-provider={provider.id} data-state={provider.state==='connected'?cached.status:provider.state} className="block text-[11px] leading-4 font-normal text-muted-foreground"><span className="text-foreground">{t('cloud.name.'+provider.id)}</span>{' · '}{compactText}{cached.note?' · '+t('cloud.capacity.'+cached.note):''}</span>{cached.figures?<span data-slot="sidebar-capacity-meter" aria-hidden="true" className="ml-track block h-1 overflow-hidden rounded-full"><span className="ml-bar block h-full" style={{width:`${provider.capacity.used>0?cached.figures.ratio*100:0}%`}}/></span>:null}</span>
        <span className="flex shrink-0 items-center gap-1" aria-hidden="true">{rows.map((p: any) => <span key={p.id} className="flex size-4 items-center justify-center [&_svg]:size-4 [&_img]:size-4"><StorageMark provider={p.id}/></span>)}<ChevronRight className="size-3.5 shrink-0"/></span>
      </Button></PopoverTrigger>
      <PopoverContent data-slot="capacity-panel" aria-labelledby="cloudCapacityPanelTitle" side={side} align={side==="right"?"end":"start"} sideOffset={10} collisionPadding={12} className="max-h-[var(--radix-popover-content-available-height)] w-[min(22rem,var(--radix-popover-content-available-width))] space-y-3 overflow-y-auto p-4">
    <div className="flex items-center justify-between gap-2">
      <h3 id="cloudCapacityPanelTitle" className="text-[15px] leading-5 font-semibold">{t("cloud.capacity.title")}</h3>
      <HelpTip interactive label={t("cloud.capacity.about")} triggerSlot="capacity-about" contentSlot="capacity-about-content" labelledBy="capacityAboutTitle" align="end" contentClassName="space-y-2">
        <p id="capacityAboutTitle" className="text-sm font-semibold">{t("cloud.capacity.title")}</p>
        <p>{t("cloud.capacity.units")}</p>
        <p className="text-muted-foreground">{t("cloud.capacity.hint")}</p>
        {exact.length ? <div className="space-y-1 border-t border-sub-edge pt-2" data-slot="capacity-exact">
          <p className="font-medium">{t("cloud.capacity.exactTitle")}</p>
          {exact.map(({ p, figures }: any) => <p key={p.id} className="break-words tabular-nums text-muted-foreground"><span className="font-medium text-foreground">{t("cloud.name." + p.id)}</span> · {t("cloud.capacity.free", { free: capacityExact(figures.free, lang), total: capacityExact(figures.total, lang) })}</p>)}
        </div> : null}
      </HelpTip>
    </div>
    <ul className="grid gap-3">
      {rows.map((p: any) => <Row key={p.id} cloud={cloud} s={s} p={p} />)}
    </ul>
      </PopoverContent>
    </Popover>
  </section>
}

/** One account: mark and name, a labelled icon refresh, "Free X of Y" with a thin used-space meter. Every state is words as well as shape; absent or malformed data is never zero or unlimited.
 *  Reading it never disables a destination or a save (its busy flag is its own). A disconnected account is not listed, so no old number can outlive it. */
function Row({ cloud, s, p, storage=false, inspected=false, children }: { cloud: CloudController; s: any; p: any; storage?:boolean; inspected?:boolean; children?:ReactNode }) {
  const { t, lang } = useI18n()
  const id: string = p.id, name = t("cloud.name." + id), live = p.state === "connected"
  const cap = live ? p.capacity : undefined
  const checking = !!s.capacityBusy?.[id]
  const { figures, note, status } = capacityView(cap, { checking, failedFor: s.capacityFailedFor?.[id] })
  const textId = (storage?'storageCapacity-':'cloudCapacity-') + id
  const bytes = (n: number) => formatCapacity(n, lang)
  const text = !live ? t("cloud.state." + p.state)
    : figures ? t("cloud.capacity.free", { free: bytes(figures.free), total: bytes(figures.total) })
    : cap?.state === "denied" && s.infoAsked?.[id] ? t("cloud.capacity.deniedAgain")
    : t("cloud.capacity." + status)
  const level = figures ? (figures.ratio >= 1 ? "bg-danger" : figures.ratio >= 0.9 ? "bg-warning" : "bg-ring") : ""
  const ratio=figures&&cap.used>0?figures.ratio:0
  const exactText = figures ? t("cloud.capacity.free", { free: capacityExact(figures.free, lang), total: capacityExact(figures.total, lang) }) + " · " + t("cloud.capacity.units") : undefined
  return <li data-slot={storage?'storage-quota':'cloud-capacity'} data-provider={id} data-state={!live ? p.state : status} data-inspected={inspected || undefined} className={cn('min-w-0 space-y-1',storage&&'ml-sub rounded-xl p-3')}>
    <div className="flex min-w-0 items-center gap-2">
      <span className="flex size-5 shrink-0 items-center justify-center [&_svg]:size-5 [&_img]:size-5"><StorageMark provider={id} /></span>
      <span className="min-w-0 flex-1 truncate text-xs font-semibold">{name}</span>
      {live ? <Button type="button" size="icon-xs" variant="ghost" className="pointer-coarse:size-9" data-slot="capacity-refresh" disabled={checking} aria-busy={checking}
        aria-label={t("cloud.capacity.refresh", { name })} title={t("cloud.capacity.refresh", { name })} onClick={() => void cloud.refreshCapacity(id)}>
        {checking ? <LoaderCircle aria-hidden="true" className="motion-safe:animate-spin" /> : <RefreshCw aria-hidden="true" />}
      </Button> : null}
    </div>
    <p id={textId} role="status" title={exactText} className="break-words text-xs leading-[18px] font-medium tabular-nums text-foreground">{text}{note ? <span className={cn("font-normal text-muted-foreground",storage&&"block")}>{storage ? null : " · "}{t("cloud.capacity." + note)}</span> : null}</p>
    {figures?<p data-slot="capacity-used" className="text-[11px] leading-4 text-muted-foreground tabular-nums">{t('cloud.capacity.meter',{used:bytes(cap.used),total:bytes(figures.total)})}</p>:null}
    {figures ? <div role="meter" data-slot="capacity-meter" aria-labelledby={textId} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(ratio * 100)}
      aria-valuetext={t("cloud.capacity.meter", { used: bytes(cap.used), total: bytes(figures.total) })} className="ml-track h-1.5 w-full overflow-hidden rounded-full">
      <div className={cn("h-full rounded-full", level)} style={{ width: `${ratio * 100}%`, minWidth: cap.used > 0 ? "2px" : undefined }} />
    </div> : null}
    {id === "yandex_disk" && cap?.state === "denied" ? <AllowInfo cloud={cloud} s={s} id={id} /> : null}
    {storage?<p className="text-xs leading-5 text-muted-foreground wrap-anywhere">{t('cloud.root.'+id)}</p>:null}
    {children}
  </li>
}

export function StorageQuotas({cloud,s,queue,inspected}:{cloud:CloudController;s:any;queue?:DownloadsViewState;inspected:string}) {
  const {t,plural}=useI18n()
  const provider=s.providers.find((p:any)=>p.id===inspected&&p.id!=='telegram'&&p.state==='connected')
  if (!provider) return null
  const count=queue?.status==='ready'?queue.jobs.filter(j=>j.state==='complete'&&!j.archived&&j.location==='cloud'&&j.cloud===provider.id).length:null
  return <section key={provider.id} className="ml-surface min-w-0 space-y-3 p-4 sm:p-5" data-slot="storage-quotas" aria-labelledby="storageQuotasTitle">
    <div className="min-w-0"><h3 id="storageQuotasTitle" className="text-sm font-semibold">{t('cloud.capacity.storageTitle')}</h3><p className="mt-1 text-xs leading-5 text-muted-foreground">{t('cloud.capacity.storageHint')}</p></div>
    <ul className="ml-storage-quota-grid"><Row cloud={cloud} s={s} p={provider} storage inspected>{count===null?null:<p className="text-xs text-muted-foreground">{t('cloud.capacity.retained',{n:plural('count.file',count)})}</p>}</Row></ul>
  </section>
}

/** The explicit, click-only consent for the optional Yandex storage-information right, with the setup steps. Refreshing cannot repair a missing right, so this is the way forward. */
function AllowInfo({ cloud, s, id }: { cloud: CloudController; s: any; id: string }) {
  const { t } = useI18n()
  const busy = s.busy === id
  return <div data-slot="capacity-allow-row" className="flex flex-wrap items-center gap-1.5 pt-0.5">
    <Button type="button" size="xs" variant="outline" data-slot="capacity-allow" className="h-auto min-h-6 min-w-0 max-w-full py-1 text-left whitespace-normal pointer-coarse:min-h-9" disabled={!!s.busy} aria-busy={busy} aria-label={t("cloud.capacity.allow")} title={t("cloud.capacity.allow")} onClick={() => void cloud.allowCapacity(id)}>
      {busy ? <LoaderCircle aria-hidden="true" className="motion-safe:animate-spin" /> : <ShieldCheck aria-hidden="true" />}{t("cloud.capacity.allowShort")}
    </Button>
    <HelpTip interactive label={t("cloud.capacity.allowHelp")} triggerSlot="capacity-allow-how" contentSlot="capacity-allow-content" labelledBy="capacityAllowTitle" contentClassName="space-y-2">
      <p id="capacityAllowTitle" className="text-sm font-semibold">{t("cloud.capacity.allow")}</p>
      <ol className="list-decimal space-y-1 pl-4 marker:text-muted-foreground">{[1, 2, 3].map((n) => <li key={n} className="break-words">{t("cloud.capacity.info." + n)}</li>)}</ol>
      <div className="flex flex-col items-start gap-1">
        <a data-slot="capacity-info-settings" href={YANDEX_APPS} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-ring underline underline-offset-2 hover:text-foreground">{t("cloud.capacity.info.settings")}<ExternalLink aria-hidden="true" className="size-3" /></a>
        <a data-slot="capacity-info-docs" href={YANDEX_ACCESS_DOCS} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-ring underline underline-offset-2 hover:text-foreground">{t("cloud.capacity.info.docs")}<ExternalLink aria-hidden="true" className="size-3" /></a>
      </div>
    </HelpTip>
  </div>
}
