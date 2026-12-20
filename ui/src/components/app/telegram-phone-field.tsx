import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react"
import { Check, ChevronDown, Search } from "lucide-react"
import { getCountries, getCountryCallingCode, isSupportedCountry, parsePhoneNumberFromString, type CountryCode } from "libphonenumber-js/min"
import metadata from "libphonenumber-js/metadata.min.json"

import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { useI18n } from "@/hooks/use-i18n"

const countries = getCountries()
type FlagImages = Partial<Record<CountryCode, string>>

const loadFlags = () => import("country-flag-icons/string/3x2").then(flags => Object.fromEntries(
  countries.map(id => [id, `data:image/svg+xml,${encodeURIComponent(flags[id])}`]),
) as FlagImages)

function CountryFlag({ src }: { src?: string }) {
  return <span aria-hidden="true" className="flex h-3 w-[18px] shrink-0 overflow-hidden rounded-[2px]">
    {src ? <img alt="" width={18} height={12} src={src} className="object-contain" draggable={false} /> : null}
  </span>
}

export function preferredPhoneCountry(lang: string): CountryCode {
  const region = new Intl.Locale(lang).maximize().region
  return region && isSupportedCountry(region) ? region : "US"
}

export function phoneDialCode(country: CountryCode) {
  return `+${getCountryCallingCode(country)}`
}

function countriesForDialCode(code: string): CountryCode[] {
  return metadata.country_calling_codes[code.slice(1)] ?? []
}

export function parseTelegramPhone(value: string, country: CountryCode, dialCode = phoneDialCode(country)) {
  if (!value.trimStart().startsWith("+") && dialCode !== phoneDialCode(country)) return undefined
  const number = parsePhoneNumberFromString(value.trim(), { defaultCountry: country, extract: false })
  return number && !number.ext && number.isPossible() ? number : undefined
}

function searchKey(value: string, lang: string) {
  return value.normalize("NFD").replace(/\p{Mark}/gu, "").toLocaleLowerCase(lang)
}

