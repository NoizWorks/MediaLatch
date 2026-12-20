import { isMotionReduced } from "@/core/motion.js"
import {startTransition,useCallback,useEffect,useLayoutEffect,useRef,useState,type ComponentProps,type KeyboardEvent,type ReactNode} from "react"
import {Check,ChevronDown,Search,Settings2,Star} from "lucide-react"
import {vkPhoto} from '@/core/vk.js'
import {SiteMark,TelegramMark} from '@/components/app/site-mark'
import {channelAvatar,TELEGRAM_PINS_KEY,telegramPins} from "@/core/cloud.js"
import {watchStorage} from "@/core/keys.js"
import {Popover,PopoverContent,PopoverTrigger} from "@/components/ui/popover"
import {useI18n} from "@/hooks/use-i18n"
import {getEnv} from "@/lib/env"
import {cn} from "@/lib/utils"

export type TelegramChannel={id:string;label:string;username?:string;avatar?:string;platform?:string;photo?:string}
const tones=[
  "from-rose-800 to-rose-950 text-rose-100",
  "from-sky-800 to-sky-950 text-sky-100",
  "from-violet-800 to-violet-950 text-violet-100",
  "from-emerald-800 to-emerald-950 text-emerald-100",
  "from-amber-800 to-amber-950 text-amber-100",
  "from-cyan-800 to-cyan-950 text-cyan-100",
]

export function ChannelAvatar({channel,className}:{channel?:TelegramChannel;className?:string}){
  const src=channelAvatar(channel?.avatar)||(channel?.platform==='vk'?vkPhoto(channel.photo):''),[failed,setFailed]=useState("")
  const tone=Array.from(channel?.id || "").reduce((hash,char)=>(Math.imul(hash,31)+char.charCodeAt(0))>>>0,0)%tones.length
  const words=channel?.label.replace(/(\p{Ll})(\p{Lu})/gu,"$1 $2").match(/[\p{L}\p{N}]+/gu) || ["TG"]
  const initials=words.length>1?words.slice(0,2).map(word=>Array.from(word)[0]).join(""):words[0]
  return <span data-slot="channel-avatar" aria-hidden="true" className={cn("inline-flex size-5 shrink-0 items-center justify-center overflow-hidden rounded-full bg-linear-to-br text-[9px] leading-none font-semibold",tones[tone],className)}>
    {src&&failed!==src?<img src={src} alt="" width={32} height={32} decoding="async" draggable={false} referrerPolicy="no-referrer" className="size-full object-cover" onError={()=>setFailed(src)}/>:Array.from(initials.toUpperCase()).slice(0,2).join("")}
  </span>
}

export function ChannelIdentity({channel,stacked=false}:{channel:TelegramChannel;stacked?:boolean}){
  const {t}=useI18n()
  const isVK=channel.platform==='vk',platform=isVK?'VK':'Telegram'
  return <span data-slot="channel-identity" className="inline-flex min-w-0 items-center gap-2">
    <span className="relative inline-flex shrink-0">
      <ChannelAvatar channel={channel} className={stacked?"size-7 text-[10px]":undefined}/>
      <span data-slot="channel-platform" data-platform={isVK?'vk':'telegram'} title={platform}
        className={cn("absolute -top-1 -left-1 grid place-items-center",stacked?"size-3":"size-2.5")}>
        {isVK?<SiteMark site="vk" className="size-full"/>:<TelegramMark className="size-full"/>}
        <span className="sr-only">{platform}</span>
      </span>
    </span>
    <span className={cn("min-w-0",stacked?"flex flex-col gap-0.5":"truncate")}><span data-slot="channel-label" className={stacked?"truncate font-medium":undefined}>{channel.label}</span>{channel.username || stacked?<span data-slot="channel-username" className={cn("text-xs font-normal text-muted-foreground",stacked?"truncate":"ml-1.5")}>{channel.username?"@"+channel.username:t("cloud.telegram.noHandle")}</span>:null}</span>
  </span>
}

type ChannelPickerProps=Omit<ComponentProps<"button">,"value"|"onSelect">&{
  channels:TelegramChannel[]; value?:string; onSelect:(id:string)=>void; onManage?:()=>void;manageLabel?:string
  choiceNote?:(channel:TelegramChannel)=>string
  vkPins?:string[]; onVKPin?:(id:string,pinned:boolean)=>Promise<unknown>
  compact?:boolean; activateSelected?:boolean; token?:string; size?:"sm"|"default"; placeholder?:ReactNode; clearLabel?:string
  open?:boolean; onOpenChange?:(open:boolean)=>void; theme?:string
}

