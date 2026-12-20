import * as React from "react"
import { cva, type VariantProps } from "class-variance-authority"
import { cn } from "@/lib/utils"

const alertVariants = cva(
  "relative grid w-full grid-cols-[0_1fr] items-start gap-y-0.5 rounded-xl border px-3.5 py-2.5 text-sm shadow-[inset_0_1px_0_var(--rim-inner)] [&>svg]:size-4 [&>svg]:translate-y-0.5 [&>svg]:text-current",
  {
    variants: {
      variant: {
        default: "border-sub-edge bg-muted text-foreground",
        destructive:
          "border-danger/40 bg-danger/10 text-danger [&>[data-slot=alert-description]]:text-danger [&>svg]:text-current",
      },
    },
    defaultVariants: {
      variant: "default",
    },
  }
)

function Alert({
  className,
  variant,
  children,
  ...props
}: React.ComponentProps<"div"> & VariantProps<typeof alertVariants>) {
  const hasSvg = React.Children.toArray(children).some(
    child => React.isValidElement(child) && child.type !== AlertDescription && (child.type === "svg" || (typeof child.type !== "string" && child.type !== React.Fragment))
  )
  return (
    <div
      data-slot="alert"
      role="alert"
      className={cn(alertVariants({ variant }), hasSvg && "grid-cols-[calc(var(--spacing)*4)_1fr] gap-x-3", className)}
      {...props}
    >{children}</div>
  )
}

function AlertDescription({
  className,
  ...props
}: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="alert-description"
      className={cn(
        "col-start-2 grid justify-items-start gap-1 text-sm text-muted-foreground [&_p]:leading-relaxed",
        className
      )}
      {...props}
    />
  )
}

export { Alert, AlertDescription }
