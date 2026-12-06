import { useEffect, useRef, useState, type FormEvent } from "react";
import { AlertTriangle, ArrowUp, Ban, CircleCheck, Download, FileText, Loader2, MessageSquare, Paperclip, Square, Trash2, X } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { WorkspaceDrawers } from "@/WorkspaceDrawers";
import { HistoryDrawer } from "@/components/ui/history-drawer";
import { AlertDialog, AlertDialogContent, Dialog, DialogContent } from "@/components/ui/dialog";
import { ApiKeyCard } from "@/ApiKey";
import {
  api,
  friendlyError,
  providerHint,
  type AttachmentPreview,
  type ChatMessage,
  type Conversation,
  type LibraryItem,
  type MessageState,
  type Workspace,
} from "@/ipc";

/** Which approval the dialog is for: a new attachment, or re-approving a stored one. */
type Review = { preview: AttachmentPreview; reapproveId: string | null };

const STATE_LABEL: Partial<Record<MessageState, { text: string; icon: typeof Ban }>> = {
  CANCELLED: { text: "Stopped", icon: Square },
  FAILED: { text: "Failed", icon: AlertTriangle },
  REFUSED: { text: "Declined", icon: Ban },
  INTERRUPTED: { text: "Interrupted", icon: AlertTriangle },
};


const kib = (n: number) => (n < 1024 ? `${n} B` : `${(n / 1024).toFixed(1)} KiB`);

