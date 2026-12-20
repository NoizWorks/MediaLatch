import { ArrowRight, Cloud, DatabaseSearch, Fingerprint, Images, Monitor, ScanSearch, Send } from "lucide-react"

import { SiteMark } from "@/components/app/site-mark"
import { StorageMark } from "@/components/app/storage-mark"
import { useI18n } from "@/hooks/use-i18n"

/** Lightweight CSS/SVG/Lucide mini-previews for the Welcome capability cards.
 *  Strictly decorative (aria-hidden), zero raster images, zero nested 3rd-level borders, 100% theme CSS variables. */

export function WelcomeDockPreview() {
  const { t } = useI18n()
  return (
    <div aria-hidden="true" data-slot="welcome-preview-dock" className="ml-welcome-preview flex flex-wrap items-center justify-between gap-2">
      <div className="flex items-center gap-2">
        <div className="ml-welcome-thumb flex h-10 w-13 shrink-0 items-center justify-center rounded-md">
          <svg viewBox="0 0 36 24" className="h-5 w-8 text-muted-foreground/75" focusable="false">
            <rect x="2" y="3" width="32" height="18" rx="3.5" fill="none" stroke="currentColor" strokeOpacity="0.45" strokeWidth="1.4" />
            <circle cx="11.5" cy="9.5" r="2.1" fill="currentColor" fillOpacity="0.65" />
            <path d="M5.5 18.2 13 11.8l5 4.4 3.4-2.8 5.8 4.8" fill="none" stroke="currentColor" strokeOpacity="0.7" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </div>
        <div className="ml-welcome-dock grid grid-cols-2 gap-1 rounded-lg p-1">
          <span className="ml-welcome-dock-key font-mono text-[9.5px] font-semibold tracking-tight text-foreground tabular-nums">MP4</span>
          <span className="ml-welcome-dock-key font-mono text-[9.5px] font-semibold tracking-tight text-(--loop-text) tabular-nums">GIF</span>
          <span className="ml-welcome-dock-key text-foreground/85"><Cloud className="size-2.5" /></span>
          <span className="ml-welcome-dock-key ml-welcome-dock-post text-ring"><Send className="size-2.5" /></span>
        </div>
      </div>
      <span className="ml-welcome-kbd truncate text-[10.5px] leading-4 font-medium text-muted-foreground">
        {t("onboarding.step1.hint")}
      </span>
    </div>
  )
}

export function WelcomeRoutesPreview() {
  const { t } = useI18n()
  return (
    <div aria-hidden="true" data-slot="welcome-preview-routes" className="ml-welcome-preview flex flex-wrap items-center justify-between gap-2">
      <div className="flex min-w-0 items-center gap-1.5">
        <span className="ml-welcome-pill inline-flex items-center gap-1 text-[10.5px] leading-4 font-medium text-foreground">
          <Monitor className="size-3 shrink-0 text-ring" />
          <span className="truncate">{t("cloud.name.local")}</span>
        </span>
        <ArrowRight className="size-3 shrink-0 text-muted-foreground/60" />
        <span className="ml-welcome-pill inline-flex items-center gap-1.5 [&_[data-slot=storage-mark]]:size-3.5">
          <StorageMark provider="google_drive" />
          <StorageMark provider="yandex_disk" />
          <StorageMark provider="mega" />
        </span>
      </div>
      <div className="ml-welcome-dock flex min-w-[104px] flex-col gap-1 rounded-lg px-2 py-1.5">
        <div className="flex items-center justify-between gap-1.5">
          <span className="size-1.5 shrink-0 rounded-full bg-ring" />
          <span className="font-mono text-[9.5px] leading-none font-medium text-muted-foreground tabular-nums">
            {t("onboarding.step2.badge")}
          </span>
        </div>
        <div className="flex items-center gap-1">
          <span className="size-1.5 shrink-0 rounded-full bg-success" />
          <span className="ml-bar h-1 flex-1 rounded-full" />
        </div>
        <div className="flex items-center gap-1">
          <span className="size-1.5 shrink-0 rounded-full bg-muted-foreground/45" />
          <span className="ml-track h-1 flex-1 rounded-full" />
        </div>
      </div>
    </div>
  )
}

export function WelcomePostSearchPreview() {
  const { t } = useI18n()
  return (
    <div aria-hidden="true" data-slot="welcome-preview-post" className="ml-welcome-preview flex flex-wrap items-center justify-between gap-2">
      <div className="ml-welcome-dock inline-flex items-center gap-1.5 rounded-lg px-2 py-1.5 [&_[data-slot=storage-mark]]:size-3.5">
        <span className="ml-welcome-dock-post inline-flex size-5 items-center justify-center rounded-md text-ring">
          <Send className="size-3" />
        </span>
        <span className="font-mono text-[10px] leading-none text-foreground/85">@art</span>
        <span className="font-mono text-[10px] leading-none text-muted-foreground">#tags</span>
        <span className="inline-flex items-center gap-1 pl-0.5">
          <StorageMark provider="telegram" />
          <SiteMark site="vk" className="size-3.5 shrink-0" />
        </span>
      </div>
      <div className="ml-welcome-pill inline-flex items-center gap-1.5 text-[10.5px] leading-4 font-medium text-foreground/85">
        <span className="inline-flex items-center gap-1 text-ring">
          <ScanSearch className="size-3" />
          <Images className="size-3" />
          <Fingerprint className="size-3" />
          <DatabaseSearch className="size-3" />
        </span>
        <span className="truncate">{t("onboarding.step3.searchBadge")}</span>
      </div>
    </div>
  )
}
