import {ArrowUpRight,Download,FolderCog} from "lucide-react"
import {HelpTip} from "@/components/ui/help-tip"
import {cn} from "@/lib/utils"
import {DisclosureSummary} from "@/components/ui/disclosure-summary"
import {Button} from "@/components/ui/button"
import {PathCrumbs} from "@/components/app/path-crumbs"
import {EMBED_FIELDS,type SettingsController} from "@/components/app/settings-panels"
import {SiteMark} from "@/components/app/site-mark"
import {formatBytes} from "@/core/present.js"
import {AUTHOR_SERVICES,cleanHost} from "@/core/settings.js"
import {useI18n} from "@/hooks/use-i18n"
import {useStore} from "@/hooks/use-store"

export function RoutingSummary({settings,preferences,active,onNavigate}:{settings:SettingsController;preferences:Record<string,any>|null|undefined;active:boolean;onNavigate:(section:string)=>void}) {
  const s:any=useStore(settings.store),{t,lang}=useI18n()
  const prefs=preferences?settings.savedProfile(preferences):preferences
  const preview=prefs?settings.preview(lang,{...s,...prefs,directoryName:prefs.saveDirectoryId===s.saveDirectoryId?s.directoryName:t('saving.selectedFolder')}):null
  const authors=[...AUTHOR_SERVICES.filter(([key])=>prefs?.[key]===true),...(prefs?.booruAuthorFolders===true?[['booruAuthorFolders',t('saving.booruGroup')] as const]:[])]
  return <section className="ml-surface flex min-w-0 flex-col gap-2 p-4" data-slot="routing-summary">
    <div className="flex flex-wrap items-start justify-between gap-2"><h3 className="min-w-0 text-[15px] leading-5 font-semibold">{t('overview.routing')}</h3>{prefs?<button type="button" className="ml-selected max-w-full rounded-full px-2.5 py-1 text-left text-[11px] leading-4 font-medium wrap-anywhere" title={t('overview.configure')} onClick={()=>onNavigate('saving')}>{t(prefs.folderOrganizationMode==='single'?'saving.modeSingle':prefs.folderOrganizationMode==='by_site_and_type'?'saving.modeBySite':'saving.preset.'+prefs.folderOrganizationMode)}</button>:null}</div>
    {prefs?<>
      <div className="space-y-2"><p className="text-xs text-muted-foreground">{t('overview.path')} · {t('overview.savedPrefs')}</p>{preview?.error?<p className="text-xs text-danger">{preview.text}</p>:<div className="ml-sub p-2.5" data-slot="overview-path"><span className="sr-only">{preview?.text}</span><PathCrumbs prefix="overview" text={preview?.text || ''}/></div>}</div>
      <details data-slot="routing-options" className="ml-sub overflow-hidden"><DisclosureSummary icon={<FolderCog/>}>{t('overview.enabled')}</DisclosureSummary><div className="grid gap-3 border-t border-sub-edge p-3">
        <div className="space-y-1.5"><h4 className="text-xs font-medium text-muted-foreground">{t('overview.authors')}</h4>
          {authors.length?<div className="flex flex-wrap gap-2">{authors.map(([key,name])=><button key={key} type="button" className="ml-selected flex max-w-full min-w-0 items-center gap-1.5 rounded-lg px-2 py-1.5 text-left text-[11px] leading-4" title={t('overview.authors')} onClick={()=>onNavigate('saving')}><SiteMark site={key.replace('AuthorFolders','')} className="size-3.5 shrink-0"/><span className="min-w-0 wrap-anywhere">{name}</span></button>)}</div>:<p className="text-[11px] text-muted-foreground">{t('overview.noAuthors')}</p>}
        </div>
        <div className="space-y-1.5"><h4 className="text-xs font-medium text-muted-foreground">{t('overview.previewHosts')}</h4>
          <div className="flex flex-wrap gap-2" data-slot="overview-preview-hosts">{EMBED_FIELDS.map(({icon,key,label})=>{
            const host=cleanHost(key,prefs[key])
            return <button key={key} type="button" data-host-key={key} className="ml-sub flex max-w-full min-w-0 items-center gap-1.5 rounded-lg px-2 py-1.5 text-left text-[11px] leading-4" title={`${t(label)} · ${t('tab.embed')}`} aria-label={`${t(label)}: ${host}`} onClick={()=>onNavigate('embed')}><SiteMark site={icon} className="size-3.5 shrink-0"/><span className="min-w-0 break-all">{host}</span></button>
          })}</div>
        </div>
      </div></details>
      {s.dirty?<p data-slot="overview-draft" className="text-xs text-warning">{t('overview.draft')}</p>:null}
      <footer className="-mx-4 -mb-4 mt-auto flex min-h-10 shrink-0 items-center gap-2 border-t border-sub-edge px-4 py-2 text-xs leading-5 text-muted-foreground" data-slot="overview-routing-footer">
        <span className="min-w-0 wrap-anywhere">{t('overview.notice')}: <button type="button" className="rounded font-medium text-foreground underline-offset-4 hover:underline" onClick={()=>onNavigate('notifications')}>{t(prefs.notifySuccess?'notify.corner.'+prefs.noticeCorner:'overview.noticeOff')}</button></span>
      </footer>
    </>:active?<p data-slot={prefs===undefined?'saved-settings-loading':'saved-settings-error'} className="text-xs text-muted-foreground">{t(prefs===undefined?'settings.loading':'settings.error.load')}</p>:null}
  </section>
}

