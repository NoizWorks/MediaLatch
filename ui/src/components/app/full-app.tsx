import { memo, startTransition, useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react"
import { Send, Bell, Bug, ChartColumn, Cloud, FolderCog, Link2, Package } from "lucide-react"
import { TactileClose as X, TactileDownload as Download, TactileInfo as Info, TactileSearch as Search } from "@/components/ui/tactile-icons"
import {Segmented} from "@/components/ui/segmented"
import { Button } from "@/components/ui/button"

import { Input } from "@/components/ui/input"
import { useCloud } from "@/hooks/use-cloud"
import { useDownloads } from "@/hooks/use-downloads"
import { useSavedSettings } from "@/hooks/use-saved-settings"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { TooltipProvider } from "@/components/ui/tooltip"
import {ImagePreview} from "@/components/app/image-preview"
import {usePreviewCache} from "@/components/app/media-thumbnail"
import { BrandMark } from "@/components/app/brand"
import { AboutPanel } from "@/components/app/about-panel"
import { AmbientRibbon } from "@/components/app/ambient-ribbon"
import { ActionNotifications } from "@/components/app/action-notifications"
import { CloudCapacity } from "@/components/app/cloud-capacity"
import { DebugPanel } from "@/components/app/debug-panel"
import { StatisticsPanel } from "@/components/app/statistics-panel"
import { LocalData } from "@/components/app/local-data"
import { LanguageSelect } from "@/components/app/language-select"
import { ThemeSelect } from "@/components/app/theme-select"
import { DownloadsPanel } from "@/components/app/downloads-panel"
import { PostingPanel } from "@/components/app/posting-panel"
import { StoragePanel } from "@/components/app/storage-panel"
import { WelcomeScreen, useOnboarding, type WelcomeTarget } from "@/components/app/onboarding-panel"
import { WhatsNewDialog } from "@/components/app/whats-new-dialog"
import { CHANGELOG } from "@/core/changelog.js"
import {
  EmbedPanel,
  NotificationsPanel,
  SaveAction,
  SavingPanel,
  SettingsTransfer,
  UpdatesPanel,
  type SettingsController,
} from "@/components/app/settings-panels"
import { DEFAULT_SECTION, SECTIONS, focusIdFromLocation, sectionFromLocation, targetUrlForSection } from "@/core/nav.js"
import { createSectionMotion } from "@/core/sectionMotion.js"
import { createStatistics } from "@/core/statistics.js"
import { uiLog } from "@/core/debuglog.js"
import { welcomeFromLocation } from "@/core/onboarding.js"
import { useI18n } from "@/hooks/use-i18n"
import { useStore, useStoreValue } from "@/hooks/use-store"
import { useTheme } from "@/hooks/use-theme"
import { getEnv } from "@/lib/env"

// Stands in for the guide controller until the page has created it (hooks cannot be conditional).
const NO_GUIDE_STATE = { open: false, ready: false }
const NO_GUIDE = { getState: () => NO_GUIDE_STATE, subscribe: () => () => {} }
const TAB_ICONS: Record<string, React.ComponentType<React.SVGProps<SVGSVGElement>>> = { history: ChartColumn, downloads: Download, storage: Cloud, posting:Send, saving: FolderCog, notifications: Bell, embed: Link2, updates: Package, debug: Bug }
const EMPTY_QUEUE:import('../../../../lib/download_contracts').DownloadsViewState={jobs:[],batches:[],paused:false,status:'loading',error:'',busy:false,pendingBatch:'',pendingAction:'',retryOutcome:null,filters:{status:'all',q:'',media:'all'},removingIds:[],dismissedIds:[]}
const NO_QUEUE={getState:()=>EMPTY_QUEUE,subscribe:()=>()=>{}}
const PersistentSaving = memo(SavingPanel)
const PersistentPosting = memo(PostingPanel)
const WIDE = "(min-width: 768px)"

/** Whether the page is wide enough for the vertical navigation; without matchMedia the horizontal row is used. */
const readWide=()=>!!getEnv().window?.matchMedia?.(WIDE)?.matches
const watchWide=(notify:()=>void)=>{
  const win=getEnv().window,query=win?.matchMedia?.(WIDE)
  query?.addEventListener?.("change",notify)
  win?.addEventListener?.("resize",notify)
  return ()=>{query?.removeEventListener?.("change",notify);win?.removeEventListener?.("resize",notify)}
}
function useWide() {
  return useSyncExternalStore(watchWide,readWide,()=>false)
}

/**
 * The full extension page. Deep links: popup.html#<section>, popup.html?section=<section>,
 * popup.html?op=<operation id> (Downloads, that operation is opened).
 * A panel's content is created when its section is first selected (the initial hash, a tab, a hash change) and then stays mounted
 * (hidden when inactive) so unsaved edits, filters and scroll survive a tab switch and a language change; Saving is always ready for the
 * install welcome, and a results list that was rendered while hidden acknowledges its failures only after Downloads is actually shown.
 * Every panel keeps its tabpanel shell, so ids, roles and the hidden contract exist from the start.
 * The install welcome replaces the tabs and panels; they stay mounted but hidden.
 */
export function FullApp({ settings }: { settings: SettingsController }) {
  usePreviewCache()
  const env = getEnv()
  const theme = useTheme()
  const downloads=useDownloads(),preferences=useSavedSettings(),cloud=useCloud()
  const queueStore=downloads?downloads.view:NO_QUEUE
  const searchQuery=useStoreValue(queueStore,s=>s.filters.q)
  const queueCount=useStoreValue(queueStore,s=>s.jobs.length)
  const [volumeHost,setVolumeHost]=useState<HTMLDivElement|null>(null)
  const [statistics,setStatistics]=useState<ReturnType<typeof createStatistics>|null>(null)
  useEffect(()=>{
    const controller=createStatistics({chrome:env.chrome})
    setStatistics(controller)
    return ()=>controller.dispose()
  },[env.chrome])
  const settingsState:any=useStore(settings.store)
  const { t } = useI18n()
  const [{section,visited},setNavigation]=useState(()=>{
    const section=sectionFromLocation(env.location)
    return {section,visited:new Set(['saving','history',section])}
  })
  const sectionRef=useRef(section),pageScrolled=useRef(false)
  const canvas=useRef<HTMLDivElement>(null)
  const [sectionMotion]=useState(()=>createSectionMotion({document:env.window.document,getRoot:()=>canvas.current}))
  useLayoutEffect(()=>sectionMotion.committed(section))
  useEffect(()=>()=>sectionMotion.dispose(),[sectionMotion])
  const storageQueue=useStoreValue(queueStore,s=>section==='storage'?s:EMPTY_QUEUE)
  // Overview stays mounted to render Saved volume in the sidebar on wide pages.
  const showSection=useCallback((next:string,immediate=false)=>{
    if(sectionRef.current===next)return false
    const previous=sectionRef.current
    sectionRef.current=next
    sectionMotion.run({from:previous,to:next,immediate,commit:()=>startTransition(()=>setNavigation(({visited})=>({section:next,visited:visited.has(next)?visited:new Set([...visited,next])})))})
    return true
  },[sectionMotion])
  const [preview,setPreview]=useState(()=>{const q=new URLSearchParams(env.location?.search);return q.get("previewJob") && q.get("previewOp")?{id:q.get("previewJob")!,op:q.get("previewOp")!}:null})
  const focusId = focusIdFromLocation(env.location)
  const onboarding = useOnboarding()
  const [closedTarget, setClosedTarget] = useState<WelcomeTarget | null>(null)
  const header = useRef<HTMLElement>(null)
  const nav = useRef<HTMLElement>(null)
  const wide = useWide()

  // Focus scrolling and the sticky sidebar clear the header by its observed height (wrapped search, localized controls).
  useLayoutEffect(() => {
    const element = header.current
    if (!element) return
    const root = element.ownerDocument.documentElement
    const measure = () => root.style.setProperty("--app-header-height", `${element.getBoundingClientRect().height}px`)
    measure()
    const Observer = element.ownerDocument.defaultView?.ResizeObserver
    const observer = Observer ? new Observer(measure) : null
    observer?.observe(element)
    return () => { observer?.disconnect(); root.style.removeProperty("--app-header-height") }
  }, [])

  useEffect(()=>{
    if(!settingsState.dirty)return
    const guard=(event:BeforeUnloadEvent)=>{event.preventDefault();event.returnValue=''}
    env.window?.addEventListener('beforeunload',guard)
    return ()=>env.window?.removeEventListener('beforeunload',guard)
  },[settingsState.dirty,env.window])

  useEffect(()=>{
    const win=env.window,scroll=win?.document.scrollingElement
    if(!scroll)return
    const remember=()=>{pageScrolled.current=scroll.scrollTop!==0}
    remember()
    win.addEventListener('scroll',remember,{passive:true})
    return ()=>win.removeEventListener('scroll',remember)
  },[env.window])

  const previousSection=useRef(section)
  useLayoutEffect(()=>{
    if(previousSection.current===section)return
    previousSection.current=section
    if(!pageScrolled.current)return
    env.window?.scrollTo(0,0)
    pageScrolled.current=false
  },[section,env.window])

  const select = useCallback((name: string, immediate=false) => {
    const next = (SECTIONS as readonly string[]).includes(name) ? name : DEFAULT_SECTION
    if(!showSection(next,immediate))return
    uiLog("page", "section", "ok", undefined, { which: next })
    try {
      const target = targetUrlForSection(env.location, next)
      try {
        env.window?.history?.replaceState?.(null, "", target)
      } catch {
        env.window?.history?.replaceState?.(null, "", `#${next}`)
      }
    } catch {
      /* the URL is a convenience only */
    }
    // env is stable for the page lifetime
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [showSection])
  useEffect(() => {
    const onHash = () => { showSection(sectionFromLocation(env.location)) }
    env.window?.addEventListener?.("hashchange", onHash)
    return () => env.window?.removeEventListener?.("hashchange", onHash)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const focusSearch = () => env.window?.document?.getElementById("globalSearch")?.focus()
  // Escape clears a query; Enter with a query opens the results from a settings section. Typing alone never navigates (drafts stay in view).
  const searchKey = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.defaultPrevented || event.nativeEvent.isComposing || event.keyCode === 229) return
    if (event.key === "Escape" && searchQuery) {
      event.preventDefault()
      downloads?.setFilters({ q: "" })
    } else if (event.key === "Enter" && searchQuery.trim() && section !== "history" && section !== "downloads") {
      event.preventDefault()
      select("downloads")
    }
  }

  const guide = useStore(onboarding ? onboarding.store : NO_GUIDE) as { open: boolean; ready: boolean }
  // Keep Downloads unselected while the install welcome is open so hidden failures are never acknowledged early.
  useEffect(() => {
    if (guide.open) select("history", true)
  }, [guide.open, select])
  // Its panel is focused once the main interface is shown again on the chosen section.
  const welcome = guide.open || (welcomeFromLocation(env.location) && !guide.ready)
  useEffect(() => {
    if (!closedTarget || welcome || section !== closedTarget) return
    env.window?.document?.querySelector('[role="tabpanel"][data-state="active"]')?.focus()
    setClosedTarget(null)
    // env is stable for the page lifetime
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [closedTarget, welcome, section])
  const [whatsNewOpen, setWhatsNewOpen] = useState(false)
  const [whatsNewReady, setWhatsNewReady] = useState(false)
  const [whatsNewSaving, setWhatsNewSaving] = useState(false)
  const [whatsNewError, setWhatsNewError] = useState(false)
  const whatsNewHandled = useRef(false), welcomeShown = useRef(false), whatsNewShown = useRef(false), whatsNewOrigin = useRef<HTMLElement | null>(null)
  if (guide.open) welcomeShown.current = true
  if (whatsNewOpen) whatsNewShown.current = true
  const release = CHANGELOG[0]
  const [openedForTask] = useState(() => {
    const query = new URLSearchParams(env.location?.search)
    return Boolean(query.get('op') || query.get('draft') || (query.get('previewJob') && query.get('previewOp')))
  })
  const openWhatsNew = () => {
    whatsNewOrigin.current = env.window.document.activeElement
    setWhatsNewError(false)
    setWhatsNewOpen(true)
  }
  useEffect(() => {
    if (!guide.ready || welcome || welcomeShown.current || whatsNewHandled.current) return
    if (openedForTask) { setWhatsNewReady(true); return }
    let cancelled = false
    void (async () => {
      let seen = ''
      try { seen = (await env.chrome.storage.local.get({ whatsNewSeenVersion: '' })).whatsNewSeenVersion } catch { /* An unreadable marker is not proof that the release was seen. */ }
      if (!cancelled) {
        setWhatsNewReady(true)
        if (!whatsNewHandled.current && seen !== release.version) setWhatsNewOpen(true)
      }
    })()
    return () => { cancelled = true }
  }, [guide.ready, welcome, openedForTask, env.chrome, release.version])
  const closeWhatsNew = async (allReleases = false) => {
    if (whatsNewSaving) return
    setWhatsNewSaving(true)
    setWhatsNewError(false)
    try {
      await env.chrome.storage.local.set({ whatsNewSeenVersion: release.version })
      whatsNewHandled.current = true
      setWhatsNewOpen(false)
      if (allReleases) select('updates')
    } catch { setWhatsNewError(true) }
    finally { setWhatsNewSaving(false) }
  }
  const prepareWelcomeTarget = useCallback((target: WelcomeTarget) => {
    select(target, true)
  }, [select])
  const closeWelcome = (target: WelcomeTarget = "history") => {
    // The welcome's successful dismissal already introduced this version; do not flash a second dialog after it.
    select(target, true)
    whatsNewHandled.current = true
    setWhatsNewOpen(false)
    setWhatsNewReady(true)
    void env.chrome.storage.local.set({ whatsNewSeenVersion: release.version }).catch(() => {})
    setClosedTarget(target)
  }

  // A cold hash, a restored or programmatic selection and the wide-to-narrow switch leave the selected tab off the end of the narrow row (focus alone scrolls it).
  // Only the row itself moves, sideways: the page's scrollY and the focus stay where they are.
  useLayoutEffect(() => {
    const list = nav.current?.querySelector<HTMLElement>('[data-slot="app-nav"]')
    const tab = list?.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]')
    if (!list || !tab || wide) return
    const reveal = () => {
      if (list.scrollWidth <= list.clientWidth) return
      const row = list.getBoundingClientRect(), box = tab.getBoundingClientRect(), edge = 24
      const shift = box.left < row.left + edge ? box.left - row.left - edge : box.right > row.right - edge ? box.right - row.right + edge : 0
      if (shift) list.scrollLeft += shift
    }
    reveal()
    const Observer = list.ownerDocument.defaultView?.ResizeObserver
    const observer = Observer ? new Observer(reveal) : null
    observer?.observe(list)
    // A preceding tab can widen after its download count or translated label loads.
    list.querySelectorAll('[role="tab"]').forEach(button => observer?.observe(button))
    return () => observer?.disconnect()
  }, [section, wide, welcome])

  // Only the active Saving/Embed panel renders Save below its fields (one button and live region).
  const manageStorage=useCallback(()=>select('storage'),[select])
  const save = (name: string) => (section === name ? <SaveAction settings={settings} /> : null)
  // The shell of every section exists; its content is mounted on the first visit and then only hidden, so drafts, filters and
  // controllers survive switching. Building the element below does not mount it: only a rendered child does.
  const workspaceTabs=<Segmented role="group" aria-label={t('nav.savingStorage')} data-slot="settings-workspace-tabs" className="flex flex-wrap gap-1 rounded-full border border-(--line-hairline) bg-muted p-1 shadow-[inset_0_1px_2px_rgb(0_0_0/0.16)]">{['saving','storage'].map(name=><Button key={name} type="button" variant="ghost" size="sm" data-slot="settings-view-choice" data-section={name} aria-pressed={section===name} onClick={()=>select(name)}>{t('tab.'+name)}</Button>)}</Segmented>
  const panel = (name: string, children: ReactNode) => (
    <TabsContent value={name} aria-label={t("tab."+name)} aria-labelledby={undefined} forceMount hidden={section !== name} className="data-[state=inactive]:hidden" tabIndex={-1}>
      {visited.has(name) || section === name ? children : null}
    </TabsContent>
  )

  return (
    <ActionNotifications><TooltipProvider>
      <div className="relative isolate flex min-h-screen flex-col" data-popup="full">
        {!welcome ? <AmbientRibbon/> : null}
        {/* One glass command surface: mark, name and purpose, shared search and appearance. */}
        <header ref={header} className="z-30 md:sticky md:top-0" data-slot="app-header">
          <div className="mx-auto w-full max-w-[1560px] px-4 sm:px-6">
          <div className={welcome
            ? "flex flex-wrap items-center justify-between gap-x-3 gap-y-2 py-3"
            : "flex flex-wrap items-center gap-x-3 gap-y-2 py-3 md:grid md:grid-cols-[minmax(0,1fr)_auto] xl:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)]"
          }>
            <div className="flex min-w-0 flex-1 items-center gap-3 md:col-start-1 md:row-start-1">
            <BrandMark className="size-9" />
            <div className="min-w-0 flex-1">
              <h1 className="flex items-center gap-2 text-[17px] leading-[22px] font-semibold tracking-[-0.01em]">MediaLatch<button type="button" data-slot="about-trigger" disabled={welcome} aria-label={t('about.openVersion',{version:env.chrome.runtime.getManifest?.().version || ''})} aria-current={section==='about'?'page':undefined} onClick={()=>select('about')} className="min-h-6 cursor-pointer rounded-full border border-sub-edge px-2 text-[11px] leading-4 font-medium text-muted-foreground tabular-nums hover:bg-accent hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring">v{env.chrome.runtime.getManifest?.().version || ''}</button></h1>
              <p className="truncate text-xs text-muted-foreground">{t("app.subtitle")}</p>
            </div>
            </div>
            {/* Equal outer columns center search while reserving space for localized controls; hidden during onboarding. */}
            {!welcome ? (
              <div data-slot="global-search" className="relative order-3 w-full min-w-0 justify-self-center md:order-none md:col-span-2 md:row-start-2 md:max-w-2xl xl:col-span-1 xl:col-start-2 xl:row-start-1 xl:w-[calc(100vw-64rem)] xl:min-w-64 xl:max-w-md">
                <label htmlFor="globalSearch" className="sr-only">{t('overview.search')}</label><Search aria-hidden="true" className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"/>
                <Input id="globalSearch" type="search" maxLength={200} value={searchQuery} placeholder={t('overview.search')} className={searchQuery?"h-9 rounded-full pl-9 pr-9 text-xs":"h-9 rounded-full pl-9 pr-3 text-xs"} onChange={e=>downloads?.setFilters({q:e.target.value})} onKeyDown={searchKey}/>
                {searchQuery && <Button type="button" variant="ghost" size="icon-xs" data-slot="global-search-clear" className="absolute top-1.5 right-1.5 size-6 rounded-full" aria-label={t('queue.clearSearch')} title={t('queue.clearSearch')} onClick={()=>{downloads?.setFilters({q:''});focusSearch()}}><X/></Button>}
              </div>
            ) : null}
            <div data-slot="header-controls" className={welcome
              ? "flex flex-wrap items-start justify-end gap-x-3 gap-y-2 max-sm:grid max-sm:w-full max-sm:grid-cols-2"
              : "flex flex-wrap items-start justify-end gap-x-3 gap-y-2 max-sm:grid max-sm:w-full max-sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] md:col-start-2 md:row-start-1 md:justify-self-end xl:col-start-3"
            }>
              {theme ? <ThemeSelect theme={theme} /> : null}
              <LanguageSelect />
              {!welcome ? <Button type="button" variant="outline" size="icon-sm" data-slot="about-header-trigger" data-tab="about" data-section="about" disabled={welcome} aria-label={t('tab.about')} title={t('tab.about')} aria-current={section==='about'?'page':undefined} onClick={()=>select('about')} className="cursor-pointer rounded-full"><Info aria-hidden="true"/></Button> : null}
            </div>
          </div>
          </div>
        </header>

        <div className="mx-auto flex w-full max-w-[1560px] flex-1 flex-col px-4 py-5 sm:px-6 md:py-7">
          {onboarding ? (
            <WelcomeScreen
              onboarding={onboarding}
              theme={theme}
              version={env.chrome.runtime.getManifest?.().version || ""}
              onPrepareTarget={prepareWelcomeTarget}
              onClosed={closeWelcome}
            />
          ) : null}
          {welcome && !guide.ready ? <p role="status" className="text-sm text-muted-foreground" data-slot="welcome-loading">{t("onboarding.loading")}</p> : null}

          <div hidden={welcome} className="flex flex-1 flex-col" data-slot="main">
            <Tabs value={section} onValueChange={name=>select(name,nav.current?.querySelector('[role="tablist"]')?.getAttribute('data-navigation-input')==='keyboard')} activationMode={section==='about'?'manual':'automatic'} orientation={wide ? "vertical" : "horizontal"} className="flex-1 gap-5 md:gap-8">
              {/* Productive navigation: a left column of sections on wide pages, a scrolling row on narrow ones (the same tabs). */}
              <aside ref={nav} className="flex min-w-0 flex-col gap-3 md:w-[232px] md:shrink-0 md:self-start" data-slot="app-sidebar">
              <TabsList active={section} aria-label={t("app.sections")} data-slot="app-nav" className="ml-sub rounded-2xl p-2">
                {[['workspace',['history','downloads','posting']],['preferences',['saving','embed','notifications']],['system',['updates','debug']]].map(([group,names])=><span key={group as string} className="contents"><span data-slot="nav-group-label" aria-hidden="true">{t('nav.'+group)}</span>{(names as string[]).map((entry) => {
                  const name=entry==='saving'&&section==='storage'?'storage':entry
                  const Icon = TAB_ICONS[name]
                  return (
                    <TabsTrigger
                      key={entry}
                      value={name}
                      data-section={name}
                      data-nav-entry={entry}
                      onClick={entry==='saving'&&section==='storage'?()=>select('saving'):undefined}
                      onKeyDown={entry==='saving'&&section==='storage'?event=>{
                        if(event.key==='Enter'||event.key===' '){event.preventDefault();select('saving')}
                      }:undefined}
                      className={entry==='saving'?"group-data-[orientation=vertical]/tabs:leading-[18px] group-data-[orientation=vertical]/tabs:whitespace-normal":undefined}
                      onFocus={(event) => {if(event.currentTarget.matches(':focus-visible'))event.currentTarget.scrollIntoView?.({block:'nearest',inline:'nearest'})}}
                    >
                      <Icon aria-hidden="true" data-slot="tab-icon" />
                      {t(entry==='saving'?'nav.savingStorage':name==='history'?'overview.nav':`tab.${name}`)}
                      {name==='downloads' && queueCount>0?<span data-slot="downloads-count" className="ml-auto rounded-full border border-sub-edge bg-background/40 px-2 text-[11px] leading-4 font-semibold text-foreground tabular-nums">{queueCount}</span>:null}
                      {settingsState.dirtySections?.includes(entry)?<span data-slot="dirty-indicator" className="ml-auto size-2 shrink-0 rounded-full bg-ring shadow-[0_0_0_3px_color-mix(in_srgb,var(--ring)_22%,transparent)]"><span className="sr-only">{t("settings.dirtySection")}</span></span>:null}
                    </TabsTrigger>
                  )
                })}</span>)}
              </TabsList>
              <div className="ml-surface min-w-0" data-slot="sidebar-summary">
                <div ref={setVolumeHost} className="hidden md:block" data-slot="sidebar-volume"/>
                <CloudCapacity cloud={cloud} active={!welcome} />
              </div>
              </aside>

              <div ref={canvas} data-slot="section-canvas" className="flex min-w-0 flex-1 flex-col gap-6">
                {panel("history", <StatisticsPanel controller={statistics} settings={settings} downloads={downloads} preferences={preferences} volumeHost={volumeHost} wide={wide} section={section} visible={section==='history' && !welcome} supportActive={guide.ready && whatsNewReady && !welcome && !whatsNewOpen && !preview} supportAllowed={!settingsState.dirty && !welcomeShown.current && !whatsNewShown.current} onNavigate={select} />)}
                {panel(
                  "downloads",
                  <div data-slot="recent">
                    {downloads?<DownloadsPanel controller={downloads} full focusId={focusId} visible={section === "downloads" && !welcome} />:null}
                  </div>,
                )}
                {panel("posting", <PersistentPosting active={section==='posting'} onManage={manageStorage} />)}
                {panel("storage", <StoragePanel active={section==='storage'} headerActions={section==='storage'?workspaceTabs:null} queue={storageQueue} cloud={cloud} onNavigate={select} settings={settings} preferences={preferences}>
                  {statistics?<LocalData controller={statistics} active={section==='storage' && !welcome} onRestored={()=>{void downloads?.load()}}><SettingsTransfer settings={settings}/></LocalData>:null}
                </StoragePanel>)}
                {panel("saving", <PersistentSaving headerActions={section==='saving'?workspaceTabs:null} settings={settings} save={save("saving")} cloud={cloud} onManageStorage={manageStorage} />)}
                {panel("notifications", <NotificationsPanel settings={settings} motion={theme?.motion} />)}
                {panel("embed", <EmbedPanel settings={settings} save={save("embed")} />)}
                {panel("updates", <UpdatesPanel active={section === "updates"} onWhatsNew={openWhatsNew} />)}
                {panel("debug", <DebugPanel />)}
                {panel("about", <AboutPanel onNavigate={select} onWhatsNew={openWhatsNew} />)}
              </div>
            </Tabs>
          </div>
        </div>
      </div>
      <WhatsNewDialog open={whatsNewOpen && !welcome} entry={release} saving={whatsNewSaving} error={whatsNewError} onClose={() => void closeWhatsNew()} onAllReleases={() => void closeWhatsNew(true)} returnFocus={() => whatsNewOrigin.current?.isConnected && !whatsNewOrigin.current.closest('[hidden]') ? whatsNewOrigin.current : env.window.document.querySelector('[role="tabpanel"][data-state="active"]')} />
      {preview?<ImagePreview {...preview} filename="" onClose={()=>{setPreview(null);try{const url=new URL(env.location.href);url.searchParams.delete("previewJob");url.searchParams.delete("previewOp");env.window.history.replaceState(null,"",url.href)}catch{ /* Deep-link cleanup only. */ }}}/>:null}
    </TooltipProvider></ActionNotifications>
  )
}
