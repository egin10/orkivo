import { useEffect, useState } from "react";
import { ArrowLeft, Code, ExternalLink, FilePlus, Folder, FolderOpen, FolderPlus, Globe, FolderTree, GitBranch, Link2, RefreshCw, Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import { CodeView, DiffView, FileIcon } from "@/CodeView";
import { SideDrawer } from "@/components/ui/history-drawer";
import { ConfirmDialog, type ConfirmRequest } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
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

/** File list width in px: at most the original 22rem, at least half of it. */
const LIST_MAX = 352;
const LIST_MIN = LIST_MAX / 2;

/** Drag (or arrow keys) to set the width of the panel on its left. */
function ResizeHandle({ label, value, min, max, onChange }: {
  label: string; value: number; min: number; max: number; onChange: (value: number) => void;
}) {
  const clamp = (v: number) => Math.round(Math.min(max, Math.max(min, v)));
  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    const handle = e.currentTarget;
    const start = e.clientX - value;
    handle.setPointerCapture(e.pointerId);
    const move = (ev: PointerEvent) => onChange(clamp(ev.clientX - start));
    const up = () => {
      handle.removeEventListener("pointermove", move);
      handle.removeEventListener("pointerup", up);
      handle.removeEventListener("pointercancel", up);
    };
    handle.addEventListener("pointermove", move);
    handle.addEventListener("pointerup", up);
    handle.addEventListener("pointercancel", up);
  };
  return (
    <div role="separator" tabIndex={0} aria-label={label} aria-orientation="vertical"
      aria-valuenow={value} aria-valuemin={min} aria-valuemax={max}
      onPointerDown={onPointerDown}
      onKeyDown={(e) => {
        const step = { ArrowLeft: -16, ArrowRight: 16 }[e.key];
        if (step === undefined) return;
        e.preventDefault();
        onChange(clamp(value + step));
      }}
      className="group flex cursor-col-resize touch-none justify-center outline-none">
      <span aria-hidden className="w-px bg-border group-hover:bg-brand group-focus-visible:bg-brand" />
    </div>
  );
}

type Source = { workspace: Workspace; sessionId?: string; title: string };

/** Copied file or folder, shared by every Files drawer so it can be pasted into another workspace. */
type MenuItem = { label: string; run: () => void; danger?: boolean; disabled?: boolean };
let clipboard: { workspaceId: string; sessionId?: string; path: string; name: string } | null = null;

type EntryMenu = { x: number; y: number; entry: { name: string; full: string; kind: string } | null };

