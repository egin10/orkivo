import { useEffect, useRef, useState } from "react";
import { Terminal } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import "@xterm/xterm/css/xterm.css";
import { Eye, Square, Unplug } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { api, friendlyError, type RemoteHost, type RemoteSession } from "@/ipc";

/** Client side of Orkivo Host (ADR 0009): pair with another computer and watch its shared sessions. */
export function RemoteCard() {
  const [hosts, setHosts] = useState<RemoteHost[]>([]);
  const [form, setForm] = useState({ address: "", fingerprint: "", code: "", name: "" });
  const [sessions, setSessions] = useState<{ host: string; list: RemoteSession[] } | null>(null);
  const [watching, setWatching] = useState<{ host: string; session: RemoteSession } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const refresh = () => api.remoteHosts().then(setHosts, (e) => setError(friendlyError(e)));
  useEffect(() => void refresh(), []);
  const fail = (e: unknown) => setError(friendlyError(e));
  const field = (k: keyof typeof form, label: string, placeholder: string) => (
    <Input aria-label={label} placeholder={placeholder} value={form[k]} onChange={(e) => setForm({ ...form, [k]: e.target.value })} />
  );

  const pair = (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    api.remotePair(form.address, form.fingerprint, form.code, form.name).then(() => {
      setForm({ address: "", fingerprint: "", code: "", name: "" });
      void refresh();
    }, fail);
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2"><Eye aria-hidden className="size-4" /> Remote sessions</CardTitle>
        <CardDescription>
          Watch sessions another of your computers shares. Read-only: nothing you type here reaches that computer.
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-3 text-sm">
        <ul className="flex flex-col gap-1">
          {hosts.map((h) => (
            <li key={h.id} className="flex flex-wrap items-center gap-2">
              <span className="font-mono">{h.address}</span>
              <Button variant="outline" size="sm" onClick={() => api.remoteSessions(h.id).then((list) => setSessions({ host: h.id, list }), fail)}>
                Show shared sessions
              </Button>
              <Button variant="ghost" size="sm" aria-label={`Forget ${h.address}`} onClick={() => api.remoteForget(h.id).then(refresh, fail)}>
                <Unplug aria-hidden /> Forget
              </Button>
            </li>
          ))}
        </ul>
        {sessions && (
          <div>
            {sessions.list.length === 0 && <p className="text-muted-foreground">Nothing is shared on that computer right now.</p>}
            <ul className="flex flex-col gap-1">
              {sessions.list.map((s) => (
                <li key={s.id} className="flex items-center gap-2">
                  <span>{s.provider} · {s.workspace}</span>
                  <Button size="sm" onClick={() => setWatching({ host: sessions.host, session: s })}>Watch</Button>
                </li>
              ))}
            </ul>
          </div>
        )}
        {watching && <RemoteView key={watching.session.id} host={watching.host} session={watching.session} onClose={() => setWatching(null)} />}
        <form className="grid gap-2 sm:grid-cols-2" onSubmit={pair}>
          {field("address", "Host address and port", "100.64.0.1:47300")}
          {field("fingerprint", "Host certificate fingerprint", "64 characters shown on the Host")}
          {field("code", "Pairing code", "8 characters")}
          {field("name", "Name for this device", "My laptop")}
          <Button type="submit" className="sm:col-span-2 sm:justify-self-start" disabled={Object.values(form).some((v) => !v.trim())}>
            Pair with this Host
          </Button>
        </form>
        {error && <p role="alert" className="text-destructive">{error}</p>}
      </CardContent>
    </Card>
  );
}

function RemoteView({ host, session, onClose }: { host: string; session: RemoteSession; onClose: () => void }) {
  const box = useRef<HTMLDivElement>(null);
  const [note, setNote] = useState("Connecting…");
  useEffect(() => {
    // Read-only and no links: remote output is untrusted.
    const t = new Terminal({ fontSize: 12, disableStdin: true, rows: 20 });
    const f = new FitAddon();
    t.loadAddon(f);
    t.open(box.current!);
    f.fit();
    api
      .remoteWatch(host, session.id, (d) => (setNote("Watching"), t.write(d)), (e) => {
        if (e.kind === "lagged") t.write("\r\n[some output was skipped: the connection is slow]\r\n");
        else if (e.kind === "stop") setNote(e.ok ? "Stopping…" : `Stop refused: ${e.message ?? "unknown reason"}`);
        else setNote(e.exitCode == null ? "Ended or no longer shared" : `Session exited (${e.exitCode})`);
      })
      .catch((e) => setNote(friendlyError(e)));
    return () => {
      void api.remoteUnwatch();
      t.dispose();
    };
  }, [host, session.id]);
  return (
    <section aria-label={`Remote session ${session.provider} · ${session.workspace}`} className="flex flex-col gap-2">
      <div className="flex items-center gap-2">
        <span className="font-medium">{session.provider} · {session.workspace}</span>
        <span role="status" className="text-muted-foreground">{note}</span>
        <Button
          variant="destructive"
          size="sm"
          className="ml-auto"
          onClick={() => api.remoteStop().catch((e) => setNote(friendlyError(e)))}
        >
          <Square aria-hidden /> Stop session
        </Button>
        <Button variant="ghost" size="sm" onClick={onClose}>Close</Button>
      </div>
      <div ref={box} className="h-80 overflow-hidden rounded-md bg-black p-1" />
    </section>
  );
}
