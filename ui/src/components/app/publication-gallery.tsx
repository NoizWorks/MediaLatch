import { useEffect, useRef, useState, type ReactNode } from 'react'
import { CalendarClock, ExternalLink, FileText, LoaderCircle, RefreshCw } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Segmented } from '@/components/ui/segmented'
import { ChannelPicker, type TelegramChannel } from '@/components/app/telegram-channel'
import { useI18n } from '@/hooks/use-i18n'
import type { createPosts } from '@/core/posts.js'

type PublicationCover = {coverId?:number; image:string}
type Publication = PublicationCover & {key:string; at:number; text:string; url:string}
type Page = {items:Publication[]; next:number|null}

export function PublicationGallery({channels,preferred,telegramSession,connectionKey,vkPins,controller,onManage}:{
  channels:TelegramChannel[]; preferred?:string; telegramSession:boolean; connectionKey:string; vkPins:string[];
  controller:ReturnType<typeof createPosts>; onManage:()=>void;
}) {
  const {t}=useI18n()
  const [selection,setSelection]=useState(preferred||'')
  const [scheduled,setScheduled]=useState(false)
  const channel=channels.find(item=>item.id===selection) || channels[0]
  const supported=channel?.id.startsWith('vk:') || telegramSession
  const filters=(refresh?:ReactNode)=><div data-slot="publication-toolbar" className="flex min-w-0 flex-wrap items-center gap-2">
      {channels.length?<ChannelPicker channels={channels} value={channel?.id} onSelect={setSelection} vkPins={vkPins} onVKPin={controller.pinVK} aria-label={t('cloud.telegram.channel')} className="w-full min-w-0 sm:max-w-xs"/>:null}
      {channel&&supported?<div className="flex min-w-0 max-w-full items-center gap-1.5"><Segmented role="group" aria-label={t('posting.publications')} className="ml-sub flex min-w-0 flex-wrap rounded-lg p-1">
        <Button size="sm" variant="ghost" aria-pressed={!scheduled} onClick={()=>setScheduled(false)}>{t('posting.publications.published')}</Button>
        <Button size="sm" variant="ghost" aria-pressed={scheduled} onClick={()=>setScheduled(true)}>{t('posting.publications.scheduled')}</Button>
      </Segmented>{refresh}</div>:null}
    </div>
  return <div data-slot="publication-gallery" className="grid min-w-0 gap-4">
    {channel&&supported?<PublicationResults scope={`${connectionKey}:${channel.id}:${scheduled}`} channel={channel.id} scheduled={scheduled} controller={controller} filters={filters}/>:<>{filters()}<div className="ml-surface space-y-3 p-4 text-sm">
      <p>{t(channel?'posting.publications.account':'posting.vk.connectEither')}</p>
      <Button size="sm" variant="outline" onClick={onManage}>{t('cloud.manage')}</Button>
    </div></>}
  </div>
}

