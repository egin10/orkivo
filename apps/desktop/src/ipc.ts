// Typed IPC contract. Mirrors DTOs in src-tauri/src/lib.rs and crates/orkivo-core.
import { Channel, invoke } from "@tauri-apps/api/core";

export type ErrorCode =
  | "INVALID_INPUT"
  | "NOT_FOUND"
  | "CONFLICT"
  | "EXECUTABLE_UNTRUSTED"
  | "EXECUTABLE_CHANGED"
  | "INPUT_BUSY"
  | "NOT_RUNNING"
  | "STORAGE"
  | "IO"
  | "CREDENTIAL_STORE_UNAVAILABLE"
  | "NO_API_KEY"
  | "ATTACHMENT_CHANGED"
  | "PROVIDER_ERROR"
  | "BUSY";

export interface IpcError {
  code: ErrorCode;
  message: string;
}

export interface Workspace {
  id: string;
  name: string;
  rootPath: string | null;
  category: string | null;
  createdAt: string;
  updatedAt: string;
}

export type ProviderKind = "claudeCode" | "codex";
export type Support = "supported" | "unsupported" | "unknown";
export interface Capabilities {
  ptyLaunch: Support;
  structuredChat: Support;
  resume: Support;
  usage: Support;
  multipleProfiles: Support;
}
export type Detection =
  | { status: "found"; path: string; version: string | null }
  | { status: "missing" };
export interface ProviderStatus {
  kind: ProviderKind;
  detection: Detection;
  capabilities: Capabilities;
}

export interface ConnectionProfile {
  id: string;
  providerKind: ProviderKind;
  label: string;
  executablePath: string;
  /** Set when PATH now resolves elsewhere (e.g. after a provider update); re-confirm to switch. */
  pathNow?: string | null;
  createdAt: string;
  updatedAt: string;
}

export type SessionState =
  | "CREATED"
  | "STARTING"
  | "RUNNING"
  | "STOPPING"
  | "EXITED"
  | "FAILED"
  | "INTERRUPTED";

export interface SessionRecord {
  id: string;
  workspaceId: string;
  connectionProfileId: string;
  state: SessionState;
  startedAt: string;
  endedAt: string | null;
  exitCode: number | null;
}

export type SessionEvent =
  | { kind: "state"; state: SessionState }
  | { kind: "exit"; state: SessionState; exitCode: number | null; signal: string | null };

export type MessageState = "STREAMING" | "COMPLETE" | "CANCELLED" | "FAILED" | "INTERRUPTED" | "REFUSED";

export interface Attachment {
  id: string;
  messageId: string;
  path: string;
  name: string;
  sha256: string;
  size: number;
  approvedAt: string;
  /** Checked when the conversation loads: the file may have changed or been removed. */
  status: "ok" | "changed" | "missing";
}

export interface ChatMessage {
  id: string;
  conversationId: string;
  seq: number;
  role: "user" | "assistant";
  text: string;
  state: MessageState;
  stopReason: string | null;
  error: string | null;
  servedModel: string | null;
  inputTokens: number | null;
  outputTokens: number | null;
  createdAt: string;
  attachments: Attachment[];
}

export interface Conversation {
  id: string;
  workspaceId: string;
  provider: "anthropicApi";
  model: string;
  title: string;
  createdAt: string;
  updatedAt: string;
}

export interface ConversationDetail {
  conversation: Conversation;
  messages: ChatMessage[];
}

/** The exact content that will be sent if the user approves it. */
export interface AttachmentPreview {
  path: string;
  name: string;
  size: number;
  sha256: string;
  content: string;
}

export type TurnEvent =
  | { kind: "started"; user: ChatMessage; assistant: ChatMessage }
  | { kind: "text"; text: string }
  | { kind: "done"; message: ChatMessage };

export const isIpcError = (e: unknown): e is IpcError =>
  typeof e === "object" && e !== null && "code" in e && "message" in e;

export const errorMessage = (e: unknown) => (isIpcError(e) ? e.message : String(e));

