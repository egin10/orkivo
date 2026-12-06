import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import App from "./App";
import type { ConnectionProfile, SessionRecord, Workspace } from "./ipc";

// xterm needs a real browser; a fake records what the UI writes to the terminal.
const written: string[] = [];
vi.mock("@xterm/xterm", () => ({
  Terminal: class {
    rows = 24;
    cols = 80;
    loadAddon() {}
    open() {}
    write(d: string | Uint8Array, cb?: () => void) {
      written.push(typeof d === "string" ? d : new TextDecoder().decode(d));
      cb?.();
    }
    reset() {}
    focus() {}
    dispose() {}
    onData = () => ({ dispose() {} });
    onResize = () => ({ dispose() {} });
  },
}));
vi.mock("@xterm/addon-fit", () => ({ FitAddon: class { fit() {} } }));

let workspaces: Workspace[];
let profiles: ConnectionProfile[];
const caps = { ptyLaunch: "supported", structuredChat: "unknown", resume: "unknown", usage: "unknown", multipleProfiles: "unknown" };
let calls: { cmd: string; args: unknown }[];
let sessions: SessionRecord[];
let startError: unknown;
const profile = { id: "p1", providerKind: "claudeCode", label: "Claude Code", executablePath: "/real/claude", createdAt: "", updatedAt: "" } as ConnectionProfile;
const folderWs = { id: "w1", name: "Repo", rootPath: "/src/repo", category: null, createdAt: "", updatedAt: "" };
const rec = (id: string, state: SessionRecord["state"], exitCode: number | null = null): SessionRecord => ({
  id, workspaceId: "w1", connectionProfileId: "p1", state, startedAt: "2026-12-06T10:00:00.000Z", endedAt: null, exitCode,
});

beforeEach(() => {
  workspaces = [];
  profiles = [];
  calls = [];
  sessions = [];
  startError = null;
  written.length = 0;
  // Existing tests cover Advanced Mode; Simple Mode (the first-run default) has its own test.
  localStorage.setItem("mode", "advanced");
  mockIPC((cmd, args) => {
    calls.push({ cmd, args });
    switch (cmd) {
      case "list_providers":
        return [
          { kind: "claudeCode", detection: { status: "found", path: "/bin/claude", version: "1.0.0" }, capabilities: caps },
          { kind: "codex", detection: { status: "missing" }, capabilities: caps },
        ];
      case "list_connection_profiles":
        return profiles;
      case "shared_sessions":
        return [];
      case "confirm_executable":
        profiles = [profile];
        return profile;
      case "list_workspace_files":
        return {
          entries: (args as { path: string }).path
            ? [{ name: "note.md", kind: "file" }]
            : [{ name: "docs", kind: "directory" }],
          truncated: false,
        };
      case "list_workspace_changes":
        return [{ path: "docs/note.md", status: " M" }];
      case "workspace_change_diff":
        return "-old\n+new";
      case "list_sessions":
        return sessions;
      case "attach_session": {
        const buf = new Uint8Array(8 + 5);
        new DataView(buf.buffer).setBigUint64(0, 100n, true);
        buf.set(new TextEncoder().encode("hello"), 8);
        return buf.buffer;
      }
      case "start_session":
        if (startError) throw startError;
        return rec("s9", "RUNNING");
      case "rename_workspace": {
        const { id, name } = args as { id: string; name: string };
        workspaces = workspaces.map((w) => (w.id === id ? { ...w, name } : w));
        return null;
      }
      case "delete_workspace":
        workspaces = workspaces.filter((w) => w.id !== (args as { id: string }).id);
        return null;
      case "list_workspaces":
        return workspaces;
      case "create_workspace": {
        const { input } = args as { input: { name: string; rootPath: string | null } };
        if (input.rootPath !== null && !input.rootPath.startsWith("/")) throw { code: "INVALID_INPUT", message: "root path must be absolute" };
        workspaces.push({ id: String(workspaces.length + 1), name: input.name, rootPath: input.rootPath, category: null, createdAt: "", updatedAt: "" });
        return workspaces.at(-1);
      }
      case "has_api_key":
        return calls.some((c) => c.cmd === "set_api_key");
      case "set_api_key":
      case "check_api_key":
        return null;
      case "list_profiles":
        return [];
      case "list_conversations":
        return [];
    }
  });
});
afterEach(() => {
  cleanup();
  clearMocks();
  localStorage.clear();
});

