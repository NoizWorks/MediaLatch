import type { ReactNode } from "react"
import { cn } from "@/lib/utils"

/** The visible heading of a full-page section: title, one line of purpose and, optionally, the section's own controls. */
export function SectionHeader({ title, description, children, titleAddon, icon }: { title: ReactNode; description?: ReactNode; children?: ReactNode; titleAddon?: ReactNode; icon?: ReactNode }) {
  return (
    <div className="ml-section-heading" data-slot="section-header">
      <div className="ml-section-identity">
        <div className="min-w-0 space-y-1.5">
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <h2 className="ml-section-title text-2xl leading-[30px] font-semibold tracking-[-0.02em]">
              {icon ? <span className="ml-section-mark" aria-hidden="true">{icon}</span> : null}
              <span className="min-w-0">{title}</span>
            </h2>
            {titleAddon}
          </div>
          {description ? <p className="ml-section-description max-w-[72ch] text-sm leading-5 text-muted-foreground">{description}</p> : null}
        </div>
      </div>
      {children ? <div className="ml-section-actions">{children}</div> : null}
    </div>
  )
}

/** One layered surface per group of related rows; rows inside are separated by hairlines, never nested cards. */
export function Panel({ children, className = "", slot, glow = false }: { children?: ReactNode; className?: string; slot?: string; glow?: boolean }) {
  return <div data-slot={slot || "panel"} data-glow={glow ? "true" : undefined} className={cn("ml-surface divide-y divide-sub-edge", className)}>{children}</div>
}

/** A setting: label and hint on the left, the control on the right; stacked on narrow pages. */
export function SettingRow({ label, hint, children, className = "" }: { label: ReactNode; hint?: ReactNode; children?: ReactNode; className?: string }) {
  return (
    <div className={cn("grid items-center gap-x-6 gap-y-2 px-4 py-3 sm:px-5 md:grid-cols-[minmax(0,1fr)_minmax(14rem,18rem)]", className)}>
      <div className="min-w-0 space-y-1">
        {label}
        {hint}
      </div>
      {children ? <div className="min-w-0">{children}</div> : null}
    </div>
  )
}
