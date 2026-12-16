import * as React from "react"
import { Dialog as DialogPrimitive } from "radix-ui"
import { X } from "lucide-react"
import { cn } from "@/lib/utils"

const Dialog = DialogPrimitive.Root
const DialogClose = DialogPrimitive.Close

const dialogLayout = "fixed top-1/2 left-1/2 z-50 grid max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-md -translate-x-1/2 -translate-y-1/2 gap-5 overflow-y-auto rounded-xl border bg-background p-6 text-foreground shadow-lg outline-none sm:p-8"
const closeLayout = "absolute top-3 right-3 grid size-11 place-items-center rounded-md text-muted-foreground transition-colors outline-none hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50"

// A portal rendered in the editor iframe must keep focus, the backdrop and Escape inside
// that document. Native modal dialogs do that without locking the surrounding editor.
export function PreviewDialog({ children, className, closeLabel, onDismiss, locked = false, ...props }) {
  const ref = React.useRef(null)
  React.useLayoutEffect(() => {
    const dialog = ref.current
    dialog.showModal()
    return () => dialog.close()
  }, [])
  return <dialog ref={ref} role="dialog" data-slot="dialog-content"
    className={cn(dialogLayout, "m-0 backdrop:bg-black/60", className)}
    onCancel={event => { event.preventDefault(); if (!locked) onDismiss() }}
    onClick={event => {
      if (locked || event.target !== event.currentTarget) return
      const rect = event.currentTarget.getBoundingClientRect()
      if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) onDismiss()
    }} {...props}>
    {children}
    <button type="button" className={closeLayout} aria-label={closeLabel} disabled={locked} onClick={onDismiss}>
      <X className="size-5" aria-hidden="true" />
    </button>
  </dialog>
}

function DialogContent({ className, children, closeLabel = "Cerrar", ...props }) {
  return (
    <DialogPrimitive.Portal>
      <DialogPrimitive.Overlay
        data-slot="dialog-overlay"
        className="fixed inset-0 z-50 bg-black/60 data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=closed]:animate-out data-[state=closed]:fade-out-0"
      />
      <DialogPrimitive.Content
        data-slot="dialog-content"
        className={cn(
          dialogLayout,
          "data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=open]:zoom-in-95 data-[state=closed]:animate-out data-[state=closed]:fade-out-0 motion-reduce:animate-none",
          className
        )}
        {...props}
      >
        {children}
        <DialogPrimitive.Close
          className={closeLayout}
          aria-label={closeLabel}
        >
          <X className="size-5" aria-hidden="true" />
        </DialogPrimitive.Close>
      </DialogPrimitive.Content>
    </DialogPrimitive.Portal>
  )
}

function DialogTitle({ className, ...props }) {
  return <DialogPrimitive.Title data-slot="dialog-title" className={cn("text-2xl font-semibold tracking-tight", className)} {...props} />
}

function DialogDescription({ className, ...props }) {
  return <DialogPrimitive.Description data-slot="dialog-description" className={cn("leading-7 text-muted-foreground", className)} {...props} />
}

export { Dialog, DialogClose, DialogContent, DialogTitle, DialogDescription }
