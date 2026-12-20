import { useEffect, useId, useRef } from "react"
import { getEnv } from "@/lib/env"

// Fixed mesh geometry: movement stays in CSS rather than rebuilding paths on every frame.
const MESH = Array.from({ length: 28 }, (_, line) => {
  const points = Array.from({ length: 45 }, (_, step) => {
    const x = -160 + step * 44
    const y = 145 + x * .28 + Math.sin(x / 185 + line * .065) * 62 + (line - 13.5) * 4 * Math.cos(x / 290)
    return `${x},${y.toFixed(1)}`
  })
  return `M${points.join(" L")}`
})

/** A decorative backdrop for the full extension page and the toolbar popup (static there, see index.css). */
export function AmbientRibbon() {
  const gradient = useId()
  const host = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const doc = getEnv().window?.document
    if (!doc) return
    const sync = () => { if (host.current) host.current.dataset.paused = String(doc.hidden) }
    sync()
    doc.addEventListener("visibilitychange", sync)
    return () => doc.removeEventListener("visibilitychange", sync)
  }, [])
  return (
    <div ref={host} data-slot="ambient-ribbon" className="ambient-ribbon" aria-hidden="true">
      {[0, 1].map(sheet => (
        <svg key={sheet} className="ambient-ribbon-sheet" viewBox="0 0 1600 900" preserveAspectRatio="xMidYMid slice" focusable="false" aria-hidden="true">
          <defs><linearGradient id={`${gradient}-${sheet}`} x1="0" x2="1"><stop stopColor="var(--ambient-thread-start, currentColor)" stopOpacity="0"/><stop offset=".18" stopColor="var(--ambient-thread-start, currentColor)" stopOpacity=".55"/><stop offset=".5" stopColor="var(--ambient-thread-middle, currentColor)"/><stop offset=".82" stopColor="var(--ambient-thread-end, currentColor)" stopOpacity=".55"/><stop offset="1" stopColor="var(--ambient-thread-end, currentColor)" stopOpacity="0"/></linearGradient></defs>
          <g fill="none" stroke={`url(#${gradient}-${sheet})`} strokeWidth="1.2">{MESH.map((d, i) => <path key={i} d={d}/>)}</g>
        </svg>
      ))}
    </div>
  )
}
