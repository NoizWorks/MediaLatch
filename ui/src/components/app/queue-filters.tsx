import {TactileClose as X,TactileSearch as Search} from "@/components/ui/tactile-icons"
import {Button} from "@/components/ui/button"
import {Input} from "@/components/ui/input"
import {Segmented} from "@/components/ui/segmented"
import {createDownloads} from "@/core/downloads.js"
import {useI18n} from "@/hooks/use-i18n"
import {useStore} from "@/hooks/use-store"
import {cn} from "@/lib/utils"
import type {ReactNode} from "react"

export function QueueFilters({controller,id,compact=false,summary}:{controller:ReturnType<typeof createDownloads>;id?:string;compact?:boolean;summary?:ReactNode}) {
  const s=useStore(controller.view??controller.store),{t}=useI18n()
  const quick=id==='quickSearch',FilterGroup=compact&&!quick?"div":Segmented
  const empty=quick&&s.status==='ready'&&!s.jobs.length&&!s.batches.some(batch=>batch.remaining>0)
  return <div data-slot="queue-filters" className={cn("flex items-center",compact?"gap-2":summary?"flex-wrap justify-between gap-3":"flex-wrap gap-2")}>
    {id?<div data-slot="queue-search" data-filled={quick&&!!s.filters.q||undefined} className={compact?"relative min-w-0 flex-1":"relative min-w-0 flex-1 basis-48"}>
      <label htmlFor={id} className="sr-only">{t('queue.search')}</label>
      <Search aria-hidden="true" className="pointer-events-none absolute top-1/2 left-3 size-3.5 -translate-y-1/2 text-muted-foreground"/>
      <Input id={id} type="search" maxLength={200} value={s.filters.q} disabled={empty} placeholder={t(compact?'queue.searchCompact':'queue.search')} className={cn("rounded-full text-ellipsis",compact?"h-8 pl-8 pr-8 text-xs":"h-8 pl-8 pr-8 text-xs")} onChange={e=>controller.setFilters({q:e.target.value})}/>
      {s.filters.q?<Button variant="ghost" size="icon-xs" className={cn("absolute right-1.5 size-6 rounded-full",compact?"top-1":"top-1")} aria-label={t('queue.clearSearch')} onClick={()=>{controller.setFilters({q:''});document.getElementById(id)?.focus()}}><X/></Button>:null}
      {quick?<kbd aria-hidden="true" data-slot="search-shortcut" className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 rounded-full px-1.5 text-[11px] text-muted-foreground">/</kbd>:null}
    </div>:null}
    <FilterGroup {...(compact&&!quick?{}:{tone:"primary" as const,staticSelection:true})} role="group" aria-label={t('queue.types')} className="ml-sub flex shrink-0 gap-0.5 rounded-full p-0.5" data-slot="queue-type-filter">
      {(['all','image','video'] as const).map(media=>{
        const selected=(s.filters.media||'all')===media
        return <Button key={media} variant={!quick&&selected?'default':'ghost'} size="sm" className="h-6 rounded-full px-2.5 text-[11px]" disabled={empty} aria-pressed={selected} aria-label={t('queue.type.'+media)} title={t('queue.type.'+media)} onClick={()=>controller.setFilters({media})}>{t(compact?'queue.short.'+media:'queue.type.'+media)}</Button>
      })}
    </FilterGroup>
    {summary}
  </div>
}
