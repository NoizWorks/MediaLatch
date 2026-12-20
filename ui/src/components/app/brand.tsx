import { useId } from "react"
import { cn } from "@/lib/utils"

/** The MediaLatch mark (reference brand artwork): layered squircle with a white rim, an inset dark field and the M with a
 * download arrow. The tile gradient follows the theme's brand tokens; the geometry matches icons/source.svg. */
export function BrandMark({ className = "" }: { className?: string }) {
  const gradient = useId()
  const arrow = gradient + "-arrow"
  return (
    <svg aria-hidden="true" viewBox="6 6 116 116" className={cn("size-10 shrink-0", className)}>
      <defs>
        <linearGradient id={gradient} x1="0" y1="0" x2="1" y2="1">
          <stop stopColor="var(--brand-start, #9333ea)" />
          <stop offset="0.5" stopColor="var(--brand-mid, #6d28d9)" />
          <stop offset="1" stopColor="var(--brand-end, #311068)" />
        </linearGradient>
        <linearGradient id={arrow} x1="0" y1="0" x2="0" y2="1">
          <stop stopColor="#fff" />
          <stop offset="1" stopColor="var(--brand-arrow, #d8b4fe)" />
        </linearGradient>
      </defs>
      <rect x="6" y="6" width="116" height="116" rx="30" fill={`url(#${gradient})`} />
      <rect x="8" y="8" width="112" height="112" rx="28" fill="none" stroke="#fff" strokeOpacity="0.22" strokeWidth="2" />
      <rect x="18" y="18" width="92" height="92" rx="20" fill="var(--brand-field, #0d0718)" fillOpacity="0.35" />
      <g fill="none" strokeWidth="9" strokeLinecap="round" strokeLinejoin="round">
        <path d="M30 78V40L50 60L64 46L78 60L98 40V78" stroke="var(--brand-foreground, #fff)" />
        <path data-slot="brand-arrow" d="M64 60V94M64 94L50 80M64 94L78 80" stroke={`url(#${arrow})`} />
      </g>
    </svg>
  )
}
