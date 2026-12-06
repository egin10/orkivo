import { useEffect, useState } from "react";
import { ArrowUpRight, FolderOpen, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { api, errorMessage, type Workspace } from "@/ipc";
import type { LiveSession } from "@/Terminal";

export function Office({ live, onSession, onWorkspace, onManage }: {
  live: Record<string, LiveSession>;
  onSession: (key: string) => void;
  onWorkspace: (workspaceId: string) => void;
  onManage: () => void;
}) {
  const [workspaces, setWorkspaces] = useState<Workspace[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState("");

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
    <section aria-labelledby="office-heading" className="pixel-office">
      <div className="office-sky">
        <div className="office-skyline" aria-hidden="true"><span /><span /><span /><span /><span /></div>
        <div className="relative z-10 flex flex-wrap items-end justify-between gap-3">
          <div>
            <p className="font-mono text-xs text-[#bfb3d8]">ORKIVO / LOCAL MACHINE</p>
            <h2 id="office-heading" className="mt-1 font-heading text-3xl font-bold">Night Office</h2>
          </div>
          <Button onClick={onManage}><Plus aria-hidden /> Manage workspaces</Button>
        </div>
      </div>
      <div className="office-floor">
        <div className="flex flex-wrap items-center justify-between gap-3">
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
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        {!workspaces && !error && <p role="status" className="text-sm text-muted-foreground">Loading workspaces…</p>}
        {filtered?.length === 0 && (
          <p className="text-sm text-muted-foreground">
            {workspaces?.length ? "No matching workspaces." : "Create a workspace to open your first floor."}
          </p>
        )}
        <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,14rem),1fr))] gap-3">
          {filtered?.map((workspace) => {
            const sessions = Object.entries(live).filter(([, session]) => session.workspaceId === workspace.id);
            return (
              <div key={workspace.id} className="flex flex-col gap-1">
              <button
                type="button"
                className="office-desk"
                onClick={() => workspace.rootPath ? onWorkspace(workspace.id) : onManage()}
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
      </div>
    </section>
  );
}
