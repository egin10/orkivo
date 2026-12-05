// Typed IPC contract. Mirrors DTOs in src-tauri/src/lib.rs and crates/orkivo-core.
import { Channel, invoke } from "@tauri-apps/api/core";

export interface IpcError {
  code: "INVALID_INPUT" | "NOT_FOUND" | "STORAGE" | "IO";
  message: string;
}

export interface Workspace {
  id: string;
  name: string;
  rootPath: string;
  category: string | null;
  createdAt: string;
  updatedAt: string;
}

export type ProviderKind = "claudeCode" | "codex";
export type Detection =
  | { status: "found"; path: string; version: string | null }
  | { status: "missing" };
export interface ProviderStatus {
  kind: ProviderKind;
  detection: Detection;
}

export type SessionEvent =
  | { kind: "output"; seq: number; data: number[] }
  | { kind: "exit"; code: number | null };

export const isIpcError = (e: unknown): e is IpcError =>
  typeof e === "object" && e !== null && "code" in e && "message" in e;

export const errorMessage = (e: unknown) => (isIpcError(e) ? e.message : String(e));

export const api = {
  listWorkspaces: () => invoke<Workspace[]>("list_workspaces"),
  createWorkspace: (name: string, rootPath: string) =>
    invoke<Workspace>("create_workspace", { input: { name, rootPath, category: null } }),
  renameWorkspace: (id: string, name: string) => invoke<Workspace>("rename_workspace", { id, name }),
  deleteWorkspace: (id: string) => invoke<void>("delete_workspace", { id }),
  listProviders: () => invoke<ProviderStatus[]>("list_providers"),
  startDemoSession: (rows: number, cols: number, onEvent: (e: SessionEvent) => void) => {
    const ch = new Channel<SessionEvent>();
    ch.onmessage = onEvent;
    return invoke<string>("start_demo_session", { rows, cols, onEvent: ch });
  },
  writeSessionInput: (id: string, data: string) => invoke<void>("write_session_input", { id, data }),
  resizeSession: (id: string, rows: number, cols: number) =>
    invoke<void>("resize_session", { id, rows, cols }),
  stopSession: (id: string) => invoke<void>("stop_session", { id }),
};
