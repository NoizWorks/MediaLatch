import { useEffect, useRef, type ReactNode } from "react"
import {
  Ban,
  CircleHelp,
  TriangleAlert,
  XCircle,
} from "lucide-react"
import { TactileCheck as Check, TactileSpinner as Loader2 } from "@/components/ui/tactile-icons"

import { Badge } from "@/components/ui/badge"
import { PENDING_STATES, formatBytes, formatDateTime, formatTime, jobFailure, rowParts, summarize } from "@/core/present.js"
import { useI18n } from "@/hooks/use-i18n"
import { cn } from "@/lib/utils"
import { canQuickLook, fileType, MediaThumbnail, openQuickLookFromRow } from "@/components/app/media-thumbnail"
import { type DetailsEnv } from "@/components/app/result-details"
import { AuthorLink } from "@/components/app/author-link"
import { MetaLine, SavedDot } from "@/components/app/meta-line"
import { FileInfoPopover } from "@/components/app/file-info-popover"
import { FileName } from "@/components/app/file-name"

/* eslint-disable @typescript-eslint/no-explicit-any */

/** The state of a result as an icon: colour is never the only signal (the label is in the row text and aria-label). */
export function StateIcon({ state, className }: { state: string; className?: string }) {
  const common = cn("size-4 shrink-0", className)
  if (state === "complete") return <span data-state-check="" className={cn("flex size-4 shrink-0 items-center justify-center rounded-full bg-success text-[#052e14]", className)} aria-hidden="true"><Check className="size-3! stroke-[3.5]" /></span>
  if (state === "failed") return <XCircle className={cn(common, "text-danger")} aria-hidden="true" />
  if (state === "interrupted") return <TriangleAlert className={cn(common, "text-warning")} aria-hidden="true" />
  if (state === "cancelled") return <Ban className={cn(common, "text-muted-foreground")} aria-hidden="true" />
  if (PENDING_STATES.includes(state))
    return <Loader2 className={cn(common, "animate-spin text-ring motion-reduce:animate-none")} aria-hidden="true" />
  return <CircleHelp className={cn(common, "text-muted-foreground")} aria-hidden="true" />
}

export function GalleryFileTitle({ name, status, details, time }: { name: string; status?: ReactNode; details: ReactNode; time?: string }) {
  return <span data-slot="gallery-file-title" className="flex min-w-0 items-center gap-1 text-[12.5px] leading-[18px] font-semibold">
    {status}
    <FileName name={name} hideTimestamp/>
    {details}
    {time?<time data-slot="gallery-saved-time" className="ml-auto shrink-0 text-[11px] font-normal text-muted-foreground tabular-nums">{time}</time>:null}
  </span>
}

