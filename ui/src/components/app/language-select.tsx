import { Label } from "@/components/ui/label"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { I18n } from "@/core/i18n.js"
import { useI18n } from "@/hooks/use-i18n"
import { useStore } from "@/hooks/use-store"

/* eslint-disable @typescript-eslint/no-explicit-any */
// Language names are shown in their own language, so they are found whatever language is active.
const LANGUAGE_NAMES: [string, string, string][] = [
  ["en", "English", "en"],
  ["ru", "Русский", "ru"],
  ["ja", "日本語", "ja"],
  ["zh-CN", "简体中文", "zh-CN"],
  ["ko", "한국어", "ko"],
  ["es", "Español", "es"],
  ["pt-BR", "Português", "pt-BR"],
]

const star = 'M0-2 .5-.6 2-.6 .8.3 1.3 1.8 0 .9-1.3 1.8-.8.3-2-.6-.5-.6Z'

function LanguageFlag({value}:{value:string}) {
  return <svg viewBox="0 0 22 16" className="ml-language-flag size-auto" aria-hidden="true" focusable="false">
    {value==='en'?<><rect width="22" height="16" fill="#1e3a8a"/><path d="M0 0l22 16M22 0 0 16" stroke="#fff" strokeWidth="3.2"/><path d="M0 0l22 16M22 0 0 16" stroke="#c8102e" strokeWidth="1.2"/><path d="M11 0v16M0 8h22" stroke="#fff" strokeWidth="5"/><path d="M11 0v16M0 8h22" stroke="#c8102e" strokeWidth="2.8"/></>:null}
    {value==='ru'?<><rect width="22" height="16" fill="#f4f4f6"/><path d="M0 5.33h22v5.34H0z" fill="#2563eb"/><path d="M0 10.67h22V16H0z" fill="#e11d48"/></>:null}
    {value==='ja'?<><rect width="22" height="16" fill="#f8fafc"/><circle cx="11" cy="8" r="4.2" fill="#e11d48"/></>:null}
    {value==='zh-CN'?<><rect width="22" height="16" fill="#de2910"/><g fill="#ffde00"><path d={star} transform="translate(5 4.8) scale(1.2)"/><path d={star} transform="translate(9 2.6) scale(.48)"/><path d={star} transform="translate(10.6 4.3) scale(.48)"/><path d={star} transform="translate(10.6 6.5) scale(.48)"/><path d={star} transform="translate(8.9 8) scale(.48)"/></g></>:null}
    {value==='ko'?<><rect width="22" height="16" fill="#f8fafc"/><g transform="rotate(32 11 8)"><circle cx="11" cy="8" r="3.9" fill="#0047a0"/><path d="M7.1 8a3.9 3.9 0 0 1 7.8 0 1.95 1.95 0 0 1-3.9 0 1.95 1.95 0 0 0-3.9 0Z" fill="#cd2e3a"/></g><g fill="none" stroke="#18181b" strokeWidth=".62"><path d="M-1.9-1h3.8m-3.8 1h3.8m-3.8 1h3.8" transform="translate(5 3.9) rotate(-54)"/><path d="M-1.9-1h1.5m.8 0h1.5m-3.8 1h3.8m-3.8 1h1.5m.8 0h1.5" transform="translate(17 3.9) rotate(54)"/><path d="M-1.9-1h3.8m-3.8 1h1.5m.8 0h1.5m-3.8 1h3.8" transform="translate(5 12.1) rotate(54)"/><path d="M-1.9-1h1.5m.8 0h1.5m-3.8 1h1.5m.8 0h1.5m-3.8 1h1.5m.8 0h1.5" transform="translate(17 12.1) rotate(-54)"/></g></>:null}
    {value==='es'?<><rect width="22" height="16" fill="#c60b1e"/><path d="M0 4h22v8H0z" fill="#ffc400"/><path d="M6.5 6.9h3v2.5a1.5 1.5 0 0 1-3 0Z" fill="#a81731"/><path d="M6.5 6.1h3v.7h-3Z" fill="#fff2bd"/></>:null}
    {value==='pt-BR'?<><rect width="22" height="16" fill="#009c3b"/><path d="m11 2.1 8.8 5.9-8.8 5.9L2.2 8Z" fill="#ffdf00"/><circle cx="11" cy="8" r="3.3" fill="#002776"/><path d="M8 7.2c2.1-.15 4.4.8 5.8 2.15" fill="none" stroke="#fff" strokeWidth=".8"/></>:null}
    <rect x=".5" y=".5" width="21" height="15" rx="3" fill="none" stroke="#fff" strokeOpacity=".22"/>
  </svg>
}

/**
 * English / Русский. Applies immediately (no "Save settings"): the choice is shown only after it was saved, and a failed
 * read or write is reported instead of pretending success. Unsaved edits of the other settings are not touched.
 */
export function LanguageSelect() {
  const { t, msg, language } = useI18n()
  const s: any = useStore(language!.store)
  const activeName = LANGUAGE_NAMES.find(([value])=>value===s.lang)?.[1] ?? 'English'
  return (
    <div className="flex min-w-0 flex-col items-end max-sm:items-stretch" data-slot="language">
      <div className="flex min-w-0 items-center gap-2" title={t("lang.label")}>
        <Label htmlFor="languageSelect" className="pointer-events-none sr-only">
          {t("lang.label")}
        </Label>
        <Select value={s.lang} disabled={!s.ready || s.saving} onValueChange={(v) => { void language!.setLanguage(v) }}>
          <SelectTrigger id="languageSelect" size="sm" className="w-34 max-sm:w-auto max-sm:min-w-0 max-sm:flex-1">
            <LanguageFlag value={s.lang}/>
            <SelectValue>{activeName}</SelectValue>
          </SelectTrigger>
          <SelectContent position="popper" side="bottom" align="end" sideOffset={8} scrollButtons={false} className="ml-preference-menu w-56" data-preference-menu="language">
            {LANGUAGE_NAMES.filter(([value])=>I18n.LANGS.includes(value)).map(([value, name, tag]) => (
              <SelectItem key={value} value={value} lang={tag} textValue={name} aria-label={name} data-language-code={value.split('-')[0].toUpperCase()}>
                <LanguageFlag value={value}/>
                <span className="min-w-0 flex-1">{name}</span>
                <span data-slot="language-code" aria-hidden="true" className="shrink-0 font-mono text-[11px] text-muted-foreground">{value.split('-')[0].toUpperCase()}</span>
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <p role="status" aria-live="polite" className="min-h-0 text-right text-xs text-danger not-empty:mt-1" data-slot="language-status">
        {s.saving ? <span className="text-muted-foreground">{t("lang.saving")}</span> : msg(s.error)}
      </p>
    </div>
  )
}
