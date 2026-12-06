import finishedSound from "./agent-finished.wav";
import askingSound from "./agent-asking.wav";
import { Tabs } from "@base-ui/react/tabs";
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { ChartNoAxesColumn, Folder, FolderOpen, Moon, Play, Settings as SettingsIcon, Sun } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { AlertDialog, AlertDialogContent, Dialog, DialogContent } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { api, errorMessage, type ConnectionProfile, type ProviderStatus, type Workspace } from "@/ipc";
import { AccountUsage } from "@/AccountUsage";
import { StartWorkspaceSession, type SessionLaunch } from "@/SessionSetup";
import { Workbench } from "@/Workbench";
import { Plugins, Skills } from "@/Extensions";
import { Accounts } from "@/Accounts";
import { Agents, AgentFinishedToast, type AgentCompletion } from "@/Agents";
import { AppUpdates } from "@/AppUpdates";
import { Office } from "@/Office";
import { PrivacyCard } from "@/Privacy";
import { HostCard } from "@/Host";
import { RemoteCard } from "@/Remote";
import type { LiveSession, SessionRequest } from "@/Terminal";

const SECTIONS = [
  "Overview",
  "Workspaces",
  "Terminal",
] as const;
type Section = (typeof SECTIONS)[number] | "Settings" | "Usage";
const SETTINGS_TABS = ["Accounts", "Plugins", "Skills", "General"] as const;
type SettingsTab = (typeof SETTINGS_TABS)[number];

function useTheme() {
  const [dark, setDark] = useState(
    () => localStorage.getItem("theme") !== "light",
  );
  useEffect(() => {
    document.documentElement.classList.toggle("dark", dark);
    localStorage.setItem("theme", dark ? "dark" : "light");
  }, [dark]);
  return [dark, () => setDark((d) => !d)] as const;
}

