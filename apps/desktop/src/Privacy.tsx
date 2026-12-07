import { useEffect, useState } from "react";
import { ShieldCheck, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { AlertDialog, AlertDialogContent } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { api, friendlyError } from "@/ipc";

/** What Orkivo keeps, what leaves the computer, and controls to export or delete it. */
export function PrivacyCard() {
  const [folder, setFolder] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => void api.dataFolder().then(setFolder, () => {}), []);

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2"><ShieldCheck aria-hidden className="size-4" /> Privacy and your data</CardTitle>
        <CardDescription>Orkivo sends no usage data or telemetry anywhere.</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-3 text-sm">
        <ul className="list-disc space-y-1 pl-5">
          <li>
            <span className="font-medium">Stored on this computer:</span> workspaces, session history, chats and settings
            {folder && <> — in <span className="break-all font-mono text-xs">{folder}</span></>}. Provider logins stay in each provider's own folder.
          </li>
          <li>
            <span className="font-medium">Sent to the provider:</span> agents and chats run Claude Code or Codex with the account you choose; what they send (your messages, and files they read) goes to Anthropic or OpenAI as with those tools on their own.
          </li>
          <li>
            <span className="font-medium">Kept by the provider:</span> decided by Anthropic's or OpenAI's own policy, not by Orkivo. Deleting here does not delete anything at the provider.
          </li>
        </ul>
        <div className="flex flex-wrap gap-2">
          <DeleteAll onError={setError} />
        </div>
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
        localStorage.clear(); // Reset local UI settings to their defaults.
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
        description="Removes every workspace, chat and setting from Orkivo. Your documents, chat folders you chose, provider logins and other apps' data are not touched. This cannot be undone."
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
