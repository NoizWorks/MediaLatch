import type { ReactNode } from "react"
import { CircleHelp } from "lucide-react"

import { DisclosureSummary } from "@/components/ui/disclosure-summary"
import { useI18n } from "@/hooks/use-i18n"

type Service = "local" | "google_drive" | "yandex_disk" | "mega" | "telegram-account" | "telegram-bot" | "vk"

export function StorageSetupGuide({ service, title, children }: { service: Service; title?: string; children?: ReactNode }) {
  const { t } = useI18n()
  return <details data-slot="storage-setup-guide" data-service={service} className="rounded-xl bg-accent/20 [--disclosure-radius:0.75rem]">
    <DisclosureSummary icon={<CircleHelp />}>{title ?? t("cloud.setup.title")}</DisclosureSummary>
    <div className="space-y-3 px-3 pt-2 pb-3">
      <ol className="list-decimal space-y-1 pl-5 text-sm leading-5 marker:font-semibold marker:text-muted-foreground">
        {[1, 2, 3].map(step => <li key={step}>{t(`cloud.setup.${service}.${step}`)}</li>)}
      </ol>
      {children}
    </div>
  </details>
}
