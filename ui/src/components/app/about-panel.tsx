import type { ReactNode } from "react"
import { ArrowUpRight, ChartColumn, Cloud, CreditCard, FileText, Folder, GitBranch, Globe2, Heart, Info, Link2, Monitor, Package, Scale, Send, ShieldCheck, Tag, Zap } from "lucide-react"
import { Button } from "@/components/ui/button"
import { BrandMark } from "@/components/app/brand"
import {StorageMark} from "@/components/app/storage-mark"
import { SiteMark } from "@/components/app/site-mark"
import { Panel, SectionHeader } from "@/components/app/section"
import { useI18n } from "@/hooks/use-i18n"
import { getEnv } from "@/lib/env"
import { PROJECT_SUPPORT_LINKS } from "@/core/supportReminder.js"

const REPOSITORY_URL = "https://github.com/NoizWorks/MediaLatch"

/** One external or packaged document link: a quiet row inside its panel, opened in a new tab. */
function LinkRow({ href, icon, brand, detail, children }: { href: string; icon: ReactNode; brand?: "bio" | "boosty" | "donationalerts" | "cloudtips"; detail?: ReactNode; children: ReactNode }) {
  return (
    <li>
      <a href={href} target="_blank" rel="noopener noreferrer" data-slot="about-link" data-brand={brand} className="ml-about-link flex h-full min-h-11 min-w-0 items-center gap-2.5 rounded-[10px] border border-sub-edge px-3 py-2 text-sm text-foreground hover:bg-accent/60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring">
        <span data-slot="about-link-icon" className="ml-sub flex size-8 shrink-0 items-center justify-center rounded-lg text-ring [&_svg]:size-4" aria-hidden="true">{icon}</span>
        <span data-slot="about-link-label" className="min-w-0 flex-1 wrap-anywhere"><span className="block font-medium">{children}</span>{detail?<span className="mt-0.5 block text-xs leading-[18px] text-muted-foreground">{detail}</span>:null}</span>
        <ArrowUpRight className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
      </a>
    </li>
  )
}

/**
 * "About": the installed identity (manifest name and version), what the extension does, the project's verified links, the developer and
 * the license and notice entry points. Updates stays the release-check screen.
 */
