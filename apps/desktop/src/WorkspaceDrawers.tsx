import { useEffect, useState } from "react";
import { ArrowLeft, File, Folder, FolderTree, GitBranch, Link2, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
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
      <SideDrawer title="Workspace files" label="Files" icon={<FolderTree aria-hidden />}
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
  };
  if (open) return <FileView workspace={workspace} sessionId={sessionId} title={title} path={open} onBack={() => setOpen(null)} />;
  return (
    <div className="grid gap-3">
      <div className="flex items-center gap-2">
        <Button variant="outline" size="icon" aria-label="Parent directory" disabled={!path}
          onClick={() => navigate(path.split("/").slice(0, -1).join("/"))}><ArrowLeft aria-hidden /></Button>
        <p className="break-all font-mono text-sm">{title}{path ? ` / ${path}` : ""}</p>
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
              ) : entry.kind === "file" ? (
                <Button variant="ghost" className="w-full justify-start" aria-label={`View ${entry.name}`}
                  onClick={() => setOpen(path ? `${path}/${entry.name}` : entry.name)}>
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

function Changes({ workspace, sessionId, title }: Source) {
  const [items, setItems] = useState<WorkspaceChange[] | null>();
  const [selected, setSelected] = useState<WorkspaceChange | null>(null);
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
    <div className="grid min-h-0 content-start gap-3 overflow-y-auto">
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
    </div>
      {selected ? (
        <section aria-label="Selected change" className="flex min-h-0 min-w-0 flex-col gap-2 border-2 p-3">
          <h3 className="break-all font-heading text-sm font-semibold">{selected.path}</h3>
          {selected.status === "??" && <FileContent workspace={workspace} sessionId={sessionId} title={title} path={selected.path} note="New file, not tracked by Git yet." />}
          {diffError && <p role="alert" className="text-sm text-destructive">{diffError}</p>}
          {selected.status !== "??" && !diffError && diff === null && <p role="status" className="text-sm text-muted-foreground">Loading diff…</p>}
          {diff !== null && (diff ? <Diff text={diff} /> : <p className="text-sm text-muted-foreground">No text diff available.</p>)}
        </section>
      ) : (
        <p className="border-2 border-dashed p-3 text-sm text-muted-foreground">Select a file to see its changes.</p>
      )}
    </div>
  );
}

/** Read-only file viewer: text only, up to 1 MiB, confined to the workspace folder by the backend. */
function FileView({ workspace, sessionId, title, path, onBack }: Source & { path: string; onBack: () => void }) {
  return (
    <div className="grid min-w-0 gap-3">
      <div className="flex items-center gap-2">
        <Button variant="outline" size="icon" aria-label="Back to files" onClick={onBack}><ArrowLeft aria-hidden /></Button>
        <p className="min-w-0 break-all font-mono text-sm">{title} / {path}</p>
      </div>
      <FileContent workspace={workspace} sessionId={sessionId} title={title} path={path} />
    </div>
  );
}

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
  const lines = file.value.content.split("\n");
  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-1">
      {note && <p className="text-xs text-muted-foreground">{note}</p>}
      <p className="text-xs text-muted-foreground">{lines.length} lines · {file.value.size.toLocaleString()} bytes</p>
      <pre aria-label={`Contents of ${path}`} className="min-h-0 flex-1 overflow-auto border bg-background py-2 text-xs leading-5">
        {lines.map((line, i) => (
          <div key={i} className="flex">
            <span aria-hidden className="w-10 shrink-0 select-none pr-3 text-right text-muted-foreground">{i + 1}</span>
            <span className="whitespace-pre pr-2">{line}</span>
          </div>
        ))}
      </pre>
    </div>
  );
}

function diffClass(line: string) {
  if (line.startsWith("+++") || line.startsWith("---")) return "text-muted-foreground";
  if (line.startsWith("+")) return "bg-success/15 text-success";
  if (line.startsWith("-")) return "bg-destructive/15 text-destructive";
  if (line.startsWith("@@")) return "text-brand";
  return "";
}

function Diff({ text }: { text: string }) {
  return (
    <pre aria-label="Diff" className="min-h-0 flex-1 overflow-auto border bg-background py-2 text-xs leading-5">
      {text.split("\n").map((line, i) => <div key={i} className={`whitespace-pre px-2 ${diffClass(line)}`}>{line || " "}</div>)}
    </pre>
  );
}
