import { useEffect, useState } from "react";
import { Asterisk, Bot, ChevronDown, ChevronRight, CircleAlert, CircleCheck, Hexagon, CircleHelp, LoaderCircle, MessagesSquare, SquareTerminal, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { LiveSession } from "@/Terminal";

/** Compact "time since", like herdr: <1m, 3m, 2h, 1d. */
export function ago(ms: number): string {
  const m = Math.floor(ms / 60_000);
  if (m < 1) return "<1m";
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  return h < 24 ? `${h}h` : `${Math.floor(h / 24)}d`;
}

/** Provider shown as an icon; the name stays in the tooltip and accessible label. */
export function ProviderIcon({ label }: { label: string }) {
  const l = label.toLowerCase();
  const Icon = l.includes("claude") ? Asterisk : l.includes("codex") ? Hexagon : Bot;
  const color = l.includes("claude") ? "text-[#D97757]" : "text-foreground";
  return <span title={label} className="shrink-0"><Icon aria-hidden className={`size-3.5 ${color}`} /></span>;
}

const TOAST_DURATION_MS = 10_000;

export function Agents({ live, onSession }: {
  live: Record<string, LiveSession>;
  onSession: (key: string) => void;
}) {
  const agents = Object.entries(live);
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(t);
  }, []);
  return (
    <section aria-label="Agents" className="mt-auto flex min-h-0 flex-col gap-1 border-t border-sidebar-border pt-2">
      <h2 className="flex items-center gap-1.5 px-2 font-heading text-sm font-semibold"><Bot aria-hidden className="size-3.5" /> Agents</h2>
      {agents.length === 0 ? (
        <p className="px-2 pb-1 text-xs text-muted-foreground">No active agents</p>
      ) : (
        <div className="min-h-0 space-y-2 overflow-y-auto overscroll-contain pb-1">
          {([["Working", agents.filter(([, a]) => a.activity === "working")], ["Asking", agents.filter(([, a]) => a.activity === "asking")], ["Idle", agents.filter(([, a]) => a.activity === "idle")]] as const)
            .filter(([, list]) => list.length > 0)
            .map(([group, list]) => (
              <div key={group}>
                <h3>
                  <button type="button" aria-expanded={!collapsed[group]}
                    className="flex w-full items-center gap-1 px-2 text-xs font-medium text-muted-foreground hover:text-foreground"
                    onClick={() => setCollapsed((c) => ({ ...c, [group]: !c[group] }))}>
                    {collapsed[group] ? <ChevronRight aria-hidden className="size-3" /> : <ChevronDown aria-hidden className="size-3" />}
                    {group} ({list.length})
                  </button>
                </h3>
                {!collapsed[group] && <ul aria-label={`${group} agents`} className="space-y-1">
          {list.map(([key, agent]) => {
            const working = agent.activity === "working";
            const asking = agent.activity === "asking";
            const status = asking ? "Asking" : ago(Math.max(0, now - agent.lastActive));
            return (
              <li key={key}>
                <Button variant="ghost" className="h-auto w-full justify-start gap-2 px-2 py-1.5 text-left text-[10px]! [&_.text-xs]:text-[10px]!"
                  aria-label={[working ? "Working" : asking ? "Asking" : `Idle, last active ${status} ago`, agent.provider, agent.account, agent.workspace].filter(Boolean).join(" · ")}
                  onClick={() => onSession(key)}>
                  <ProviderIcon label={agent.provider} />
                  <span className="min-w-0 flex-1 truncate">
                    <span className="font-medium">{agent.workspace}</span>
                    {agent.account && <span className="font-normal text-muted-foreground"> – {agent.account}</span>}
                  </span>
                  {working
                    ? <LoaderCircle aria-hidden className="size-3 shrink-0 text-brand motion-safe:animate-spin" />
                    : <span className="shrink-0 text-xs text-muted-foreground">{status}</span>}
                </Button>
              </li>
            );
          })}
                </ul>}
              </div>
            ))}
        </div>
      )}
    </section>
  );
}

export type AgentCompletion = { id: string; key: string; agent: LiveSession; kind: "finished" | "asking" };

export function AgentFinishedToast({ completion, onDismiss, onSession }: {
  completion: AgentCompletion;
  onDismiss: (id: string) => void;
  onSession?: (key: string) => void;
}) {
  const { agent, id, key, kind } = completion;
  const asking = kind === "asking";
  const Icon = asking ? CircleHelp : CircleCheck;
  useEffect(() => {
    const timer = window.setTimeout(() => onDismiss(id), TOAST_DURATION_MS);
    return () => window.clearTimeout(timer);
  }, [id, onDismiss]);
  return (
    // A click anywhere on the toast opens the session; the buttons stay for keyboard users.
    <section aria-label={asking ? "Agent needs input" : "Agent completion"} className={`pointer-events-auto neo-surface bg-card p-3 text-sm text-card-foreground ${onSession ? "cursor-pointer" : ""}`}
      onClick={() => { if (onSession) { onSession(key); onDismiss(id); } }}>
      <div className="flex items-start gap-2">
        <Icon aria-hidden className={`mt-0.5 size-4 shrink-0 ${asking ? "text-brand" : "text-success"}`} />
        <div role="status" className="min-w-0 flex-1">
          <p className="break-words font-semibold">{agent.provider} {asking ? "needs your input" : "finished a turn"}</p>
          <p className="break-words text-xs text-muted-foreground">{[agent.workspace, agent.account].filter(Boolean).join(" · ")}</p>
        </div>
        {onSession && (
          <Button variant="ghost" size="icon-xs" aria-label="Open session" title="Open session" onClick={(e) => {
            e.stopPropagation();
            onSession(key);
            onDismiss(id);
          }}><SquareTerminal aria-hidden /></Button>
        )}
        <Button variant="ghost" size="icon-xs" aria-label="Dismiss agent notification"
          onClick={(e) => { e.stopPropagation(); onDismiss(id); }}><X aria-hidden /></Button>
      </div>
    </section>
  );
}

