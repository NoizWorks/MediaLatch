import { isMotionReduced, MOTION_CHANGE } from "@/core/motion.js"
import * as React from "react"
import { cva, type VariantProps } from "class-variance-authority"
import { cn } from "@/lib/utils"
import { Slot } from "radix-ui"
import { useI18n } from "@/hooks/use-i18n"

const buttonVariants = cva(
  "inline-flex shrink-0 items-center justify-center gap-2 rounded-full text-sm font-medium whitespace-nowrap transition-[color,background-color,border-color,box-shadow,opacity,transform,--tw-gradient-from,--tw-gradient-to] duration-(--motion-fast) ease-(--motion-enter) outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:pointer-events-none disabled:opacity-50 aria-invalid:border-destructive aria-invalid:ring-destructive/20 dark:aria-invalid:ring-destructive/40 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
  {
    variants: {
      variant: {
        // Tactile Instrument press physics (scale 0.97 gated under full motion in index.css) + top specular rim.
        default: "bg-primary bg-linear-to-b from-(--primary-from) to-(--primary-to) font-semibold text-primary-foreground shadow-[inset_0_1px_0_var(--rim-top),var(--shadow-sm)] hover:shadow-[inset_0_1px_0_rgb(255_255_255/0.24),0_8px_18px_-8px_var(--primary)] active:shadow-[inset_0_1px_2px_rgb(0_0_0/0.25)]",
        destructive:
          "bg-destructive text-white shadow-[inset_0_1px_0_rgb(255_255_255/0.16),var(--shadow-sm)] hover:bg-destructive/90 active:shadow-[inset_0_1px_2px_rgb(0_0_0/0.25)] focus-visible:ring-destructive/20 dark:bg-destructive/60 dark:focus-visible:ring-destructive/40",
        outline:
          "border border-border bg-secondary text-secondary-foreground shadow-[inset_0_1px_0_var(--rim-inner),var(--shadow-sm)] hover:border-(--select-edge) hover:bg-accent hover:text-accent-foreground hover:shadow-[inset_0_1px_0_var(--rim-top),0_6px_14px_-10px_var(--ring)] active:bg-selected active:shadow-[inset_0_1px_2px_rgb(0_0_0/0.22)]",
        secondary:
          "border border-(--line-hairline) bg-secondary text-secondary-foreground shadow-[inset_0_1px_0_var(--rim-inner)] hover:bg-accent hover:shadow-[0_6px_14px_-10px_var(--ring)] active:bg-selected active:shadow-[inset_0_1px_2px_rgb(0_0_0/0.22)]",
        ghost:
          "text-muted-foreground hover:bg-accent hover:text-accent-foreground active:bg-selected active:shadow-[inset_0_1px_2px_rgb(0_0_0/0.18)]",
        link: "text-primary underline-offset-4 hover:underline active:opacity-70",
      },
      size: {
        default: "h-9 px-4 py-2",
        xs: "h-6 gap-1 rounded-full px-2.5 text-xs [&_svg:not([class*='size-'])]:size-3",
        sm: "h-8 gap-1.5 rounded-full px-3",
        lg: "h-10 rounded-full px-6",
        icon: "size-9 rounded-full",
        "icon-xs": "size-6 rounded-full [&_svg:not([class*='size-'])]:size-3",
        "icon-sm": "size-8 rounded-full",
        "icon-lg": "size-10 rounded-full",
      },
    },
    defaultVariants: {
      variant: "default",
      size: "default",
    },
  }
)

/** A changed action label settles once; initial labels and progress rerenders stay quiet. */
function ButtonLabel({ children }: { children: string | number }) {
  const { lang } = useI18n()
  const node = React.useRef<HTMLSpanElement>(null), previous = React.useRef({ children, lang })
  React.useLayoutEffect(() => {
    // Language changes already fade the page, including a quiet initial language read.
    const changed = previous.current.children !== children && previous.current.lang === lang
    previous.current = { children, lang }
    const label = node.current, doc = label?.ownerDocument, view = doc?.defaultView
    if (!changed || !label || !view || doc?.hidden || isMotionReduced(view.document) ||
      label.closest('[hidden], [inert], :disabled, [aria-disabled="true"]') || !label.animate) return
    const animation = label.animate([{ opacity: .35, transform: 'translateY(3px)' }, { opacity: 1, transform: 'none' }], { duration: 180, easing: 'cubic-bezier(0.16, 1, 0.3, 1)' })
    const detach = () => { doc.removeEventListener(MOTION_CHANGE, stop); doc.removeEventListener('visibilitychange', stop) }
    const stop = () => { animation.cancel(); detach() }
    animation.onfinish = detach
    animation.oncancel = detach
    doc.addEventListener(MOTION_CHANGE, stop)
    doc.addEventListener('visibilitychange', stop)
    return stop
  }, [children, lang])
  return <span ref={node} data-slot="button-label">{children}</span>
}

// Adjacent text was one anonymous flex item; keep its punctuation and spacing together.
function buttonLabels(children: React.ReactNode) {
  const parts = React.Children.toArray(children), content: React.ReactNode[] = []
  for (let i = 0; i < parts.length; i++) {
    const child = parts[i]
    if (typeof child !== 'string' && typeof child !== 'number') { content.push(child); continue }
    const start = i
    let text = String(child)
    while (typeof parts[i + 1] === 'string' || typeof parts[i + 1] === 'number') text += parts[++i]
    content.push(<ButtonLabel key={`label-${start}`}>{text}</ButtonLabel>)
  }
  return content
}

const ICON_PAD: Record<string, string> = { default: "px-3", xs: "px-1.5", sm: "px-2.5", lg: "px-4" }

function hasDirectIcon(children: React.ReactNode, asChild: boolean) {
  const target = asChild && React.isValidElement<{ children?: React.ReactNode }>(children) ? children.props.children : children
  return React.Children.toArray(target).some(
    child => React.isValidElement(child) && (child.type === "svg" || (typeof child.type !== "string" && child.type !== React.Fragment))
  )
}

function Button({
  className,
  variant = "default",
  size = "default",
  asChild = false,
  children,
  ...props
}: React.ComponentProps<"button"> &
  VariantProps<typeof buttonVariants> & {
    asChild?: boolean
  }) {
  const Comp = asChild ? Slot.Root : "button"
  const iconPad = size && ICON_PAD[size] && hasDirectIcon(children, asChild) ? ICON_PAD[size] : undefined

  return (
    <Comp
      data-slot="button"
      data-variant={variant}
      data-size={size}
      className={cn(buttonVariants({ variant, size }), iconPad, className)}
      {...props}
    >{asChild ? children : buttonLabels(children)}</Comp>
  )
}

export { Button, buttonVariants }