export function TelegramPhoneField({ country, dialCode, value, onCountryChange, onDialCodeChange, onChange }: {
  country: CountryCode; dialCode: string; value: string; onCountryChange: (country: CountryCode) => void;
  onDialCodeChange: (code: string) => void; onChange: (value: string) => void;
}) {
  const { lang, t } = useI18n()
  const [open, setOpen] = useState(false), [query, setQuery] = useState("")
  const [flags, setFlags] = useState<FlagImages>({})
  const search = useRef<HTMLInputElement>(null), list = useRef<HTMLDivElement>(null)
  useEffect(() => {
    let active = true
    void loadFlags().then(images => { if (active) setFlags(images) }, () => {})
    return () => { active = false }
  }, [])
  const { names, options } = useMemo(() => {
    const names = new Intl.DisplayNames(lang, { type: "region" })
    const sort = new Intl.Collator(lang)
    const options = countries.map(id => ({ id, name: names.of(id) ?? id, prefix: "+" + getCountryCallingCode(id) }))
      .sort((left, right) => sort.compare(left.name, right.name))
    return { names, options }
  }, [lang])
  const term = searchKey(query.trim(), lang)
  const matches = options.filter(({ id, name, prefix }) => searchKey(name, lang).includes(term) ||
    id.toLowerCase() === term || prefix.includes(term.replace(/\s/g, "")))
  const countryMatchesCode = dialCode === phoneDialCode(country)
  const countryName = countryMatchesCode ? names.of(country) ?? country : t("cloud.telegram.phone.selectCountry")
  const international = value.trimStart().startsWith("+")

  function choose(next: CountryCode) {
    onCountryChange(next)
    onDialCodeChange(phoneDialCode(next))
    if (international) onChange(parseTelegramPhone(value, country)?.nationalNumber ?? "")
    setOpen(false)
  }

  function updateDialCode(raw: string) {
    const digits = raw.normalize("NFKC").replace(/\D/g, "").slice(0, 3)
    const next = `+${digits}`
    onDialCodeChange(next)
    const candidates = countriesForDialCode(next)
    if (!candidates.length || candidates.includes(country)) return
    const parsed = parseTelegramPhone(value, candidates[0])
    onCountryChange(parsed?.country && candidates.includes(parsed.country) ? parsed.country : candidates[0])
  }

  function updatePhone(raw: string) {
    const number = parseTelegramPhone(raw, country, dialCode)
    if (!number?.country) { onChange(raw); return }
    const prefix = phoneDialCode(number.country)
    onCountryChange(number.country)
    onDialCodeChange(prefix)
    onChange(raw.trimStart().startsWith("+") || prefix !== dialCode ? number.nationalNumber : raw)
  }

  function moveFocus(event: KeyboardEvent<HTMLDivElement>) {
    if (!["ArrowUp", "ArrowDown", "Home", "End"].includes(event.key)) return
    const buttons = [...event.currentTarget.querySelectorAll("button")]
    const index = buttons.indexOf(document.activeElement as HTMLButtonElement)
    event.preventDefault()
    if (event.key === "Home") buttons[0]?.focus()
    else if (event.key === "End") buttons.at(-1)?.focus()
    else if (event.key === "ArrowUp" && index === 0) search.current?.focus()
    else buttons[index + (event.key === "ArrowDown" ? 1 : -1)]?.focus()
  }

  return <div className="space-y-3">
    <div className="space-y-1.5">
      <Label htmlFor="telegramLoginCountry">{t("cloud.telegram.phone.country")}</Label>
      <Popover modal open={open} onOpenChange={next => { setOpen(next); if (next) setQuery("") }}>
        <PopoverTrigger asChild>
          <Button id="telegramLoginCountry" type="button" variant="outline" className="w-full justify-between" aria-label={`${t("cloud.telegram.phone.country")} · ${countryName}`}>
            {countryMatchesCode ? <CountryFlag src={flags[country]} /> : null}<span className="min-w-0 flex-1 truncate text-left">{countryName}</span><ChevronDown aria-hidden="true" />
          </Button>
        </PopoverTrigger>
        <PopoverContent data-slot="telegram-country-picker" aria-label={t("cloud.telegram.phone.country")} className="flex w-[min(var(--radix-popover-trigger-width),var(--radix-popover-content-available-width))] flex-col overflow-hidden p-2"
          onOpenAutoFocus={event => { event.preventDefault(); search.current?.focus() }}>
          <div className="relative shrink-0">
            <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
            <Input type="search" ref={search} className="pl-8" maxLength={80} value={query} autoComplete="off" spellCheck={false}
              aria-label={t("cloud.telegram.phone.searchCountry")} placeholder={t("cloud.telegram.phone.searchCountry")}
              onChange={event => setQuery(event.target.value)} onKeyDown={event => {
                if (event.key === "ArrowDown") { event.preventDefault(); list.current?.querySelector("button")?.focus() }
                if (event.key === "Enter" && !event.nativeEvent.isComposing) { event.preventDefault(); if (matches.length === 1) choose(matches[0].id) }
              }} />
          </div>
          <div ref={list} data-slot="telegram-country-list" className="mt-2 max-h-64 min-h-0 overflow-y-auto overscroll-contain p-0.5" onKeyDown={moveFocus}>
            {matches.map(({ id, name, prefix }) => <Button key={id} data-country={id} type="button" variant="ghost" aria-pressed={countryMatchesCode && country === id} onClick={() => choose(id)}
              className="h-auto min-h-9 w-full min-w-0 justify-start px-2 py-1.5 text-left whitespace-normal text-foreground">
              <CountryFlag src={flags[id]} /><span className="min-w-0 flex-1">{name}</span><span className="text-xs text-muted-foreground tabular-nums">{prefix}</span>
              {countryMatchesCode && country === id ? <Check className="size-3.5 text-ring" aria-hidden="true" /> : null}
            </Button>)}
            {!matches.length ? <p role="status" className="px-2 py-3 text-muted-foreground">{t("cloud.telegram.phone.noCountries")}</p> : null}
          </div>
        </PopoverContent>
      </Popover>
    </div>
    <div className="space-y-1.5">
      <Label htmlFor="telegramLoginPhone">{t("cloud.telegram.phone.number")}</Label>
      <div className="flex items-stretch gap-2">
        {!international ? <Input id="telegramLoginDialCode" name="dialCode" type="tel" autoComplete="tel-country-code" aria-label={t("cloud.telegram.phone.dialCode")}
          className="w-[4.5rem] shrink-0 px-2 text-center tabular-nums" value={dialCode} onChange={event => updateDialCode(event.target.value)} /> : null}
        <Input id="telegramLoginPhone" name="phone" type="tel" autoComplete="tel-national" className="min-w-0 flex-1" maxLength={32} value={value} required
          aria-describedby="telegramLoginPhoneHint" onChange={event => updatePhone(event.target.value)} />
      </div>
      <p id="telegramLoginPhoneHint" className="text-xs text-muted-foreground">{t("cloud.telegram.phone.hint")}</p>
    </div>
  </div>
}
