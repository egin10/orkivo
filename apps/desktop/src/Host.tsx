import { useEffect, useState } from "react";
import { MonitorSmartphone } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { api, friendlyError, type AuditEntry, type HostStatus, type PairingCode } from "@/ipc";

const EVENTS: Record<string, string> = {
  host_started: "Host turned on",
  host_stopped: "Host turned off",
  code_created: "Pairing code created",
  paired: "Device paired",
  pair_failed: "Pairing refused",
  auth_failed: "Connection refused (not paired)",
  connected: "Device connected",
  disconnected: "Device disconnected",
  revoked: "Device revoked",
  shared: "Session shared",
  unshared: "Session no longer shared",
  watched: "Device started watching a session",
  remote_stop: "Session stopped from a device",
  remote_stop_refused: "Remote stop refused",
};

/** Remote access (ADR 0009): off at every start; paired devices and revocation. */
export function HostCard() {
  const [status, setStatus] = useState<HostStatus | null>(null);
  const [address, setAddress] = useState("");
  const [canStop, setCanStop] = useState(false);
  const [code, setCode] = useState<PairingCode | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [audit, setAudit] = useState<AuditEntry[]>([]);
  const refresh = () =>
    Promise.all([api.hostStatus(), api.hostAudit()]).then(
      ([s, a]) => (setStatus(s), setAudit(a)),
      (e) => setError(friendlyError(e)),
    );
  useEffect(() => void refresh(), []);

  const run = (p: Promise<unknown>) => {
    setError(null);
    p.then(refresh, (e) => setError(friendlyError(e)));
  };
  const on = status?.address != null;

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2"><MonitorSmartphone aria-hidden className="size-4" /> Remote access (Host)</CardTitle>
        <CardDescription>
          Lets your own paired devices see sessions you share and stop them. Off until you turn it on, and off again when Orkivo closes.
          Use a private network such as your Tailscale address; Orkivo never listens on all interfaces.
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-3 text-sm">
        {on ? (
          <>
            <p>
              On at <span className="font-mono">{status.address}</span>. Certificate fingerprint (check it on the other device):{" "}
              <span className="break-all font-mono text-xs">{status.fingerprint}</span>
            </p>
            <div className="flex flex-wrap items-center gap-3">
              <label className="flex items-center gap-2">
                <input type="checkbox" checked={canStop} onChange={(e) => setCanStop(e.target.checked)} />
                New device may stop sessions
              </label>
              <Button variant="outline" onClick={() => api.hostPairingCode(canStop).then(setCode, (e) => setError(friendlyError(e)))}>
                Pair a device
              </Button>
              <Button variant="ghost" onClick={() => (setCode(null), run(api.hostStop()))}>Turn off</Button>
            </div>
            {code && (
              <p role="status">
                Pairing code <span className="font-mono text-base font-semibold tracking-widest">{code.code}</span>, valid for{" "}
                {Math.round(code.expiresInSecs / 60)} minutes and only once.
              </p>
            )}
          </>
        ) : (
          <form className="flex flex-wrap gap-2" onSubmit={(e) => (e.preventDefault(), run(api.hostStart(address)))}>
            <Input
              aria-label="Host address and port"
              placeholder="100.64.0.1:47300"
              className="max-w-xs"
              value={address}
              onChange={(e) => setAddress(e.target.value)}
            />
            <Button type="submit" disabled={!address.trim()}>Turn on</Button>
          </form>
        )}
        <div>
          <p className="font-medium">Paired devices</p>
          {status && status.devices.length === 0 && <p className="text-muted-foreground">None.</p>}
          <ul className="flex flex-col gap-1">
            {status?.devices.map((d) => (
              <li key={d.id} className="flex items-center gap-2">
                <span>{d.name}</span>
                <span className="text-muted-foreground">{d.canStop ? "view and stop" : "view only"}</span>
                <Button variant="outline" size="sm" aria-label={`Revoke ${d.name}`} onClick={() => run(api.hostRevoke(d.id))}>
                  Revoke
                </Button>
              </li>
            ))}
          </ul>
        </div>
        <details>
          <summary className="cursor-pointer font-medium">Activity ({audit.length})</summary>
          <ul className="mt-1 flex max-h-48 flex-col gap-0.5 overflow-y-auto text-xs">
            {audit.map((a) => (
              <li key={a.id}>
                <span className="font-mono text-muted-foreground">{a.at.replace("T", " ").slice(0, 19)}</span>{" "}
                {EVENTS[a.event] ?? a.event}
                {a.deviceName && <> · {a.deviceName}</>}
                {a.address && <> · {a.address}</>}
                {a.sessionId && <> · session {a.sessionId.slice(0, 8)}</>}
              </li>
            ))}
          </ul>
        </details>
        {error && <p role="alert" className="text-destructive">{error}</p>}
      </CardContent>
    </Card>
  );
}
