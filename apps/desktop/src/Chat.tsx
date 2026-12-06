import { useEffect, useRef, useState, type FormEvent } from "react";
import { AlertTriangle, Ban, CircleCheck, FileText, Loader2, Paperclip, Plus, Square, X } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import {
  api,
  errorMessage,
  type AttachmentPreview,
  type ChatMessage,
  type Conversation,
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
export function Chat({ visible, onNavigate }: { visible: boolean; onNavigate: (s: "Overview") => void }) {
  const [workspaces, setWorkspaces] = useState<Workspace[]>([]);
  const [workspaceId, setWorkspaceId] = useState("");
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [active, setActive] = useState<Conversation | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [text, setText] = useState("");
  const [attached, setAttached] = useState<AttachmentPreview | null>(null);
  const [review, setReview] = useState<Review | null>(null);
  const [running, setRunning] = useState(false);
  const [hasKey, setHasKey] = useState<boolean | null>(null);
  const [error, setError] = useState<string | null>(null);
  const bottom = useRef<HTMLDivElement>(null);

  // Refresh workspaces and key status whenever the page is shown.
  useEffect(() => {
    if (!visible) return;
    api.listWorkspaces().then((w) => {
      setWorkspaces(w);
      setWorkspaceId((id) => (w.some((x) => x.id === id) ? id : (w[0]?.id ?? "")));
    }, (e) => setError(errorMessage(e)));
    api.hasApiKey().then(setHasKey, (e) => (setHasKey(false), setError(errorMessage(e))));
  }, [visible]);

  useEffect(() => {
    if (!workspaceId) return;
    api.listConversations(workspaceId).then(setConversations, (e) => setError(errorMessage(e)));
  }, [workspaceId]);

  useEffect(() => bottom.current?.scrollIntoView?.({ block: "end" }), [messages]);

  const open = (c: Conversation) =>
    api.getConversation(c.id).then((d) => {
      setActive(d.conversation);
      setMessages(d.messages);
      setError(null);
    }, (e) => setError(errorMessage(e)));

  const create = () =>
    api.createConversation(workspaceId).then((c) => {
      setConversations((all) => [c, ...all]);
      setActive(c);
      setMessages([]);
    }, (e) => setError(errorMessage(e)));

  const attach = async () => {
    setError(null);
    try {
      const path = await api.pickAttachment();
      if (path) setReview({ preview: await api.previewAttachment(path), reapproveId: null });
    } catch (e) {
      setError(errorMessage(e));
    }
  };

  const reviewAgain = (id: string, path: string) =>
    api.previewAttachment(path).then((preview) => setReview({ preview, reapproveId: id }), (e) => setError(errorMessage(e)));

  const approve = async () => {
    if (!review || !active) return;
    if (review.reapproveId) {
      try {
        await api.reapproveAttachment(review.reapproveId, review.preview.sha256);
        await open(active);
      } catch (e) {
        setError(errorMessage(e));
      }
    } else {
      setAttached(review.preview);
    }
    setReview(null);
  };

  const send = async (e?: FormEvent) => {
    e?.preventDefault();
    if (!active || running || (!text.trim() && !attached)) return;
    setError(null);
    setRunning(true);
    try {
      await api.sendMessage(
        active.id,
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
      api.listConversations(active.workspaceId).then(setConversations, () => {});
    } catch (err) {
      // A blocked send (e.g. a changed file) stored nothing; reload to show attachment status,
      // then show why (reloading clears the previous error).
      await open(active);
      setError(errorMessage(err));
    } finally {
      setRunning(false);
    }
  };

  const stop = () => active && api.cancelTurn(active.id).catch((e) => setError(errorMessage(e)));

  // State lives in this always-mounted component; the DOM is kept only while shown or streaming.
  if (!visible && !running) return null;
  return (
    <div hidden={!visible} className="min-h-0 flex-1">
      <div className="flex h-full min-h-0 gap-4">
        <aside aria-label="Conversations" className="flex w-60 shrink-0 flex-col gap-2">
          <label className="flex flex-col gap-1 text-sm">
            Workspace
            <select
              className="h-9 rounded-md border border-input bg-background px-2 text-sm focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:outline-none"
              value={workspaceId}
              disabled={running}
              onChange={(e) => (setWorkspaceId(e.target.value), setActive(null), setMessages([]))}
            >
              {workspaces.length === 0 && <option value="">No workspaces yet</option>}
              {workspaces.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
            </select>
          </label>
          <Button variant="outline" size="sm" disabled={!workspaceId || running} onClick={create}>
            <Plus aria-hidden /> New conversation
          </Button>
          <ul className="flex min-h-0 flex-col gap-1 overflow-auto">
            {conversations.map((c) => (
              <li key={c.id}>
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={running}
                  aria-current={c.id === active?.id ? "true" : undefined}
                  className="w-full justify-start truncate aria-[current=true]:bg-accent aria-[current=true]:font-semibold"
                  onClick={() => open(c)}
                >
                  {c.title}
                </Button>
              </li>
            ))}
          </ul>
        </aside>

        <section aria-label="Conversation" className="flex min-w-0 flex-1 flex-col gap-3">
          {hasKey === false && (
            <p className="rounded-md border border-warning/60 p-3 text-sm">
              Add your Anthropic API key first.{" "}
              <Button variant="link" className="h-auto p-0" onClick={() => onNavigate("Overview")}>Open Overview</Button>
            </p>
          )}
          {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
          {!active ? (
            <p className="text-muted-foreground">Choose a conversation or start a new one. Replies come from the Anthropic API using your own key.</p>
          ) : (
            <>
              <p className="text-xs text-muted-foreground">Anthropic API · {active.model} · history is stored only on this computer</p>
              <ol aria-live="polite" className="flex min-h-0 flex-1 flex-col gap-3 overflow-auto">
                {messages.map((m) => <Message key={m.id} m={m} model={active.model} onReview={reviewAgain} running={running} />)}
                <div ref={bottom} />
              </ol>
              <form onSubmit={send} className="flex flex-col gap-2 border-t-2 border-border pt-3">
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
                  disabled={running}
                  onChange={(e) => setText(e.target.value)}
                  onKeyDown={(e) => e.key === "Enter" && (e.ctrlKey || e.metaKey) && send()}
                  placeholder="Ask about your document… (Ctrl+Enter to send)"
                  className="resize-y rounded-md border border-input bg-background p-2 text-sm focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:outline-none"
                />
                <div className="flex items-center gap-2">
                  <Button type="button" variant="outline" size="sm" disabled={running} onClick={attach}>
                    <Paperclip aria-hidden /> Attach document…
                  </Button>
                  {running ? (
                    <>
                      <Button type="button" variant="destructive" size="sm" className="ml-auto" onClick={stop}>
                        <Square aria-hidden /> Stop
                      </Button>
                      <span className="text-xs text-muted-foreground">Stopping keeps the partial reply; tokens already generated may still be billed.</span>
                    </>
                  ) : (
                    <Button type="submit" size="sm" className="ml-auto" disabled={!hasKey || (!text.trim() && !attached)}>Send</Button>
                  )}
                </div>
              </form>
            </>
          )}
        </section>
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

function Message({ m, model, onReview, running }: {
  m: ChatMessage;
  model: string;
  onReview: (id: string, path: string) => void;
  running: boolean;
}) {
  const badge = STATE_LABEL[m.state];
  const streaming = m.state === "STREAMING";
  return (
    <li className={m.role === "user" ? "self-end max-w-[85%] rounded-lg bg-accent p-3" : "max-w-[85%] p-1"}>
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
              {a.status === "missing" && <span className="text-xs text-muted-foreground">Start a new conversation to continue.</span>}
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
        <p className="text-sm whitespace-pre-wrap break-words">{m.text}</p>
      )}
      {m.error && <p className="mt-1 text-sm text-destructive">{m.error}</p>}
    </li>
  );
}
