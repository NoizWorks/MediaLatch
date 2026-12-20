import { useEffect, useRef, useState, type PointerEvent, type ReactNode } from "react"
import { CircleHelp } from "lucide-react"

import { Button } from "@/components/ui/button"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { cn } from "@/lib/utils"

export type HelpTipProps = {
  label: string
  children: ReactNode
  triggerSlot?: string
  contentSlot?: string
  scrollable?: boolean
  side?: "top" | "bottom" | "left" | "right"
  align?: "start" | "center" | "end"
  interactive?: boolean
  theme?: string
  triggerClassName?: string
  contentClassName?: string
  labelledBy?: string
  contentAriaLabel?: string
}

/**
 * Unified `[?]` help control across the extension:
 * - Default mode uses Radix Tooltip with hover, focus, Escape, and explicit click/tap toggle.
 * - `interactive` mode uses Radix Popover (dialog semantics, `aria-expanded`, safe for links/lists).
 * Both modes share the exact same trigger geometry, hover/open surface fill, and glass bubble style.
 */
export function HelpTip({
  label,
  children,
  triggerSlot = "embed-help",
  contentSlot,
  scrollable = false,
  side = "bottom",
  align = "start",
  interactive = false,
  theme,
  triggerClassName,
  contentClassName,
  labelledBy,
  contentAriaLabel,
}: HelpTipProps) {
  const [open, setOpen] = useState(false)
  const wasOpen = useRef(false)
  const trigger = useRef<HTMLButtonElement>(null)
  const content = useRef<HTMLDivElement>(null)
  const leaveTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)

  const cancelLeave = () => clearTimeout(leaveTimer.current)
  const checkLeave = (e: PointerEvent) => {
    if (e.pointerType !== "mouse") return
    cancelLeave()
    leaveTimer.current = setTimeout(() => {
      if (!trigger.current?.matches(":hover, :focus-visible") && !content.current?.matches(":hover")) setOpen(false)
    }, 180)
  }

  useEffect(() => () => clearTimeout(leaveTimer.current), [])
  useEffect(() => {
    if (!open) clearTimeout(leaveTimer.current)
  }, [open])

  if (interactive) {
    return (
      <Popover>
        <PopoverTrigger asChild>
          <Button
            type="button"
            variant="ghost"
            size="icon-xs"
            aria-label={label}
            data-slot={triggerSlot}
            className={cn(
              "ml-help-trigger self-center data-[state=open]:text-ring pointer-coarse:size-11",
              triggerClassName
            )}
          >
            <CircleHelp className="size-4" aria-hidden="true" />
          </Button>
        </PopoverTrigger>
        <PopoverContent
          data-slot={contentSlot ?? "popover-content"}
          data-theme={theme}
          aria-labelledby={labelledBy}
          aria-label={labelledBy ? contentAriaLabel : contentAriaLabel || label}
          side={side}
          align={align}
          sideOffset={6}
          collisionPadding={8}
          className={cn("ml-help-surface text-xs leading-[18px]", contentClassName)}
        >
          {children}
        </PopoverContent>
      </Popover>
    )
  }

  return (
    <Tooltip open={open} onOpenChange={setOpen}>
      <TooltipTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="icon-xs"
          aria-label={label}
          data-slot={triggerSlot}
          className={cn(
            "ml-help-trigger self-center not-data-[state=closed]:text-ring pointer-coarse:size-11",
            triggerClassName
          )}
          ref={trigger}
          onPointerEnter={cancelLeave}
          onPointerLeave={checkLeave}
          onPointerDown={() => {
            wasOpen.current = open
          }}
          onClick={(e) => {
            e.preventDefault()
            setOpen(!(e.detail ? wasOpen.current : open))
          }}
          onKeyDown={
            scrollable
              ? (e) => {
                  const area = content.current?.querySelector<HTMLElement>('[data-slot="help-scroll"]')
                  if (!open || !area || area.scrollHeight <= area.clientHeight) return
                  const moves: Partial<Record<string, number>> = {
                    ArrowUp: -36,
                    ArrowDown: 36,
                    PageUp: -area.clientHeight,
                    PageDown: area.clientHeight,
                  }
                  const delta = moves[e.key]
                  if (delta === undefined) return
                  e.preventDefault()
                  area.scrollTop += delta
                }
              : undefined
          }
        >
          <CircleHelp className="size-4" aria-hidden="true" />
        </Button>
      </TooltipTrigger>
      <TooltipContent
        data-slot={contentSlot ?? "tooltip-content"}
        data-theme={theme}
        ref={content}
        onPointerEnter={cancelLeave}
        onPointerLeave={checkLeave}
        side={side}
        align={align}
        collisionPadding={8}
        className={cn(
          "ml-help-surface max-w-[min(26rem,var(--radix-tooltip-content-available-width))] leading-[18px]",
          contentClassName
        )}
      >
        {scrollable ? (
          <div
            data-slot="help-scroll"
            className="max-h-[calc(var(--radix-tooltip-content-available-height)-14px)] overflow-y-auto overscroll-contain"
          >
            {children}
          </div>
        ) : (
          children
        )}
      </TooltipContent>
    </Tooltip>
  )
}
