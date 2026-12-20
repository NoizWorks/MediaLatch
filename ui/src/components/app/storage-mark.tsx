import {Monitor} from "lucide-react"
import {SiteMark,TelegramMark} from "@/components/app/site-mark"
import yandex360Mark from "@/assets/yandex360.svg"

/** Local vectors. Yandex 360 sign from its official brand page; no remote images at runtime. */
export function StorageMark({ provider }: { provider: string }) {
  if (provider === "vk") return <SiteMark site="vk" />
  if (provider === "google_drive") return <svg data-slot="storage-mark" data-provider={provider} aria-hidden="true" viewBox="0 0 24 24" className="size-6 shrink-0">
    <path fill="#0F9D58" d="M8 2h8L8 16H0z" /><path fill="#F4B400" d="m16 2 8 14h-8L8 2z" /><path fill="#4285F4" d="m0 16 4 6h16l4-6z" />
  </svg>
  if (provider === "yandex_disk") return <img data-slot="storage-mark" data-provider={provider} src={yandex360Mark} alt="" aria-hidden="true" className="size-6 shrink-0" />
  if (provider === "mega") return <svg data-slot="storage-mark" data-provider={provider} aria-hidden="true" viewBox="0 0 24 24" className="size-6 shrink-0"><circle cx="12" cy="12" r="11" fill="#d9272e"/><path d="M6.5 16V8l5.5 5 5.5-5v8" fill="none" stroke="white" strokeWidth="2.3" strokeLinejoin="round"/></svg>
  if (provider === "telegram") return <TelegramMark data-slot="storage-mark" data-provider={provider}/>
  return <Monitor aria-hidden="true" className="size-5 text-ring" />
}
