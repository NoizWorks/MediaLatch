import type { ComponentProps } from "react"
import { Tooltip as RadixTooltip } from "radix-ui"

import { cn } from "@/lib/utils"

export const Tooltip = RadixTooltip.Root
export const TooltipTrigger = RadixTooltip.Trigger

export function TooltipProvider(props: ComponentProps<typeof RadixTooltip.Provider>) {
  return <RadixTooltip.Provider delayDuration={300} {...props} />
}

export function TooltipContent({ children, className, sideOffset = 6, ...props }: ComponentProps<typeof RadixTooltip.Content>) {
  return (
    <RadixTooltip.Portal>
      <RadixTooltip.Content
        data-slot="tooltip-content"
        data-floating-motion=""
        sideOffset={sideOffset}
        className={cn("ml-floating-surface z-50 max-w-xs wrap-break-word border px-2.5 py-1.5 text-xs leading-[18px] text-popover-foreground", className)}
        {...props}
      >
        {children}
        <RadixTooltip.Arrow data-slot="tooltip-arrow" className="fill-popover" />
      </RadixTooltip.Content>
    </RadixTooltip.Portal>
  )
}
