import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { PrivacyCard } from "./Privacy";

let calls: { cmd: string; args: unknown }[];
beforeEach(() => {
  calls = [];
  mockIPC((cmd, args) => {
    calls.push({ cmd, args });
    if (cmd === "data_folder") return "/home/r/.local/share/orkivo";
    if (cmd === "export_all_history") return "/home/r/Orkivo export 1";
    return null;
  });
});
afterEach(() => (cleanup(), clearMocks()));

test("states what is stored, sent and kept, and exports all history", async () => {
  render(<PrivacyCard />);
  expect(await screen.findByText("/home/r/.local/share/orkivo")).toBeTruthy();
  expect(screen.getByText(/Deleting here does not delete anything at Anthropic/)).toBeTruthy();
  await userEvent.click(screen.getByRole("button", { name: "Export all history" }));
  expect((await screen.findByRole("status")).textContent).toContain("/home/r/Orkivo export 1");
});

test("delete all needs the typed word, then resets to first run", async () => {
  const reload = vi.fn();
  vi.stubGlobal("location", { ...window.location, reload });
  localStorage.setItem("mode", "advanced");
  render(<PrivacyCard />);
  await userEvent.click(screen.getByRole("button", { name: "Delete all Orkivo data" }));
  const go = screen.getByRole("button", { name: "Delete everything" });
  expect(go).toBeDisabled();
  await userEvent.type(screen.getByLabelText("Type DELETE to confirm"), "DELETE");
  await userEvent.click(go);
  expect(calls.find((c) => c.cmd === "delete_all_data")!.args).toEqual({ confirm: "DELETE" });
  expect(localStorage.getItem("mode")).toBeNull();
  expect(reload).toHaveBeenCalled();
  vi.unstubAllGlobals();
});
