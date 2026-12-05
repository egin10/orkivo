import { useEffect, useRef, useState } from "react";
import { Terminal } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import "@xterm/xterm/css/xterm.css";
import { Button } from "@/components/ui/button";
import { api, errorMessage, type ConnectionProfile, type Workspace } from "@/ipc";

const ACK_DELAY_MS = 16;
const selectClass = "h-8 rounded-lg border border-input bg-transparent px-2 text-sm";

/** Phase 01 engine check: one session for a confirmed provider in a workspace folder. */
export function SessionTerminal() {
  const host = useRef<HTMLDivElement>(null);
  const term = useRef<Terminal | null>(null);
  const fit = useRef<FitAddon | null>(null);
  const [workspaces, setWorkspaces] = useState<Workspace[]>([]);
  const [profiles, setProfiles] = useState<ConnectionProfile[]>([]);
  const [workspaceId, setWorkspaceId] = useState("");
  const [profileId, setProfileId] = useState("");
  const [id, setId] = useState<string | null>(null);
  const [status, setStatus] = useState("Not started");

  useEffect(() => {
    Promise.all([api.listWorkspaces(), api.listConnectionProfiles()]).then(([w, p]) => {
      const withFolder = w.filter((x) => x.rootPath);
      setWorkspaces(withFolder);
      setProfiles(p);
      setWorkspaceId(withFolder[0]?.id ?? "");
      setProfileId(p[0]?.id ?? "");
    }, (e) => setStatus(`Failed: ${errorMessage(e)}`));
  }, []);

  useEffect(() => {
    // Links are not enabled: terminal output is untrusted.
    const t = new Terminal({ fontSize: 13 });
    const f = new FitAddon();
    t.loadAddon(f);
    t.open(host.current!);
    f.fit();
    term.current = t;
    fit.current = f;
    return () => t.dispose();
  }, []);

  useEffect(() => {
    const t = term.current;
    if (!id || !t) return;
    const input = t.onData((d) =>
      void api.writeSessionInput(id, d).catch((e) => setStatus(`Input: ${errorMessage(e)}`)),
    );
    const resize = t.onResize(({ rows, cols }) => void api.resizeSession(id, rows, cols).catch(() => {}));
    const onWindow = () => fit.current?.fit();
    window.addEventListener("resize", onWindow);
    return () => {
      input.dispose();
      resize.dispose();
      window.removeEventListener("resize", onWindow);
    };
  }, [id]);

  const start = async () => {
    const t = term.current!;
    t.reset();
    // Ack bytes only after xterm has rendered them, batched to limit IPC calls.
    let rendered = 0;
    let ackTimer: number | undefined;
    let sid = "";
    const ack = () => {
      // Output can arrive before startSession resolves; retry rather than drop the ack.
      if (!sid) {
        ackTimer = window.setTimeout(ack, ACK_DELAY_MS);
        return;
      }
      ackTimer = undefined;
      void api.ackSessionOutput(sid, rendered).catch(() => {});
    };
    try {
      const rec = await api.startSession(
        workspaceId,
        profileId,
        t.rows,
        t.cols,
        (_seq, data) =>
          t.write(data, () => {
            rendered += data.length;
            ackTimer ??= window.setTimeout(ack, ACK_DELAY_MS);
          }),
        (e) => {
          if (e.kind === "state") setStatus(e.state === "STOPPING" ? "Stopping…" : e.state);
          else {
            const why = e.signal ? `signal ${e.signal}` : `code ${e.exitCode ?? "unknown"}`;
            setStatus(`Exited (${why})`);
            setId(null);
          }
        },
      );
      sid = rec.id;
      setId(rec.id);
      setStatus("Running");
      t.focus();
    } catch (e) {
      setStatus(`Failed: ${errorMessage(e)}`);
    }
  };

  const label = (p: ConnectionProfile) => `${p.label} · ${p.executablePath}`;
  const ready = workspaceId && profileId;
  return (
    <div className="flex h-[calc(100%-3rem)] flex-col gap-2">
      <div className="flex flex-wrap items-center gap-2">
        <select aria-label="Workspace" className={selectClass} value={workspaceId} onChange={(e) => setWorkspaceId(e.target.value)} disabled={!!id}>
          {workspaces.length === 0 && <option value="">No workspace with a folder</option>}
          {workspaces.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
        </select>
        <select aria-label="Provider" className={selectClass} value={profileId} onChange={(e) => setProfileId(e.target.value)} disabled={!!id}>
          {profiles.length === 0 && <option value="">No confirmed provider</option>}
          {profiles.map((p) => <option key={p.id} value={p.id}>{label(p)}</option>)}
        </select>
        <Button onClick={start} disabled={!!id || !ready}>Start session</Button>
        <Button variant="outline" onClick={() => id && api.stopSession(id).catch((e) => setStatus(errorMessage(e)))} disabled={!id}>Stop</Button>
        <span role="status" className="text-sm text-muted-foreground">{status}</span>
      </div>
      {!ready && (
        <p className="text-sm text-muted-foreground">
          Confirm a provider on Overview and create a workspace with a folder to start a session.
        </p>
      )}
      <div ref={host} className="min-h-64 flex-1 rounded-lg bg-black p-2" aria-label="Terminal" />
    </div>
  );
}
