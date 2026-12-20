import {PathCrumbs} from "@/components/app/path-crumbs"
import {useActionNotification} from "@/components/app/action-notifications"
import {VideoFrameShortcut} from "@/components/app/video-frame"
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react"
import { Bell, CalendarDays, FolderCog, Package, ArrowRight, ArrowUpCircle, Check, CheckCircle2, ChevronDown, ChevronLeft, ChevronRight, CircleDot, Copy, Download, GripVertical, Info, Link2, ExternalLink, FileImage, Folder, FolderOpen, FolderSync, LoaderCircle, Play, RefreshCw, RotateCcw, Save, Sparkles, TriangleAlert, UserRound, X } from "lucide-react"

import { Alert, AlertDescription } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible"
import { DisclosureSummary } from "@/components/ui/disclosure-summary"
import { HelpTip } from "@/components/ui/help-tip"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group"
import { Segmented } from "@/components/ui/segmented"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Switch } from "@/components/ui/switch"
import { SiteMark } from "@/components/app/site-mark"
import { Panel, SectionHeader, SettingRow } from "@/components/app/section"
import { DestinationChooser, type CloudController } from "@/components/app/destination-chooser"
import { StorageMark } from "@/components/app/storage-mark"
import { AUTHOR_SERVICES, DEFAULTS, IMAGE_CONVERSION_FORMATS, NOTICE_CORNERS, NOTICE_DURATIONS, SAVING_PRESET_LIMIT, createSettings } from "@/core/settings.js"
import "../../../../lib/notice_renderer.js"
import "./notice-canvas.css"
import { copyText } from "@/core/present.js"
import { createUpdates, isNewer, RELEASES_URL, STORE_URL } from "@/core/updates.js"
import { CHANGELOG } from "@/core/changelog.js"
import type { createMotion } from "@/core/motion.js"
import { ReleaseNotes, releaseNotes } from "@/components/app/release-notes"
import { useI18n } from "@/hooks/use-i18n"
import { getEnv } from "@/lib/env"
import { useStore } from "@/hooks/use-store"
import { cn } from "@/lib/utils"

/* eslint-disable @typescript-eslint/no-explicit-any */
export type SettingsController = ReturnType<typeof createSettings>

// Only the full extension page exposes a test notice, with no worker actions.
const noticeWindow = getEnv().window
if (noticeWindow.top === noticeWindow && !noticeWindow.__mediaLatchNotices && noticeWindow.chrome?.runtime?.onMessage &&
    noticeWindow.location.protocol === "chrome-extension:" && noticeWindow.location.hostname === noticeWindow.chrome.runtime.id) {
  noticeWindow.__mediaLatchNotices = true
  const { test, motionChanged } = noticeWindow.MediaLatchNoticeRenderer({
    reduced: () => {
      const override = noticeWindow.document.documentElement.dataset.motion
      return override === "reduced" || override !== "full" && noticeWindow.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches
    },
  })
  noticeWindow.document.addEventListener("medialatch-motion-change", motionChanged)
  noticeWindow.MediaLatchNoticeTest = test
}

function Hint({ children, secondary = false, id }: { children: React.ReactNode; secondary?: boolean; id?: string }) {
  return (
    <p id={id} className={cn("text-xs leading-[18px] text-muted-foreground", secondary && "max-w-[72ch]")}>
      {children}
    </p>
  )
}

/** Recessed 8px segmented tracks (Simple/Advanced, destination) and their segments; the selected segment is the pressed button. */
const SEGMENTED = "flex w-fit max-w-full flex-wrap items-center gap-0.5 rounded-[8px] border border-sub-edge bg-(--sub-to) p-0.5 shadow-[inset_0_1px_2px_rgb(0_0_0/0.22)]"
const SEGMENT = "h-auto min-h-8 rounded-[6px] border border-transparent px-3 whitespace-normal pointer-coarse:min-h-10"

function focusAuthorFolders() {
  const el = document.getElementById('authorFoldersLabel')
  const details = el?.closest('details')
  if (details) details.open = true
  if (el) {
    el.tabIndex = -1
    el.focus()
    el.addEventListener('blur', () => { el.removeAttribute('tabindex') }, { once: true })
  }
}

/** The one example of where a new save lands: the draft's own settings.preview() as root / subfolder / layout levels / file name.
 *  Display only, never a saved file or an absolute path. #folderPreviewHint/#folderPreviewPath keep the plain text for assistive technology and errors. */
function LiveOutput({ s, preview }: { s: any; preview: { text: string; error: boolean; kinds?:string[]; tokens?:string[] } }) {
  const { t } = useI18n()
  const F = getEnv().FolderPath
  const subfolders = F.normalizeRoot(s.subfolder).root.split("/").filter(Boolean).length
  return (
    <div data-slot="live-output" className="ml-sub flex flex-wrap items-center gap-x-4 gap-y-2 px-3 py-2.5 sm:px-4">
      <p id="folderPreviewHint" className={cn("flex min-w-0 shrink-0 flex-col gap-0.5", preview.error && "w-full")}>
        <span data-slot="live-output-label" className="inline-flex items-center gap-1.5 text-[11px] leading-4 font-bold tracking-[0.06em] text-ring uppercase"><span className="size-1.5 rounded-full bg-ring" aria-hidden="true" />{t("saving.liveOutput")}</span>
        <span className="text-xs leading-4 text-muted-foreground">{t("saving.liveOutputNote")}</span>
        <span id="folderPreviewPath" data-error={preview.error ? "true" : "false"} className={preview.error ? "mt-1 block font-mono break-all text-danger" : "sr-only"}>{s.loaded ? preview.text : ""}</span>
      </p>
      {s.loaded && !preview.error ? <div className="min-w-0 flex-1 basis-72"><PathCrumbs text={preview.text} subfolders={subfolders} kinds={preview.kinds} tokens={preview.tokens} onActivate={(kind)=>{
        if(kind==='author'){focusAuthorFolders();return}
        if(kind==='subfolder')document.getElementById('subfolderInput')?.focus()
      }}/></div> : null}
    </div>
  )
}

/** Order stays explicit after selection; an idle option reserves no invisible icon space. */
function TokenMark({ order }: { order?: number }) {
  return order === undefined
    ? <span data-slot="choice-mark" aria-hidden="true"><Check data-slot="selection-check" className="size-3.5"/></span>
    : <span data-slot="token-order" className="mr-2 inline-flex size-5 shrink-0 items-center justify-center rounded-[5px] bg-primary text-xs font-semibold text-primary-foreground tabular-nums" aria-hidden="true">{order}</span>
}

const LOAD_ERROR = "settings.error.load"
/** Stands in for the cloud controller on pages that do not create one (hooks cannot be conditional). */
const NO_CLOUD_STATE = { backend: "local", providers: [] }
const NO_CLOUD = { getState: () => NO_CLOUD_STATE, subscribe: () => () => {} }

/** Saving/Embed before their values are read: a loading line, or the read failure with a retry through the same load(). */
function LoadState({ settings, s }: { settings: SettingsController; s: any }) {
  const { t, msg } = useI18n()
  if (s.loaded) return null
  if (s.status.type === "error" && s.status.message === LOAD_ERROR)
    return (
      <Alert variant="destructive" data-slot="settings-load-error">
        <AlertDescription className="flex flex-wrap items-center gap-2">
          <span>{msg(s.status.message)}</span>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={async (e) => {
              // the alert (and this button) disappears after a successful read: focus moves to the panel
              const panel = e.currentTarget.closest<HTMLElement>('[role="tabpanel"]')
              await settings.load()
              if (settings.store.getState().loaded) panel?.focus()
            }}
          >
            <RotateCcw aria-hidden="true" />
            {t("settings.retryLoad")}
          </Button>
        </AlertDescription>
      </Alert>
    )
  return <p role="status" className="text-sm text-muted-foreground" data-slot="settings-loading">{t("settings.loading")}</p>
}

/**
 * One contextual Save/Discard bar for "Saving" and "Embed". Clean forms keep only the live status, without a visible footer.
 */
export function SaveAction({ settings }: { settings: SettingsController }) {
  const s: any = useStore(settings.store)
  const { t, msg } = useI18n()
  const notify=useActionNotification()
  const lastStatus=useRef(s.status)
  useEffect(()=>{
    if(lastStatus.current===s.status)return
    lastStatus.current=s.status
    if(s.status.message && (s.status.type==='success'||s.loaded&&!s.dirty&&s.status.type==='error'))notify(msg(s.status.message),s.status.type)
  },[s.status,s.loaded,s.dirty,notify,msg])
  // One line for the whole lifecycle: reading, saving, an error (kept until the next attempt), unsaved edits, then success.
  // A success message never hides a draft that differs from storage. A read failure is shown with its retry in the panels.
  const { message, type } = s.status
  const showActions = s.dirty || s.saving
  const saveBar = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const element = saveBar.current
    if (!showActions || !element) return
    const root = element.ownerDocument.documentElement
    // The bar appears on the first edit (or wraps taller): scroll-padding only helps later scrolling, so the field being edited, if the bar now covers it, is brought back above it. Focus and the draft are untouched.
    const reveal = () => {
      const field = element.ownerDocument.activeElement
      if (!field || element.contains(field) || !field.closest?.('[role="tabpanel"]')) return
      const bar = element.getBoundingClientRect(), box = field.getBoundingClientRect()
      if (box.bottom > bar.top && box.top < bar.bottom) field.scrollIntoView?.({ block: 'nearest', inline: 'nearest' })
    }
    const measure = () => { root.style.setProperty('--settings-save-clearance', `${element.getBoundingClientRect().height + 24}px`); reveal() }
    measure()
    const Observer = element.ownerDocument.defaultView?.ResizeObserver
    const observer = Observer ? new Observer(measure) : null
    observer?.observe(element)
    return () => { observer?.disconnect(); root.style.removeProperty('--settings-save-clearance') }
  }, [showActions])
  const state = !s.loaded ? (type === "error" ? "" : "loading") : s.saving ? "saving" : type === "error" ? (showActions ? "error" : "") : s.dirty ? "dirty" : message ? type : ""
  const text = state === "loading" ? t("settings.loading") : state === "saving" ? t("settings.saving") : state === "dirty" ? t("settings.unsaved") : state ? msg(message) : ""
  return (
    <div ref={saveBar} id="settingsSaveBar" data-slot="save-action" data-state={state} tabIndex={-1} className={showActions ? "ml-surface flex w-full max-w-full flex-col items-end gap-3 p-3 shadow-float sm:flex-row-reverse sm:items-center sm:justify-between sm:pl-4" : "sr-only"}>
      {showActions?<div className="flex max-w-full flex-wrap justify-end gap-2">
      {s.dirty?<Button id="discardSettingsButton" variant="ghost" disabled={s.saving || s.picking || s.requestingDirectory} onClick={e=>{const panel=e.currentTarget.closest<HTMLElement>('[role="tabpanel"]');if(settings.discard())panel?.focus()}}><RotateCcw/>{t("settings.discard")}</Button>:null}
      <Button id="saveButton" type="button" className="h-auto min-h-9 max-w-full py-1.5 whitespace-normal" disabled={!s.loaded || !s.dirty || s.saving || s.picking || s.requestingDirectory} onClick={async (e) => {
        const button = e.currentTarget, panel = button.closest<HTMLElement>('[role="tabpanel"]'), focused = document.activeElement === button
        const saved=await settings.save()
        if (saved && !settings.store.getState().dirty && focused && (document.activeElement === button || document.activeElement === document.body)) panel?.focus()
      }}>
        <Save />
        {t("savebar.save")}
      </Button>
      </div>:null}
      <div
        id="statusMessage"
        aria-live={state==="success"?"off":"polite"}
        data-type={state}
        className={cn("flex min-h-4 max-w-full items-center justify-end gap-1.5 text-right text-xs leading-[18px] text-muted-foreground", s.dirty && "sm:justify-start sm:text-left", state === "success" && "text-success", state === "error" && "text-danger", state === "dirty" && "font-medium text-foreground")}
      >
        {state === "success" ? <CheckCircle2 data-slot="status-mark" className="size-3.5 shrink-0" aria-hidden="true" /> : null}
        {state === "error" ? <TriangleAlert className="size-3.5 shrink-0" aria-hidden="true" /> : null}
        {state === "dirty" ? <CircleDot className="size-3.5 shrink-0 text-ring" aria-hidden="true" /> : null}
        {state === "saving" || state === "loading" ? <LoaderCircle className="size-3.5 shrink-0 motion-safe:animate-spin" aria-hidden="true" /> : null}
        <span key={state} data-slot="status-value" className="min-w-0 wrap-anywhere">{text}</span>
      </div>
    </div>
  )
}

