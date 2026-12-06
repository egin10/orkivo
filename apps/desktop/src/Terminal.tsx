import { useCallback, useEffect, useRef, useState } from "react";
import { Terminal } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import "@xterm/xterm/css/xterm.css";
import { Circle, CircleAlert, Folder, LoaderCircle, Play, Radio, Square, Terminal as TerminalIcon, TriangleAlert } from "lucide-react";
import { Button } from "@/components/ui/button";
import { WorkspaceDrawers } from "@/WorkspaceDrawers";
import { HistoryDrawer } from "@/components/ui/history-drawer";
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
export type LiveSession = { provider: string; workspace: string; workspaceId: string };
/** "Start session" from Workspaces: preselect a workspace; `n` makes repeated requests distinct. */
export type SessionRequest = { workspaceId: string; n: number };

export function SessionTerminal({
  visible = true,
  onLive,
  request = null,
  onNavigate,
  restoreId,
  onTabStatus,
  focusRequest,
}: {
  visible?: boolean;
  restoreId?: string;
  focusRequest?: object | null;
  onTabStatus?: (status: { label: string; busy: boolean; workspaceId?: string }) => void;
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
  const [historyOpen, setHistoryOpen] = useState(false);
  if (!visible && historyOpen) setHistoryOpen(false);
  const startBtn = useRef<HTMLButtonElement>(null);
  const setupRef = useRef<HTMLElement>(null);
  const [profileId, setProfileId] = useState("");
  const [id, setId] = useState<string | null>(null);
  const [seenRequest, setSeenRequest] = useState<SessionRequest | null>(null);
  if (request !== seenRequest) {
    setSeenRequest(request);
    if (request && !id) {
      setWorkspaceId(request.workspaceId);
    }
  }
  const [status, setStatus] = useState("Not started");
  const [restoring, setRestoring] = useState(!!restoreId);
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
        const live = h.find((s) => s.id === restoreId && ACTIVE.includes(s.state));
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
      })
      .finally(() => setRestoring(false));
    return () => (ro.disconnect(), t.dispose());
  }, [apply, link, restoreId]);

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
  useEffect(() => {
    // Keyboard users land on the next action: Start if ready, else the first action in the setup panel.
    if (!request || !visible || id) return;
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
  }, [request, visible, id]);
  useEffect(() => {
    if (visible && focusRequest && id) term.current?.focus();
  }, [visible, focusRequest, id]);
  const liveProvider = id ? sel?.label : undefined;
  const liveWorkspace = id ? ws?.name : undefined;
  useEffect(() => {
    onLive?.(liveProvider && liveWorkspace ? { provider: liveProvider, workspace: liveWorkspace, workspaceId } : null);
  }, [onLive, liveProvider, liveWorkspace, workspaceId]);
  useEffect(() => {
    onTabStatus?.({ label: liveProvider ?? "New terminal", busy: restoring || !!id || status === "STARTING", workspaceId });
  }, [onTabStatus, liveProvider, id, status, restoring, workspaceId]);
  return (
    <div hidden={!visible} className="h-full min-h-0">
      <div className="flex min-h-full flex-col">
        <div className="flex flex-wrap items-center justify-end gap-2 border-b-2 border-border pb-2">
          <div className="mr-auto flex min-w-0 items-center gap-2 font-mono text-xs text-muted-foreground">
            <Folder aria-hidden className="size-4 shrink-0 text-brand" />
            <span className="truncate">{ws?.name ?? "Terminal workspace"}</span>
          </div>
          {visible && <WorkspaceDrawers key={ws?.id ?? ""} workspace={ws} />}
          <HistoryDrawer title="Session history" open={historyOpen} onOpenChange={(open) => {
            setHistoryOpen(open);
            if (open) void refresh().catch((error) => setStatus(errorMessage(error)));
          }}>
          {history.length === 0 ? (
            <p className="text-sm text-muted-foreground">No sessions yet.</p>
          ) : (
            <table className="w-full min-w-max text-left text-sm [&_td]:pr-3 [&_th]:pr-3">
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
          </HistoryDrawer>
        </div>
        <div className="flex min-h-0 flex-1 flex-col gap-3 pt-3">
          <section ref={setupRef} aria-label="Session setup" className="flex flex-col gap-2 border-2 bg-card px-3 py-2">
            <div className="flex flex-wrap items-end gap-3">
              {id && ws && sel ? (
                // While running, show the active choice as full-contrast text, not as dimmed disabled selects.
                <div className="flex min-w-0 flex-wrap items-center gap-2">
                  <span className="truncate font-heading text-sm font-semibold">{sel.label}</span>
                  <span className="max-w-52 truncate font-mono text-xs text-muted-foreground" title={ws.rootPath ?? ""}>{ws.rootPath}</span>
                </div>
              ) : (<>
              <label className="flex min-w-0 max-w-full flex-col gap-1 text-sm font-medium">
                Workspace folder
                <select aria-label="Workspace" className={selectClass} value={workspaceId} onChange={(e) => setWorkspaceId(e.target.value)}>
                  {withFolder.length === 0 && <option value="">No workspace with a folder</option>}
                  {withFolder.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
                </select>
              </label>
              <label className="flex min-w-0 max-w-full flex-col gap-1 text-sm font-medium">
                Provider (connection profile)
                <select aria-label="Provider" className={selectClass} value={profileId} onChange={(e) => setProfileId(e.target.value)}>
                  {profiles.length === 0 && <option value="">No confirmed provider</option>}
                  {profiles.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
                </select>
              </label>
              </>)}
              <div className="ml-auto flex items-center gap-2">
                <StateBadge state={badgeFor(status)} />
                {id && <ShareButton id={id} />}
                {id ? (
                  <Button variant="destructive" onClick={() => stop(id)}>
                    <Square /> Stop
                  </Button>
                ) : (
                  <Button ref={startBtn} onClick={start} disabled={restoring || !ready || status === "STARTING"}>
                    <Play /> Start session
                  </Button>
                )}
              </div>
            </div>
            {!id && (ready ? (
              <div className="flex flex-col gap-0.5 text-sm text-muted-foreground">
                <p aria-label="Selected for start">
                  Will start <span className="font-medium text-foreground">{sel.label}</span> in{" "}
                  <span className="font-medium text-foreground">{ws.name}</span>.
                </p>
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
            ))}
            <p role="status" className="text-xs text-muted-foreground">{status}</p>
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
          <div className="relative flex min-h-36 flex-1 border-2 bg-terminal shadow-[3px_3px_0_var(--border)]">
            <div ref={host} inert={!showTerminal} className="min-w-0 flex-1 overflow-hidden p-2" aria-label="Terminal output" />
            {!showTerminal && (
              <div className="absolute inset-0 grid place-content-center gap-2 bg-card p-4 text-center">
                <TerminalIcon aria-hidden className="mx-auto size-6 text-brand" />
                <p className="font-heading font-semibold">No active terminal</p>
                <p className="text-sm text-muted-foreground">
                  Choose a workspace and provider, then select Start session.
                </p>
              </div>
            )}
          </div>
        </div>
      </div>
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

/** Shares the running session with devices paired to this computer's Host (off by default). */
function ShareButton({ id }: { id: string }) {
  const [shared, setShared] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => void api.sharedSessions().then((ids) => setShared(ids.includes(id)), () => {}), [id]);
  const toggle = () =>
    api.setSessionShared(id, !shared).then(
      () => (setShared(!shared), setError(null)),
      (e) => setError(errorMessage(e)),
    );
  return (
    <Button
      variant={shared ? "secondary" : "outline"}
      aria-pressed={shared}
      title={error ?? (shared ? "Paired devices can watch this session" : "Only this computer sees this session")}
      onClick={toggle}
    >
      <Radio aria-hidden /> {shared ? "Shared" : "Share"}
    </Button>
  );
}