export function ResultRow({
  record,
  env,
  unread = false,
  defaultOpen = false,
  dateTime = false,
  showPost = false,
  onOpenFull,
  children,
  actions,
  grouped = false,
  jobId,
  job,
  local = true,
  savedPop = false,
  removing = false,
  entering = false,
  gallery = false,
  destination,
  thumbnailBadge,
  thumbnailOverlay,
  selectionControl,
  selected = false,
}: {
  record: any
  env: DetailsEnv
  unread?: boolean
  defaultOpen?: boolean
  dateTime?: boolean
  showPost?: boolean
  onOpenFull?: (record: any) => void
  children?: ReactNode
  actions?: ReactNode
  grouped?: boolean
  jobId?: string
  job?: any
  local?: boolean
  savedPop?: boolean
  removing?: boolean
  entering?: boolean
  gallery?: boolean
  destination?: ReactNode
  thumbnailBadge?: ReactNode
  thumbnailOverlay?: ReactNode
  selectionControl?: ReactNode
  selected?: boolean
}) {
  const item = useRef<HTMLLIElement>(null)
  const { t, lang, locale } = useI18n()
  // the record keeps structured fields only, so an older record is shown in the language selected now
  const parts = rowParts(env.FB, record, lang, grouped)
  const summary = summarize(env.FB, record, lang)
  const errorCode = job?.error || record.failure?.code
  const failure = ["failed","interrupted"].includes(record.state) ? (errorCode && errorCode !== "CANCELLED" ? jobFailure(env.FB, errorCode, lang) : summary) : null
  const displayName = parts.name || (failure ? t("downloads.pendingName") : "")
  const time = dateTime ? formatDateTime(record.updatedAt, locale) : formatTime(record.updatedAt, locale)

  // A deep link (?op=<id>) opens this row and brings it into view.
  useEffect(() => {
    if (defaultOpen && typeof item.current?.scrollIntoView === "function") {
      try {
        item.current.scrollIntoView({ block: "start" })
      } catch {
        /* scrolling is a convenience only */
      }
    }
  }, [defaultOpen])

  const full = parts.name ? `${parts.name} — ${parts.meta}` : parts.legacy
  const detailsToggle = <FileInfoPopover name={job?.filename || displayName || parts.legacy} job={job} record={record} env={env} defaultOpen={defaultOpen} triggerSlot="row-details-toggle" showPost={showPost} onOpenFull={onOpenFull}/>
  const metadata = <>{parts.beforeAuthor}{parts.author?<span data-slot="meta-author" title={parts.author} className="ml-1.5 inline-flex max-w-[11rem] truncate align-middle"><AuthorLink site={record.site} author={record.author} label={parts.author}/></span>:null}{parts.afterAuthor}</>
  const saved = record.state === "complete"
  const quickLook=canQuickLook({archived:job?.archived,local,state:record.state,id:jobId,op:record.id,filename:parts.name || ''})
  const seconds = record.output?.durationSec
  const durationLabel = Number.isFinite(seconds)&&seconds>0 ? Math.floor(seconds/60)+':'+String(Math.floor(seconds%60)).padStart(2,'0') : undefined
  const savedSize = saved && Number.isFinite(record.output.sizeBytes)
    ? (record.output.sizeKind === "measured" ? "" : "≈ ") + formatBytes(record.output.sizeBytes, lang)
    : ""
  const gallerySize = savedSize || (saved && job?.total > 0 ? formatBytes(job.total, lang) : undefined)
  return (
    <li
      ref={item}
      tabIndex={quickLook?0:-1}
      aria-keyshortcuts={quickLook?'Space':undefined}
      onKeyDown={quickLook?openQuickLookFromRow:undefined}
      data-slot="result-item"
      data-job={jobId}
      data-selected={selected ? "true" : undefined}
      data-removing={removing ? "true" : undefined}
      data-entering={entering ? "true" : undefined}
      data-saved-pop={savedPop ? "" : undefined}
      data-state-kind={record.state}
      data-unread={unread ? "true" : "false"}
      className={cn(
        "overflow-hidden border-b border-sub-edge bg-transparent transition-colors last:border-b-0",
        gallery && "ml-sub rounded-xl border p-1.5 last:border-b",
        selectionControl && "ml-download-selectable",
        quickLook && "focus-visible:-outline-offset-2 focus-visible:outline-2 focus-visible:outline-ring",
      )}
    >
        <div data-slot="row-content" className={cn("flex gap-1.5",gallery?"flex-col items-stretch":"max-sm:flex-wrap sm:flex-nowrap items-center")}>
          {!gallery && selectionControl ? <span className="flex shrink-0 items-center pr-1">{selectionControl}</span> : null}
          <div data-slot="result-summary" role="group" className={cn("flex min-w-0 flex-1 text-left",gallery?"flex-col items-stretch gap-1":"items-center gap-3.5")} aria-label={`${summary.title}: ${full}`}>
              <div className={gallery?"relative":"shrink-0"} data-slot={gallery?"gallery-media":undefined} data-has-error={gallery&&failure?"":undefined} data-has-progress={gallery&&!failure&&Boolean(thumbnailOverlay)?"":undefined} data-has-position={gallery&&Boolean(job?.batch)&&Number.isSafeInteger(job?.batchIndex)?"":undefined}>{gallery && selectionControl ? <span className="ml-download-selection-card-check">{selectionControl}</span> : null}<MediaThumbnail archived={job?.archived} id={jobId} op={record.id} filename={parts.name || ""} state={record.state} local={local} large={gallery} compact={!gallery} typeBadge={gallery} durationLabel={gallery?durationLabel:undefined} animateOnHover={gallery&&saved&&(record.output.sizeBytes||job?.total||0)>=8000000} sizeLabel={gallery?gallerySize:undefined}>{record.state==="complete"?null:<span key={record.state} data-slot="state-icon"><StateIcon state={record.state} /></span>}</MediaThumbnail>{thumbnailBadge}{thumbnailOverlay}</div>
              <span className="min-w-0 flex-1">
                {gallery ? (
                  <GalleryFileTitle name={displayName || parts.legacy} details={detailsToggle} time={time} status={saved?<><SavedDot pop={savedPop} transient/><span className="sr-only">{parts.beforeAuthor}{parts.afterAuthor}</span></>:failure||thumbnailOverlay?<span className="sr-only">{parts.beforeAuthor}</span>:<span data-slot="gallery-live-status" className="min-w-0 max-w-[45%] shrink-0 truncate text-muted-foreground" title={parts.beforeAuthor}>{parts.beforeAuthor}</span>}/>
                ) : failure ? (
                  <>
                    <span className="flex min-w-0 items-center gap-1">
                      <span className="min-w-0 text-[13px] leading-[18px] font-semibold" data-slot="name"><FileName name={displayName} hideTimestamp /></span>
                      {detailsToggle}
                    </span>
                    <span data-slot="job-error-summary" className="block text-xs leading-4 text-danger">{failure.title}</span>{parts.author?<span className="mt-0.5 block text-xs leading-4 text-muted-foreground" data-slot="meta"><span data-slot="meta-author" title={parts.author} className="inline-flex max-w-[11rem] truncate"><AuthorLink site={record.site} author={record.author} label={parts.author}/></span></span>:null}
                  </>
                ) : parts.name ? (
                  <>
                    <span className="flex min-w-0 items-center gap-1">
                      <span className="min-w-0 text-[13px] leading-[18px] font-semibold" data-slot="name"><FileName name={parts.name} hideTimestamp /></span>
                      {detailsToggle}
                    </span>
                    <span className="block text-[13px] leading-5 text-muted-foreground" data-slot="meta">
                      {saved ? <>
                        <MetaLine pill quietStatus pop={savedPop} status={parts.beforeAuthor} author={parts.author} site={record.site} authorData={record.author} size={[fileType(parts.name),savedSize,durationLabel].filter(Boolean).join(' · ')}/>
                        {record.filenameKind!=="actual" ? <span className="block text-xs">{t("row.intended")}</span> : null}
                      </> : <span className="line-clamp-2">{metadata}</span>}
                    </span>
                  </>
                ) : (
                  <span className="flex min-w-0 items-start gap-1"><span className="line-clamp-2 text-[13px] leading-snug" data-slot="legacy">{metadata}</span>{detailsToggle}</span>
                )}
              </span>
              {unread ? (
                <Badge variant="outline" className={cn("shrink-0 border-danger/50 bg-danger/10 px-1.5 py-0 text-[11px] text-danger",gallery&&"sr-only")}>
                  {t("row.new")}
                </Badge>
              ) : null}
          </div>
          {destination?<span data-slot="row-destination" className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">{destination}</span>:null}
          {gallery?actions:<div className="ml-auto flex shrink-0 items-center gap-1">
            <span className="mr-1 text-xs text-muted-foreground tabular-nums max-sm:hidden" data-slot="time">{time}</span>
            {actions}
          </div>}
        </div>
        {children}

    </li>
  )
}
