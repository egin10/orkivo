import { useEffect, useState, type FormEvent } from "react";
import { Folder, FolderOpen, Moon, Play, Sun } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { AlertDialog, AlertDialogContent, Dialog, DialogContent } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { api, errorMessage, type ConnectionProfile, type ProviderStatus, type Workspace } from "@/ipc";
import { ApiKeyCard } from "@/ApiKey";
import { Chat } from "@/Chat";
import { SessionTerminal, type LiveSession, type SessionRequest } from "@/Terminal";

const SECTIONS = [
  "Overview",
  "Workspaces",
  "Sessions",
  "Chat",
  "AI Agents",
  "Usage",
  "MCP Tools",
  "Skills",
  "Settings",
] as const;
type Section = (typeof SECTIONS)[number] | "Documents";
type Mode = "simple" | "advanced";
/** Simple Mode: documents only, no terminal, Git or CLI wording. */
const SIMPLE_SECTIONS: Section[] = ["Documents", "Workspaces", "Settings"];

const PLANNED: Partial<Record<Section, string>> = {
  "AI Agents": "Agent profiles are planned for Phase 05.",
  Usage: "Local usage metrics are planned for Phase 05. No data is shown until a supported source exists.",
  "MCP Tools": "Curated MCP management is planned for Phase 05.",
  Skills: "Curated skills are planned for Phase 05.",
};

function useMode() {
  const [mode, setMode] = useState<Mode>(() => (localStorage.getItem("mode") === "advanced" ? "advanced" : "simple"));
  useEffect(() => localStorage.setItem("mode", mode), [mode]);
  return [mode, setMode] as const;
}

function useTheme() {
  const [dark, setDark] = useState(
    () => localStorage.getItem("theme") === "dark" ||
      (!localStorage.getItem("theme")),
  );
  useEffect(() => {
    document.documentElement.classList.toggle("dark", dark);
    localStorage.setItem("theme", dark ? "dark" : "light");
  }, [dark]);
  return [dark, () => setDark((d) => !d)] as const;
}

export default function App() {
  const [mode, setMode] = useMode();
  const simple = mode === "simple";
  const [section, setSection] = useState<Section>(simple ? "Documents" : "Overview");
  const [dark, toggleTheme] = useTheme();
  const sections = simple ? SIMPLE_SECTIONS : SECTIONS;
  const switchMode = (m: Mode) => {
    setMode(m);
    setSection("Settings");
  };
  const [live, setLive] = useState<LiveSession | null>(null);
  const [sessionRequest, setSessionRequest] = useState<SessionRequest | null>(null);
  const openSession = (workspaceId: string) => {
    setSessionRequest((r) => ({ workspaceId, n: (r?.n ?? 0) + 1 }));
    setSection("Sessions");
  };
  return (
    <div className="flex h-screen bg-background text-foreground">
      <nav aria-label="Main" className="flex w-52 shrink-0 flex-col gap-1 border-r-2 border-sidebar-border bg-sidebar p-3 text-sidebar-foreground">
        <div className="mb-3 flex items-center gap-2.5 border-b-2 border-sidebar-border px-2 pb-3 font-heading text-lg font-bold tracking-widest">
          <span aria-hidden="true" className="orkivo-mark">
            {Array.from({ length: 9 }, (_, index) => <span key={index} />)}
          </span>
          Orkivo
        </div>
        {sections.map((s) => (
          <Button
            key={s}
            variant="ghost"
            // Active page: tinted background, bold label and a brand bar (not colour alone).
            className="justify-start aria-[current=page]:bg-sidebar-accent aria-[current=page]:font-semibold aria-[current=page]:shadow-[inset_4px_0_0_var(--brand)]"
            aria-current={s === section ? "page" : undefined}
            onClick={() => setSection(s)}
          >
            {s}
          </Button>
        ))}
        {live && (
          // Visible on every page: which session runs, and one click to the page with Stop.
          <Button
            variant="ghost"
            size="sm"
            className="mt-2 h-auto justify-start py-1.5 text-left whitespace-normal"
            onClick={() => setSection("Sessions")}
          >
            <Play aria-hidden className="text-success" /> <span>Running · {live.provider} · {live.workspace}</span>
          </Button>
        )}
        <Button variant="ghost" className="mt-auto justify-start" onClick={toggleTheme}>
          {dark ? <Sun /> : <Moon />} {dark ? "Light mode" : "Dark mode"}
        </Button>
      </nav>
      <main className="flex min-w-0 flex-1 flex-col overflow-auto p-6">
        <h1 className="mb-4 border-b-2 border-border pb-3 font-heading text-2xl font-semibold">{section}</h1>
        {section === "Overview" && (
          <div className="flex flex-col gap-4">
            <Providers />
            <ApiKeyCard />
          </div>
        )}
        {section === "Workspaces" && <Workspaces simple={simple} onStartSession={openSession} />}
        {/* Always mounted so live sessions keep their output channel while other pages are shown. */}
        {/* Simple Mode has no terminal; a session started in Advanced Mode stays mounted until it ends. */}
        {(!simple || live) && (
          <SessionTerminal visible={section === "Sessions"} onLive={setLive} request={sessionRequest} onNavigate={setSection} />
        )}
        <Chat visible={section === "Chat" || section === "Documents"} simple={simple} />
        {section === "Settings" && <Settings mode={mode} onMode={switchMode} />}
        {!simple && PLANNED[section] && <Empty text={PLANNED[section]} />}
      </main>
    </div>
  );
}

