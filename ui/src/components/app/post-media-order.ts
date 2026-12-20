import { isMotionReduced } from "@/core/motion.js"
import { useEffect, useLayoutEffect, useRef, useState, type PointerEvent } from "react"

type Drop = { id: string; edge: "before" | "after"; index: number }
type Drag = {
  pointer: number
  item: HTMLElement
  handle: HTMLButtonElement
  index: number
  start: number
  scrollStart: number
  x: number
  y: number
  frame: number
  time: number
  drop: Drop | null
}

export function usePostMediaOrder(order: string, disabled: boolean, move: (id: string, index: number) => Promise<boolean>) {
  const list = useRef<HTMLUListElement>(null)
  const drag = useRef<Drag | null>(null)
  const transition = useRef<{ id: string; focus: boolean; positions: Map<string, number> } | null>(null)
  const [marker, setMarker] = useState<Drop | null>(null)
  const cards = () => Array.from(list.current?.querySelectorAll<HTMLElement>(":scope > [data-attachment-id]") ?? [])

  function stop() {
    const current = drag.current
    if (!current) return null
    drag.current = null
    cancelAnimationFrame(current.frame)
    current.item.style.translate = ""
    delete current.item.dataset.grabbed
    if (current.handle.hasPointerCapture(current.pointer)) current.handle.releasePointerCapture(current.pointer)
    return current
  }

  function cancel() {
    if (stop()) setMarker(null)
  }

  useEffect(() => {
    function escape(event: KeyboardEvent) {
      if (event.key !== "Escape" || !drag.current) return
      event.preventDefault()
      event.stopPropagation()
      cancel()
    }
    window.addEventListener("keydown", escape, true)
    return () => { window.removeEventListener("keydown", escape, true); stop() }
  }, [])
  useEffect(cancel, [order, disabled])

  useLayoutEffect(() => {
    const previous = transition.current
    if (!previous) return
    transition.current = null
    const items = cards()
    const item = items.find(item => item.dataset.attachmentId === previous.id)
    const moves = isMotionReduced(document) ? [] : items.map(card => {
      const before = previous.positions.get(card.dataset.attachmentId!)
      return [card, before === undefined ? 0 : before - card.offsetLeft] as const
    })
    item?.scrollIntoView?.({ block: "nearest", inline: "nearest" })
    if (previous.focus) item?.querySelector<HTMLButtonElement>('[data-slot="post-media-grip"]')?.focus({ preventScroll: true })
    for (const [card, offset] of moves) {
      if (offset) card.animate?.([{ translate: `${offset}px 0` }, { translate: "0 0" }], { duration: 160, easing: "ease-out" })
    }
  }, [order])

  const readPositions = (id: string, releaseOffset = 0) => new Map(cards().map(card => [
    card.dataset.attachmentId!, card.offsetLeft + (card.dataset.attachmentId === id ? releaseOffset : 0),
  ]))

  async function commit(id: string, index: number, focus = false, positions?: Map<string, number>) {
    if (disabled || transition.current) return
    const pending = { id, focus, positions: positions ?? readPositions(id) }
    transition.current = pending
    if (!await move(id, index) && transition.current === pending) transition.current = null
  }

  function dropFromMetrics(current: Drag, bounds: DOMRect, scrollLeft: number, clientLeft: number, others: { id: string; center: number }[]): Drop | null {
    if (current.y < bounds.top || current.y > bounds.bottom) return null
    const x = Math.max(bounds.left, Math.min(bounds.right, current.x)) - bounds.left - clientLeft + scrollLeft
    const before = others.findIndex(card => x < card.center)
    const index = before < 0 ? others.length : before
    const target = others[before < 0 ? others.length - 1 : before]
    return target && index !== current.index
      ? { id: target.id, edge: before < 0 ? "after" : "before", index }
      : null
  }

  function dropAt(current: Drag, viewport: HTMLUListElement, bounds: DOMRect): Drop | null {
    const others = cards().filter(card => card !== current.item).map(card => ({
      id: card.dataset.attachmentId!, center: card.offsetLeft + card.offsetWidth / 2,
    }))
    return dropFromMetrics(current, bounds, viewport.scrollLeft, viewport.clientLeft, others)
  }

  function tick(time: number) {
    const current = drag.current, viewport = list.current
    if (!current || !viewport) return
    // Batch all geometry reads before mutating scrollLeft or translate so Chromium never forces a sync layout.
    const bounds = viewport.getBoundingClientRect()
    const scrollWidth = viewport.scrollWidth, clientWidth = viewport.clientWidth, clientLeft = viewport.clientLeft
    const currentScroll = viewport.scrollLeft
    const itemLeft = current.item.offsetLeft, itemWidth = current.item.offsetWidth
    const others = cards().filter(card => card !== current.item).map(card => ({
      id: card.dataset.attachmentId!, center: card.offsetLeft + card.offsetWidth / 2,
    }))
    const inside = current.y >= bounds.top && current.y <= bounds.bottom
    const edge = Math.min(48, bounds.width / 3)
    const maxScroll = Math.max(0, scrollWidth - clientWidth)
    let nextScroll = currentScroll
    if (inside && maxScroll > 0 && edge > 0) {
      const push = Math.max(0, current.x - bounds.right + edge) - Math.max(0, bounds.left + edge - current.x)
      nextScroll = Math.max(0, Math.min(maxScroll, currentScroll + Math.max(-1, Math.min(1, push / edge)) * Math.min(32, time - current.time) * .65))
    }
    current.time = time
    const next = dropFromMetrics(current, bounds, nextScroll, clientLeft, others)
    const delta = current.x - current.start + nextScroll - current.scrollStart
    const start = nextScroll - itemLeft
    const end = start + clientWidth - itemWidth
    if (nextScroll !== currentScroll) viewport.scrollLeft = nextScroll
    if (current.drop?.id !== next?.id || current.drop?.edge !== next?.edge) setMarker(next)
    current.drop = next
    current.item.style.translate = `${Math.max(start, Math.min(end, delta))}px 0`
    current.frame = requestAnimationFrame(tick)
  }

  function start(event: PointerEvent<HTMLButtonElement>, index: number) {
    const listElement = list.current
    const handle = event.currentTarget, item = handle.closest<HTMLElement>("[data-attachment-id]")
    if (disabled || event.button !== 0 || drag.current || !listElement || !item) return
    const scrollStart = listElement.scrollLeft
    for (const card of cards()) for (const animation of card.getAnimations?.() ?? []) animation.cancel()
    handle.setPointerCapture(event.pointerId)
    drag.current = {
      pointer: event.pointerId, handle, item, index, start: event.clientX, scrollStart,
      x: event.clientX, y: event.clientY, frame: 0, time: 0, drop: null,
    }
  }

  function track(event: PointerEvent<HTMLButtonElement>) {
    const current = drag.current
    if (!current || current.pointer !== event.pointerId) return
    current.x = event.clientX
    current.y = event.clientY
    if (current.frame || Math.abs(current.x - current.start) < 5) return
    current.item.dataset.grabbed = ""
    current.time = performance.now()
    current.frame = requestAnimationFrame(tick)
  }

  function release(event: PointerEvent<HTMLButtonElement>) {
    const current = drag.current, viewport = list.current
    if (!current || current.pointer !== event.pointerId) return
    const offset = Number.parseFloat(current.item.style.translate) || 0
    current.x = event.clientX
    current.y = event.clientY
    const drop = current.frame && viewport ? dropAt(current, viewport, viewport.getBoundingClientRect()) : null
    const id = current.item.dataset.attachmentId!
    const positions = drop ? readPositions(id, offset) : undefined
    cancel()
    if (drop) void commit(id, drop.index, true, positions)
  }

  function interrupt(event: PointerEvent<HTMLButtonElement>) {
    if (drag.current?.pointer === event.pointerId) cancel()
  }

  return { list, marker, start, track, release, interrupt, commit }
}
