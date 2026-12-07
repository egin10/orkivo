import { afterEach, beforeEach, expect, test } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import type { Channel } from "@tauri-apps/api/core";
import { Chat, replyUsage, usageSummary } from "./Chat";
import { Workbench } from "./Workbench";
import type { ChatMessage, Conversation, TurnEvent } from "./ipc";

const ws = { id: "w1", name: "Notes", rootPath: null, category: null, createdAt: "", updatedAt: "" };
const conv: Conversation = {
  id: "c1", workspaceId: "w1", provider: "anthropicApi", model: "claude-opus-5-5", title: "Budget review", createdAt: "", updatedAt: "",
  profile: "summarize",
};
const msg = (over: Partial<ChatMessage>): ChatMessage => ({
  id: "m", conversationId: "c1", seq: 0, role: "user", text: "", state: "COMPLETE", stopReason: null, error: null,
  servedModel: null, inputTokens: null, outputTokens: null, createdAt: "", attachments: [], ...over,
});

let calls: { cmd: string; args: Record<string, unknown> }[];
let finish: ((m: ChatMessage) => void) | null;
let channel: Channel<TurnEvent> | null;
let sendError: unknown;
let workspaceFolder: string | null;
let workspaceGit: boolean;
let attachmentStatus: "changed" | "missing";

beforeEach(() => {
  calls = [];
  finish = null;
  channel = null;
  sendError = null;
  attachmentStatus = "changed";
  workspaceFolder = null;
  workspaceGit = false;
  mockIPC((cmd, args) => {
    calls.push({ cmd, args: args as Record<string, unknown> });
    switch (cmd) {
      case "list_workspaces":
        return [{ ...ws, rootPath: workspaceFolder }];
      case "workspace_has_git":
        return workspaceGit;
      case "list_workspace_files":
        return { entries: [{ name: "brief.txt", kind: "file" }], truncated: false };
      case "list_workspace_changes":
        return [];
      case "has_api_key":
        return true;
      case "list_conversations":
        return [conv];
      case "get_conversation":
        return {
          conversation: conv,
          messages: [
            msg({ id: "u0", text: "Old question", attachments: [
              { id: "a0", messageId: "u0", path: "/d/old.txt", name: "old.txt", sha256: "x", size: 3, approvedAt: "", status: attachmentStatus },
            ] }),
            msg({ id: "r0", seq: 1, role: "assistant", text: "Old answer", servedModel: "claude-opus-4-8" }),
          ],
        };
      case "pick_attachment":
        return "/d/brief.txt";
      case "preview_workspace_attachment":
      case "preview_attachment":
        return { path: "/d/brief.txt", name: "brief.txt", size: 13, sha256: "abc123abc123abc1", content: "Budget is 10." };
      case "send_message":
        if (sendError) throw sendError;
        channel = (args as { onEvent: Channel<TurnEvent> }).onEvent;
        return new Promise<ChatMessage>((resolve) => (finish = resolve));
      case "cancel_turn":
      case "reapprove_attachment":
      case "delete_conversation":
        return null;
      case "create_conversation":
        return { ...conv, id: "c2", title: "New conversation", profile: (args as { profile: string }).profile };
      case "save_markdown":
        return "/home/r/Budget review.md";
    }
  });
});

afterEach(() => {
  cleanup();
  clearMocks();
});

const emit = (e: TurnEvent) => (channel!.onmessage as (e: TurnEvent) => void)(e);

test("history reopens with attachment status, fallback note and a re-approval action", async () => {
  render(<Chat visible />);
  await userEvent.click(screen.getByRole("button", { name: "History" }));
  await userEvent.click(await screen.findByRole("button", { name: "Budget review" }));
  expect(await screen.findByText("Old answer")).toBeVisible();
  expect(screen.queryByRole("dialog", { name: "Chat history" })).toBeNull();
  expect(screen.getByText(/File changed/)).toBeTruthy();
  expect(screen.getByRole("button", { name: "Review again" })).toBeTruthy();
  expect(screen.getByText(/answered by claude-opus-4-8 \(fallback\)/)).toBeTruthy();
});

