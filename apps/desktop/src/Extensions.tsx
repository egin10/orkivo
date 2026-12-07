import { useEffect, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { selectClass } from "@/Accounts";
import {
  api,
  errorMessage,
  PROVIDERS,
  type Account,
  type AvailablePlugin,
  type ExtensionSupport,
  type Inventory,
  type OpenedPackage,
  type PluginAction,
  type ProviderKind,
  type Skill,
  type SkillPreview,
} from "@/ipc";

// Skills and plugins per provider and account (ADR 0013, 0015, 0016). Every change is confirmed for chosen accounts first.

const MAX_SHOWN = 100;

/** A target profile: an Orkivo account, or "" = the provider's own login. */
type Profile = { key: string; label: string };
type Loaded = Record<string, Inventory | string>; // inventory, or an error message

/** Provider tabs + account picker. Loads the inventory of every profile of the provider once, so pages can
 * show the selected one, compare them, and skip targets that already have an item. */
function useScope() {
  const [provider, setProvider] = useState<ProviderKind>("claudeCode");
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [pick, setPick] = useState<string | null>(null);
  const [support, setSupport] = useState<ExtensionSupport | null>(null);
  const [all, setAll] = useState<Loaded>({});
  const [error, setError] = useState<string | null>(null);
  useEffect(() => void api.listAccounts().then(setAccounts, (e) => setError(errorMessage(e))), []);
  const mine = accounts.filter((a) => a.providerKind === provider);
  // "" = the provider's own login; null = not chosen yet, so the default account is used.
  const accountId = pick ?? mine.find((a) => a.isDefault)?.id ?? "";
  const label = PROVIDERS.find((p) => p.kind === provider)!;
  const profiles: Profile[] = [...mine.map((a) => ({ key: a.id, label: a.name })), { key: "", label: `${label.label} login (${label.home})` }];
  const keys = profiles.map((p) => p.key).join(",");
  const [rev, setRev] = useState(0);
  const key = `${provider}/${keys}/${rev}`;
  const [loaded, setLoaded] = useState("");
  if (loaded !== key) {
    setLoaded(key);
    setAll({});
    setError(null);
  }
  useEffect(() => {
    let live = true;
    api.extensionSupport(provider).then((s) => {
      if (!live) return;
      setSupport(s);
      if (s.skills !== "supported") return;
      for (const k of keys.split(","))
        api.installedExtensions(provider, k || null).then(
          (i) => live && setAll((m) => ({ ...m, [k]: i })),
          (e) => live && setAll((m) => ({ ...m, [k]: errorMessage(e) })),
        );
    }, (e) => live && setError(errorMessage(e)));
    return () => void (live = false);
  }, [provider, keys, rev]);
  const current = all[accountId];
  const inv = typeof current === "object" ? current : null;
  const invError = typeof current === "string" ? current : error;
  const bar = (
    <div className="flex flex-wrap items-end gap-3">
      <div role="tablist" aria-label="Provider" className="flex gap-1">
        {PROVIDERS.map((p) => (
          <Button key={p.kind} role="tab" aria-selected={p.kind === provider} variant={p.kind === provider ? "default" : "outline"} size="sm"
            onClick={() => (setProvider(p.kind), setPick(null))}>
            {p.label}
          </Button>
        ))}
      </div>
      <label className="flex flex-col gap-1 text-sm font-medium">
        Account
        <select aria-label="Account" className={selectClass} value={accountId} onChange={(e) => setPick(e.target.value)}>
          <option value="">{label.label} login ({label.home})</option>
          {mine.map((a) => <option key={a.id} value={a.id}>{a.name}{a.isDefault ? " (default)" : ""}</option>)}
        </select>
      </label>
    </div>
  );
  const notYet = (what: string, s?: string) =>
    support && s !== "supported" && (
      <p className="text-sm text-muted-foreground">
        Orkivo cannot list {label.label} {what} yet (support: {s}). It will be added after the provider's output is verified.
      </p>
    );
  return {
    provider, accountId: accountId || null, selectedKey: accountId, profiles, all, support, inv, error: invError, bar, notYet,
    refresh: () => setRev((r) => r + 1),
  };
}

/** Target picker: the selected account is checked by default; "All accounts" never includes the provider's own login. */
function Targets({ profiles, value, onChange, note }: {
  profiles: Profile[];
  value: string[];
  onChange: (v: string[]) => void;
  /** Why a profile will be skipped, if it will. */
  note: (key: string) => string | null;
}) {
  const accounts = profiles.filter((p) => p.key);
  return (
    <fieldset className="flex flex-col gap-1">
      <legend className="mb-1 flex items-center gap-2 font-medium">
        Apply to
        <Button type="button" size="sm" variant="outline" onClick={() => onChange(accounts.map((p) => p.key))}>All accounts</Button>
        <Button type="button" size="sm" variant="ghost" onClick={() => onChange([])}>None</Button>
      </legend>
      {profiles.map((p) => (
        <label key={p.key} className="flex items-center gap-2">
          <input type="checkbox" checked={value.includes(p.key)} onChange={(e) => onChange(e.target.checked ? [...value, p.key] : value.filter((k) => k !== p.key))} />
          {p.label}
          {note(p.key) && ` — ${note(p.key)}, skipped`}
        </label>
      ))}
    </fieldset>
  );
}

type Outcome = { label: string; ok: boolean; text: string };
const Outcomes = ({ list }: { list: Outcome[] }) => (
  <ul aria-label="Results" className="flex flex-col gap-1 text-xs">
    {list.map((o) => (
      <li key={o.label} role={o.ok ? undefined : "alert"} className={o.ok ? "" : "text-destructive"}>
        {o.ok ? "✓" : "✗"} <span className="font-medium">{o.label}</span>: <span className="whitespace-pre-wrap">{o.text}</span>
      </li>
    ))}
  </ul>
);

/** Runs `run` for each target one after another (shared marketplaces and caches), collecting a result per profile. */
async function forEachTarget(profiles: Profile[], keys: string[], run: (key: string) => Promise<string>): Promise<Outcome[]> {
  const out: Outcome[] = [];
  for (const p of profiles.filter((x) => keys.includes(x.key))) {
    try {
      out.push({ label: p.label, ok: true, text: (await run(p.key)) || "done" });
    } catch (e) {
      out.push({ label: p.label, ok: false, text: errorMessage(e) });
    }
  }
  return out;
}

type Scope = ReturnType<typeof useScope>;

/** Export chosen account Skills and plugins to a `.zip` package, or import one into chosen profiles. */
function Share({ s }: { s: Scope }) {
  const [open, setOpen] = useState(false);
  const [mode, setMode] = useState<"export" | "import">("export");
  const [skills, setSkills] = useState<string[]>([]);
  const [plugins, setPlugins] = useState<string[]>([]);
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  const [pkg, setPkg] = useState<OpenedPackage | null>(null);
  const [targets, setTargets] = useState<string[]>([]);
  const [approve, setApprove] = useState(false);
  const [busy, setBusy] = useState(false);
  const [results, setResults] = useState<Outcome[] | null>(null);
  const toggle = (list: string[], set: (v: string[]) => void, v: string) => set(list.includes(v) ? list.filter((x) => x !== v) : [...list, v]);
  const ownSkills = s.inv?.skills.filter((k) => k.source === "account" && !k.origin) ?? [];
  const ownPlugins = s.inv?.plugins.filter((p) => p.scope === "user") ?? [];

  const doExport = async () => {
    setNote(null);
    try {
      const path = await api.exportSharePackage(s.provider, s.accountId, skills, plugins);
      if (path) setNote({ ok: true, text: `Saved ${path}` });
    } catch (e) {
      setNote({ ok: false, text: errorMessage(e) });
    }
  };
  const doOpen = async () => {
    setNote(null);
    setResults(null);
    try {
      const opened = await api.openSharePackage();
      if (!opened) return;
      setPkg(opened);
      setSkills(opened.preview.skills.map((k) => k.name));
      setPlugins(opened.preview.plugins.map((p) => p.id));
      setTargets([s.selectedKey]);
      setApprove(false);
    } catch (e) {
      setNote({ ok: false, text: errorMessage(e) });
    }
  };
  const doImport = () => {
    if (!pkg) return;
    setBusy(true);
    forEachTarget(s.profiles, targets, (k) => api.importSharePackage(s.provider, k || null, pkg.path, skills, plugins, approve))
      .then(setResults)
      .finally(() => (setBusy(false), s.refresh()));
  };
  const switchMode = (m: "export" | "import") => (setMode(m), setSkills([]), setPlugins([]), setPkg(null), setNote(null), setResults(null));

  if (!open)
    return <div><Button size="sm" variant="outline" onClick={() => setOpen(true)}>Share: export / import…</Button></div>;
  return (
    <Card className="shrink-0">
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          Share Skills and plugins
          <Button size="sm" variant="ghost" className="ml-auto" onClick={() => setOpen(false)}>Close</Button>
        </CardTitle>
        <CardDescription>
          A share package (a <code>.zip</code> file) holds account Skills (their files) and plugin names with their public marketplace. It never holds logins, keys or local paths.
        </CardDescription>
        <div role="tablist" aria-label="Share" className="flex gap-1">
          <Button role="tab" aria-selected={mode === "export"} size="sm" variant={mode === "export" ? "default" : "ghost"} onClick={() => switchMode("export")}>Export</Button>
          <Button role="tab" aria-selected={mode === "import"} size="sm" variant={mode === "import" ? "default" : "ghost"} onClick={() => switchMode("import")}>Import</Button>
        </div>
      </CardHeader>
      <CardContent className="flex flex-col gap-3 text-sm">
        {mode === "export" && (
          <>
            <p className="text-xs text-muted-foreground">From the account selected above.</p>
            <fieldset className="flex flex-col gap-1">
              <legend className="mb-1 font-medium">Skills ({ownSkills.length})</legend>
              {ownSkills.length === 0 && <p className="text-xs text-muted-foreground">No account Skills.</p>}
              {ownSkills.map((k) => (
                <label key={k.name} className="flex items-center gap-2">
                  <input type="checkbox" checked={skills.includes(k.name)} onChange={() => toggle(skills, setSkills, k.name)} />
                  <span className="font-mono">{k.name}</span>
                </label>
              ))}
            </fieldset>
            <fieldset className="flex flex-col gap-1">
              <legend className="mb-1 font-medium">Plugins ({ownPlugins.length})</legend>
              {ownPlugins.length === 0 && <p className="text-xs text-muted-foreground">No user-scope plugins.</p>}
              {ownPlugins.map((p) => (
                <label key={p.id} className="flex items-center gap-2">
                  <input type="checkbox" checked={plugins.includes(p.id)} onChange={() => toggle(plugins, setPlugins, p.id)} />
                  <span className="font-mono">{p.id}</span>
                </label>
              ))}
            </fieldset>
            <div><Button size="sm" disabled={!skills.length && !plugins.length} onClick={() => void doExport()}>Export {skills.length + plugins.length} item(s)…</Button></div>
          </>
        )}
        {mode === "import" && (
          <>
            <div><Button size="sm" variant="outline" onClick={() => void doOpen()}>Open package…</Button></div>
            {pkg && (
              <section aria-label="Package contents" className="flex flex-col gap-2">
                <p className="font-mono text-xs text-muted-foreground">{pkg.path}</p>
                {pkg.preview.skills.map((k) => (
                  <details key={k.name} className="border-2 p-2">
                    <summary className="flex items-center gap-2">
                      <input type="checkbox" aria-label={`Import skill ${k.name}`} checked={skills.includes(k.name)} onChange={() => toggle(skills, setSkills, k.name)} />
                      Skill <span className="font-mono">{k.name}</span>
                      <span className="text-xs text-muted-foreground">{k.files.length} files · {k.bytes.toLocaleString()} bytes</span>
                    </summary>
                    {k.description && <p className="mt-1 text-xs">{k.description}</p>}
                    <pre className="mt-1 max-h-48 overflow-auto bg-muted p-2 text-xs whitespace-pre-wrap">{k.skillMd}</pre>
                    <p className="text-xs text-muted-foreground">{k.files.join(", ")}</p>
                  </details>
                ))}
                {pkg.preview.plugins.map((p) => (
                  <label key={p.id} className="flex items-center gap-2 border-2 p-2">
                    <input type="checkbox" checked={plugins.includes(p.id)} onChange={() => toggle(plugins, setPlugins, p.id)} />
                    Plugin <span className="font-mono">{p.id}</span>
                    <span className="text-xs text-muted-foreground">
                      {p.marketplaceSource ? `marketplace: ${p.marketplaceSource}` : "its marketplace must already be added in the account"}
                    </span>
                  </label>
                ))}
                <Targets profiles={s.profiles} value={targets} onChange={setTargets} note={() => null} />
                <p className="text-xs text-muted-foreground">Existing Skills with the same name are never replaced; they are reported and skipped.</p>
                {plugins.length > 0 && (
                  <label className="flex items-center gap-2">
                    <input type="checkbox" checked={approve} onChange={(e) => setApprove(e.target.checked)} />
                    I understand these plugins may run code on this computer (hooks, MCP servers), and their marketplaces may be added.
                  </label>
                )}
                <div>
                  <Button size="sm" disabled={busy || !targets.length || (!skills.length && !plugins.length) || (plugins.length > 0 && !approve)} onClick={doImport}>
                    {busy ? "Importing…" : `Import into ${targets.length} profile(s)`}
                  </Button>
                </div>
              </section>
            )}
            {results && <Outcomes list={results} />}
          </>
        )}
        {note && <p role={note.ok ? "status" : "alert"} className={note.ok ? "text-xs" : "text-xs text-destructive"}>{note.text}</p>}
      </CardContent>
    </Card>
  );
}

const matches = (q: string, ...texts: (string | null | undefined)[]) =>
  !q || texts.some((t) => t?.toLowerCase().includes(q.toLowerCase()));

export function Plugins() {
  const s = useScope();
  const [tab, setTab] = useState<"installed" | "available" | "compare">("installed");
  const [q, setQ] = useState("");
  const [catalog, setCatalog] = useState<AvailablePlugin[] | null>(null);
  const [catalogError, setCatalogError] = useState<string | null>(null);
  const [details, setDetails] = useState<Record<string, string>>({});
  const scopeKey = `${s.provider}/${s.accountId}`;
  const [catalogKey, setCatalogKey] = useState("");
  if (catalogKey !== scopeKey) {
    setCatalogKey(scopeKey);
    setCatalog(null);
    setCatalogError(null);
    setDetails({});
  }
  useEffect(() => {
    if (tab !== "available" || catalog || catalogError || s.support?.available !== "supported") return;
    let live = true;
    api.availablePlugins(s.provider, s.accountId).then((c) => live && setCatalog(c), (e) => live && setCatalogError(errorMessage(e)));
    return () => void (live = false);
  }, [tab, catalog, catalogError, s.support, s.provider, s.accountId]);
  const showDetails = (id: string) => {
    if (details[id] !== undefined)
      return setDetails((d) => {
        const rest = { ...d };
        delete rest[id];
        return rest;
      });
    setDetails((d) => ({ ...d, [id]: "Loading…" }));
    api.pluginDetails(s.provider, s.accountId, id).then(
      (t) => setDetails((d) => ({ ...d, [id]: t })),
      (e) => setDetails((d) => ({ ...d, [id]: errorMessage(e) })),
    );
  };
  const installed = new Set(s.inv?.plugins.map((p) => p.id));
  // One change at a time, always confirmed first, for the profiles picked in the panel (ADR 0013).
  const [pending, setPending] = useState<{ action: PluginAction; id: string } | null>(null);
  const [targets, setTargets] = useState<string[]>([]);
  const [approve, setApprove] = useState(false);
  const [busy, setBusy] = useState(false);
  const [results, setResults] = useState<Outcome[] | null>(null);
  const ask = (action: PluginAction, id: string, to = [s.selectedKey]) => (setPending({ action, id }), setTargets(to), setApprove(false), setResults(null));
  const runsCode = pending?.action === "install" || pending?.action === "enable" || pending?.action === "update";
  const pluginIn = (key: string, id: string) => {
    const i = s.all[key];
    return typeof i === "object" ? i.plugins.find((p) => p.id === id) : undefined;
  };
  const skipNote = (key: string) => {
    if (!pending) return null;
    const p = pluginIn(key, pending.id);
    if (typeof s.all[key] !== "object") return "not loaded";
    if (pending.action === "install") return p ? "already installed" : null;
    if (!p) return "not installed";
    if (p.scope !== "user") return `installed in ${p.scope} scope`;
    if (pending.action === "enable" && p.enabled) return "already enabled";
    if (pending.action === "disable" && !p.enabled) return "already disabled";
    return null;
  };
  const runTargets = targets.filter((k) => !skipNote(k));
  const confirmChange = () => {
    if (!pending) return;
    setBusy(true);
    forEachTarget(s.profiles, runTargets, (k) => api.changePlugin(s.provider, k || null, pending.action, pending.id, approve))
      .then(setResults)
      .finally(() => (setBusy(false), setPending(null), s.refresh()));
  };
  const VERB: Record<PluginAction, string> = { install: "Install", uninstall: "Remove", enable: "Enable", disable: "Disable", update: "Update" };
  const confirmPanel = pending && (
    <div role="alertdialog" aria-label="Confirm plugin change" className="flex flex-col gap-2 border-2 border-warning bg-card p-3">
      <p>
        {VERB[pending.action]} <span className="font-mono">{pending.id}</span>?
        {pending.action === "uninstall" && " Its saved data is kept."}
      </p>
      <Targets profiles={s.profiles} value={targets} onChange={setTargets} note={skipNote} />
      <p className="text-xs text-muted-foreground">
        Runs one account after another. If one fails the others still run; nothing is rolled back.
      </p>
      {runsCode && (
        <label className="flex items-center gap-2">
          <input type="checkbox" checked={approve} onChange={(e) => setApprove(e.target.checked)} />
          I understand this plugin may run code on this computer (hooks, MCP servers). Check Details first if unsure.
        </label>
      )}
      <div className="flex gap-2">
        <Button size="sm" disabled={busy || !runTargets.length || (runsCode && !approve)} onClick={confirmChange}>
          {busy ? "Working…" : `${VERB[pending.action]} (${runTargets.length})`}
        </Button>
        <Button size="sm" variant="ghost" disabled={busy} onClick={() => setPending(null)}>Cancel</Button>
      </div>
    </div>
  );
  const resultLine = results && <Outcomes list={results} />;
  const found = catalog?.filter((p) => matches(q, p.id, p.description)) ?? [];

  return (
    <div className="flex min-h-0 w-full min-w-0 flex-1 flex-col gap-4">
      {s.bar}
      {s.notYet("plugins", s.support?.installed)}
      {s.support?.installed === "supported" && s.error && <p role="alert" className="text-sm text-destructive">{s.error}</p>}
      {s.support?.installed === "supported" && <Share s={s} />}
      {s.support?.installed === "supported" && (
        <Card className="min-h-0 flex-1">
          <CardHeader className="shrink-0">
            <div role="tablist" aria-label="Plugin list" className="flex gap-1">
              <Button role="tab" aria-selected={tab === "installed"} size="sm" variant={tab === "installed" ? "default" : "ghost"} onClick={() => setTab("installed")}>
                Installed{s.inv ? ` (${s.inv.plugins.length})` : ""}
              </Button>
              <Button role="tab" aria-selected={tab === "available"} size="sm" variant={tab === "available" ? "default" : "ghost"} onClick={() => setTab("available")}>
                Available
              </Button>
              <Button role="tab" aria-selected={tab === "compare"} size="sm" variant={tab === "compare" ? "default" : "ghost"} onClick={() => setTab("compare")}>
                Compare accounts
              </Button>
            </div>
            <CardDescription>You choose the accounts for every change and confirm it first. Restart running sessions to pick changes up.</CardDescription>
          </CardHeader>
          <CardContent className="flex min-h-0 flex-1 flex-col gap-2 text-sm">
            {confirmPanel}
            {resultLine}
            {tab === "installed" && (
              <>
                {!s.inv && !s.error && <p className="text-muted-foreground">Loading…</p>}
                {s.inv?.pluginsError && <p className="text-muted-foreground">Could not list plugins: {s.inv.pluginsError}</p>}
                {s.inv && !s.inv.pluginsError && s.inv.plugins.length === 0 && <p className="text-muted-foreground">No plugins installed.</p>}
                <ul aria-label="Installed plugins" tabIndex={0} className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto overscroll-contain">
                  {s.inv?.plugins.map((p) => (
                    <li key={p.id} className="shrink-0 border-2 p-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono">{p.id}</span>
                        {p.version && p.version !== "unknown" && <span className="text-xs text-muted-foreground">{p.version}</span>}
                        <Badge variant={p.enabled ? "secondary" : "outline"}>{p.enabled ? "enabled" : "disabled"}</Badge>
                        {p.scope && <span className="text-xs text-muted-foreground">scope: {p.scope}</span>}
                        {p.lastUpdated && <span className="text-xs text-muted-foreground">updated {new Date(p.lastUpdated).toLocaleDateString()}</span>}
                        <span className="ml-auto flex gap-1">
                          {s.support?.details === "supported" && (
                            <Button size="sm" variant="outline" aria-expanded={details[p.id] !== undefined} onClick={() => showDetails(p.id)}>
                              Details
                            </Button>
                          )}
                          {/* Only user-scope installs are changed here; project/local ones belong to a repository. */}
                          {p.scope === "user" && (
                            <>
                              <Button size="sm" variant="outline" disabled={!!pending} onClick={() => ask(p.enabled ? "disable" : "enable", p.id)}>
                                {p.enabled ? "Disable" : "Enable"}
                              </Button>
                              <Button size="sm" variant="outline" aria-label={`Update ${p.id}`} title="Get the latest version from its marketplace" disabled={!!pending} onClick={() => ask("update", p.id)}>Update</Button>
                              <Button size="sm" variant="ghost" aria-label={`Remove ${p.id}`} disabled={!!pending} onClick={() => ask("uninstall", p.id)}>Remove</Button>
                            </>
                          )}
                        </span>
                      </div>
                      {details[p.id] !== undefined && (
                        <pre aria-label={`Details of ${p.id}`} className="mt-2 break-words whitespace-pre-wrap bg-muted p-2 text-xs">{details[p.id]}</pre>
                      )}
                    </li>
                  ))}
                </ul>
                <p className="text-xs text-muted-foreground">Details lists Skills, agents, hooks and MCP servers. Hooks run code when a session starts.</p>
              </>
            )}
            {tab === "compare" && <Compare profiles={s.profiles} all={s.all} busy={!!pending} onInstall={(id, to) => ask("install", id, to)} />}
            {tab === "available" && (
              <>
                <Input aria-label="Search plugins" placeholder="Search by name or description" value={q} onChange={(e) => setQ(e.target.value)} />
                {catalogError && <p role="alert" className="text-destructive">{catalogError}</p>}
                {!catalog && !catalogError && <p className="text-muted-foreground">Loading the catalog…</p>}
                {catalog && <p className="text-xs text-muted-foreground">{found.length} of {catalog.length} plugins{found.length > MAX_SHOWN ? `, showing the first ${MAX_SHOWN}` : ""}.</p>}
                <ul aria-label="Available plugins" tabIndex={0} className="flex min-h-0 flex-1 flex-col gap-1 overflow-y-auto overscroll-contain">
                  {found.slice(0, MAX_SHOWN).map((p) => (
                    <li key={p.id} className="shrink-0 border-b pb-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono">{p.name}</span>
                        {p.marketplace && <span className="text-xs text-muted-foreground">{p.marketplace}</span>}
                        {installed.has(p.id) ? (
                          <Badge variant="secondary">installed</Badge>
                        ) : (
                          <Button size="sm" variant="outline" aria-label={`Install ${p.id}`} disabled={!!pending} onClick={() => ask("install", p.id)}>Install</Button>
                        )}
                        {p.installCount != null && <span className="ml-auto text-xs text-muted-foreground">{p.installCount.toLocaleString()} installs</span>}
                      </div>
                      {p.description && <p className="text-xs text-muted-foreground">{p.description}</p>}
                    </li>
                  ))}
                </ul>
              </>
            )}
          </CardContent>
        </Card>
      )}
    </div>
  );
}

/** Plugin × account table; "Install on missing" preselects the accounts that lack a plugin. */
function Compare({ profiles, all, busy, onInstall }: {
  profiles: Profile[];
  all: Loaded;
  busy: boolean;
  onInstall: (id: string, to: string[]) => void;
}) {
  const ids = [...new Set(profiles.flatMap((p) => (typeof all[p.key] === "object" ? (all[p.key] as Inventory).plugins.map((x) => x.id) : [])))].sort();
  const cell = (key: string, id: string) => {
    const i = all[key];
    if (i === undefined) return "…";
    if (typeof i === "string") return "?";
    const p = i.plugins.find((x) => x.id === id);
    return !p ? "–" : p.enabled ? "✓" : "off";
  };
  if (!ids.length) return <p className="text-muted-foreground">No plugins installed in any account yet.</p>;
  return (
    <div className="min-h-0 flex-1 overflow-auto">
      <table aria-label="Plugins by account" className="w-full min-w-max text-left text-xs [&_td]:px-2 [&_td]:py-1 [&_th]:px-2">
        <thead>
          <tr><th>Plugin</th>{profiles.map((p) => <th key={p.key} scope="col">{p.label}</th>)}<th /></tr>
        </thead>
        <tbody className="divide-y">
          {ids.map((id) => {
            const missing = profiles.filter((p) => p.key && cell(p.key, id) === "–").map((p) => p.key);
            return (
              <tr key={id}>
                <th scope="row" className="font-mono font-normal">{id}</th>
                {profiles.map((p) => <td key={p.key} aria-label={`${id} in ${p.label}`}>{cell(p.key, id)}</td>)}
                <td>
                  {missing.length > 0 && (
                    <Button size="sm" variant="outline" disabled={busy} onClick={() => onInstall(id, missing)}>Install on missing ({missing.length})</Button>
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <p className="mt-2 text-xs text-muted-foreground">✓ enabled · off disabled · – not installed · ? could not be read.</p>
    </div>
  );
}

/** Install a skill from a folder on this computer into the chosen accounts; existing skills are never replaced. */
function InstallSkill({ s }: { s: ReturnType<typeof useScope> }) {
  const [preview, setPreview] = useState<(SkillPreview & { dir: string }) | null>(null);
  const [targets, setTargets] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [results, setResults] = useState<Outcome[] | null>(null);
  const choose = () => {
    setError(null);
    setResults(null);
    api
      .pickFolder()
      .then(async (dir) => {
        if (!dir) return;
        const p = await api.previewSkill(dir);
        setPreview({ ...p, dir });
        setTargets([s.selectedKey]);
      })
      .catch((e) => setError(errorMessage(e)));
  };
  const has = (key: string) => {
    const i = s.all[key];
    if (typeof i !== "object") return "not loaded";
    return preview && i.skills.some((k) => k.source === "account" && k.name === preview.name) ? "already has this skill" : null;
  };
  const run = targets.filter((k) => !has(k));
  const install = () => {
    if (!preview) return;
    setBusy(true);
    forEachTarget(s.profiles, run, (k) => api.installSkill(s.provider, k || null, preview.dir).then((n) => `installed ${n}`))
      .then(setResults)
      .finally(() => (setBusy(false), setPreview(null), s.refresh()));
  };
  return (
    <Card className="shrink-0">
      <CardHeader>
        <CardTitle>Install a skill</CardTitle>
        <CardDescription>Pick a skill folder on this computer (it must contain SKILL.md). It is copied into each account you choose.</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-2 text-sm">
        {!preview && <Button className="self-start" variant="outline" onClick={choose}>Choose skill folder…</Button>}
        {error && <p role="alert" className="text-destructive">{error}</p>}
        {preview && (
          <div role="alertdialog" aria-label="Confirm skill install" className="flex flex-col gap-2 border-2 border-warning p-3">
            <p>
              Install <span className="font-mono">{preview.name}</span> ({preview.files} files, {Math.ceil(preview.bytes / 1024)} KiB)?
              {preview.description && <span className="block text-xs text-muted-foreground">{preview.description}</span>}
            </p>
            <details>
              <summary className="cursor-pointer text-xs">Review SKILL.md</summary>
              <pre className="mt-1 max-h-60 overflow-auto whitespace-pre-wrap bg-muted p-2 text-xs">{preview.skillMd}</pre>
            </details>
            <p className="text-xs text-muted-foreground">Skills are instructions for the agent and can tell it to run commands. Install only skills you trust.</p>
            <Targets profiles={s.profiles} value={targets} onChange={setTargets} note={has} />
            <div className="flex gap-2">
              <Button size="sm" disabled={busy || !run.length} onClick={install}>{busy ? "Working…" : `Install (${run.length})`}</Button>
              <Button size="sm" variant="ghost" disabled={busy} onClick={() => setPreview(null)}>Cancel</Button>
            </div>
          </div>
        )}
        {results && <Outcomes list={results} />}
      </CardContent>
    </Card>
  );
}

const SOURCES: { key: Skill["source"]; title: string; hint: string }[] = [
  { key: "account", title: "Account Skills", hint: "Installed in this account's own skills folder." },
  { key: "plugin", title: "From plugins", hint: "Come with an installed plugin." },
  { key: "project", title: "Project Skills", hint: "In a workspace folder (.claude/skills); used in sessions there with any account." },
];

export function Skills() {
  const s = useScope();
  const [q, setQ] = useState("");
  const shown = s.inv?.skills.filter((k) => matches(q, k.name, k.description, k.origin)) ?? [];
  return (
    <div className="flex min-h-0 w-full min-w-0 flex-1 flex-col gap-4">
      {s.bar}
      {s.notYet("Skills", s.support?.skills)}
      {s.error && <p role="alert" className="text-sm text-destructive">{s.error}</p>}
      {s.inv && <Input aria-label="Search skills" placeholder="Search Skills" value={q} onChange={(e) => setQ(e.target.value)} />}
      {s.support?.skills === "supported" && !s.inv && !s.error && <p className="text-sm text-muted-foreground">Loading…</p>}
      {s.support?.skills === "supported" && <InstallSkill s={s} />}
      {s.support?.skills === "supported" && <Share s={s} />}
      <div role="region" aria-label="Skill results" tabIndex={0} className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto overscroll-contain p-1">
        {s.inv && SOURCES.map((src) => {
          const list = shown.filter((k) => k.source === src.key);
          return (
            <Card key={src.key} className="shrink-0">
              <CardHeader>
                <CardTitle>{src.title} ({list.length})</CardTitle>
                <CardDescription>{src.hint}</CardDescription>
              </CardHeader>
              <CardContent>
                {list.length === 0 ? (
                  <p className="text-sm text-muted-foreground">None.</p>
                ) : (
                  <ul aria-label={src.title} className="flex flex-col gap-1.5 text-sm">
                    {list.map((k) => (
                      <li key={`${k.origin}/${k.name}`}>
                        <span className="font-mono">{k.name}</span>
                        {k.origin && <span className="ml-2 text-xs text-muted-foreground">{k.origin}</span>}
                        {k.description && <p className="text-xs text-muted-foreground">{k.description}</p>}
                      </li>
                    ))}
                  </ul>
                )}
              </CardContent>
            </Card>
          );
        })}
      </div>
    </div>
  );
}
