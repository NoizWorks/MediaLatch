import { isMotionReduced, MOTION_CHANGE } from "@/core/motion.js"
import { useLayoutEffect, useRef } from "react"

/** A failure already in history is quiet; only a visible glyph this view saw change can shake. */
export function useFailureMotion(state: string) {
  const icon = useRef<HTMLSpanElement>(null), previous = useRef(state), armed = useRef(false)
  useLayoutEffect(() => {
    const node = icon.current, changed = previous.current !== state
    previous.current = state
    if (!node) return
    const doc = node.ownerDocument
    const clear = () => { armed.current = false; delete node.dataset.freshFailure }
    if (doc.hidden || node.closest('[hidden], [inert]') || isMotionReduced(doc) || state !== 'failed') { clear(); return }
    if (changed) armed.current = true
    if (!armed.current) return
    node.dataset.freshFailure = 'true'
    const ended = (event: Event) => { if ((event.target as HTMLElement).getAttribute('data-slot') === 'state-icon') clear() }
    node.addEventListener('animationend', ended)
    node.addEventListener('animationcancel', ended)
    doc.addEventListener('visibilitychange', clear)
    doc.addEventListener(MOTION_CHANGE, clear)
    return () => {
      node.removeEventListener('animationend', ended)
      node.removeEventListener('animationcancel', ended)
      doc.removeEventListener('visibilitychange', clear)
      doc.removeEventListener(MOTION_CHANGE, clear)
    }
  })
  return icon
}
