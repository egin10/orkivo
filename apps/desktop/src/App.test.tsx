import { afterEach, beforeEach, expect, test } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import App from "./App";
import type { Workspace } from "./ipc";

let workspaces: Workspace[];
let calls: { cmd: string; args: unknown }[];

beforeEach(() => {
  workspaces = [];
  calls = [];
  mockIPC((cmd, args) => {
    calls.push({ cmd, args });
    switch (cmd) {
      case "list_providers":
        return [
          { kind: "claudeCode", detection: { status: "found", path: "/bin/claude", version: "1.0.0" } },
          { kind: "codex", detection: { status: "missing" } },
        ];
      case "list_workspaces":
        return workspaces;
      case "create_workspace": {
        const { input } = args as { input: { name: string; rootPath: string } };
        if (!input.rootPath.startsWith("/")) throw { code: "INVALID_INPUT", message: "root path must be absolute" };
        workspaces.push({ id: "1", name: input.name, rootPath: input.rootPath, category: null, createdAt: "", updatedAt: "" });
        return workspaces[0];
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
