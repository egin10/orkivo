import { useCallback, useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { ArrowUp, Check, FileText, FolderOpen, Globe, Paperclip, PencilLine, Plug, Plus, Search, Square, SquareTerminal, Trash2, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ConfirmDialog, type ConfirmRequest } from "@/components/ui/dialog";
import { ModelSelect } from "@/ModelSelect";
import { Markdown } from "@/Markdown";
import { api, errorMessage, PROVIDERS, type Account, type ChatMsg, type ChatStep, type CliChat, type CliChatSummary, type ProviderKind } from "@/ipc";

const OPEN_KEY = "orkivo.chats.open";
const NEW = "new";
const STEP_ICONS = { read: FileText, edit: PencilLine, search: Search, web: Globe, command: SquareTerminal, tool: Plug } as const;
const pill = "h-8 max-w-56 truncate rounded-full border bg-background px-3 text-xs text-muted-foreground hover:text-foreground";

type Target = { provider: ProviderKind; accountId: string | null };
type Ask = { id: string; tool: string; step: ChatStep; detail: string; answer?: "allow" | "session" | "deny" };
type Pending = ChatMsg & { asks: Ask[] };
const targetKey = (t: Target) => `${t.provider}/${t.accountId ?? ""}`;
const baseName = (path: string) => path.split(/[\\/]/).filter(Boolean).at(-1) ?? path;

function useTargets() {
  const [accounts, setAccounts] = useState<Account[]>([]);
  useEffect(() => { void api.listAccounts().then(setAccounts, () => {}); }, []);
  const providerLabel = (kind: ProviderKind) => PROVIDERS.find((p) => p.kind === kind)?.label ?? kind;
  // Claude Code's default login comes first: it is what most people already use.
  const targets = [
    ...PROVIDERS.map((p) => ({ target: { provider: p.kind, accountId: null } as Target, label: `${p.label} · default login` })),
    ...accounts.map((a) => ({ target: { provider: a.providerKind, accountId: a.id } as Target, label: `${providerLabel(a.providerKind)} · ${a.name}` })),
  ];
  const label = (t: Target) => targets.find((x) => targetKey(x.target) === targetKey(t))?.label ?? providerLabel(t.provider);
  return { targets, label };
}

/** Chats for everyday users (ADR 0020): Claude Desktop style conversations with a chosen account. */
export type ChatActivity = { open: number; working: { id: string; title: string }[] };

export function Chats({ visible, startIn, focus, onActivity, onFinished, onAsking }: {
  visible: boolean;
  startIn?: { folder: string; n: number } | null;
  /** Selects an open chat tab (from the sidebar's Working list). */
  focus?: { id: string; n: number } | null;
  onActivity?: (activity: ChatActivity) => void;
  /** A reply ended while its chat was not on screen. */
  onFinished?: (id: string, title: string, failed: boolean) => void;
  /** A chat asks the user to allow an action while it is not on screen. */
  onAsking?: (id: string, title: string) => void;
}) {
  const [open, setOpen] = useState<string[]>(() => {
    try { return JSON.parse(localStorage.getItem(OPEN_KEY) ?? "[]") as string[]; } catch { return []; }
  });
  const [selected, setSelected] = useState<string>(NEW);
  const [titles, setTitles] = useState<Record<string, string>>({});
  const [recent, setRecent] = useState<CliChatSummary[]>([]);
  // First message of a chat started from the home screen, sent by its view once it loads.
  const firstMessage = useRef(new Map<string, { text: string; files: string[] }>());
  const { targets, label } = useTargets();
  // A "Chat" button elsewhere (Workspaces) opens the New chat tab with that folder chosen.
  const [startSeen, setStartSeen] = useState(0);
  if (startIn && startIn.n !== startSeen) { setStartSeen(startIn.n); setSelected(NEW); }
  const [focusSeen, setFocusSeen] = useState(0);
  if (focus && focus.n !== focusSeen) { setFocusSeen(focus.n); setSelected(focus.id); }
  const [working, setWorking] = useState<string[]>([]);
  const report = useRef(onActivity);
  useEffect(() => { report.current = onActivity; });
  useEffect(() => {
    report.current?.({ open: open.length, working: working.map((id) => ({ id, title: titles[id] ?? "Chat" })) });
  }, [open.length, working, titles]);
  const reloadRecent = useCallback(() => api.chatList().then((list) => {
    setRecent(list ?? []);
    setTitles((t) => ({ ...Object.fromEntries((list ?? []).map((c) => [c.id, c.title])), ...t }));
  }, () => {}), []);
  useEffect(() => { void reloadRecent(); }, [reloadRecent]);
  useEffect(() => { localStorage.setItem(OPEN_KEY, JSON.stringify(open)); }, [open]);

  const show = (id: string) => {
    setOpen((o) => o.includes(id) ? o : [...o, id]);
    setSelected(id);
  };
  const close = useCallback((id: string) => {
    setOpen((o) => o.filter((x) => x !== id));
    setSelected((s) => s === id ? NEW : s);
  }, []);

  return (
    <div hidden={!visible} className="flex h-full min-h-0 flex-col">
      <div className="mb-2 flex shrink-0 items-center gap-2 border-b border-border pb-1">
        <div role="tablist" aria-label="Chats" className="flex min-w-0 gap-2 overflow-x-auto p-1">
          {[NEW, ...open].map((id) => (
            <button key={id} type="button" role="tab" aria-label={id === NEW ? "New chat" : undefined} aria-selected={selected === id} title={id === NEW ? "New chat" : titles[id] ?? "Chat"}
              onClick={() => setSelected(id)}
              className={`flex max-w-52 shrink-0 items-center gap-2 px-3 py-1.5 text-sm ${selected === id ? "bg-accent text-accent-foreground" : "text-muted-foreground hover:text-foreground"}`}>
              {id === NEW && <Plus aria-hidden className="size-3.5 shrink-0" />}
              {id !== NEW && <span className="truncate">{titles[id] ?? "Chat"}</span>}
            </button>
          ))}
        </div>
        {selected !== NEW && (
          <Button variant="ghost" size="icon" className="ml-auto shrink-0" aria-label={`Close ${titles[selected] ?? "chat"} tab`}
            title="Close tab (the chat is kept)" onClick={() => close(selected)}><X aria-hidden /></Button>
        )}
      </div>
      <div className="min-h-0 flex-1">
        {selected === NEW && (
          <Home key={startSeen} initialFolder={startIn?.folder ?? null} visible={visible} targets={targets} recent={recent} label={label}
            onOpen={show}
            onStart={(id, text, files) => { firstMessage.current.set(id, { text, files }); show(id); }}
            onDeleted={(id) => { close(id); void reloadRecent(); }} />
        )}
        {open.map((id) => (
          <ChatView key={id} id={id} visible={visible && selected === id} label={label}
            takeFirst={() => { const f = firstMessage.current.get(id); firstMessage.current.delete(id); return f; }}
            onTitle={(title) => setTitles((t) => t[id] === title ? t : { ...t, [id]: title })}
            onSaved={() => void reloadRecent()}
            onWorking={(busy) => setWorking((w) => busy ? (w.includes(id) ? w : [...w, id]) : w.filter((x) => x !== id))}
            onDone={(title, failed, seen) => { if (!seen) onFinished?.(id, title, failed); }}
            onAsk={(seen) => { if (!seen) onAsking?.(id, titles[id] ?? "Chat"); }}
            onMissing={() => close(id)} />
        ))}
      </div>
    </div>
  );
}

function Home({ initialFolder, visible, targets, recent, label, onOpen, onStart, onDeleted }: {
  initialFolder: string | null;
  visible: boolean;
  targets: { target: Target; label: string }[];
  recent: CliChatSummary[];
  label: (t: Target) => string;
  onOpen: (id: string) => void;
  onStart: (id: string, text: string, files: string[]) => void;
  onDeleted: (id: string) => void;
}) {
  const [key, setKey] = useState("");
  const [model, setModel] = useState("");
  const [folder, setFolder] = useState<string | null>(initialFolder);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState<ConfirmRequest | null>(null);
  const chosen = targets.find((t) => targetKey(t.target) === key)?.target ?? targets[0]?.target;

  const start = async (text: string, files: string[]) => {
    if (!chosen) return false;
    setBusy(true);
    setError("");
    try {
      const chat = await api.chatCreate(chosen.provider, chosen.accountId, model, folder);
      onStart(chat.id, text, files);
      return true;
    } catch (failure) {
      setError(errorMessage(failure));
      return false;
    } finally {
      setBusy(false);
    }
  };
  const pickFolder = async () => {
    const dir = await api.pickFolder().catch(() => null);
    if (dir) setFolder(dir);
  };

  return (
    <div className="flex h-full flex-col items-center overflow-y-auto px-4">
      <div className="mx-auto flex w-full max-w-2xl flex-1 flex-col justify-center gap-6 py-10">
        <h2 className="text-center font-heading text-3xl font-semibold">What can I help you with?</h2>
        <Composer visible={visible} busy={busy} autoFocus onSend={start} placeholder="Ask anything, or drop files here…"
          footer={
            <>
              <select aria-label="Account" className={pill} value={chosen ? targetKey(chosen) : ""}
                onChange={(e) => { setKey(e.target.value); setModel(""); }}>
                {targets.map((t) => <option key={targetKey(t.target)} value={targetKey(t.target)}>{t.label}</option>)}
              </select>
              {chosen && <ModelSelect provider={chosen.provider} accountId={chosen.accountId} value={model} onChange={setModel}
                defaultLabel="Default model" className={pill} ariaLabel="Model" />}
              <button type="button" className={pill} title={folder ?? "A private, empty folder for this chat"}
                onClick={() => (folder ? setFolder(null) : void pickFolder())}>
                <FolderOpen aria-hidden className="mr-1 inline size-3.5" />{folder ? baseName(folder) : "Private folder"}
                {folder && <X aria-label="Use a private folder" className="ml-1 inline size-3" />}
              </button>
            </>
          } />
        {error && <p role="alert" className="text-center text-sm text-destructive">{error}</p>}
        <p className="text-center text-xs text-muted-foreground">
          The AI works with files in the chat's folder and asks before changing anything. It can search the web and use your connected tools such as Databases.
        </p>
        {recent.length > 0 && (
          <section aria-label="Recent chats" className="grid gap-1">
            <h3 className="px-1 text-sm font-medium text-muted-foreground">Recent chats</h3>
            <ul className="grid">
              {recent.slice(0, 20).map((c) => (
                <li key={c.id} className="group flex items-center gap-2 rounded-lg px-2 py-1.5 text-sm hover:bg-accent">
                  <button type="button" className="min-w-0 flex-1 truncate text-left" onClick={() => onOpen(c.id)}>{c.title}</button>
                  <span className="shrink-0 text-xs text-muted-foreground">{label(c)} · {new Date(c.updatedAt).toLocaleDateString()}</span>
                  <Button variant="ghost" size="icon" aria-label={`Delete ${c.title}`} title="Delete chat" className="opacity-60 group-hover:opacity-100"
                    onClick={() => setConfirm({
                      title: `Delete "${c.title}"?`,
                      description: "The conversation is removed from Orkivo. Files in its folder are not touched.",
                      action: "Delete",
                      run: async () => {
                        try { await api.chatDelete(c.id); onDeleted(c.id); } catch (failure) { setError(errorMessage(failure)); }
                      },
                    })}><Trash2 aria-hidden /></Button>
                </li>
              ))}
            </ul>
          </section>
        )}
      </div>
      <ConfirmDialog request={confirm} onCancel={() => setConfirm(null)} />
    </div>
  );
}

/** Message box with attachments (📎 or drag and drop); `onSend` resolves true when sent. */
function Composer({ visible, busy, onSend, onStop, footer, placeholder, autoFocus }: {
  visible: boolean;
  busy: boolean;
  onSend: (text: string, files: string[]) => Promise<boolean> | boolean;
  onStop?: () => void;
  footer?: ReactNode;
  placeholder: string;
  autoFocus?: boolean;
}) {
  const [draft, setDraft] = useState("");
  const [files, setFiles] = useState<string[]>([]);
  const [dragging, setDragging] = useState(false);
  const add = (paths: string[]) => setFiles((f) => [...f, ...paths.filter((p) => !f.includes(p))].slice(0, 10));
  useEffect(() => {
    if (!visible) return;
    let unlisten: (() => void) | undefined;
    let gone = false;
    try {
      void getCurrentWebview().onDragDropEvent((event) => {
        const p = event.payload;
        if (p.type === "enter" || p.type === "over") setDragging(true);
        else if (p.type === "leave") setDragging(false);
        else if (p.type === "drop") { setDragging(false); add(p.paths); }
      }).then((stop) => { if (gone) stop(); else unlisten = stop; }, () => {});
    } catch { /* not running inside Tauri (tests) */ }
    return () => { gone = true; unlisten?.(); };
  }, [visible]);

  const send = async () => {
    if (busy || (!draft.trim() && files.length === 0)) return;
    const [text, attached] = [draft.trim(), files];
    setDraft("");
    setFiles([]);
    if (!(await onSend(text, attached))) { setDraft(text); setFiles(attached); }
  };
  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      void send();
    }
  };

  return (
    <form aria-label="Message composer" onSubmit={(e) => { e.preventDefault(); void send(); }}
      className={`relative flex w-full flex-col gap-2 rounded-2xl border bg-card p-3 shadow-sm focus-within:ring-2 focus-within:ring-ring/40 ${dragging ? "ring-2 ring-primary" : ""}`}>
      {dragging && <div className="pointer-events-none absolute inset-0 z-10 grid place-items-center rounded-2xl bg-primary/10 text-sm font-medium">Drop files to attach</div>}
      {files.length > 0 && (
        <ul aria-label="Attachments" className="flex flex-wrap gap-1.5">
          {files.map((f) => (
            <li key={f} title={f} className="flex max-w-56 items-center gap-1 rounded-lg border bg-muted px-2 py-1 text-xs">
              <FileText aria-hidden className="size-3.5 shrink-0" /><span className="truncate">{baseName(f)}</span>
              <button type="button" aria-label={`Remove ${baseName(f)}`} className="rounded p-0.5 hover:bg-background" onClick={() => setFiles((x) => x.filter((y) => y !== f))}><X aria-hidden className="size-3" /></button>
            </li>
          ))}
        </ul>
      )}
      <textarea aria-label="Message" rows={Math.min(10, Math.max(2, draft.split("\n").length))} value={draft} autoFocus={autoFocus}
        onChange={(e) => setDraft(e.target.value)} onKeyDown={onKey} placeholder={placeholder}
        className="max-h-72 w-full resize-none bg-transparent px-1 text-[15px] leading-relaxed outline-none placeholder:text-muted-foreground" />
      <div className="flex flex-wrap items-center gap-1.5">
        <Button type="button" variant="ghost" size="icon" className="rounded-full" aria-label="Attach files" title="Attach files (or drag them here)"
          onClick={() => void api.chatPickFiles().then(add, () => {})}><Paperclip aria-hidden /></Button>
        {footer}
        <span className="flex-1" />
        {busy && onStop
          ? <Button type="button" size="icon" variant="destructive" className="rounded-full" aria-label="Stop" title="Stop the reply" onClick={onStop}><Square aria-hidden /></Button>
          : <Button type="submit" size="icon" className="rounded-full" aria-label="Send" title="Send (Enter)" disabled={busy || (!draft.trim() && files.length === 0)}><ArrowUp aria-hidden /></Button>}
      </div>
    </form>
  );
}

