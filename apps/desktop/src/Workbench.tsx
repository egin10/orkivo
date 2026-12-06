import { useEffect, useRef, useState } from "react";
import { Tabs } from "@base-ui/react/tabs";
import { Plus, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ProviderIcon } from "@/Agents";
import { Chat } from "@/Chat";
import { api } from "@/ipc";
import { SessionTerminal, type LiveSession, type SessionRequest } from "@/Terminal";

type Pane = { key: string; restoreId?: string; request?: SessionRequest };
/** Terminal tabs saved for the page's lifetime (sessionStorage survives a webview reload). */
const TABS_KEY = "orkivo.terminalTabs";
type SavedTabs = { selected: string; tabs: { key: string; agentId?: string }[] };
function readTabs(): SavedTabs | null {
  try {
    return JSON.parse(sessionStorage.getItem(TABS_KEY) ?? "null") as SavedTabs | null;
  } catch {
    return null;
  }
}
type Status = { label: string; busy: boolean; conversationId?: string; workspaceId?: string };

export function Workbench({ kind, visible, request, focusKey, onNavigate, onLive }: {
  kind: "terminal" | "chat";
  visible: boolean;
  request?: SessionRequest | null;
  focusKey?: { key: string } | null;
  onNavigate?: (page: "Accounts" | "Workspaces") => void;
  onLive?: (sessions: Record<string, LiveSession>) => void;
}) {
  const [slots, setSlots] = useState<Pane[]>([{ key: "first" }]);
  const [selected, setSelected] = useState("first");
  const [restored, setRestored] = useState(kind === "chat");
  const [status, setStatus] = useState<Record<string, Status>>({});
  const [live, setLive] = useState<Record<string, LiveSession>>({});
  const counter = useRef(0);
  const label = kind === "chat" ? "Chat" : "Terminal";
  const tab = slots.find((slot) => slot.key === selected);
  const paneBusy = (key?: string) => !!key && (!!status[key]?.busy || !!live[key]);

  useEffect(() => {
    if (kind !== "terminal" || restored) return;
    let current = true;
    api.listSessions().then((records) => {
      if (!current) return;
      const active = records.filter((record) => ["STARTING", "RUNNING", "STOPPING"].includes(record.state));
      const saved = readTabs();
      if (saved?.tabs.length) {
        const activeIds = new Set(active.map((record) => record.id));
        const next: Pane[] = saved.tabs.map((tab) => ({
          key: tab.key, restoreId: tab.agentId && activeIds.has(tab.agentId) ? tab.agentId : undefined,
        }));
        for (const record of active) {
          if (!next.some((slot) => slot.restoreId === record.id)) next.push({ key: record.id, restoreId: record.id });
        }
        counter.current = Math.max(0, ...next.map((slot) => Number(/^tab-(\d+)$/.exec(slot.key)?.[1] ?? 0)));
        setSlots(next);
        setSelected(next.some((slot) => slot.key === saved.selected) ? saved.selected : next[0].key);
      } else if (active.length) {
        setSlots(active.map((record, index) => ({ key: index === 0 ? "first" : record.id, restoreId: record.id })));
      }
      setRestored(true);
    }, () => { if (current) setRestored(true); });
    return () => { current = false; };
  }, [kind, restored]);

  useEffect(() => { onLive?.(live); }, [live, onLive]);
  useEffect(() => {
    if (kind !== "terminal" || !restored) return;
    const tabs = slots.map((slot) => ({ key: slot.key, agentId: live[slot.key]?.id ?? slot.restoreId }));
    sessionStorage.setItem(TABS_KEY, JSON.stringify({ selected, tabs } satisfies SavedTabs));
  }, [kind, restored, slots, live, selected]);

  const [seenRequest, setSeenRequest] = useState<SessionRequest | null>(null);
  if (restored && request && seenRequest !== request) {
    setSeenRequest(request);
    const idle = slots.find((slot) => !slot.restoreId && !paneBusy(slot.key));
    if (idle) {
      setSlots(slots.map((slot) => slot.key === idle.key ? { ...slot, request } : slot));
      setSelected(idle.key);
    } else {
      let key = `workspace-${request.n}`;
      // Restored tabs may already use this key (the request counter restarts after a reload).
      while (slots.some((slot) => slot.key === key)) key += "+";
      setSlots([...slots, { key, request }]);
      setSelected(key);
    }
  }
  const [seenFocusKey, setSeenFocusKey] = useState(focusKey);
  if (focusKey !== seenFocusKey) {
    setSeenFocusKey(focusKey);
    const owner = slots.find((slot) => slot.key === focusKey?.key);
    if (focusKey && owner) setSelected(owner.key);
  }

  const add = () => {
    const key = `tab-${++counter.current}`;
    setSlots([...slots, { key }]);
    setSelected(key);
  };

  const close = () => {
    if (!tab || slots.length < 2 || paneBusy(tab.key)) return;
    const index = slots.indexOf(tab);
    const remaining = slots.filter((slot) => slot !== tab);
    setSlots(remaining);
    setSelected(remaining[Math.max(0, index - 1)].key);
    setStatus((all) => {
      const remainingStatus = { ...all };
      delete remainingStatus[tab.key];
      return remainingStatus;
    });
  };

  const report = (key: string, next: Status) => setStatus((all) => {
    const old = all[key];
    if (old?.label === next.label && old.busy === next.busy &&
        old.conversationId === next.conversationId && old.workspaceId === next.workspaceId) return all;
    return { ...all, [key]: next };
  });

  const renderPane = (pane: Pane, shown: boolean) => (
    <SessionTerminal
      visible={shown}
      request={pane.request}
      restoreId={pane.restoreId}
      tabKey={pane.key}
      focusRequest={focusKey?.key === pane.key ? focusKey : null}
      onNavigate={onNavigate}
      onTabStatus={(next) => report(pane.key, next)}
      onLive={(next) => setLive((all) => {
        const old = all[pane.key];
        if (next && old?.id === next.id && old.provider === next.provider && old.account === next.account &&
          old.workspace === next.workspace && old.workspaceId === next.workspaceId &&
          old.activity === next.activity && old.completions === next.completions) return all;
        if (next) return { ...all, [pane.key]: next };
        if (!old) return all;
        const remaining = { ...all };
        delete remaining[pane.key];
        return remaining;
      })}
    />
  );

  return (
    <div hidden={!visible} className="min-h-0 flex-1">
      <Tabs.Root value={selected} onValueChange={(value) => setSelected(String(value))} className="flex h-full min-h-0 flex-col gap-3">
        <div className="flex shrink-0 items-center gap-2 border-b-2 border-border pb-1">
          <Tabs.List aria-label={`${label} tabs`} className="flex min-w-0 gap-2 overflow-x-auto p-1">
            {slots.map((slot) => {
              const running = live[slot.key];
              return <Tabs.Tab key={slot.key} value={slot.key} aria-label={running ? `${running.provider} · ${running.workspace}` : undefined} className="flex max-w-52 shrink-0 items-center gap-2 px-3 py-1.5 font-mono text-sm data-active:bg-accent">
                {running && <span aria-hidden className="size-2 shrink-0 bg-success" />}
                {running && <ProviderIcon label={running.provider} />}
                <span className="truncate">
                  {running ? running.workspace : status[slot.key]?.label || `New ${kind}`}
                </span>
              </Tabs.Tab>;
            })}
          </Tabs.List>
          <Button variant="outline" size="icon" aria-label={`Add ${kind} tab`} disabled={!restored} onClick={add}><Plus aria-hidden /></Button>
          {slots.length > 1 && (
            <Button variant="ghost" size="icon" aria-label={`Close ${kind} tab`} disabled={paneBusy(selected)} onClick={close}><X aria-hidden /></Button>
          )}
        </div>
        {restored && slots.map((slot) => {
          const shown = visible && slot.key === selected;
          return (
            <Tabs.Panel key={slot.key} value={slot.key} keepMounted className="min-h-0 flex-1 data-hidden:hidden">
              {kind === "chat" ? <Chat
                visible={shown}
                onTabStatus={(next) => report(slot.key, next)}
                onOpenExisting={(id) => {
                  const open = slots.find((other) => other.key !== slot.key && status[other.key]?.conversationId === id);
                  if (!open) return false;
                  setSelected(open.key);
                  return true;
                }}
              /> : renderPane(slot, shown)}
            </Tabs.Panel>
          );
        })}
      </Tabs.Root>
    </div>
  );
}
