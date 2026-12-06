import { afterEach, beforeEach, expect, test } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { HostCard } from "./Host";

let calls: { cmd: string; args: unknown }[];
let running: boolean;
const devices = [{ id: "d1", name: "Laptop", canStop: false, createdAt: "2026-12-06T00:00:00Z" }];
beforeEach(() => {
  calls = [];
  running = false;
  mockIPC((cmd, args) => {
    calls.push({ cmd, args });
    if (cmd === "host_start") running = true;
    if (cmd === "host_stop") running = false;
    if (cmd === "host_status" || cmd === "host_start")
      return { address: running ? "100.64.0.1:47300" : null, fingerprint: running ? "ab12" : null, devices };
    if (cmd === "host_audit")
      return [{ id: 2, at: "2026-12-06T10:00:00.000Z", event: "revoked", deviceId: "d0", deviceName: "Old phone", address: null }];
    if (cmd === "host_pairing_code") return { code: "K7Q2M9XP", expiresInSecs: 300 };
    return null;
  });
});
afterEach(() => (cleanup(), clearMocks()));

test("is off until turned on, then pairs with a one-time code", async () => {
  render(<HostCard />);
  expect(await screen.findByText("Laptop")).toBeTruthy();
  expect(screen.queryByText(/Pairing code/)).toBeNull();
  await userEvent.type(screen.getByLabelText("Host address and port"), "100.64.0.1:47300");
  await userEvent.click(screen.getByRole("button", { name: "Turn on" }));
  expect(calls.find((c) => c.cmd === "host_start")!.args).toEqual({ address: "100.64.0.1:47300" });
  expect(await screen.findByText("ab12")).toBeTruthy();
  await userEvent.click(screen.getByLabelText("New device may stop sessions"));
  await userEvent.click(screen.getByRole("button", { name: "Pair a device" }));
  expect(calls.find((c) => c.cmd === "host_pairing_code")!.args).toEqual({ canStop: true });
  expect((await screen.findByRole("status")).textContent).toContain("K7Q2M9XP");
});

test("revokes a paired device", async () => {
  render(<HostCard />);
  await userEvent.click(await screen.findByRole("button", { name: "Revoke Laptop" }));
  expect(calls.find((c) => c.cmd === "host_revoke")!.args).toEqual({ id: "d1" });
});

test("shows the activity log in plain words", async () => {
  render(<HostCard />);
  expect(await screen.findByText(/Device revoked/)).toBeTruthy();
  expect(screen.getByText(/Old phone/)).toBeTruthy();
});