/** "Saving": destination, subfolder and folder organization. Edited here, written by the explicit save action at the bottom right. */
/** Explicit preview and apply; the file never carries grants, source URLs or saved media. */
export function SettingsTransfer({settings}:{settings:SettingsController}) {
  const s:any=useStore(settings.store),{t}=useI18n()
  const [over,setOver]=useState(false)
  const locked=!s.loaded || s.dirty || s.saving
  // Browse and drop share one path: size bound, text read, then the controller validates and prepares a preview; nothing is applied here.
  const importFile=async(file?:File)=>{if(!file)return;try{if(file.size>32768)throw Error();await settings.prepareImport(await file.text())}catch{settings.transferError('settings.importInvalid')}}
  const label=(key:string):string=>{
    if(key==='previewCacheLimitMiB')return t('data.cacheLimit')
    if(key==='namedSavingPresetsV1')return t('saving.presets')
    const labels:Record<string,string>={stripShareTracking:'embed.stripTracking',subfolder:'saving.folderLabel',folderOrganizationMode:'saving.modeLabel',customFolderTemplate:'saving.customTemplate',siteSubfolderOverrides:'saving.overrides',typeSubfolderOverrides:'saving.typeNames',booruAuthorFolders:'saving.booruAuthors',filenameTemplate:'saving.filenameTemplate',filenameServices:'saving.nameServices',filenameDateSource:'saving.dateSource',askMp4Format:'saving.askMp4Format',imageConversion:'saving.imageConversion',notifySuccess:'notify.switch',noticeCorner:'notify.corner',noticeDurationMs:'notify.duration',uiTheme:'theme.label',uiLanguage:'language.label'}
    const author=AUTHOR_SERVICES.find(([id])=>id===key)
    if(author)return `${t('saving.authorFolders')} · ${author[1]}`
    const [profile,field]=key.split('.')
    if(field)return `${label(field)} · ${t('cloud.name.'+(({savingProfileGoogleDrive:'google_drive',savingProfileYandexDisk:'yandex_disk',savingProfileMega:'mega',savingProfileTelegram:'telegram'} as Record<string,string>)[profile]))}`
    if(key.endsWith('ShareHost'))return `${t(EMBED_FIELDS.find(field=>field.key===key)?.label || 'tab.embed')} · ${t('tab.embed')}`
    return t(labels[key])
  }
  const value=(v:any,key?:string)=>key==='previewCacheLimitMiB'?(v===null?t('data.cacheUnlimited'):v===undefined?t('settings.default'):(Number(v)<1024?`${v} MiB`:`${Number(v)/1024} GiB`)):key==='namedSavingPresetsV1'?t('saving.presetsCount',{n:Array.isArray(v)?v.length:0}):v===undefined?t('settings.default'):typeof v==='boolean'?t(v?'settings.on':'settings.off'):key==='filenameServices'?(v==='all'?t('saving.nameServicesAll'):Array.isArray(v)&&!v.length?t('saving.nameServicesNone'):Array.isArray(v)?v.map((x:string)=>serviceLabel(t,x)).join(', '):String(v)):key==='filenameDateSource'?t('saving.dateSource.'+v):v && typeof v==='object'?JSON.stringify(v):String(v)
  const download=async()=>{
    const text=await settings.exportPortable();if(!text)return
    try{const url=URL.createObjectURL(new Blob([text],{type:'application/json'})),a=document.createElement('a');a.href=url;a.download='medialatch-settings.json';document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),60000)}catch{settings.transferError()}
  }
  return <section aria-labelledby="settingsTransferLabel" className="ml-backup-card" data-slot="settings-transfer">
    <div className="ml-backup-tile-head">
    <span className="ml-backup-icon" aria-hidden="true"><FolderSync className="size-4"/></span>
    <h3 id="settingsTransferLabel" title={t('settings.transferShort')}>{t('settings.transferShort')}</h3>
    </div>
    <p className="ml-backup-description sr-only">{t('settings.transferSummaryShort')}</p>
    <div className="ml-backup-actions">
      <Button type="button" variant="outline" size="sm" className="ml-backup-export" aria-label={`${t('data.export')} · ${t('settings.transfer')}`} disabled={!s.loaded || s.saving} onClick={()=>void download()}><Download/>{t('data.exportShort')}</Button>
      {/* The native file input stays the control (label, keyboard, picker); its label is the Import button and also accepts a dropped file through the same path. */}
      <label data-slot="import-dropzone" data-over={over?"true":undefined} data-disabled={locked?"true":undefined} className="ml-backup-import"
        onDragOver={e=>{if(locked)return;e.preventDefault();setOver(true)}} onDragLeave={()=>setOver(false)} onDrop={e=>{e.preventDefault();setOver(false);if(!locked)void importFile(e.dataTransfer?.files?.[0])}}>
        <FolderOpen data-slot="dropzone-icon" className="size-4 shrink-0" aria-hidden="true"/>
        <span>{t('data.importShort')}</span>
        <input id="settingsImport" type="file" accept="application/json,.json" aria-label={`${t('data.import')} · ${t('settings.transfer')}`} className="absolute inset-0 size-full cursor-pointer opacity-0" disabled={locked} onChange={e=>{const file=e.currentTarget.files?.[0];e.currentTarget.value='';void importFile(file)}}/>
      </label>
    </div>
    {s.dirty?<Hint>{t('settings.importDirty')}</Hint>:null}
    {s.transfer.error?<Alert variant="destructive" role="alert"><AlertDescription>{t(s.transfer.error)}</AlertDescription></Alert>:null}
    {s.transfer.preview?<div data-slot="settings-import-preview" className="ml-sub space-y-2.5 p-3.5"><p className="text-sm font-medium">{t('settings.importPreview',{n:s.transfer.preview.changes.length})}</p><dl className="divide-y divide-sub-edge text-xs leading-[18px]">{s.transfer.preview.changes.map((row:any)=><div key={row.key} className="grid gap-1 py-1.5 sm:grid-cols-2"><dt className="font-medium">{label(row.key)}</dt><dd className="break-all text-muted-foreground"><span className="line-through decoration-muted-foreground/60">{value(row.before,row.field||row.key)}</span> → <span className="text-foreground">{value(row.after,row.field||row.key)}</span></dd></div>)}</dl><div className="flex justify-end"><Button type="button" disabled={s.saving || s.dirty || !s.transfer.preview.changes.length} onClick={()=>void settings.applyImport()}>{t('settings.applyImport')}</Button></div></div>:null}
  </section>
}

function SavingPresets({settings}:{settings:SettingsController}) {
  const s:any=useStore(settings.store),{t,msg}=useI18n(),[name,setName]=useState(''),[selected,setSelected]=useState('')
  const presets=s.presets || [],chosen=presets.some((p:any)=>p.name===selected)?selected:''
  const unavailable=!s.loaded || s.saving || s.picking,locked=unavailable || s.presetBusy
  const full=presets.length>=SAVING_PRESET_LIMIT && !presets.some((p:any)=>p.name.toLocaleLowerCase()===name.trim().normalize('NFC').toLocaleLowerCase())
  return <details className="@container ml-surface overflow-hidden" data-slot="saving-presets">
    <DisclosureSummary icon={<FolderSync/>} hint={<span data-slot="saving-preset-count" className="tabular-nums">{t('saving.presetsCount',{n:presets.length+'/'+SAVING_PRESET_LIMIT})}</span>} className="px-4 py-3 hover:bg-secondary sm:px-5">{t('saving.presets')}</DisclosureSummary>
    <div data-slot="details-grid-body">
    {s.profile!=='telegram'?<div className="grid gap-2.5 @min-[25rem]:grid-cols-3 border-t border-sub-edge px-4 py-3 sm:px-5" role="group" aria-label={t('saving.starter.title')} data-slot="saving-starters">
      {([["art",FileImage],["month",CalendarDays],["flat",Folder]] as const).map(([id,Icon])=><Button key={id} type="button" variant="outline" size="sm" data-starter={id} disabled={locked} onClick={()=>settings.applyStarter(id)} className="h-auto min-h-9 min-w-0 justify-start gap-2 py-2 text-left whitespace-normal @min-[25rem]:items-start"><Icon aria-hidden="true"/><span className="min-w-0 wrap-anywhere"><span className="block font-semibold">{t('saving.starter.'+id)}</span><span className="block text-xs font-normal text-muted-foreground">{t('saving.starter.'+id+'Hint')}</span></span></Button>)}
    </div>:null}
    <div className="space-y-3 border-t border-sub-edge px-4 py-3 sm:px-5" aria-busy={s.presetBusy}>
      <p className="text-xs leading-5 text-muted-foreground">{t('saving.presetsHint')}</p>
      <form className="flex flex-wrap gap-2" onSubmit={e=>{e.preventDefault();if(locked || !name.trim() || full)return;const focused=document.activeElement;void settings.writePreset(name).then(ok=>{if(ok){setSelected(name.trim().normalize('NFC'));setName('');if(document.activeElement===focused || document.activeElement===document.body)document.getElementById('savingPresetName')?.focus()}})}}>
        <Label htmlFor="savingPresetName" className="sr-only">{t('saving.presetName')}</Label>
        <Input id="savingPresetName" className="min-w-0 flex-1 basis-48" maxLength={48} value={name} onChange={e=>setName(e.target.value)} placeholder={t('saving.presetName')} disabled={unavailable} readOnly={s.presetBusy} aria-describedby={full?'savingPresetLimit':undefined}/>
        <Button type="submit" variant="outline" size="sm" disabled={unavailable || !name.trim() || full} aria-disabled={s.presetBusy} className="aria-disabled:opacity-50"><Save/>{t('saving.presetStore')}</Button>
      </form>
      {full?<p id="savingPresetLimit" role="status" className="text-xs leading-5 text-muted-foreground">{t('saving.presetsFull',{limit:SAVING_PRESET_LIMIT})}</p>:null}
      {presets.length?<div className="flex flex-wrap gap-2">
        <Select value={chosen} onValueChange={setSelected} disabled={locked}><SelectTrigger aria-label={t('saving.presets')} className="min-w-0 flex-1 basis-48"><SelectValue placeholder={t('saving.presetChoose')}/></SelectTrigger><SelectContent>{presets.map((p:any)=><SelectItem key={p.name} value={p.name}>{p.name}</SelectItem>)}</SelectContent></Select>
        <Button type="button" variant="outline" size="sm" disabled={locked || !chosen} onClick={()=>settings.applyPreset(chosen)}>{t('saving.presetApply')}</Button>
        <Button type="button" variant="outline" size="sm" disabled={locked || !chosen} onClick={()=>settings.applyPreset(chosen,true)}>{t('saving.presetApplyAll')}</Button>
        <Button type="button" variant="ghost" size="sm" disabled={unavailable || !chosen} aria-disabled={s.presetBusy} className="aria-disabled:opacity-50" onClick={e=>{if(locked || !chosen)return;const button=e.currentTarget;void settings.writePreset(chosen,true).then(ok=>{if(ok && (document.activeElement===button || document.activeElement===document.body))document.getElementById('savingPresetName')?.focus()})}}>{t('saving.presetRemove')}</Button>
      </div>:null}
      {s.presetError?<p role="alert" className="text-xs text-danger">{msg(s.presetError)}</p>:null}
    </div>
    </div>
  </details>
}

const savingHighlightFor=(target:EventTarget|null)=>{
  const el=target instanceof Element?target:null
  if(!el)return ''
  const crumb=el.closest<HTMLElement>('[data-slot="path-crumb"][data-output-token]')
  if(crumb){
    const tokens=(crumb.dataset.outputToken||'').split(/\s+/).filter(Boolean).map(tok=>'crumb-'+tok)
    if(crumb.dataset.target==='author')tokens.push('crumb-author-target')
    return tokens.join(' ')
  }
  const folderTok=el.closest<HTMLElement>('[data-slot="folder-token"][data-token]')
  if(folderTok)return (folderTok.dataset.token||'').split(/\s+/).filter(Boolean).map(tok=>'from-'+tok).join(' ')
  if(el.closest('[data-slot="author-chip"]'))return 'from-author'
  if(el.closest('[data-slot="filename-tokens"] [data-slot="token-chip"]'))return 'from-file'
  if(el.closest('[data-slot="destination-tile"]'))return 'from-root'
  if(el.closest('[data-slot="subfolder-row"]'))return 'from-subfolder'
  return ''
}
const syncSavingHighlight=(section:HTMLElement,next:string)=>{
  if(next){if(section.dataset.savingHighlight!==next)section.dataset.savingHighlight=next}
  else if(section.dataset.savingHighlight!==undefined)delete section.dataset.savingHighlight
}

