import type { ComponentProps, ReactNode } from "react"
import { ChevronDown } from "lucide-react"
import { cn } from "@/lib/utils"

/** A native disclosure keeps its keyboard behavior and turns the whole header into the target. */
export function DisclosureSummary({ icon, hint, children, className, ...props }: ComponentProps<"summary"> & { icon?: ReactNode; hint?: ReactNode }) {
  return (
    <summary data-slot="disclosure-summary" className={cn("flex min-h-11 w-full cursor-pointer list-none items-center gap-3 rounded-[var(--disclosure-radius,inherit)] bg-accent/10 px-3 py-2.5 text-sm font-medium text-foreground hover:bg-accent/35 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring [&::-webkit-details-marker]:hidden", className)} {...props}>
      {icon ? <span className="ml-sub flex size-7 shrink-0 items-center justify-center rounded-lg text-ring [&_svg]:size-4" aria-hidden="true">{icon}</span> : null}
      <span className="flex min-w-0 flex-1 flex-wrap items-baseline gap-x-3 gap-y-0.5"><span data-slot="disclosure-title">{children}</span>{hint ? <span className="text-xs font-normal leading-5 text-muted-foreground">{hint}</span> : null}</span>
      <ChevronDown data-slot="disclosure-chevron" className="size-4 shrink-0 text-muted-foreground" aria-hidden="true"/>
    </summary>
  )
}