test("first run opens Simple Mode: Chat, no terminal or folder wording, switchable", async () => {
  localStorage.removeItem("mode");
  const user = userEvent.setup();
  render(<App />);
  const nav = screen.getByRole("navigation", { name: "Main" });
  const items = [...nav.querySelectorAll("button")].map((b) => b.textContent?.trim());
  expect(items).toEqual(["Chat", "Workspaces", "", "", ""]);
  expect(screen.getByRole("button", { name: "Chat" })).toHaveAttribute("aria-current", "page");
  expect(await screen.findByText(/console\.anthropic\.com/)).toBeInTheDocument();
  expect(document.body.textContent?.match(/.{30}\b(terminal|CLI|Git|PATH)\b.{30}/i)?.[0]).toBeUndefined();

  await user.click(screen.getByRole("button", { name: "Workspaces" }));
  expect(screen.queryByLabelText("Folder path")).toBeNull();
  expect(document.body.textContent?.match(/.{30}\b(terminal|folder|sandbox)\b.{30}/i)?.[0]).toBeUndefined();

  const settings = screen.getByRole("button", { name: "Settings" });
  const advanced = screen.getByRole("button", { name: "Switch to Advanced Mode" });
  expect(settings.parentElement).toBe(advanced.parentElement);
  advanced.focus();
  await user.keyboard(" ");
  expect(screen.getByRole("button", { name: "Switch to Simple Mode" })).toHaveFocus();
  expect(screen.getByRole("button", { name: "Workspaces" })).toHaveAttribute("aria-current", "page");
  expect(localStorage.getItem("mode")).toBe("advanced");
  await user.click(screen.getByRole("button", { name: "Sessions" }));
  await user.click(screen.getByRole("button", { name: "Switch to Simple Mode" }));
  expect(screen.getByRole("button", { name: "Chat" })).toHaveAttribute("aria-current", "page");
  expect(screen.queryByRole("button", { name: "Sessions" })).toBeNull();

  const theme = screen.getByRole("button", { name: "Switch to light mode" });
  expect(settings.parentElement).toBe(theme.parentElement);
  expect(theme.textContent?.trim()).toBe("");
  await user.click(theme);
  expect(screen.getByRole("button", { name: "Switch to dark mode" })).toBeInTheDocument();
});

test("saving a key checks it without inference and reports the result in plain language", async () => {
  render(<App />);
  await userEvent.type(await screen.findByLabelText("Anthropic API key"), "sk-ant-test");
  await userEvent.click(screen.getByRole("button", { name: "Save" }));
  expect(await screen.findByText(/The key works/)).toBeInTheDocument();
  expect(calls.map((c) => c.cmd)).toContain("check_api_key");
  expect(calls.map((c) => c.cmd)).not.toContain("send_message");
});

test("API key is write-only: saved to the credential store, cleared from the form, never shown", async () => {
  render(<App />);
  const field = await screen.findByLabelText("Anthropic API key");
  expect(field).toHaveAttribute("type", "password");
  await userEvent.type(field, "sk-ant-test");
  await userEvent.click(screen.getByRole("button", { name: "Save" }));
  expect(await screen.findByText("Key saved")).toBeInTheDocument();
  expect(calls.find((c) => c.cmd === "set_api_key")?.args).toEqual({ key: "sk-ant-test" });
  expect(field).toHaveValue("");
  expect(document.body.textContent).not.toContain("sk-ant-test");
});

test("overview shows found and missing providers without fake data", async () => {
  render(<App />);
  expect(await screen.findByText("Installed")).toBeInTheDocument();
  expect(screen.getByText("Not found")).toBeInTheDocument();
  expect(screen.getByText(/1\.0\.0 · \/bin\/claude/)).toBeInTheDocument();
});

test("confirming an executable shows the confirmed path and capabilities", async () => {
  const user = userEvent.setup();
  render(<App />);
  expect(await screen.findAllByText(/Terminal launch: supported. Other capabilities unknown: 4/)).toHaveLength(2);
  await user.click(screen.getByRole("button", { name: "Confirm executable" }));
  expect(await screen.findByText("Confirmed executable: /real/claude")).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Re-confirm executable" })).toBeInTheDocument();
  expect(calls.find((c) => c.cmd === "confirm_executable")?.args).toEqual({ kind: "claudeCode" });
});