export function SavingPanel({ settings, save, cloud = null, onManageStorage, headerActions }: { settings: SettingsController; save?: ReactNode; cloud?: CloudController | null; onManageStorage?: () => void; headerActions?:ReactNode }) {
  const s: any = useStore(settings.store)
  const c: any = useStore((cloud ? cloud.store : NO_CLOUD) as any)
  const { t, msg, lang } = useI18n()
  // The destination choice selects the Saving profile the form edits. Every profile keeps its own unsaved draft; choosing a destination saves and discards nothing.
  useEffect(() => { if (cloud && c.status === "ready") settings.setProfile(c.backend) }, [settings, cloud, c.status, c.backend])
  const toCloud = s.profile !== 'local'
  const preview = settings.preview(lang, s)
  const previewInSaveBar=!!save&&s.dirty&&s.status.type==='error'&&preview.error&&preview.text===msg(s.status.message)
  const destination = s.saveDirectoryId ? s.directoryName || t('saving.selectedFolder') : t('saving.browserFolder')
  return (
    <section
      data-slot="saving"
      className="space-y-4"
      onPointerOver={e=>syncSavingHighlight(e.currentTarget,savingHighlightFor(e.target))}
      onPointerLeave={e=>syncSavingHighlight(e.currentTarget,savingHighlightFor(e.currentTarget.ownerDocument.activeElement))}
      onFocus={e=>syncSavingHighlight(e.currentTarget,savingHighlightFor(e.target))}
      onBlur={e=>syncSavingHighlight(e.currentTarget,e.relatedTarget&&e.currentTarget.contains(e.relatedTarget as Node)?savingHighlightFor(e.relatedTarget):'')}
    >
      <SectionHeader icon={<FolderCog/>} title={t("nav.savingStorage")} titleAddon={headerActions} description={t("section.saving")}><UniversalSetup settings={settings} s={s} /></SectionHeader>
      {save?<LoadState settings={settings} s={s} />:null}
      <Panel className="ml-saving-context" slot="saving-destination">
        {cloud?<div className="ml-saving-profile-strip px-4 py-3 sm:px-5">{c.status==='error'?<DestinationChooser cloud={cloud} onManage={onManageStorage}/>:<div className="flex flex-wrap items-center gap-2" data-slot="saving-profiles"><span className="text-xs font-medium text-muted-foreground">{t('cloud.destination')}</span><Segmented role="group" aria-label={t('cloud.destination')} className="flex min-w-0 flex-wrap gap-1 rounded-lg border border-sub-edge p-1">{['local','google_drive','yandex_disk','mega'].map(profile=><Button key={profile} type="button" variant="ghost" size="sm" data-slot="saving-profile-choice" data-profile={profile} aria-pressed={c.status==='ready'&&c.backend===profile} disabled={c.status!=='ready'||!!c.busy||profile!=='local'&&!c.providers.some((p:any)=>p.id===profile&&p.state==='connected')} onClick={()=>void cloud.select(profile)}><span className="[&_svg]:size-4 [&_img]:size-4"><StorageMark provider={profile}/></span>{t('cloud.name.'+profile)}</Button>)}</Segmented></div>}{save&&c.error?<p role="alert" className="text-xs text-danger">{t(c.error.key)}</p>:null}<div className="flex min-w-0 items-center gap-1"><p data-slot="saving-profile" className="text-xs font-medium text-muted-foreground">{t('saving.profileLabel',{name:t('cloud.name.'+s.profile)})}</p><EmbedHelp label={t('saving.profileLabel',{name:t('cloud.name.'+s.profile)})}><p data-slot="destination-scope">{t(toCloud?'cloud.saving.cloudNote':'cloud.saving.pcNote',{name:t('cloud.name.'+s.profile)})}</p></EmbedHelp></div>{s.dirtyProfiles.some((profile:string)=>profile!==s.profile)?<Hint>{t('saving.profileOtherDraft')}</Hint>:null}</div>:null}
        <VideoFrameShortcut/>
        <LiveOutput s={s} preview={previewInSaveBar?{...preview,text:''}:preview}/>
      </Panel>

      <div className="ml-saving-studio" data-slot="saving-studio">
      {s.profile!=='telegram'?<Panel glow className="@container divide-y-0" slot="saving-hierarchy">
          <section hidden={s.profile==='telegram'} aria-labelledby="destinationLabel" tabIndex={-1} data-slot="saving-location" className="ml-saving-location space-y-2.5 px-4 py-3 sm:px-5">
            <div data-slot="destination-split" className="grid items-stretch gap-3 @min-[30rem]:grid-cols-2">
              <div data-slot="destination-tile" className="grid h-full min-w-0 grid-cols-[auto_minmax(0,1fr)] content-between items-center gap-x-3 gap-y-2.5 rounded-xl bg-(--sub-to)/75 p-3">
                <span className={cn("ml-sub flex size-9 shrink-0 items-center justify-center rounded-[10px]", toCloud ? "text-muted-foreground" : "text-ring")} aria-hidden="true"><Folder className="size-[18px]" /></span>
                <div className="min-w-0">
                  <div className="flex items-center gap-1"><h3 id="destinationLabel" className="text-[15px] leading-5 font-semibold">{t('saving.baseFolder')}</h3>
                  <EmbedHelp label={t('saving.baseFolder')}><p>{t('saving.baseFolderHint')}</p><p className="mt-1.5">{t(s.saveDirectoryId?'saving.selectedFolderLimit':'saving.browserFolderHint')}</p><p className="mt-1.5">{t('saving.folderHint')}</p></EmbedHelp></div>
                  <p data-slot="destination-current" className="text-xs leading-[18px] text-muted-foreground wrap-anywhere">{destination}{toCloud?` · ${t('cloud.saving.pcOnly')}`:''}</p>
                </div>
                <Segmented role="group" aria-label={t('saving.baseFolder')} data-slot="destination-mode" data-pc-only={toCloud ? "true" : undefined} className={cn(SEGMENTED,"col-span-2 grid w-full grid-cols-2 rounded-[10px]")}>
                  <Button type="button" variant={s.saveDirectoryId?'ghost':'secondary'} size="sm" className={SEGMENT} aria-pressed={!s.saveDirectoryId} disabled={!s.loaded || s.saving || s.picking} onClick={()=>settings.resetDirectory()}>{t('saving.useBrowserFolder')}</Button>
                  <Button type="button" variant={s.saveDirectoryId?'secondary':'ghost'} size="sm" className={SEGMENT} aria-pressed={!!s.saveDirectoryId} disabled={!s.loaded || s.saving || s.picking || s.requestingDirectory} onClick={()=>void settings.pickDirectory()}>{t('saving.chooseFolder')}</Button>
                </Segmented>
              </div>
              <div data-slot="subfolder-row" className="flex h-full min-w-0 flex-col justify-between gap-2.5 rounded-xl bg-(--sub-to)/75 p-3">
                <div className="min-h-9">
                  <Label htmlFor="subfolderInput" className="text-[15px] leading-5 font-semibold">{t("saving.folderLabel")}</Label>
                  <p className="text-xs leading-[18px] text-muted-foreground">{t('saving.folderSub')}</p>
                </div>
                <div data-slot="subfolder-control" className="flex h-10 min-w-0 w-full items-stretch overflow-hidden rounded-[10px] border border-input bg-(--sub-to) focus-within:border-ring hover:border-ring/60">
                  <span className="flex max-w-[45%] items-center gap-1 border-r border-sub-edge bg-secondary px-2.5 font-mono text-xs text-muted-foreground"><span className="truncate">{toCloud?t('cloud.name.'+s.profile):s.saveDirectoryId?s.directoryName || t('saving.selectedFolder'):t("saving.downloads")}</span>/</span>
                  <Input
                    id="subfolderInput"
                    type="text"
                    value={s.subfolder}
                    placeholder="SavedImages"
                    spellCheck={false}
                    disabled={!s.loaded}
                    aria-describedby="folderPreviewHint"
                    className="h-auto min-w-0 flex-1 rounded-none border-0 bg-transparent px-1.5 font-mono shadow-none focus-visible:ring-0"
                    onChange={(e) => settings.setField("subfolder", e.target.value)}
                  />
                  {/* Clear edits only the subfolder draft (Save/Discard still decide); focus returns to the field it empties. */}
                  {s.subfolder?<Button type="button" variant="ghost" size="icon-sm" data-slot="subfolder-clear" className="m-1 size-7 shrink-0 self-center rounded-full" aria-label={t('saving.clearSubfolder')} disabled={!s.loaded} onClick={()=>{settings.setField('subfolder','');document.getElementById('subfolderInput')?.focus()}}><X className="size-3.5"/></Button>:null}
                </div>
              </div>
            </div>
            {s.directoryError || s.directoryPermission==='prompt' || s.requestingDirectory?<Alert role={s.directoryError?'alert':'status'} variant={s.directoryError?'destructive':'default'} data-slot="directory-permission"><AlertDescription className="space-y-2">
              <p id="directoryPermissionHint">{s.requestingDirectory?t('saving.directoryPermissionWaiting'):s.directoryError?msg(s.directoryError):t('saving.directoryPermissionPrompt')}</p>
              {['prompt','denied'].includes(s.directoryPermission)?<Button id="restoreDirectoryAccess" type="button" variant="outline" aria-describedby="directoryPermissionHint" aria-busy={s.requestingDirectory} disabled={s.saving || s.picking || s.requestingDirectory} onClick={async e=>{
                const button=e.currentTarget,section=button.closest<HTMLElement>('section'),focused=document.activeElement===button
                if(await settings.restoreDirectoryAccess() && focused && (document.activeElement===button || document.activeElement===document.body))section?.focus()
              }}>{s.requestingDirectory?<LoaderCircle className="motion-safe:animate-spin"/>:<RefreshCw/>}{t(s.requestingDirectory?'saving.directoryPermissionRestoring':'saving.restoreDirectoryAccess')}</Button>:null}
            </AlertDescription></Alert>:null}
            {s.directoryPermission==='granted' && !s.directoryError?<p role="status" className="text-xs text-success">{t('saving.directoryPermissionReady')}</p>:null}
          </section>
          <section aria-labelledby="folderModeLabel" className="px-4 py-3 sm:px-5">
            <FolderTemplates settings={settings} s={s} preset={
              <div className="flex min-w-0 max-w-full flex-wrap items-center gap-2">
                <Label htmlFor="folderPreset" className="sr-only text-sm text-muted-foreground @3xl:not-sr-only">{t('saving.folderPreset')}</Label>
                <Select value={s.folderOrganizationMode} onValueChange={v=>settings.setField('folderOrganizationMode',v)} disabled={!s.loaded || s.saving}>
                  <SelectTrigger id="folderPreset" aria-labelledby="folderPresetLabel folderPresetValue" className="h-auto min-h-10 w-48 max-w-full whitespace-normal text-left"><span id="folderPresetLabel" className="sr-only">{t('saving.folderPreset')}</span><SelectValue id="folderPresetValue"/></SelectTrigger>
                  <SelectContent>{[['single','saving.modeSingle'],['by_site_and_type','saving.modeBySite'],...['by_site_author','by_site_type_author','by_type_and_site','by_date_and_site','custom'].map(value=>[value,'saving.preset.'+value])].map(([value,label])=><SelectItem key={value} value={value}>{t(label)}</SelectItem>)}</SelectContent>
                </Select>
              </div>}/>
          </section>
        <AuthorFolders settings={settings} s={s} />
      </Panel>:null}

      <div className="min-w-0 space-y-4" data-slot="saving-policy">
      <FilenameTokens settings={settings} s={s} />
      <Panel slot="mp4-format" className="divide-y-0 px-4 py-2 sm:px-5">
        <div className="space-y-2 border-b border-sub-edge pt-1 pb-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <Label htmlFor="imageConversion" className="text-[13px] font-medium">{t('saving.imageConversion')}</Label>
            <Select value={s.imageConversion} onValueChange={value=>settings.setField('imageConversion',value)} disabled={!s.loaded || s.saving}>
              <SelectTrigger id="imageConversion" className="h-9 w-auto min-w-28" aria-describedby="imageConversionHint"><SelectValue/></SelectTrigger>
              <SelectContent>{IMAGE_CONVERSION_FORMATS.map(value=><SelectItem key={value} value={value}>{value==='original'?t('saving.imageConversion.original'):value==='auto'?t('mediaTools.auto'):value==='png'?'PNG':'JPG'}</SelectItem>)}</SelectContent>
            </Select>
          </div>
          <Hint id="imageConversionHint">{t('saving.imageConversionHint')}</Hint>
        </div>
        <div className="flex h-9 items-center gap-2.5">
          <Checkbox id="askMp4Format" checked={s.askMp4Format} disabled={!s.loaded || s.saving} onCheckedChange={value=>settings.setField('askMp4Format',value===true)} aria-describedby="mp4FormatHint"/>
          <Label htmlFor="askMp4Format" className="cursor-pointer text-[13px] font-medium">{t('saving.askMp4Format')}</Label>
        </div>
        <div className="pl-[26px]"><Hint id="mp4FormatHint">{t('saving.askMp4FormatHint')}</Hint></div>
      </Panel>
      <SavingPresets settings={settings}/>
      </div>
      </div>
      {save ? <div data-slot="saving-actions" className={s.dirty || s.saving ? "sticky bottom-3 z-20 flex justify-end" : "contents"}>{save}</div> : null}
    </section>
  )
}