function ChatView({ id, visible, label, takeFirst, onTitle, onSaved, onMissing, onWorking, onDone, onAsk }: {
  id: string;
  visible: boolean;
  label: (t: Target) => string;
  takeFirst: () => { text: string; files: string[] } | undefined;
  onTitle: (title: string) => void;
  onSaved: () => void;
  onMissing: () => void;
  onWorking?: (busy: boolean) => void;
  /** `seen`: the chat was on screen when the reply ended. */
  onDone?: (title: string, failed: boolean, seen: boolean) => void;
  /** An action waits for Allow / Deny; `seen` as for onDone. */
  onAsk?: (seen: boolean) => void;
}) {
  const [chat, setChat] = useState<CliChat | null>(null);
  const [pending, setPending] = useState<Pending | null>(null);
  const [error, setError] = useState("");
  const end = useRef<HTMLDivElement>(null);
  // Tools the user allowed for the rest of this chat while Orkivo is open.
  const allowed = useRef(new Set<string>());
  // Parent callbacks change every render; the load runs once per chat.
  const parent = useRef({ onTitle, onMissing, onSaved, takeFirst, onWorking, onDone, onAsk, visible });
  useEffect(() => { parent.current = { onTitle, onMissing, onSaved, takeFirst, onWorking, onDone, onAsk, visible }; });

  const send = useCallback(async (base: CliChat, text: string, files: string[]) => {
    setError("");
    setChat({ ...base, messages: [...base.messages, { role: "user", text, steps: [], error: null, attachments: files.map(baseName) }] });
    setPending({ role: "assistant", text: "", steps: [], error: null, asks: [] });
    parent.current.onWorking?.(true);
    let title = base.title;
    let failed = false;
    try {
      const saved = await api.chatSend(id, text, files, (ev) => {
        if (ev.kind !== "text" && ev.kind !== "step" && !allowed.current.has(ev.tool)) {
          parent.current.onAsk?.(parent.current.visible && document.hasFocus());
        }
        setPending((p) => {
        if (!p) return p;
        if (ev.kind === "text") return { ...p, text: p.text + ev.text };
        if (ev.kind === "step") return { ...p, steps: [...p.steps, ev.step] };
        // "Allow in this session" answers later requests for the same tool by itself.
        if (allowed.current.has(ev.tool)) {
          void api.chatPermission(ev.id, true).catch(() => {});
          return { ...p, asks: [...p.asks, { id: ev.id, tool: ev.tool, step: ev.step, detail: ev.detail, answer: "session" }] };
        }
        return { ...p, asks: [...p.asks, { id: ev.id, tool: ev.tool, step: ev.step, detail: ev.detail }] };
        });
      });
      setChat(saved);
      title = saved.title;
      failed = !!saved.messages.at(-1)?.error;
      parent.current.onTitle(saved.title);
      parent.current.onSaved();
    } catch (failure) {
      failed = true;
      setError(errorMessage(failure));
      void api.chatGet(id).then(setChat, () => {});
    } finally {
      setPending(null);
      parent.current.onWorking?.(false);
      parent.current.onDone?.(title, failed, parent.current.visible && document.hasFocus());
    }
    return true;
  }, [id]);

  useEffect(() => {
    void api.chatGet(id).then((c) => {
      setChat(c);
      parent.current.onTitle(c.title);
      const first = parent.current.takeFirst();
      if (first) void send(c, first.text, first.files);
    }, () => parent.current.onMissing());
  }, [id, send]);
  // Also when the tab is shown: a chat opened in the background could not scroll while hidden.
  useEffect(() => { if (visible) end.current?.scrollIntoView?.({ block: "end" }); }, [visible, chat?.messages.length, pending?.text, pending?.steps.length, pending?.asks.length]);

  const answer = (ask: Ask, choice: NonNullable<Ask["answer"]>) => {
    if (choice === "session") allowed.current.add(ask.tool);
    setPending((p) => p && { ...p, asks: p.asks.map((a) => a.id === ask.id ? { ...a, answer: choice } : a) });
    void api.chatPermission(ask.id, choice !== "deny").catch(() => {});
  };

  if (!visible) return null;
  if (!chat) return <p className="p-4 text-sm text-muted-foreground">Loading…</p>;
  const messages = chat.messages;
  return (
    <section aria-label={`Chat: ${chat.title}`} className="flex h-full min-h-0 flex-col">
      <div role="log" aria-label="Messages" className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
        <div className="flex flex-col gap-6 px-4 py-6">
          {messages.length === 0 && !pending && <p className="py-16 text-center text-muted-foreground">Ask anything. Press Enter to send, Shift+Enter for a new line.</p>}
          {messages.map((m, i) => <Bubble key={i} message={m} />)}
          {pending && <Bubble message={pending} streaming asks={pending.asks} onAnswer={answer} />}
          <div ref={end} />
        </div>
      </div>
      {error && <p role="alert" className="shrink-0 py-1 text-center text-sm text-destructive">{error}</p>}
      <div className="w-full shrink-0 px-4 pt-2">
        <Composer visible={visible} busy={!!pending} onStop={() => void api.chatStop(id)} placeholder="Reply…"
          onSend={(text, files) => send(chat, text, files)}
          footer={<span className="truncate text-xs text-muted-foreground" title={chat.folder}>{label(chat)}{chat.model ? ` · ${chat.model}` : ""} · <FolderOpen aria-hidden className="inline size-3" /> {baseName(chat.folder)}</span>} />
      </div>
    </section>
  );
}

