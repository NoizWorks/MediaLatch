import { useEffect, useId, useState, type ReactNode } from "react"
import { ArrowRight, Folder, FolderCog } from "lucide-react"

import { Alert, AlertDescription } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { BrandMark } from "@/components/app/brand"
import { StorageMark } from "@/components/app/storage-mark"
import { WelcomeDockPreview, WelcomePostSearchPreview, WelcomeRoutesPreview } from "@/components/app/welcome-previews"
import { createOnboarding } from "@/core/onboarding.js"
import { I18n } from "@/core/i18n.js"
import { THEMES, type createTheme } from "@/core/theme.js"
import { useI18n } from "@/hooks/use-i18n"
import { useStore } from "@/hooks/use-store"
import { getEnv } from "@/lib/env"

/* eslint-disable @typescript-eslint/no-explicit-any */
export type OnboardingController = ReturnType<typeof createOnboarding>
export type ThemeController = ReturnType<typeof createTheme>
export type WelcomeTarget = "history" | "saving"

const NO_THEME_STATE = { theme: "obsidian" as const, ready: false, saving: false, error: "" }
const NO_THEME = { getState: () => NO_THEME_STATE, subscribe: () => () => {} }

const THEME_DOTS: Record<(typeof THEMES)[number], { fill: string; ring?: string }> = {
  obsidian: { fill: "#e8324e" },
  sakura: { fill: "#e89cb7" },
  dark: { fill: "#71717a" },
  light: { fill: "#f8fafc", ring: "#6d28d9" },
}

const CLOUD_DESTINATIONS = [
  { id: "google_drive", label: "Google Drive" },
  { id: "yandex_disk", label: "Yandex Disk" },
  { id: "mega", label: "MEGA" },
  { id: "telegram", label: "Telegram" },
] as const

/** One guide controller per page (like the theme): it reads the dismissed marker once and never writes it on load. */
export function useOnboarding() {
  const [controller, setController] = useState<OnboardingController | null>(null)
  useEffect(() => {
    const env = getEnv()
    const onboarding = createOnboarding({ chrome: env.chrome, location: env.location })
    setController(onboarding)
    return () => onboarding.dispose()
  }, [])
  return controller
}

const GUIDE_ID = "onboarding"
const GUIDE_TITLE_ID = "onboardingTitle"

/**
 * The install welcome: shown instead of the main interface (the page hides its tabs, panels and Save bar meanwhile).
 * Single balanced screen with live theme selection, storage orientation, 3 feature previews, and two clear actions.
 * `onClosed(target)` runs only after the marker was written.
 */
