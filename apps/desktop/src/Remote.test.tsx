import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { RemoteCard } from "./Remote";

const written: string[] = [];
const options: unknown[] = [];
vi.mock("@xterm/xterm", () => ({
  Terminal: class {
    constructor(o: unknown) {
      options.push(o);
    }
    loadAddon() {}
    open() {}
    write(d: string | Uint8Array) {
      written.push(typeof d === "string" ? d : new TextDecoder().decode(d));
    }
    dispose() {}
  },
}));
vi.mock("@xterm/addon-fit", () => ({ FitAddon: class { fit() {} } }));

type Ch = { onmessage: (m: unknown) => void };
let calls: { cmd: string; args: unknown }[];
let hosts: { id: string; address: string }[];
beforeEach(() => {
  calls = [];
  written.length = 0;
  hosts = [];
  mockIPC((cmd, args) => {
    calls.push({ cmd, args });
    if (cmd === "remote_hosts") return hosts;
    if (cmd === "remote_pair") {
      hosts = [{ id: "h1", address: "100.64.0.1:47300" }];
      return hosts[0];
    }
    if (cmd === "remote_sessions")
      return [{ id: "s1", workspace: "Thesis", provider: "Claude Code", startedAt: "2026-12-06T10:00:00Z" }];
    return null;
  });
});
afterEach(() => (cleanup(), clearMocks()));

test("pairs with a Host using its address, fingerprint and code", async () => {
  const user = userEvent.setup();
  render(<RemoteCard />);
  const go = screen.getByRole("button", { name: "Pair with this Host" });
  expect(go).toBeDisabled();
  await user.type(screen.getByLabelText("Host address and port"), "100.64.0.1:47300");
  await user.type(screen.getByLabelText("Host certificate fingerprint"), "ab".repeat(32));
  await user.type(screen.getByLabelText("Pairing code"), "K7Q2M9XP");
  await user.type(screen.getByLabelText("Name for this device"), "Laptop");
  await user.click(go);
  expect(calls.find((c) => c.cmd === "remote_pair")!.args).toEqual({
    address: "100.64.0.1:47300",
    fingerprint: "ab".repeat(32),
    code: "K7Q2M9XP",
    name: "Laptop",
  });
  expect(await screen.findByText("100.64.0.1:47300")).toBeTruthy();
});

test("watches a shared session read-only and shows when it ends", async () => {
  hosts = [{ id: "h1", address: "100.64.0.1:47300" }];
  const user = userEvent.setup();
  render(<RemoteCard />);
  await user.click(await screen.findByRole("button", { name: "Show shared sessions" }));
  await user.click(await screen.findByRole("button", { name: "Watch" }));
  await vi.waitFor(() => expect(calls.some((c) => c.cmd === "remote_watch")).toBe(true));
  const call = calls.find((c) => c.cmd === "remote_watch")!.args as { id: string; session: string; onEvent: Ch };
  expect([call.id, call.session]).toEqual(["h1", "s1"]);
  expect(options[options.length - 1]).toMatchObject({ disableStdin: true });
  const buf = new ArrayBuffer(5);
  new Uint8Array(buf).set([104, 101, 108, 108, 111]); // "hello", built in this realm for instanceof
  call.onEvent.onmessage(buf);
  expect(written.join("")).toContain("hello");
  await user.click(screen.getByRole("button", { name: "Stop session" }));
  expect(calls.some((c) => c.cmd === "remote_stop")).toBe(true);
  call.onEvent.onmessage({ kind: "stop", ok: false, message: "this device may only watch" });
  expect(await screen.findByText("Stop refused: this device may only watch")).toBeTruthy();
  call.onEvent.onmessage({ kind: "ended", exitCode: null });
  expect(await screen.findByText("Ended or no longer shared")).toBeTruthy();
  await user.click(screen.getByRole("button", { name: "Close" }));
  expect(calls.some((c) => c.cmd === "remote_unwatch")).toBe(true);
});