function PublicationResults({scope,channel,scheduled,controller,filters}:{scope:string;channel:string;scheduled:boolean;controller:ReturnType<typeof createPosts>;filters:(refresh:ReactNode)=>ReactNode}) {
  const {t,locale}=useI18n()
  const [result,setResult]=useState<{scope:string;page:Page}|null>(null)
  const page=result?.scope===scope?result.page:{items:[],next:null}
  const [loading,setLoading]=useState(true)
  const [failed,setFailed]=useState(false)
  const latest=useRef(0)
  async function load(offset=0){
    const request=offset?latest.current:++latest.current
    setLoading(true)
    setFailed(false)
    try{
      const result=await controller.publicationHistory(channel,scheduled,offset)
      if(request!==latest.current)return
      setResult(previous=>{
        const items=new Map((offset&&previous?.scope===scope?previous.page.items:[]).map(post=>[post.key,post]))
        for(const post of result.items){
          const existing=items.get(post.key)
          items.set(post.key,existing?{...existing,text:existing.text||post.text,image:existing.image||post.image,coverId:existing.coverId??post.coverId}:post)
        }
        return {scope,page:{items:[...items.values()],next:result.next}}
      })
      const coverIds=result.items.flatMap((post:Publication)=>post.coverId?[post.coverId]:[])
      if(coverIds.length)void controller.publicationHistory(channel,scheduled,offset,coverIds).then(({items})=>{
        if(request!==latest.current)return
        const covers=new Map<number|undefined,string>(items.map((item:PublicationCover)=>[item.coverId,item.image]))
        setResult(previous=>previous?.scope===scope?{scope,page:{...previous.page,items:previous.page.items.map(post=>{
          const image=covers.get(post.coverId)
          return image?{...post,image}:post
        })}}:previous)
      }).catch(()=>{})
    }catch{if(request===latest.current)setFailed(true)}
    finally{if(request===latest.current)setLoading(false)}
  }
  useEffect(()=>{void load();return()=>{latest.current++}},[scope,controller])
  const date=new Intl.DateTimeFormat(locale,{dateStyle:'medium',timeStyle:'short'})
  return <div className="grid min-w-0 gap-3">
    {filters(<Button size="icon-sm" variant="ghost" data-slot="publication-refresh" aria-label={t('posting.publications.refresh')} title={t('posting.publications.refresh')} aria-disabled={loading} className="aria-disabled:opacity-50" onClick={()=>{if(!loading)void load()}}>{loading?<LoaderCircle aria-hidden="true" className="motion-safe:animate-spin"/>:<RefreshCw aria-hidden="true"/>}</Button>)}
    {loading?<p role="status" className="sr-only">{t('posting.publications.loading')}</p>:null}
    {failed?<div role="status" className="ml-sub flex flex-wrap items-center justify-between gap-2 rounded-xl p-3 text-sm"><span>{t('posting.publications.error')}</span><Button size="sm" variant="outline" onClick={()=>void load()}>{t('cloud.retry')}</Button></div>:null}
    {!loading&&!failed&&!page.items.length&&page.next===null?<p className="ml-surface p-4 text-sm text-muted-foreground">{t('posting.publications.empty')}</p>:null}
    {page.items.length?<ul data-slot="publication-grid" className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,17rem),1fr))] gap-3" aria-label={t('posting.publications')}>
      {page.items.map(post=><li key={post.key} className="ml-surface flex min-w-0 flex-col overflow-hidden">
        <div className="relative grid aspect-[16/10] place-items-center overflow-hidden bg-(--sub-to)"><FileText aria-hidden="true" className="size-8 text-muted-foreground"/>{post.image?<img key={post.image} className="absolute inset-0 h-full w-full object-cover" src={post.image} alt="" loading="lazy" decoding="async" referrerPolicy="no-referrer" onError={event=>{event.currentTarget.hidden=true}}/>:null}</div>
        <div className="flex min-w-0 flex-1 flex-col gap-3 p-3">
          {post.text?<p className="max-h-24 overflow-auto whitespace-pre-wrap wrap-anywhere text-sm leading-6" tabIndex={post.text.length>180?0:undefined}>{post.text}</p>:null}
          <div className="mt-auto flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
            <time className="inline-flex items-center gap-1.5" dateTime={new Date(post.at).toISOString()}>{scheduled?<CalendarClock aria-hidden="true" className="size-3.5"/>:null}{date.format(post.at)}</time>
            {post.url?<Button asChild size="sm" variant="ghost"><a href={post.url} target="_blank" rel="noopener noreferrer">{t('posting.publications.open')}<ExternalLink aria-hidden="true"/></a></Button>:null}
          </div>
        </div>
      </li>)}
    </ul>:null}
    {page.next!==null?<Button size="sm" variant="outline" className="justify-self-center" disabled={loading} onClick={()=>void load(page.next!)}>{t('posting.publications.more')}</Button>:null}
  </div>
}