const PIN_EASING="cubic-bezier(0.22, 1, 0.36, 1)"
const pinMotionAllowed=()=>!isMotionReduced(document)

function pinFrame(list:HTMLUListElement){
  const viewport=list.getBoundingClientRect(),origin=viewport.top-list.scrollTop
  return Array.from(list.querySelectorAll<HTMLElement>(".ml-channel-row,.ml-channel-disclosure"),node=>{
    const rect=node.getBoundingClientRect(),glyph=node.querySelector<SVGSVGElement>('[data-slot="pin-glyph"]')
    const group=node.classList.contains("ml-channel-disclosure")?node.parentElement:null
    return {node,glyph,top:rect.top-origin,visible:rect.bottom>viewport.top&&rect.top<viewport.bottom,
      expanded:group?.hasAttribute("data-expanded"),opacity:group?Number(getComputedStyle(node).opacity):1,
      pinned:glyph?.parentElement?.getAttribute("aria-pressed")==="true"}
  })
}

function playPinMotion(list:HTMLUListElement,first:ReturnType<typeof pinFrame>){
  // Rebase interrupted animations on their current position, then read the final layout once.
  for(const {node} of first)node.getAnimations().forEach(animation=>animation.cancel())
  const last=new Map(pinFrame(list).map(item=>[item.node,item]))
  for(const before of first){
    const after=last.get(before.node)
    if(!after)continue
    const {node,glyph}=after,delta=before.top-after.top
    if(after.expanded && !before.expanded){
      node.animate([{opacity:before.opacity,transform:`translateY(${delta||-4}px)`},{opacity:1,transform:"none"}],
        {id:"channel-group",duration:180,easing:PIN_EASING})
    }else if(Math.abs(delta)>.5&&(before.visible||after.visible)){
      node.animate([{transform:`translateY(${delta}px)`},{transform:"none"}],{id:"channel-reorder",duration:220,easing:PIN_EASING})
    }
    if(glyph&&before.pinned!==after.pinned){
      glyph.getAnimations().forEach(animation=>animation.cancel())
      glyph.animate([{transform:"scale(.8)"},{transform:"scale(1.18)",offset:.55},{transform:"scale(1)"}],{id:"channel-star",duration:180,easing:PIN_EASING})
    }
  }
}

function ChannelGroup({expanded,divider=false,children}:{expanded:boolean;divider?:boolean;children:ReactNode}){
  return <li className="ml-channel-group" data-expanded={expanded||undefined} data-divider={divider||undefined} aria-hidden={!expanded}>
    <div className="ml-channel-disclosure"><div><div className={cn("ml-channel-heading",divider&&"ml-channel-divider")}>{children}</div></div></div>
  </li>
}

