import { createPortal } from "react-dom";
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type MouseEvent as ReactMouseEvent } from "react";
import { Terminal } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import "@xterm/xterm/css/xterm.css";
import { Bot, ChevronRight, Circle, CircleAlert, Columns2, Folder, GitBranch, Pencil, LoaderCircle, Play, Rows2, Square, Terminal as TerminalIcon, TriangleAlert, X } from "lucide-react";
import { watchAgentActivity, type AgentStatus } from "@/agentActivity";
import { Button } from "@/components/ui/button";
import { ConfirmDialog, type ConfirmRequest } from "@/components/ui/dialog";
import { StartWorkspaceSession, type SessionChoices, type SessionLaunch } from "@/SessionSetup";
import { WorkspaceDrawers } from "@/WorkspaceDrawers";
import { HistoryDrawer } from "@/components/ui/history-drawer";
import {
  api,
  errorMessage,
  isIpcError,
  type ConnectionProfile,
  type ProviderKind,
  type SessionEvent,
  type SessionLaunchInfo,
  type SessionRecord,
  type SessionState,
  type Workspace,
} from "@/ipc";

const ACK_DELAY_MS = 16;

function openTerminal(host: HTMLDivElement, autoFit = true) {
  const colors = getComputedStyle(document.documentElement);
  const terminal = new Terminal({
    fontSize: 13,
    theme: {
      background: colors.getPropertyValue("--terminal").trim(),
      foreground: colors.getPropertyValue("--terminal-foreground").trim(),
      cursor: colors.getPropertyValue("--terminal-cursor").trim(),
    },
  });
  const fit = new FitAddon();
  terminal.loadAddon(fit);
  terminal.open(host);
  const observer = new ResizeObserver(() => {
    if (host.offsetParent) fit.fit();
  });
  if (autoFit) observer.observe(host);
  return { terminal, fit, dispose: () => { observer.disconnect(); terminal.dispose(); } };
}
const ACTIVE: SessionState[] = ["STARTING", "RUNNING", "STOPPING"];
/**
 * Sessions page. Stays mounted while the app runs (hidden when another page is shown) so the
 * live output channel survives navigation; after a webview reload it re-attaches to the
 * newest active session.
 */
export type LiveSession = {
  id: string;
  provider: string;
  workspace: string;
  workspaceId: string;
  account?: string;
  activity: AgentStatus;
  completions: number;
  /** Epoch ms of the last activity change; idle agents show time since then. */
  lastActive: number;
};
/** Workspace navigation may also carry a confirmed launch. */
/** `shell`: open a plain shell in the workspace (always a new tab); `selection`: start an agent. */
export type SessionRequest = { workspaceId: string; n: number; selection?: SessionLaunch; shell?: boolean };

