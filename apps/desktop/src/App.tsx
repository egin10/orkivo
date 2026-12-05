import { useEffect, useState, type FormEvent } from "react";
import { Moon, Sun } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { api, errorMessage, type ConnectionProfile, type ProviderStatus, type Workspace } from "@/ipc";
import { SessionTerminal } from "@/Terminal";

const SECTIONS = [
  "Overview",
  "Workspaces",
  "Sessions",
  "AI Agents",
  "Usage",
  "MCP Tools",
  "Skills",
  "Settings",
] as const;
type Section = (typeof SECTIONS)[number];

const PLANNED: Partial<Record<Section, string>> = {
  "AI Agents": "Agent profiles are planned for Phase 05.",
  Usage: "Local usage metrics are planned for Phase 05. No data is shown until a supported source exists.",
  "MCP Tools": "Curated MCP management is planned for Phase 05.",
  Skills: "Curated skills are planned for Phase 05.",
  Settings: "More settings arrive in a later phase. Theme can be toggled from the sidebar.",
};

function useTheme() {
  const [dark, setDark] = useState(
    () => localStorage.getItem("theme") === "dark" ||
      (!localStorage.getItem("theme") && window.matchMedia?.("(prefers-color-scheme: dark)").matches),
  );
  useEffect(() => {
    document.documentElement.classList.toggle("dark", dark);
    localStorage.setItem("theme", dark ? "dark" : "light");
  }, [dark]);
  return [dark, () => setDark((d) => !d)] as const;
}

export default function App() {
  const [section, setSection] = useState<Section>("Overview");
  const [dark, toggleTheme] = useTheme();
  return (
    <div className="flex h-screen bg-background text-foreground">
      <nav aria-label="Main" className="flex w-52 shrink-0 flex-col gap-1 border-r p-3">
        <div className="mb-3 px-2 text-lg font-semibold">Orkivo</div>
        {SECTIONS.map((s) => (
          <Button
            key={s}
            variant={s === section ? "secondary" : "ghost"}
            className="justify-start"
            aria-current={s === section ? "page" : undefined}
            onClick={() => setSection(s)}
          >
            {s}
          </Button>
        ))}
        <Button variant="ghost" className="mt-auto justify-start" onClick={toggleTheme}>
          {dark ? <Sun /> : <Moon />} {dark ? "Light mode" : "Dark mode"}
        </Button>
      </nav>
      <main className="min-w-0 flex-1 overflow-auto p-6">
        <h1 className="mb-4 text-2xl font-semibold">{section}</h1>
        {section === "Overview" && <Providers />}
        {section === "Workspaces" && <Workspaces />}
        {section === "Sessions" && <SessionTerminal />}
        {PLANNED[section] && <Empty text={PLANNED[section]} />}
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

function Workspaces() {
  const [items, setItems] = useState<Workspace[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [rootPath, setRootPath] = useState("");

  const run = (p: Promise<unknown>) =>
    p.then(() => api.listWorkspaces()).then(setItems, (e) => setError(errorMessage(e)));
  useEffect(() => void run(Promise.resolve()), []);

  const create = (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    run(api.createWorkspace(name, rootPath.trim() || null).then(() => (setName(""), setRootPath(""))));
  };
  const rename = (w: Workspace) => {
    const next = window.prompt("New name", w.name);
    if (next) run(api.renameWorkspace(w.id, next));
  };

  return (
    <div className="flex max-w-2xl flex-col gap-4">
      <form onSubmit={create} className="flex flex-wrap gap-2" aria-label="Create workspace">
        <Input aria-label="Workspace name" placeholder="Name" value={name} onChange={(e) => setName(e.target.value)} className="w-40" />
        <Input aria-label="Folder path" placeholder="/absolute/folder/path (optional)" value={rootPath} onChange={(e) => setRootPath(e.target.value)} className="flex-1" />
        <Button type="submit">Create</Button>
      </form>
      <p className="text-xs text-muted-foreground">
        Orkivo stores only metadata. Choosing a folder does not sandbox agents, and removing a workspace never deletes files.
      </p>
      {error && <p role="alert" className="text-destructive">{error}</p>}
      {items?.length === 0 && <Empty text="No workspaces yet. Create one to get started." />}
      <ul className="flex flex-col gap-2">
        {items?.map((w) => (
          <li key={w.id} className="flex items-center gap-2 rounded-lg border p-3">
            <div className="min-w-0 flex-1">
              <div className="font-medium">{w.name}</div>
              <div className="truncate text-xs text-muted-foreground">{w.rootPath ?? "No folder"}</div>
            </div>
            <Button variant="outline" size="sm" onClick={() => rename(w)}>Rename</Button>
            <Button variant="destructive" size="sm" onClick={() => run(api.deleteWorkspace(w.id))}>Remove</Button>
          </li>
        ))}
      </ul>
    </div>
  );
}
