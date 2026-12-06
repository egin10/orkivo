import type { ReactNode } from "react";
import { History, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";

export function SideDrawer({ title, label, icon, open, onOpenChange, children, wide = false }: {
  title: string;
  label: string;
  icon: ReactNode;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  wide?: boolean;
  children: ReactNode;
}) {
  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Trigger render={<Button variant="outline" size="icon" aria-label={label} title={label} />}>
        {icon}
      </Dialog.Trigger>
      <Dialog.Portal>
        <Dialog.Backdrop className="fixed inset-0 z-40 bg-black/40" />
        <Dialog.Popup className={`fixed inset-y-0 right-0 z-50 flex ${wide ? "w-[max(75vw,min(38rem,100vw))]" : "w-[min(38rem,100vw)]"} flex-col border-l-2 bg-popover text-popover-foreground shadow-[-4px_0_0_var(--neo-shadow)] outline-none motion-safe:transition-transform motion-safe:data-starting-style:translate-x-full motion-safe:data-ending-style:translate-x-full`}>
          <header className="flex items-center justify-between gap-3 border-b-2 px-4 py-3">
            <Dialog.Title className="font-heading text-base font-semibold">{title}</Dialog.Title>
            <Dialog.Close render={<Button variant="ghost" size="icon" aria-label={`Close ${label.toLowerCase()}`} />}>
              <X aria-hidden />
            </Dialog.Close>
          </header>
          <div className="min-h-0 flex-1 overflow-auto p-4">{children}</div>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}


export function HistoryDrawer(props: Omit<Parameters<typeof SideDrawer>[0], "icon" | "label">) {
  return <SideDrawer {...props} label="History" icon={<History aria-hidden />} />;
}
