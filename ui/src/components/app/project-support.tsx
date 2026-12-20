import { useEffect, useState } from "react"
import { DropdownMenu as Menu } from "radix-ui"
import { CreditCard, ExternalLink, Heart, Zap } from "lucide-react"
import { Button } from "@/components/ui/button"
import { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import { createSupportReminder, PROJECT_SUPPORT_LINKS, supportQueueQuiet } from "@/core/supportReminder.js"
import { useI18n } from "@/hooks/use-i18n"
import { useStoreValue } from "@/hooks/use-store"
import type { createDownloads } from "@/core/downloads.js"
import { getEnv } from "@/lib/env"
import { ReviewInvitation } from "@/components/app/review-invitation"

const NO_QUEUE = {getState:()=>({status:'loading',jobs:[]}),subscribe:()=>()=>{}}
const HIDDEN = {getState:()=>({visible:false}),subscribe:()=>()=>{}}

/** An in-flow invitation; payment links are disclosed only after an explicit click. */
export function ProjectSupport({ downloads, active, allowed, compact = false }: { downloads: ReturnType<typeof createDownloads> | null; active: boolean; allowed: boolean; compact?: boolean }) {
  const { t } = useI18n()
  const [controller, setController] = useState<ReturnType<typeof createSupportReminder> | null>(null)
  const [skipReview, setSkipReview] = useState(false)
  const visible = useStoreValue(controller?.store ?? HIDDEN, state => state.visible)
  const quiet = useStoreValue(downloads?.view ?? NO_QUEUE, supportQueueQuiet)
  const savedEnough = useStoreValue(downloads?.view ?? NO_QUEUE, (state: { jobs: {state:string}[] }) => !compact && state.jobs.filter(job => job.state === "complete").length >= 15)
  useEffect(() => {
    const env = getEnv(), next = createSupportReminder({ chrome: env.chrome, locks: env.navigator?.locks })
    setController(next)
    return () => next.dispose()
  }, [])
  useEffect(() => {
    if (!controller) return
    const doc = getEnv().window.document
    const visit = () => {
      if (active && !doc.hidden) void controller.visit(allowed && quiet && !doc.querySelector('[role="dialog"],[role="menu"],[role="listbox"]'))
    }
    if (!active || !allowed || !quiet) controller.hide()
    visit()
    for (const event of ['visibilitychange','pointerdown','keydown']) doc.addEventListener(event, visit, {passive:true})
    return () => { for (const event of ['visibilitychange','pointerdown','keydown']) doc.removeEventListener(event, visit) }
  }, [controller, active, allowed, quiet])
  if (!active || !allowed || !quiet || !controller) return null
  if (!visible) return savedEnough && !skipReview ? <ReviewInvitation/> : null
  const dismiss = (permanent: boolean) => {
    setSkipReview(true)
    void controller.dismiss(permanent)
    getEnv().window.requestAnimationFrame(() => {
      const target = getEnv().window.document.querySelector(compact ? '#quickMain' : '[role="tabpanel"][data-state="active"]')
      target?.focus({ preventScroll: true })
    })
  }
  return <aside data-slot="project-support" data-compact={compact || undefined} aria-label={t('support.title')} className={compact ? 'ml-sub mx-3 my-1.5 shrink-0 rounded-xl px-3 py-2' : 'ml-sub flex flex-wrap items-center justify-between gap-3 rounded-xl p-3'}>
    <div className="min-w-0">
      <p className="flex items-center gap-1.5 text-xs leading-4 font-semibold"><Heart aria-hidden="true" className="size-3.5 shrink-0 text-ring" />{t('support.title')}</p>
      <p className="mt-0.5 text-[11px] leading-4 text-muted-foreground">{t(compact ? 'support.compactBody' : 'support.body')}</p>
    </div>
    <div className={'flex flex-wrap items-center gap-1 ' + (compact ? 'mt-1.5' : '')}>
      <DropdownMenu modal={false}>
        <DropdownMenuTrigger asChild><Button type="button" size="xs" variant="outline" data-slot="project-support-open"><Heart aria-hidden="true" />{t('support.action')}</Button></DropdownMenuTrigger>
        <DropdownMenuContent data-slot="project-support-menu" aria-label={t('support.menu')} align="start" side={compact ? 'top' : 'bottom'} className="w-[min(300px,calc(100vw-24px))]">
          {([{key:'boosty',label:'Boosty',detail:'app.supportAuthor',Icon:Heart},{key:'donationalerts',label:'DonationAlerts',detail:'app.supportDonationAlerts',Icon:Zap},{key:'cloudtips',label:'CloudTips',detail:'app.supportCloudTips',Icon:CreditCard}] as const).map(({key,label,detail,Icon}) => <Menu.Item key={key} asChild><a href={PROJECT_SUPPORT_LINKS[key]} target="_blank" rel="noopener noreferrer" className="flex min-h-11 items-center gap-2 rounded-lg px-2 py-2 text-xs outline-none focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-ring">
            <Icon aria-hidden="true" className="size-4 shrink-0 text-ring" /><span className="min-w-0 flex-1"><span className="block font-medium">{label}</span><span className="mt-0.5 block text-[11px] leading-4 text-muted-foreground">{t(detail)}</span></span><span aria-hidden="true" className="shrink-0 text-muted-foreground"><ExternalLink className="size-3" /></span>
          </a></Menu.Item>)}
        </DropdownMenuContent>
      </DropdownMenu>
      <Button type="button" size="xs" variant="ghost" data-slot="project-support-later" onClick={() => dismiss(false)}>{t('support.later')}</Button>
      <Button type="button" size="xs" variant="ghost" data-slot="project-support-never" className="text-muted-foreground" onClick={() => dismiss(true)}>{t('support.never')}</Button>
    </div>
  </aside>
}
