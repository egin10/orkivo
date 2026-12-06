import type { ReactNode } from "react"
import { Dialog } from "@base-ui/react/dialog"
import { AlertDialog } from "@base-ui/react/alert-dialog"

// Base UI handles focus trap, Escape, and returning focus to the trigger on close.
const backdrop = "fixed inset-0 z-40 bg-black/40"
const popup =
  "fixed top-1/2 left-1/2 z-50 flex w-[min(28rem,calc(100vw-2rem))] -translate-x-1/2 -translate-y-1/2 max-h-[calc(100dvh-2rem)] flex-col gap-3 overflow-auto neo-surface rounded-xl bg-popover p-5 text-popover-foreground outline-none"

type ContentProps = { title: string; description?: ReactNode; children: ReactNode }

function DialogContent({ title, description, children }: ContentProps) {
  return (
    <Dialog.Portal>
      <Dialog.Backdrop className={backdrop} />
      <Dialog.Popup className={popup}>
        <Dialog.Title className="font-heading text-base font-bold">{title}</Dialog.Title>
        {description && <Dialog.Description className="text-sm text-muted-foreground">{description}</Dialog.Description>}
        {children}
      </Dialog.Popup>
    </Dialog.Portal>
  )
}

function AlertDialogContent({ title, description, children }: ContentProps) {
  return (
    <AlertDialog.Portal>
      <AlertDialog.Backdrop className={backdrop} />
      <AlertDialog.Popup className={popup}>
        <AlertDialog.Title className="font-heading text-base font-bold">{title}</AlertDialog.Title>
        {description && <AlertDialog.Description className="text-sm text-muted-foreground">{description}</AlertDialog.Description>}
        {children}
      </AlertDialog.Popup>
    </AlertDialog.Portal>
  )
}

export { Dialog, AlertDialog, DialogContent, AlertDialogContent }
