import { useEffect, useState, type ReactNode } from "react";
import { ArrowUpRight, Clock, FolderOpen, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { api, errorMessage, type Workspace } from "@/ipc";
import type { LiveSession } from "@/Terminal";

const DAY_START_HOUR = 6;
const NIGHT_START_HOUR = 18;
const SECOND_MS = 1000;
const weekday = new Intl.DateTimeFormat(undefined, { weekday: "long" });
const pad = (value: number) => String(value).padStart(2, "0");

export function Office({ live, onSession, onWorkspace, onManage, children }: {
  live: Record<string, LiveSession>;
  onSession: (key: string) => void;
  onWorkspace: (workspace: Workspace) => void;
  onManage: () => void;
  children?: ReactNode;
}) {
  const [workspaces, setWorkspaces] = useState<Workspace[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState("");
  const [now, setNow] = useState(() => new Date());

  useEffect(() => {
    let timer: number;
    const update = () => {
      window.clearTimeout(timer);
      const localTime = new Date();
      setNow(localTime);
      timer = window.setTimeout(update, SECOND_MS - localTime.getTime() % SECOND_MS);
    };

    update();
    window.addEventListener("focus", update);
    document.addEventListener("visibilitychange", update);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("focus", update);
      document.removeEventListener("visibilitychange", update);
    };
  }, []);

  const hour = now.getHours();
  const isDay = hour >= DAY_START_HOUR && hour < NIGHT_START_HOUR;
  const localDate = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
  const localTime = `${pad(hour)}:${pad(now.getMinutes())}:${pad(now.getSeconds())}`;

  useEffect(() => {
    let mounted = true;
    api.listWorkspaces().then(
      (items) => { if (mounted) setWorkspaces(items); },
      (failure) => { if (mounted) setError(errorMessage(failure)); },
    );
    return () => { mounted = false; };
  }, []);

  const filtered = workspaces?.filter((workspace) =>
    workspace.name.toLocaleLowerCase().includes(filter.trim().toLocaleLowerCase()),
  );

  return (
    <section aria-labelledby="office-heading" className="pixel-office flex min-h-0 flex-1 flex-col" data-office-period={isDay ? "day" : "night"}>
      <div className="office-sky shrink-0">
        <div className="office-skyline" aria-hidden="true"><span /><span /><span /><span /><span /></div>
        <div className="relative z-10 flex flex-wrap items-end justify-between gap-3">
          <div>
            <h2 id="office-heading" className="font-heading text-3xl font-bold">{isDay ? "Day Office" : "Night Office"}</h2>
            <p className="office-time mt-2 flex items-center gap-2 font-mono text-sm">
              <Clock aria-hidden className="size-4" />
              <time aria-label="Local time" dateTime={`${localDate}T${localTime}`}>{weekday.format(now)}, {localDate} {localTime}</time>
            </p>
          </div>
          <Button onClick={onManage}><Plus aria-hidden /> Manage workspaces</Button>
        </div>
      </div>
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-3 bg-card px-4 py-3">
        <h3 className="font-heading text-base font-semibold">Workspace floors</h3>
        {!!workspaces?.length && (
          <input
            type="search"
            aria-label="Find workspace"
            placeholder="Find workspace…"
            value={filter}
            onChange={(event) => setFilter(event.target.value)}
            className="h-8 max-w-full border border-input bg-background px-2 text-sm text-foreground focus-visible:outline-2 focus-visible:outline-ring"
          />
        )}
      </div>
      <div className="office-floor min-h-0 flex-1 overflow-y-auto overscroll-contain" role="region" aria-label="Overview content" tabIndex={0}>
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        {!workspaces && !error && <p role="status" className="text-sm text-muted-foreground">Loading workspaces…</p>}
        {filtered?.length === 0 && (
          <p className="text-sm text-muted-foreground">
            {workspaces?.length ? "No matching workspaces." : "Create a workspace to open your first floor."}
          </p>
        )}
        <div className="grid shrink-0 grid-cols-[repeat(auto-fit,minmax(min(100%,14rem),1fr))] gap-3">
          {filtered?.map((workspace) => {
            const sessions = Object.entries(live).filter(([, session]) => session.workspaceId === workspace.id);
            return (
              <div key={workspace.id} className="flex flex-col gap-1">
              <button
                type="button"
                className="office-desk"
                onClick={() => workspace.rootPath ? onWorkspace(workspace) : onManage()}
              >
                <span className="desk-scene" aria-hidden="true">
                  <span className="desk-monitor" />
                  <span className="desk-table" />
                  {sessions.length > 0 && <span className="desk-bot" />}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-heading font-semibold">{workspace.name}</span>
                  <span className="mt-0.5 block truncate text-xs text-muted-foreground">
                    {sessions.length ? `${sessions.length} active` : workspace.rootPath ? "No active session" : "No folder"}
                  </span>
                </span>
                {workspace.rootPath ? <ArrowUpRight aria-hidden className="size-4 shrink-0" /> : <FolderOpen aria-hidden className="size-4 shrink-0" />}
              </button>
              {sessions.map(([key, session]) => (
                <Button key={key} size="sm" variant="ghost" className="justify-start" onClick={() => onSession(key)}>
                  {session.provider} · Running
                </Button>
              ))}
              </div>
            );
          })}
        </div>
        {children && <div className="flex shrink-0 flex-col gap-4">{children}</div>}
      </div>
    </section>
  );
}