export function WelcomeScreen({
  onboarding,
  theme,
  version,
  onPrepareTarget,
  onClosed,
}: {
  onboarding: OnboardingController
  theme?: ThemeController | null
  version?: string
  onPrepareTarget?: (target: WelcomeTarget) => void
  onClosed: (target: WelcomeTarget) => void
}) {
  const s: any = useStore(onboarding.store)
  const themeState = useStore(theme ? theme.store : NO_THEME)
  const { t, msg } = useI18n()
  const themeHeadingId = useId()
  if (!s.open) return null

  const activeTheme = themeState.theme as (typeof THEMES)[number]
  const resolvedVersion = version ?? (getEnv().chrome.runtime.getManifest?.().version || "")

  const finish = async (target: WelcomeTarget) => {
    onPrepareTarget?.(target)
    if (await onboarding.dismiss()) onClosed(target)
  }

  return (
    <section
      id={GUIDE_ID}
      aria-labelledby={GUIDE_TITLE_ID}
      data-slot="onboarding"
      className="ml-welcome-stage flex flex-1 items-center justify-center py-2 sm:py-6"
    >
      <div
        data-slot="welcome-card"
        className="ml-surface ml-welcome-card grid w-full max-w-[912px] overflow-hidden md:grid-cols-[minmax(0,1.03fr)_minmax(0,0.97fr)]"
      >
        <div data-slot="welcome-setup" className="flex min-w-0 flex-col gap-5 p-5 sm:p-7">
          <div className="space-y-3">
            <div className="flex flex-wrap items-center gap-3">
              <BrandMark className="size-11" />
              <div className="flex min-w-0 flex-wrap items-center gap-2">
                <span className="text-sm font-semibold tracking-[-0.01em] text-foreground">MediaLatch</span>
                {resolvedVersion ? (
                  <span
                    data-slot="welcome-version"
                    className="ml-welcome-version inline-flex items-center rounded-full px-2 py-0.5 text-[11px] leading-4 font-medium text-muted-foreground tabular-nums"
                  >
                    v{resolvedVersion}
                  </span>
                ) : null}
              </div>
            </div>
            <div className="space-y-1.5">
              <h2 id={GUIDE_TITLE_ID} className="text-[24px] leading-[30px] font-semibold tracking-[-0.02em] text-balance text-foreground">
                {t("onboarding.title")}
              </h2>
              <p className="text-[13.5px] leading-5 text-pretty text-muted-foreground">
                {t("onboarding.intro")}
              </p>
            </div>
          </div>

          {theme ? (
            <div className="space-y-2" data-slot="welcome-theme-picker">
              <div className="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-0.5">
                <span id={themeHeadingId} className="text-xs font-semibold text-foreground/90">
                  {t("onboarding.themeHeading")}
                </span>
                <span className="text-[11.5px] leading-4 text-muted-foreground">
                  {t(`theme.description.${activeTheme}`)}
                </span>
              </div>
              <div
                role="group"
                aria-labelledby={themeHeadingId}
                data-slot="welcome-themes"
                className="grid grid-cols-2 gap-1.5 sm:flex sm:flex-wrap"
              >
                {THEMES.map((value) => {
                  const selected = activeTheme === value
                  const dot = THEME_DOTS[value]
                  return (
                    <button
                      key={value}
                      type="button"
                      data-slot="welcome-theme-option"
                      data-theme-choice={value}
                      aria-pressed={selected}
                      disabled={!themeState.ready || themeState.saving}
                      onClick={() => { void theme.setTheme(value) }}
                      className={`ml-welcome-theme-btn inline-flex min-h-9 min-w-0 items-center justify-center gap-2 rounded-full border px-3 py-1.5 text-[12.5px] leading-4 sm:flex-auto ${selected ? "ml-selected font-semibold text-foreground" : "border-sub-edge bg-(--sub-to) font-medium text-muted-foreground hover:text-foreground"}`}
                    >
                      <span
                        aria-hidden="true"
                        className="ml-welcome-theme-dot size-2.5 shrink-0 rounded-full"
                        style={dot.ring
                          ? { backgroundColor: dot.fill, boxShadow: `inset 0 0 0 2px ${dot.ring}` }
                          : { backgroundColor: dot.fill }}
                      />
                      <span className="truncate">{t(`theme.${value}`)}</span>
                    </button>
                  )
                })}
              </div>
              {themeState.error ? (
                <p role="status" className="text-xs text-danger">{msg(themeState.error)}</p>
              ) : null}
            </div>
          ) : null}

          <div data-slot="welcome-destination" className="ml-recess space-y-2.5 p-3.5">
            <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
              <span className="text-[11px] font-semibold tracking-[0.04em] text-muted-foreground uppercase">
                {t("onboarding.destinationLabel")}
              </span>
            </div>
            <p className="flex items-center gap-2 text-[12.5px] leading-[18px] font-medium text-foreground">
              <Folder aria-hidden="true" className="size-3.5 shrink-0 text-ring" />
              <span className="min-w-0 break-words">
                {t("onboarding.destinationDefault", { folder: "SavedImages" })}
              </span>
            </p>
            <ul
              aria-label={t("onboarding.cloudsLabel")}
              data-slot="welcome-clouds"
              className="flex flex-wrap gap-1.5"
            >
              {CLOUD_DESTINATIONS.map((item) => (
                <li
                  key={item.id}
                  className="ml-welcome-chip inline-flex items-center gap-1.5 rounded-full px-2 py-1 text-[11.5px] leading-4 font-medium text-foreground/85 [&_[data-slot=storage-mark]]:size-3.5"
                >
                  <StorageMark provider={item.id} />
                  <span>{item.label}</span>
                </li>
              ))}
            </ul>
          </div>

          {s.error ? (
            <Alert variant="destructive" data-slot="onboarding-error">
              <AlertDescription>{msg(s.error)}</AlertDescription>
            </Alert>
          ) : null}

          <div data-slot="welcome-actions" className="mt-auto flex flex-col gap-2 pt-1">
            <Button
              type="button"
              size="lg"
              data-slot="welcome-open"
              className="w-full justify-center"
              disabled={s.saving}
              onClick={() => void finish("history")}
            >
              {t("onboarding.continue")}
              <ArrowRight aria-hidden="true" />
            </Button>
            <Button
              type="button"
              variant="outline"
              data-slot="welcome-configure"
              className="w-full justify-center"
              disabled={s.saving}
              onClick={() => void finish("saving")}
            >
              <FolderCog aria-hidden="true" className="text-muted-foreground" />
              {t("onboarding.configure")}
            </Button>
          </div>
        </div>

        <div
          data-slot="welcome-capabilities"
          className="ml-welcome-pane flex min-w-0 flex-col gap-3 border-t border-sub-edge/80 p-5 sm:p-7 md:border-t-0 md:border-l"
        >
          <p className="text-[11px] font-semibold tracking-[0.06em] text-muted-foreground uppercase">
            {t("onboarding.steps")}
          </p>
          <ol aria-label={t("onboarding.steps")} className="flex flex-1 flex-col justify-between gap-2.5">
            <CapabilityCard
              n={1}
              title={t("onboarding.step1.title")}
              text={t("onboarding.step1.text", { title: I18n.MENU_TITLE })}
              preview={<WelcomeDockPreview />}
            />
            <CapabilityCard
              n={2}
              title={t("onboarding.step2.title")}
              text={t("onboarding.step2.text")}
              preview={<WelcomeRoutesPreview />}
            />
            <CapabilityCard
              n={3}
              title={t("onboarding.step3.title")}
              text={t("onboarding.step3.text")}
              preview={<WelcomePostSearchPreview />}
            />
          </ol>
        </div>
      </div>
    </section>
  )
}

function CapabilityCard({
  n,
  title,
  text,
  preview,
}: {
  n: number
  title: string
  text: string
  preview: ReactNode
}) {
  return (
    <li
      data-step={n}
      data-slot="welcome-feature"
      className="ml-welcome-feature ml-sub flex flex-col gap-2.5 rounded-xl p-3.5"
    >
      {preview}
      <div className="min-w-0 space-y-0.5">
        <h3 className="text-[13.5px] leading-[18px] font-semibold text-foreground">{title}</h3>
        <p className="text-[12.5px] leading-[17px] text-pretty text-muted-foreground">{text}</p>
      </div>
    </li>
  )
}
