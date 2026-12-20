import * as React from "react"
import { cn } from "@/lib/utils"
import { Tabs as TabsPrimitive } from "radix-ui"

// The section navigation of the full page: a horizontal, scrolling row on narrow pages and a vertical list on wide ones
// (Radix supplies the tab/tabpanel roles and the arrow keys of the orientation).
function Tabs({
  className,
  orientation = "horizontal",
  ...props
}: React.ComponentProps<typeof TabsPrimitive.Root>) {
  return (
    <TabsPrimitive.Root
      data-slot="tabs"
      data-orientation={orientation}
      orientation={orientation}
      className={cn("group/tabs flex gap-4 data-[orientation=horizontal]:flex-col", className)}
      {...props}
    />
  )
}

function TabsList({ className, children, active, onPointerDownCapture, onKeyDownCapture, ...props }: React.ComponentProps<typeof TabsPrimitive.List> & {active:string}) {
  const indicator=React.useRef<HTMLSpanElement>(null), update=React.useRef<(()=>void)|null>(null)
  React.useLayoutEffect(()=>{
    const mark=indicator.current,list=mark?.parentElement,view=list?.ownerDocument.defaultView
    if(!mark || !list || !view) return
    const boxes=new Map<HTMLElement,{x:number;y:number;width:number;height:number}>()
    let base:{width:number;height:number}|null=null
    let last:{x:number;y:number;width:number;height:number}|null=null
    const move=(animate=true)=>{
      const active=list.querySelector<HTMLElement>('[role="tab"][data-state="active"]')
      const box=active&&boxes.get(active)
      if(!box?.width||!box.height||!base?.width||!base.height){last=null;delete list.dataset.indicator;return}
      if(last && last.x===box.x && last.y===box.y && last.width===box.width && last.height===box.height)return
      if(animate && list.dataset.indicator)mark.style.removeProperty('transition')
      else mark.style.transition='none'
      const sx=box.width/base.width, sy=box.height/base.height
      mark.style.transformOrigin=sy===1?'left center':'left top'
      mark.style.transform=sy===1
        ?`translate3d(${box.x}px,${box.y}px,0) scaleX(${sx})`
        :`translate3d(${box.x}px,${box.y}px,0) scale3d(${sx},${sy},1)`
      last=box
      if(!list.dataset.indicator)list.dataset.indicator='ready'
    }
    const tabs=list.querySelectorAll<HTMLElement>('[role="tab"]')
    const measure=()=>{
      let maxW=0, maxH=0
      for(const tab of tabs){
        const w=tab.offsetWidth, h=tab.offsetHeight
        boxes.set(tab,{x:tab.offsetLeft,y:tab.offsetTop,width:w,height:h})
        if(w>maxW)maxW=w
        if(h>maxH)maxH=h
      }
      if(!maxW||!maxH){base=null;delete list.dataset.indicator;return}
      if(!base||base.width!==maxW||base.height!==maxH){
        base={width:maxW,height:maxH}
        mark.style.width=maxW+'px'
        mark.style.height=maxH+'px'
        last=null
      }
      move(false)
    }
    measure()
    const resize=typeof view.ResizeObserver==='function'?new view.ResizeObserver(measure):null
    resize?.observe(list);tabs.forEach(tab=>resize?.observe(tab))
    // Navigation commits the marker target with the tab. Resize only refreshes cached sizes.
    update.current=resize?move:measure
    return ()=>{update.current=null;resize?.disconnect();delete list.dataset.indicator}
  },[])
  React.useLayoutEffect(()=>{update.current?.()},[active])
  const setNavigationInput=(list:HTMLElement,mode:'pointer'|'keyboard')=>{
    if(list.dataset.navigationInput!==mode)list.dataset.navigationInput=mode
    const root=list.closest<HTMLElement>('[data-popup="full"]')
    if(root && root.dataset.tablistInput!==mode)root.dataset.tablistInput=mode
  }
  return (
    <TabsPrimitive.List
      data-slot="tabs-list"
      onPointerDownCapture={event=>{setNavigationInput(event.currentTarget,'pointer');onPointerDownCapture?.(event)}}
      onKeyDownCapture={event=>{setNavigationInput(event.currentTarget,'keyboard');onKeyDownCapture?.(event)}}
      className={cn(
        "relative isolate flex text-muted-foreground group-data-[orientation=horizontal]/tabs:gap-1 group-data-[orientation=horizontal]/tabs:overflow-x-auto group-data-[orientation=vertical]/tabs:flex-col group-data-[orientation=vertical]/tabs:gap-0.5",
        className
      )}
      {...props}
    ><span ref={indicator} data-slot="tabs-indicator" aria-hidden="true"/>{children}</TabsPrimitive.List>
  )
}

function TabsTrigger({ className, ...props }: React.ComponentProps<typeof TabsPrimitive.Trigger>) {
  return (
    <TabsPrimitive.Trigger
      data-slot="tabs-trigger"
      className={cn(
        "relative inline-flex h-10 shrink-0 items-center gap-3 rounded-[10px] border border-transparent px-3 text-left text-sm font-medium whitespace-nowrap text-muted-foreground hover:bg-accent/60 hover:text-foreground disabled:pointer-events-none disabled:opacity-50 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-[18px]",
        // The selected surface keeps a rounded edge and a focused icon; the horizontal row also has an under-bar.
        "data-[state=active]:border-(--select-edge) data-[state=active]:bg-(--select-bg) data-[state=active]:text-foreground data-[state=active]:shadow-[inset_0_1px_0_var(--rim-top)] data-[state=active]:[&_svg]:text-ring",
        "after:absolute after:rounded-full after:bg-ring after:opacity-0 data-[state=active]:after:opacity-100 group-data-[orientation=vertical]/tabs:w-full group-data-[orientation=vertical]/tabs:justify-start group-data-[orientation=horizontal]/tabs:after:inset-x-3 group-data-[orientation=horizontal]/tabs:after:-bottom-px group-data-[orientation=horizontal]/tabs:after:h-[2px]",
        className
      )}
      {...props}
    />
  )
}

function TabsContent({ className, ...props }: React.ComponentProps<typeof TabsPrimitive.Content>) {
  return <TabsPrimitive.Content data-slot="tabs-content" className={cn("min-w-0 outline-none", className)} {...props} />
}

export { Tabs, TabsList, TabsTrigger, TabsContent }
