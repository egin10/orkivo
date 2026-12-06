import { useEffect, useState } from "react";
import { ArrowLeft, File, Folder, FolderTree, GitBranch, Link2, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { SideDrawer } from "@/components/ui/history-drawer";
import { api, errorMessage, type Workspace, type WorkspaceChange, type WorkspaceDirectory } from "@/ipc";

export function WorkspaceDrawers({ workspace, gitOnly = false, onAttach }: {
  workspace: Workspace | undefined;
  gitOnly?: boolean;
  onAttach?: (path: string) => void;
}) {
  const [drawer, setDrawer] = useState<"files" | "changes" | null>(null);
  const [hasGit, setHasGit] = useState(false);
  const workspaceId = workspace?.id;
  const rootPath = workspace?.rootPath;
  useEffect(() => {
    if (!gitOnly || !workspaceId || !rootPath) return;
    let current = true;
    api.workspaceHasGit(workspaceId).then(
      (value) => { if (current) setHasGit(value); },
      () => { if (current) setHasGit(false); },
    );
    return () => { current = false; };
  }, [gitOnly, workspaceId, rootPath]);

  return (
    <>
      <SideDrawer title="Workspace files" label="Files" icon={<FolderTree aria-hidden />}
        open={drawer === "files"} onOpenChange={(open) => setDrawer(open ? "files" : null)}>
        {drawer === "files" && (workspace?.rootPath
          ? <Files key={workspace.id} workspace={workspace} onAttach={onAttach && ((path) => {
              setDrawer(null);
              onAttach(path);
            })} />
          : <p className="text-sm text-muted-foreground">Select a workspace with a folder to browse files.</p>)}
      </SideDrawer>
      {(!gitOnly || hasGit) && <SideDrawer title="Workspace changes" label="Changes" icon={<GitBranch aria-hidden />}
        open={drawer === "changes"} onOpenChange={(open) => setDrawer(open ? "changes" : null)}>
        {drawer === "changes" && (workspace?.rootPath
          ? <Changes key={workspace.id} workspace={workspace} />
          : <p className="text-sm text-muted-foreground">Select a workspace with a folder to inspect Git changes.</p>)}
      </SideDrawer>}
    </>
  );
}

function Files({ workspace, onAttach }: { workspace: Workspace; onAttach?: (path: string) => void }) {
  const [path, setPath] = useState("");
  const [listing, setListing] = useState<WorkspaceDirectory | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    let active = true;
    api.listWorkspaceFiles(workspace.id, path).then(
      (value) => { if (active) setListing(value); },
      (failure) => { if (active) setError(errorMessage(failure)); },
    );
    return () => { active = false; };
  }, [workspace.id, path]);
  const navigate = (next: string) => {
    setListing(null);
    setError("");
    setPath(next);
  };
  return (
    <div className="grid gap-3">
      <div className="flex items-center gap-2">
        <Button variant="outline" size="icon" aria-label="Parent directory" disabled={!path}
          onClick={() => navigate(path.split("/").slice(0, -1).join("/"))}><ArrowLeft aria-hidden /></Button>
        <p className="break-all font-mono text-sm">{workspace.name}{path ? ` / ${path}` : ""}</p>
      </div>
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      {!error && !listing && <p role="status" className="text-sm text-muted-foreground">Loading files…</p>}
      {listing?.entries.length === 0 && <p className="text-sm text-muted-foreground">This folder is empty.</p>}
      {listing && (
        <ul className="divide-y border-y">
          {listing.entries.map((entry) => (
            <li key={entry.name}>
              {entry.kind === "directory" ? (
                <Button variant="ghost" className="w-full justify-start"
                  onClick={() => navigate(path ? `${path}/${entry.name}` : entry.name)}>
                  <Folder aria-hidden /> <span className="truncate">{entry.name}</span>
                </Button>
              ) : entry.kind === "file" && onAttach ? (
                <Button variant="ghost" className="w-full justify-start"
                  aria-label={`Review ${entry.name} as attachment`}
                  onClick={() => onAttach(path ? `${path}/${entry.name}` : entry.name)}>
                  <File aria-hidden /> <span className="truncate">{entry.name}</span>
                </Button>
              ) : (
                <span className="flex items-center gap-2 px-2.5 py-2 text-sm">
                  {entry.kind === "link" ? <Link2 aria-hidden className="size-4 shrink-0" /> : <File aria-hidden className="size-4 shrink-0" />}
                  <span className="min-w-0 break-all">{entry.name}</span>
                  {entry.kind === "link" && <span className="text-xs text-muted-foreground">Link</span>}
                </span>
              )}
            </li>
          ))}
        </ul>
      )}
      {listing?.truncated && <p className="text-xs text-muted-foreground">Showing up to 500 directory entries.</p>}
    </div>
  );
}