/** Output frames are `[seq: u64 LE][bytes]`; everything else is a JSON event. */
function sessionChannel(onOutput: (seq: number, data: Uint8Array) => void, onEvent: (e: SessionEvent) => void) {
  const ch = new Channel<ArrayBuffer | SessionEvent>();
  ch.onmessage = (m) => {
    if (m instanceof ArrayBuffer) {
      const view = new DataView(m);
      onOutput(Number(view.getBigUint64(0, true)), new Uint8Array(m, 8));
    } else {
      onEvent(m);
    }
  };
  return ch;
}

export const api = {
  listWorkspaces: () => invoke<Workspace[]>("list_workspaces"),
  createWorkspace: (name: string, rootPath: string | null) =>
    invoke<Workspace>("create_workspace", { input: { name, rootPath, category: null } }),
  renameWorkspace: (id: string, name: string) => invoke<Workspace>("rename_workspace", { id, name }),
  deleteWorkspace: (id: string) => invoke<void>("delete_workspace", { id }),
  listProviders: () => invoke<ProviderStatus[]>("list_providers"),
  listConnectionProfiles: () => invoke<ConnectionProfile[]>("list_connection_profiles"),
  confirmExecutable: (kind: ProviderKind) => invoke<ConnectionProfile>("confirm_executable", { kind }),
  startSession: (
    workspaceId: string,
    profileId: string,
    rows: number,
    cols: number,
    onOutput: (seq: number, data: Uint8Array) => void,
    onEvent: (e: SessionEvent) => void,
  ) =>
    invoke<SessionRecord>("start_session", {
      workspaceId,
      profileId,
      rows,
      cols,
      onEvent: sessionChannel(onOutput, onEvent),
    }),
  /** Re-attaches to a live session; returns the ack offset and the bounded scrollback. */
  attachSession: async (
    id: string,
    onOutput: (seq: number, data: Uint8Array) => void,
    onEvent: (e: SessionEvent) => void,
  ) => {
    const buf = await invoke<ArrayBuffer>("attach_session", { id, onEvent: sessionChannel(onOutput, onEvent) });
    return { sent: Number(new DataView(buf).getBigUint64(0, true)), scrollback: new Uint8Array(buf, 8) };
  },
  writeSessionInput: (id: string, data: string) => invoke<void>("write_session_input", { id, data }),
  resizeSession: (id: string, rows: number, cols: number) =>
    invoke<void>("resize_session", { id, rows, cols }),
  ackSessionOutput: (id: string, total: number) => invoke<void>("ack_session_output", { id, total }),
  stopSession: (id: string) => invoke<void>("stop_session", { id }),
  pickFolder: () => invoke<string | null>("pick_folder"),
  listSessions: () => invoke<SessionRecord[]>("list_sessions"),
  /** Write-only: no command returns the stored key. */
  setApiKey: (key: string) => invoke<void>("set_api_key", { key }),
  hasApiKey: () => invoke<boolean>("has_api_key"),
  deleteApiKey: () => invoke<void>("delete_api_key"),
  listConversations: (workspaceId: string) => invoke<Conversation[]>("list_conversations", { workspaceId }),
  createConversation: (workspaceId: string) => invoke<Conversation>("create_conversation", { workspaceId }),
  getConversation: (id: string) => invoke<ConversationDetail>("get_conversation", { id }),
  pickAttachment: () => invoke<string | null>("pick_attachment"),
  previewAttachment: (path: string) => invoke<AttachmentPreview>("preview_attachment", { path }),
  reapproveAttachment: (id: string, sha256: string) => invoke<void>("reapprove_attachment", { id, sha256 }),
  /** Resolves with the final assistant message once the turn ends (complete, cancelled, failed or refused). */
  sendMessage: (
    conversationId: string,
    text: string,
    attachment: { path: string; sha256: string } | null,
    onEvent: (e: TurnEvent) => void,
  ) => {
    const ch = new Channel<TurnEvent>();
    ch.onmessage = onEvent;
    return invoke<ChatMessage>("send_message", { turn: { conversationId, text, attachment }, onEvent: ch });
  },
  cancelTurn: (conversationId: string) => invoke<void>("cancel_turn", { conversationId }),
};
