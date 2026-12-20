import { useEffect, useState } from "react"
import { Button } from "@/components/ui/button"
import { watchStorage } from "@/core/keys.js"
import { STORE_URL } from "@/core/updates.js"
import { useI18n } from "@/hooks/use-i18n"
import { getEnv } from "@/lib/env"

const KEY = "storeReviewDismissed"

export function ReviewInvitation() {
  const { t } = useI18n()
  const { chrome, window } = getEnv()
  const [visible, setVisible] = useState(false)
  useEffect(() => {
    let current = true
    const unwatch = watchStorage(chrome, (changes: Record<string, {newValue?: unknown}>, area: string) => {
      if (area === "local" && changes[KEY]?.newValue === true) {
        current = false
        setVisible(false)
      }
    })
    chrome.storage.local.get({ [KEY]: false }).then((result: Record<string, boolean>) => {
      if (current && !result[KEY]) setVisible(true)
    }).catch(() => { /* Keep the invitation hidden if the preference is unreadable. */ })
    return () => { current = false; unwatch() }
  }, [chrome])
  if (!visible) return null
  const dismiss = () => {
    setVisible(false)
    void chrome.storage.local.set({ [KEY]: true }).catch(() => { /* Hidden for this visit. */ })
    window.document.querySelector('[role="tabpanel"][data-state="active"]')?.focus({ preventScroll: true })
  }
  return <aside data-slot="review-invitation" aria-label={t("review.question")} className="ml-sub flex flex-wrap items-center justify-between gap-2 rounded-xl p-3">
    <p className="text-sm">{t("review.question")}</p>
    <div className="flex flex-wrap gap-1">
      <Button asChild size="sm" variant="outline"><a href={STORE_URL + "/reviews"} target="_blank" rel="noopener noreferrer" onClick={dismiss}>{t("review.write")}</a></Button>
      <Button size="sm" variant="ghost" type="button" onClick={dismiss}>{t("review.hide")}</Button>
    </div>
  </aside>
}