export function ChannelPicker({channels,value,onSelect,vkPins,onVKPin,onManage,manageLabel,choiceNote,compact=false,activateSelected=false,token,size="default",placeholder,clearLabel,open:openProp,onOpenChange:onOpenChangeProp,theme,children,className,...trigger}:ChannelPickerProps){
  const {t}=useI18n(),chrome=getEnv().chrome
  const [internalOpen,setInternalOpen]=useState(false),[query,setQuery]=useState(""),[pins,setPins]=useState<string[]>([])
  const open=openProp!==undefined?openProp:internalOpen
  const [error,setError]=useState(""),[busy,setBusy]=useState(false)
  const pending=useRef(false),change=useRef(0),pinFocus=useRef<HTMLButtonElement|null>(null),content=useRef<HTMLDivElement>(null)
  const viewport=useRef<HTMLUListElement|null>(null)
  const attachViewport=useCallback((list:HTMLUListElement|null)=>{
    viewport.current=list
    const active=list?.querySelector('[aria-pressed="true"][data-slot="channel-choice"]')?.closest('li')
    if(list&&active&&active!==list.querySelector('.ml-channel-slot')&&active.offsetTop+active.offsetHeight>list.clientHeight-6)list.scrollTop=Math.max(0,active.offsetTop-6)
  },[])
  const knownPins=useRef<string[]>([]),motion=useRef<ReturnType<typeof pinFrame>|null>(null)
  const applyPins=useCallback((value:unknown,animate=false)=>{
    const next=telegramPins(value)
    if(next.length===knownPins.current.length&&next.every((id:string,i:number)=>id===knownPins.current[i]))return
    knownPins.current=next
    const list=viewport.current
    motion.current=animate&&list&&typeof list.animate==="function"&&pinMotionAllowed()?pinFrame(list):null
    setPins(next)
  },[])
  useEffect(()=>{
    let live=true
    const before=change.current
    const stop=watchStorage(chrome,(changes:Record<string,{newValue?:unknown}>,area:string)=>{
      if(area!=="local"||!Object.hasOwn(changes,TELEGRAM_PINS_KEY))return
      change.current++
      applyPins(changes[TELEGRAM_PINS_KEY].newValue,true)
    })
    void chrome.storage.local.get({[TELEGRAM_PINS_KEY]:[]}).then((result:Record<string,unknown>)=>{
      if(live&&before===change.current)applyPins(result[TELEGRAM_PINS_KEY])
    }).catch(()=>{})
    return()=>{live=false;stop()}
  },[chrome,applyPins])
  useLayoutEffect(()=>{
    const button=pinFocus.current
    if(button?.isConnected&&button.ownerDocument.activeElement===button.ownerDocument.body)button.focus()
    pinFocus.current=null
  },[pins,vkPins])
  const toggle=async (button:HTMLButtonElement,id:string,pinned:boolean)=>{
    if(pending.current)return
    pending.current=true
    setBusy(true)
    setError("")
    pinFocus.current=button.ownerDocument.activeElement===button?button:null
    const before=change.current
    try{
      if(id.startsWith("vk:")){
        const list=viewport.current
        motion.current=list&&typeof list.animate==="function"&&pinMotionAllowed()?pinFrame(list):null
        await onVKPin?.(id,pinned)
        return
      }
      const result=await chrome.runtime.sendMessage({action:"CLOUD_TELEGRAM_PIN",channel:id,pinned,...token?{token}:{}})
      if(!result?.success){setError(result?.error==="CLOUD_CHANNEL_LIMIT"?"pinLimit":"pinError");return}
      if(before===change.current){change.current++;applyPins(result.pins,true)}
    }catch(e){setError(e instanceof Error&&e.message==="VK_PIN_LIMIT"?"pinLimit":"pinError")}
    finally{pending.current=false;setBusy(false)}
  }
  const needle=query.trim().toLowerCase()
  const visible=channels.filter(channel=>channel.label.toLowerCase().includes(needle)||(channel.username&&("@"+channel.username.toLowerCase()).includes(needle)))
  const allPins=vkPins?.length?[...pins,...vkPins]:pins
  const pinned=allPins.flatMap(id=>visible.filter(channel=>channel.id===id))
  const rest=visible.filter(channel=>!allPins.includes(channel.id))
  const groups=!!pinned.length&&!!rest.length
  useLayoutEffect(()=>{
    const first=motion.current,list=viewport.current
    motion.current=null
    if(first&&list&&pinMotionAllowed())playPinMotion(list,first)
  },[pins,vkPins])
  const selected=channels.find(channel=>channel.id===value)
  const changeOpen=(next:boolean)=>{
    if(!next){setQuery("");setError("");if(openProp===undefined)setInternalOpen(false);onOpenChangeProp?.(false);return}
    pinFocus.current=null
    startTransition(()=>{setQuery("");setError("");if(openProp===undefined)setInternalOpen(true);onOpenChangeProp?.(true)})
  }
  const choices=()=>Array.from(content.current?.querySelectorAll<HTMLButtonElement>('[data-slot="channel-choice"],[data-slot="manage-channels"]')??[])
  const navigate=(event:KeyboardEvent<HTMLDivElement>)=>{
    if(event.altKey||event.ctrlKey||event.metaKey)return
    const buttons=choices(),index=buttons.indexOf(event.target as HTMLButtonElement)
    const fromFilter=event.target instanceof HTMLInputElement
    if(index<0&&!(fromFilter&&event.key==="ArrowDown"))return
    const next=event.key==="Home"?0:event.key==="End"?buttons.length-1:event.key==="ArrowDown"?index+1:event.key==="ArrowUp"?index-1:null
    if(next===null)return
    event.preventDefault()
    buttons[Math.min(buttons.length-1,Math.max(0,next))]?.focus()
  }
  const renderRow=(channel:TelegramChannel)=>{
    const isPinned=allPins.includes(channel.id),active=channel.id===value
    return <li key={channel.id} className="ml-channel-slot"><div className="ml-channel-row" data-active={active||undefined}>
      <button type="button" data-slot="channel-choice" aria-pressed={active}
        onClick={()=>{changeOpen(false);if(!active||activateSelected)onSelect(channel.id)}}>
        {choiceNote?<span className="grid min-w-0 gap-0.5">
          <ChannelIdentity channel={channel} stacked/>
          <span data-slot="channel-choice-note" className="min-w-0 ps-9 text-xs text-muted-foreground">{choiceNote(channel)}</span>
        </span>:<ChannelIdentity channel={channel} stacked/>}
        <span data-slot="select-item-indicator" aria-hidden="true">{active?<Check className="size-4"/>:null}</span>
      </button>
      {channel.platform!=='vk'||onVKPin?<button type="button" data-slot="channel-pin" aria-pressed={isPinned} aria-disabled={busy||undefined}
        aria-label={t("cloud.telegram.pin",{name:channel.label+(channel.username?" (@"+channel.username+")":"")})}
        onClick={event=>{event.preventDefault();event.stopPropagation();void toggle(event.currentTarget,channel.id,!isPinned)}}
        onKeyDown={event=>{if(event.key==="Enter"||event.key===" "){event.preventDefault();event.stopPropagation();if(!event.repeat)event.currentTarget.click()}}}>
        <Star data-slot="pin-glyph" aria-hidden="true" className="size-3.5" fill={isPinned?"currentColor":"none"}/>
      </button>:null}
    </div></li>
  }
  return <Popover open={open} onOpenChange={changeOpen}>
    <PopoverTrigger type="button" data-slot="channel-trigger" data-size={size}
      className={cn("flex min-w-0 items-center justify-between gap-2 rounded-md border border-input bg-(--sub-to) px-3 text-sm disabled:opacity-50 hover:bg-accent",size==="sm"?"h-8":"h-9",className)}
      onKeyDown={event=>{if(event.key==="ArrowDown"||event.key==="ArrowUp"){event.preventDefault();changeOpen(true)}}} {...trigger}>
      {children??(selected?<ChannelIdentity channel={selected}/>:<span className="truncate text-muted-foreground">{placeholder??t("posting.choose")}</span>)}
      <ChevronDown data-slot="select-chevron" aria-hidden="true" className="size-4 shrink-0 opacity-50"/>
    </PopoverTrigger>
    <PopoverContent ref={content} data-theme={theme} align={compact?"center":"start"} collisionPadding={compact?16:8}
      aria-label={t("cloud.telegram.channel")} className={cn("ml-channel-menu",compact&&"ml-route-menu")} data-telegram-route-menu={compact||undefined}
      onOpenAutoFocus={event=>{event.preventDefault();const buttons=choices();(buttons.find(button=>button.getAttribute("aria-pressed")==="true")??buttons[0]??content.current)?.focus({preventScroll:true})}}
      onKeyDown={navigate}>
      {channels.length>5?<div className="ml-channel-search">
        <Search aria-hidden="true" className="size-3.5 shrink-0"/>
        <input data-slot="channel-filter" value={query} onChange={event=>setQuery(event.target.value)} placeholder={t("cloud.telegram.filter")} aria-label={t("cloud.telegram.filter")}/>
      </div>:null}
      <div className="ml-channel-list"><ul ref={attachViewport} data-slot="channel-viewport" className="min-h-0 overflow-y-auto">
        {clearLabel&&!needle?<li className="ml-channel-slot"><div className="ml-channel-row" data-active={!value||undefined}>
          <button type="button" data-slot="channel-choice" aria-pressed={!value} onClick={()=>{changeOpen(false);if(value)onSelect('')}}>{clearLabel}<span data-slot="select-item-indicator" aria-hidden="true">{!value?<Check className="size-4"/>:null}</span></button>
        </div></li>:null}
        {[
          <ChannelGroup key="pinned" expanded={groups||compact&&pinned.some(channel=>channel.platform==='vk')}><span aria-hidden="true">★ </span>{t("cloud.telegram.pinned")}</ChannelGroup>,
          ...pinned.map(renderRow),
          <ChannelGroup key="all-channels" expanded={groups} divider>{t("cloud.telegram.allChannels")}</ChannelGroup>,
          ...rest.map(renderRow),
        ]}
        {!visible.length?<li className="ml-channel-heading" role="status">{t("cloud.telegram.noMatches")}</li>:null}
      </ul></div>
      {error?<p role="status" className="ml-channel-heading text-warning">{t("cloud.telegram."+error)}</p>:null}
      {onManage?<div data-slot="telegram-menu-footer"><button type="button" data-slot="manage-channels" onClick={()=>{changeOpen(false);onManage()}}><Settings2 aria-hidden="true" className="size-4"/>{manageLabel||t("cloud.telegram.manageChannels")}</button></div>:null}
    </PopoverContent>
  </Popover>
}
