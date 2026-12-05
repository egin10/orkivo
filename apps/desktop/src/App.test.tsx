import { afterEach, beforeEach, expect, test } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import App from "./App";
import type { ConnectionProfile, Workspace } from "./ipc";

let workspaces: Workspace[];
let profiles: ConnectionProfile[];
const caps = { ptyLaunch: "supported", structuredChat: "unknown", resume: "unknown", usage: "unknown", multipleProfiles: "unknown" };
let calls: { cmd: string; args: unknown }[];

beforeEach(() => {
  workspaces = [];
  profiles = [];
  calls = [];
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
      case "confirm_executable": {
        const p = { id: "p1", providerKind: "claudeCode", label: "Claude Code", executablePath: "/real/claude", createdAt: "", updatedAt: "" } as ConnectionProfile;
        profiles = [p];
        return p;
      }
      case "list_workspaces":
        return workspaces;
      case "create_workspace": {
        const { input } = args as { input: { name: string; rootPath: string | null } };
        if (input.rootPath !== null && !input.rootPath.startsWith("/")) throw { code: "INVALID_INPUT", message: "root path must be absolute" };
        workspaces.push({ id: String(workspaces.length + 1), name: input.name, rootPath: input.rootPath, category: null, createdAt: "", updatedAt: "" });
        return workspaces.at(-1);
      }
    }
  });
});
afterEach(() => {
  cleanup();
  clearMocks();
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