const Empty = ({ text }: { text: string }) => <p className="text-muted-foreground">{text}</p>;

function Providers() {
  const [providers, setProviders] = useState<ProviderStatus[] | null>(null);
  const [profiles, setProfiles] = useState<ConnectionProfile[]>([]);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    Promise.all([api.listProviders(), api.listConnectionProfiles()]).then(([p, c]) => {
      setProviders(p);
      setProfiles(c);
    }, (e) => setError(errorMessage(e)));
  }, []);
  const confirm = (p: ProviderStatus) => {
    setError(null);
    api.confirmExecutable(p.kind).then(
      (c) => setProfiles((all) => [...all.filter((x) => x.providerKind !== c.providerKind), c]),
      (e) => setError(errorMessage(e)),
    );
  };
  if (!providers) return error ? <p role="alert" className="text-destructive">{error}</p> : <p className="text-muted-foreground">Detecting providers…</p>;
  const label = { claudeCode: "Claude Code", codex: "Codex CLI" };
  return (
    <div className="flex flex-col gap-4">
      {error && <p role="alert" className="text-destructive">{error}</p>}
      <div className="grid gap-4 sm:grid-cols-2">
        {providers.map((p) => {
          const profile = profiles.find((c) => c.providerKind === p.kind);
          const unknown = Object.entries(p.capabilities).filter(([, v]) => v === "unknown").length;
          return (
            <Card key={p.kind}>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  {label[p.kind]}
                  <Badge variant={p.detection.status === "found" ? "default" : "outline"}>
                    {p.detection.status === "found" ? "Installed" : "Not found"}
                  </Badge>
                  {profile && <Badge variant="secondary">Confirmed</Badge>}
                </CardTitle>
                <CardDescription>
                  {p.detection.status === "found"
                    ? `${p.detection.version ?? "Version unknown"} · ${p.detection.path}`
                    : "Not found on PATH. Install it with the provider's official instructions, then reopen Orkivo."}
                </CardDescription>
              </CardHeader>
              <CardContent className="flex flex-col gap-2 text-sm text-muted-foreground">
                <p>Terminal launch: {p.capabilities.ptyLaunch}. Other capabilities unknown: {unknown}.</p>
                {profile && <p className="break-all">Confirmed executable: {profile.executablePath}</p>}
                {profile?.pathNow && <p className="break-all">PATH now resolves to {profile.pathNow} (likely an update). Re-confirm to use it.</p>}
                <p>Sign-in happens in the provider's own CLI. Orkivo does not read credentials.</p>
                {p.detection.status === "found" && (
                  <Button variant="outline" size="sm" className="self-start" onClick={() => confirm(p)}>
                    {profile ? "Re-confirm executable" : "Confirm executable"}
                  </Button>
                )}
              </CardContent>
            </Card>
          );
        })}
      </div>
    </div>
  );
}

function Settings({ mode, onMode }: { mode: Mode; onMode: (m: Mode) => void }) {
  return (
    <div className="flex flex-col gap-4">
      <Card>
        <CardHeader>
          <CardTitle>Mode</CardTitle>
          <CardDescription>
            Simple shows documents and chat only. Advanced adds terminal sessions with Claude Code or Codex CLI and developer details.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <div role="radiogroup" aria-label="Mode" className="flex gap-2">
            {(["simple", "advanced"] as const).map((m) => (
              <Button key={m} role="radio" aria-checked={mode === m} variant={mode === m ? "default" : "outline"} onClick={() => onMode(m)}>
                {m === "simple" ? "Simple" : "Advanced"}
              </Button>
            ))}
          </div>
        </CardContent>
      </Card>
      <ApiKeyCard guide={mode === "simple"} />
      <p className="text-sm text-muted-foreground">Theme can be toggled from the sidebar.</p>
    </div>
  );
}