/** Always mounted so a streaming reply and the open conversation survive navigation. */
export function Chat({ visible, onTabStatus, onOpenExisting }: {
  visible: boolean;
  onTabStatus?: (status: { label: string; busy: boolean; conversationId?: string }) => void;
  onOpenExisting?: (conversationId: string) => boolean;
}) {
  const [workspaces, setWorkspaces] = useState<Workspace[]>([]);
  const [workspaceId, setWorkspaceId] = useState("");
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [historyOpen, setHistoryOpen] = useState(false);
  if (!visible && historyOpen) setHistoryOpen(false);
  const [opening, setOpening] = useState(false);
  const [agents, setAgents] = useState<LibraryItem[]>([]);
  const [skills, setSkills] = useState<LibraryItem[]>([]);
  const [agentId, setAgentId] = useState("");
  const [active, setActive] = useState<Conversation | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [text, setText] = useState("");
  const [attached, setAttached] = useState<AttachmentPreview | null>(null);
  const [review, setReview] = useState<Review | null>(null);
  const [running, setRunning] = useState(false);
  const [hasKey, setHasKey] = useState<boolean | null>(null);
  // First-run key card: stays open (showing the check result) until a conversation is opened.
  const [onboarding, setOnboarding] = useState(false);
  const [saved, setSaved] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const bottom = useRef<HTMLLIElement>(null);

  // Refresh workspaces and key status whenever the page is shown.
  useEffect(() => {
    if (!visible) return;
    api.listWorkspaces().then((w) => {
      setWorkspaces(w);
      setWorkspaceId((id) => (w.some((x) => x.id === id) ? id : (w[0]?.id ?? "")));
    }, (e) => setError(friendlyError(e)));
    api.hasApiKey().then((has) => {
      setHasKey(has);
      if (!has) setOnboarding(true);
    }, (e) => (setHasKey(false), setError(friendlyError(e))));
  }, [visible]);

  useEffect(() => {
    if (!visible) return;
    let current = true;
    Promise.all([api.listLibrary("agent"), api.listLibrary("skill")]).then(([nextAgents, nextSkills]) => {
      if (!current) return;
      setAgents(nextAgents ?? []);
      setSkills(nextSkills ?? []);
      setAgentId((id) => nextAgents?.some((agent) => agent.id === id) ? id : "");
    }, (failure) => { if (current) setError(friendlyError(failure)); });
    return () => { current = false; };
  }, [visible]);

  useEffect(() => {
    if (!workspaceId) return;
    let current = true;
    api.listConversations(workspaceId).then(
      (items) => { if (current) setConversations(items); },
      (error) => { if (current) setError(friendlyError(error)); },
    );
    return () => { current = false; };
  }, [workspaceId, historyOpen]);

  useEffect(() => bottom.current?.scrollIntoView?.({ block: "end" }), [messages]);

  const open = (c: Conversation) =>
    api.getConversation(c.id).then((d) => {
      setActive(d.conversation);
      setMessages(d.messages);
      setError(null);
    }, (e) => setError(friendlyError(e)));

  const clearDraft = () => {
    setSaved(null);
    setText("");
    setAttached(null);
    setReview(null);
  };

  const selectConversation = async (c: Conversation) => {
    if (c.id === active?.id) {
      setHistoryOpen(false);
      return;
    }
    if (onOpenExisting?.(c.id)) return;
    setOpening(true);
    setError(null);
    try {
      const data = await api.getConversation(c.id);
      clearDraft();
      setOnboarding(false);
      setActive(data.conversation);
      setMessages(data.messages);
      setHistoryOpen(false);
    } catch (error) {
      setError(friendlyError(error));
    } finally {
      setOpening(false);
    }
  };

  const attach = async () => {
    if (!workspaceId || running || opening) return;
    setOpening(true);
    setError(null);
    try {
      const path = await api.pickAttachment();
      if (path) setReview({ preview: await api.previewAttachment(path), reapproveId: null });
    } catch (e) {
      setError(friendlyError(e));
    } finally {
      setOpening(false);
    }
  };

  const attachWorkspaceFile = async (path: string) => {
    if (!workspaceId || running || opening) return;
    setOpening(true);
    setError(null);
    try {
      const preview = await api.previewWorkspaceAttachment(active?.workspaceId ?? workspaceId, path);
      setReview({ preview, reapproveId: null });
    } catch (error) {
      setError(friendlyError(error));
    } finally {
      setOpening(false);
    }
  };

  const reviewAgain = (id: string, path: string) =>
    api.previewAttachment(path).then((preview) => setReview({ preview, reapproveId: id }), (e) => setError(friendlyError(e)));

  // A missing file: the user picks it again (possibly from a new place) and approves it.
  const selectAgain = async (id: string) => {
    setError(null);
    try {
      const path = await api.pickAttachment();
      if (path) setReview({ preview: await api.previewAttachment(path), reapproveId: id });
    } catch (e) {
      setError(friendlyError(e));
    }
  };

  const save = async (messageId: string | null) => {
    if (!active) return;
    setError(null);
    setSaved(null);
    try {
      const path = await api.saveMarkdown(active.id, messageId);
      if (path) setSaved(`Saved to ${path}`);
    } catch (e) {
      setError(friendlyError(e));
    }
  };

  const approve = async () => {
    if (!review) return;
    if (review.reapproveId) {
      if (!active) return;
      try {
        await api.reapproveAttachment(review.reapproveId, review.preview.path, review.preview.sha256);
        await open(active);
      } catch (e) {
        setError(friendlyError(e));
      }
    } else {
      setAttached(review.preview);
    }
    setReview(null);
  };

  const send = async (e?: FormEvent) => {
    e?.preventDefault();
    if (!workspaceId || running || opening || !hasKey || (!text.trim() && !attached)) return;
    setError(null);
    setRunning(true);
    let conversation = active;
    try {
      if (!conversation) {
        const created = await api.createConversation(workspaceId, agentId || null);
        conversation = created;
        setOnboarding(false);
        setActive(created);
        setConversations((all) => [created, ...all]);
      }
      await api.sendMessage(
        conversation.id,
        text,
        attached && { path: attached.path, sha256: attached.sha256 },
        (ev) => {
          if (ev.kind === "started") {
            setText("");
            setAttached(null);
            setMessages((m) => [...m, ev.user, ev.assistant]);
          } else if (ev.kind === "text") {
            setMessages((m) => m.map((x, i) => (i === m.length - 1 ? { ...x, text: x.text + ev.text } : x)));
          } else {
            setMessages((m) => m.map((x) => (x.id === ev.message.id ? ev.message : x)));
          }
        },
      );
      const conversationId = conversation.id;
      await api.listConversations(conversation.workspaceId).then((items) => {
        setConversations(items);
        setActive((current) => current?.id === conversationId
          ? items.find((item) => item.id === conversationId) ?? current
          : current);
      }, () => {});
    } catch (err) {
      // A blocked send (e.g. a changed file) stored nothing; reload to show attachment status,
      // then show why (reloading clears the previous error).
      if (conversation) await open(conversation);
      setError(friendlyError(err));
    } finally {
      setRunning(false);
    }
  };

  const stop = () => active && api.cancelTurn(active.id).catch((e) => setError(friendlyError(e)));

  // State lives in this always-mounted component; the DOM is kept only while shown or streaming.
  useEffect(() => {
    onTabStatus?.({ label: active?.title || "New chat", busy: running || opening, conversationId: active?.id });
  }, [active?.title, active?.id, running, opening, onTabStatus]);
  if (!visible && !running) return null;
  const workspace = workspaces.find((item) => item.id === (active?.workspaceId ?? workspaceId));
  return (
    <div hidden={!visible} className="h-full min-h-0">
      <div className="flex h-full min-h-0 flex-col">
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b-2 border-border pb-2">
          <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
            <label className="flex items-center gap-2 text-sm">
              Workspace
              <select
                className="h-8 max-w-44 border border-input bg-background px-2 text-sm focus-visible:ring-2 focus-visible:ring-ring"
                value={workspaceId}
                disabled={running || opening}
                onChange={(event) => {
                  setWorkspaceId(event.target.value);
                  setConversations([]);
                  setActive(null);
                  setMessages([]);
                  setError(null);
                  clearDraft();
                }}
              >
                {workspaces.length === 0 && <option value="">No workspaces yet</option>}
                {workspaces.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
              </select>
            </label>
            {!active && agents.length > 0 && (
              <label className="flex items-center gap-2 text-sm">
                Agent profile
                <select title="The selected instructions are sent to the provider with each reply request" value={agentId} disabled={running || opening} onChange={(event) => setAgentId(event.target.value)}
                  className="h-8 max-w-44 border border-input bg-background px-2 text-sm">
                  <option value="">No agent</option>
                  {agents.map((agent) => <option key={agent.id} value={agent.id}>{agent.name}</option>)}
                </select>
              </label>
            )}
            {active?.customAgentName && <span className="text-xs text-muted-foreground">{active.customAgentName}</span>}
          </div>
          {visible && (
            <WorkspaceDrawers
              key={workspace?.id ?? ""}
              workspace={workspace}
              gitOnly
              onAttach={workspaceId && !running && !opening ? attachWorkspaceFile : undefined}
            />
          )}
          <HistoryDrawer title="Chat history" open={historyOpen} onOpenChange={setHistoryOpen}>
          {conversations.length ? (
            <ul className="divide-y">
              {conversations.map((c) => (
                <li key={c.id} className="flex items-center gap-1">
                  <Button
                    variant="ghost"
                    disabled={running || opening}
                    aria-current={c.id === active?.id ? "true" : undefined}
                    className="my-1 min-w-0 flex-1 justify-start aria-[current=true]:bg-accent"
                    onClick={() => selectConversation(c)}
                  >
                    <MessageSquare aria-hidden /> <span className="min-w-0 truncate">{c.title}</span>
                  </Button>
                  <DeleteConversation
                    c={c}
                    disabled={running || opening}
                    onDone={() => {
                      setConversations((all) => all.filter((x) => x.id !== c.id));
                      if (c.id === active?.id) {
                        setActive(null);
                        setMessages([]);
                      }
                    }}
                  />
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-muted-foreground">No conversations in this workspace yet.</p>
          )}
          </HistoryDrawer>
        </div>
        {error && <p role="alert" className="mt-3 text-sm text-destructive">{error}</p>}
        {saved && <p role="status" className="mt-3 text-sm break-all">{saved}</p>}
        <div className="flex min-h-0 flex-1 flex-col gap-3 pt-3">
          {onboarding && <ApiKeyCard onSaved={() => setHasKey(true)} />}
          {!workspaceId ? (
            <p className="text-sm text-muted-foreground">Create a workspace first, on the Workspaces page.</p>
          ) : (
            <>
              {active ? (
                <>
                  <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                    <span>
                      Anthropic API · {active.model} · history is stored only on this computer
                    </span>
                    <span>{usageSummary(messages)}</span>
                    <Button variant="outline" size="sm" className="ml-auto" disabled={running || opening || !messages.length} onClick={() => save(null)}>
                      <Download aria-hidden /> Save conversation as Markdown
                    </Button>
                  </div>
                  <ol aria-live="polite" className="flex min-h-0 w-full flex-1 flex-col gap-5 overflow-auto px-2 py-3">
                    {messages.map((m) => (
                      <Message key={m.id} m={m} model={active.model} onReview={reviewAgain} onSelectAgain={selectAgain} onSave={save} running={running || opening} />
                    ))}
                    <li ref={bottom} aria-hidden="true" />
                  </ol>
                </>
              ) : (
                <div className="grid min-h-0 flex-1 place-content-center gap-3 overflow-auto p-4 text-center">
                  <MessageSquare aria-hidden className="mx-auto size-6 text-brand" />
                  <p className="font-heading text-xl font-semibold sm:text-2xl">Start with a message</p>
                </div>
              )}
              <form onSubmit={send} className="mb-1 flex w-full shrink-0 flex-col gap-2 border-2 border-input bg-card p-3 shadow-[3px_3px_0_var(--border)] focus-within:border-brand">
                {attached && (
                  <p className="flex items-center gap-2 text-sm">
                    <FileText aria-hidden className="size-4" /> {attached.name} · {kib(attached.size)} · approved
                    <Button type="button" variant="ghost" size="sm" aria-label={`Remove ${attached.name}`} onClick={() => setAttached(null)}>
                      <X aria-hidden />
                    </Button>
                  </p>
                )}
                <textarea
                  aria-label="Message"
                  rows={3}
                  value={text}
                  disabled={running || opening}
                  onChange={(e) => setText(e.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
                      void send(event);
                    }
                  }}
                  placeholder="Write a message…"
                  className="max-h-36 min-h-12 w-full resize-y bg-transparent px-1 py-1 text-sm focus-visible:outline-none"
                />
                <div className="flex flex-wrap items-center gap-2">
                  {skills.length > 0 && (
                    <select aria-label="Insert skill" value="" disabled={running || opening}
                      className="h-8 max-w-44 border border-input bg-background px-2 text-sm"
                      onChange={(event) => {
                        const skill = skills.find((item) => item.id === event.target.value);
                        if (skill) setText((draft) => draft ? `${draft}

${skill.content}` : skill.content);
                      }}>
                      <option value="">Insert skill…</option>
                      {skills.map((skill) => <option key={skill.id} value={skill.id}>{skill.name}</option>)}
                    </select>
                  )}
                  <Button type="button" variant="outline" size="sm" disabled={running || opening} onClick={attach}>
                    <Paperclip aria-hidden /> Attach document…
                  </Button>
                  {running ? (
                    <>
                      <Button type="button" variant="destructive" size="sm" className="ml-auto" disabled={!active} onClick={stop}>
                        <Square aria-hidden /> Stop
                      </Button>
                      <span className="text-xs text-muted-foreground">Stopping keeps the partial reply; tokens already generated may still be billed.</span>
                    </>
                  ) : (
                    <Button type="submit" size="icon" aria-label="Send" title="Send" className="ml-auto" disabled={opening || !hasKey || (!text.trim() && !attached)}>
                      <ArrowUp aria-hidden />
                    </Button>
                  )}
                </div>
              </form>
            </>
          )}
        </div>
      </div>

      <Dialog.Root open={!!review} onOpenChange={(o) => !o && setReview(null)}>
        {review && (
          <DialogContent
            title={review.reapproveId ? "Approve this file again?" : "Send this document?"}
            description={
              <>
                {review.preview.name} · {kib(review.preview.size)} · SHA-256 {review.preview.sha256.slice(0, 12)}…
                <br />
                It will be sent to the Anthropic API (api.anthropic.com) with your key, now and with each later message in this conversation. If the file changes, Orkivo asks again.
              </>
            }
          >
            <pre aria-label="Document content" tabIndex={0} className="max-h-72 overflow-auto rounded-md border bg-muted p-2 text-xs whitespace-pre-wrap break-words">
              {review.preview.content}
            </pre>
            <div className="flex justify-end gap-2">
              <Dialog.Close render={<Button variant="ghost" />}>Cancel</Dialog.Close>
              <Button onClick={approve}>{review.reapproveId ? "Approve again" : "Approve and attach"}</Button>
            </div>
          </DialogContent>
        )}
      </Dialog.Root>
    </div>
  );
}

function Message({ m, model, onReview, onSelectAgain, onSave, running }: {
  m: ChatMessage;
  model: string;
  onReview: (id: string, path: string) => void;
  onSelectAgain: (id: string) => void;
  onSave: (messageId: string) => void;
  running: boolean;
}) {
  const badge = STATE_LABEL[m.state];
  const streaming = m.state === "STREAMING";
  return (
    <li className={m.role === "user" ? "max-w-[85%] self-end border-l-2 border-brand bg-accent px-4 py-3" : "min-w-0 px-1 py-1"}>
      <p className="mb-1 flex items-center gap-2 text-xs font-semibold text-muted-foreground">
        {m.role === "user" ? "You" : "Claude"}
        {badge && <Badge variant="outline"><badge.icon aria-hidden /> {badge.text}</Badge>}
        {m.servedModel && m.servedModel !== model && <span>· answered by {m.servedModel} (fallback)</span>}
      </p>
      {m.attachments.map((a) => (
        <p key={a.id} className="mb-1 flex flex-wrap items-center gap-2 text-sm">
          <FileText aria-hidden className="size-4" /> {a.name}
          {a.status === "ok" ? (
            <span className="flex items-center gap-1 text-xs text-muted-foreground"><CircleCheck aria-hidden className="size-3 text-success" /> approved</span>
          ) : (
            <>
              <Badge variant="outline"><AlertTriangle aria-hidden /> {a.status === "missing" ? "File missing" : "File changed"}</Badge>
              {a.status === "missing" && (
                <Button variant="outline" size="sm" disabled={running} onClick={() => onSelectAgain(a.id)}>Select the file again</Button>
              )}
              {a.status === "changed" && (
                <Button variant="outline" size="sm" disabled={running} onClick={() => onReview(a.id, a.path)}>Review again</Button>
              )}
            </>
          )}
        </p>
      ))}
      {streaming && !m.text ? (
        <p className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 aria-hidden className="size-4 animate-spin" /> Thinking…</p>
      ) : (
        // Model output is untrusted: rendered as plain text, never as HTML.
        <p className="whitespace-pre-wrap break-words text-sm leading-relaxed">{m.text}</p>
      )}
      {m.error && <p className="mt-1 text-sm text-destructive">{m.state === "FAILED" ? providerHint(m.error) : m.error}</p>}
      {m.role === "assistant" && !streaming && (
        <p className="mt-1 text-xs text-muted-foreground">{replyUsage(m)}</p>
      )}
      {m.role === "assistant" && (m.state === "COMPLETE" || m.state === "CANCELLED") && m.text && (
        <Button variant="ghost" size="sm" className="mt-1" disabled={running} onClick={() => onSave(m.id)}>
          <Download aria-hidden /> Save as Markdown
        </Button>
      )}
    </li>
  );
}

type Usage = { role: string; state: string; inputTokens: number | null; outputTokens: number | null };
const n = (v: number) => v.toLocaleString("en-US");

/** Tokens as reported by the API for one reply; never estimated. */
export function replyUsage(m: Usage): string {
  if (m.inputTokens == null && m.outputTokens == null) return "Tokens: not reported";
  return `Tokens: ${m.inputTokens == null ? "?" : n(m.inputTokens)} in · ${m.outputTokens == null ? "?" : n(m.outputTokens)} out`;
}

/** Totals over this conversation's finished replies, with the source and what is not covered. */
export function usageSummary(messages: Usage[]): string {
  const replies = messages.filter((m) => m.role === "assistant" && m.state !== "STREAMING");
  if (!replies.length) return "";
  const input = replies.reduce((a, m) => a + (m.inputTokens ?? 0), 0);
  const output = replies.reduce((a, m) => a + (m.outputTokens ?? 0), 0);
  const missing = replies.filter((m) => m.inputTokens == null || m.outputTokens == null).length;
  const gap = missing ? `; ${missing} of ${replies.length} replies not reported` : "";
  return `Tokens in this conversation: ${n(input)} in · ${n(output)} out, as reported by the Anthropic API${gap}. Not a bill.`;
}

function DeleteConversation({ c, disabled, onDone }: { c: Conversation; disabled: boolean; onDone: () => void }) {
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const remove = () => api.deleteConversation(c.id).then(() => (setOpen(false), onDone()), (e) => setError(friendlyError(e)));
  return (
    <AlertDialog.Root open={open} onOpenChange={(o) => (setOpen(o), setError(null))}>
      <AlertDialog.Trigger render={<Button variant="ghost" size="sm" disabled={disabled} aria-label={`Delete “${c.title}”`} />}>
        <Trash2 aria-hidden />
      </AlertDialog.Trigger>
      <AlertDialogContent
        title={`Delete “${c.title}”?`}
        description="The conversation is removed from Orkivo on this computer. Your documents and any Markdown files you saved are not touched. Anthropic's own retention is not affected."
      >
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        <div className="flex justify-end gap-2">
          <AlertDialog.Close render={<Button variant="ghost" />}>Cancel</AlertDialog.Close>
          <Button variant="destructive" onClick={remove}>Delete conversation</Button>
        </div>
      </AlertDialogContent>
    </AlertDialog.Root>
  );
}
