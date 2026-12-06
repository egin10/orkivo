import { useEffect, useState } from "react";
import { ArrowLeft, File, Folder, FolderTree, GitBranch, Link2, RefreshCw, Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import { CodeView, DiffView } from "@/CodeView";
import { SideDrawer } from "@/components/ui/history-drawer";
import { api, errorMessage, type AttachmentPreview, type Workspace, type WorkspaceChange, type WorkspaceDirectory } from "@/ipc";

export function WorkspaceDrawers({ workspace, gitOnly = false, onAttach, sessionFor }: {
  workspace: Workspace | undefined;
  gitOnly?: boolean;
  onAttach?: (path: string) => void;
  /** Session of the selected pane; Files and Changes then follow that pane's current folder. */
  sessionFor?: () => string | undefined;
}) {
  const [drawer, setDrawer] = useState<"files" | "changes" | null>(null);
  const [pane, setPane] = useState<{ sid?: string; name: string }>({ name: "" });
  const openDrawer = (next: "files" | "changes" | null) => {
    setDrawer(next);
    if (!next || !workspace) return;
    const sid = sessionFor?.();
    setPane({ sid, name: workspace.name });
    if (sid) void api.sessionCwd(sid).then((dir) => setPane({ sid, name: dir.split(/[\\/]/).filter(Boolean).at(-1) ?? dir }), () => {});
  };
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
      <SideDrawer wide title="Workspace files" label="Files" icon={<FolderTree aria-hidden />}
        open={drawer === "files"} onOpenChange={(open) => openDrawer(open ? "files" : null)}>
        {drawer === "files" && (workspace?.rootPath
          ? <Files key={`${workspace.id}:${pane.sid}`} workspace={workspace} sessionId={pane.sid} title={pane.name || workspace.name} onAttach={onAttach && ((path) => {
              setDrawer(null);
              onAttach(path);
            })} />
          : <p className="text-sm text-muted-foreground">Select a workspace with a folder to browse files.</p>)}
      </SideDrawer>
      {(!gitOnly || hasGit) && <SideDrawer wide title="Workspace changes" label="Changes" icon={<GitBranch aria-hidden />}
        open={drawer === "changes"} onOpenChange={(open) => openDrawer(open ? "changes" : null)}>
        {drawer === "changes" && (workspace?.rootPath
          ? <Changes key={`${workspace.id}:${pane.sid}`} workspace={workspace} sessionId={pane.sid} title={pane.name || workspace.name} />
          : <p className="text-sm text-muted-foreground">Select a workspace with a folder to inspect Git changes.</p>)}
      </SideDrawer>}
    </>
  );
}

type Source = { workspace: Workspace; sessionId?: string; title: string };