function FolderTemplates({settings,s,preset}:{settings:SettingsController;s:any;preset:ReactNode}){
  const {t,lang}=useI18n(),F=getEnv().FolderPath
  const [site,setSite]=useState('x')
  const [advanced,setAdvanced]=useState(false),[namesOpen,setNamesOpen]=useState(false)
  const levels=useRef<HTMLDivElement>(null),drag=useRef<{index:number;template:string}|null>(null)
  const records=(globalThis as any).MediaLatchSites.SITES as {id:string;booru?:boolean}[]
  const boards=records.filter(record=>record.booru)
  const examples=records.filter(record=>!record.booru).map(record=>({id:record.id,label:record.id}))
  examples.push({id:'booru',label:t('saving.booruGroup')})
  const individualBoards=boards.filter(record=>Object.hasOwn(s.siteSubfolderOverrides,record.id))
  const mixed=individualBoards.length>0 && new Set(boards.map(record=>s.siteSubfolderOverrides[record.id] || s.siteSubfolderOverrides.booru || record.id)).size>1
  const exampleSite=site==='booru'?boards[0]?.id || 'danbooru':site
  const replace=(value:string)=>{
    const next={...s.siteSubfolderOverrides}
    if(site==='booru')for(const record of boards)delete next[record.id]
    if(value)next[site]=value;else delete next[site]
    settings.setField('siteSubfolderOverrides',next)
  }
  const template=s.folderOrganizationMode==='custom'?s.customFolderTemplate:F.FOLDER_PRESETS[s.folderOrganizationMode] || ''
  const parts:string[]=template.split('/').filter(Boolean)
  const setParts=(next:string[],focus?:number)=>{
    const focused=document.activeElement,restore=focus!==undefined || levels.current?.contains(focused)
    settings.setField('customFolderTemplate',next.join('/'));settings.setField('folderOrganizationMode','custom')
    if(restore)requestAnimationFrame(()=>{if(document.activeElement===focused || document.activeElement===document.body)(levels.current?.querySelector<HTMLButtonElement>(`[data-level-index="${focus}"]`) || levels.current)?.focus()})
  }
  const move=(from:number,to:number)=>{if(from===to || to<0 || to>=parts.length)return;const next=parts.slice();next.splice(to,0,next.splice(from,1)[0]);setParts(next,to)}
  const authorMissing=parts.some(part=>part.includes('{author}')) && ![...AUTHOR_SERVICES.map(([key])=>key),'booruAuthorFolders'].some(key=>s[key])
  const toggle=(token:string)=>{const part='{'+token+'}';setParts(parts.includes(part)?parts.filter(value=>value!==part):[...parts,part])}
  const openEditor=(token?:string)=>{const focused=document.activeElement;setNamesOpen(true);requestAnimationFrame(()=>{if(document.activeElement===focused || document.activeElement===document.body)document.getElementById(token==='site'?'siteFolderReplacement':token==='type'?'typeFolder-pic':'customFolderTemplate')?.focus()})}
  return <Collapsible open={namesOpen} onOpenChange={setNamesOpen} className="space-y-2.5" data-slot="folder-template">
    <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2" data-slot="folder-header">
      <div className="flex max-w-full flex-wrap items-center gap-x-3 gap-y-2">
      <h3 id="folderModeLabel" className="text-[15px] leading-5 font-semibold">{t('saving.modeLabel')}</h3>
    <Segmented role="group" aria-label={t('saving.constructorView')} className={SEGMENTED} data-slot="folder-view"><Button type="button" variant={!advanced?'secondary':'ghost'} size="sm" className={SEGMENT} aria-pressed={!advanced} data-view="simple" onClick={()=>setAdvanced(false)}>{t('saving.simple')}</Button><Button type="button" variant={advanced?'secondary':'ghost'} size="sm" className={SEGMENT} aria-pressed={advanced} data-view="advanced" onClick={()=>setAdvanced(true)}>{t('saving.advanced')}</Button></Segmented>
      </div><div className="ml-auto max-w-full">{preset}</div>
    </div>
    <div className="ml-sub space-y-2 rounded-xl p-3" data-slot="folder-path-controls">
    {!advanced?<div ref={levels} tabIndex={-1} role="group" aria-label={t('saving.folderTokens')} aria-describedby="folderTokensHint" className="space-y-2" data-slot="folder-simple-levels">
      <div className="flex flex-wrap items-center gap-1.5" data-slot="folder-simple-chain">
        <Button type="button" id="clearFolderLevels" className="min-h-8 max-w-full rounded-lg px-2 text-xs whitespace-normal" variant={!parts.length?'secondary':'outline'} aria-pressed={!parts.length} disabled={!s.loaded || s.saving} onClick={()=>setParts([])}>{t('saving.flatFolder')}</Button>
        {parts.map((part,index)=>{const token=F.FOLDER_TOKENS.find((token:string)=>part==='{'+token+'}'),label=token?t('saving.folderToken.'+token):part;return <span key={index+':'+part} className="inline-flex max-w-full items-center gap-1">
          {index>0?<span data-slot="folder-separator" className="text-muted-foreground" aria-hidden="true">/</span>:null}
          <span data-slot="folder-level-pill" className="inline-flex min-w-0 items-stretch rounded-full border border-(--select-edge) bg-(--select-bg)">
            <Button type="button" data-slot="folder-token" data-token={Array.from(part.matchAll(/\{([a-z]+)\}/g), match => match[1]).join(" ")} data-level-index={index} data-choice variant="ghost" className="h-auto min-h-8 min-w-0 gap-0 rounded-r-none border-0 px-2 py-1 text-xs whitespace-normal" aria-pressed="true" aria-label={t('saving.folderLevelOrder',{level:label,n:index+1})} aria-keyshortcuts="Alt+ArrowLeft Alt+ArrowRight Delete" disabled={!s.loaded || s.saving} onClick={()=>setParts(parts.filter((_,i)=>i!==index),Math.max(0,index-1))} onKeyDown={e=>{if(e.altKey&&(e.key==='ArrowLeft'||e.key==='ArrowRight')){e.preventDefault();move(index,index+(e.key==='ArrowLeft'?-1:1))}else if(e.key==='Delete'){e.preventDefault();setParts(parts.filter((_,i)=>i!==index),Math.max(0,index-1))}}}><TokenMark order={index+1}/>{label}</Button>
            {([-1,1] as const).map(direction=><Button key={direction} type="button" size="icon-xs" variant="ghost" className="h-auto w-6 rounded-none last:rounded-r-lg" data-slot="folder-reorder" aria-label={t(direction<0?'saving.moveEarlier':'saving.moveLater',{level:label})} disabled={!s.loaded||s.saving||index+direction<0||index+direction>=parts.length} onClick={()=>move(index,index+direction)}>{direction<0?<ChevronLeft className="size-3"/>:<ChevronRight className="size-3"/>}</Button>)}
          </span>
        </span>})}
      </div>
      <div role="group" aria-label={t('saving.availableLevels')} className="flex flex-wrap items-center gap-1.5 border-t border-sub-edge pt-2" data-slot="folder-simple-pool"><span className="text-[11px] text-muted-foreground">{t('saving.availableLevels')}</span>{F.FOLDER_TOKENS.filter((token:string)=>!parts.includes('{'+token+'}')).map((token:string)=><Button key={token} type="button" data-slot="folder-token" data-token={token} data-choice className="min-h-8 max-w-full gap-0 rounded-lg border-dashed px-2 py-1 text-xs whitespace-normal" variant="outline" aria-pressed="false" disabled={!s.loaded||s.saving} onClick={()=>setParts([...parts,'{'+token+'}'],parts.length)}><TokenMark/>{t('saving.folderToken.'+token)}</Button>)}</div>
    </div>:null}
    {advanced?<div ref={levels} role="group" tabIndex={-1} aria-label={t('saving.folderTokens')} aria-describedby="folderTokensHint" className="flex flex-wrap items-center gap-1.5" data-slot="folder-active-levels">
      {parts.map((part,index)=>{
        const token=F.FOLDER_TOKENS.find((token:string)=>part==='{'+token+'}'),label=token?t('saving.folderToken.'+token):part
        const resolved=settings.preview(lang,{...s,subfolder:'',folderOrganizationMode:'custom',customFolderTemplate:part}),value=resolved.error?'':resolved.text.split('/').slice(1,-1).join('/')
        return <span key={index+':'+part} data-slot="folder-level-pill" className="inline-flex min-w-0 max-w-full items-stretch rounded-full border border-(--select-edge) bg-(--select-bg)"><Button type="button" data-slot="folder-token" data-token={Array.from(part.matchAll(/\{([a-z]+)\}/g), match => match[1]).join(" ")} data-level-index={index} className="h-auto min-h-10 max-w-full rounded-r-none border-0 whitespace-normal text-left" variant="ghost" aria-pressed="true" aria-describedby="folderTokensHint" aria-keyshortcuts="Alt+ArrowLeft Alt+ArrowRight Delete" aria-label={t('saving.folderLevelOrder',{level:label,n:index+1})} disabled={!s.loaded || s.saving} draggable={s.loaded && !s.saving}
          onDragStart={e=>{drag.current={index,template};e.dataTransfer.effectAllowed='move';e.dataTransfer.setData('application/x-medialatch-folder-level',String(index))}}
          onDragEnd={()=>{drag.current=null}}
          onDragOver={e=>{if(drag.current?.template===template && s.loaded && !s.saving){e.preventDefault();e.dataTransfer.dropEffect='move'}}}
          onDrop={e=>{e.preventDefault();const start=drag.current;drag.current=null;if(start && start.template===template && s.loaded && !s.saving)move(start.index,index)}}
          onKeyDown={e=>{if(e.altKey && (e.key==='ArrowLeft' || e.key==='ArrowRight')){e.preventDefault();move(index,index+(e.key==='ArrowLeft'?-1:1))}else if(e.key==='Delete'){e.preventDefault();setParts(parts.filter((_,i)=>i!==index),parts.length>1?Math.min(index,parts.length-2):undefined)}}}
          onClick={()=>openEditor(token)}>
          <GripVertical className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true"/><span data-slot="folder-order" className="inline-flex size-5 shrink-0 items-center justify-center rounded-[5px] bg-primary text-xs font-semibold text-primary-foreground tabular-nums" aria-hidden="true">{index+1}</span><span className="min-w-0 wrap-anywhere">{label}{token?<span className={value?'text-muted-foreground':'text-warning'}>: {value || t('saving.levelSkipped')}</span>:null}</span>
        </Button><Button type="button" variant="ghost" size="icon-sm" data-slot="remove-folder-level" className="h-auto min-h-10 shrink-0 rounded-l-none" aria-label={t('saving.removeLevel',{level:label})} disabled={!s.loaded || s.saving} onClick={()=>setParts(parts.filter((_,i)=>i!==index),parts.length>1?Math.min(index,parts.length-2):undefined)}><X className="size-3.5 text-ring"/></Button><ChevronRight className="my-auto size-3.5 shrink-0 text-muted-foreground" aria-hidden="true"/></span>
      })}
      {!parts.length?<Hint>{t('saving.noLevels')}</Hint>:null}
    </div>:null}
    {advanced?<div role="group" aria-label={t('saving.availableLevels')} className="flex flex-wrap items-center gap-2" data-slot="folder-available-levels">{F.FOLDER_TOKENS.filter((token:string)=>!parts.includes('{'+token+'}')).map((token:string)=><Button key={token} type="button" data-slot="folder-token" data-token={token} data-choice className="min-h-9 max-w-full justify-self-start gap-0 rounded-lg border-dashed whitespace-normal" variant="outline" aria-pressed="false" disabled={!s.loaded || s.saving} onClick={()=>setParts([...parts,'{'+token+'}'],parts.length)}><TokenMark/>{t('saving.folderToken.'+token)}</Button>)}<Button type="button" id="clearFolderLevels" variant="ghost" disabled={!s.loaded || s.saving || !template} onClick={()=>setParts([])}>{t('saving.clearLevels')}</Button></div>:null}
    <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2"><Hint id="folderTokensHint">{t(advanced?'saving.folderInteractiveHint':'saving.folderTokensHint')}</Hint><CollapsibleTrigger asChild><Button type="button" variant="outline" size="sm" className="ml-auto" data-slot="folder-name-toggle">{t('saving.namesAndTemplate')}<ChevronRight className={cn('size-3.5',namesOpen && 'rotate-90')}/></Button></CollapsibleTrigger></div>
    </div>
    {authorMissing?<button type="button" data-slot="missing-author-hint" className="flex items-start gap-1.5 rounded text-left text-xs leading-[18px] text-warning focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring" onClick={focusAuthorFolders}><Info className="mt-0.5 size-3.5 shrink-0" aria-hidden="true"/>{t('saving.noAuthorServices')}</button>:null}
    {parts.some(part=>!F.FOLDER_TOKENS.some((token:string)=>part==='{'+token+'}'))?<Hint>{t('saving.folderCustomLevels')}</Hint>:null}
    <CollapsibleContent forceMount hidden={!namesOpen}><div className="ml-sub mt-3 grid items-start gap-x-4 gap-y-2 rounded-xl p-3.5 lg:grid-cols-2">
    <section className="space-y-2 lg:row-span-4 lg:grid lg:grid-rows-subgrid lg:space-y-0" data-slot="site-folder-overrides"><h4 className="text-sm font-medium">{t('saving.overrides')}</h4><Hint>{t('saving.overridesHint')}</Hint><div className="space-y-1.5"><Label htmlFor="siteFolderReplacement">{t('saving.siteReplacement')}</Label><div className="flex flex-wrap gap-2 lg:flex-nowrap">
      <Select value={site} onValueChange={setSite} disabled={!s.loaded || s.saving}><SelectTrigger aria-label={t('saving.folderToken.site')} className="w-40 lg:w-36"><SelectValue/></SelectTrigger><SelectContent>{examples.map(record=><SelectItem key={record.id} value={record.id}>{record.label}</SelectItem>)}</SelectContent></Select>
      <Input id="siteFolderReplacement" aria-label={t('saving.siteReplacement')} aria-describedby={site==='booru' && individualBoards.length?'booruOverrideHint':undefined} className="min-w-0 flex-1 basis-40 lg:basis-0" value={s.siteSubfolderOverrides[site] || ''} placeholder={exampleSite} disabled={!s.loaded || s.saving} onChange={e=>replace(e.target.value)}/>
    </div></div><div className="space-y-2"><Button type="button" variant="ghost" disabled={!s.loaded || s.saving || (!s.siteSubfolderOverrides[site] && !(site==='booru' && individualBoards.length))} onClick={()=>replace('')}>{t('saving.clearReplacement')}</Button>{site==='booru' && individualBoards.length?<Hint id="booruOverrideHint">{t(mixed?'saving.booruMixed':'saving.booruIndividual')}</Hint>:null}
    <p data-slot="site-folder-example" className="text-xs text-muted-foreground wrap-anywhere">{exampleSite} → {s.siteSubfolderOverrides[site] || s.siteSubfolderOverrides[exampleSite] || exampleSite}</p></div></section>
    <TypeFolderNames settings={settings} s={s}/>
    <div className="space-y-2 lg:col-span-2" data-slot="folder-advanced"><Label htmlFor="customFolderTemplate">{t('saving.customTemplate')}</Label><Input id="customFolderTemplate" value={template} spellCheck={false} disabled={!s.loaded || s.saving} onChange={e=>{settings.setField('customFolderTemplate',e.target.value);settings.setField('folderOrganizationMode','custom')}} placeholder="Art/{site}/{author}"/><Hint>{t('saving.folderDatesHint')}</Hint></div>
    </div></CollapsibleContent>
  </Collapsible>
}

/** One folder name per media type (pic, video, gif); an empty field keeps the standard name. Same draft/Save contract as the site names. */
function TypeFolderNames({settings,s}:{settings:SettingsController;s:any}){
  const {t}=useI18n(),F=getEnv().FolderPath
  const names:Record<string,string>=s.typeSubfolderOverrides
  const invalid=(type:string)=>Object.hasOwn(names,type) && F.normalizeTypeOverrides({[type]:names[type]})===null
  const change=(type:string,value:string)=>{
    const next={...names}
    if(value)next[type]=value;else delete next[type]
    settings.setField('typeSubfolderOverrides',next)
  }
  return <section className="space-y-2 lg:row-span-4 lg:grid lg:grid-rows-subgrid lg:space-y-0" data-slot="type-folder-names"><h4 className="text-sm font-medium">{t('saving.typeNames')}</h4><Hint>{t('saving.typeNamesHint')}</Hint>
    <div className="grid gap-2 sm:grid-cols-3">{F.TYPE_KEYS.map((type:string)=><div key={type} className="min-w-0 space-y-1.5">
      <Label htmlFor={'typeFolder-'+type}>{t('saving.typeName.'+type)}</Label>
      <Input id={'typeFolder-'+type} data-type={type} value={names[type] || ''} placeholder={F.TYPE_DEFAULT_NAMES[type]} spellCheck={false} aria-invalid={invalid(type) || undefined} aria-describedby={invalid(type)?'typeFolderError-'+type:undefined} disabled={!s.loaded || s.saving} onChange={e=>change(type,e.target.value)}/>
      {invalid(type)?<p id={'typeFolderError-'+type} role="alert" className="text-xs leading-[18px] text-danger">{t('saving.typeNameInvalid')}</p>:null}
    </div>)}</div>
    <Button type="button" variant="ghost" className="justify-self-start" disabled={!s.loaded || s.saving || !Object.keys(names).length} onClick={()=>settings.setField('typeSubfolderOverrides',{})}>{t('saving.typeNamesClear')}</Button>
  </section>
}

/** Brand name where the Saving menu has one, else the catalogue id; Booru is the whole board family and "other" any site without its own record. */
function serviceLabel(t: (key: string) => string, key: string) {
  if (key === "booru") return t("saving.booruGroup")
  if (key === "other") return t("saving.service.other")
  return AUTHOR_SERVICES.find(([id]) => id === key + "AuthorFolders")?.[1] ?? key
}

/** One-click ready-made setup. It only fills the draft (Save/Discard decide), so the state is derived from the draft and a repeat click changes nothing. */
function UniversalSetup({ settings, s }: { settings: SettingsController; s: any }) {
  const { t } = useI18n()
  const applied = settings.universalApplied(s) // all three destination profiles, not only the one on screen
  return (
    <div data-slot="universal-setup" className="flex min-w-0 max-w-full flex-wrap items-center gap-x-2 gap-y-1.5">
      <div className="inline-flex min-w-0 max-w-full items-center gap-1.5">
        <Button type="button" variant="outline" size="sm" className="h-auto min-h-8 min-w-0 max-w-full shrink whitespace-normal py-1.5" data-applied={applied ? "true" : "false"} disabled={!s.loaded || s.saving || s.picking} onClick={() => settings.applyUniversalSetup()}>
          {applied ? <Check aria-hidden="true" /> : <Sparkles aria-hidden="true" />}{t("saving.universalSetup")}
        </Button>
        <EmbedHelp label={t("saving.universalSetupHelp")}><p>{t("saving.universalSetupHint")}</p></EmbedHelp>
      </div>
      <p role="status" data-slot="universal-status" className="sr-only">{applied ? t(s.dirtySections.includes("saving") ? "saving.universalDraft" : "saving.universalActive") : ""}</p>
    </div>
  )
}

/** Where the selected name fields apply (all services unless narrowed; an empty choice is naming off) and which date they use.
 *  Shown only while a name field is selected; the stored choices are kept when it is hidden. */
