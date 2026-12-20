import { useId } from "react"
import { Label } from "@/components/ui/label"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { createTheme, THEMES } from "@/core/theme.js"
import { useI18n } from "@/hooks/use-i18n"
import { useStore } from "@/hooks/use-store"

const appearance = {
  obsidian: ["#13141b", "#e8324e"],
  sakura: ["#e9bacb", "#bae9bf", "#f8edf2"],
  dark: ["#18181b", "#d4d4d8"],
  light: ["#f4f4f6", "#6d28d9"],
} as const

function ThemeIcon({value}:{value:keyof typeof appearance}) {
  return <span data-slot="theme-swatch" aria-hidden="true" className="ml-theme-symbol" style={{backgroundColor:value==='sakura'?"#261c22":appearance[value][0]}}>
    <svg viewBox="0 0 20 20" className="size-4" focusable="false">
      {value==='obsidian'?<><path d="m10 2 6 8-6 8-6-8Z" fill="#e8324e"/><path d="m10 2 6 8H4Z" fill="#fda4af" fillOpacity=".65"/></>:null}
      {value==='sakura'?<><g fill="#bae9bf"><path d="M4 15Q1 11 1 9q4 0 6 4Z"/><path d="M16 15q3-4 3-6-4 0-6 4Z"/></g><g fill="#e9bacb"><circle cx="10" cy="5.3" r="3.2"/><circle cx="14.6" cy="8.8" r="3.2"/><circle cx="12.8" cy="14.1" r="3.2"/><circle cx="7.2" cy="14.1" r="3.2"/><circle cx="5.4" cy="8.8" r="3.2"/></g><circle cx="10" cy="10" r="2" fill="#f8edf2"/></>:null}
      {value==='dark'?<path d="M13 2.8a7.5 7.5 0 1 0 4.2 10.8A7 7 0 0 1 13 2.8Z" fill="#d4d4d8"/>:null}
      {value==='light'?<g stroke="#b45309" strokeWidth="1.5" strokeLinecap="round"><circle cx="10" cy="10" r="3.3" fill="#d97706"/><path d="M10 2v2m0 12v2M2 10h2m12 0h2M4.3 4.3l1.4 1.4m8.6 8.6 1.4 1.4m0-11.4-1.4 1.4m-8.6 8.6-1.4 1.4"/></g>:null}
    </svg>
  </span>
}

export function ThemeSelect({ theme }: { theme: ReturnType<typeof createTheme> }) {
  const s = useStore(theme.store)
  const { t, msg } = useI18n()
  const optionId = useId()
  return (
    <div className="flex min-w-0 flex-col items-end gap-1 max-sm:items-stretch" data-slot="theme">
      <div className="flex min-w-0 items-center gap-2" title={t("theme.label")}>
        <Label htmlFor="themeSelect" className="pointer-events-none sr-only">{t("theme.label")}</Label>
        <Select value={s.theme} disabled={!s.ready || s.saving} onValueChange={v => { void theme.setTheme(v) }}>
          <SelectTrigger id="themeSelect" size="sm" className="w-36 gap-1.5 max-sm:w-auto max-sm:min-w-0 max-sm:flex-1">
            <ThemeIcon value={s.theme}/>
            <SelectValue>{t(`theme.${s.theme}`)}</SelectValue>
          </SelectTrigger>
          <SelectContent position="popper" side="bottom" align="end" sideOffset={8} scrollButtons={false} className="ml-preference-menu w-58" data-preference-menu="theme">
            {THEMES.map(value => <SelectItem key={value} value={value} textValue={t(`theme.${value}`)} aria-label={t(`theme.${value}`)} aria-labelledby={`${optionId}-${value}`} aria-describedby={`${optionId}-${value}-description`}>
              <ThemeIcon value={value}/>
              <span className="min-w-0 flex-1" data-slot="theme-label"><span id={`${optionId}-${value}`} className="block">{t(`theme.${value}`)}</span><span id={`${optionId}-${value}-description`} className="block text-[11px] font-normal leading-4 text-muted-foreground">{t(`theme.description.${value}`)}</span></span>
              <span data-slot="theme-palette" aria-hidden="true">{appearance[value].map(color=><span key={color} style={{backgroundColor:color}}/>)}</span>
            </SelectItem>)}
          </SelectContent>
        </Select>
      </div>
      {s.error ? <p role="status" className="text-xs text-danger">{msg(s.error)}</p> : null}
    </div>
  )
}
