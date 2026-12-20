import { createContext, useCallback, useContext, useId, useMemo, useState } from "react"
import { Collapsible as CollapsiblePrimitive, Slot } from "radix-ui"

const CollapsibleContext = createContext<{ contentId: string; open: boolean; disabled: boolean } | null>(null)

function Collapsible({
  open,
  defaultOpen = false,
  disabled,
  onOpenChange,
  ...props
}: React.ComponentProps<typeof CollapsiblePrimitive.Root>) {
  const id = useId(), contentId = `radix-${id}`
  const [uncontrolledOpen, setUncontrolledOpen] = useState(defaultOpen)
  const currentOpen = open ?? uncontrolledOpen
  const changeOpen = useCallback((next: boolean) => {
    if (open === undefined) setUncontrolledOpen(next)
    onOpenChange?.(next)
  }, [open, onOpenChange])
  const context = useMemo(() => ({ contentId, open: currentOpen, disabled: !!disabled }), [contentId, currentOpen, disabled])
  return <CollapsibleContext.Provider value={context}>
    <CollapsiblePrimitive.Root data-slot="collapsible" open={currentOpen} disabled={disabled} onOpenChange={changeOpen} {...props} />
  </CollapsibleContext.Provider>
}

function CollapsibleTrigger({
  ...props
}: React.ComponentProps<typeof CollapsiblePrimitive.CollapsibleTrigger>) {
  const context = useContext(CollapsibleContext)
  return (
    <CollapsiblePrimitive.CollapsibleTrigger
      data-slot="collapsible-trigger"
      aria-controls={context?.open ? context.contentId : undefined}
      {...props}
    />
  )
}

function CollapsibleContent({
  children,
  ...props
}: React.ComponentProps<typeof CollapsiblePrimitive.CollapsibleContent>) {
  const context = useContext(CollapsibleContext)
  if (props.forceMount && typeof props.hidden === "boolean") {
    if (!context) throw new Error("CollapsibleContent must be inside Collapsible")
    const { hidden, forceMount: _forceMount, asChild, ...mountedProps } = props
    const Panel = asChild ? Slot.Root : "div"
    const body = <div data-slot="collapsible-body">{children}</div>
    return (
      <Panel data-slot="collapsible-content" id={context.contentId} data-state={context.open ? "open" : "closed"} data-disabled={context.disabled ? "" : undefined} {...mountedProps} data-preserve-content="" inert={hidden} aria-hidden={hidden}>
        <div data-slot="collapsible-grid">{body}</div>
      </Panel>
    )
  }
  return (
    <CollapsiblePrimitive.CollapsibleContent data-slot="collapsible-content" id={context?.contentId} {...props}>{children}</CollapsiblePrimitive.CollapsibleContent>
  )
}

export { Collapsible, CollapsibleTrigger, CollapsibleContent }
