import * as React from "react"
import {Check,Minus} from "lucide-react"
import {Checkbox as CheckboxPrimitive} from "radix-ui"
import {cn} from "@/lib/utils"

/** Reference checkbox: square outline, a checkmark when selected, and Radix keyboard/label semantics. */
export function Checkbox({className,...props}:React.ComponentProps<typeof CheckboxPrimitive.Root>) {
  return <CheckboxPrimitive.Root data-slot="checkbox" className={cn("inline-flex size-4 shrink-0 items-center justify-center rounded-[4px] border border-input bg-(--sub-to) text-primary-foreground shadow-[inset_0_1px_0_var(--rim-inner)] outline-none data-[state=checked]:border-primary data-[state=checked]:bg-linear-to-b data-[state=checked]:from-(--primary-from) data-[state=checked]:to-(--primary-to) data-[state=indeterminate]:border-primary data-[state=indeterminate]:bg-linear-to-b data-[state=indeterminate]:from-(--primary-from) data-[state=indeterminate]:to-(--primary-to) disabled:cursor-not-allowed disabled:opacity-50",className)} {...props}>
    <CheckboxPrimitive.Indicator data-slot="checkbox-indicator" className="flex items-center justify-center">{props.checked==="indeterminate"?<Minus className="size-3" aria-hidden="true"/>:<Check className="size-3" aria-hidden="true"/>}</CheckboxPrimitive.Indicator>
  </CheckboxPrimitive.Root>
}