function Bubble({ message, streaming = false, asks = [], onAnswer }: {
  message: ChatMsg;
  streaming?: boolean;
  asks?: Ask[];
  onAnswer?: (ask: Ask, choice: NonNullable<Ask["answer"]>) => void;
}) {
  if (message.role === "user") {
    return (
      <article aria-label="You" className="flex flex-col items-end gap-1">
        {!!message.attachments?.length && (
          <ul aria-label="Attached files" className="flex flex-wrap justify-end gap-1">
            {message.attachments.map((name) => <li key={name} className="flex items-center gap-1 rounded-lg border bg-muted px-2 py-1 text-xs"><FileText aria-hidden className="size-3.5" />{name}</li>)}
          </ul>
        )}
        {message.text && <div className="max-w-[85%] whitespace-pre-wrap break-words rounded-2xl bg-muted px-4 py-2.5 text-[15px] leading-relaxed">{message.text}</div>}
      </article>
    );
  }
  return (
    <article aria-label="Assistant" className="flex flex-col gap-2 text-[15px] leading-relaxed">
      {message.steps.length > 0 && <Steps steps={message.steps} streaming={streaming} />}
      {asks.map((ask) => (
        <div key={ask.id} role="alertdialog" aria-label={`Allow: ${ask.step.label}?`} className="rounded-xl border bg-card p-3 text-sm">
          <p className="font-medium">The AI wants to: {ask.step.label}</p>
          <details className="mt-1 text-xs text-muted-foreground"><summary className="cursor-pointer">Details</summary>
            <pre className="mt-1 max-h-48 overflow-auto whitespace-pre-wrap rounded bg-muted p-2">{ask.detail}</pre></details>
          {ask.answer === undefined ? (
            <div className="mt-2 flex flex-wrap gap-2">
              <Button size="sm" onClick={() => onAnswer?.(ask, "allow")}><Check aria-hidden /> Allow</Button>
              <Button size="sm" variant="outline" title={`Don't ask again for ${ask.tool} in this chat until Orkivo closes`} onClick={() => onAnswer?.(ask, "session")}>Allow in this session</Button>
              <Button size="sm" variant="ghost" onClick={() => onAnswer?.(ask, "deny")}>Deny</Button>
            </div>
          ) : <p className="mt-1 text-xs text-muted-foreground">{{ allow: "Allowed", session: "Allowed for this session", deny: "Denied" }[ask.answer]}</p>}
        </div>
      ))}
      {message.text && <div><Markdown text={message.text} /></div>}
      {streaming && asks.every((a) => a.answer !== undefined) && <Working />}
      {message.error && <p role="alert" className="text-sm text-destructive">{message.error}</p>}
    </article>
  );
}

