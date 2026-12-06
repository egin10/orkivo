import { useEffect, useState, type FormEvent } from "react";
import { CircleCheck, KeyRound } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { api, friendlyError } from "@/ipc";

/**
 * Write-only: the key goes to the OS credential store and is never read back into the UI.
 * `guide` adds first-run steps for people who have never used an API key.
 */
export function ApiKeyCard({ guide = false, onSaved }: { guide?: boolean; onSaved?: () => void }) {
  const [has, setHas] = useState<boolean | null>(null);
  const [key, setKey] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [checking, setChecking] = useState(false);
  useEffect(() => void api.hasApiKey().then(setHas, (e) => setError(friendlyError(e))), []);

  const check = async () => {
    setError(null);
    setStatus(null);
    setChecking(true);
    try {
      await api.checkApiKey();
      setStatus("The key works. You can start a conversation.");
      // Only a working key closes the first-run card, so a rejected key's reason stays visible.
      onSaved?.();
    } catch (e) {
      setError(friendlyError(e));
    } finally {
      setChecking(false);
    }
  };
  const save = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setStatus(null);
    try {
      await api.setApiKey(key);
      setKey("");
      setHas(true);
      await check();
    } catch (e) {
      setError(friendlyError(e));
    }
  };
  const remove = () => {
    setStatus(null);
    api.deleteApiKey().then(() => setHas(false), (e) => setError(friendlyError(e)));
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <KeyRound aria-hidden className="size-4" /> Anthropic API key
          {has && <Badge variant="secondary">Key saved</Badge>}
        </CardTitle>
        <CardDescription>
          Orkivo uses your own key to talk to Claude. Use is billed to your Anthropic account. The key is kept in your computer's password store, never in Orkivo's files, and cannot be shown again.
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-3 text-sm">
        {guide && !has && (
          <ol className="list-decimal space-y-1 pl-5 text-muted-foreground">
            <li>In your web browser, open <span className="font-medium text-foreground">console.anthropic.com</span> and sign in or create an account.</li>
            <li>Add credit under Billing if the account has none.</li>
            <li>Go to <span className="font-medium text-foreground">API keys</span>, create a key and copy it.</li>
            <li>Paste it below and press Save. Orkivo then checks it without using any credit.</li>
          </ol>
        )}
        <form onSubmit={save} className="flex flex-wrap gap-2">
          <Input
            type="password"
            autoComplete="off"
            aria-label="Anthropic API key"
            className="min-w-56 flex-1"
            placeholder={has ? "Replace the saved key" : "Paste your API key"}
            value={key}
            onChange={(e) => setKey(e.target.value)}
          />
          <Button type="submit" disabled={!key.trim()}>Save</Button>
          {has && (
            <>
              <Button type="button" variant="outline" disabled={checking} onClick={check}>
                {checking ? "Checking…" : "Check key"}
              </Button>
              <Button type="button" variant="outline" onClick={remove}>Remove</Button>
            </>
          )}
        </form>
        {status && (
          <p role="status" className="flex items-center gap-2">
            <CircleCheck aria-hidden className="size-4 text-success" /> {status}
          </p>
        )}
        {error && <p role="alert" className="text-destructive">{error}</p>}
      </CardContent>
    </Card>
  );
}
