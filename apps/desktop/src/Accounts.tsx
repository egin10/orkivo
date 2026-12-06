import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import { Check, FolderOpen, Trash2, UserPlus } from "lucide-react";
import { ApiKeyCard } from "@/ApiKey";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { api, errorMessage, PROVIDERS, type Account, type ProviderKind } from "@/ipc";
import { ModelSelect } from "@/ModelSelect";

export const selectClass = "h-8 border-2 border-input bg-background px-2 text-sm";

/** Named provider logins (ADR 0013). Orkivo keeps only each login's folder and, for Claude, its default model. */
export function Accounts({ providerSetup }: { providerSetup?: ReactNode }) {
  const [items, setItems] = useState<Account[] | null>(null);
  const [provider, setProvider] = useState<ProviderKind>("claudeCode");
  const [name, setName] = useState("");
  const [folder, setFolder] = useState("");
  const [confirm, setConfirm] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const reload = () => api.listAccounts().then(setItems, (e) => setError(errorMessage(e)));
  useEffect(() => void reload(), []);
  const act = (p: Promise<unknown>) => {
    setError(null);
    p.then(reload, (e) => setError(errorMessage(e)));
  };
  const add = (e: FormEvent) => {
    e.preventDefault();
    act(api.addAccount(provider, name.trim(), folder.trim() || null).then(() => (setName(""), setFolder(""))));
  };
  const pick = () => void api.pickFolder().then((d) => d && setFolder(d), (e) => setError(errorMessage(e)));

  return (
    <div className="flex min-h-0 w-full min-w-0 flex-1 flex-col gap-4">
      <Card className="shrink-0">
        <CardHeader>
          <CardTitle>Add an account</CardTitle>
          <CardDescription>
            Each account is a separate login with its own settings, Skills and plugins. After adding it, start a session with it and
            sign in there (Claude Code: /login). Orkivo never reads your login.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={add} aria-label="Add account" className="flex flex-wrap items-end gap-2">
            <label className="flex flex-col gap-1 text-sm font-medium">
              Provider
              <select aria-label="Provider" className={selectClass} value={provider} onChange={(e) => setProvider(e.target.value as ProviderKind)}>
                {PROVIDERS.map((p) => <option key={p.kind} value={p.kind}>{p.label}</option>)}
              </select>
            </label>
            <label className="flex flex-col gap-1 text-sm font-medium">
              Name
              <Input aria-label="Account name" placeholder="work" value={name} onChange={(e) => setName(e.target.value)} />
            </label>
            <div className="flex min-w-64 flex-1 flex-col gap-1 text-sm font-medium">
              <label htmlFor="account-folder">Existing folder (optional)</label>
              <div className="flex gap-2">
                <Input id="account-folder" aria-label="Account folder" placeholder="Leave empty to create a new one" value={folder} onChange={(e) => setFolder(e.target.value)} />
                <Button type="button" variant="outline" onClick={pick}><FolderOpen aria-hidden /> Choose…</Button>
              </div>
            </div>
            <Button type="submit" disabled={!name.trim()}><UserPlus aria-hidden /> Add</Button>
          </form>
        </CardContent>
      </Card>

      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      <div role="region" aria-label="Provider accounts" tabIndex={0} className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto overscroll-contain p-1">
        {PROVIDERS.map((p) => {
          const mine = items?.filter((a) => a.providerKind === p.kind) ?? [];
          return (
            <Card key={p.kind} className="shrink-0">
              <CardHeader>
                <CardTitle>{p.label} accounts</CardTitle>
                <CardDescription>New {p.label} sessions use the default account unless you pick another one.</CardDescription>
              </CardHeader>
              <CardContent className="flex flex-col gap-2">
                <ul aria-label={`${p.label} accounts`} className="flex flex-col gap-2">
                  {items && mine.length === 0 && (
                    <li className="text-sm text-muted-foreground">No accounts yet. Sessions use the provider's own login ({p.home}).</li>
                  )}
                  {mine.map((a) => (
                    <li key={a.id} className="flex flex-wrap items-center gap-2 border-2 bg-card p-2">
                      <span className="font-medium">{a.name}</span>
                      {a.isDefault && <Badge variant="secondary">default</Badge>}
                      <span className="mr-auto break-all font-mono text-xs text-muted-foreground">{a.configDir}</span>
                      {!a.isDefault && (
                        <Button size="sm" variant="outline" onClick={() => act(api.setDefaultAccount(a.id))}>
                          <Check aria-hidden /> Make default
                        </Button>
                      )}
                      {a.providerKind === "claudeCode" && (
                        <ModelSelect provider="claudeCode" accountId={a.id} className={selectClass} ariaLabel={`Model for ${a.name}`}
                          value={a.model ?? ""} defaultLabel="Claude default model"
                          onChange={(model) => act(api.setAccountModel(a.id, model || null))} />
                      )}
                      {confirm === a.id ? (
                        <Button size="sm" variant="destructive" onClick={() => (setConfirm(null), act(api.removeAccount(a.id)))}>Confirm remove</Button>
                      ) : (
                        <Button size="sm" variant="ghost" aria-label={`Remove ${a.name}`} onClick={() => setConfirm(a.id)}><Trash2 aria-hidden /></Button>
                      )}
                    </li>
                  ))}
                </ul>
              </CardContent>
            </Card>
          );
        })}
        {providerSetup && <section className="shrink-0 space-y-2" aria-labelledby="provider-setup-heading">
          <h2 id="provider-setup-heading" className="font-heading text-sm font-semibold">Provider setup</h2>
          {providerSetup}
        </section>}
        <section className="shrink-0 space-y-2" aria-labelledby="api-credentials-heading">
          <h2 id="api-credentials-heading" className="font-heading text-sm font-semibold">API credentials</h2>
          <ApiKeyCard />
        </section>
      </div>
      <p className="text-xs text-muted-foreground">Remove only forgets the account in Orkivo; its folder and login stay on this computer.</p>
    </div>
  );
}