function NameScope({ settings, s, tokens }: { settings: SettingsController; s: any; tokens: string[] }) {
  const { t } = useI18n()
  const FolderPath = getEnv().FolderPath
  const [open, setOpen] = useState(false)
  const disabled = !s.loaded || s.saving
  const all: string[] = FolderPath.nameServiceList()
  const chosen: string[] = s.filenameServices === "all" ? all : s.filenameServices
  const summary = s.filenameServices === "all" ? t("saving.nameServicesAll") : chosen.length ? t("saving.nameServicesSome", { n: chosen.length, total: all.length }) : t("saving.nameServicesNone")
  const pick = (next: string[]) => settings.setField("filenameServices", FolderPath.normalizeNameServices(next))
  return (
    <Collapsible open={open} onOpenChange={setOpen} data-slot="filename-scope" className="space-y-2">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        {tokens.includes("date") ? (
          <Segmented role="group" aria-label={t("saving.dateSource")} data-slot="date-source" className={SEGMENTED}>
            {(["download", "publication"] as const).map((source) => (
              <Button key={source} type="button" variant={s.filenameDateSource === source ? "secondary" : "ghost"} size="sm" className={SEGMENT} data-source={source} aria-pressed={s.filenameDateSource === source} disabled={disabled} onClick={() => settings.setField("filenameDateSource", source)}>{t("saving.dateSource." + source)}</Button>
            ))}
          </Segmented>
        ) : null}
        <CollapsibleTrigger asChild>
          <Button type="button" variant="outline" size="sm" data-slot="name-services-toggle" className="h-auto min-h-8 max-w-full shrink whitespace-normal py-1.5 text-left">{t("saving.nameServices")}: {summary}<ChevronRight className={cn("size-3.5 shrink-0", open && "rotate-90")} aria-hidden="true" /></Button>
        </CollapsibleTrigger>
      </div>
      <CollapsibleContent forceMount hidden={!open}>
          <div className="ml-recess space-y-2 p-3" data-slot="name-services">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <h4 id="nameServicesLabel" className="text-sm font-medium">{t("saving.nameServices")}</h4>
              <div className="ml-auto flex gap-1"><Button variant="ghost" size="sm" data-slot="services-all" disabled={disabled || s.filenameServices === "all"} onClick={() => pick(all)}>{t("saving.selectAllAuthors")}</Button><Button variant="ghost" size="sm" data-slot="services-clear" disabled={disabled || !chosen.length} onClick={() => pick([])}>{t("saving.clearAuthors")}</Button></div>
            </div>
            <Hint id="nameServicesHint">{t("saving.nameServicesHint")}</Hint>
            <div role="group" aria-labelledby="nameServicesLabel" aria-describedby="nameServicesHint" className="grid grid-cols-2 gap-2 @sm:grid-cols-3 @4xl:grid-cols-5">
              {all.map((key) => {
                const on = chosen.includes(key)
                return (
                  <button key={key} type="button" data-slot="service-chip" data-service={key} aria-pressed={on} disabled={disabled} onClick={() => pick(on ? chosen.filter((x) => x !== key) : [...chosen, key])}
                    className={cn("inline-flex min-h-10 min-w-0 items-center gap-1.5 rounded-[9px] border px-2 text-[13px] font-semibold pointer-coarse:min-h-11 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:cursor-not-allowed disabled:opacity-50",
                      on ? "border-(--select-edge) bg-linear-to-b from-(--select-bg) to-(--sub-to) text-foreground shadow-[inset_0_1px_0_var(--rim-top)]" : "border-sub-edge bg-(--sub-to) text-muted-foreground enabled:hover:border-(--select-edge) enabled:hover:text-foreground")}>
                    <SiteMark site={key} className={cn("size-4 shrink-0", !on && "opacity-60")} />
                    <span className="min-w-0 wrap-anywhere text-left">{serviceLabel(t, key)}</span>
                    <span data-slot="service-indicator" data-on={on ? "true" : "false"} aria-hidden="true" className={cn("ml-auto size-1.5 shrink-0 rounded-full border", on ? "border-ring bg-ring shadow-[0_0_7px_var(--ring)]" : "border-muted-foreground")} />
                  </button>
                )
              })}
            </div>
          </div>
      </CollapsibleContent>
    </Collapsible>
  )
}

/** Selected name fields in the fixed order date, time, site, author (one stored filenameTemplate).
 *  Time needs a date: selecting Time selects Date, turning Date off turns Time off. "Original filename" clears every part. */
function FilenameTokens({ settings, s }: { settings: SettingsController; s: any }) {
  const { t } = useI18n()
  const FolderPath = getEnv().FolderPath
  const tokens: string[] = FolderPath.parseNameTemplate(s.filenameTemplate) || []
  const disabled = !s.loaded || s.saving
  const chip = (on: boolean) => cn(
    "inline-flex min-h-8 min-w-0 max-w-full shrink items-center justify-self-start gap-0 rounded-lg border px-2 py-1 whitespace-normal text-xs font-semibold pointer-coarse:min-h-11 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:cursor-not-allowed disabled:opacity-50",
    on ? "border-(--select-edge) bg-linear-to-b from-(--select-bg) to-(--sub-to) text-foreground shadow-[inset_0_1px_0_var(--rim-top)]" : "border-sub-edge bg-(--sub-to) text-muted-foreground enabled:hover:border-(--select-edge) enabled:hover:text-foreground",
  )
  const toggle = (token: string) => {
    let next = tokens.includes(token) ? tokens.filter((x) => x !== token && !(token === "date" && x === "time")) : [...tokens, token, ...(token === "time" ? ["date"] : [])]
    next = FolderPath.NAME_TOKENS.filter((x: string) => next.includes(x))
    settings.setField("filenameTemplate", FolderPath.serializeNameTemplate(next))
  }
  return (
    <Panel slot="saving-filename" className="@container space-y-2.5 divide-y-0 px-4 py-3 sm:px-5">
      <div className="flex items-center gap-1"><h3 id="filenameTemplateLabel" className="text-[15px] leading-5 font-semibold">{t("saving.filenameTemplate")}</h3><EmbedHelp label={t("saving.filenameTemplate")}><p>{t("saving.filenameTemplateHint")}</p></EmbedHelp></div>
      <div id="filenameTemplate" role="group" aria-labelledby="filenameTemplateLabel" aria-describedby="filenameTemplateHint" data-slot="filename-tokens" className="flex flex-wrap items-center gap-1">
        <button type="button" data-slot="token-chip" data-token="original" data-choice aria-pressed={tokens.length === 0} disabled={disabled} className={chip(tokens.length === 0)} onClick={() => settings.setField("filenameTemplate", "original")}>
          <TokenMark order={tokens.length===0?1:undefined}/>{t("saving.token.original")}
        </button>
        {([...(FolderPath.NAME_TOKENS as string[]).filter(token=>tokens.includes(token)),...(FolderPath.NAME_TOKENS as string[]).filter(token=>!tokens.includes(token))]).map((token) => {
          const on = tokens.includes(token)
          return (
            <span key={token} className="inline-flex min-w-0 items-center gap-1">{on && tokens.indexOf(token)>0?<span data-slot="filename-separator" className="text-muted-foreground" aria-hidden="true">_</span>:null}<button type="button" data-slot="token-chip" data-token={token} data-choice aria-pressed={on} disabled={disabled} className={chip(on)} onClick={() => toggle(token)}>
              <TokenMark order={on?tokens.indexOf(token)+1:undefined}/>{t("saving.token." + token)}
            </button></span>
          )
        })}
      </div>
      <p id="filenameTemplateHint" className="sr-only">{t("saving.filenameTemplateHint")}</p>
      {tokens.length ? <NameScope settings={settings} s={s} tokens={tokens} /> : null}
      <ul data-slot="filename-facts" className="flex flex-wrap gap-x-4 gap-y-1.5">{[['saving.factUtc',Info],['saving.factAlbum',Folder],['saving.factCollision',Copy],['saving.factFallback',RefreshCw]].map(([key,Icon])=>{const Mark=Icon as typeof Info;return <li key={key as string} className="inline-flex items-center gap-1.5 text-xs text-muted-foreground"><Mark className="size-3.5 shrink-0" aria-hidden="true"/>{t(key as string)}</li>})}</ul>
    </Panel>
  )
}

/** Author-folder service opt-ins remain independent of the selected template and are written only by Save. */
function AuthorFolders({ settings, s }: { settings: SettingsController; s: any }) {
  const { t } = useI18n()
  const services=[...AUTHOR_SERVICES,['booruAuthorFolders',t('saving.booruGroup')]]
  const count=services.filter(([key])=>s[key]===true).length
  const select=(value:boolean)=>{for(const [key] of services)settings.setField(key,value)}
  return (
    <div className="ml-disclosure-shell relative mx-3 mb-3">
    <details className="@container ml-recess" data-slot="author-folders">
      <DisclosureSummary icon={<UserRound/>} aria-labelledby="authorFoldersLabel" className="px-3 py-2.5">
        <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <span id="authorFoldersLabel" className="rounded focus-visible:outline-2 focus-visible:outline-ring">{t("saving.authorFolders")}</span>
          <span data-slot="author-count" className="rounded-md bg-card px-2 py-0.5 text-xs font-medium text-muted-foreground tabular-nums">{t('saving.authorCount',{n:count,total:services.length})}</span>
        </span>
      </DisclosureSummary>
      <div data-slot="details-grid-body"><div className="space-y-2 border-t border-sub-edge p-3">
      <div className="flex flex-wrap justify-end gap-1"><Button type="button" variant="ghost" size="xs" data-slot="authors-all" disabled={!s.loaded || s.saving || count===services.length} onClick={()=>select(true)}>{t('saving.selectAllAuthors')}</Button><Button type="button" variant="ghost" size="xs" data-slot="authors-clear" disabled={!s.loaded || s.saving || !count} onClick={()=>select(false)}>{t('saving.clearAuthors')}</Button></div>
      <p id="authorFoldersHint" className="sr-only">{t("saving.authorFoldersShort")}</p>
      <div role="group" aria-labelledby="authorFoldersLabel" aria-describedby="authorFoldersHint" className="grid w-full grid-cols-2 gap-2.5 @sm:grid-cols-4">
        {services.map(([key, name]) => {
          const site = key.replace(/AuthorFolders$/, ""), on = s[key] === true
          return (
            <button
              key={key}
              type="button"
              data-slot="author-chip"
              data-service={key}
              aria-label={site==='booru'?t('saving.booruAuthors'):undefined}
              aria-describedby={site==='booru'?'booruAuthorsHint':undefined}
              aria-pressed={on}
              disabled={!s.loaded || s.saving}
              onClick={() => settings.setField(key, !on)}
              className={cn(
                "inline-flex min-h-10 w-full min-w-0 items-center gap-1.5 rounded-[9px] border border-sub-edge bg-(--sub-to) px-2 text-[13px] font-semibold pointer-coarse:min-h-11 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring enabled:hover:border-muted-foreground/50 enabled:hover:text-foreground disabled:cursor-not-allowed disabled:opacity-50",
                on ? "text-foreground" : "text-muted-foreground",
              )}
            >
              <SiteMark site={site} className={cn("size-4 shrink-0", !on && "opacity-60")} />
              <span className="min-w-0 text-left wrap-anywhere">{name}</span>
              <span data-slot="author-indicator" data-on={on?"true":"false"} aria-hidden="true" className={cn("ml-auto size-1.5 shrink-0 rounded-full border",on?"border-success bg-success":"border-muted-foreground")}/>
            </button>
          )
        })}
      </div>
      <div className="sr-only" data-slot="author-folders-help"><p>{t('saving.authorAccountsHint')}</p><p id="booruAuthorsHint">{t('saving.booruAuthorsHint')}</p></div>
    </div>
    </div>
    </details>
    <div className="ml-disclosure-addon">
      <EmbedHelp label={t('saving.authorFoldersHelp')} side="top" align="end"><p>{t('saving.authorFoldersShort')}</p><p className="mt-1.5">{t('saving.authorAccountsHint')}</p><p className="mt-1.5">{t('saving.booruAuthorsHint')}</p></EmbedHelp>
    </div>
    </div>
  )
}

/** The example notice: the same composition as the page notice (lib/notice_renderer.js): media, Saved line with the
 * author, site · type · size, copy-source icon, Open and close. Decorative and labelled as an example: it opens or saves nothing. */
function ExampleNotice({ message, durationMs }: { message: string; durationMs?: number }) {
  const { t } = useI18n()
  return (
    <span data-slot="example-toast" aria-hidden="true" className="relative flex w-full items-center gap-2.5 overflow-hidden rounded-[14px] border border-[color-mix(in_srgb,var(--ring)_32%,var(--border))] bg-linear-to-b from-(--surface-from) to-(--surface-to) p-2.5 text-left shadow-[inset_0_1px_0_color-mix(in_srgb,var(--ring)_26%,transparent),0_6px_16px_rgb(0_0_0/0.28)]">
      <svg viewBox="0 0 40 40" className="size-9 shrink-0 overflow-hidden rounded-[10px] border border-border"><defs><linearGradient id="ml-example-sky" x1="0" y1="0" x2="1" y2="1"><stop stopColor="#22d3ee"/><stop offset="1" stopColor="#7c3aed"/></linearGradient></defs><rect width="40" height="40" fill="url(#ml-example-sky)"/><path d="M0 30 14 15 26 40H0Z" fill="#0f766e"/><path d="M12 40 27 22 40 34v6Z" fill="#134e4a"/></svg>
      <span className="min-w-0 flex-1">
        <span className="flex items-start gap-1 text-xs leading-[18px] font-semibold"><Check className="mt-0.5 size-3.5 shrink-0 text-success"/><span className="wrap-anywhere">{message}</span></span>
        <span className="mt-0.5 block truncate text-[11px] leading-4 text-muted-foreground">{t("notice.previewMeta")}</span>
      </span>
      <Link2 className="size-3.5 shrink-0 text-ring"/>
      <span className="shrink-0 rounded-lg border border-[color-mix(in_srgb,var(--ring)_45%,var(--border))] bg-(--select-bg) px-2 py-1 text-[11px] leading-3.5 font-semibold text-foreground">{t("notice.openShort")}</span>
      <X className="size-3.5 shrink-0 text-muted-foreground"/>
      {durationMs && durationMs > 0 ? <span data-slot="example-toast-timer" data-duration={durationMs} aria-hidden="true" /> : null}
    </span>
  )
}

/** The notice position as a page miniature with four corner choices inside the canvas (one radio group, arrow keys,
 * Space/Enter, visible labels and non-color selection cues), bound to the immediate noticeCorner preference. */