function Files({ workspace, sessionId, title, onAttach }: Source & { onAttach?: (path: string) => void }) {
  const [path, setPath] = useState("");
  const [listing, setListing] = useState<WorkspaceDirectory | null>(null);
  const [error, setError] = useState("");
  const [open, setOpen] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [listWidth, setListWidth] = useState(LIST_MAX);
  const [rev, setRev] = useState(0);
  const [menu, setMenu] = useState<EntryMenu | null>(null);
  const [creating, setCreating] = useState<{ directory: boolean; name: string } | null>(null);
  const [confirm, setConfirm] = useState<ConfirmRequest | null>(null);
  const [, setClip] = useState(clipboard);
  const [notice, setNotice] = useState("");
  const reload = () => setRev((n) => n + 1);
  const act = (run: () => Promise<unknown>) => {
    setMenu(null);
    setNotice("");
    run().then(reload, (e) => setNotice(errorMessage(e)));
  };
  const create = () => {
    if (!creating?.name.trim()) return;
    const { name, directory } = creating;
    setCreating(null);
    act(async () => {
      const made = await api.createWorkspaceEntry(workspace.id, path, name.trim(), directory, sessionId);
      if (!directory) setOpen(made);
    });
  };
  const paste = (into: string) => {
    const from = clipboard;
    if (from) act(() => api.copyWorkspaceEntry(from, workspace.id, into, sessionId));
  };
  const askDelete = (entry: { name: string; full: string; kind: string }) => {
    setMenu(null);
    setConfirm({
      title: `Delete ${entry.name}?`,
      description: entry.kind === "directory"
        ? "The folder and everything in it are deleted from disk. This cannot be undone."
        : "The file is deleted from disk. This cannot be undone.",
      action: "Delete",
      run: () => act(async () => {
        await api.deleteWorkspaceEntry(workspace.id, entry.full, sessionId);
        if (open && (open === entry.full || open.startsWith(`${entry.full}/`))) setOpen(null);
      }),
    });
  };
  const openMenu = (e: React.MouseEvent, entry: EntryMenu["entry"]) => {
    if (onAttach) return;
    e.preventDefault();
    e.stopPropagation();
    setMenu({ x: e.clientX, y: e.clientY, entry });
  };
  useEffect(() => {
    let active = true;
    api.listWorkspaceFiles(workspace.id, path, sessionId).then(
      (value) => { if (active) setListing(value); },
      (failure) => { if (active) setError(errorMessage(failure)); },
    );
    return () => { active = false; };
  }, [workspace.id, path, sessionId, rev]);
  const navigate = (next: string) => {
    setListing(null);
    setError("");
    setPath(next);
    setQuery("");
  };
  const shown = listing?.entries.filter((entry) => entry.name.toLowerCase().includes(query.trim().toLowerCase())) ?? [];
  return (
    <div className="grid h-full min-h-0" style={{ gridTemplateColumns: `${listWidth}px 1rem minmax(0,1fr)`, "--list-w": `${listWidth}px` } as React.CSSProperties}>
      <div className="flex min-h-0 flex-col border-2">
        <div className="flex shrink-0 flex-col gap-2 border-b-2 bg-popover p-2">
          <div className="flex items-center gap-2">
            <Button variant="outline" size="icon" aria-label="Parent directory" disabled={!path}
              onClick={() => navigate(path.split("/").slice(0, -1).join("/"))}><ArrowLeft aria-hidden /></Button>
            <p className="min-w-0 flex-1 truncate font-mono text-sm" title={`${title}${path ? ` / ${path}` : ""}`}>{title}{path ? ` / ${path}` : ""}</p>
            {!onAttach && <>
              <Button variant="ghost" size="icon-xs" aria-label="New file" title="New file" onClick={() => setCreating({ directory: false, name: "" })}><FilePlus aria-hidden /></Button>
              <Button variant="ghost" size="icon-xs" aria-label="New folder" title="New folder" onClick={() => setCreating({ directory: true, name: "" })}><FolderPlus aria-hidden /></Button>
            </>}
          </div>
          {creating && (
            <Input autoFocus aria-label={creating.directory ? "New folder name" : "New file name"}
              placeholder={creating.directory ? "Folder name, then Enter" : "File name, then Enter"}
              value={creating.name} onChange={(e) => setCreating({ ...creating, name: e.target.value })}
              onKeyDown={(e) => { if (e.key === "Enter") create(); if (e.key === "Escape") setCreating(null); }}
              onBlur={() => { if (!creating.name.trim()) setCreating(null); }} />
          )}
          {notice && <p role="alert" className="text-xs text-destructive">{notice}</p>}
          <SearchField label="Search files" value={query} onChange={setQuery} />
        </div>
        <div className="min-h-0 flex-1 overflow-auto" onContextMenu={(e) => openMenu(e, null)}>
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
                  <li key={entry.name} onContextMenu={(e) => openMenu(e, { name: entry.name, full, kind: entry.kind })}>
                    {entry.kind === "directory" ? (
                      <Button variant="ghost" className={item} onClick={() => navigate(full)}>
                        <Folder aria-hidden />
                        {/* Folder names are cut with "…" to the panel width; file names still scroll sideways. */}
                        <span className="max-w-[calc(var(--list-w)-3.5rem)] truncate" title={entry.name}>{entry.name}</span>
                      </Button>
                    ) : entry.kind === "file" && onAttach ? (
                      <Button variant="ghost" className={item} aria-label={`Review ${entry.name} as attachment`} onClick={() => onAttach(full)}>
                        <FileIcon name={entry.name} /> {entry.name}
                      </Button>
                    ) : entry.kind === "file" ? (
                      <Button variant="ghost" aria-pressed={open === full} className={`${item} aria-pressed:bg-accent`} aria-label={`View ${entry.name}`}
                        onClick={() => setOpen(full)}>
                        <FileIcon name={entry.name} /> {entry.name}
                      </Button>
                    ) : (
                      <span className="flex items-center gap-2 whitespace-nowrap px-2.5 py-2 text-sm">
                        {entry.kind === "link" ? <Link2 aria-hidden className="size-4 shrink-0" /> : <FileIcon name={entry.name} />}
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
      {menu && (
        <>
          <div className="fixed inset-0 z-40" onClick={() => setMenu(null)} onContextMenu={(e) => { e.preventDefault(); setMenu(null); }} />
          <div role="menu" aria-label={menu.entry ? `Actions for ${menu.entry.name}` : "Folder actions"}
            className="fixed z-50 flex min-w-40 flex-col border-2 bg-popover p-1 text-sm shadow-md" style={{ left: menu.x, top: menu.y }}
            onKeyDown={(e) => { if (e.key === "Escape") setMenu(null); }}>
            {([
              !menu.entry && { label: "New file", run: () => (setMenu(null), setCreating({ directory: false, name: "" })) },
              !menu.entry && { label: "New folder", run: () => (setMenu(null), setCreating({ directory: true, name: "" })) },
              menu.entry && { label: "Copy", run: () => {
                clipboard = { workspaceId: workspace.id, sessionId, path: menu.entry!.full, name: menu.entry!.name };
                setClip(clipboard);
                setMenu(null);
              } },
              // On a folder: paste into it; on a file or empty space: paste beside it, in the listed folder.
              {
                label: !clipboard ? "Paste" : `Paste ${clipboard.name}${menu.entry?.kind === "directory" ? ` into ${menu.entry.name}` : ""}`,
                run: () => paste(menu.entry?.kind === "directory" ? menu.entry.full : path),
                disabled: !clipboard,
              },
              menu.entry && { label: "Delete…", run: () => askDelete(menu.entry!), danger: true },
            ] as (MenuItem | false | null)[]).filter((x): x is MenuItem => !!x).map((item, i) => (
              <button key={item.label} role="menuitem" type="button" autoFocus={i === 0} disabled={item.disabled}
                className={`px-2 py-1 text-left hover:bg-accent focus:bg-accent focus:outline-none disabled:pointer-events-none disabled:opacity-50 ${item.danger ? "text-destructive" : ""}`}
                onClick={item.run}>{item.label}</button>
            ))}
          </div>
        </>
      )}
      <ConfirmDialog request={confirm} onCancel={() => setConfirm(null)} />
      <ResizeHandle label="Resize file list" value={listWidth} min={LIST_MIN} max={LIST_MAX} onChange={setListWidth} />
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
                <FileIcon name={item.path} />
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
  const [rendered, setRendered] = useState(false);
  const [openError, setOpenError] = useState("");
  const html = /\.html?$/i.test(path);
  const media = MEDIA.test(path);
  useEffect(() => {
    if (media || ARCHIVE.test(path) || EXTERNAL.test(path)) return;
    let active = true;
    api.previewWorkspaceAttachment(workspace.id, path, sessionId).then(
      (value) => { if (active) setFile({ path, value }); },
      (failure) => { if (active) setFile({ path, value: errorMessage(failure) }); },
    );
    return () => { active = false; };
  }, [workspace.id, path, sessionId, media]);
  if (EXTERNAL.test(path)) return <OpenElsewhere workspace={workspace} sessionId={sessionId} path={path} />;
  if (ARCHIVE.test(path)) return <ZipContents workspace={workspace} sessionId={sessionId} path={path} />;
  if (media) return <HtmlPreview workspace={workspace} sessionId={sessionId} path={path} />;
  if (file?.path !== path) return <p role="status" className="text-sm text-muted-foreground">Loading file…</p>;
  if (typeof file.value === "string") return <p role="alert" className="text-sm text-destructive">{file.value}</p>;
  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-1">
      {note && <p className="text-xs text-muted-foreground">{note}</p>}
      {html && (
        <div className="flex items-center gap-1">
          <Button variant={rendered ? "ghost" : "outline"} size="icon-xs" aria-pressed={!rendered} aria-label="Show source" title="Source"
            onClick={() => setRendered(false)}><Code aria-hidden /></Button>
          <Button variant={rendered ? "outline" : "ghost"} size="icon-xs" aria-pressed={rendered} aria-label="Preview page" title="Preview page"
            onClick={() => setRendered(true)}><Globe aria-hidden /></Button>
          <Button variant="ghost" size="icon-xs" aria-label="Open in browser" title="Open in default browser"
            onClick={() => void api.openExternally(workspace.id, path, false, sessionId).catch((e) => setOpenError(errorMessage(e)))}><ExternalLink aria-hidden /></Button>
          {openError && <span role="alert" className="text-xs text-destructive">{openError}</span>}
        </div>
      )}
      {html && rendered ? (
        <HtmlPreview workspace={workspace} sessionId={sessionId} path={path} />      ) : (
        <CodeView path={path} content={file.value.content}
          info={`${file.value.content.split("\n").length} lines · ${file.value.size.toLocaleString()} bytes`} />
      )}
    </div>
  );
}


/** Compressed files listed in the drawer (keep in sync with `is_archive` in the backend). */
const ARCHIVE = /\.(zip|tar|tgz|7z|rar|gz|bz2|tbz2?|xz|txz|zst|tzst|lz|lzma|z|cab|iso|arj|lzh|cpio|rpm|deb|wim|jar|war|apk)$/i;

/** Office documents, audio and video open in the user's own apps (keep in sync with `opens_externally`). */
const EXTERNAL = /\.(docx?|dotx?|rtf|odt|ott|pages|xlsx?|xlsm|ods|csv|tsv|numbers|pptx?|ppsx?|odp|key|odg|vsdx|epub|mp3|wav|ogg|oga|opus|flac|m4a|aac|wma|mp4|m4v|webm|mov|mkv|avi|wmv)$/i;

function OpenElsewhere({ workspace, sessionId, path }: Omit<Source, "title"> & { path: string }) {
  const [error, setError] = useState("");
  const open = (reveal: boolean) => {
    setError("");
    api.openExternally(workspace.id, path, reveal, sessionId).catch((e) => setError(errorMessage(e)));
  };
  return (
    <div className="flex flex-col items-center gap-3 border-2 p-8 text-center">
      <FileIcon name={path} className="size-12" />
      <p className="font-mono text-sm">{path.split("/").at(-1)}</p>
      <p className="text-xs text-muted-foreground">Orkivo does not preview this file. Open it with an app on this computer.</p>
      <div className="flex flex-wrap justify-center gap-2">
        <Button onClick={() => open(false)}><ExternalLink aria-hidden /> Open with default app</Button>
        <Button variant="outline" onClick={() => open(true)}><FolderOpen aria-hidden /> Show in folder</Button>
      </div>
      <p className="text-xs text-muted-foreground">To choose another app, use Show in folder, then right-click the file and pick Open with.</p>
      {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
    </div>
  );
}

/** Lists what an archive holds (names and sizes); nothing is extracted. */
function ZipContents({ workspace, sessionId, path }: Omit<Source, "title"> & { path: string }) {
  type Listing = Awaited<ReturnType<typeof api.listArchiveEntries>>;
  const [state, setState] = useState<{ path: string; value: Listing | string } | null>(null);
  useEffect(() => {
    let active = true;
    api.listArchiveEntries(workspace.id, path, sessionId).then(
      (value) => { if (active) setState({ path, value }); },
      (failure) => { if (active) setState({ path, value: errorMessage(failure) }); },
    );
    return () => { active = false; };
  }, [workspace.id, path, sessionId]);
  if (state?.path !== path) return <p role="status" className="text-sm text-muted-foreground">Reading archive…</p>;
  if (typeof state.value === "string") return <p role="alert" className="text-sm text-destructive">{state.value}</p>;
  const { entries, total } = state.value;
  const files = entries.filter((e) => !e.dir);
  const size = files.reduce((n, e) => n + e.size, 0);
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-1">
      <p className="text-xs text-muted-foreground">
        {files.length.toLocaleString()} files · {size.toLocaleString()} bytes uncompressed
        {total > entries.length && ` · showing first ${entries.length.toLocaleString()} of ${total.toLocaleString()} entries`}
      </p>
      <ul aria-label={`Contents of ${path}`} className="min-h-0 flex-1 overflow-auto border-2 font-mono text-xs">
        {entries.map((e) => (
          <li key={e.name} className="flex items-center gap-2 px-2 py-0.5 hover:bg-muted">
            {e.dir ? <Folder aria-hidden className="size-4 shrink-0" /> : <FileIcon name={e.name} />}
            <span className="min-w-0 flex-1 truncate" title={e.name}>{e.name}</span>
            {!e.dir && <span className="shrink-0 text-muted-foreground">{e.size.toLocaleString()} B</span>}
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Images and PDFs are shown as they are, never read as text. */
const MEDIA = /\.(png|jpe?g|gif|webp|avif|svg|bmp|ico|pdf)$/i;

/** Renders the page with its CSS, images and scripts from the same workspace, isolated from Orkivo (own origin, sandbox). */
function HtmlPreview({ workspace, sessionId, path }: Omit<Source, "title"> & { path: string }) {
  const [url, setUrl] = useState<{ path: string; value: string; error?: boolean } | null>(null);
  useEffect(() => {
    let active = true;
    api.openFilePreview(workspace.id, path, sessionId).then(
      (value) => { if (active) setUrl({ path, value }); },
      (failure) => { if (active) setUrl({ path, value: errorMessage(failure), error: true }); },
    );
    return () => { active = false; };
  }, [workspace.id, path, sessionId]);
  if (url?.path !== path) return <p role="status" className="text-sm text-muted-foreground">Loading preview…</p>;
  if (url.error) return <p role="alert" className="text-sm text-destructive">{url.value}</p>;
  // allow-scripts without allow-same-origin: scripts run in an opaque origin with no access to Orkivo.
  if (/\.pdf$/i.test(path))
    return <iframe title={`Preview of ${path}`} src={url.value} className="min-h-0 w-full flex-1 border-2" />;
  if (MEDIA.test(path))
    return (
      <div className="flex min-h-0 flex-1 items-center justify-center overflow-auto border-2 bg-[repeating-conic-gradient(#2a2733_0_25%,#211e2a_0_50%)] bg-[length:16px_16px] p-2">
        <img alt={`Preview of ${path}`} src={url.value} className="max-h-full max-w-full object-contain" />
      </div>
    );
  return <iframe title={`Preview of ${path}`} sandbox="allow-scripts" src={url.value} referrerPolicy="no-referrer"
    className="min-h-0 w-full flex-1 border-2 bg-white" />;
}
