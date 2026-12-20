import * as React from "react"
import { cn } from "@/lib/utils"

/**
 * A group of pressed-state buttons (aria-pressed) with one measured pill behind the selected button, the way TabsList measures its
 * tabs. Until a nonzero geometry is known (a hidden panel, jsdom, no layout) the pill stays out and each selected button keeps its own
 * selected styling; the pill is decorative and takes no input. Keyboard and reduced-motion land at once (see index.css).
 * `tone="primary"` paints the pill with the primary fill (a group of primary buttons); the default tone is the selected surface.
 */
function Segmented({ className, children, tone = "surface", staticSelection=false, ...props }: React.ComponentProps<"div"> & { tone?: "surface" | "primary"; staticSelection?:boolean }) {
  const group = React.useRef<HTMLDivElement>(null)
  const mark = React.useRef<HTMLSpanElement>(null)
  React.useLayoutEffect(() => {
    if(staticSelection)return
    const list = group.current, pill = mark.current, view = list?.ownerDocument.defaultView
    if (!list || !pill || !view) return
    const buttons = () => Array.from(list.children).filter((child): child is HTMLElement => child.tagName === "BUTTON")
    const boxes = new Map<HTMLElement, { x: number; y: number; width: number; height: number }>()
    let base: { width: number; height: number } | null = null
    let last: { x: number; y: number; width: number; height: number } | null = null
    let raf = 0
    const place = (animate = false) => {
      const active = buttons().find((button) => button.getAttribute("aria-pressed") === "true" || button.getAttribute("data-active") === "true")
      const box = active ? boxes.get(active) : undefined
      if (!box?.width || !box.height || !base?.width || !base.height) { last = null; delete list.dataset.segmented; return }
      if (last && last.x === box.x && last.y === box.y && last.width === box.width && last.height === box.height && list.dataset.segmented === "ready") return
      if (animate && list.dataset.segmented === "ready") pill.style.removeProperty("transition")
      else pill.style.transition = "none"
      // Pure compositor glide (translate3d + scale) prevents layout reflows and width jumps across all 7 locales.
      const sx = box.width / base.width
      const sy = box.height / base.height
      pill.style.transformOrigin = sy === 1 ? "left center" : "left top"
      pill.style.transform = sy === 1
        ? `translate3d(${box.x}px,${box.y}px,0) scaleX(${sx})`
        : `translate3d(${box.x}px,${box.y}px,0) scale3d(${sx},${sy},1)`
      last = box
      list.dataset.segmented = "ready"
    }
    const measure = (animate = false) => {
      boxes.clear()
      if (!list.isConnected || !list.offsetWidth) { base = null; last = null; delete list.dataset.segmented; return }
      let maxW = 0, maxH = 0
      for (const button of buttons()) {
        const w = button.offsetWidth, h = button.offsetHeight
        boxes.set(button, { x: button.offsetLeft, y: button.offsetTop, width: w, height: h })
        if (w > maxW) maxW = w
        if (h > maxH) maxH = h
      }
      if (!maxW || !maxH) { base = null; last = null; delete list.dataset.segmented; return }
      if (!base || base.width !== maxW || base.height !== maxH) {
        base = { width: maxW, height: maxH }
        pill.style.width = maxW + "px"
        pill.style.height = maxH + "px"
        last = null
      }
      place(animate)
    }
    const scheduleMeasure = () => {
      if (raf) return
      if (typeof view.requestAnimationFrame === "function") {
        raf = view.requestAnimationFrame(() => { raf = 0; measure(false) })
      } else {
        measure(false)
      }
    }
    const byKeyboard = () => { list.dataset.segmentedInput = "keyboard" }
    const byPointer = () => { list.dataset.segmentedInput = "pointer" }
    const resize = typeof view.ResizeObserver === "function" ? new view.ResizeObserver(scheduleMeasure) : null
    const syncResize = () => {
      resize?.disconnect()
      resize?.observe(list)
      buttons().forEach((button) => resize?.observe(button))
    }
    const onMutate = (records:MutationRecord[]) => {
      const structural = records.some(record=>record.type==="childList" && record.target===list)
      if (structural) { syncResize(); measure(false); return }
      // Use cached geometry from ResizeObserver on selection changes to avoid synchronous forced reflows.
      if (resize && boxes.size) place(true)
      else measure(records.some(record=>record.type==="attributes"))
    }
    measure(false)
    list.addEventListener("keydown", byKeyboard, true)
    list.addEventListener("pointerdown", byPointer, true)
    const mutations = typeof view.MutationObserver === "function" ? new view.MutationObserver(onMutate) : null
    mutations?.observe(list, { childList: true, subtree: true, attributes: true, attributeFilter: ["aria-pressed", "data-active"] })
    syncResize()
    return () => {
      if (raf && typeof view.cancelAnimationFrame === "function") view.cancelAnimationFrame(raf)
      list.removeEventListener("keydown", byKeyboard, true); list.removeEventListener("pointerdown", byPointer, true)
      mutations?.disconnect(); resize?.disconnect()
      delete list.dataset.segmented; delete list.dataset.segmentedInput
    }
  }, [staticSelection])
  return (
    <div ref={group} data-tone={tone} className={cn("relative isolate", className)} {...props}>
      {!staticSelection?<span ref={mark} data-slot="segmented-indicator" aria-hidden="true" />:null}
      {children}
    </div>
  )
}

export { Segmented }