function CornerPicker({ settings, s }: { settings: SettingsController; s: any }) {
  const { t } = useI18n()
  const on = s.notify.checked
  const activeLabel = t("notify.corner." + s.corner.value)
  return (
    <div data-slot="notice-miniature" data-on={on ? "true" : "false"} className="space-y-2" onPointerDownCapture={e=>{e.currentTarget.dataset.navigationInput='pointer'}} onKeyDownCapture={e=>{e.currentTarget.dataset.navigationInput='keyboard'}}>
      <div className="ml-sub overflow-hidden p-0">
        <div data-slot="notice-browser-bar" aria-hidden="true">
          <span className="size-2 shrink-0 rounded-full bg-danger/80"/>
          <span className="size-2 shrink-0 rounded-full bg-warning/80"/>
          <span className="size-2 shrink-0 rounded-full bg-success/80"/>
          <span className="ml-2 h-1.5 w-20 shrink-0 rounded-full bg-track"/>
          <span data-slot="notice-active-corner">{t("notify.canvas.activeCorner", { corner: activeLabel })}</span>
        </div>
        <div data-slot="notice-stage" className="relative">
          <RadioGroup id="noticeCorner" aria-labelledby="noticeCornerLabel" value={s.corner.value} disabled={s.transfer.busy} onValueChange={v=>{void settings.setNoticeCorner(v)}}>
            {(["top-left", "top-right", "bottom-left", "bottom-right"] as const).filter(c=>NOTICE_CORNERS.includes(c)).map(c=>(
              <RadioGroupItem key={c} value={c} data-slot="corner-option" data-corner={c}>
                <span data-slot="corner-indicator" aria-hidden="true">
                  <Check data-slot="corner-check" className="size-3"/>
                </span>
                <span data-slot="corner-label">{t("notify.corner." + c)}</span>
                <span data-slot="corner-anchor" aria-hidden="true"/>
              </RadioGroupItem>
            ))}
          </RadioGroup>
          <div data-slot="notice-viewport">
            <div aria-hidden="true" className="pointer-events-none absolute inset-x-4 top-3 space-y-2 opacity-55"><span className="block h-2 w-2/3 rounded-full bg-track"/><span className="block h-2 w-1/2 rounded-full bg-track"/><span className="block h-2 w-3/5 rounded-full bg-track"/></div>
            {on ? (
              <span data-slot="example-placement" data-corner={s.corner.value} className="pointer-events-none">
                <ExampleNotice message={`${t("notice.savedShort")} · @sco_ttie`} durationMs={s.duration.value} />
              </span>
            ) : (
              <div data-slot="notice-preview-off" className="space-y-0.5 text-xs leading-[18px] text-muted-foreground">
                <p className="font-medium text-foreground">{t("notify.previewOff")}</p>
                <p>{t("notify.canvas.offRetained", { corner: activeLabel })}</p>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}

function InterfaceMotionRow({ motion }: { motion: ReturnType<typeof createMotion> }) {
  const { t } = useI18n()
  const { checked, saving, error } = useStore(motion.store)
  return <SettingRow
    label={<Label htmlFor="interfaceMotion" className="cursor-pointer text-sm font-semibold">{t("settings.interfaceMotion")}</Label>}
    hint={error ? <p role="alert" className="text-xs text-danger">{t("settings.saveFailed")}</p> : undefined}
    className="grid-cols-[minmax(0,1fr)_auto] items-center border-t border-border/60 py-3 md:grid-cols-[minmax(0,1fr)_auto]"
  >
    <Switch id="interfaceMotion" style={{ transitionProperty: "none" }} checked={checked} aria-disabled={saving} onCheckedChange={value => void motion.setChecked(value)} />
  </SettingRow>
}

export function NotificationsPanel({ settings, motion }: { settings: SettingsController; motion?: ReturnType<typeof createMotion> }) {
  const s: any = useStore(settings.store)
  const { t, msg } = useI18n()
  const [testStatus,setTestStatus]=useState('')
  useEffect(()=>{const env=getEnv(),api=env.window.MediaLatchNoticeTest,changed=(changes:any,area:string)=>{if(area==='local')api?.updatePrefs(changes)};env.chrome.storage.onChanged?.addListener(changed);return()=>{env.chrome.storage.onChanged?.removeListener(changed);api?.clear()};},[])
  return (
    <section data-slot="notifications" className="space-y-4">
      <SectionHeader icon={<Bell/>} title={t("tab.notifications")} description={t("section.notifications")}>          <div className="max-w-full space-y-1.5"><Button type="button" variant="outline" className="h-auto min-h-9 w-fit max-w-full whitespace-normal" data-slot="test-notice" disabled={s.transfer.busy} onClick={()=>{
            try{const ok=(getEnv().window as any).MediaLatchNoticeTest?.({durationMs:s.duration.value,corner:s.corner.value,theme:document.documentElement.dataset.theme,title:t('notify.testTitle'),message:t('notify.testMessage'),dismissLabel:t('notify.testDismiss')});setTestStatus(ok?'notify.testShown':'notify.testFailed')}catch{setTestStatus('notify.testFailed')}
          }}>{t('notify.test')}</Button><p key={testStatus || 'idle'} data-slot="test-notice-status" role="status" className={cn('text-xs',testStatus==='notify.testFailed'?'text-danger':'text-muted-foreground')}>{testStatus?t(testStatus):''}</p></div></SectionHeader>
      <div data-slot="notification-settings" className="ml-notification-grid">
        <div className="ml-surface @container flex min-w-0 flex-col"><SettingRow
          label={<Label htmlFor="notifySuccessSectionSwitch" className="cursor-pointer text-[15px] leading-5 font-semibold">{t("notify.switch")}</Label>}
          hint={<Hint>{t("notify.hint")}</Hint>}
          className="grid-cols-[minmax(0,1fr)_auto] items-start py-3 md:grid-cols-[minmax(0,1fr)_auto]"
        >
          <Switch
            id="notifySuccessSectionSwitch"
            checked={s.notify.checked}
            disabled={s.transfer.busy}
            onCheckedChange={(v) => { void settings.setNotifySuccess(v) }}
          />
        </SettingRow>
          <div className="space-y-2 px-4 pb-3 sm:px-5"><h3 id="noticeDurationLabel" className="text-sm font-semibold">{t('notify.duration')}</h3><div role="group" aria-labelledby="noticeDurationLabel" data-slot="notice-duration" className="grid grid-cols-2 gap-2 @min-[30rem]:grid-cols-[repeat(4,max-content)]">{NOTICE_DURATIONS.map(value=><Button key={value} type="button" variant={s.duration.value===value?'secondary':'outline'} size="sm" data-choice className="h-auto min-h-8 max-w-full justify-self-start gap-0 whitespace-normal" aria-pressed={s.duration.value===value} disabled={s.transfer.busy} onClick={()=>void settings.setNoticeDuration(value)}><span data-slot="choice-mark" aria-hidden="true"><Check data-slot="selection-check" className="size-3.5"/></span>{t(value===0?'notify.untilClosed':'notify.seconds',{n:value/1000})}</Button>)}</div><Hint>{t('notify.durationHint')}</Hint></div>
          <div data-slot="amber-strip" className="mx-4 mb-3 flex gap-2 ml-sub px-3 py-2 sm:mx-5">
        <Info className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
        <Hint>{t("notify.hintErrors")}</Hint>
      </div>
          {motion ? <InterfaceMotionRow motion={motion} /> : null}

        </div>
        <figure data-slot="notification-preview" className="ml-surface min-w-0 space-y-2.5 p-4 sm:p-5">
          <figcaption className="space-y-0.5"><span id="noticeCornerLabel" className="block text-[15px] leading-5 font-semibold">{t("notify.corner")}</span><Hint>{t("notify.cornerHint")} {t("notify.previewExample")}</Hint></figcaption>
          <CornerPicker settings={settings} s={s} />
        </figure>
      </div>
      {s.duration.error&&s.duration.error!==s.corner.error&&s.duration.error!==s.notify.error?<Alert variant="destructive" role="alert"><AlertDescription>{msg(s.duration.error)}</AlertDescription></Alert>:null}
      {s.corner.error && s.corner.error !== s.notify.error ? (
        <Alert variant="destructive" role="alert" data-slot="corner-error">
          <AlertDescription>{msg(s.corner.error)}</AlertDescription>
        </Alert>
      ) : null}
      {s.notify.error ? (
        <Alert variant="destructive" role="alert">
          <AlertDescription>{msg(s.notify.error)}</AlertDescription>
        </Alert>
      ) : null}
    </section>
  )
}

/** GitHub release notes and Chrome's update service have independent results. */
export function UpdatesPanel({ active, onWhatsNew }: { active: boolean; onWhatsNew: () => void }) {
  const [updates] = useState(() => createUpdates({ chrome: getEnv().chrome }))
  const [instructionsOpen, setInstructionsOpen] = useState(false)
  const s: any = useStore(updates.store)
  const installedIndex = CHANGELOG.findIndex(release => release.version === s.currentVersion)
  const installedPage = installedIndex >= 0 ? installedIndex : 0
  const [changelogPage, setChangelogPage] = useState(installedPage)
  const [changelogCategory, setChangelogCategory] = useState('all')
  const selectChangelogPage = (value: number) => { setChangelogPage(value); setChangelogCategory('all') }
  const openWhatsNew = () => { selectChangelogPage(installedPage); onWhatsNew() }
  const { t, msg, locale } = useI18n()
  useEffect(() => { if (active) void updates.check() }, [active, updates])
  useEffect(() => () => updates.dispose(), [updates])
  const newer = s.release && isNewer(s.release.version, s.currentVersion)
  useEffect(() => { setInstructionsOpen(!!newer) }, [newer])
  const waiting = s.cooldownUntil > 0 // GitHub asked us to wait: the controller re-enables the check at the deadline
  // The badge states only what the check really found: nothing is claimed about the cause of a failure (the full message follows).
  const [tone, BadgeIcon, badge] = s.checking ? ["idle", LoaderCircle, "updates.badge.checking"] as const
    : s.error ? ["warn", TriangleAlert, "updates.badge.error"] as const
    : !s.checkedAt ? ["idle", CircleDot, "updates.notChecked"] as const
    : !s.release ? ["idle", CircleDot, "updates.badge.none"] as const
    : newer ? ["new", ArrowUpCircle, "updates.badge.available"] as const
    : ["ok", CheckCircle2, "updates.badge.current"] as const
  return (
    <section data-slot="updates" className="space-y-4">
      <SectionHeader icon={<Package/>} title={t("tab.updates")} description={t("section.updates")} />
      <Collapsible open={instructionsOpen} onOpenChange={setInstructionsOpen} data-slot="update-instructions">
      <Panel className="@container relative divide-y-0 overflow-hidden" slot="update-card">
        {s.checking ? <span data-slot="update-scan-bar" aria-hidden="true" /> : null}
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2.5 px-4 py-3 sm:px-5">
          <div className="flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-2">
            <p data-slot="installed-version" className="flex items-center gap-1.5">
              <span aria-hidden="true" className="rounded-md border border-(--select-edge) bg-(--select-bg) px-2 py-0.5 text-xs font-semibold tabular-nums">v{s.currentVersion}</span>
              <span aria-hidden="true" className="text-xs text-muted-foreground">{t("updates.changelogInstalled")}</span>
              <span className="sr-only">{t("updates.installed", { version: s.currentVersion })}</span>
            </p>
            <span data-slot="update-badge" data-tone={tone} className={cn("inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-medium", tone === "warn" && "border-warning/50 bg-warning/10 text-warning", tone === "ok" && "border-success/40 bg-success/10 text-success", tone === "new" && "border-(--select-edge) bg-(--select-bg) text-foreground", tone === "idle" && "border-sub-edge text-muted-foreground")}>
              <BadgeIcon className={cn("size-3.5", s.checking && "motion-safe:animate-spin")} aria-hidden="true" />GitHub · {t(badge)}
            </span>
            <Button type="button" variant="outline" size="sm" data-slot="whats-new-trigger" className="h-8 px-2.5 text-xs" onClick={openWhatsNew}><Sparkles aria-hidden="true" className="size-3.5" />{t('whatsNew.open')}</Button>
            <Button asChild variant="ghost" size="sm" className="h-auto min-h-8 max-w-full px-2.5 py-1 text-left text-xs whitespace-normal">
              <a href={s.release?.url || RELEASES_URL} target="_blank" rel="noopener noreferrer">
                {newer ? t("updates.openRelease") : t("updates.openReleases")}
                <ExternalLink aria-hidden="true" className="size-3.5" />
              </a>
            </Button>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Label htmlFor="releaseChannelSelect" className="text-xs text-muted-foreground">{t("updates.channel")}</Label>
            <Select value={s.channel} disabled={!s.loaded || s.checking} onValueChange={(v) => { void updates.setChannel(v) }}>
              <SelectTrigger id="releaseChannelSelect" size="sm" className="h-auto min-h-8 w-auto max-w-full whitespace-normal text-left text-xs"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="stable">{t("updates.stable")}</SelectItem>
                <SelectItem value="beta">{t("updates.beta")}</SelectItem>
              </SelectContent>
            </Select>
            <Button id="checkUpdatesButton" type="button" size="sm" className="h-8 px-3 text-xs" disabled={!s.loaded || s.checking || s.storeStatus==='updates.badge.checking' || (waiting && !updates.storeInstall)} aria-describedby={waiting ? "updateStatus" : undefined} onClick={() => { void updates.checkStore(); void updates.check(true) }}>{t("updates.checkNow")}</Button>
          </div>
        </div>
        <div className="grid items-center gap-2 border-t border-(--surface-edge) px-4 py-2 sm:px-5 @min-[40rem]:grid-cols-[minmax(0,1fr)_auto]">
          <div className="min-w-0 space-y-0.5">
          <div role="status" data-slot="store-status" className="text-xs leading-[18px]">
            <a href={STORE_URL} target="_blank" rel="noopener noreferrer" className="rounded-sm underline underline-offset-2 focus-visible:ring-2 focus-visible:ring-ring">{t('updates.step1.title')}</a>
            {updates.storeInstall ? <> · {t(s.storeStatus || 'updates.notChecked', {version:s.storeVersion})}</> : null}
          </div>
          <div id="updateStatus" role="status" aria-live="polite" data-slot="update-status" className="text-xs leading-[18px] text-muted-foreground">
            {s.checking ? t("updates.checking") : waiting ? t("updates.cooldown", { time: new Date(s.cooldownUntil).toLocaleString(locale) }) : s.error ? msg(s.error) : !s.checkedAt ? t("updates.notChecked") : newer
              ? t(s.release.prerelease ? "updates.availableBeta" : "updates.available", { version: s.release.version })
              : s.release ? t("updates.none") : t("updates.noReleases")}
            {s.checkedAt ? <> {t("updates.lastCheck", { time: new Date(s.checkedAt).toLocaleString(locale) })}</> : null}
          </div>
          {s.channel === "beta" ? <div data-slot="updates-beta-hint"><Hint>{t("updates.betaHint")}</Hint></div> : null}
          {s.notice ? <p role="alert" className="text-xs text-danger">{msg(s.notice)}</p> : null}
          </div>
          <CollapsibleTrigger asChild><Button type="button" variant="ghost" size="xs" data-slot="update-instructions-toggle" className="h-auto min-h-7 max-w-full justify-between px-2 py-1 text-left text-xs whitespace-normal text-muted-foreground hover:text-foreground"><span id="updateStepsTitle">{t("updates.howTo")}</span><ChevronDown aria-hidden="true" data-slot="disclosure-chevron" className="size-3.5 shrink-0"/></Button></CollapsibleTrigger>
        </div>
        <CollapsibleContent forceMount hidden={!instructionsOpen} className="data-[state=open]:border-t data-[state=open]:border-(--surface-edge)">
        <div className="@container">
          <ol data-slot="update-steps" className="grid @min-[44rem]:grid-cols-3">
            {UPDATE_STEPS.map(([key, Icon], i) => (
              <li key={key} className="relative flex items-center gap-3 px-4 py-3 sm:px-5">
                <span className="flex size-7 shrink-0 items-center justify-center rounded-full border border-(--select-edge) bg-(--select-bg) text-xs font-semibold text-ring tabular-nums" aria-hidden="true">{i+1}</span>
                <div className="min-w-0 space-y-0.5">
                  <p className="flex items-center gap-1.5 text-[13px] leading-5 font-semibold">
                    <Icon aria-hidden="true" className="size-3.5 shrink-0 text-muted-foreground"/>
                    <span className="sr-only">{i + 1}. </span>
                    {i === 0
                      ? <a href={STORE_URL} target="_blank" rel="noopener noreferrer" className="rounded-sm underline underline-offset-2 focus-visible:ring-2 focus-visible:ring-ring">{t(key + ".title")}</a>
                      : t(key + ".title")}
                  </p>
                  <p className="text-xs leading-[18px] text-muted-foreground">{t(key)}</p>
                </div>
                {i<2?<ChevronRight aria-hidden="true" className="absolute -right-2 hidden size-4 text-muted-foreground @min-[44rem]:block"/>:null}
              </li>
            ))}
          </ol>
          <div className="space-y-0.5 px-4 pb-3 sm:px-5">
            <Hint>{t("updates.noAuto")}</Hint>
            <Hint>{t("updates.cadence")}</Hint>
          </div>
        </div>
        </CollapsibleContent>
      </Panel>
      </Collapsible>
      <ChangelogPanel currentVersion={s.currentVersion} page={changelogPage} category={changelogCategory} onPageChange={selectChangelogPage} onCategoryChange={setChangelogCategory} />
    </section>
  )
}

const UPDATE_STEPS = [["updates.step1", ExternalLink], ["updates.step2", Package], ["updates.step3", RefreshCw]] as const

function ChangelogPanel({ currentVersion, page, category, onPageChange, onCategoryChange }: { currentVersion: string; page: number; category: string; onPageChange: (value: number) => void; onCategoryChange: (value: string) => void }) {
  const { t, lang } = useI18n()
  const entry = CHANGELOG[page] || CHANGELOG[0]
  const notes = releaseNotes(entry, lang)
  const filterKeys = ['all', 'new', 'fix', ...(notes.some(note => note.category === 'note') ? ['note'] : [])]
  return (
    <section aria-labelledby="changelogTitle" data-slot="changelog">
      <Panel className="p-4 sm:p-5">
        <article data-slot="changelog-page" data-version={entry.version}>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2.5 border-b border-(--surface-edge) pb-4" data-slot="changelog-header">
            <h3 id="changelogTitle" className="text-[15px] font-semibold">{t("updates.changelog")}</h3>
            <h4 className="sr-only">v{entry.version}</h4>
            <Segmented tone="primary" role="group" aria-label={t('updates.categories')} data-slot="changelog-filters" className="ml-sub flex flex-wrap gap-1 rounded-full p-1">{filterKeys.map(value=><Button key={value} type="button" variant={category===value?'default':'ghost'} size="sm" className="h-7 rounded-[6px] px-2.5 text-xs" aria-pressed={category===value} aria-controls="changelogNotes" data-category={value} onClick={()=>onCategoryChange(value)}>{t(value==='note'?'updates.note.note':'updates.category.'+value)} ({value==='all'?notes.length:notes.filter(note=>note.category===value).length})</Button>)}</Segmented>
            <div className="ml-auto flex flex-wrap items-center gap-2.5" data-slot="changelog-controls">
              <span data-slot="changelog-installed" className="text-xs text-muted-foreground" style={{visibility:entry.version === currentVersion ? 'visible' : 'hidden'}}>{t("updates.changelogInstalled")}</span>
              <Select value={String(page)} onValueChange={v=>onPageChange(Number(v))}><SelectTrigger size="sm" aria-label={t('updates.changelogVersions')} className="w-auto"><SelectValue/></SelectTrigger><SelectContent data-changelog-menu="" position="popper" side="bottom" align="end" sideOffset={6} className="ml-changelog-menu max-h-[min(15rem,var(--radix-select-content-available-height))]">{CHANGELOG.map((release,index)=><SelectItem key={release.version} value={String(index)}>v{release.version}</SelectItem>)}</SelectContent></Select>
            <div role="group" aria-label={t("updates.changelogVersions")} className="flex items-center gap-2" data-slot="changelog-pagination">
              <span role="status" className="min-w-14 text-center text-xs text-muted-foreground tabular-nums" aria-label={t("updates.changelogPage",{current:page+1,total:CHANGELOG.length})}>{page+1} / {CHANGELOG.length}</span>
              <div className="flex items-center gap-1" data-slot="changelog-arrows">
              <Button type="button" variant="outline" size="icon-sm" aria-label={t("updates.changelogNewer")} title={t("updates.changelogNewer")} aria-controls="changelogNotes" disabled={page===0} onClick={()=>onPageChange(page-1)}><ChevronLeft/></Button>
              <Button type="button" variant="outline" size="icon-sm" aria-label={t("updates.changelogOlder")} title={t("updates.changelogOlder")} aria-controls="changelogNotes" disabled={page===CHANGELOG.length-1} onClick={()=>onPageChange(page+1)}><ChevronRight/></Button>
              </div>
            </div>
            </div>
          </div>
          <ReleaseNotes key={`${entry.version}:${category}`} entry={entry} category={category} />
          <p className="sr-only">{t('updates.changelogHint')}</p>
        </article>
      </Panel>
    </section>
  )
}

// Preview domains are stored independently; only the option's role is translated.
export const EMBED_FIELDS = [
  {
    key: "xShareHost", id: "xShareHostSelect", label: "embed.x.label", icon: "x",
    options: [["fixupx.com", "embed.primary"], ["x.com", "embed.original"], ["cunnyx.com", "embed.backup"], ["fxtwitter.com", "embed.backup"], ["d.fixupx.com", "embed.mode.direct"], ["g.fixupx.com", "embed.mode.gallery"], ["m.fixupx.com", "embed.mode.mosaic"], ["d.fxtwitter.com", "embed.mode.direct"], ["g.fxtwitter.com", "embed.mode.gallery"], ["m.fxtwitter.com", "embed.mode.mosaic"]],
  },
  {
    key: "youtubeWatchShareHost", id: "youtubeWatchShareHostSelect", label: "embed.yt.videos", icon: "youtube",
    options: [["yfxtube.com", "embed.primary"], ["youtube.com", "embed.original"], ["koutube.com", "embed.backup"]],
  },
  {
    key: "igShareHost", id: "igShareHostSelect", label: "embed.ig.label", icon: "instagram",
    options: [["oginstagram.com", "embed.primary"], ["instagram.com", "embed.original"], ["kirkstagram.com", "embed.backup"], ["kkclip.com", "embed.backup"]],
  },
  {
    key: "youtubeShareHost", id: "youtubeShareHostSelect", label: "embed.yt.shorts", icon: "shorts",
    options: [["koutube.com", "embed.primary"], ["youtube.com", "embed.original"], ["yfxtube.com", "yfxtube.com (FxYouTube)"]],
  },
  {
    key: "ttShareHost", id: "ttShareHostSelect", label: "embed.tt.label", icon: "tiktok",
    options: [["tnktok.com", "embed.primary"], ["tiktok.com", "embed.original"], ["d.tnktok.com", "embed.mode.direct"], ["hq.tnktok.com", "embed.mode.hq"]],
  },
  { key: "redditShareHost", id: "redditShareHostSelect", label: "embed.reddit.label", icon: "reddit", options: [["vxreddit.com", "embed.primary"], ["reddit.com", "embed.original"], ["rxddit.com", "embed.backup"]] },
  { key: "pixivShareHost", id: "pixivShareHostSelect", label: "embed.pixiv.label", icon: "pixiv", options: [["phixiv.net", "embed.primary"], ["pixiv.net", "embed.original"], ["ppxiv.net", "embed.backup"]] },
  { key: "blueskyShareHost", id: "blueskyShareHostSelect", label: "embed.bluesky.label", icon: "bluesky", options: [["fxbsky.app", "embed.primary"], ["bsky.app", "embed.original"], ["d.fxbsky.app", "embed.mode.direct"], ["g.fxbsky.app", "embed.mode.gallery"], ["m.fxbsky.app", "embed.mode.mosaic"]] },
  { key: "threadsShareHost", id: "threadsShareHostSelect", label: "embed.threads.label", icon: "threads", options: [["fzthreads.com", "embed.primary"], ["threads.com", "embed.original"]] },
  { key: "twitchShareHost", id: "twitchShareHostSelect", label: "embed.twitch.label", icon: "twitch", options: [["fxtwitch.seria.moe", "embed.primary"], ["twitch.tv", "embed.original"]] },
  { key: "tumblrShareHost", id: "tumblrShareHostSelect", label: "embed.tumblr.label", icon: "tumblr", options: [["tpmblr.com", "embed.primary"], ["tumblr.com", "embed.original"]] },
  { key: "bilibiliShareHost", id: "bilibiliShareHostSelect", label: "embed.bilibili.label", icon: "bilibili", options: [["vxbilibili.com", "embed.primary"], ["bilibili.com", "embed.original"]] },
] as const

// One consolidated help for the whole section: each service's own note, in card order (the YouTube note covers videos and Shorts).
const EMBED_HELP = [["embed.x.label", "embed.x.hint"], ["embed.ig.label", "embed.ig.hint"], ["embed.tt.label", "embed.tt.hint"], ["embed.yt.label", "embed.yt.hint"], ["embed.more.label", "embed.more.hint"]] as const

const EMBED_GROUPS = [
  { label: 'embed.social', keys: ['xShareHost','igShareHost','redditShareHost','blueskyShareHost','threadsShareHost','tumblrShareHost'] },
  { label: 'embed.media', keys: ['youtubeWatchShareHost','youtubeShareHost','ttShareHost','twitchShareHost','bilibiliShareHost','pixivShareHost'] },
] as const

function embedModes(host: string): [string, string][] {
  const base = host.replace(/^(?:d|g|m|hq)\./, '')
  if (['fixupx.com', 'fxtwitter.com', 'fxbsky.app'].includes(base)) return [[base, 'standard'], ['d.' + base, 'direct'], ['g.' + base, 'gallery'], ['m.' + base, 'mosaic']]
  if (base === 'tnktok.com') return [[base, 'standard'], ['d.' + base, 'direct'], ['hq.' + base, 'hq']]
  return [[host, 'standard']]
}

export const EmbedHelp = HelpTip

/** Compact provider rows and a local converter share the existing settings draft. */
export function EmbedPanel({ settings, save }: { settings: SettingsController; save?: ReactNode }) {
  const s: any = useStore(settings.store)
  const { t } = useI18n()
  const notify=useActionNotification()
  const [exampleKey,setExampleKey]=useState('xShareHost')
  const [copied,setCopied]=useState<{url:string;ok:boolean}|null>(null)
  const [input,setInput]=useState('')
  const sourceInput=useRef<HTMLInputElement>(null)
  const samples:Record<string,string>={xShareHost:'https://x.com/example/status/1849200000000000000',igShareHost:'https://www.instagram.com/p/Example1234/',ttShareHost:'https://www.tiktok.com/@example/video/1234567890123456789',youtubeWatchShareHost:'https://www.youtube.com/watch?v=ABCDEFGHIJK',youtubeShareHost:'https://www.youtube.com/shorts/ABCDEFGHIJK',redditShareHost:'https://www.reddit.com/r/example/comments/abc123/example/',pixivShareHost:'https://www.pixiv.net/artworks/123456789',blueskyShareHost:'https://bsky.app/profile/example.bsky.social/post/3lxyz123456ab',threadsShareHost:'https://www.threads.com/@example/post/Example123',twitchShareHost:'https://clips.twitch.tv/ExampleClip',tumblrShareHost:'https://www.tumblr.com/example/123456789',bilibiliShareHost:'https://www.bilibili.com/video/BV1xx411c7mD'}
  const source=input.trim() || samples[exampleKey],url=getEnv().FB.sharePostUrl(source,s),invalid=!!input.trim() && !url
  const host=url?new URL(url).hostname:'',hostAt=host?url.indexOf(host):-1,swapped=!!host&&host.replace(/^www\./,'')!==new URL(source).hostname.replace(/^www\./,'')
  const canonical=getEnv().FB.safePostUrl(source),post=canonical?new URL(canonical):null,postHost=post?.hostname.replace(/^www\./,'')
  const previewField=url?EMBED_FIELDS.find(f=>{
    if(f.key==='twitchShareHost')return postHost==='twitch.tv'||postHost==='clips.twitch.tv'
    if(f.key==='bilibiliShareHost')return postHost==='bilibili.com'||postHost==='b23.tv'
    if(f.key==='youtubeWatchShareHost'||f.key==='youtubeShareHost')return postHost==='youtube.com'&&(post?.pathname==='/watch')===(f.key==='youtubeWatchShareHost')
    return postHost===new URL(samples[f.key]).hostname.replace(/^www\./,'')
  }):undefined
  const vod=previewField?.key==='twitchShareHost'&&post?.pathname.startsWith('/videos/')
  const roleOf=(f:typeof EMBED_FIELDS[number],value:string)=>value===f.options.find(o=>o[1]==='embed.original')?.[0]?'original':value.replace(/^(?:d|g|m|hq)\./,'')===f.options[0][0]?'primary':'backup'
  const roleDot=(role:string)=><span aria-hidden="true" data-slot="embed-role-dot" data-role={role} className={cn('inline-block size-2 shrink-0 rounded-full',role==='primary'?'bg-success':role==='backup'?'bg-warning':'bg-muted-foreground/50')}/>
  const customURL=Boolean(input.trim())
  const previewRow=(key:string)=>{setExampleKey(key);setCopied(null)}
  const optionText = (host: string, text: string) => (text.startsWith("embed.mode.") ? host + ' · ' + t(text) : text.startsWith("embed.") ? t(text, { host }) : text)
  const modes = previewField ? embedModes(s[previewField.key]) : []
  return (
    <section data-slot="embed" className="@container">
      <div className="space-y-4">
        <SectionHeader
          icon={<Link2/>}
          title={t("embed.title")}
          description={t("embed.desc")}
          titleAddon={<EmbedHelp label={t("embed.title")}><ul className="space-y-1.5">{EMBED_HELP.map(([name, hint]) => <li key={name}><strong className="font-semibold">{t(name)}:</strong> {t(hint)}</li>)}</ul></EmbedHelp>}
        >
          <Button type="button" variant="outline" size="sm" data-slot="reset-preview-services" disabled={!s.loaded || s.saving} onClick={()=>{for(const f of EMBED_FIELDS)settings.setField(f.key,DEFAULTS[f.key])}}><RotateCcw/>{t('embed.reset')}</Button>
        </SectionHeader>
        <div className="empty:hidden">{save?<LoadState settings={settings} s={s} />:null}</div>
        <Panel className="flex flex-col gap-3 divide-y-0 px-4 py-4 sm:px-5" slot="link-example">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="min-w-0 space-y-1"><h3 className="text-[15px] leading-5 font-semibold">{t('embed.example')}</h3><Hint id="embedExampleHint">{t('embed.exampleHint')}</Hint></div>
            <div role="group" aria-label={t('embed.examples')} data-slot="embed-example-switcher" className="ml-sub flex flex-wrap gap-1 rounded-full p-1">
              {EMBED_FIELDS.map(f=><Button key={f.key} type="button" variant="ghost" size="icon-sm" data-slot="embed-example-button" data-platform={f.key} aria-label={t('embed.examplePlatform',{platform:t(f.label)})} title={t(f.label)} aria-pressed={!input.trim()&&exampleKey===f.key} disabled={!!input.trim()} className="size-7 rounded-lg border border-transparent pointer-coarse:size-11" onClick={()=>previewRow(f.key)}><SiteMark site={f.icon} className="size-4"/></Button>)}
            </div>
          </div>
          <div className="grid min-w-0 items-stretch gap-4 @min-[60rem]:grid-cols-[minmax(0,1fr)_17rem]">
          <div className="flex min-w-0 flex-col gap-3">
          <div className="grid min-w-0 gap-3 @min-[40rem]:grid-cols-[minmax(0,1fr)_1rem_minmax(0,1fr)]">
            <div className="min-w-0 space-y-1.5">
              <Label htmlFor="embedSourceInput" className="text-xs leading-4 text-muted-foreground">{t('embed.input')}</Label>
              <div data-slot="embed-source-control" className={cn("flex h-[38px] min-w-0 items-center gap-1 rounded-[10px] border border-input bg-(--sub-to) pl-3 pr-1 hover:border-ring/60",invalid && "border-danger")}>
                <Input ref={sourceInput} id="embedSourceInput" data-slot="link-example-before" type="url" maxLength={2048} autoCapitalize="none" autoCorrect="off" value={input} placeholder={samples[exampleKey]} spellCheck={false} className="h-full min-w-0 flex-1 border-0 bg-transparent px-0 font-mono text-xs shadow-none md:text-xs focus-visible:border-transparent focus-visible:ring-0" aria-invalid={invalid || undefined} aria-describedby={invalid?'embedExampleHint embedSourceError':'embedExampleHint'} onChange={e=>{setInput(e.target.value);setCopied(null)}}/>
                {input?<Button type="button" variant="ghost" size="icon-xs" data-slot="clear-preview-source" aria-label={t('embed.clearInput')} title={t('embed.clearInput')} onClick={()=>{setInput('');setCopied(null);sourceInput.current?.focus()}}><X/></Button>:null}
              </div>
            </div>
            <ChevronRight className="mb-[11px] hidden size-4 self-end text-muted-foreground @min-[40rem]:block" aria-hidden="true"/>
            <div className="min-w-0 space-y-1.5">
              <span id="embedResultLabel" className="block text-xs leading-4 text-muted-foreground">{t('embed.after')}</span>
              <div role="group" aria-labelledby="embedResultLabel" data-slot="link-result-field" data-copied={copied && copied.url===url && copied.ok ? "true" : undefined} className="flex h-[38px] min-w-0 items-center gap-2 rounded-[10px] border border-input bg-(--sub-to) pl-3 pr-1">
                <code data-slot="link-example-after" className="min-w-0 flex-1 truncate text-xs text-muted-foreground" title={url}>{swapped?<>{url.slice(0,hostAt)}<span data-slot="embed-swapped-host" className="rounded bg-success/15 px-1 py-0.5 font-semibold text-success ring-1 ring-success/35">{host}</span>{url.slice(hostAt+host.length)}</>:url}</code>
                <Button type="button" variant="outline" size="sm" className="h-7 shrink-0 gap-1 rounded-none border-0 border-l border-sub-edge px-2 text-xs" disabled={!s.loaded || !url} data-slot="copy-link-example" aria-label={t(input.trim()?'embed.copyLink':'embed.copyExample')} title={t(input.trim()?'embed.copyLink':'embed.copyExample')} onClick={async()=>{
                  try{await copyText(url,getEnv().navigator);setCopied({url,ok:true});notify(t('post.copied'))}
                  catch{setCopied({url,ok:false});notify(t('post.copyFailed'),'error')}
                }}>{copied && copied.url===url && copied.ok?<Check/>:<Copy/>}<span className="hidden sm:inline">{t(copied && copied.url===url && copied.ok?'embed.copied':'embed.copy')}</span></Button>
              </div>
            </div>
          </div>
          {invalid?<p id="embedSourceError" role="status" className="text-xs text-danger">{t('embed.invalid')}</p>:null}
          {canonical.startsWith('https://www.twitch.tv/videos/')?<Hint>{t('embed.twitch.hint')}</Hint>:null}
          <div data-slot="embed-options" className="ml-sub mt-auto flex flex-wrap items-center justify-between gap-3 rounded-xl border border-sub-edge px-3 py-2.5">
            <Label htmlFor="stripShareTracking" className="flex min-h-7 items-center gap-2 text-xs">
              <Checkbox id="stripShareTracking" checked={s.stripShareTracking !== false} disabled={!s.loaded || s.saving} onCheckedChange={checked=>{settings.setField('stripShareTracking',checked===true);setCopied(null)}}/>
              {t('embed.stripTracking')}
            </Label>
            {previewField ? <div className="flex min-w-0 items-center gap-2">
              <Label htmlFor="embedModeSelect" className="text-xs text-muted-foreground">{t('embed.mode')}</Label>
              <Select value={s[previewField.key]} disabled={!s.loaded || s.saving || modes.length===1} onValueChange={value=>{settings.setField(previewField.key,value);setCopied(null)}}>
                <SelectTrigger id="embedModeSelect" className="w-auto min-w-28 data-[size=default]:h-8"><SelectValue/></SelectTrigger>
                <SelectContent position="popper" side="bottom" align="end" sideOffset={6}>{modes.map(([host,mode])=><SelectItem key={host} value={host}>{t('embed.mode.'+mode)}</SelectItem>)}</SelectContent>
              </Select>
            </div> : null}
            {previewField && s[previewField.key]==='hq.tnktok.com' ? <p role="status" data-slot="embed-hq-hint" className="basis-full text-xs text-muted-foreground">{t('embed.hqHint')}</p> : null}
          </div>
          </div>
          <div className="min-w-0 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground"><span className="font-semibold">{t('embed.messenger')}</span><span className="rounded border border-sub-edge px-1.5 py-0.5">{t('embed.mockup')}</span></div>
            <div data-slot="embed-messenger-preview" data-platform={previewField?.key} aria-hidden="true" className="ml-sub flex min-w-0 items-center gap-3 rounded-xl p-3">
              <span aria-hidden="true" data-slot="embed-messenger-accent" className="w-[3px] self-stretch shrink-0 rounded-none bg-ring"/>
              <div key={previewField?.key ?? 'empty'} data-slot="embed-preview-content" className="flex min-w-0 flex-1 items-center gap-3">
              {previewField?<>
                <div className="relative flex h-16 w-20 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-accent/30"><div className="absolute inset-x-2 bottom-2 flex h-8 gap-1 opacity-30"><span className="flex-1 rounded bg-ring"/><span className="flex-1 rounded bg-ring"/><span className="flex-1 rounded bg-ring"/></div>{previewField.key==='pixivShareHost'?<FileImage className="relative size-6 text-ring"/>:<Play className="relative size-6 text-ring"/>}</div>
                <div className="min-w-0 space-y-1"><div className="flex items-center gap-1.5 text-sm font-semibold"><SiteMark site={previewField.icon} className="size-4 shrink-0"/>{t(vod?'embed.twitch.vod':previewField.label)}</div><p data-slot="embed-preview-host" className="wrap-anywhere font-mono text-xs text-muted-foreground">{t(swapped?'embed.via':'embed.mirrorOff',{host})}</p><p className="text-xs leading-4 text-muted-foreground">{t(vod?'embed.desc.twitchVod':'embed.desc.'+previewField.key)}</p></div>
              </>:<p className="text-xs leading-5 text-muted-foreground">{t('embed.previewEmpty')}</p>}
              </div>
            </div>
          </div>
          </div>
          <p data-slot="embed-preview-disclaimer" className="text-xs leading-4 text-muted-foreground">{t('embed.previewDisclaimer')}</p>
        </Panel>
        <div className="grid grid-cols-1 items-start gap-4 @min-[46rem]:grid-cols-2">
          {EMBED_GROUPS.map(group => (
            <Panel key={group.label} slot="embed-group" className="@container overflow-hidden">
              <div data-slot="embed-group-heading" className="flex flex-wrap items-baseline justify-between gap-2 px-3 py-2.5 sm:px-4"><h3 className="text-sm leading-5 font-semibold">{t(group.label)}</h3><span data-slot="embed-fixer-count" className="rounded-full border border-success/35 bg-success/10 px-2.5 py-0.5 text-xs font-medium text-success tabular-nums">{t('embed.fixerCount',{n:group.keys.filter(key=>roleOf(EMBED_FIELDS.find(f=>f.key===key)!,s[key])!=='original').length,total:group.keys.length})}</span></div>
            {group.keys.map(key=>EMBED_FIELDS.find(f=>f.key===key)!).map(f=>(
              <div key={f.key} data-slot="embed-card" data-disabled={customURL||undefined} data-previewing={!customURL&&exampleKey===f.key || undefined} onClick={customURL?undefined:()=>previewRow(f.key)} onFocus={()=>previewRow(f.key)} className="relative mx-2 my-1 grid min-h-[3.125rem] rounded-xl grid-cols-[1.75rem_minmax(0,1fr)] items-center gap-x-2 gap-y-2 px-3 py-2.5 sm:px-4 @min-[24rem]:grid-cols-[1.75rem_minmax(0,1fr)_12.5rem] @min-[30rem]:grid-cols-[1.75rem_minmax(0,1fr)_auto_12.5rem] @min-[30rem]:gap-y-0">
                <span className="ml-sub col-start-1 row-start-1 flex size-7 shrink-0 items-center justify-center rounded-md" aria-hidden="true"><SiteMark site={f.icon} className="size-4 shrink-0" /></span>
                <div className="col-start-2 row-start-1 min-w-0 @min-[24rem]:col-span-2 @min-[30rem]:col-span-1"><span id={`${f.id}-label`} data-slot="embed-label" className="text-sm leading-5 font-semibold">{t(f.label)}</span><p id={`${f.id}-desc`} data-slot="embed-description" className="text-xs leading-4 text-pretty text-muted-foreground">{t('embed.desc.'+f.key)}</p></div>
                <div className="col-span-2 col-start-1 row-start-2 flex min-w-0 items-center gap-1.5 @min-[30rem]:col-span-1 @min-[30rem]:col-start-3 @min-[30rem]:row-start-1"><code data-slot="embed-source-domain" className="shrink-0 whitespace-nowrap rounded-md border border-sub-edge bg-(--sub-to) px-2 py-0.5 font-mono text-xs leading-4 text-muted-foreground" title={new URL(samples[f.key]).hostname.replace(/^www\./,'')}>{new URL(samples[f.key]).hostname.replace(/^www\./,'')}</code><ArrowRight className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true"/></div>
                <Select value={s[f.key]} onValueChange={(v) => {settings.setField(f.key, v);setExampleKey(f.key);setCopied(null)}} disabled={!s.loaded || s.saving}>
                  <SelectTrigger id={f.id} title={s[f.key]} aria-labelledby={`${f.id}-label ${f.id}-value`} aria-describedby={`${f.id}-desc`} aria-description={t('embed.role.'+roleOf(f,s[f.key]))} className="col-span-2 col-start-1 row-start-3 w-full min-w-0 data-[size=default]:h-9 @min-[24rem]:col-span-1 @min-[24rem]:col-start-3 @min-[24rem]:row-start-2 @min-[30rem]:col-start-4 @min-[30rem]:row-start-1">
                    <SelectValue id={`${f.id}-value`}>{roleDot(roleOf(f,s[f.key]))}<span className="truncate">{s[f.key]}</span></SelectValue>
                  </SelectTrigger>
                  <SelectContent>
                    {f.options.map(([value, text]) => (
                      <SelectItem key={value} value={value} textValue={value} aria-label={optionText(value,text)+' — '+t('embed.role.'+roleOf(f,value))}>{roleDot(roleOf(f,value))}{optionText(value, text)}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            ))}
            </Panel>
          ))}
        </div>
          <Panel slot="embed-note">
            <div className="flex h-full flex-wrap items-center gap-x-4 gap-y-2 px-4 py-2.5 text-muted-foreground sm:px-5">
              <span className="ml-sub flex size-7 shrink-0 items-center justify-center rounded-md text-ring" aria-hidden="true"><Info className="size-4" /></span>
              <div className="min-w-0 flex-1 basis-80"><Hint>{t("embed.services")}</Hint><p className="mt-1 text-xs">{t('embed.roleHint')}</p></div>
              <div data-slot="embed-role-legend" className="flex flex-wrap gap-x-3 gap-y-1 text-xs">{['primary','backup','original'].map(role=><span key={role} className="inline-flex items-center gap-1.5">{roleDot(role)}{t('embed.role.'+role)}</span>)}</div>
            </div>
          </Panel>
      </div>
      {save ? <div data-slot="embed-actions" className={s.dirty || s.saving ? "sticky bottom-3 z-20 mt-3 flex justify-end" : "contents"}>{save}</div> : null}
    </section>
  )
}
