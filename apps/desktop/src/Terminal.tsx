import { useCallback, useEffect, useRef, useState } from "react";
import { Tabs } from "@base-ui/react/tabs";
import { Terminal } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import "@xterm/xterm/css/xterm.css";
import { Circle, CircleAlert, History, LoaderCircle, Play, Plus, Square, Terminal as TerminalIcon, TriangleAlert } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  api,
  errorMessage,
  isIpcError,
  type ConnectionProfile,
  type ProviderKind,
  type SessionEvent,
  type SessionRecord,
  type SessionState,
  type Workspace,
} from "@/ipc";

const ACK_DELAY_MS = 16;
const ACTIVE: SessionState[] = ["STARTING", "RUNNING", "STOPPING"];
const selectClass =
  "h-8 min-w-48 rounded-lg border border-input bg-background px-2 text-sm font-normal text-foreground outline-none focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50";

/**
 * Sessions page. Stays mounted while the app runs (hidden when another page is shown) so the
 * live output channel survives navigation; after a webview reload it re-attaches to the
 * newest active session.
 */
export type LiveSession = { provider: string; workspace: string };
/** "Start session" from Workspaces: preselect a workspace; `n` makes repeated requests distinct. */
export type SessionRequest = { workspaceId: string; n: number };

export function SessionTerminal({
  visible = true,
  onLive,
  request = null,
  onNavigate,
}: {
  visible?: boolean;
  /** Reports the running session (or null) so the app shell can show it on every page. */
  onLive?: (live: LiveSession | null) => void;
  request?: SessionRequest | null;
  /** Opens another page, e.g. Overview to confirm a provider executable. */
  onNavigate?: (page: "Overview" | "Workspaces") => void;
}) {
  const host = useRef<HTMLDivElement>(null);
  const term = useRef<Terminal | null>(null);
  const fit = useRef<FitAddon | null>(null);
  const [workspaces, setWorkspaces] = useState<Workspace[]>([]);
  const [profiles, setProfiles] = useState<ConnectionProfile[]>([]);
  const [history, setHistory] = useState<SessionRecord[]>([]);
  const [workspaceId, setWorkspaceId] = useState("");
  const [view, setView] = useState<"terminal" | "history">("terminal");
  const [wasVisible, setWasVisible] = useState(visible);
  if (visible !== wasVisible) {
    setWasVisible(visible);
    if (!visible) setView("terminal");
  }
  const [setupOpen, setSetupOpen] = useState(false);
  const newSessionBtn = useRef<HTMLButtonElement>(null);
  const startBtn = useRef<HTMLButtonElement>(null);
  const setupRef = useRef<HTMLElement>(null);
  const [profileId, setProfileId] = useState("");
  const [id, setId] = useState<string | null>(null);
  // Apply a new request during render (React's "adjust state on prop change" pattern). It only
  // preselects; launching always needs an explicit "Start session" click.
  const [seenRequest, setSeenRequest] = useState(request);
  const [requested, setRequested] = useState<string | null>(null);
  if (request !== seenRequest) {
    setSeenRequest(request);
    if (request) {
      setView("terminal");
      setSetupOpen(true);
      setRequested(request.workspaceId);
      // Never retarget the running session's display; the request waits until it is stopped.
      if (!id) setWorkspaceId(request.workspaceId);
    }
  }
  // A request made while another session ran is applied once that session ends.
  const [prevId, setPrevId] = useState(id);
  if (id !== prevId) {
    setPrevId(id);
    if (id && requested === workspaceId) setRequested(null);
    if (!id && requested) {
      setWorkspaceId(requested);
      setRequested(null);
    }
  }
  const [status, setStatus] = useState("Not started");
  const [reconfirm, setReconfirm] = useState<ProviderKind | null>(null);

  const load = () => Promise.all([api.listWorkspaces(), api.listConnectionProfiles(), api.listSessions()]);
  const apply = useCallback(([w, p, h]: Awaited<ReturnType<typeof load>>) => {
    setWorkspaces(w);
    setProfiles(p);
    setHistory(h);
    const withFolder = w.filter((x) => x.rootPath);
    setWorkspaceId((cur) => (withFolder.some((x) => x.id === cur) ? cur : withFolder[0]?.id ?? ""));
    setProfileId((cur) => (p.some((x) => x.id === cur) ? cur : p[0]?.id ?? ""));
    return h;
  }, []);
  const refresh = useCallback(() => load().then(apply), [apply]);

  /** Output/event handlers for one connection; acks bytes after xterm rendered them. */
  const link = useCallback(() => {
    const t = term.current!;
    const l = { sid: "", rendered: 0, timer: undefined as number | undefined };
    const ack = () => {
      // Output can arrive before start/attach resolves; retry rather than drop the ack.
      if (!l.sid) {
        l.timer = window.setTimeout(ack, ACK_DELAY_MS);
        return;
      }
      l.timer = undefined;
      void api.ackSessionOutput(l.sid, l.rendered).catch(() => {});
    };
    const onOutput = (_seq: number, data: Uint8Array) =>
      t.write(data, () => {
        l.rendered += data.length;
        l.timer ??= window.setTimeout(ack, ACK_DELAY_MS);
      });
    const onEvent = (e: SessionEvent) => {
      if (e.kind === "state") setStatus(e.state === "STOPPING" ? "Stopping…" : e.state);
      else {
        const why = e.signal ? `signal ${e.signal}` : `code ${e.exitCode ?? "unknown"}`;
        setStatus(`Exited (${why})`);
        setSetupOpen(false);
        setId(null);
        void refresh().catch(() => {});
      }
    };
    return { l, onOutput, onEvent };
  }, [refresh]);

  useEffect(() => {
    // Links are not enabled: terminal output is untrusted.
    // The terminal stays dark in both app palettes for consistent ANSI rendering.
    const colors = getComputedStyle(document.documentElement);
    const t = new Terminal({
      fontSize: 13,
      theme: {
        background: colors.getPropertyValue("--terminal").trim(),
        foreground: colors.getPropertyValue("--terminal-foreground").trim(),
        cursor: colors.getPropertyValue("--terminal-cursor").trim(),
      },
    });
    const f = new FitAddon();
    t.loadAddon(f);
    t.open(host.current!);
    term.current = t;
    fit.current = f;
    // Fit to the panel, not the window: the panel also changes size with layout and page switches.
    const ro = new ResizeObserver(() => {
      if (host.current?.offsetParent) f.fit();
    });
    ro.observe(host.current!);
    // Re-attach after a webview reload: the backend session outlives the page.
    load()
      .then(apply)
      .then(async (h) => {
        const live = h.find((s) => ACTIVE.includes(s.state));
        if (!live) return;
        const c = link();
        const { sent, scrollback } = await api.attachSession(live.id, c.onOutput, c.onEvent);
        // shortcut: live output that races ahead of the scrollback write may render out of order; rare, only right after reload.
        t.write(scrollback);
        c.l.rendered += sent;
        c.l.sid = live.id;
        setWorkspaceId(live.workspaceId);
        setProfileId(live.connectionProfileId);
        setId(live.id);
        setStatus("Running (re-attached)");
      })
      .catch((e) => {
        // NOT_FOUND: the DB still says active but the process is gone (it is reconciled on restart).
        if (!isIpcError(e) || e.code !== "NOT_FOUND") setStatus(`Failed: ${errorMessage(e)}`);
      });
    return () => (ro.disconnect(), t.dispose());
  }, [apply, link]);

  useEffect(() => {
    if (!visible) return;
    fit.current?.fit();
    load().then(apply, () => {});
  }, [visible, apply]);

  useEffect(() => {
    const t = term.current;
    if (!id || !t) return;
    const input = t.onData((d) =>
      void api.writeSessionInput(id, d).catch((e) => setStatus(`Input: ${errorMessage(e)}`)),
    );
    const resize = t.onResize(({ rows, cols }) => void api.resizeSession(id, rows, cols).catch(() => {}));
    return () => {
      input.dispose();
      resize.dispose();
    };
  }, [id]);

  const start = async () => {
    const t = term.current!;
    t.reset();
    setStatus("STARTING");
    setReconfirm(null);
    const c = link();
    try {
      const rec = await api.startSession(workspaceId, profileId, t.rows, t.cols, c.onOutput, c.onEvent);
      c.l.sid = rec.id;
      setId(rec.id);
      setSetupOpen(false);
      setStatus("Running");
      t.focus();
    } catch (e) {
      setStatus(`Failed: ${errorMessage(e)}`);
      if (isIpcError(e) && (e.code === "EXECUTABLE_CHANGED" || e.code === "EXECUTABLE_UNTRUSTED")) {
        setReconfirm(profiles.find((p) => p.id === profileId)?.providerKind ?? null);
      }
    }
    void refresh().catch(() => {});
  };

  const confirmAgain = async (kind: ProviderKind) => {
    try {
      const p = await api.confirmExecutable(kind);
      setReconfirm(null);
      setStatus(`Re-confirmed ${p.executablePath}. Start the session again.`);
      await refresh();
    } catch (e) {
      setStatus(`Failed: ${errorMessage(e)}`);
    }
  };

  const stop = (sid: string) => void api.stopSession(sid).catch((e) => setStatus(errorMessage(e)));
  const wsName = (wid: string) => workspaces.find((w) => w.id === wid)?.name ?? "(removed)";
  const profileLabel = (pid: string) => profiles.find((p) => p.id === pid)?.label ?? "(unknown)";
  const withFolder = workspaces.filter((w) => w.rootPath);
  const ws = workspaces.find((w) => w.id === workspaceId);
  const sel = profiles.find((p) => p.id === profileId);
  const ready = ws && sel;
  const showTerminal = !!id || status === "STARTING";
  const blockedBy = id && requested && requested !== workspaceId ? workspaces.find((w) => w.id === requested) : undefined;
  useEffect(() => {
    // Keyboard users land on the next action: Start if ready, else the first action in the setup panel.
    if (!visible || view !== "terminal" || !setupOpen || id) return;
    const raf = requestAnimationFrame(() => {
      const b = startBtn.current;
      if (b && !b.disabled) b.focus();
      else
        (
          setupRef.current?.querySelector<HTMLElement>('[aria-label="Before you start"] button') ??
          setupRef.current?.querySelector<HTMLElement>("select, button:not([disabled])")
        )?.focus();
    });
    return () => cancelAnimationFrame(raf);
  }, [request, visible, view, setupOpen, id]);
  const liveProvider = id ? sel?.label : undefined;
  const liveWorkspace = id ? ws?.name : undefined;
  useEffect(() => {
    onLive?.(liveProvider && liveWorkspace ? { provider: liveProvider, workspace: liveWorkspace } : null);
  }, [onLive, liveProvider, liveWorkspace]);
  return (
    <div hidden={!visible} className="min-h-0 flex-1">
      <Tabs.Root value={view} onValueChange={(value) => setView(value === "history" ? "history" : "terminal")} className="flex min-h-full flex-col">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b-2 border-border">
          <Tabs.List aria-label="Session views" className="flex gap-1">
            <Tabs.Tab value="terminal" className="flex items-center gap-2 border-b-2 border-transparent px-3 py-2 font-medium text-muted-foreground hover:bg-muted data-active:border-brand data-active:bg-muted data-active:text-foreground focus-visible:outline-2 focus-visible:outline-ring">
              <TerminalIcon aria-hidden className="size-4" /> Terminal
              {id && <span aria-label="Session running" className="size-2 bg-success" />}
            </Tabs.Tab>
            <Tabs.Tab value="history" className="flex items-center gap-2 border-b-2 border-transparent px-3 py-2 font-medium text-muted-foreground hover:bg-muted data-active:border-brand data-active:bg-muted data-active:text-foreground focus-visible:outline-2 focus-visible:outline-ring">
              <History aria-hidden className="size-4" /> History
            </Tabs.Tab>
          </Tabs.List>
          <Button
            ref={newSessionBtn}
            className="mb-1"
            disabled={!!id}
            aria-expanded={view === "terminal" && setupOpen && !id}
            onClick={() => { setView("terminal"); setSetupOpen(true); }}
          >
            <Plus aria-hidden /> New session
          </Button>
        </div>
        <Tabs.Panel value="terminal" keepMounted className="flex min-h-0 flex-1 flex-col gap-3 pt-3 data-hidden:hidden">
          {(id || setupOpen) && (
            <section ref={setupRef} aria-label="Session setup" className="flex flex-col gap-3 border-2 bg-card p-4">
              {!id && (
                <div className="flex items-center justify-between gap-2">
                  <h2 className="font-heading text-sm font-semibold">New session</h2>
                  <Button variant="ghost" size="sm" disabled={status === "STARTING"} onClick={() => {
                    setSetupOpen(false);
                    newSessionBtn.current?.focus();
                  }}>Cancel</Button>
                </div>
              )}
              <div className="flex flex-wrap items-end gap-3">
                {id && ws && sel ? (
                  // While running, show the active choice as full-contrast text, not as dimmed disabled selects.
                  <div className="flex min-w-0 flex-col gap-0.5">
                    <span className="text-xs font-medium text-muted-foreground">Active session</span>
                    <span className="text-base font-semibold">{`${sel.label} · ${ws.name}`}</span>
                  </div>
                ) : (<>
                <label className="flex flex-col gap-1 text-sm font-medium">
                  Workspace folder
                  <select aria-label="Workspace" className={selectClass} value={workspaceId} onChange={(e) => setWorkspaceId(e.target.value)}>
                    {withFolder.length === 0 && <option value="">No workspace with a folder</option>}
                    {withFolder.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
                  </select>
                </label>
                <label className="flex flex-col gap-1 text-sm font-medium">
                  Provider (connection profile)
                  <select aria-label="Provider" className={selectClass} value={profileId} onChange={(e) => setProfileId(e.target.value)}>
                    {profiles.length === 0 && <option value="">No confirmed provider</option>}
                    {profiles.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
                  </select>
                </label>
                </>)}
                <div className="ml-auto flex items-center gap-2">
                  <StateBadge state={badgeFor(status)} />
                  {id ? (
                    <Button variant="destructive" onClick={() => stop(id)}>
                      <Square /> Stop
                    </Button>
                  ) : (
                    <Button ref={startBtn} onClick={start} disabled={!ready || status === "STARTING"}>
                      <Play /> Start session
                    </Button>
                  )}
                </div>
              </div>
              {ready ? (
                <div className="flex flex-col gap-0.5 text-sm text-muted-foreground">
                  {!id && (
                    <p aria-label="Selected for start">
                      Will start <span className="font-medium text-foreground">{sel.label}</span> in{" "}
                      <span className="font-medium text-foreground">{ws.name}</span>.
                    </p>
                  )}
                  <p className="text-xs break-all" title={ws.rootPath ?? ""}>Folder: {ws.rootPath}</p>
                  <p className="text-xs break-all" title={sel.executablePath}>Executable: {sel.executablePath}</p>
                </div>
              ) : (
                <ul className="flex flex-col gap-2 text-sm" aria-label="Before you start">
                  {profiles.length === 0 && (
                    <li className="flex flex-wrap items-center gap-2">
                      <TriangleAlert aria-hidden className="size-4 text-warning" />
                      <span>No provider confirmed yet. Confirm the Claude Code or Codex executable first.</span>
                      <Button variant="outline" size="sm" onClick={() => onNavigate?.("Overview")}>Confirm executable</Button>
                    </li>
                  )}
                  {withFolder.length === 0 && (
                    <li className="flex flex-wrap items-center gap-2">
                      <TriangleAlert aria-hidden className="size-4 text-warning" />
                      <span>No workspace with a folder. Terminal sessions run in a workspace folder.</span>
                      <Button variant="outline" size="sm" onClick={() => onNavigate?.("Workspaces")}>Go to Workspaces</Button>
                    </li>
                  )}
                </ul>
              )}
              {blockedBy && (
                <p className="text-sm">
                  A session is already running. Stop it to start one in <span className="font-medium">{blockedBy.name}</span>.
                </p>
              )}
              <p role="status" className="text-sm text-muted-foreground">{status}</p>
              {reconfirm && (
                <Button variant="outline" size="sm" className="self-start" onClick={() => confirmAgain(reconfirm)}>Re-confirm executable</Button>
              )}
              {sel?.pathNow && !id && (
                <p className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
                  {`${sel.label} on PATH now resolves to ${sel.pathNow} (likely an update). Sessions use the confirmed ${sel.executablePath} until you re-confirm.`}
                  <Button variant="outline" size="sm" onClick={() => confirmAgain(sel.providerKind)}>Use new version</Button>
                </p>
              )}
            </section>
          )}
          {!id && !setupOpen && status !== "Not started" && (
            <p role="status" className="text-sm text-muted-foreground">{status}</p>
          )}
          <div className="relative flex min-h-80 flex-1 border-2 bg-terminal">
            <div ref={host} inert={!showTerminal} className="min-w-0 flex-1 overflow-hidden p-2" aria-label="Terminal output" />
            {!showTerminal && (
              <div className="absolute inset-0 grid place-content-center gap-2 bg-card p-4 text-center">
                <TerminalIcon aria-hidden className="mx-auto size-6 text-brand" />
                <p className="font-heading font-semibold">No active terminal</p>
                <p className="text-sm text-muted-foreground">
                  {setupOpen ? "Choose a workspace and provider above." : "Select New session to open a terminal."}
                </p>
              </div>
            )}
          </div>
        </Tabs.Panel>
        <Tabs.Panel value="history" className="mt-3 overflow-x-auto border-2 bg-card p-4" aria-label="Session history">
          <h2 className="mb-2 text-sm font-semibold">Recent sessions</h2>
          {history.length === 0 ? (
            <p className="text-sm text-muted-foreground">No sessions yet.</p>
          ) : (
            <table className="w-full text-left text-sm">
              <thead className="text-muted-foreground">
                <tr><th className="py-1 font-medium">Started</th><th className="font-medium">Workspace</th><th className="font-medium">Provider</th><th className="font-medium">State</th><th className="font-medium">Exit</th><th /></tr>
              </thead>
              <tbody className="divide-y">
                {history.map((s) => (
                  <tr key={s.id}>
                    <td className="py-1.5">{new Date(s.startedAt).toLocaleString()}</td>
                    <td>{wsName(s.workspaceId)}</td>
                    <td>{profileLabel(s.connectionProfileId)}</td>
                    <td><StateBadge state={s.state} /></td>
                    <td>{s.exitCode ?? "—"}</td>
                    <td>{s.state === "RUNNING" && s.id !== id && <Button variant="ghost" size="sm" onClick={() => stop(s.id)}>Stop</Button>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Tabs.Panel>
      </Tabs.Root>
    </div>
  );
}

type Badge = SessionState | "IDLE";

/** Maps the live status line to a badge state. */
const badgeFor = (status: string): Badge =>
  status.startsWith("Running") ? "RUNNING"
  : status.startsWith("Stopping") ? "STOPPING"
  : status.startsWith("Exited") ? "EXITED"
  : status.startsWith("Failed") ? "FAILED"
  : status === "STARTING" ? "STARTING"
  : "IDLE";

const BADGES: Record<Badge, { label: string; Icon: typeof Play; tone: string }> = {
  IDLE: { label: "Not started", Icon: Circle, tone: "text-muted-foreground" },
  CREATED: { label: "Starting", Icon: LoaderCircle, tone: "text-muted-foreground" },
  STARTING: { label: "Starting", Icon: LoaderCircle, tone: "text-muted-foreground" },
  RUNNING: { label: "Running", Icon: Play, tone: "text-success" },
  STOPPING: { label: "Stopping", Icon: LoaderCircle, tone: "text-warning" },
  EXITED: { label: "Stopped", Icon: Square, tone: "text-muted-foreground" },
  FAILED: { label: "Failed", Icon: CircleAlert, tone: "text-destructive" },
  INTERRUPTED: { label: "Interrupted (app closed unexpectedly)", Icon: TriangleAlert, tone: "text-warning" },
};

/** Session state as icon + text, so it never relies on colour alone. */
function StateBadge({ state }: { state: Badge }) {
  const { label, Icon, tone } = BADGES[state];
  return (
    <span className={`inline-flex items-center gap-1 rounded-sm border px-2 py-0.5 text-xs font-medium ${tone}`}>
      <Icon aria-hidden className="size-3.5" />
      {label}
    </span>
  );
}