function Files({ workspace, sessionId, title, onAttach }: Source & { onAttach?: (path: string) => void }) {
  const [path, setPath] = useState("");
  const [listing, setListing] = useState<WorkspaceDirectory | null>(null);
  const [error, setError] = useState("");
  const [open, setOpen] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  useEffect(() => {
    let active = true;
    api.listWorkspaceFiles(workspace.id, path, sessionId).then(
      (value) => { if (active) setListing(value); },
      (failure) => { if (active) setError(errorMessage(failure)); },
    );
    return () => { active = false; };
  }, [workspace.id, path, sessionId]);
  const navigate = (next: string) => {
    setListing(null);
    setError("");
    setPath(next);
    setQuery("");
  };
  const shown = listing?.entries.filter((entry) => entry.name.toLowerCase().includes(query.trim().toLowerCase())) ?? [];
  return (
    <div className="grid h-full min-h-0 grid-cols-[minmax(14rem,22rem)_minmax(0,1fr)] gap-4">
      <div className="flex min-h-0 flex-col border-2">
        <div className="flex shrink-0 flex-col gap-2 border-b-2 bg-popover p-2">
          <div className="flex items-center gap-2">
            <Button variant="outline" size="icon" aria-label="Parent directory" disabled={!path}
              onClick={() => navigate(path.split("/").slice(0, -1).join("/"))}><ArrowLeft aria-hidden /></Button>
            <p className="min-w-0 break-all font-mono text-sm">{title}{path ? ` / ${path}` : ""}</p>
          </div>
          <SearchField label="Search files" value={query} onChange={setQuery} />
        </div>
        <div className="min-h-0 flex-1 overflow-auto">
          {error && <p role="alert" className="p-2 text-sm text-destructive">{error}</p>}
          {!error && !listing && <p role="status" className="p-2 text-sm text-muted-foreground">Loading files…</p>}
          {listing?.entries.length === 0 && <p className="p-2 text-sm text-muted-foreground">This folder is empty.</p>}
          {listing && listing.entries.length > 0 && shown.length === 0 && <p className="p-2 text-sm text-muted-foreground">No matches.</p>}
          {listing && (
            <ul className="w-max min-w-full divide-y">
              {shown.map((entry) => {
                const full = path ? `${path}/${entry.name}` : entry.name;
                const item = "w-full justify-start whitespace-nowrap";
                return (
                  <li key={entry.name}>
                    {entry.kind === "directory" ? (
                      <Button variant="ghost" className={item} onClick={() => navigate(full)}>
                        <Folder aria-hidden /> {entry.name}
                      </Button>
                    ) : entry.kind === "file" && onAttach ? (
                      <Button variant="ghost" className={item} aria-label={`Review ${entry.name} as attachment`} onClick={() => onAttach(full)}>
                        <File aria-hidden /> {entry.name}
                      </Button>
                    ) : entry.kind === "file" ? (
                      <Button variant="ghost" aria-pressed={open === full} className={`${item} aria-pressed:bg-accent`} aria-label={`View ${entry.name}`}
                        onClick={() => setOpen(full)}>
                        <File aria-hidden /> {entry.name}
                      </Button>
                    ) : (
                      <span className="flex items-center gap-2 whitespace-nowrap px-2.5 py-2 text-sm">
                        {entry.kind === "link" ? <Link2 aria-hidden className="size-4 shrink-0" /> : <File aria-hidden className="size-4 shrink-0" />}
                        {entry.name}
                        {entry.kind === "link" && <span className="text-xs text-muted-foreground">Link</span>}
                      </span>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
          {listing?.truncated && <p className="p-2 text-xs text-muted-foreground">Showing up to 500 directory entries.</p>}
        </div>
      </div>
      {open
        ? <section aria-label="Selected file" className="flex min-h-0 min-w-0 flex-col"><FileContent workspace={workspace} sessionId={sessionId} title={title} path={open} /></section>
        : <p className="border-2 border-dashed p-3 text-sm text-muted-foreground">Select a file to view it.</p>}
    </div>
  );
}

function SearchField({ label, value, onChange }: { label: string; value: string; onChange: (value: string) => void }) {
  return (
    <div className="relative">
      <Search aria-hidden className="pointer-events-none absolute top-1/2 left-2 size-3.5 -translate-y-1/2 text-muted-foreground" />
      <input type="search" aria-label={label} placeholder={label} value={value} onChange={(e) => onChange(e.target.value)}
        className="h-7 w-full border-2 border-input bg-background pr-2 pl-7 text-xs outline-none focus-visible:border-ring" />
    </div>
  );
}

function Changes({ workspace, sessionId, title }: Source) {
  const [items, setItems] = useState<WorkspaceChange[] | null>();
  const [selected, setSelected] = useState<WorkspaceChange | null>(null);
  const [query, setQuery] = useState("");
  const [diff, setDiff] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [diffError, setDiffError] = useState("");
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    let active = true;
    api.listWorkspaceChanges(workspace.id, sessionId).then(
      (value) => { if (active) setItems(value); },
      (failure) => { if (active) setError(errorMessage(failure)); },
    );
    return () => { active = false; };
  }, [workspace.id, sessionId, revision]);
  useEffect(() => {
    if (!selected || selected.status === "??") return;
    let active = true;
    api.workspaceChangeDiff(workspace.id, selected.path, sessionId).then(
      (value) => { if (active) setDiff(value); },
      (failure) => { if (active) setDiffError(errorMessage(failure)); },
    );
    return () => { active = false; };
  }, [selected, workspace.id, sessionId, revision]);

  return (
    <div className="grid h-full min-h-0 grid-cols-[minmax(12rem,20rem)_minmax(0,1fr)] gap-4">
    <div className="flex min-h-0 flex-col border-2">
      <div className="flex shrink-0 flex-col gap-2 border-b-2 bg-popover p-2">
      <div className="flex items-center justify-between gap-2">
        <p className="min-w-0 break-all font-mono text-sm">{title}</p>
        <Button variant="outline" size="icon" aria-label="Refresh changes" onClick={() => {
          setItems(undefined);
          setError("");
          setSelected(null);
          setDiff(null);
          setDiffError("");
          setRevision((current) => current + 1);
        }}><RefreshCw aria-hidden /></Button>
      </div>
      <SearchField label="Search changes" value={query} onChange={setQuery} />
      </div>
      <div className="min-h-0 flex-1 overflow-auto">
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      {!error && items === undefined && <p role="status" className="p-2 text-sm text-muted-foreground">Loading changes…</p>}
      {items === null && <p className="p-2 text-sm text-muted-foreground">This workspace is not in a Git working tree.</p>}
      {items?.length === 0 && <p className="p-2 text-sm text-muted-foreground">No changes in this workspace.</p>}
      {items && items.length > 0 && (
        <ul className="w-max min-w-full divide-y">
          {items.filter((item) => item.path.toLowerCase().includes(query.trim().toLowerCase())).map((item) => (
            <li key={item.path}>
              <Button variant="ghost" aria-pressed={selected === item} className="w-full justify-start aria-pressed:bg-accent" onClick={() => {
                if (selected === item) return;
                setDiff(null);
                setDiffError("");
                setSelected(item);
              }}>
                <span className="shrink-0 whitespace-pre font-mono text-xs text-muted-foreground">{item.status}</span>
                <span className="whitespace-nowrap">{item.path}</span>
              </Button>
            </li>
          ))}
        </ul>
      )}
      </div>
    </div>
      {selected ? (
        <section aria-label="Selected change" className="flex min-h-0 min-w-0 flex-col gap-2 border-2 p-3">
          <h3 className="break-all font-heading text-sm font-semibold">{selected.path}</h3>
          {selected.status === "??" && <FileContent workspace={workspace} sessionId={sessionId} title={title} path={selected.path} note="New file, not tracked by Git yet." />}
          {diffError && <p role="alert" className="text-sm text-destructive">{diffError}</p>}
          {selected.status !== "??" && !diffError && diff === null && <p role="status" className="text-sm text-muted-foreground">Loading diff…</p>}
          {diff !== null && (diff ? <DiffView path={selected.path} text={diff} /> : <p className="text-sm text-muted-foreground">No text diff available.</p>)}
        </section>
      ) : (
        <p className="border-2 border-dashed p-3 text-sm text-muted-foreground">Select a file to see its changes.</p>
      )}
    </div>
  );
}

/** Read-only file viewer: text only, up to 1 MiB, confined to the workspace folder by the backend. */
function FileContent({ workspace, sessionId, path, note }: Source & { path: string; note?: string }) {
  const [file, setFile] = useState<{ path: string; value: AttachmentPreview | string } | null>(null);
  useEffect(() => {
    let active = true;
    api.previewWorkspaceAttachment(workspace.id, path, sessionId).then(
      (value) => { if (active) setFile({ path, value }); },
      (failure) => { if (active) setFile({ path, value: errorMessage(failure) }); },
    );
    return () => { active = false; };
  }, [workspace.id, path, sessionId]);
  if (file?.path !== path) return <p role="status" className="text-sm text-muted-foreground">Loading file…</p>;
  if (typeof file.value === "string") return <p role="alert" className="text-sm text-destructive">{file.value}</p>;
  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-1">
      {note && <p className="text-xs text-muted-foreground">{note}</p>}
      <CodeView path={path} content={file.value.content}
        info={`${file.value.content.split("\n").length} lines · ${file.value.size.toLocaleString()} bytes`} />
    </div>
  );
}

