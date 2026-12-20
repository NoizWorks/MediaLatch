import {createContext,useCallback,useContext,useEffect,useLayoutEffect,useRef,useState,type ReactNode} from "react"
import {createPortal} from "react-dom"
import {TactileAlert as CircleAlert,TactileClose as X,TactileDone as CircleCheck} from "@/components/ui/tactile-icons"
import {Button} from "@/components/ui/button"
import {useI18n} from "@/hooks/use-i18n"

type Tone="success"|"error"
type Notify=(message:string,tone?:Tone)=>void
type Notice={id:number;message:string;tone:Tone;open:boolean}
const Notifications=createContext<Notify>(()=>{})

/** A non-modal confirmation never joins the dialogs' Escape or focus-trap stack. */
export function ActionNotifications({children}:{children:ReactNode}) {
  const {t}=useI18n()
  const [notice,setNotice]=useState<Notice|null>(null)
  const [announcement,setAnnouncement]=useState(""),[announcementTarget,setAnnouncementTarget]=useState<Element|null>(null)
  const sequence=useRef(0)
  const close=useRef<HTMLButtonElement>(null),preserveFocus=useRef(false)
  const host=useRef<HTMLElement>(null),origin=useRef<HTMLElement|null>(null)
  const notify=useCallback<Notify>((message,tone="success")=>{
    const doc=host.current?.ownerDocument??document,active=doc.activeElement
    preserveFocus.current=!!host.current?.contains(active)
    if(!preserveFocus.current)origin.current=active as HTMLElement
    setAnnouncementTarget([...doc.querySelectorAll('[role="dialog"][aria-modal="true"]:not([data-state="closed"])')].filter(node=>!node.closest('[hidden],[inert]')).at(-1)??null)
    setAnnouncement("")
    setNotice({id:++sequence.current,message,tone,open:true})
  },[])
  const dismiss=useCallback(()=>{
    if(host.current?.contains(host.current.ownerDocument.activeElement)){
      const target=origin.current
      if(target?.isConnected&&!target.closest('[hidden],[inert]'))target.focus({preventScroll:true})
    }
    setNotice(current=>current?{...current,open:false}:current)
  },[])
  useLayoutEffect(()=>{
    if(!preserveFocus.current)return
    preserveFocus.current=false
    close.current?.focus({preventScroll:true})
  },[notice?.id])
  useEffect(()=>{
    if(!notice)return
    // Populate an already-mounted live region, including repeated confirmations and modal actions.
    const timer=setTimeout(()=>setAnnouncement(notice.message),0)
    return ()=>clearTimeout(timer)
  },[notice?.id])
  useEffect(()=>{
    const node=host.current
    if(!node||!notice?.open)return
    const doc=node.ownerDocument
    let remaining=notice.tone==="error"?8000:4000,started=0,timer:ReturnType<typeof setTimeout>|undefined,disposed=false
    const pause=()=>{
      if(timer===undefined)return
      clearTimeout(timer)
      timer=undefined
      remaining=Math.max(0,remaining-(Date.now()-started))
    }
    const resume=()=>{
      if(disposed||timer!==undefined||doc.hidden||node.matches(':hover')||node.contains(doc.activeElement))return
      started=Date.now()
      timer=setTimeout(()=>setNotice(current=>current?.id===notice.id?{...current,open:false}:current),remaining)
    }
    const sync=()=>{pause();resume()}
    const blur=()=>queueMicrotask(sync)
    node.addEventListener("pointerenter",pause)
    node.addEventListener("pointerleave",resume)
    node.addEventListener("focusin",pause)
    node.addEventListener("focusout",blur)
    doc.addEventListener("visibilitychange",sync)
    resume()
    return ()=>{
      disposed=true
      pause()
      node.removeEventListener("pointerenter",pause)
      node.removeEventListener("pointerleave",resume)
      node.removeEventListener("focusin",pause)
      node.removeEventListener("focusout",blur)
      doc.removeEventListener("visibilitychange",sync)
    }
  },[notice?.id,notice?.open,notice?.tone])
  const Icon=notice?.tone==="error"?CircleAlert:CircleCheck
  const announcer=<span className="sr-only" data-slot="action-announcer" role="status" aria-atomic="true">{announcement}</span>
  return <Notifications.Provider value={notify}>
    {children}
    {announcementTarget?createPortal(announcer,announcementTarget):announcer}
    <div className="ml-action-toast-viewport">
      {notice?<aside ref={host} key={notice.id} data-slot="action-notice" data-tone={notice.tone}
        data-state={notice.open?"open":"closed"} aria-label={t("tab.notifications")} aria-hidden={!notice.open||undefined} inert={!notice.open||undefined}
        className="ml-action-toast ml-surface" onKeyDown={event=>{if(event.key==="Escape"){event.preventDefault();event.stopPropagation();dismiss()}}}>
        <Icon aria-hidden="true" className="size-4 shrink-0"/>
        <p className="min-w-0 flex-1 wrap-anywhere text-xs leading-5">{notice.message}</p>
        <Button ref={close} type="button" variant="ghost" size="icon-xs" aria-label={t("cloud.dismiss")} onClick={dismiss}><X aria-hidden="true"/></Button>
      </aside>:null}
    </div>
  </Notifications.Provider>
}

export function useActionNotification() {
  return useContext(Notifications)
}