export function AboutPanel({ onNavigate, onWhatsNew }: { onNavigate: (section: string) => void; onWhatsNew: () => void }) {
  const { t } = useI18n()
  const manifest = getEnv().chrome.runtime.getManifest?.() || {}
  const name = manifest.name || "MediaLatch"
  return (
    <section data-slot="about" className="@container space-y-4">
      <SectionHeader icon={<Info />} title={t("tab.about")} description={t("section.about")} />
      <div className="ml-about-grid grid items-stretch gap-4 @4xl:grid-cols-3">
        <Panel slot="about-product" glow className="ml-about-product min-w-0 divide-y-0 @4xl:col-span-2">
          <header className="ml-about-product-head p-4 sm:p-5">
            <div className="flex min-w-0 items-center gap-3.5">
              <BrandMark className="size-12" />
              <div className="min-w-0 space-y-1">
                <h3 className="flex flex-wrap items-center gap-x-2 gap-y-1 text-lg leading-6 font-semibold">{name}<button type="button" data-slot="about-version" onClick={onWhatsNew} aria-label={t('whatsNew.openVersion', { version: manifest.version || '' })} className="ml-about-version min-h-6 cursor-pointer rounded-full border border-sub-edge px-2 text-xs leading-5 font-medium text-muted-foreground tabular-nums hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring">{t("about.version", { version: manifest.version || "" })}</button></h3>
                <p className="ml-about-purpose text-sm leading-tight text-foreground/80">{t("about.purpose")}</p>
              </div>
            </div>
            <Button type="button" variant="outline" size="sm" data-slot="about-updates" onClick={() => onNavigate("updates")}><Package />{t("about.checkUpdates")}</Button>
          </header>
          <div className="space-y-3 p-4 sm:p-5">
            <h4 className="text-xs font-semibold text-muted-foreground">{t('about.routing')}</h4>
            <ol data-slot="about-routing" className="grid gap-3">
              {([{key:'local',section:'saving',Icon:Monitor},{key:'cloud',section:'storage',Icon:Cloud},{key:'telegram',section:'posting',Icon:Send}] as const).map(({key,section,Icon})=><li key={key} data-route={key} className="min-w-0"><button type="button" data-slot="about-route-card" data-route={key} onClick={()=>onNavigate(section)} className="ml-about-route-card flex h-full w-full flex-col items-start rounded-xl border border-sub-edge bg-(--sub-to) p-3.5 text-left focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring">
                <span className="mb-2.5 flex w-full items-center justify-between gap-2"><span className="ml-about-route-mark flex size-8 items-center justify-center rounded-lg"><Icon aria-hidden="true" className="ml-about-route-icon size-4"/></span><ArrowUpRight aria-hidden="true" className="ml-about-route-arrow size-3.5 text-muted-foreground"/></span>
                <span className="text-sm font-semibold">{t('about.route.'+key)}</span><span className="mt-1 mb-2.5 text-xs leading-[18px] text-muted-foreground">{t('about.route.'+key+'Hint')}</span>
                <span className="ml-about-route-detail mt-auto flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">{key==='cloud'?['google_drive','yandex_disk','mega'].map(provider=><span key={provider} className="inline-flex items-center gap-1 [&_[data-slot=storage-mark]]:size-3.5"><StorageMark provider={provider}/>{provider==='google_drive'?'Drive':provider==='yandex_disk'?t('about.yandex'):'MEGA'}</span>):<><span aria-hidden="true">{key==='local'?<Folder className="size-3.5"/>:<Send className="size-3.5"/>}</span>{t('about.route.'+key+'Detail')}</>}</span>
              </button></li>)}
            </ol>
            <h4 className="pt-1 text-xs font-semibold text-muted-foreground">{t('about.tools')}</h4>
            <ul data-slot="about-tools" className="grid gap-3">
              {([{section:'history',Icon:ChartColumn,title:'overview.title'},{section:'embed',Icon:Link2,title:'tab.embed'}] as const).map(({section,Icon,title}) => <li key={section} className="min-w-0">
                <button type="button" data-slot="about-tool-card" data-route={section} onClick={() => onNavigate(section)} className="ml-about-route-card flex h-full w-full flex-col items-start rounded-xl border border-sub-edge bg-(--sub-to) p-3.5 text-left focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring">
                  <span className="flex w-full min-w-0 items-start gap-2.5">
                    <span className="ml-about-route-mark flex size-8 shrink-0 items-center justify-center rounded-lg"><Icon aria-hidden="true" className="size-4" /></span>
                    <span className="min-w-0 flex-1"><span className="block text-sm leading-5 font-semibold">{t(title)}</span><span className="mt-1 block text-xs leading-[18px] text-muted-foreground">{t('about.tool.' + section + 'Hint')}</span></span>
                    <ArrowUpRight aria-hidden="true" className="ml-about-route-arrow mt-0.5 size-3.5 shrink-0 text-muted-foreground" />
                  </span>
                  <span className="ml-about-route-detail mt-auto flex w-full min-w-0 flex-wrap items-center gap-1.5 pt-3 text-[11px] leading-4 text-muted-foreground tabular-nums">
                    {section === 'history' ? ['kpis','liveQueue','backups'].map(key => <span key={key} className="rounded-md bg-background/40 px-1.5 py-1">{t('about.tool.' + key)}</span>) : <>
                      <span data-slot="about-tool-platforms" className="inline-flex shrink-0 items-center gap-1.5">{['x','instagram','reddit','youtube','tiktok','pixiv','bluesky','twitch'].map(site => <SiteMark key={site} site={site} className="size-4 shrink-0" />)}</span>
                      <span className="rounded-md bg-success/10 px-1.5 py-1 text-success">{t('about.tool.platforms')}</span>
                    </>}
                  </span>
                </button>
              </li>)}
            </ul>
          </div>
        </Panel>
        <Panel slot="about-developer" className="ml-about-developer flex min-w-0 flex-col divide-y-0">
          <section aria-label={t("app.author")} className="grid min-w-0 grid-cols-[56px_minmax(0,1fr)] items-center gap-3 px-4 pt-4 sm:px-5 sm:pt-5">
            <img src="../icons/creator.png" alt="" width={56} height={56} className="size-14 rounded-xl border border-sub-edge object-cover" />
            <div className="min-w-0"><h3 className="text-lg leading-6 font-semibold">fs0x1337</h3><p className="text-xs leading-5 text-muted-foreground">{t("app.creator")}</p></div>
          </section>
          <ul className="grid auto-rows-fr gap-2 p-4 sm:p-5">
            <LinkRow href="https://noiz.bio/fs0x1337" brand="bio" detail={t('app.businessCard')} icon={<Globe2 />}>Bio</LinkRow>
            <LinkRow href={PROJECT_SUPPORT_LINKS.boosty} brand="boosty" detail={t('app.supportAuthor')} icon={<Heart />}>Boosty</LinkRow>
            <LinkRow href={PROJECT_SUPPORT_LINKS.donationalerts} brand="donationalerts" detail={t('app.supportDonationAlerts')} icon={<Zap />}>DonationAlerts</LinkRow>
            <LinkRow href={PROJECT_SUPPORT_LINKS.cloudtips} brand="cloudtips" detail={t('app.supportCloudTips')} icon={<CreditCard />}>CloudTips</LinkRow>
          </ul>
          <p className="mx-4 mt-auto border-t border-sub-edge py-4 text-xs leading-5 text-muted-foreground sm:mx-5">{t('about.developerNote')}</p>
        </Panel>
        <Panel slot="about-privacy" className="ml-about-privacy flex min-w-0 flex-col divide-y-0 @4xl:col-span-2">
          <div className="flex flex-1 flex-col gap-3 p-4 sm:p-5">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-sub-edge pb-3"><h3 className="flex items-center gap-2 text-[15px] leading-5 font-semibold"><ShieldCheck aria-hidden="true" className="size-4 text-ring"/>{t('about.privacy')}</h3><Button asChild variant="outline" size="sm"><a data-slot="about-link" href="https://noizworks.github.io/privacy.html" target="_blank" rel="noopener noreferrer">{t('about.privacyPolicy')}<ArrowUpRight aria-hidden="true"/></a></Button></div>
            <ul data-slot="about-data-flow" className="grid gap-3">
              {([{key:'local',Icon:ShieldCheck,body:'about.localData'},{key:'transfer',Icon:Zap,body:'about.transferData'},{key:'updates',Icon:GitBranch,body:'about.updateData'}] as const).map(({key,Icon,body})=>(
                <li key={key} className="min-w-0 rounded-xl border border-sub-edge bg-(--sub-to) p-4">
                  <h4 className="flex min-w-0 items-center gap-2.5 text-[13px] leading-[18px] font-semibold">
                    <span aria-hidden="true" className="grid size-7 shrink-0 place-items-center rounded-md bg-ring/10 text-ring ring-1 ring-ring/20 ring-inset"><Icon className="size-4"/></span>
                    <span className="min-w-0 wrap-anywhere">{t('about.data.'+key)}</span>
                  </h4>
                  <p className="mt-2 border-t border-sub-edge pt-2 text-xs leading-5 text-muted-foreground">{t(body)}</p>
                </li>
              ))}
            </ul>
            <p data-slot="about-privacy-status" className="mt-auto flex flex-wrap items-center gap-1.5 border-t border-sub-edge pt-3 text-xs leading-[18px] text-muted-foreground">{['localFirst','manifestV3','zeroTelemetry'].map(key => <span key={key} className="rounded-md border border-sub-edge px-2 py-0.5">{t('about.status.' + key)}</span>)}</p>
          </div>
        </Panel>
        <Panel slot="about-legal" className="ml-about-legal flex min-w-0 flex-col divide-y-0">
          <div className="flex flex-1 flex-col gap-4 p-4 sm:p-5">
            <h3 className="text-[15px] leading-5 font-semibold">{t("about.project")} · {t('about.legal')}</h3>
            <ul className="ml-about-project-links grid gap-2">
              <LinkRow href="https://noizworks.github.io/medialatch/" icon={<Globe2/>}>{t('about.website')}</LinkRow>
              <LinkRow href={REPOSITORY_URL} icon={<GitBranch />}>{t("about.repository")}</LinkRow>
              <LinkRow href={`${REPOSITORY_URL}/releases`} icon={<Tag />}>{t("about.releases")}</LinkRow>
              <LinkRow href={`${REPOSITORY_URL}/blob/main/SECURITY.md`} icon={<ShieldCheck />}>{t("about.security")}</LinkRow>
              <LinkRow href="../LICENSE" icon={<Scale />}>{t("about.license")}</LinkRow>
              <LinkRow href="./THIRD_PARTY_NOTICES.txt" icon={<FileText />}>{t("about.notices")}</LinkRow>
            </ul>
            <p data-slot="about-credits" className="mt-auto flex flex-wrap items-center gap-1.5 border-t border-sub-edge pt-3 text-xs leading-[18px] text-muted-foreground">{t("app.credits.label")}{['shadcn/ui','Radix UI','Lucide'].map(label=><span key={label} className="rounded-md border border-sub-edge px-2 py-0.5">{label}</span>)}</p>
          </div>
        </Panel>
      </div>
    </section>
  )
}
