import { useCallback, useEffect, useRef, useState } from "react";
import { SquareTerminal } from "lucide-react";
import { Button } from "@/components/ui/button";
import { api, errorMessage, PROVIDERS, type Account, type UsageSnapshot, type LocalApiUsage } from "@/ipc";
import type { LiveSession } from "@/Terminal";

const STALE_AFTER_MS = 15 * 60_000;

function windowLabel(minutes: number | null) {
  if (!minutes) return "Limit";
  if (minutes % 1440 === 0) return `${minutes / 1440}d`;
  if (minutes % 60 === 0) return `${minutes / 60}h`;
  return `${minutes}m`;
}

export function AccountUsage({ details = false, onDetails, live, onSession }: {
  details?: boolean;
  onDetails?: () => void;
  live: Record<string, LiveSession>;
  onSession: (key: string) => void;
}) {
  const [accounts, setAccounts] = useState<Account[]>();
  const [apiUsage, setApiUsage] = useState<LocalApiUsage>();
  const [listError, setListError] = useState("");
  const [localError, setLocalError] = useState("");
  const [busy, setBusy] = useState<string>();
  const [errors, setErrors] = useState<Record<string, string>>({});

  const [snapshots, setSnapshots] = useState<UsageSnapshot[]>([]);
  const snapshotRequest = useRef({ generation: 0 });
  const loadSnapshots = useCallback(async () => {
    const sequence = snapshotRequest.current;
    const request = ++sequence.generation;
    const rows = await api.accountUsageSnapshots();
    if (sequence.generation === request) setSnapshots(rows);
  }, []);

  useEffect(() => {
    const sequence = snapshotRequest.current;
    const update = () => void loadSnapshots().catch(() => {});
    update();
    const timer = window.setInterval(update, 5000);
    return () => {
      sequence.generation++;
      window.clearInterval(timer);
    };
  }, [loadSnapshots]);

  useEffect(() => {
    let current = true;
    void api.listAccounts().then((items) => { if (current) setAccounts(items); },
      (error) => { if (current) setListError(errorMessage(error)); });
    void api.localApiUsage().then((usage) => { if (current) setApiUsage(usage); },
      (error) => { if (current) setLocalError(errorMessage(error)); });
    return () => { current = false; };
  }, []);

  async function refresh(id: string) {
    setBusy(id);
    setErrors((current) => ({ ...current, [id]: "" }));
    try {
      await api.codexUsage(id);
    } catch (error) {
      setErrors((current) => ({ ...current, [id]: errorMessage(error) }));
    } finally {
      await loadSnapshots().catch(() => {});
      setBusy(undefined);
    }
  }

  return (
    <section aria-label="Usage per account" className={details
      ? "min-h-0 flex-1 overflow-y-auto overscroll-contain rounded-lg border bg-card p-3"
      : "rounded-lg border bg-card p-3"}>
      <div className="mb-2 flex items-center justify-between gap-2">
        <h2 className="font-heading text-sm font-semibold">Usage per account</h2>
        {onDetails && <Button variant="ghost" size="sm" onClick={onDetails}>Usage details</Button>}
      </div>
      {!accounts && !listError && <p className="text-sm text-muted-foreground">Loading accounts…</p>}
      {listError && <p role="alert" className="text-sm text-muted-foreground">{listError}</p>}
      {accounts?.length === 0 && <p className="text-sm text-muted-foreground">No accounts configured.</p>}
      <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {accounts?.map((account) => {
          const provider = PROVIDERS.find((item) => item.kind === account.providerKind)?.label;
          const snapshot = snapshots.find((item) => item.accountId === account.id);
          const stale = snapshot && (snapshot.refreshFailed
            || Date.now() - snapshot.observedAtMs >= STALE_AFTER_MS
            || snapshot.data.limits.some((limit) => limit.resetsAt != null && limit.resetsAt * 1000 <= Date.now()));
          const active = Object.entries(live).find(([, session]) => session.account === account.name && session.provider === provider);
          const command = account.providerKind === "codex" ? "/status" : "/usage";
          const limits = snapshot?.data.limits ?? [];
          const tokens = snapshot?.data.lifetimeTokens ?? null;
          const daily = snapshot?.data.dailyTokens ?? [];
          return (
            <li key={account.id} className="min-w-0 border-2 bg-background p-3 text-sm">
              <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
                <div className="min-w-0 break-words">
                  <span className="font-medium">{account.name}</span>
                  <span className="ml-2 text-xs text-muted-foreground">{provider}</span>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-xs text-muted-foreground">
                    {limits.length > 0 ? null : (tokens !== null ? `${tokens.toLocaleString()} lifetime tokens`
                      : daily.length ? `${daily.at(-1)!.tokens.toLocaleString()} tokens · ${daily.at(-1)!.startDate}`
                        : "Usage unavailable")}
                  </span>
                  {stale && <span className="text-xs font-semibold text-warning">Stale</span>}
                  {account.providerKind === "codex" && (
                    <Button variant="outline" size="xs" aria-label={`Refresh usage for ${account.name}`}
                      disabled={!!busy} onClick={() => void refresh(account.id)}>
                      {busy === account.id ? "Refreshing…" : "Refresh"}
                    </Button>
                  )}
                  {account.providerKind === "claudeCode" && active && (
                    <Button variant="outline" size="icon-xs" title={`Open session: run ${command} in the terminal`}
                      aria-label={`Open session for ${account.name}`}
                      onClick={() => onSession(active[0])}><SquareTerminal aria-hidden /></Button>
                  )}
                </div>
              </div>
              {limits.length > 0 && (
                <div className="mt-1.5 space-y-1">
                  {limits.map((limit, index) => <UsageBar key={index} label={windowLabel(limit.windowDurationMins)}
                    percent={limit.usedPercent} resetsAt={limit.resetsAt} />)}
                </div>
              )}
              {errors[account.id] && <p role="status" className="text-xs text-muted-foreground">{errors[account.id]}</p>}
              {details && (
                <div className="mt-1 space-y-1 text-xs text-muted-foreground">
                  {account.providerKind === "claudeCode" && !snapshot && <p>Limits appear automatically after a supported Claude Code session reports them.</p>}
                  <p>Run <code>{command}</code> in this account’s terminal to see provider usage.</p>
                  {snapshot && <>
                    <p>Source: {account.providerKind === "codex" ? "Codex App Server" : "Claude Code status line"} · Updated {new Date(snapshot.observedAtMs).toLocaleString()}</p>
                    {tokens !== null && <p>Lifetime tokens: {tokens.toLocaleString()}</p>}
                    {daily.slice(-7).map((day) => <p key={day.startDate}>{day.startDate}: {day.tokens.toLocaleString()} tokens</p>)}
                  </>}
                </div>
              )}
            </li>
          );
        })}
        {!!apiUsage?.totalReplies && (
          <li className="flex min-w-0 flex-col gap-1 border-2 bg-background p-3 text-sm">
            <span className="font-medium">Anthropic API <span className="text-xs font-normal text-muted-foreground">Local Orkivo history</span></span>
            <span className="text-xs text-muted-foreground">
              {apiUsage.trackedReplies
                ? `${apiUsage.inputTokens?.toLocaleString() ?? "—"} in · ${apiUsage.outputTokens?.toLocaleString() ?? "—"} out`
                : "Usage unavailable"}
              {details && ` · ${apiUsage.trackedReplies} of ${apiUsage.totalReplies} replies reported tokens`}
            </span>
          </li>
        )}
        {details && localError && <li role="status" className="col-span-full py-2 text-xs text-muted-foreground">{localError}</li>}
      </ul>
    </section>
  );
}

/** One rate-limit window as a bar with its percentage; colour shifts as the limit nears. */
function UsageBar({ label, percent, resetsAt }: { label: string; percent: number; resetsAt: number | null }) {
  const value = Math.min(100, Math.max(0, Math.round(percent)));
  const tone = value >= 90 ? "bg-destructive" : value >= 70 ? "bg-warning" : "bg-brand";
  const reset = resetsAt != null ? new Date(resetsAt * 1000).toLocaleString() : null;
  return (
    <div className="flex items-center gap-2 text-xs">
      <span className="w-8 shrink-0 text-muted-foreground">{label}</span>
      <div role="progressbar" aria-label={`${label} usage`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={value}
        aria-valuetext={`${label}: ${value}% used`} className="h-2 min-w-0 flex-1 overflow-hidden border bg-muted">
        <div className={`h-full ${tone}`} style={{ width: `${value}%` }} />
      </div>
      <span className="shrink-0 text-right tabular-nums">{value}% used</span>
      {reset && <span className="shrink-0 text-muted-foreground" title="Limit resets">· {reset}</span>}
    </div>
  );
}
