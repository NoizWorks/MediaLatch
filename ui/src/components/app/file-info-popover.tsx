import { useLayoutEffect, useRef, useState, type ReactNode } from "react"
import { TactileCheck as Check, TactileClose as X, TactileCopy as ClipboardCopy, TactileExternal as ExternalLink, TactileInfo as Info } from "@/components/ui/tactile-icons"
import { Dialog } from "radix-ui"
import { Button } from "@/components/ui/button"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { AuthorLink } from "@/components/app/author-link"
import { GENERATED_PREFIX } from "@/components/app/file-name"
import { ResultDetails, type DetailsEnv } from "@/components/app/result-details"
import { authorProfileUrl, copyText, formatBytes, formatDateTime, formatDuration, hasReport, jobFailure, postUrlOf, summarize } from "@/core/present.js"
import { useI18n } from "@/hooks/use-i18n"
import { getEnv } from "@/lib/env"
import {useActionNotification} from "@/components/app/action-notifications"

/* eslint-disable @typescript-eslint/no-explicit-any */
export function FileInfoPopover({ name, job, record, env, defaultOpen = false, triggerSlot = "job-info", onOpenOperation, showPost, onOpenFull, modal = false, onDimensions }: {
  name: string; job?: any; record?: any; env?: DetailsEnv; defaultOpen?: boolean; triggerSlot?: string
  onOpenOperation?: (id: string) => void | Promise<boolean>; showPost?: boolean; onOpenFull?: (record: any) => void
  modal?: boolean; onDimensions?: (id: string, op: string, width: number, height: number) => void
}) {
  const { t, lang, locale } = useI18n()
  const notify=useActionNotification()
  const [open, setOpen] = useState(defaultOpen), [copyStatus, setCopyStatus] = useState<"name"|"source"|"nameFailed"|"sourceFailed"|null>(null)
  const [content, setContent] = useState<HTMLDivElement | null>(null)
  const [routedFolder, setRoutedFolder] = useState("")
  const trigger = useRef<HTMLButtonElement | null>(null), restoreFocus = useRef(false)
  const report = !!record && !!env && hasReport(record)
  const [reportOpen, setReportOpen] = useState(defaultOpen && report)

  useLayoutEffect(() => {
    if (!open) return
    setRoutedFolder("")
    if (!job?.id || !job.op || job.state !== "complete" || job.archived) return
    let closed = false
    void (async () => {
      const check = await getEnv().chrome.runtime.sendMessage({action:"IMAGE_PREVIEW_CHECK",id:job.id,op:job.op})
      if (!check?.success || closed) return
      if (typeof check.routedFolder === "string") setRoutedFolder(check.routedFolder)
    })().catch(()=>{})
    return () => { closed = true }
  }, [open, job?.id, job?.op, job?.state, job?.archived])

  const width=record?.output?.width ?? record?.width ?? job?.width
  const height=record?.output?.height ?? record?.height ?? job?.height
  const resolution=Number.isSafeInteger(width)&&width>0&&Number.isSafeInteger(height)&&height>0?`${width} × ${height}`:""
  useLayoutEffect(()=>{
    if(open&&resolution&&job?.id&&job.op)onDimensions?.(job.id,job.op,width,height)
  },[open,resolution,job?.id,job?.op,width,height,onDimensions])

  // Reflect open popover state onto the gallery card directly so Blink needs no :has() scan across every download row.
  useLayoutEffect(() => {
    if (modal || !open) return
    const card = trigger.current?.closest<HTMLElement>('[data-job],[data-slot="result-item"]')
    if (!card) return
    card.dataset.infoOpen = ""
    return () => { delete card.dataset.infoOpen }
  }, [modal, open])

  // Reserve the actual footer height, including wrapped labels in narrow popups.
  useLayoutEffect(() => {
    if (!modal || !content) return
    const footer = trigger.current?.closest('[data-popup="quick"]')?.querySelector(":scope > footer")
    if (!footer) return
    const fit = () => content.style.setProperty("--quick-info-footer", `${footer.getBoundingClientRect().height}px`)
    const resize = typeof ResizeObserver === "function" ? new ResizeObserver(fit) : null
    fit()
    resize?.observe(footer)
    return () => resize?.disconnect()
  }, [content, modal])

  function renderDetails() {
    const runtime = getEnv(), j = job || {}, unknown = t("fileInfo.unknown")
    const source=postUrlOf(runtime.FB,record || {}) || postUrlOf(runtime.FB,j)
    const copy=async(value:string,kind:"name"|"source")=>{
      setCopyStatus(null)
      try{
        await copyText(value,env?.navigator || runtime.navigator)
        setCopyStatus(kind)
        notify(t(kind==="name"?"fileInfo.copied":"downloads.sourceCopied"))
      }catch{
        setCopyStatus(kind==="name"?"nameFailed":"sourceFailed")
        notify(t(kind==="name"?"fileInfo.copyFailed":"downloads.copyFailed"),"error")
      }
    }
    const errorCode = j.error || record?.failure?.code
    const failure = errorCode && errorCode !== "CANCELLED" ? jobFailure(runtime.FB, errorCode, lang) : record?.state === "failed" && env ? summarize(env.FB, record, lang) : null
    const state = j.state || record?.state
    const providerKey = "cloud.name." + j.cloud, providerLabel = j.cloud ? t(providerKey) : ""
    const provider = providerLabel && providerLabel !== providerKey ? providerLabel : unknown
    const status = j.location === "cloud" && ["exporting", "complete"].includes(state)
      ? t("cloud.job." + state, { provider })
      : j.state ? t("downloads." + state) : record && env ? summarize(env.FB, record, lang).title : unknown
    const mime = j.verifiedMime || (["verified_mime", "converted_output"].includes(record?.output?.evidence) ? record?.output?.mime : "")
    const output = record?.output
    const seconds = output?.durationSec ?? record?.durationSec
    const duration = seconds > 0 && Number.isFinite(seconds) ? formatDuration(seconds,lang) : ""
    const mediaEvidence = [resolution, duration].filter(Boolean).join(" · ")
    const kind = [mime, mediaEvidence].filter(Boolean).join(" · ")
    const subtype = mime.split("/").at(-1)?.toUpperCase()
    const shortType = subtype === "JPEG" ? "JPG" : subtype
    const actionClass = modal ? "ml-sub size-7 shrink-0 gap-1.5 rounded-full" : "size-6 shrink-0 rounded-full"
    const timestamp = GENERATED_PREFIX.exec(name)?.[1] || ""
    const dot = name.lastIndexOf(".")
    const extension = dot > timestamp.length && name.length - dot <= 10 ? dot : name.length
    const author = runtime.FB.authorLabel(j.site || record?.site, j.author || record?.author)
    const destination = j.archived ? "" : j.location === "cloud" ? provider
      : j.location === "directory" ? t("cloud.where.directory") : j.location === "browser" ? t("cloud.where.browser") : ""
    const outputSize = Number.isFinite(record?.output?.sizeBytes) && record.output.sizeBytes >= 0
    const size = outputSize ? record.output.sizeBytes : j.received > 0 ? j.received : null
    const sizeText = size === null ? unknown : (record?.output?.sizeKind && record.output.sizeKind !== "measured" ? "≈ " : "") + formatBytes(size, lang)
      + (!outputSize && j.received > 0 && j.total > j.received ? " / " + formatBytes(j.total, lang) : "")
    const added = j.createdAt || record?.createdAt
    const site = j.site || record?.site
    const siteKey = "statistics.site." + site, siteLabel = site && site !== "unknown" ? t(siteKey) : unknown
    const addedText = added > 0 ? formatDateTime(added, locale) + " · " + (siteLabel === siteKey ? site : siteLabel) : unknown
    const fact = (label: string, value: ReactNode, title?: string) => <div data-slot="file-info-fact" className="min-w-0 space-y-1 px-2.5 py-2">
      <dt className="text-[10px] leading-3 tracking-wide text-muted-foreground uppercase">{label}</dt><dd className="min-w-0 wrap-anywhere text-xs leading-4 font-semibold tabular-nums" title={title}>{value}</dd>
    </div>
    const detail = (label: string, value: ReactNode, title?: string, slot?: string, hasLink?: boolean) => <div data-slot={slot==="file-info-author"?"file-info-author-row":undefined} data-has-link={hasLink?"":undefined} className="flex min-w-0 items-start justify-between gap-3 px-3 py-2">
      <dt className="max-w-[42%] shrink-0 text-[11px] leading-4 text-muted-foreground">{label}</dt><dd className="min-w-0 flex-1 text-right wrap-anywhere text-xs leading-4 font-semibold" title={title} data-slot={slot}>{value}</dd>
    </div>
    return <>
      <div className="flex items-start gap-2 border-b border-sub-edge pb-2">
        <p className="min-w-0 flex-1 line-clamp-2 wrap-anywhere text-xs leading-4 font-semibold tabular-nums whitespace-pre-wrap" title={name}><span className="text-muted-foreground">{timestamp}</span><span className="text-foreground">{name.slice(timestamp.length, extension)}</span><span className="text-muted-foreground">{name.slice(extension)}</span></p>
        <Button type="button" size="icon-xs" variant="ghost" className={actionClass} aria-label={t("downloads.copyName")} title={t("downloads.copyName")} disabled={!j.filename && !record?.filename} onClick={()=>void copy(name,"name")}>{copyStatus==="name" ? <Check/> : <ClipboardCopy/>}</Button>
        {modal?<Dialog.Close asChild><Button type="button" size="icon-xs" variant="ghost" className={actionClass} aria-label={t("row.closeDetails")}><X/></Button></Dialog.Close>:null}
      </div>
      {record?.filenameKind === "intended" ? <p className="pt-1 text-[10px] text-muted-foreground">{t("row.intended")}</p> : null}
      <dl className="mt-2.5 grid grid-cols-3 divide-x divide-(--line-hairline) rounded-[10px] border border-(--line-hairline) bg-(--sub-to)" data-slot="file-info-facts">
        {fact(t("fileInfo.type"), mime ? <span className="block text-[11px] leading-4">
          <span className="sr-only">{mime}{mediaEvidence?" · ":""}</span><span data-slot="file-info-format" aria-hidden="true" className="text-success">{shortType}</span>
          {mediaEvidence?<span className="font-normal text-muted-foreground"><span aria-hidden="true">{" · "}</span>{mediaEvidence}</span>:null}
        </span> : <span className="text-muted-foreground">{mediaEvidence || unknown}</span>, kind || unknown)}
        {fact(t(!outputSize && size !== null && state !== "complete" ? "fileInfo.received" : "details.size"), sizeText, sizeText)}
        {fact(t("details.state"), <span className={`${modal?"flex":"inline-flex"} flex-wrap items-center gap-1.5`}>{state === "complete" ? <span aria-hidden="true" className="size-1.5 shrink-0 rounded-full bg-success"/> : null}{status}</span>, status)}
      </dl>
      <dl className="mt-2 divide-y divide-(--line-hairline) rounded-[10px] border border-(--line-hairline) bg-(--sub-to)" data-slot="file-info-details">
        {detail(t("details.author"), author ? <AuthorLink site={site} author={j.author || record?.author} label={author} explainWarning/> : unknown, author || unknown, "file-info-author", !!author && !!authorProfileUrl(runtime.FB, site, j.author || record?.author))}
        {detail(t("fileInfo.addedSource"), addedText, addedText)}
        {Number.isFinite(j.previousSavedAt) ? detail(t("downloads.previousSaveShort"), <span data-slot="previous-save">{formatDateTime(j.previousSavedAt, locale)}</span>, t("downloads.previousSaveHint")) : null}
        {detail(t("details.destination"), routedFolder ? <><span className="text-foreground">{destination || unknown}</span><span className="mt-0.5 block text-[11.5px] font-normal text-muted-foreground">{routedFolder}</span></> : destination || unknown, routedFolder || destination || unknown, "job-destination")}
      </dl>
      {source?<div data-slot="file-info-source" className="mt-2 flex min-w-0 flex-wrap items-center justify-between gap-1">
        <a href={source} target="_blank" rel="noopener noreferrer" title={source} className="inline-flex min-w-0 items-center gap-1 rounded-sm text-xs text-ring underline-offset-2 hover:underline focus-visible:underline"><ExternalLink aria-hidden="true" className="size-3 shrink-0"/>{t("downloads.openSource")}</a>
        <Button type="button" size="xs" variant="ghost" className="ml-sub h-7 rounded-full px-2.5 text-foreground pointer-coarse:min-h-9" aria-label={t("downloads.copySource")} title={t("downloads.copySource")} onClick={()=>void copy(source,"source")}>{copyStatus==="source"?<Check/>:<ClipboardCopy/>}{t("embed.copyLink")}</Button>
      </div>:null}
      {failure ? <div data-slot="job-error" className="mt-2 space-y-0.5 text-xs leading-4"><p data-slot="job-error-title" className="font-semibold text-danger">{failure.title}</p><p>{failure.explanation}</p>{failure.nextStep ? <p>{failure.nextStep}</p> : null}{j.ready ? <p>{t("downloads.kept")}</p> : null}{errorCode ? <p data-slot="job-error-code" className="break-all font-mono text-[11px] text-muted-foreground">{t("failure.code", { code: errorCode })}</p> : null}</div> : null}
      {report ? <Dialog.Root open={reportOpen} onOpenChange={setReportOpen}><Dialog.Trigger asChild><Button type="button" size="sm" variant="ghost" className="mt-1 h-7 w-full text-xs" data-slot="file-info-report-trigger">{t("downloads.openReport")}</Button></Dialog.Trigger><Dialog.Portal>
        <Dialog.Overlay data-slot="file-info-report-overlay" className="fixed inset-0 z-50 bg-black/40"/>
        <Dialog.Content data-slot="file-info-report" className="fixed top-1/2 left-1/2 z-50 max-h-[calc(100dvh-24px)] w-[min(32rem,calc(100vw-24px))] overflow-y-auto overscroll-contain -translate-x-1/2 -translate-y-1/2 ml-floating-surface border border-sub-edge bg-popover p-3 pt-12 text-popover-foreground shadow-float">
          <Dialog.Title className="sr-only">{t("downloads.openReport")}: {name}</Dialog.Title><Dialog.Description className="sr-only">{t("report.privacy")}</Dialog.Description>
          <Dialog.Close asChild><Button type="button" variant="ghost" size="icon-sm" className="absolute top-2 right-2" aria-label={t("row.closeDetails")}><X/></Button></Dialog.Close>
          <ResultDetails record={record} env={env!} showPost={showPost} onOpenFull={onOpenFull}/>
        </Dialog.Content>
      </Dialog.Portal></Dialog.Root> : !j.archived && state === "failed" && onOpenOperation ? <Button type="button" variant="ghost" size="sm" className="mt-1 h-7 w-full text-xs" data-slot="open-operation" onClick={() => onOpenOperation(j.op || j.id)}>{t("downloads.openReport")}<ExternalLink/></Button> : null}
    </>
  }

  const label = `${t("row.details")}: ${name}`
  const changeOpen = (next: boolean) => { setOpen(next); if (next) setCopyStatus(null); else setReportOpen(false) }
  const infoButton = <Button ref={trigger} type="button" variant="ghost" size="icon-xs" data-slot={triggerSlot} data-file-info-trigger="" className="size-6 shrink-0 rounded-full text-muted-foreground hover:text-foreground pointer-coarse:size-9" aria-label={label} title={t("row.details")}><Info className="size-3.5"/></Button>
  if(modal)return <Dialog.Root open={open} onOpenChange={changeOpen}>
    <Dialog.Trigger asChild>{infoButton}</Dialog.Trigger>
    <Dialog.Portal>
      <Dialog.Overlay data-slot="quick-file-info-scrim" className="ml-quick-file-info-scrim"/>
      <Dialog.Content ref={setContent} data-slot="job-info-content" data-file-info-modal="" aria-modal="true" aria-describedby={undefined} inert={!open || undefined} className="ml-floating-surface ml-file-info border border-sub-edge px-3.5 py-3 text-popover-foreground">
        <Dialog.Title className="sr-only">{label}</Dialog.Title>{open || content ? renderDetails() : null}
      </Dialog.Content>
    </Dialog.Portal>
  </Dialog.Root>
  return <Popover open={open} onOpenChange={changeOpen}>
    <PopoverTrigger asChild>{infoButton}</PopoverTrigger>
    <PopoverContent ref={setContent} data-slot="job-info-content" aria-label={label} className="ml-file-info max-h-none overflow-visible px-3.5 py-3" align="start" sideOffset={8} collisionPadding={4} sticky="always"
      onEscapeKeyDown={() => { restoreFocus.current = true }} onCloseAutoFocus={event => {
        // A portalled report counts as outside interaction to Radix; Escape still belongs to the original trigger.
        if (restoreFocus.current) { event.preventDefault(); trigger.current?.focus() }
        restoreFocus.current = false
      }}>
      {open || content ? renderDetails() : null}
    </PopoverContent>
  </Popover>
}