test("workspace without a folder is allowed", async () => {
  const user = userEvent.setup();
  render(<App />);
  await user.click(screen.getByRole("button", { name: "Workspaces" }));
  await user.type(screen.getByLabelText("Workspace name"), "Notes");
  await user.click(screen.getByRole("button", { name: "Create" }));
  expect(await screen.findByText("No folder")).toBeInTheDocument();
  expect(calls.find((c) => c.cmd === "create_workspace")?.args).toEqual({
    input: { name: "Notes", rootPath: null, category: null },
  });
});

test("workspace create round-trips through typed IPC and surfaces errors", async () => {
  const user = userEvent.setup();
  render(<App />);
  await user.click(screen.getByRole("button", { name: "Workspaces" }));
  expect(await screen.findByText(/No workspaces yet/)).toBeInTheDocument();

  await user.type(screen.getByLabelText("Workspace name"), "Demo");
  await user.type(screen.getByLabelText("Folder path"), "relative");
  await user.click(screen.getByRole("button", { name: "Create" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("root path must be absolute");

  await user.clear(screen.getByLabelText("Folder path"));
  await user.type(screen.getByLabelText("Folder path"), "/tmp/demo");
  await user.click(screen.getByRole("button", { name: "Create" }));
  expect(await screen.findByText("/tmp/demo")).toBeInTheDocument();
  expect(calls.find((c) => c.cmd === "create_workspace")?.args).toEqual({
    input: { name: "Demo", rootPath: "relative", category: null },
  });
});

test("planned sections show honest empty states", async () => {
  const user = userEvent.setup();
  render(<App />);
  await user.click(screen.getByRole("button", { name: "Usage" }));
  expect(screen.getByText(/No data is shown until a supported source exists/)).toBeInTheDocument();
});

test("rename and remove use inline controls; removal states that files are kept", async () => {
  workspaces = [{ ...folderWs }];
  const user = userEvent.setup();
  render(<App />);
  await user.click(screen.getByRole("button", { name: "Workspaces" }));
  await user.click(await screen.findByRole("button", { name: "Rename" }));
  await user.clear(screen.getByLabelText("New name"));
  await user.type(screen.getByLabelText("New name"), "Repo 2");
  await user.click(screen.getByRole("button", { name: "Save" }));
  expect(await screen.findByText("Repo 2")).toBeInTheDocument();

  await user.click(screen.getByRole("button", { name: "Remove" }));
  expect(screen.getByRole("alertdialog")).toHaveTextContent("Files in /src/repo are not touched.");
  expect(calls.some((c) => c.cmd === "delete_workspace")).toBe(false);
  await user.click(screen.getByRole("button", { name: "Remove workspace" }));
  expect(await screen.findByText(/No workspaces yet/)).toBeInTheDocument();
});

test("sessions page re-attaches to a live session and shows history", async () => {
  workspaces = [{ ...folderWs }];
  profiles = [profile];
  sessions = [rec("s2", "RUNNING"), rec("s1", "INTERRUPTED", null), rec("s0", "EXITED", 0)];
  const user = userEvent.setup();
  render(<App />);
  await user.click(screen.getByRole("button", { name: "Sessions" }));
  expect(await screen.findByText("Running (re-attached)")).toBeInTheDocument();
  expect(screen.queryByText("No active terminal")).toBeNull();
  expect(written).toContain("hello");
  expect(calls.find((c) => c.cmd === "attach_session")?.args).toMatchObject({ id: "s2" });
  const terminal = screen.getByLabelText("Terminal output");
  await user.click(screen.getByRole("button", { name: "History" }));
  expect(screen.getByText("Interrupted (app closed unexpectedly)")).toBeVisible();
  expect(screen.getByRole("dialog", { name: "Session history" })).toBeVisible();
  expect(terminal).toBeInTheDocument();
  await user.keyboard("{Escape}");
  expect(screen.queryByRole("dialog", { name: "Session history" })).toBeNull();
  expect(screen.getByRole("button", { name: "History" })).toHaveFocus();
  expect(screen.getByLabelText("Terminal output")).toBe(terminal);
  expect(terminal).toBeVisible();
  expect(calls.filter((c) => c.cmd === "attach_session")).toHaveLength(1);
  // Active choice is full-contrast text while running, not disabled selects.
  expect(screen.getByRole("tab", { name: "Claude Code · Repo" })).toBeInTheDocument();
  expect(screen.queryByRole("combobox")).toBeNull();
  expect(screen.getByRole("button", { name: /Stop/ })).toBeEnabled();
  // The running session stays visible from other pages and links back to Sessions.
  await user.click(screen.getByRole("button", { name: "Overview" }));
  const indicator = screen.getByRole("button", { name: "Running · Claude Code · Repo" });
  await user.click(indicator);
  expect(screen.getByRole("button", { name: "Sessions" })).toHaveAttribute("aria-current", "page");
});

test("changed executable on start offers re-confirmation", async () => {
  workspaces = [{ ...folderWs }];
  profiles = [profile];
  startError = { code: "EXECUTABLE_CHANGED", message: "executable changed since it was confirmed; confirm it again" };
  const user = userEvent.setup();
  render(<App />);
  await user.click(screen.getByRole("button", { name: "Sessions" }));
  const startBtn = await screen.findByRole("button", { name: "Start session" });
  await vi.waitFor(() => expect(startBtn).toBeEnabled());
  await user.click(startBtn);
  expect(await screen.findByText(/Failed: executable changed/)).toBeInTheDocument();
  await user.click(screen.getByRole("button", { name: "Re-confirm executable" }));
  expect(await screen.findByText("Re-confirmed /real/claude. Start the session again.")).toBeInTheDocument();
  expect(calls.filter((c) => c.cmd === "confirm_executable")).toHaveLength(1);
});

test("provider update on PATH is surfaced and can be adopted", async () => {
  workspaces = [{ ...folderWs }];
  profiles = [{ ...profile, executablePath: "/v/1", pathNow: "/v/2" }];
  const user = userEvent.setup();
  render(<App />);
  expect(await screen.findByText(/PATH now resolves to \/v\/2 \(likely an update\). Re-confirm/)).toBeInTheDocument();
  await user.click(screen.getByRole("button", { name: "Sessions" }));
  await user.click(await screen.findByRole("button", { name: "Use new version" }));
  expect(await screen.findByText("Re-confirmed /real/claude. Start the session again.")).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Use new version" })).toBeNull();
});

test("rename dialog is keyboard usable and returns focus to its trigger", async () => {
  workspaces = [{ ...folderWs }];
  const user = userEvent.setup();
  render(<App />);
  await user.click(screen.getByRole("button", { name: "Workspaces" }));
  const trigger = await screen.findByRole("button", { name: "Rename" });
  await user.click(trigger);
  const dialog = await screen.findByRole("dialog", { name: "Rename workspace" });
  await user.keyboard("{Escape}");
  await vi.waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  await vi.waitFor(() => expect(trigger).toHaveFocus());

  trigger.focus();
  await user.keyboard("{Enter}");
  expect(await screen.findByRole("dialog", { name: "Rename workspace" })).toBeInTheDocument();
  expect(dialog).not.toBeInTheDocument();
  const input = screen.getByLabelText("New name");
  await user.click(input);
  await user.clear(input);
  await user.keyboard("Keyboard{Enter}");
  expect(await screen.findByText("Keyboard")).toBeInTheDocument();
  await vi.waitFor(() => expect(screen.getByRole("button", { name: "Rename" })).toHaveFocus());
});

test("sessions page shows the selection before start and state as text", async () => {
  workspaces = [{ ...folderWs }];
  profiles = [profile];
  sessions = [rec("s0", "FAILED")];
  const user = userEvent.setup();
  render(<App />);
  await user.click(screen.getByRole("button", { name: "Sessions" }));
  expect(await screen.findByLabelText("Workspace")).toHaveValue("w1");
  expect(screen.getByText("No active terminal")).toBeVisible();
  expect(await screen.findByLabelText("Selected for start")).toHaveTextContent(
    "Will start Claude Code in Repo.",
  );
  expect(screen.getByText("Folder: /src/repo")).toBeInTheDocument();
  expect(screen.getByText("Executable: /real/claude")).toBeInTheDocument();
  expect(screen.getByRole("option", { name: "Claude Code" })).toBeInTheDocument();
  await user.click(screen.getByRole("button", { name: "History" }));
  expect(screen.getByText("Failed")).toBeVisible();
  await user.click(screen.getByRole("button", { name: "Close history" }));
  expect(screen.getByRole("button", { name: "Start session" })).toBeEnabled();
  expect(screen.queryByRole("button", { name: "New session" })).toBeNull();
  expect(calls.some((c) => c.cmd === "start_session")).toBe(false);
  expect(screen.getByRole("button", { name: "Sessions" })).toHaveAttribute("aria-current", "page");
});

const ws2 = { id: "w2", name: "Other", rootPath: "/src/other", category: null, createdAt: "", updatedAt: "" };

test("Night Office finds a workspace and opens its terminal setup without launching", async () => {
  workspaces = [{ ...folderWs }, { ...ws2 }];
  profiles = [profile];
  const user = userEvent.setup();
  render(<App />);
  const search = await screen.findByRole("searchbox", { name: "Find workspace" });
  await user.type(search, "other");
  expect(screen.queryByRole("button", { name: /^Repo/ })).toBeNull();
  await user.click(screen.getByRole("button", { name: /^Other/ }));
  expect(await screen.findByLabelText("Workspace")).toHaveValue("w2");
  expect(calls.some((call) => call.cmd === "start_session")).toBe(false);
});

test("Start session on a workspace preselects it in Sessions without launching", async () => {
  workspaces = [{ ...folderWs }, { ...ws2 }, { id: "w3", name: "Notes", rootPath: null, category: null, createdAt: "", updatedAt: "" }];
  profiles = [profile];
  const user = userEvent.setup();
  render(<App />);
  await user.click(screen.getByRole("button", { name: "Workspaces" }));
  await screen.findByText("/src/other");
  // Only workspaces with a folder get the action; the one without explains how to add a folder.
  expect(screen.getAllByRole("button", { name: "Start session" })).toHaveLength(2);
  expect(screen.getByText(/Terminal sessions need a folder/)).toBeInTheDocument();

  await user.click(screen.getAllByRole("button", { name: "Start session" })[1]);
  expect(screen.getByRole("button", { name: "Sessions" })).toHaveAttribute("aria-current", "page");
  expect(await screen.findByLabelText("Selected for start")).toHaveTextContent("Will start Claude Code in Other.");
  expect(screen.getByLabelText("Workspace")).toHaveValue("w2");
  expect(calls.some((c) => c.cmd === "start_session")).toBe(false);
  await vi.waitFor(() => expect(screen.getByRole("button", { name: "Start session" })).toHaveFocus());

  // Leaving and returning keeps the selection.
  await user.click(screen.getByRole("button", { name: "Overview" }));
  await user.click(screen.getByRole("button", { name: "Sessions" }));
  await vi.waitFor(() => expect(screen.getByLabelText("Workspace")).toHaveValue("w2"));

  screen.getByRole("button", { name: "Start session" }).focus();
  await user.keyboard("{Enter}");
  expect(calls.find((c) => c.cmd === "start_session")?.args).toMatchObject({ workspaceId: "w2", profileId: "p1" });
  await user.click(await screen.findByRole("button", { name: /Stop/ }));
  expect(calls.find((c) => c.cmd === "stop_session")?.args).toEqual({ id: "s9" });
});

test("unconfirmed provider links to the confirm flow and keeps the workspace choice", async () => {
  workspaces = [{ ...folderWs }, { ...ws2 }];
  const user = userEvent.setup();
  render(<App />);
  await user.click(screen.getByRole("button", { name: "Workspaces" }));
  await user.click((await screen.findAllByRole("button", { name: "Start session" }))[1]);
  expect(await screen.findByText(/No provider confirmed yet/)).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Start session" })).toBeDisabled();
  // Focus goes to the first available action instead of the disabled Start button.
  await vi.waitFor(() => expect(screen.getByRole("button", { name: "Confirm executable" })).toHaveFocus());

  await user.keyboard("{Enter}");
  expect(screen.getByRole("button", { name: "Overview" })).toHaveAttribute("aria-current", "page");
  await user.click(await screen.findByRole("button", { name: "Confirm executable" }));
  await screen.findByText("Confirmed executable: /real/claude");
  await user.click(screen.getByRole("button", { name: "Sessions" }));
  expect(await screen.findByLabelText("Selected for start")).toHaveTextContent("Will start Claude Code in Other.");
});

test("a start request for another workspace never interrupts the running session", async () => {
  workspaces = [{ ...folderWs }, { ...ws2 }];
  profiles = [profile];
  sessions = [rec("s2", "RUNNING")];
  const user = userEvent.setup();
  render(<App />);
  await user.click(screen.getByRole("button", { name: "Workspaces" }));
  await user.click((await screen.findAllByRole("button", { name: "Start session" }))[1]);
  expect(await screen.findByLabelText("Selected for start")).toHaveTextContent("Will start Claude Code in Other.");
  expect(calls.some((c) => c.cmd === "stop_session" || c.cmd === "start_session")).toBe(false);

  await user.click(screen.getByRole("button", { name: "Start session" }));
  const startCall = calls.find((c) => c.cmd === "start_session");
  expect(startCall?.args).toMatchObject({ workspaceId: "w2" });
  await user.click(await screen.findByRole("tab", { name: "Claude Code · Repo" }));
  await user.click(screen.getByRole("button", { name: /Stop/ }));
  expect(calls.find((c) => c.cmd === "stop_session")?.args).toEqual({ id: "s2" });

  const attach = calls.find((c) => c.cmd === "attach_session")!.args as { onEvent: { onmessage: (m: unknown) => void } };
  attach.onEvent.onmessage({ kind: "exit", state: "EXITED", exitCode: 0, signal: null });
  expect(await screen.findByText("No active terminal")).toBeVisible();
  await user.click(screen.getByRole("tab", { name: "Claude Code · Other" }));
  expect(screen.getByRole("button", { name: /Stop/ })).toBeEnabled();
});

test("workspace drawers browse folders and load the selected Git diff", async () => {
  workspaces = [folderWs];
  const user = userEvent.setup();
  render(<App />);
  await user.click(screen.getByRole("button", { name: "Sessions" }));
  await user.click(await screen.findByRole("button", { name: "Files" }));
  expect(await screen.findByRole("dialog", { name: "Workspace files" })).toBeVisible();
  await user.click(await screen.findByRole("button", { name: "docs" }));
  expect(await screen.findByText("note.md")).toBeVisible();
  expect(calls).toContainEqual({ cmd: "list_workspace_files", args: { workspaceId: "w1", path: "docs" } });

  await user.keyboard("{Escape}");
  await user.click(screen.getByRole("button", { name: "Changes" }));
  expect(await screen.findByRole("dialog", { name: "Workspace changes" })).toBeVisible();
  await user.click(await screen.findByRole("button", { name: /docs\/note.md/ }));
  expect(await screen.findByText(/old[\s\S]*new/)).toBeVisible();
  expect(calls).toContainEqual({ cmd: "workspace_change_diff", args: { workspaceId: "w1", path: "docs/note.md" } });
});

test("split panes keep independent sessions while changing orientation", async () => {
  workspaces = [folderWs, ws2];
  profiles = [profile];
  sessions = [rec("s2", "RUNNING")];
  const user = userEvent.setup();
  render(<App />);
  await user.click(screen.getByRole("button", { name: "Sessions" }));
  const primary = await screen.findByRole("region", { name: "Primary terminal pane" });
  await within(primary).findByText("Running (re-attached)");

  const right = screen.getByRole("button", { name: "Split terminal right" });
  await user.click(right);
  expect(right).toHaveAttribute("aria-pressed", "true");
  const second = screen.getByRole("region", { name: "Split terminal pane" });
  const select = await within(second).findByLabelText("Workspace");
  await user.selectOptions(select, "w2");
  await user.click(within(second).getByRole("button", { name: "Start session" }));
  await within(second).findByRole("button", { name: "Stop" });

  const down = screen.getByRole("button", { name: "Split terminal down" });
  await user.click(down);
  expect(down).toHaveAttribute("aria-pressed", "true");
  expect(screen.getByRole("region", { name: "Split terminal pane" })).toBe(second);
  expect(screen.getByRole("button", { name: "Close split pane" })).toBeDisabled();
  await user.click(within(second).getByRole("button", { name: "Stop" }));
  await user.click(within(primary).getByRole("button", { name: "Stop" }));
  expect(calls.filter((call) => call.cmd === "stop_session").map((call) => call.args))
    .toEqual([{ id: "s9" }, { id: "s2" }]);
  expect(calls.filter((call) => call.cmd === "start_session")).toHaveLength(1);
});

test("a running session is private until shared", async () => {
  workspaces = [{ ...folderWs }];
  profiles = [profile];
  sessions = [rec("s2", "RUNNING")];
  const user = userEvent.setup();
  render(<App />);
  await user.click(screen.getByRole("button", { name: "Sessions" }));
  const share = await screen.findByRole("button", { name: "Share" });
  expect(share).toHaveAttribute("aria-pressed", "false");
  await user.click(share);
  expect(calls.find((c) => c.cmd === "set_session_shared")?.args).toEqual({ id: "s2", shared: true });
  expect(await screen.findByRole("button", { name: "Shared" })).toHaveAttribute("aria-pressed", "true");
});