test("a document is shown with its destination before approval, then streamed and stopped", async () => {
  render(<Chat visible />);
  await userEvent.click(screen.getByRole("button", { name: "History" }));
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
  render(<Chat visible />);
  await userEvent.click(screen.getByRole("button", { name: "History" }));
  await userEvent.click(await screen.findByRole("button", { name: "Budget review" }));
  await userEvent.type(await screen.findByRole("textbox", { name: "Message" }), "Again");
  await userEvent.click(screen.getByRole("button", { name: "Send" }));
  expect((await screen.findByRole("alert")).textContent).toContain("changed or is missing");
  expect(screen.getByRole("button", { name: "Review again" })).toBeTruthy();
});

test("the first message creates a conversation without a preset", async () => {
  render(<Chat visible />);
  await userEvent.type(await screen.findByRole("textbox", { name: "Message" }), "Hello");
  expect(screen.queryByRole("button", { name: "New conversation" })).toBeNull();
  expect(calls.some((call) => call.cmd === "create_conversation")).toBe(false);
  await userEvent.keyboard("{Shift>}{Enter}{/Shift}world");
  expect(screen.getByRole("textbox", { name: "Message" })).toHaveValue("Hello\nworld");
  expect(calls.some((call) => call.cmd === "create_conversation")).toBe(false);
  await userEvent.keyboard("{Enter}");
  await waitFor(() => expect(channel).toBeTruthy());
  expect(calls.find((call) => call.cmd === "create_conversation")?.args)
    .toEqual({ workspaceId: "w1", profile: null });
  expect(calls.find((call) => call.cmd === "send_message")?.args.turn)
    .toMatchObject({ conversationId: "c2", text: "Hello\nworld" });
  expect(screen.queryByRole("combobox", { name: "Agent" })).toBeNull();
  expect(calls.some((call) => call.cmd === "list_profiles")).toBe(false);
});

test("Advanced Chat applies a custom agent and inserts editable skill text", async () => {
  mockIPC((cmd, args) => {
    calls.push({ cmd, args: args as Record<string, unknown> });
    switch (cmd) {
      case "list_workspaces": return [ws];
      case "has_api_key": return true;
      case "list_conversations": return [];
      case "list_library":
        return (args as { kind: string }).kind === "agent"
          ? [{ id: "agent-1", name: "Reviewer", content: "Check claims" }]
          : [{ id: "skill-1", name: "Evidence", content: "List the sources." }];
      case "create_conversation":
        return { ...conv, customAgentName: "Reviewer" };
      case "send_message": return null;
    }
  });
  const user = userEvent.setup();
  render(<Chat visible />);
  await user.selectOptions(await screen.findByRole("combobox", { name: "Agent profile" }), "agent-1");
  await user.selectOptions(screen.getByRole("combobox", { name: "Insert skill" }), "skill-1");
  expect(screen.getByRole("textbox", { name: "Message" })).toHaveValue("List the sources.");
  expect(calls.some((call) => call.cmd === "send_message")).toBe(false);
  await user.click(screen.getByRole("button", { name: "Send" }));
  expect(calls.find((call) => call.cmd === "create_conversation")?.args).toEqual({ workspaceId: "w1", profile: "agent-1" });
  await waitFor(() => expect(calls.find((call) => call.cmd === "send_message")?.args.turn).toMatchObject({ text: "List the sources." }));
});