export function SessionTerminal({
  visible = true,
  onLive,
  request = null,
  onNavigate,
  restoreId,
  onTabStatus,
  focusRequest,
  tabKey,
  host,
}: {
  /** SSH host for a remote tab: panes run `ssh`, and agent, files and Git tools are hidden. */
  host?: { id: string; name: string };
  visible?: boolean;
  restoreId?: string;
  /** Stable tab id; the tab's panes and shell ids are saved under it so a webview reload can re-attach them. */
  tabKey?: string;
  focusRequest?: object | null;
  onTabStatus?: (status: { label: string; busy: boolean; workspaceId?: string }) => void;
  /** Reports the running session (or null) so the app shell can show it on every page. */
  onLive?: (live: LiveSession | null) => void;
  request?: SessionRequest | null;
  /** Opens another page, e.g. Accounts to confirm a provider executable. */
  onNavigate?: (page: "Accounts" | "Workspaces") => void;
}) {
  const hostId = host?.id;
  const hostName = host?.name;
  const [agent, setAgent] = useState<{ activity: AgentStatus; completions: number; lastActive: number }>(() => ({ activity: "idle", completions: 0, lastActive: Date.now() }));
  const watcher = useRef<ReturnType<typeof watchAgentActivity> | null>(null);
  const term = useRef<Terminal | null>(null);
  const fit = useRef<FitAddon | null>(null);
  // The agent terminal lives in one persistent element so splitting can move it without restarting xterm.
  const [primaryEl] = useState(() => {
    const el = document.createElement("div");
    el.className = "absolute inset-2 overflow-hidden";
    el.setAttribute("aria-label", "Terminal output");
    return el;
  });
  // No agent: the tab is a plain shell. Starting an agent puts it in the main pane with the shells beside it.
  const [saved] = useState(() => readSavedShells(tabKey));
  const [layout, setLayout] = useState<Pane | null>(() => {
    let root = saved?.layout ?? null;
    if (root && !restoreId) root = removePane(root, MAIN);
    if (restoreId && !(root && hasPane(root, MAIN))) root = root ? { type: "split", dir: "right", ratio: 0.5, a: MAIN_PANE, b: root } : MAIN_PANE;
    return root;
  });
  const [autoShell, setAutoShell] = useState(true);
  const [selectedPane, setSelectedPane] = useState(MAIN);
  const [menu, setMenu] = useState<{ x: number; y: number; key: string } | null>(null);
  const shellIds = useRef(new Map(saved?.shells.flatMap((shell) => shell.sid ? [[shell.key, shell.sid] as const] : [])));
  const [sidTick, setSidTick] = useState(0);
  const dropMain = useCallback(() => {
    setLayout((root) => root && removePane(root, MAIN));
    setSelectedPane("");
  }, []);
  // Shells render into persistent elements (like the agent terminal) so re-splitting never restarts them.
  const [shells, setShells] = useState<Shell[]>(() => (saved?.shells ?? []).map((shell) => ({ ...shell, el: paneElement() })));
  const paneSeq = useRef(Math.max(0, ...(saved?.shells ?? []).map((shell) => Number(shell.key.split("-")[1]) || 0)));
  useEffect(() => {
    if (!tabKey) return;
    const storageKey = SHELLS_PREFIX + tabKey;
    const data: SavedShells = {
      layout,
      shells: shells.map(({ key, cwd, workspaceId, hostId }) => ({ key, cwd, workspaceId, hostId, sid: shellIds.current.get(key) })),
    };
    sessionStorage.setItem(storageKey, JSON.stringify(data));
    // Runs on tab close, not on a webview reload, so a reload keeps the saved panes.
    return () => sessionStorage.removeItem(storageKey);
  }, [tabKey, layout, shells, sidTick]);
  const [workspaces, setWorkspaces] = useState<Workspace[]>([]);
  const [profiles, setProfiles] = useState<ConnectionProfile[]>([]);
  const [workspaceId, setWorkspaceId] = useState("");
  const [setupOpen, setSetupOpen] = useState(false);
  const [setupDir, setSetupDir] = useState<string | null>(null);
  if (!visible && setupOpen) setSetupOpen(false);
  const startBtn = useRef<HTMLButtonElement>(null);
  const setupRef = useRef<HTMLElement>(null);
  const [choices, setChoices] = useState<SessionChoices>({ profileId: "", accountId: null, model: "" });
  const { profileId } = choices;
  const [id, setId] = useState<string | null>(null);
  const sessionFor = useCallback((key: string) => key === MAIN ? id ?? undefined : shellIds.current.get(key), [id]);
  const [activeLaunch, setActiveLaunch] = useState<SessionLaunchInfo>();
  const sentSize = useRef<{ id: string; rows: number; cols: number } | null>(null);
  const [seenRequest, setSeenRequest] = useState<SessionRequest | null>(null);
  const startedRequest = useRef<SessionRequest | null>(null);
  if (request !== seenRequest) {
    setSeenRequest(request);
    if (request && !id) {
      setWorkspaceId(request.workspaceId);
      if (request.selection) setChoices(request.selection.choices);
    }
  }
  const [status, setStatus] = useState("Not started");
  // The "Stopped" badge clears itself after 10 s; any new status shows again.
  const [expiredStatus, setExpiredStatus] = useState<string | null>(null);
  useEffect(() => {
    if (badgeFor(status) !== "EXITED") return;
    const timer = window.setTimeout(() => setExpiredStatus(status), 10_000);
    return () => window.clearTimeout(timer);
  }, [status]);
  const [restoring, setRestoring] = useState(!!restoreId);
  const [reconfirm, setReconfirm] = useState<ProviderKind | null>(null);

  const load = () => Promise.all([api.listWorkspaces(), api.listConnectionProfiles(), api.listSessions()]);
  const apply = useCallback(([w, p, h]: Awaited<ReturnType<typeof load>>) => {
    setWorkspaces(w);
    setProfiles(p);
    const withFolder = w.filter((x) => x.rootPath);
    setWorkspaceId((cur) => (withFolder.some((x) => x.id === cur) ? cur : withFolder[0]?.id ?? ""));
    setChoices((cur) => p.some((profile) => profile.id === cur.profileId)
      ? cur
      : { profileId: p[0]?.id ?? "", accountId: null, model: "" });
    return h;
  }, []);
  const refresh = useCallback(() => load().then(apply), [apply]);

  /** Output/event handlers for one connection; acks bytes after xterm rendered them. */
  const link = useCallback(() => {
    const t = term.current!;
    watcher.current?.dispose();
    setAgent({ activity: "idle", completions: 0, lastActive: Date.now() });
    const activity = watchAgentActivity(t, (status, finished) => {
      setAgent((previous) => ({ activity: status, completions: previous.completions + Number(finished), lastActive: Date.now() }));
    });
    watcher.current = activity;
    const l = { sid: "", rendered: 0, ended: false, timer: undefined as number | undefined };
    const ack = () => {
      // Output can arrive before start/attach resolves; retry rather than drop the ack.
      if (!l.sid) {
        l.timer = window.setTimeout(ack, ACK_DELAY_MS);
        return;
      }
      l.timer = undefined;
      void api.ackSessionOutput(l.sid, l.rendered).catch(() => {});
    };
    const onOutput = (_seq: number, data: Uint8Array) => {
      t.write(data, () => {
        activity.observe();
        l.rendered += data.length;
        l.timer ??= window.setTimeout(ack, ACK_DELAY_MS);
      });
    };
    const onEvent = (e: SessionEvent) => {
      if (e.kind === "state") {
        if (e.state === "STOPPING" || e.state === "EXITED" || e.state === "FAILED") activity.dispose();
        setStatus(e.state === "STOPPING" ? "Stopping…" : e.state);
      }
      else {
        activity.dispose();
        l.ended = true;
        setStatus("Exited");
        dropMain();
        setId(null);
        setActiveLaunch(undefined);
        sentSize.current = null;
        void refresh().catch(() => {});
      }
    };
    return { l, onOutput, onEvent, activity };
  }, [refresh, dropMain]);

  useEffect(() => {
    // Links are not enabled because terminal output is untrusted.
    const { terminal: t, fit: addon, dispose } = openTerminal(primaryEl);
    term.current = t;
    fit.current = addon;
    // Re-attach after a webview reload: the backend session outlives the page.
    let mounted = true;
    load()
      .then(async (data) => {
        if (!mounted) return;
        const h = apply(data);
        const live = h.find((s) => s.id === restoreId && ACTIVE.includes(s.state));
        if (!live) {
          dropMain();
          return;
        }
        const c = link();
        const { sent, scrollback } = await api.attachSession(live.id, c.onOutput, c.onEvent);
        if (!mounted) return;
        // shortcut: live output that races ahead of the scrollback write may render out of order; rare, only right after reload.
        t.write(scrollback, () => c.activity.observe());
        c.l.rendered += sent;
        c.l.sid = live.id;
        setWorkspaceId(live.workspaceId);
        setChoices({ profileId: live.connectionProfileId, accountId: null, model: "" });
        if (!c.l.ended) {
          setActiveLaunch(live.launch);
          setId(live.id);
          setStatus("Running (re-attached)");
        }
      })
      .catch((e) => {
        // NOT_FOUND: the DB still says active but the process is gone (it is reconciled on restart).
        if (!mounted) return;
        dropMain();
        if (!isIpcError(e) || e.code !== "NOT_FOUND") setStatus(`Failed: ${errorMessage(e)}`);
      })
      .finally(() => { if (mounted) setRestoring(false); });
    return () => {
      mounted = false;
      watcher.current?.dispose();
      dispose();
    };
  }, [apply, link, restoreId, primaryEl, dropMain]);

  const writeInput = useCallback((sessionId: string, data: string) => {
    if (data === "\x03" || data === "\x1b") watcher.current?.interrupt();
    void api.writeSessionInput(sessionId, data).catch((error) => setStatus(`Input: ${errorMessage(error)}`));
  }, []);


  useEffect(() => {
    if (!visible) return;
    load().then(apply, () => {});
  }, [visible, apply]);

  useEffect(() => {
    const t = term.current;
    if (!id || !t) return;
    const input = t.onData((data) => writeInput(id, data));
    const syncSize = (rows: number, cols: number) => {
      const last = sentSize.current;
      if (last?.id === id && last.rows === rows && last.cols === cols) return;
      const size = { id, rows, cols };
      sentSize.current = size;
      void api.resizeSession(id, rows, cols).catch(() => {
        if (sentSize.current === size) sentSize.current = null;
      });
    };
    const resize = t.onResize(({ rows, cols }) => {
      syncSize(rows, cols);
    });
    // The starting layout may have resized xterm before the start command returned an ID.
    const frame = requestAnimationFrame(() => {
      if (!visible) return;
      fit.current?.fit();
      syncSize(t.rows, t.cols);
    });
    return () => {
      cancelAnimationFrame(frame);
      input.dispose();
      resize.dispose();
    };
  }, [id, visible, writeInput]);

  const start = useCallback(async (workspace: string, selection: SessionLaunch) => {
    const t = term.current!;
    setStatus("STARTING");
    // Agent takes the main (left) pane; whatever shells were open move to its right.
    setLayout((root) => !root ? MAIN_PANE : hasPane(root, MAIN) ? root : { type: "split", dir: "right", ratio: 0.5, a: MAIN_PANE, b: root });
    setSelectedPane(MAIN);
    await new Promise((resolve) => requestAnimationFrame(resolve));
    // A pending auto-shell frame may have selected its shell meanwhile; the new agent stays the active pane.
    setSelectedPane(MAIN);
    fit.current?.fit();
    t.reset();
    setReconfirm(null);
    const c = link();
    const { rows, cols } = t;
    try {
      const rec = await api.startSession(
        workspace, selection.choices.profileId, rows, cols, c.onOutput, c.onEvent, selection.launch,
      );
      c.l.sid = rec.id;
      if (!c.l.ended) {
        sentSize.current = { id: rec.id, rows, cols };
        setActiveLaunch(rec.launch);
        setId(rec.id);
        setStatus("Running");
        t.focus();
      }
    } catch (e) {
      c.activity.dispose();
      dropMain();
      setStatus(`Failed: ${errorMessage(e)}`);
      if (isIpcError(e) && (e.code === "EXECUTABLE_CHANGED" || e.code === "EXECUTABLE_UNTRUSTED")) {
        setReconfirm(selection.providerKind);
      }
    }
    void refresh().catch(() => {});
  }, [link, refresh, dropMain]);

  useEffect(() => {
    if (!request?.selection || startedRequest.current === request || !visible || restoring || id) return;
    const selection = request.selection;
    const frame = requestAnimationFrame(() => {
      startedRequest.current = request;
      void start(request.workspaceId, selection);
    });
    return () => cancelAnimationFrame(frame);
  }, [request, visible, restoring, id, start]);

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

  const stop = (sid: string) => {
    if (sid === id) watcher.current?.interrupt();
    void api.stopSession(sid).catch((e) => setStatus(`Failed: ${errorMessage(e)}`));
  };
  const withFolder = workspaces.filter((w) => w.rootPath);
  const ws = workspaces.find((w) => w.id === workspaceId);
  const sel = profiles.find((p) => p.id === profileId);
  const ready = ws && sel;
  const showTerminal = !!id || status === "STARTING";
  useEffect(() => {
    // Keyboard users land on the next action: Start if ready, else the first action in the setup panel.
    if (!request || request.selection || request.shell || !visible || id) return;
    const raf = requestAnimationFrame(() => {
      const b = startBtn.current;
      if (b && !b.disabled) b.focus();
      else
        (
          setupRef.current?.querySelector<HTMLElement>('[aria-label="Before you start"] button') ??
          setupRef.current?.querySelector<HTMLElement>("button:not([disabled])")
        )?.focus();
    });
    return () => cancelAnimationFrame(raf);
  }, [request, visible, id]);
  useEffect(() => {
    if (visible && focusRequest && id) term.current?.focus();
  }, [visible, focusRequest, id]);
  const liveProvider = id ? activeLaunch?.profileLabel ?? sel?.label : undefined;
  const liveWorkspace = id ? ws?.name : undefined;
  useEffect(() => {
    onLive?.(id && liveProvider && liveWorkspace ? {
      id, provider: liveProvider, workspace: liveWorkspace, workspaceId,
      account: activeLaunch?.accountName ?? undefined, ...agent,
    } : null);
  }, [onLive, id, liveProvider, liveWorkspace, workspaceId, activeLaunch?.accountName, agent]);
  // Shell-only tab: label it with the folder name of the selected (or first) shell, following `cd`.
  const [shellDir, setShellDir] = useState<string | null>(null);
  const labelShell = shells.some((shell) => shell.key === selectedPane) ? selectedPane : shells[0]?.key;
  useEffect(() => {
    if (id || !labelShell) return;
    let active = true;
    const read = () => {
      const sid = shellIds.current.get(labelShell);
      if (sid) void api.sessionCwd(sid).then((dir) => { if (active) setShellDir(dir); }, () => {});
    };
    read();
    const timer = window.setInterval(read, 2000);
    return () => { active = false; window.clearInterval(timer); };
  }, [id, labelShell, sidTick]);
  const dirName = shellDir?.split(/[\\/]/).filter(Boolean).at(-1) ?? shellDir;
  useEffect(() => {
    const label = hostName ?? liveProvider ?? ((labelShell && dirName) || "New terminal");
    onTabStatus?.({ label, busy: restoring || !!id || status === "STARTING", workspaceId });
  }, [onTabStatus, hostName, liveProvider, labelShell, dirName, id, status, restoring, workspaceId]);
  const folderWs = ws?.rootPath ? ws.id : "";
  // A tab opened without a workspace (Add tab) runs its shells from the home folder, not the default workspace.
  const shellWs = request ? folderWs : "";
  const openShell = useCallback(() => {
    const key = `shell-${++paneSeq.current}`;
    const el = paneElement();
    setShells((list) => [...list, { key, cwd: null, el, workspaceId: shellWs, hostId }]);
    setLayout((root) => root ?? { type: "leaf", key });
    setSelectedPane(key);
    setAutoShell(true);
  }, [shellWs, hostId]);
  useEffect(() => {
    if (layout || restoring || !autoShell || (request && !folderWs && !hostId) || !visible) return;
    const frame = requestAnimationFrame(openShell);
    return () => cancelAnimationFrame(frame);
  }, [layout, restoring, autoShell, folderWs, request, hostId, visible, openShell]);
  /** Splits a pane; the new shell starts in the current folder of the pane being split. */
  const splitPane = async (key: string, dir: SplitDir) => {
    setMenu(null);
    // Remote panes open a new ssh connection; its folder cannot be read locally.
    const source = host ? null : key === MAIN ? id : shellIds.current.get(key);
    const cwd = source ? await api.sessionCwd(source).catch(() => null) : null;
    const next = `shell-${++paneSeq.current}`;
    const el = paneElement();
    setShells((list) => [...list, { key: next, cwd, el, workspaceId, hostId: host?.id }]);
    setLayout((root) => root && replacePane(root, key, { type: "split", dir, ratio: 0.5, a: { type: "leaf", key }, b: { type: "leaf", key: next } }));
    setSelectedPane(next);
  };
  const [confirm, setConfirm] = useState<ConfirmRequest | null>(null);
  const askClosePane = (key: string) => { setMenu(null); setConfirm({
    title: "Close this terminal pane?", description: "The shell in this pane and anything running in it are ended.",
    action: "Close pane", run: () => closePane(key),
  }); };
  const askStop = (sid: string) => { setMenu(null); setConfirm({
    title: "Stop the agent?", description: "The agent session ends; unsaved work in its conversation is lost. Its history stays in Session History.",
    action: "Stop agent", run: () => stop(sid),
  }); };
  const closePane = (key: string) => {
    setMenu(null);
    if (key === MAIN) return;
    shellIds.current.delete(key);
    setShells((list) => list.filter((shell) => shell.key !== key));
    setLayout((root) => {
      const next = root && removePane(root, key);
      // Closing the last pane leaves an empty tab instead of respawning a shell.
      if (!next) setAutoShell(false);
      return next;
    });
    setSelectedPane(MAIN);
    term.current?.focus();
  };
  // Shell panes are portals, so React events reach them through the portal, not the leaf; both use these.
  const paneEvents = (key: string) => ({
    onFocusCapture: () => setSelectedPane(key),
    onContextMenu: (e: ReactMouseEvent) => {
      if (!layout) return;
      e.preventDefault();
      e.stopPropagation();
      setSelectedPane(key);
      setMenu({ x: e.clientX, y: e.clientY, key });
    },
  });
  const shellEl = (key: string) => shells.find((shell) => shell.key === key)?.el;
  const renderPane = (pane: Pane): React.ReactNode => {
    if (pane.type === "split") {
      const row = pane.dir === "right";
      return (
        <div className={`flex h-full w-full min-h-0 min-w-0 ${row ? "flex-row" : "flex-col"}`}>
          <div className="relative flex min-h-0 min-w-0" style={{ flex: `${pane.ratio} 1 0` }}>{renderPane(pane.a)}</div>
          <Divider row={row} ratio={pane.ratio} onRatio={(ratio) => setLayout((root) => root && setRatio(root, pane, ratio))} />
          <div className="relative flex min-h-0 min-w-0" style={{ flex: `${1 - pane.ratio} 1 0` }}>{renderPane(pane.b)}</div>
        </div>
      );
    }
    const ring = layout?.type === "split" && selectedPane === pane.key ? "outline outline-1 -outline-offset-1 outline-brand" : "";
    return (
      <div key={pane.key} className={`relative h-full w-full min-h-0 min-w-0 bg-terminal ${ring}`}
        {...paneEvents(pane.key)}>
        {pane.key === MAIN
          ? <Slot el={primaryEl} inert={!showTerminal} />
          : shellEl(pane.key) && <Slot el={shellEl(pane.key)!} inert={false} />}
      </div>
    );
  };
  return (
    <div hidden={!visible} className="h-full min-h-0">
      <div className="flex h-full min-h-0 flex-col">
        <header aria-label="Session details" className="flex shrink-0 flex-wrap items-center justify-end gap-2 border-b-2 border-border pb-2">
          {layout && !host && <PathBar visible={visible} paneKey={selectedPane} sessionFor={sessionFor} sidTick={sidTick}
            canNavigate={selectedPane !== MAIN && !!shellEl(selectedPane)} />}
          <div className="ml-auto flex shrink-0 flex-wrap items-center gap-2">
              {!["RUNNING", "IDLE"].includes(badgeFor(status)) && status !== expiredStatus && <StateBadge state={badgeFor(status)} />}
              {layout && <>
                {ws && !host && <BranchLabel workspaceId={ws.id} visible={visible} paneKey={selectedPane} sessionFor={sessionFor} sidTick={sidTick} />}
                <Button variant="ghost" size="icon" aria-label="Split terminal right"
                  title="Split right (or right-click a pane)" onClick={() => void splitPane(selectedPane, "right")}><Columns2 /></Button>
                <Button variant="ghost" size="icon" aria-label="Split terminal down"
                  title="Split down (or right-click a pane)" onClick={() => void splitPane(selectedPane, "down")}><Rows2 /></Button>
                {selectedPane !== MAIN && shellEl(selectedPane) && <Button variant="ghost" size="icon" aria-label="Close split pane"
                  title="Close split pane" onClick={() => askClosePane(selectedPane)}><X /></Button>}
              </>}
              {host ? (
                <span className="font-mono text-xs text-muted-foreground" title="Remote host (ssh)">ssh · {host.name}</span>
              ) : id ? (selectedPane === MAIN || !shellEl(selectedPane)) && (
                // Stop belongs to the agent: shown only while the agent pane is the active one.
                <Button variant="destructive" size="icon" aria-label="Stop" title="Stop session" onClick={() => askStop(id)}>
                  <Square />
                </Button>
              ) : (
                <Button ref={startBtn} size="icon" aria-label="Start agent" title="Start agent" onClick={() => {
                  // Default to the active pane's current folder; the dialog still offers the workspace folder.
                  const sid = sessionFor(selectedPane);
                  void (sid ? api.sessionCwd(sid).catch(() => null) : Promise.resolve(null)).then((dir) => {
                    setSetupDir(dir);
                    setSetupOpen(true);
                  });
                }}
                  disabled={restoring || !ready || status === "STARTING"}>
                  <Bot />
                </Button>
              )}
            {visible && !host && <WorkspaceDrawers key={ws?.id ?? ""} workspace={ws} sessionFor={() => sessionFor(selectedPane)} />}
          </div>
        </header>
        <div className="flex min-h-0 flex-1 flex-col gap-3 pt-3">
          <section ref={setupRef} aria-label="Session setup" className="flex shrink-0 flex-col gap-2 empty:hidden">
            {!id && !ready && !host && (
              <ul className="flex flex-col gap-2 text-sm" aria-label="Before you start">
                {profiles.length === 0 && (
                  <li className="flex flex-wrap items-center gap-2">
                    <TriangleAlert aria-hidden className="size-4 text-warning" />
                    <span>No provider confirmed yet. Confirm the Claude Code or Codex executable first.</span>
                    <Button variant="outline" size="sm" onClick={() => onNavigate?.("Accounts")}>Confirm executable</Button>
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
            {(status.startsWith("Failed:") || status.startsWith("Input:") || status.startsWith("Re-confirmed")) &&
              <p role="status" className="text-xs text-muted-foreground">{status}</p>}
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
          {setupOpen && (
            <StartWorkspaceSession workspace={ws} workspaceOptions={withFolder} initialChoices={choices} currentDir={setupDir}
              onClose={() => setSetupOpen(false)}
              onConfirmProvider={() => {
                setSetupOpen(false);
                onNavigate?.("Accounts");
              }}
              onStart={(selection, workspace) => {
                setSetupOpen(false);
                setWorkspaceId(workspace);
                setChoices(selection.choices);
                void start(workspace, selection);
              }} />
          )}
          <div className="relative grid min-h-0 flex-1 grid-cols-1 grid-rows-1 border-2 bg-terminal shadow-[3px_3px_0_var(--border)]">
            {layout && renderPane(layout)}
            {!layout?.type || !hasPane(layout, MAIN) ? <div hidden><Slot el={primaryEl} inert /></div> : null}
            {shells.map((shell) => createPortal(
              <div className="absolute inset-0" {...paneEvents(shell.key)}>
                <ShellPane workspaceId={shell.workspaceId} cwd={shell.cwd} sid={shell.sid} hostId={shell.hostId} selected={selectedPane === shell.key}
                  onStarted={(sid) => { shellIds.current.set(shell.key, sid); setSidTick((n) => n + 1); }} onExit={() => closePane(shell.key)} />
              </div>,
              shell.el, shell.key,
            ))}
            <ConfirmDialog request={confirm} onCancel={() => setConfirm(null)} />
            {menu && (
              <PaneMenu x={menu.x} y={menu.y} main={menu.key === MAIN} onClose={() => setMenu(null)}
                onSplit={(dir) => void splitPane(menu.key, dir)}
                onRemove={() => {
                  // The agent terminal closes by stopping its session; shell panes just close.
                  if (menu.key === MAIN) { setMenu(null); if (id) askStop(id); }
                  else askClosePane(menu.key);
                }} />
            )}
            {!layout && !restoring && status !== "STARTING" && (
              <div className="absolute inset-0 grid place-content-center gap-2 bg-card p-4 text-center">
                <TerminalIcon aria-hidden className="mx-auto size-6 text-brand" />
                <p className="font-heading font-semibold">No active terminal</p>
                <p className="text-sm text-muted-foreground">
                  Use Start agent to run an agent{folderWs ? ", or open a plain shell" : ""}.
                </p>
                {folderWs && <Button variant="outline" size="sm" className="mx-auto" onClick={openShell}>
                  <TerminalIcon aria-hidden /> Open shell</Button>}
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

type SplitDir = "right" | "down";
/** `sid` is set for shells restored after a reload; the pane re-attaches to it. */
type Shell = { key: string; cwd: string | null; el: HTMLDivElement; workspaceId: string; sid?: string; hostId?: string };
type SavedShells = { layout: Pane | null; shells: Omit<Shell, "el">[] };
const SHELLS_PREFIX = "orkivo.shells.";
function readSavedShells(tabKey?: string): SavedShells | null {
  if (!tabKey) return null;
  try {
    return JSON.parse(sessionStorage.getItem(SHELLS_PREFIX + tabKey) ?? "null") as SavedShells | null;
  } catch {
    return null;
  }
}
/** Shell ids saved by any tab; only these survive the orphan cleanup after a reload. */
function savedShellIds(): string[] {
  return Object.keys(sessionStorage).filter((key) => key.startsWith(SHELLS_PREFIX))
    .flatMap((key) => readSavedShells(key.slice(SHELLS_PREFIX.length))?.shells.flatMap((shell) => shell.sid ?? []) ?? []);
}
function paneElement() {
  const el = document.createElement("div");
  el.className = "absolute inset-0";
  return el;
}
const hasPane = (pane: Pane, key: string): boolean =>
  pane.type === "leaf" ? pane.key === key : hasPane(pane.a, key) || hasPane(pane.b, key);
type Pane = { type: "leaf"; key: string } | { type: "split"; dir: SplitDir; ratio: number; a: Pane; b: Pane };
const MAIN = "main";
const MAIN_PANE: Pane = { type: "leaf", key: MAIN };

/** Sets the size ratio of one split node (matched by identity). */
function setRatio(pane: Pane, target: Pane, ratio: number): Pane {
  if (pane === target && pane.type === "split") return { ...pane, ratio };
  if (pane.type === "leaf") return pane;
  return { ...pane, a: setRatio(pane.a, target, ratio), b: setRatio(pane.b, target, ratio) };
}

/** Draggable 1px line between panes; arrow keys also resize. */
function Divider({ row, ratio, onRatio }: { row: boolean; ratio: number; onRatio: (ratio: number) => void }) {
  const clamp = (value: number) => Math.min(0.9, Math.max(0.1, value));
  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    const line = e.currentTarget;
    const box = line.parentElement!.getBoundingClientRect();
    line.setPointerCapture(e.pointerId);
    const move = (ev: PointerEvent) =>
      onRatio(clamp(row ? (ev.clientX - box.left) / box.width : (ev.clientY - box.top) / box.height));
    const up = () => {
      line.removeEventListener("pointermove", move);
      line.removeEventListener("pointerup", up);
      line.removeEventListener("pointercancel", up);
    };
    line.addEventListener("pointermove", move);
    line.addEventListener("pointerup", up);
    line.addEventListener("pointercancel", up);
  };
  const onKeyDown = (e: React.KeyboardEvent) => {
    const step = { ArrowLeft: -0.05, ArrowUp: -0.05, ArrowRight: 0.05, ArrowDown: 0.05 }[e.key];
    if (step === undefined) return;
    e.preventDefault();
    onRatio(clamp(ratio + step));
  };
  return (
    <div role="separator" tabIndex={0} aria-label="Resize panes" aria-orientation={row ? "vertical" : "horizontal"}
      aria-valuenow={Math.round(ratio * 100)} aria-valuemin={10} aria-valuemax={90}
      onPointerDown={onPointerDown} onKeyDown={onKeyDown}
      className={`group relative z-10 shrink-0 touch-none bg-border outline-none hover:bg-brand focus-visible:bg-brand ${
        row ? "w-px cursor-col-resize" : "h-px cursor-row-resize"}`}>
      <span aria-hidden className={`absolute ${row ? "inset-y-0 -inset-x-1" : "inset-x-0 -inset-y-1"}`} />
    </div>
  );
}
export function replacePane(pane: Pane, key: string, next: Pane): Pane {
  if (pane.type === "leaf") return pane.key === key ? next : pane;
  return { ...pane, a: replacePane(pane.a, key, next), b: replacePane(pane.b, key, next) };
}
/** Removes a leaf; its sibling takes the parent's place. */
export function removePane(pane: Pane, key: string): Pane | null {
  if (pane.type === "leaf") return pane.key === key ? null : pane;
  const a = removePane(pane.a, key);
  const b = removePane(pane.b, key);
  return a && b ? { ...pane, a, b } : a ?? b;
}

/** Mounts a persistent element (the agent terminal) wherever its pane currently is. */
function Slot({ el, inert }: { el: HTMLElement; inert: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    ref.current!.appendChild(el);
  }, [el]);
  return <div ref={ref} inert={inert} className="contents" />;
}

// Shells left by a previous page (webview reload) have no owner; stop them once before starting new ones.
let orphanCleanup: Promise<unknown> | null = null;
const clearOrphanShells = () => (orphanCleanup ??= api.stopOrphanShells(savedShellIds()).catch(() => 0));

/** A split pane running the user's shell; stopped when the pane closes. */
function ShellPane({ workspaceId, cwd, sid: restoreSid, hostId, selected, onStarted, onExit }: {
  workspaceId: string;
  /** Focus the shell once it starts only if its pane is still the selected one (an agent may have taken over). */
  selected: boolean;
  hostId?: string;
  cwd: string | null;
  sid?: string;
  onStarted: (sid: string) => void;
  onExit: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const callbacks = useRef({ onStarted, onExit, selected });
  useLayoutEffect(() => { callbacks.current = { onStarted, onExit, selected }; });
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    const { terminal: t, fit, dispose } = openTerminal(ref.current!);
    fit.fit();
    let sid = "";
    let closed = false;
    let rendered = 0;
    let timer: number | undefined;
    const ack = () => {
      timer = undefined;
      if (sid) void api.ackSessionOutput(sid, rendered).catch(() => {});
    };
    const input = t.onData((data) => { if (sid) void api.writeSessionInput(sid, data).catch(() => {}); });
    const resize = t.onResize(({ rows, cols }) => { if (sid) void api.resizeSession(sid, rows, cols).catch(() => {}); });
    const onOutput = (_seq: number, data: Uint8Array) => {
      t.write(data, () => {
        rendered += data.length;
        timer ??= window.setTimeout(ack, ACK_DELAY_MS);
      });
    };
    const onEvent = (e: SessionEvent) => {
      if (e.kind === "exit" && !closed) callbacks.current.onExit();
    };
    // After a reload, re-attach to the saved shell; if it is gone, start a fresh one in the same folder.
    const attach = async () => {
      if (!restoreSid) return null;
      try {
        const { sent, scrollback } = await api.attachSession(restoreSid, onOutput, onEvent);
        t.write(scrollback);
        rendered = sent;
        return restoreSid;
      } catch {
        return null;
      }
    };
    clearOrphanShells()
      .then(attach)
      .then((id) => id ?? (closed ? Promise.reject(new Error("closed")) : api.startShell(workspaceId, cwd, t.rows, t.cols, onOutput, onEvent, hostId ?? null)))
      .then((id) => {
        sid = id;
        if (closed) void api.stopSession(id).catch(() => {});
        else {
          callbacks.current.onStarted(id);
          void api.resizeSession(id, t.rows, t.cols).catch(() => {});
          if (callbacks.current.selected) t.focus();
        }
      }, (e) => { if (!closed) setError(errorMessage(e)); });
    return () => {
      closed = true;
      window.clearTimeout(timer);
      input.dispose();
      resize.dispose();
      if (sid) void api.stopSession(sid).catch(() => {});
      dispose();
    };
  }, [workspaceId, cwd, restoreSid, hostId]);
  return (
    <>
      <div ref={ref} role="region" aria-label="Split terminal pane" className="absolute inset-2 overflow-hidden" />
      {error && <p role="alert" className="absolute inset-x-2 bottom-2 text-xs text-destructive">{error}</p>}
    </>
  );
}

/** Right-click menu for a terminal pane. */
function PaneMenu({ x, y, main, onSplit, onRemove, onClose }: {
  x: number; y: number; main: boolean;
  onSplit: (dir: SplitDir) => void; onRemove: () => void; onClose: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    ref.current?.querySelector("button")?.focus();
    const away = (e: Event) => { if (!ref.current?.contains(e.target as Node)) onClose(); };
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("pointerdown", away);
    window.addEventListener("keydown", key);
    return () => { window.removeEventListener("pointerdown", away); window.removeEventListener("keydown", key); };
  }, [onClose]);
  const item = "flex w-full items-center gap-2 px-3 py-1.5 text-left text-sm hover:bg-accent focus-visible:bg-accent outline-none";
  return (
    <div ref={ref} role="menu" aria-label="Pane actions" style={{ left: x, top: y }}
      className="fixed z-50 min-w-44 border-2 bg-popover py-1 text-popover-foreground shadow-lg">
      <button type="button" role="menuitem" className={item} onClick={() => onSplit("right")}><Columns2 aria-hidden className="size-4" /> Split right</button>
      <button type="button" role="menuitem" className={item} onClick={() => onSplit("down")}><Rows2 aria-hidden className="size-4" /> Split down</button>
      <div role="separator" className="my-1 h-px bg-border" />
      <button type="button" role="menuitem" className={`${item} text-destructive`} onClick={onRemove}>
        <X aria-hidden className="size-4" /> {main ? "Close terminal (stop session)" : "Close terminal"}
      </button>
    </div>
  );
}

/** The selected pane's current folder, Explorer style: click a part, or type a path, to `cd` the shell there. */
function PathBar({ visible, paneKey, sessionFor, sidTick, canNavigate }: {
  visible: boolean;
  paneKey: string;
  sessionFor: (paneKey: string) => string | undefined;
  sidTick: number;
  /** Only a shell pane can be sent `cd`; the agent pane shows its folder read-only. */
  canNavigate: boolean;
}) {
  const [dir, setDir] = useState<string | null>(null);
  const [typing, setTyping] = useState<string | null>(null);
  const [error, setError] = useState("");
  // Explorer-style folder menu opened from a chevron: the folders inside `base`.
  const [menu, setMenu] = useState<{ x: number; y: number; base: string; names: string[] | null } | null>(null);
  const read = useCallback(() => {
    const sid = sessionFor(paneKey);
    // Follows the active pane: a pane with no process yet shows nothing.
    return sid ? api.sessionCwd(sid).then(setDir, () => setDir(null)) : Promise.resolve().then(() => setDir(null));
  }, [paneKey, sessionFor]);
  useEffect(() => {
    if (!visible) return;
    void read();
    const timer = window.setInterval(() => void read(), 2000);
    return () => window.clearInterval(timer);
  }, [visible, read, sidTick]);
  if (!dir) return null;
  const windows = /^[A-Za-z]:[\\/]|^\\\\/.test(dir);
  const sep = windows ? "\\" : "/";
  const parts = dir.split(/[\\/]/).filter(Boolean);
  // Each crumb's full path: "/a/b" on Unix, "C:\\a\\b" on Windows.
  const pathAt = (i: number) => windows ? parts.slice(0, i + 1).join(sep) + (i === 0 ? sep : "") : `/${parts.slice(0, i + 1).join("/")}`;
  const go = (target: string) => {
    setTyping(null);
    const sid = sessionFor(paneKey);
    if (!sid || !target.trim()) return;
    setError("");
    void api.sessionCd(sid, target.trim()).then((now) => { setDir(now); window.setTimeout(() => void read(), 500); }, (e) => setError(errorMessage(e)));
  };
  const join = (base: string, name: string) => base.endsWith(sep) || base.endsWith("/") ? base + name : base + sep + name;
  const openMenu = (e: ReactMouseEvent, base: string) => {
    const box = e.currentTarget.getBoundingClientRect();
    setMenu({ x: box.left, y: box.bottom + 2, base, names: null });
    void api.listSubfolders(base).then(
      (names) => setMenu((m) => m?.base === base ? { ...m, names } : m),
      (err) => { setMenu(null); setError(errorMessage(err)); },
    );
  };
  const chevron = (base: string) => (
    <button type="button" aria-label={`Folders in ${base}`} title="Show folders" aria-haspopup="menu"
      className="shrink-0 px-0.5 text-muted-foreground hover:bg-accent hover:text-foreground"
      onClick={(e) => openMenu(e, base)}><ChevronRight aria-hidden className="size-3" /></button>
  );
  if (typing !== null) {
    return (
      <form className="mr-auto min-w-0 flex-1" onSubmit={(e) => { e.preventDefault(); go(typing); }}>
        <input autoFocus aria-label="Go to folder" value={typing} onChange={(e) => setTyping(e.target.value)}
          onBlur={() => setTyping(null)} onKeyDown={(e) => { if (e.key === "Escape") setTyping(null); }}
          className="w-full border bg-background px-2 py-0.5 font-mono text-xs" />
      </form>
    );
  }
  return (
    <nav aria-label="Current folder" title={dir} className="mr-auto flex min-w-0 flex-1 items-center gap-0.5 border px-1 py-0.5 font-mono text-xs"
      onDoubleClick={() => canNavigate && setTyping(dir)}>
      <Folder aria-hidden className="mx-1 size-3.5 shrink-0" />
      {!windows && (canNavigate ? chevron("/") : <span className="text-muted-foreground">/</span>)}
      {parts.map((part, i) => (
        <span key={i} className={`flex items-center ${i < parts.length - 2 ? "min-w-0 shrink" : "shrink-0"}`}>
          {i > 0 && (canNavigate ? chevron(pathAt(i - 1)) : <ChevronRight aria-hidden className="size-3 shrink-0 text-muted-foreground" />)}
          <button type="button" disabled={!canNavigate || i === parts.length - 1} title={pathAt(i)}
            className="truncate px-1 hover:bg-accent disabled:cursor-default disabled:hover:bg-transparent"
            onClick={() => go(pathAt(i))}>{part}</button>
        </span>
      ))}
      {canNavigate && parts.length > 0 && chevron(pathAt(parts.length - 1))}
      {menu && (
        <>
          <div className="fixed inset-0 z-40" onClick={() => setMenu(null)} />
          <div role="menu" aria-label={`Folders in ${menu.base}`} onKeyDown={(e) => { if (e.key === "Escape") setMenu(null); }}
            className="fixed z-50 flex max-h-80 w-64 flex-col gap-0.5 overflow-y-auto overscroll-contain border-2 bg-popover p-1 font-sans text-sm shadow-md"
            style={{ left: menu.x, top: menu.y }}>
            {menu.names === null ? <span className="px-2 py-1 text-muted-foreground">Loading…</span>
              : menu.names.length === 0 ? <span className="px-2 py-1 text-muted-foreground">No folders</span>
              : menu.names.map((name, i) => (
                <button key={name} role="menuitem" type="button" autoFocus={i === 0}
                  title={name}
                  // shrink-0: in a scrolling column, shrinking rows would overlap each other.
                  className="flex min-h-7 w-full shrink-0 items-center gap-2 px-2 py-1 text-left leading-5 hover:bg-accent focus:bg-accent focus:outline-none"
                  onClick={() => { setMenu(null); go(join(menu.base, name)); }}>
                  <Folder aria-hidden className="size-3.5 shrink-0" /><span className="min-w-0 truncate">{name}</span>
                </button>
              ))}
          </div>
        </>
      )}
      {canNavigate && <button type="button" aria-label="Type a folder path" title="Type a folder path (or double-click)"
        className="ml-auto shrink-0 px-1 hover:bg-accent" onClick={() => setTyping(dir)}><Pencil aria-hidden className="size-3" /></button>}
      {error && <span role="alert" className="shrink-0 text-destructive">{error}</span>}
    </nav>
  );
}

/** Current Git branch of the workspace; refreshed while visible because agents may switch branches. */
function BranchLabel({ workspaceId, visible, paneKey, sessionFor, sidTick }: {
  workspaceId: string;
  visible: boolean;
  /** Selected pane; the branch follows that pane's current folder. */
  paneKey: string;
  sessionFor: (paneKey: string) => string | undefined;
  sidTick: number;
}) {
  const [branch, setBranch] = useState<string | null>(null);
  useEffect(() => {
    if (!visible) return;
    let active = true;
    const load = () => {
      const sid = sessionFor(paneKey);
      // Falls back to the workspace folder until the pane's process is known.
      const request = sid ? api.sessionBranch(sid).catch(() => api.workspaceBranch(workspaceId)) : api.workspaceBranch(workspaceId);
      return request.then((b) => { if (active) setBranch(b); }, () => {});
    };
    void load();
    const timer = window.setInterval(load, 3000);
    return () => { active = false; window.clearInterval(timer); };
  }, [workspaceId, visible, paneKey, sessionFor, sidTick]);
  if (!branch) return null;
  return (
    <span title={`Git branch: ${branch}`} className="inline-flex max-w-48 items-center gap-1 border px-2 py-0.5 font-mono text-xs">
      <GitBranch aria-hidden className="size-3.5 shrink-0" />
      <span className="truncate">{branch}</span>
    </span>
  );
}

/** All agent sessions on this computer; opened from the right end of the Spaces tab bar. */
export function SessionHistory({ liveIds }: { liveIds: string[] }) {
  const [open, setOpen] = useState(false);
  const [data, setData] = useState<{ history: SessionRecord[]; workspaces: Workspace[]; profiles: ConnectionProfile[] } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = () => Promise.all([api.listSessions(), api.listWorkspaces(), api.listConnectionProfiles()]).then(
    ([history, workspaces, profiles]) => setData({ history, workspaces, profiles }),
    (failure) => setError(errorMessage(failure)),
  );
  const stop = (sid: string) => api.stopSession(sid).then(load, (failure) => setError(errorMessage(failure)));
  const wsName = (wid: string) => data?.workspaces.find((w) => w.id === wid)?.name ?? "(removed)";
  const profileLabel = (pid: string) => data?.profiles.find((p) => p.id === pid)?.label ?? "(unknown)";
  return (
    <HistoryDrawer wide title="Session history" open={open} onOpenChange={(next) => {
      setOpen(next);
      setError(null);
      if (next) void load();
    }}>
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      {data?.history.length === 0 ? (
        <p className="text-sm text-muted-foreground">No sessions yet.</p>
      ) : data && (
        <table className="w-full min-w-max text-left text-sm [&_td]:pr-3 [&_th]:pr-3">
          <thead className="text-muted-foreground">
            <tr><th className="py-1 font-medium">Started</th><th className="font-medium">Workspace</th><th className="font-medium">Provider</th><th className="font-medium">State</th><th className="font-medium">Exit</th><th /></tr>
          </thead>
          <tbody className="divide-y">
            {data.history.map((s) => (
              <tr key={s.id}>
                <td className="py-1.5">{new Date(s.startedAt).toLocaleString()}</td>
                <td>{wsName(s.workspaceId)}</td>
                <td>{profileLabel(s.connectionProfileId)}</td>
                <td><StateBadge state={s.state} /></td>
                <td>{s.exitCode ?? "—"}</td>
                {/* Sessions shown in a tab are stopped from that tab. */}
                <td>{s.state === "RUNNING" && !liveIds.includes(s.id) && <Button variant="ghost" size="sm" onClick={() => void stop(s.id)}>Stop</Button>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </HistoryDrawer>
  );
}