/** Simple mode's sidebar list: chats that are writing a reply right now. */
export function WorkingChats({ chats, onOpen }: { chats: { id: string; title: string }[]; onOpen: (id: string) => void }) {
  return (
    <section aria-label="Working chats" className="mt-auto flex min-h-0 flex-col gap-1 border-t border-sidebar-border pt-2">
      <h2 className="flex items-center gap-1.5 px-2 font-heading text-sm font-semibold"><MessagesSquare aria-hidden className="size-3.5" /> Working ({chats.length})</h2>
      {chats.length === 0 ? (
        <p className="px-2 pb-1 text-xs text-muted-foreground">No chat is replying</p>
      ) : (
        <ul className="min-h-0 space-y-1 overflow-y-auto overscroll-contain pb-1">
          {chats.map((c) => (
            <li key={c.id}>
              <Button variant="ghost" className="h-auto w-full justify-start gap-2 px-2 py-1.5 text-left text-[10px]!"
                aria-label={`Working · ${c.title}`} onClick={() => onOpen(c.id)}>
                <span className="min-w-0 flex-1 truncate font-medium">{c.title}</span>
                <LoaderCircle aria-hidden className="size-3 shrink-0 text-brand motion-safe:animate-spin" />
              </Button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

export type ErrorNote = { id: string; title: string; message: string };

/** Something went wrong; shown like the other toasts and dismissed after a while. */
export function ErrorToast({ note, onDismiss }: { note: ErrorNote; onDismiss: (id: string) => void }) {
  const { id, title, message } = note;
  useEffect(() => {
    const timer = window.setTimeout(() => onDismiss(id), TOAST_DURATION_MS);
    return () => window.clearTimeout(timer);
  }, [id, onDismiss]);
  return (
    <section aria-label="Error" className="pointer-events-auto neo-surface bg-card p-3 text-sm text-card-foreground">
      <div className="flex items-start gap-2">
        <CircleAlert aria-hidden className="mt-0.5 size-4 shrink-0 text-destructive" />
        <div role="alert" className="min-w-0 flex-1">
          <p className="break-words font-semibold">{title}</p>
          <p className="break-words text-xs text-muted-foreground">{message}</p>
        </div>
        <Button variant="ghost" size="icon-xs" aria-label="Dismiss error" onClick={() => onDismiss(id)}><X aria-hidden /></Button>
      </div>
    </section>
  );
}

export type ChatCompletion = { id: string; chatId: string; title: string; failed: boolean; asking?: boolean };

export function ChatFinishedToast({ completion, onDismiss, onOpen }: {
  completion: ChatCompletion;
  onDismiss: (id: string) => void;
  onOpen: (chatId: string) => void;
}) {
  const { id, chatId, title, failed, asking } = completion;
  useEffect(() => {
    const timer = window.setTimeout(() => onDismiss(id), TOAST_DURATION_MS);
    return () => window.clearTimeout(timer);
  }, [id, onDismiss]);
  return (
    <section aria-label={asking ? "Chat needs your input" : "Chat reply finished"} className="pointer-events-auto cursor-pointer neo-surface bg-card p-3 text-sm text-card-foreground"
      onClick={() => { onOpen(chatId); onDismiss(id); }}>
      <div className="flex items-start gap-2">
        {asking
          ? <CircleHelp aria-hidden className="mt-0.5 size-4 shrink-0 text-brand" />
          : <CircleCheck aria-hidden className={`mt-0.5 size-4 shrink-0 ${failed ? "text-destructive" : "text-success"}`} />}
        <div role="status" className="min-w-0 flex-1">
          <p className="break-words font-semibold">{asking ? "Chat needs your approval" : failed ? "Chat reply failed" : "Chat reply is ready"}</p>
          <p className="break-words text-xs text-muted-foreground">{title}</p>
        </div>
        <Button variant="ghost" size="icon-xs" aria-label="Open chat" title="Open chat" onClick={(e) => { e.stopPropagation(); onOpen(chatId); onDismiss(id); }}><MessagesSquare aria-hidden /></Button>
        <Button variant="ghost" size="icon-xs" aria-label="Dismiss chat notification" onClick={(e) => { e.stopPropagation(); onDismiss(id); }}><X aria-hidden /></Button>
      </div>
    </section>
  );
}