const VERBS = ["Thinking", "Pondering", "Musing", "Brewing", "Noodling", "Crafting", "Mulling", "Tinkering", "Percolating", "Conjuring"];

/** Claude-style progress line: a small pixel buddy, a changing verb and the elapsed time. */
function Working() {
  const [seconds, setSeconds] = useState(0);
  useEffect(() => {
    const started = Date.now();
    const timer = setInterval(() => setSeconds(Math.floor((Date.now() - started) / 1000)), 1000);
    return () => clearInterval(timer);
  }, []);
  return (
    <p role="status" className="flex items-center gap-2 text-sm text-[#D97757]">
      <PixelBuddy />
      <span className="font-medium">{VERBS[Math.floor(seconds / 3) % VERBS.length]}…</span>
      <span className="text-xs text-muted-foreground">({seconds}s)</span>
    </p>
  );
}

// An original 9×8 pixel creature: # body, o eye, - legs.
const BUDDY = [
  "..#####..",
  ".#######.",
  "##o###o##",
  "#########",
  ".#######.",
  ".#######.",
  ".-.-.-.-.",
  ".........",
];

/** Orkivo's own pixel critters (drawn for Orkivo, not copied sprites); one is picked at random. */
const CRITTERS = [
  BUDDY,
  // T-rex
  ["....#####", "....#o###", "....#####", "#...###..", "##.#####.", ".#######.", "..#####..", "..-..-..."],
  // Bird
  [".........", "...###...", "..#o####.", "#######..", ".######..", "..####...", "...-.-...", "........."],
  // Running cat
  ["#.#......", "###......", "#o#.....#", "########.", ".#######.", ".#######.", "-.-...-.-", "........."],
  // Hopping frog
  [".........", ".##...##.", "#o#####o#", "#########", ".#######.", "##.###.##", "-.......-", "........."],
];
/** Claude orange and the Orkivo chart palette (index.css). */
const CRITTER_COLORS = ["#D97757", "#B9A0E8", "#E694A8", "#73C7BD", "#8DAFE8", "#E5BC7A"];
const pick = <T,>(list: T[]) => list[Math.floor(Math.random() * list.length)];