export default function App() {
  const [section, setSection] = useState<Section>("Overview");
  const [settingsTab, setSettingsTab] = useState<SettingsTab>("Accounts");
  // Accounts lives in Settings; other pages still link to it by name.
  const navigate = useCallback((page: "Accounts" | "Workspaces") => {
    if (page === "Accounts") {
      setSettingsTab("Accounts");
      setSection("Settings");
    } else setSection(page);
  }, []);
  const [dark, toggleTheme] = useTheme();
  const [live, setLive] = useState<Record<string, LiveSession>>({});
  const [launchWorkspace, setLaunchWorkspace] = useState<Workspace | null>(null);
  const previousLive = useRef<Record<string, LiveSession>>({});
  const [notifications, setNotifications] = useState<AgentCompletion[]>([]);
  const [toastRoot, setToastRoot] = useState<HTMLDivElement | null>(null);
  const receiveLive = useCallback((sessions: Record<string, LiveSession>) => {
    const previous = previousLive.current;
    const incoming = Object.entries(sessions).flatMap<AgentCompletion>(([key, agent]) => {
      const prior = previous[key]?.id === agent.id ? previous[key] : undefined;
      if (agent.activity === "asking" && prior?.activity !== "asking") {
        return [{ id: `${agent.id}:asking:${agent.lastActive}`, key, agent, kind: "asking" }];
      }
      if (agent.completions > (prior?.completions ?? 0)) {
        return [{ id: `${agent.id}:${agent.completions}`, key, agent, kind: "finished" }];
      }
      return [];
    });
    previousLive.current = sessions;
    setLive(sessions);
    if (incoming.length) {
      setNotifications((current) => [...current, ...incoming].slice(-3));
      const source = incoming.some(({ kind }) => kind === "asking") ? askingSound : finishedSound;
      if (typeof Audio !== "undefined") void new Audio(source).play()?.catch(() => {});
    }
  }, []);
  const dismissNotification = useCallback((id: string) => {
    setNotifications((current) => current.filter((notification) => notification.id !== id));
  }, []);
  const isSessions = section === "Terminal";
  const [terminalFocus, setTerminalFocus] = useState<{ key: string } | null>(null);
  const openTerminal = (key: string) => {
    setTerminalFocus({ key });
    setSection("Terminal");
  };
  const [sessionRequest, setSessionRequest] = useState<SessionRequest | null>(null);
  const openSession = (workspaceId: string, selection?: SessionLaunch) => {
    setSessionRequest((r) => ({ workspaceId, selection, n: (r?.n ?? 0) + 1 }));
    setSection("Terminal");
  };
  return (
    <div className="flex h-screen overflow-hidden bg-background text-foreground">
      <nav aria-label="Main" className="flex w-52 shrink-0 flex-col gap-1 overflow-hidden border-r-2 border-sidebar-border bg-sidebar p-3 text-sidebar-foreground [&_.text-sm]:text-[12px] [&_.text-xs]:text-[11px] [&_button_svg:not([class*='size-'])]:size-3.5">
        <div className="office-sky office-brand mb-3 font-heading text-lg font-bold tracking-widest">
          <div className="office-skyline" aria-hidden="true"><span /><span /><span /></div>
          <div className="relative flex items-center gap-2.5">
            <span aria-hidden="true" className="orkivo-mark">
              {Array.from({ length: 9 }, (_, index) => <span key={index} />)}
            </span>
            <span>Orkivo</span>
          </div>
          <AppUpdates sessionActive={Object.keys(live).length > 0} toastRoot={toastRoot} />
        </div>
        {SECTIONS.map((s) => (
          <Button
            key={s}
            variant="ghost"
            // Active page: tinted background, bold label and a brand bar (not colour alone).
            className="shrink-0 justify-start aria-[current=page]:bg-sidebar-accent aria-[current=page]:font-semibold aria-[current=page]:shadow-[inset_4px_0_0_var(--brand)]"
            aria-current={s === section ? "page" : undefined}
            onClick={() => setSection(s)}
          >
            {s}
          </Button>
        ))}
        <Agents live={live} onSession={openTerminal} />
        <div className="flex shrink-0 items-center gap-1 border-t-2 border-sidebar-border pt-2">
          <Button variant="ghost" size="icon" aria-label="Settings" title="Settings"
            className="aria-[current=page]:bg-sidebar-accent"
            aria-current={section === "Settings" ? "page" : undefined} onClick={() => setSection("Settings")}>
            <SettingsIcon aria-hidden />
          </Button>
          <Button variant="ghost" size="icon" aria-label="Usage" title="Usage"
            className="aria-[current=page]:bg-sidebar-accent"
            aria-current={section === "Usage" ? "page" : undefined} onClick={() => setSection("Usage")}>
            <ChartNoAxesColumn aria-hidden />
          </Button>
          <Button variant="ghost" size="icon" aria-label={dark ? "Switch to light mode" : "Switch to dark mode"}
            title={dark ? "Light mode" : "Dark mode"} onClick={toggleTheme}>
            {dark ? <Sun aria-hidden /> : <Moon aria-hidden />}
          </Button>
        </div>
      </nav>
      <main className={`flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden ${isSessions ? "p-3" : "p-6"}`}>
        <h1 className={isSessions ? "sr-only" : "mb-4 shrink-0 border-b-2 border-border pb-3 font-heading text-2xl font-semibold"}>{section}</h1>
        {section === "Overview" && (
          <Office live={live} onSession={openTerminal} onWorkspace={setLaunchWorkspace} onManage={() => setSection("Workspaces")}>
            <AccountUsage live={live}
              onSession={openTerminal} onDetails={() => setSection("Usage")} />
          </Office>
        )}
        {section === "Workspaces" && <Workspaces onStartSession={setLaunchWorkspace} />}
        {/* Always mounted so live sessions keep their output channel while other pages are shown. */}
        <Workbench kind="terminal" visible={section === "Terminal"} onLive={receiveLive} request={sessionRequest} focusKey={terminalFocus} onNavigate={navigate} />
        {section === "Settings" && <Settings tab={settingsTab} onTab={setSettingsTab} />}
        {section === "Usage" && (
          <AccountUsage details live={live} onSession={openTerminal} />
        )}
        {!isSessions && (
          <footer className="mt-auto flex shrink-0 flex-wrap items-center justify-between gap-2 border-t-2 border-border pt-2 font-mono text-xs text-muted-foreground">
            <span>Local machine</span>
            <span>{Object.keys(live).length ? `${Object.keys(live).length} active` : "No active terminal"}</span>
          </footer>
        )}
      </main>
      {launchWorkspace && (
        <StartWorkspaceSession workspace={launchWorkspace}
          onClose={() => setLaunchWorkspace(null)}
          onConfirmProvider={() => {
            setLaunchWorkspace(null);
            navigate("Accounts");
          }}
          onStart={(selection, workspaceId) => {
            setLaunchWorkspace(null);
            openSession(workspaceId, selection);
          }} />
      )}
      <div ref={setToastRoot} className="pointer-events-none fixed right-4 bottom-4 z-50 flex w-80 max-w-[calc(100vw-2rem)] flex-col gap-2">
        {notifications.map((notification) => (
          <AgentFinishedToast key={notification.id} completion={notification} onDismiss={dismissNotification}
            onSession={live[notification.key]?.id === notification.agent.id ? openTerminal : undefined} />
        ))}
      </div>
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

function Settings({ tab, onTab }: { tab: SettingsTab; onTab: (tab: SettingsTab) => void }) {
  return (
    <Tabs.Root value={tab} onValueChange={(value) => onTab(value as SettingsTab)} className="flex min-h-0 flex-1 flex-col gap-3">
      <Tabs.List aria-label="Settings sections" className="flex shrink-0 gap-2 border-b-2 border-border pb-1">
        {SETTINGS_TABS.map((name) => (
          <Tabs.Tab key={name} value={name} className="px-3 py-1.5 text-sm font-medium text-muted-foreground data-active:bg-accent data-active:text-foreground">
            {name}
          </Tabs.Tab>
        ))}
      </Tabs.List>
      <Tabs.Panel value="Accounts" className="flex min-h-0 flex-1 flex-col"><Accounts providerSetup={<Providers />} /></Tabs.Panel>
      <Tabs.Panel value="Plugins" className="flex min-h-0 flex-1 flex-col"><Plugins /></Tabs.Panel>
      <Tabs.Panel value="Skills" className="flex min-h-0 flex-1 flex-col"><Skills /></Tabs.Panel>
      <Tabs.Panel value="General" className="flex min-h-0 flex-1 flex-col">
        <ul aria-label="Settings" tabIndex={0} className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto overscroll-contain p-1">
          <li><PrivacyCard /></li>
          <li><HostCard /></li>
          <li><RemoteCard /></li>
        </ul>
      </Tabs.Panel>
    </Tabs.Root>
  );
}

function Workspaces({ onStartSession }: { onStartSession: (workspace: Workspace) => void }) {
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
    <div className="flex min-h-0 w-full min-w-0 flex-1 flex-col gap-4">
      <Card className="shrink-0">
        <CardHeader>
          <CardTitle>New workspace</CardTitle>
          <CardDescription>
            Orkivo stores only metadata. Choosing a folder does not sandbox agents, and removing a workspace never deletes files.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={create} className="grid gap-3 sm:grid-cols-[12rem_1fr]" aria-label="Create workspace">
            <label className="flex flex-col gap-1 text-sm font-medium">
              Name
              <Input aria-label="Workspace name" placeholder="My project" value={name} onChange={(e) => setName(e.target.value)} />
            </label>
            <div className="flex flex-col gap-1 text-sm font-medium">
              <label htmlFor="ws-folder">Folder (optional, needed for terminal sessions)</label>
              <div className="flex gap-2">
                <Input id="ws-folder" aria-label="Folder path" placeholder="/absolute/folder/path" value={rootPath} onChange={(e) => setRootPath(e.target.value)} />
                <Button type="button" variant="outline" onClick={pickFolder}>
                  <FolderOpen /> Choose folder…
                </Button>
              </div>
            </div>
            <div className="sm:col-span-2">
              <Button type="submit">Create</Button>
            </div>
          </form>
        </CardContent>
      </Card>
      {error && <p role="alert" className="text-destructive">{error}</p>}
      {items?.length === 0 && <Empty text="No workspaces yet. Create one to get started." />}
      <ul className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto overscroll-contain p-1" aria-label="Workspaces" tabIndex={0}>
        {items?.map((w) => (
          <li key={w.id} className="flex items-center gap-3 rounded-lg neo-surface bg-card p-3">
            <Folder aria-hidden className="size-4 shrink-0 text-muted-foreground" />
            <div className="min-w-0 flex-1">
              <div className="font-medium">{w.name}</div>
              <div className="truncate text-xs text-muted-foreground">{w.rootPath ?? "No folder"}</div>
              {!w.rootPath && (
                <div className="text-xs text-muted-foreground">
                  Terminal sessions need a folder. Create a workspace with a folder above (Choose folder…) to start one.
                </div>
              )}
            </div>
            {w.rootPath && (
              <Button size="sm" onClick={() => onStartSession(w)}>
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