function Workspaces({ simple, onStartSession }: { simple: boolean; onStartSession: (workspaceId: string) => void }) {
  const [items, setItems] = useState<Workspace[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [rootPath, setRootPath] = useState("");

  const reload = () => api.listWorkspaces().then(setItems, (e) => setError(errorMessage(e)));
  useEffect(() => void reload(), []);

  const create = (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    api.createWorkspace(name, rootPath.trim() || null).then(
      () => (setName(""), setRootPath(""), reload()),
      (e) => setError(errorMessage(e)),
    );
  };
  const pickFolder = async () => {
    const dir = await api.pickFolder().catch((e) => (setError(errorMessage(e)), null));
    if (dir) setRootPath(dir);
  };

  return (
    <div className="flex w-full min-w-0 flex-col gap-5">
      <Card>
        <CardHeader>
          <CardTitle>New workspace</CardTitle>
          <CardDescription>
            {simple
              ? "A workspace groups your conversations, for example one per project. Removing it never deletes your files."
              : "Orkivo stores only metadata. Choosing a folder does not sandbox agents, and removing a workspace never deletes files."}
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={create} className="grid gap-3 sm:grid-cols-[12rem_1fr]" aria-label="Create workspace">
            <label className="flex flex-col gap-1 text-sm font-medium">
              Name
              <Input aria-label="Workspace name" placeholder="My project" value={name} onChange={(e) => setName(e.target.value)} />
            </label>
            {!simple && <div className="flex flex-col gap-1 text-sm font-medium">
              <label htmlFor="ws-folder">Folder (optional, needed for terminal sessions)</label>
              <div className="flex gap-2">
                <Input id="ws-folder" aria-label="Folder path" placeholder="/absolute/folder/path" value={rootPath} onChange={(e) => setRootPath(e.target.value)} />
                <Button type="button" variant="outline" onClick={pickFolder}>
                  <FolderOpen /> Choose folder…
                </Button>
              </div>
            </div>}
            <div className="sm:col-span-2">
              <Button type="submit">Create</Button>
            </div>
          </form>
        </CardContent>
      </Card>
      {error && <p role="alert" className="text-destructive">{error}</p>}
      {items?.length === 0 && <Empty text="No workspaces yet. Create one to get started." />}
      <ul className="flex flex-col gap-2" aria-label="Workspaces">
        {items?.map((w) => (
          <li key={w.id} className="flex items-center gap-3 rounded-lg border bg-card p-3">
            <Folder aria-hidden className="size-4 shrink-0 text-muted-foreground" />
            <div className="min-w-0 flex-1">
              <div className="font-medium">{w.name}</div>
              {!simple && <div className="truncate text-xs text-muted-foreground">{w.rootPath ?? "No folder"}</div>}
              {!simple && !w.rootPath && (
                <div className="text-xs text-muted-foreground">
                  Terminal sessions need a folder. Create a workspace with a folder above (Choose folder…) to start one.
                </div>
              )}
            </div>
            {!simple && w.rootPath && (
              // Opens Sessions with this workspace preselected; it does not launch anything by itself.
              <Button size="sm" onClick={() => onStartSession(w.id)}>
                <Play /> Start session
              </Button>
            )}
            <RenameWorkspace w={w} onDone={reload} />
            <RemoveWorkspace w={w} onDone={reload} />
          </li>
        ))}
      </ul>
    </div>
  );
}

function RenameWorkspace({ w, onDone }: { w: Workspace; onDone: () => void }) {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState(w.name);
  const [error, setError] = useState<string | null>(null);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    api.renameWorkspace(w.id, name).then(() => (setOpen(false), onDone()), (e) => setError(errorMessage(e)));
  };
  return (
    <Dialog.Root open={open} onOpenChange={(o) => (setOpen(o), o && (setName(w.name), setError(null)))}>
      <Dialog.Trigger render={<Button variant="outline" size="sm" />}>Rename</Dialog.Trigger>
      <DialogContent title="Rename workspace" description={`Current name: ${w.name}`}>
        <form onSubmit={submit} className="flex flex-col gap-3">
          <Input aria-label="New name" value={name} onChange={(e) => setName(e.target.value)} />
          {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
          <div className="flex justify-end gap-2">
            <Dialog.Close render={<Button type="button" variant="ghost" />}>Cancel</Dialog.Close>
            <Button type="submit">Save</Button>
          </div>
        </form>
      </DialogContent>
    </Dialog.Root>
  );
}

function RemoveWorkspace({ w, onDone }: { w: Workspace; onDone: () => void }) {
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const remove = () =>
    api.deleteWorkspace(w.id).then(() => (setOpen(false), onDone()), (e) => setError(errorMessage(e)));
  return (
    <AlertDialog.Root open={open} onOpenChange={(o) => (setOpen(o), setError(null))}>
      <AlertDialog.Trigger render={<Button variant="destructive" size="sm" />}>Remove</AlertDialog.Trigger>
      <AlertDialogContent
        title={`Remove “${w.name}”?`}
        description={`Its conversations and session history are removed from Orkivo. Files${w.rootPath ? ` in ${w.rootPath}` : ""} are not touched.`}
      >
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        <div className="flex justify-end gap-2">
          <AlertDialog.Close render={<Button variant="ghost" />}>Cancel</AlertDialog.Close>
          <Button variant="destructive" onClick={remove}>Remove workspace</Button>
        </div>
      </AlertDialogContent>
    </AlertDialog.Root>
  );
}