function PixelBuddy() {
  const [{ sprite, color }] = useState(() => ({ sprite: pick(CRITTERS), color: pick(CRITTER_COLORS) }));
  return (
    <svg aria-hidden viewBox="0 0 9 8" className="pixel-buddy size-6 shrink-0" shapeRendering="crispEdges">
      {sprite.flatMap((row, y) => [...row].map((c, x) => c === "." ? null : (
        <rect key={`${x}-${y}`} x={x} y={y} width={1} height={1}
          className={c === "o" ? "pixel-eye" : c === "-" ? "pixel-leg" : undefined}
          fill={c === "o" ? "#1f1f1f" : color} />
      )))}
    </svg>
  );
}

/** Tool calls in Claude Code's style: ⏺ per action, folded once the reply is done. */
function Steps({ steps, streaming }: { steps: ChatStep[]; streaming: boolean }) {
  return (
    <details className="font-mono text-xs" open={streaming}>
      <summary className="text-muted-foreground hover:text-foreground">
        {streaming ? `${steps.length} action${steps.length === 1 ? "" : "s"}` : `Used ${steps.length} action${steps.length === 1 ? "" : "s"}`}
      </summary>
      <ul className="mt-1 grid gap-1">
        {steps.map((s, i) => {
          const StepIcon = STEP_ICONS[s.kind] ?? Plug;
          const active = streaming && i === steps.length - 1;
          return (
            <li key={i} className="flex items-center gap-2">
              <span aria-hidden className={active ? "animate-pulse text-[#D97757]" : "text-success"}>⏺</span>
              <StepIcon aria-hidden className="size-3 shrink-0 text-muted-foreground" />
              <span className="truncate">{s.label}</span>
            </li>
          );
        })}
      </ul>
    </details>
  );
}
