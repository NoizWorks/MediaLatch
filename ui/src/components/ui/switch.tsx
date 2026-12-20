"use client"

import * as React from "react"
import { cn } from "@/lib/utils"
import { Switch as SwitchPrimitive } from "radix-ui"

function Switch({
  className,
  size = "default",
  ...props
}: React.ComponentProps<typeof SwitchPrimitive.Root> & {
  size?: "sm" | "default"
}) {
  return (
    <SwitchPrimitive.Root
      data-slot="switch"
      data-size={size}
      className={cn(
        "peer group/switch inline-flex shrink-0 items-center rounded-full border border-(--line-strong) shadow-[inset_0_1px_2px_var(--rim-recessed)] transition-[background-color,border-color,color,opacity] duration-130 ease-(--motion-enter) outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-50 data-[size=default]:h-6 data-[size=default]:w-11 data-[size=sm]:h-4 data-[size=sm]:w-7 data-[state=checked]:border-transparent data-[state=checked]:bg-primary data-[state=checked]:bg-linear-to-b data-[state=checked]:from-(--primary-from) data-[state=checked]:to-(--primary-to) data-[state=unchecked]:bg-(--track)",
        className
      )}
      {...props}
    >
      <SwitchPrimitive.Thumb
        data-slot="switch-thumb"
        className={cn(
          "pointer-events-none block rounded-full bg-foreground ring-0 transition-transform duration-130 ease-(--motion-enter) shadow-[inset_0_1px_0_var(--rim-top),0_1px_3px_rgb(0_0_0/0.35)] group-data-[size=default]/switch:size-[18px] group-data-[size=sm]/switch:size-3 data-[state=checked]:translate-x-[22px] data-[state=unchecked]:translate-x-[2px] group-data-[size=sm]/switch:data-[state=checked]:translate-x-3.5 data-[state=checked]:bg-primary-foreground"
        )}
      />
    </SwitchPrimitive.Root>
  )
}

export { Switch }