/** This card is a saved-byte total, never a claim about current filesystem occupancy. */
export function VolumeSummary({stats,recording,onNavigate,compact=false,target="downloads"}:{stats:any;recording:boolean;onNavigate:(section:string)=>void;compact?:boolean;target?:"downloads"|"saving"}) {
  const {t,lang}=useI18n(),size=stats?.size
  const knownBytes=Number.isFinite(size?.knownBytes) && size.knownBytes>=0?size.knownBytes:null
  const covered=Number.isFinite(size?.measuredCount) && size.measuredCount>0 && knownBytes!==null?Math.min(stats?.success ?? size.measuredCount,size.measuredCount):0
  const volumePartial=covered>0 && Boolean(stats) && covered<stats.success
  const volume=!stats?'—':covered>0?formatBytes(knownBytes!,lang):recording && stats.total===0?formatBytes(0,lang):t('stats.size.unknown')
  const mix=stats?[['pic',stats.types.pic.total],['video',stats.types.video.total],['gif',stats.types.gif.total],['unknown',stats.types.unknown]] as const:[]
  const total=mix.reduce((sum,[,value])=>sum+value,0)
  const tones={pic:'ml-bar',video:'bg-indigo-400',gif:'bg-pink-400',unknown:'bg-muted-foreground'}
  return <section data-slot="local-volume" className={cn("flex min-w-0 flex-col gap-2",compact?"p-3":"ml-surface p-5")}>
    <h3 className="flex items-center justify-between gap-2 text-sm leading-5 font-semibold">{t('overview.volume')}{compact?<HelpTip interactive triggerSlot="volume-help" label={t('overview.volumeHint')} contentAriaLabel={t('overview.volume')} side="right" align="start">{t('overview.volumeHint')}</HelpTip>:<Download className="size-4 shrink-0 text-muted-foreground" aria-hidden="true"/>}</h3>
    <p className={cn("font-semibold tracking-[-0.02em] tabular-nums wrap-anywhere",compact?"text-2xl leading-7":"text-[28px] leading-9")}>{volumePartial?'≥ ':''}{volume}</p>
    <p className="text-xs leading-[18px] text-muted-foreground">{stats?stats.success>0?t('overview.coverage',{covered,saved:stats.success}):t(recording?'overview.volumeEmpty':'overview.volumeOff'):t('stats.loading')}</p>
    {!compact?<p className="text-xs leading-[18px] text-muted-foreground">{t('overview.volumeHint')}</p>:null}
    {total>0?<div className="space-y-1.5 pt-1"><p className={compact?"sr-only":"text-xs leading-4 text-muted-foreground"}>{t('overview.fileMix')}</p><div role="img" aria-label={t('overview.fileMix')+': '+mix.map(([key,value])=>t('stats.type.'+key)+' '+value).join(' · ')} data-slot="saved-type-mix" className="ml-track flex h-1.5 overflow-hidden rounded-full">{mix.filter(([,value])=>value>0).map(([key,value])=><span key={key} className={tones[key]} data-type={key} style={{width:`${value/total*100}%`}}/>)}</div></div>:null}
    {/* The one action sits on the card foot, so a row-mate taller than this card leaves no hole under it. */}
    <Button variant="outline" size="sm" className="mt-auto h-auto min-h-8 w-full py-1.5 whitespace-normal" data-slot="sidebar-volume-action" onClick={()=>onNavigate(target)}>{t(target==='saving'?'cloud.configureFolder':'overview.viewDownloads')}<ArrowUpRight/></Button>
  </section>
}