test("a missing file can be selected again and approved", async () => {
  attachmentStatus = "missing";
  render(<Chat visible />);
  await userEvent.click(screen.getByRole("button", { name: "History" }));
  await userEvent.click(await screen.findByRole("button", { name: "Budget review" }));
  expect(await screen.findByText(/File missing/)).toBeTruthy();
  await userEvent.click(screen.getByRole("button", { name: "Select the file again" }));
  expect((await screen.findByRole("dialog")).textContent).toContain("Budget is 10.");
  await userEvent.click(screen.getByRole("button", { name: "Approve again" }));
  await waitFor(() =>
    expect(calls.find((c) => c.cmd === "reapprove_attachment")?.args).toEqual({ id: "a0", path: "/d/brief.txt", sha256: "abc123abc123abc1" }),
  );
});

test("a reply and the whole conversation can be saved as Markdown", async () => {
  render(<Chat visible />);
  await userEvent.click(screen.getByRole("button", { name: "History" }));
  await userEvent.click(await screen.findByRole("button", { name: "Budget review" }));
  await userEvent.click(await screen.findByRole("button", { name: "Save as Markdown" }));
  expect(calls.find((c) => c.cmd === "save_markdown")!.args).toEqual({ conversationId: "c1", messageId: "r0" });
  expect((await screen.findByRole("status")).textContent).toContain("Saved to /home/r/Budget review.md");
  await userEvent.click(screen.getByRole("button", { name: /Save conversation as Markdown/ }));
  expect(calls.filter((c) => c.cmd === "save_markdown")[1].args).toEqual({ conversationId: "c1", messageId: null });
  expect(screen.getByText(/Anthropic API · .* · history is stored only on this computer/)).toBeTruthy();
});

test("a rejected key keeps the first-run card open with the reason", async () => {
  let key = false;
  mockIPC((cmd) => {
    switch (cmd) {
      case "list_workspaces": return [ws];
      case "list_profiles": case "list_conversations": return [];
      case "has_api_key": return key;
      case "set_api_key": key = true; return null;
      case "check_api_key":
        throw { code: "PROVIDER_ERROR", message: "Anthropic API 401 authentication_error: invalid x-api-key" };
    }
  });
  render(<Chat visible />);
  await userEvent.type(await screen.findByLabelText("Anthropic API key"), "sk-ant-wrong");
  await userEvent.click(screen.getByRole("button", { name: "Save" }));
  expect((await screen.findByRole("alert")).textContent).toMatch(/did not accept the API key/);
  expect(screen.getByLabelText("Anthropic API key")).toBeInTheDocument();
});

test("a working key shows its confirmation until a conversation starts", async () => {
  let key = false;
  mockIPC((cmd) => {
    switch (cmd) {
      case "list_workspaces": return [ws];
      case "list_profiles": case "list_conversations": return [];
      case "has_api_key": return key;
      case "set_api_key": key = true; return null;
      case "check_api_key": return null;
      case "create_conversation": return conv;
    }
  });
  render(<Chat visible />);
  await userEvent.type(await screen.findByLabelText("Anthropic API key"), "sk-ant-good");
  await userEvent.click(screen.getByRole("button", { name: "Save" }));
  expect(await screen.findByText(/The key works/)).toBeInTheDocument();
  await userEvent.type(screen.getByRole("textbox", { name: "Message" }), "Hello");
  await userEvent.click(screen.getByRole("button", { name: "Send" }));
  await waitFor(() => expect(screen.queryByLabelText("Anthropic API key")).toBeNull());
});

test("usage shows reported tokens, marks gaps and is not a bill", () => {
  const done = { role: "assistant", state: "COMPLETE", inputTokens: 1200, outputTokens: 5 };
  const failed = { role: "assistant", state: "FAILED", inputTokens: null, outputTokens: null };
  expect(replyUsage(done)).toBe("Tokens: 1,200 in · 5 out");
  expect(replyUsage(failed)).toBe("Tokens: not reported");
  expect(usageSummary([{ role: "user", state: "COMPLETE", inputTokens: null, outputTokens: null }])).toBe("");
  expect(usageSummary([done, failed, { ...done, state: "STREAMING" }])).toBe(
    "Tokens in this conversation: 1,200 in · 5 out, as reported by the Anthropic API; 1 of 2 replies not reported. Not a bill.",
  );
});

