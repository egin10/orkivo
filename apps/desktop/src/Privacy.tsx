import { useEffect, useState } from "react";
import { Download, ShieldCheck, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { AlertDialog, AlertDialogContent } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { api, friendlyError } from "@/ipc";

/** What Orkivo keeps, what leaves the computer, and controls to export or delete it. */
export function PrivacyCard() {
  const [folder, setFolder] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => void api.dataFolder().then(setFolder, () => {}), []);

  const exportAll = () => {
    setStatus(null);
    setError(null);
    api.exportAllHistory().then((dir) => dir && setStatus(`History exported to ${dir}`), (e) => setError(friendlyError(e)));
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2"><ShieldCheck aria-hidden className="size-4" /> Privacy and your data</CardTitle>
        <CardDescription>Orkivo sends no usage data or telemetry anywhere.</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-3 text-sm">
        <ul className="list-disc space-y-1 pl-5">
          <li>
            <span className="font-medium">Stored on this computer:</span> workspaces, conversations, the names and fingerprints of approved documents (not their content), and where you saved Markdown files
            {folder && <> — in <span className="break-all font-mono text-xs">{folder}</span></>}. Your API key is in the system password store.
          </li>
          <li>
            <span className="font-medium">Sent to Anthropic:</span> your messages, the documents you approve, and the earlier turns of that conversation, each time you send.
          </li>
          <li>
            <span className="font-medium">Kept by Anthropic:</span> decided by Anthropic's own policy (see anthropic.com/legal), not by Orkivo. Deleting here does not delete anything at Anthropic.
          </li>
        </ul>
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" onClick={exportAll}><Download aria-hidden /> Export all history</Button>
          <DeleteAll onError={setError} />
        </div>
        {status && <p role="status" className="break-all">{status}</p>}
        {error && <p role="alert" className="text-destructive">{error}</p>}
      </CardContent>
    </Card>
  );
}

function DeleteAll({ onError }: { onError: (e: string | null) => void }) {
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState("");
  const remove = () =>
    api.deleteAllData(typed).then(
      () => {
        localStorage.clear(); // mode and other UI settings: back to first run
        window.location.reload();
      },
      (e) => (setOpen(false), onError(friendlyError(e))),
    );
  return (
    <AlertDialog.Root open={open} onOpenChange={(o) => (setOpen(o), setTyped(""), onError(null))}>
      <AlertDialog.Trigger render={<Button variant="destructive" />}>
        <Trash2 aria-hidden /> Delete all Orkivo data
      </AlertDialog.Trigger>
      <AlertDialogContent
        title="Delete all Orkivo data?"
        description="Removes every workspace, conversation and setting from Orkivo, and the saved API key. Your documents, exported files and other apps' data are not touched. This cannot be undone."
      >
        <Input aria-label="Type DELETE to confirm" placeholder="Type DELETE to confirm" value={typed} onChange={(e) => setTyped(e.target.value)} />
        <div className="flex justify-end gap-2">
          <AlertDialog.Close render={<Button variant="ghost" />}>Cancel</AlertDialog.Close>
          <Button variant="destructive" disabled={typed !== "DELETE"} onClick={remove}>Delete everything</Button>
        </div>
      </AlertDialogContent>
    </AlertDialog.Root>
  );
}
