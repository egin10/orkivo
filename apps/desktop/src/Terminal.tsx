import { useEffect, useRef, useState } from "react";
import { Terminal } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import "@xterm/xterm/css/xterm.css";
import { Button } from "@/components/ui/button";
import { api, errorMessage } from "@/ipc";

/** PTY feasibility spike: runs a fixed harmless demo program, not a user-chosen command. */
export function DemoTerminal() {
  const host = useRef<HTMLDivElement>(null);
  const term = useRef<Terminal | null>(null);
  const fit = useRef<FitAddon | null>(null);
  const [id, setId] = useState<string | null>(null);
  const [status, setStatus] = useState("Not started");

  useEffect(() => {
    // Links are not enabled: terminal output is untrusted.
    const t = new Terminal({ convertEol: false, fontSize: 13 });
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
    const input = t.onData((d) => void api.writeSessionInput(id, d).catch(() => {}));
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
    try {
      const sid = await api.startDemoSession(t.rows, t.cols, (e) => {
        if (e.kind === "output") t.write(new Uint8Array(e.data));
        else {
          setStatus(`Exited (code ${e.code ?? "unknown"})`);
          setId(null);
        }
      });
      setId(sid);
      setStatus("Running");
      t.focus();
    } catch (e) {
      setStatus(`Failed: ${errorMessage(e)}`);
    }
  };

  return (
    <div className="flex h-[calc(100%-3rem)] flex-col gap-2">
      <div className="flex items-center gap-2">
        <Button onClick={start} disabled={!!id}>Start demo session</Button>
        <Button variant="outline" onClick={() => id && api.stopSession(id)} disabled={!id}>Cancel</Button>
        <span role="status" className="text-sm text-muted-foreground">{status}</span>
      </div>
      <div ref={host} className="min-h-64 flex-1 rounded-lg bg-black p-2" aria-label="Terminal" />
    </div>
  );
}