function Changes({ workspace }: { workspace: Workspace }) {
  const [items, setItems] = useState<WorkspaceChange[] | null>();
  const [selected, setSelected] = useState<WorkspaceChange | null>(null);
  const [diff, setDiff] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [diffError, setDiffError] = useState("");
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    let active = true;
    api.listWorkspaceChanges(workspace.id).then(
      (value) => { if (active) setItems(value); },
      (failure) => { if (active) setError(errorMessage(failure)); },
    );
    return () => { active = false; };
  }, [workspace.id, revision]);
  useEffect(() => {
    if (!selected || selected.status === "??") return;
    let active = true;
    api.workspaceChangeDiff(workspace.id, selected.path).then(
      (value) => { if (active) setDiff(value); },
      (failure) => { if (active) setDiffError(errorMessage(failure)); },
    );
    return () => { active = false; };
  }, [selected, workspace.id, revision]);

  return (
    <div className="grid gap-3">
      <div className="flex items-center justify-between gap-2">
        <p className="min-w-0 break-all font-mono text-sm">{workspace.name}</p>
        <Button variant="outline" size="icon" aria-label="Refresh changes" onClick={() => {
          setItems(undefined);
          setError("");
          setSelected(null);
          setDiff(null);
          setDiffError("");
          setRevision((current) => current + 1);
        }}><RefreshCw aria-hidden /></Button>
      </div>
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      {!error && items === undefined && <p role="status" className="text-sm text-muted-foreground">Loading changes…</p>}
      {items === null && <p className="text-sm text-muted-foreground">This workspace is not in a Git working tree.</p>}
      {items?.length === 0 && <p className="text-sm text-muted-foreground">No changes in this workspace.</p>}
      {items && items.length > 0 && (
        <ul className="divide-y border-y">
          {items.map((item) => (
            <li key={item.path}>
              <Button variant="ghost" aria-pressed={selected === item} className="w-full justify-start aria-pressed:bg-accent" onClick={() => {
                if (selected === item) return;
                setDiff(null);
                setDiffError("");
                setSelected(item);
              }}>
                <span className="shrink-0 whitespace-pre font-mono text-xs text-muted-foreground">{item.status}</span>
                <span className="truncate">{item.path}</span>
              </Button>
            </li>
          ))}
        </ul>
      )}
      {selected && (
        <section aria-label="Selected change" className="grid min-w-0 gap-2 border-2 p-3">
          <h3 className="break-all font-heading text-sm font-semibold">{selected.path}</h3>
          {selected.status === "??" && <p className="text-sm text-muted-foreground">Untracked file. Git has no diff for this file yet.</p>}
          {diffError && <p role="alert" className="text-sm text-destructive">{diffError}</p>}
          {selected.status !== "??" && !diffError && diff === null && <p role="status" className="text-sm text-muted-foreground">Loading diff…</p>}
          {diff !== null && <pre className="max-h-96 overflow-auto border bg-background p-2 text-xs">{diff || "No text diff available."}</pre>}
        </section>
      )}
    </div>
  );
}