test("a conversation can be deleted from History after confirming; files are not mentioned as deleted", async () => {
  render(<Chat visible />);
  await userEvent.click(screen.getByRole("button", { name: "History" }));
  await userEvent.click(await screen.findByRole("button", { name: "Budget review" }));
  await userEvent.click(screen.getByRole("button", { name: "History" }));
  await userEvent.click(screen.getByRole("button", { name: "Delete “Budget review”" }));
  expect(screen.getByText(/Your documents and any Markdown files you saved are not touched/)).toBeTruthy();
  expect(calls.some((c) => c.cmd === "delete_conversation")).toBe(false);
  await userEvent.click(screen.getByRole("button", { name: "Delete conversation" }));
  expect(calls.find((c) => c.cmd === "delete_conversation")!.args).toEqual({ id: "c1" });
  await waitFor(() => expect(screen.queryByRole("button", { name: "Budget review" })).toBeNull());
  expect(await screen.findByText("No conversations in this workspace yet.")).toBeTruthy();
});

test("chat tabs keep drafts separate and closing a tab does not delete history", async () => {
  const user = userEvent.setup();
  render(<Workbench kind="chat" visible />);
  await user.click(screen.getByRole("button", { name: "History" }));
  await user.click(await screen.findByRole("button", { name: "Budget review" }));
  await user.type(await screen.findByRole("textbox", { name: "Message" }), "Draft one");

  await user.click(screen.getByRole("button", { name: "Add chat tab" }));
  expect(await screen.findByRole("textbox", { name: "Message" })).toHaveValue("");
  await user.type(screen.getByRole("textbox", { name: "Message" }), "Draft two");

  await user.click(screen.getByRole("tab", { name: "Budget review" }));
  expect(screen.getByRole("textbox", { name: "Message" })).toHaveValue("Draft one");
  await user.click(screen.getByRole("tab", { name: "New chat" }));
  expect(screen.getByRole("textbox", { name: "Message" })).toHaveValue("Draft two");
  await user.click(screen.getByRole("button", { name: "Close chat tab" }));
  await user.click(await screen.findByRole("button", { name: "Close tab" }));
  expect(screen.getByRole("textbox", { name: "Message" })).toHaveValue("Draft one");
  expect(calls.some((call) => call.cmd === "delete_conversation")).toBe(false);
});

test("Chat browses workspace files and asks before attaching; Changes requires Git", async () => {
  workspaceFolder = "/d";
  const user = userEvent.setup();
  const { unmount } = render(<Chat visible />);
  await waitFor(() => expect(calls.some((call) => call.cmd === "workspace_has_git")).toBe(true));
  expect(screen.queryByRole("button", { name: "Changes" })).toBeNull();
  unmount();

  workspaceGit = true;
  render(<Chat visible />);
  expect(await screen.findByRole("button", { name: "Changes" })).toBeVisible();
  await user.click(await screen.findByRole("button", { name: "Files" }));
  await user.click(await screen.findByRole("button", { name: "Review brief.txt as attachment" }));

  const confirmation = await screen.findByRole("dialog", { name: "Send this document?" });
  expect(confirmation).toHaveTextContent("api.anthropic.com");
  expect(confirmation).toHaveTextContent("Budget is 10.");
  expect(calls).toContainEqual({
    cmd: "preview_workspace_attachment", args: { workspaceId: "w1", path: "brief.txt" },
  });
  expect(calls.some((call) => call.cmd === "create_conversation" || call.cmd === "send_message")).toBe(false);
  await user.click(screen.getByRole("button", { name: "Approve and attach" }));
  expect(await screen.findByText(/brief\.txt · 13 B · approved/)).toBeVisible();
  expect(calls.some((call) => call.cmd === "create_conversation" || call.cmd === "send_message")).toBe(false);
});
