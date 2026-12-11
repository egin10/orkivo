import { useEffect, useState } from "react";
import { PackageX } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { AlertDialog, AlertDialogContent } from "@/components/ui/dialog";
import { api, friendlyError, type UninstallInfo } from "@/ipc";

/** Settings → General: removes Orkivo the way it was installed; data only when the user ticks it. */
export function UninstallCard() {
  const [info, setInfo] = useState<UninstallInfo | null>(null);
  const [open, setOpen] = useState(false);
  const [deleteData, setDeleteData] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => void api.uninstallInfo().then(setInfo, () => {}), []);

  const uninstall = async () => {
    setBusy(true);
    setError(null);
    try {
      if (deleteData) {
        await api.deleteAllData("DELETE");
        localStorage.clear();
      }
      await api.uninstallApp(deleteData);
    } catch (e) {
      setOpen(false);
      setError(friendlyError(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2"><PackageX aria-hidden className="size-4" /> Uninstall Orkivo</CardTitle>
        <CardDescription>Removes Orkivo from this computer. Claude Code, Codex and their accounts are not touched.</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-3 text-sm">
        {info?.method === "manual" ? (
          <p>{info.detail}</p>
        ) : (
          <AlertDialog.Root open={open} onOpenChange={(o) => (setOpen(o), setDeleteData(false), setError(null))}>
            <div>
              <AlertDialog.Trigger render={<Button variant="destructive" disabled={!info} />}>
                <PackageX aria-hidden /> Uninstall Orkivo…
              </AlertDialog.Trigger>
            </div>
            <AlertDialogContent
              title="Uninstall Orkivo?"
              description={info?.method === "uninstaller"
                ? "Orkivo runs its Windows uninstaller and quits."
                : "Orkivo deletes its program files and quits."}
            >
              {info?.method === "remove" && <pre className="overflow-x-auto bg-muted p-2 text-xs">{info.detail}</pre>}
              <label className="flex items-start gap-2 text-sm">
                <input type="checkbox" className="mt-1" checked={deleteData} onChange={(e) => setDeleteData(e.target.checked)} />
                <span>Also delete Orkivo's data: workspaces, chats, database connections and settings. Your documents and provider logins are kept.</span>
              </label>
              <div className="flex justify-end gap-2">
                <AlertDialog.Close render={<Button variant="ghost" />} disabled={busy}>Cancel</AlertDialog.Close>
                <Button variant="destructive" disabled={busy} onClick={() => void uninstall()}>
                  {deleteData ? "Uninstall and delete data" : "Uninstall"}
                </Button>
              </div>
            </AlertDialogContent>
          </AlertDialog.Root>
        )}
        {error && <p role="alert" className="text-destructive">{error}</p>}
      </CardContent>
    </Card>
  );
}
