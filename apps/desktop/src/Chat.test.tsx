import { afterEach, beforeEach, expect, test } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import type { Channel } from "@tauri-apps/api/core";
import { Chat } from "./Chat";
import type { ChatMessage, Conversation, TurnEvent } from "./ipc";

const ws = { id: "w1", name: "Notes", rootPath: null, category: null, createdAt: "", updatedAt: "" };
const conv: Conversation = {
  id: "c1", workspaceId: "w1", provider: "anthropicApi", model: "claude-opus-5-5", title: "Budget review", createdAt: "", updatedAt: "",
};
const msg = (over: Partial<ChatMessage>): ChatMessage => ({
  id: "m", conversationId: "c1", seq: 0, role: "user", text: "", state: "COMPLETE", stopReason: null, error: null,
  servedModel: null, inputTokens: null, outputTokens: null, createdAt: "", attachments: [], ...over,
});

let calls: { cmd: string; args: Record<string, unknown> }[];
let finish: ((m: ChatMessage) => void) | null;
let channel: Channel<TurnEvent> | null;
let sendError: unknown;

beforeEach(() => {
  calls = [];
  finish = null;
  channel = null;
  sendError = null;
  mockIPC((cmd, args) => {
    calls.push({ cmd, args: args as Record<string, unknown> });
    switch (cmd) {
      case "list_workspaces":
        return [ws];
      case "has_api_key":
        return true;
      case "list_conversations":
        return [conv];
      case "get_conversation":
        return {
          conversation: conv,
          messages: [
            msg({ id: "u0", text: "Old question", attachments: [
              { id: "a0", messageId: "u0", path: "/d/old.txt", name: "old.txt", sha256: "x", size: 3, approvedAt: "", status: "changed" },
            ] }),
            msg({ id: "r0", seq: 1, role: "assistant", text: "Old answer", servedModel: "claude-opus-4-8" }),
          ],
        };
      case "pick_attachment":
        return "/d/brief.txt";
      case "preview_attachment":
        return { path: "/d/brief.txt", name: "brief.txt", size: 13, sha256: "abc123abc123abc1", content: "Budget is 10." };
      case "send_message":
        if (sendError) throw sendError;
        channel = (args as { onEvent: Channel<TurnEvent> }).onEvent;
        return new Promise<ChatMessage>((resolve) => (finish = resolve));
      case "cancel_turn":
        return null;
    }
  });
});

afterEach(() => {
  cleanup();
  clearMocks();
});

const emit = (e: TurnEvent) => (channel!.onmessage as (e: TurnEvent) => void)(e);

test("history reopens with attachment status, fallback note and a re-approval action", async () => {
  render(<Chat visible onNavigate={() => {}} />);
  await userEvent.click(screen.getByRole("tab", { name: "History" }));
  await userEvent.click(await screen.findByRole("button", { name: "Budget review" }));
  expect(await screen.findByText("Old answer")).toBeVisible();
  expect(screen.getByRole("tab", { name: "Chat" })).toHaveAttribute("aria-selected", "true");
  expect(screen.getByText(/File changed/)).toBeTruthy();
  expect(screen.getByRole("button", { name: "Review again" })).toBeTruthy();
  expect(screen.getByText(/answered by claude-opus-4-8 \(fallback\)/)).toBeTruthy();
});

test("a document is shown with its destination before approval, then streamed and stopped", async () => {
  render(<Chat visible onNavigate={() => {}} />);
  await userEvent.click(screen.getByRole("tab", { name: "History" }));
  await userEvent.click(await screen.findByRole("button", { name: "Budget review" }));
  await userEvent.click(await screen.findByRole("button", { name: /Attach document/ }));

  const dialog = await screen.findByRole("dialog");
  expect(dialog.textContent).toContain("Budget is 10.");
  expect(dialog.textContent).toContain("api.anthropic.com");
  await userEvent.click(screen.getByRole("button", { name: "Approve and attach" }));
  expect(screen.getByText(/brief\.txt · 13 B · approved/)).toBeTruthy();

  await userEvent.type(screen.getByRole("textbox", { name: "Message" }), "Summarize");
  await userEvent.click(screen.getByRole("button", { name: "Send" }));
  await waitFor(() => expect(channel).toBeTruthy());
  const sent = calls.find((c) => c.cmd === "send_message")!.args.turn;
  expect(sent).toEqual({ conversationId: "c1", text: "Summarize", attachment: { path: "/d/brief.txt", sha256: "abc123abc123abc1" } });

  const asst = msg({ id: "r1", seq: 3, role: "assistant", state: "STREAMING" });
  emit({ kind: "started", user: msg({ id: "u1", seq: 2, text: "Summarize" }), assistant: asst });
  expect(await screen.findByText("Thinking…")).toBeTruthy();
  emit({ kind: "text", text: "Hel" });
  expect(await screen.findByText("Hel")).toBeTruthy();

  await userEvent.click(screen.getByRole("button", { name: "Stop" }));
  expect(calls.some((c) => c.cmd === "cancel_turn" && c.args.conversationId === "c1")).toBe(true);
  const done = { ...asst, text: "Hel", state: "CANCELLED" as const };
  emit({ kind: "done", message: done });
  finish!(done);
  expect(await screen.findByText("Stopped")).toBeTruthy();
  expect(screen.getByRole("button", { name: "Send" })).toBeTruthy();
});

test("a blocked send keeps its reason visible after the history reloads", async () => {
  sendError = { code: "ATTACHMENT_CHANGED", message: "“old.txt” changed or is missing since it was approved" };
  render(<Chat visible onNavigate={() => {}} />);
  await userEvent.click(screen.getByRole("tab", { name: "History" }));
  await userEvent.click(await screen.findByRole("button", { name: "Budget review" }));
  await userEvent.type(await screen.findByRole("textbox", { name: "Message" }), "Again");
  await userEvent.click(screen.getByRole("button", { name: "Send" }));
  expect((await screen.findByRole("alert")).textContent).toContain("changed or is missing");
  expect(screen.getByRole("button", { name: "Review again" })).toBeTruthy();
});
