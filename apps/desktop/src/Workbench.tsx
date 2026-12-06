import { useEffect, useRef, useState } from "react";
import { Tabs } from "@base-ui/react/tabs";
import { Columns2, Plus, Rows2, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Chat } from "@/Chat";
import { api } from "@/ipc";
import { SessionTerminal, type LiveSession, type SessionRequest } from "@/Terminal";

type SplitDirection = "right" | "down";
type Pane = { key: string; restoreId?: string; request?: SessionRequest };
type Slot = Pane & { split?: Pane & { direction: SplitDirection } };
type Status = { label: string; busy: boolean; conversationId?: string; workspaceId?: string };

export function Workbench({ kind, visible, simple, request, focusKey, onNavigate, onLive }: {
  kind: "terminal" | "chat";
  visible: boolean;
  simple?: boolean;
  request?: SessionRequest | null;
  focusKey?: { key: string } | null;
  onNavigate?: (page: "Overview" | "Workspaces") => void;
  onLive?: (sessions: Record<string, LiveSession>) => void;
}) {
  const [slots, setSlots] = useState<Slot[]>([{ key: "first" }]);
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
      if (active.length) {
        setSlots(active.map((record, index) => ({ key: index === 0 ? "first" : record.id, restoreId: record.id })));
      }
      setRestored(true);
    }, () => { if (current) setRestored(true); });
    return () => { current = false; };
  }, [kind, restored]);

  useEffect(() => { onLive?.(live); }, [live, onLive]);

  const [seenRequest, setSeenRequest] = useState<SessionRequest | null>(null);
  if (restored && request && seenRequest !== request) {
    setSeenRequest(request);
    const idle = slots.find((slot) => !slot.restoreId && !paneBusy(slot.key) && !paneBusy(slot.split?.key));
    if (idle) {
      setSlots(slots.map((slot) => slot.key === idle.key ? { ...slot, request } : slot));
      setSelected(idle.key);
    } else {
      const key = `workspace-${request.n}`;
      setSlots([...slots, { key, request }]);
      setSelected(key);
    }
  }
  const [seenFocusKey, setSeenFocusKey] = useState(focusKey);
  if (focusKey !== seenFocusKey) {
    setSeenFocusKey(focusKey);
    const owner = slots.find((slot) => slot.key === focusKey?.key || slot.split?.key === focusKey?.key);
    if (focusKey && owner) setSelected(owner.key);
  }

  const add = () => {
    const key = `tab-${++counter.current}`;
    setSlots([...slots, { key }]);
    setSelected(key);
  };

  const close = () => {
    if (!tab || slots.length < 2 || paneBusy(tab.key) || paneBusy(tab.split?.key)) return;
    const index = slots.indexOf(tab);
    const remaining = slots.filter((slot) => slot !== tab);
    setSlots(remaining);
    setSelected(remaining[Math.max(0, index - 1)].key);
    setStatus((all) => {
      const remainingStatus = { ...all };
      delete remainingStatus[tab.key];
      if (tab.split) delete remainingStatus[tab.split.key];
      return remainingStatus;
    });
  };

  const split = (direction: SplitDirection) => {
    if (!tab) return;
    const serial = ++counter.current;
    const workspaceId = status[tab.key]?.workspaceId;
    const pane = tab.split
      ? { ...tab.split, direction }
      : {
          key: `split-${serial}`,
          direction,
          request: workspaceId ? { workspaceId, n: serial } : undefined,
        };
    setSlots((all) => all.map((slot) => slot.key === tab.key ? { ...slot, split: pane } : slot));
  };

  const closeSplit = () => {
    const key = tab?.split?.key;
    if (!key || paneBusy(key)) return;
    setSlots((all) => all.map((slot) => slot.key === tab.key ? { ...slot, split: undefined } : slot));
    setStatus((all) => {
      const remaining = { ...all };
      delete remaining[key];
      return remaining;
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
      focusRequest={focusKey?.key === pane.key ? focusKey : null}
      onNavigate={onNavigate}
      onTabStatus={(next) => report(pane.key, next)}
      onLive={(next) => setLive((all) => {
        const old = all[pane.key];
        if (next && old?.provider === next.provider && old.workspaceId === next.workspaceId) return all;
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
        <div className="flex items-center gap-2 border-b-2 border-border pb-1">
          <Tabs.List aria-label={`${label} tabs`} className="flex min-w-0 gap-2 overflow-x-auto p-1">
            {slots.map((slot) => {
              const running = live[slot.key] ?? (slot.split && live[slot.split.key]);
              return <Tabs.Tab key={slot.key} value={slot.key} className="flex max-w-52 shrink-0 items-center gap-2 px-3 py-1.5 font-mono text-sm data-active:bg-accent">
                {running && <span aria-hidden className="size-2 shrink-0 bg-success" />}
                <span className="truncate">
                  {running ? `${running.provider} · ${running.workspace}` : status[slot.key]?.label || `New ${kind}`}
                </span>
              </Tabs.Tab>;
            })}
          </Tabs.List>
          <Button variant="outline" size="icon" aria-label={`Add ${kind} tab`} disabled={!restored} onClick={add}><Plus aria-hidden /></Button>
          {kind === "terminal" && (
            <div className="ml-auto flex shrink-0 items-center gap-1">
              <Button variant="ghost" size="icon" aria-label="Split terminal right" title="Split terminal right"
                aria-pressed={tab?.split?.direction === "right"} disabled={!restored || !tab}
                onClick={() => split("right")}><Columns2 aria-hidden /></Button>
              <Button variant="ghost" size="icon" aria-label="Split terminal down" title="Split terminal down"
                aria-pressed={tab?.split?.direction === "down"} disabled={!restored || !tab}
                onClick={() => split("down")}><Rows2 aria-hidden /></Button>
              {tab?.split && <Button variant="ghost" size="icon" aria-label="Close split pane"
                title={paneBusy(tab.split.key) ? "Stop the split terminal before closing its pane" : "Close split pane"}
                disabled={paneBusy(tab.split.key)} onClick={closeSplit}><X aria-hidden /></Button>}
            </div>
          )}
          {slots.length > 1 && (
            <Button variant="ghost" size="icon" aria-label={`Close ${kind} tab`} disabled={paneBusy(selected) || paneBusy(tab?.split?.key)} onClick={close}><X aria-hidden /></Button>
          )}
        </div>
        {restored && slots.map((slot) => {
          const shown = visible && slot.key === selected;
          return (
            <Tabs.Panel key={slot.key} value={slot.key} keepMounted className="min-h-0 flex-1 data-hidden:hidden">
              {kind === "chat" ? <Chat
                visible={shown}
                simple={simple}
                onTabStatus={(next) => report(slot.key, next)}
                onOpenExisting={(id) => {
                  const open = slots.find((other) => other.key !== slot.key && status[other.key]?.conversationId === id);
                  if (!open) return false;
                  setSelected(open.key);
                  return true;
                }}
              /> : (
                <div className={slot.split
                  ? `grid h-full min-h-0 gap-2 ${slot.split.direction === "right" ? "grid-cols-2" : "grid-cols-1 grid-rows-2"}`
                  : "h-full min-h-0"}>
                  <div className={slot.split ? "min-h-0 min-w-0 overflow-auto" : "h-full min-h-0 min-w-0 overflow-auto"} role="region" aria-label="Primary terminal pane">
                    {renderPane(slot, shown)}
                  </div>
                  {slot.split && (
                    <div key={slot.split.key} className={`min-h-0 min-w-0 overflow-auto border-sidebar-border ${slot.split.direction === "right" ? "border-l-2 pl-2" : "border-t-2 pt-2"}`}
                      role="region" aria-label="Split terminal pane">
                      {renderPane(slot.split, shown)}
                    </div>
                  )}
                </div>
              )}
            </Tabs.Panel>
          );
        })}
      </Tabs.Root>
    </div>
  );
}
