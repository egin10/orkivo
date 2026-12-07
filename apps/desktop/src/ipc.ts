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

/** A named provider login: Orkivo stores only its home folder (CLAUDE_CONFIG_DIR / CODEX_HOME) and, for Claude, a default model. */
export interface Account {
  id: string;
  providerKind: ProviderKind;
  name: string;
  configDir: string;
  model: string | null;
  isDefault: boolean;
}
export interface DbhubTarget {
  provider: ProviderKind;
  /** null = the provider's default login. */
  accountId: string | null;
}
export interface DbhubConnection {
  name: string;
  engine: string;
  readonly: boolean;
  targets: DbhubTarget[];
}
/** A connection from an export file; the password reads PASSWORD. */
export interface DbhubShared {
  name: string;
  dsn: string;
}
export interface DbhubOutcome {
  target: DbhubTarget;
  ok: boolean;
  message: string;
}
export interface ExtensionSupport {
  installed: Support;
  available: Support;
  details: Support;
  skills: Support;
}
export interface InstalledPlugin {
  id: string;
  version: string | null;
  scope: string | null;
  enabled: boolean;
  lastUpdated: string | null;
}
export interface Skill {
  name: string;
  description: string | null;
  source: "account" | "plugin" | "project";
  /** Plugin id or workspace name. */
  origin: string | null;
}
export interface Inventory {
  home: string;
  plugins: InstalledPlugin[];
  pluginsError: string | null;
  skills: Skill[];
}
export interface SkillPreview {
  name: string;
  description: string | null;
  files: number;
  bytes: number;
  skillMd: string;
}
export interface OpenedPackage {
  path: string;
  preview: {
    skills: { name: string; description: string | null; files: string[]; bytes: number; skillMd: string }[];
    plugins: { id: string; marketplaceSource: string | null }[];
  };
}
export type PluginAction = "install" | "uninstall" | "enable" | "disable" | "update";
export interface AvailablePlugin {
  id: string;
  name: string;
  description: string | null;
  marketplace: string | null;
  installCount: number | null;
}
export const PROVIDERS: { kind: ProviderKind; label: string; home: string }[] = [
  { kind: "claudeCode", label: "Claude Code", home: "~/.claude" },
  { kind: "codex", label: "Codex CLI", home: "~/.codex" },
];
/** An SSH host shown under Spaces; login and host keys are handled by the system `ssh`. */
export interface SshHost {
  id: string;
  name: string;
  destination: string;
  port: number | null;
}

/** A model offered by the provider itself (Codex `model/list`, Anthropic Models API). */
export interface ModelInfo {
  id: string;
  displayName: string;
  isDefault: boolean;
}

/** configDir selects the provider home, and model becomes --model when provided. */
export interface LaunchOptions {
  collectClaudeUsage?: boolean;
  accountId?: string;
  configDir?: string;
  model?: string;
  /** Absolute folder to start in instead of the workspace folder. */
  cwd?: string;
}

export type SessionState =
  | "CREATED"
  | "STARTING"
  | "RUNNING"
  | "STOPPING"
  | "EXITED"
  | "FAILED"
  | "INTERRUPTED";

export interface SessionLaunchInfo {
  workspaceFolder: string;
  profileLabel: string;
  accountName: string | null;
  configDir: string | null;
  model: string | null;
}

export interface SessionRecord {
  id: string;
  workspaceId: string;
  connectionProfileId: string;
  state: SessionState;
  startedAt: string;
  endedAt: string | null;
  exitCode: number | null;
  launch?: SessionLaunchInfo;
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
  /** Built-in agent profile id; null for conversations without one. */
  profile: string | null;
  customAgentName?: string | null;
}

/** A built-in agent profile. Its system prompt stays in the Rust core. */
export interface Profile {
  id: string;
  name: string;
  description: string;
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

/** Provider failures in plain language, each with one next step. */
export function providerHint(message: string): string {
  if (/\b401\b|authentication_error/.test(message))
    return "Anthropic did not accept the API key. Check it in Settings, or create a new key in the Anthropic Console.";
  if (/\b403\b|permission_error/.test(message))
    return "This API key is not allowed to use this model. Check the key's workspace in the Anthropic Console.";
  if (/\b429\b|rate_limit_error/.test(message))
    return "Too many requests, or the account's limit was reached. Wait a minute, or check your plan and credit in the Anthropic Console.";
  if (/\b529\b|overloaded_error|\b5\d\d\b|api_error/.test(message))
    return "Anthropic is busy or having a problem right now. Try again in a minute.";
  if (/network error/.test(message)) return "Could not reach Anthropic. Check your internet connection and try again.";
  if (/ended before it was complete/.test(message)) return "The connection dropped before the reply finished. Send the message again.";
  return `Anthropic returned an error: ${message}`;
}

/** Error text for people who do not use a terminal. */
export function friendlyError(e: unknown): string {
  if (!isIpcError(e)) return String(e);
  switch (e.code) {
    case "NO_API_KEY":
      return "Add your Anthropic API key in Accounts to continue.";
    case "CREDENTIAL_STORE_UNAVAILABLE":
      return "Your computer's password store is not available, so the key cannot be saved or read. Unlock or set up the system keyring, then try again.";
    case "BUSY":
      return "A reply or session is still running. Wait for it, or press Stop.";
    case "PROVIDER_ERROR":
      return providerHint(e.message);
    default:
      return e.message;
  }
}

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

export type WorkspaceDirectory = {
  entries: { name: string; kind: "directory" | "link" | "file" }[];
  truncated: boolean;
};
export type WorkspaceChange = { path: string; status: string };

export type HostDevice = { id: string; name: string; canStop: boolean; createdAt: string };
export type HostStatus = { address: string | null; fingerprint: string | null; devices: HostDevice[] };
export type AuditEntry = {
  id: number;
  at: string;
  event: string;
  deviceId: string | null;
  deviceName: string | null;
  address: string | null;
  sessionId: string | null;
};
export type RemoteHost = { id: string; address: string; fingerprint: string; deviceId: string; createdAt: string };
export type RemoteSession = { id: string; workspace: string; provider: string; startedAt: string };
export type RemoteWatchEvent =
  | { kind: "lagged" }
  | { kind: "ended"; exitCode: number | null }
  | { kind: "stop"; ok: boolean; message: string | null };
export type PairingCode = { code: string; expiresInSecs: number };

export type LibraryKind = "agent" | "skill" | "plugin";
export type LibraryItem = { id: string; name: string; content: string };

export type AppRelease = { version: string; canInstall: boolean };

export interface LocalApiUsage {
  inputTokens: number | null;
  outputTokens: number | null;
  trackedReplies: number;
  totalReplies: number;
}

export interface CodexUsage {
  lifetimeTokens: number | null;
  dailyTokens: { startDate: string; tokens: number }[];
  limits: { usedPercent: number; windowDurationMins: number | null; resetsAt: number | null }[];
}

export interface UsageSnapshot {
  accountId: string;
  data: CodexUsage;
  observedAtMs: number;
  refreshFailed: boolean;
}

export const api = {
  localApiUsage: () => invoke<LocalApiUsage>("local_api_usage"),
  codexUsage: (accountId: string) => invoke<void>("codex_usage", { accountId }),
  accountUsageSnapshots: () => invoke<UsageSnapshot[]>("account_usage_snapshots"),
  checkAppUpdate: () => invoke<AppRelease | null>("check_app_update"),
  openAppReleases: () => invoke<void>("open_app_releases"),
  installAppUpdate: (version: string) => invoke<void>("install_app_update", { version }),
  listLibrary: (kind: LibraryKind) => invoke<LibraryItem[]>("list_library", { kind }),
  saveLibrary: (kind: LibraryKind, id: string | null, name: string, content: string) =>
    invoke<LibraryItem>("save_library", { kind, id, name, content }),
  deleteLibrary: (kind: LibraryKind, id: string) => invoke<void>("delete_library", { kind, id }),
  listWorkspaces: () => invoke<Workspace[]>("list_workspaces"),
  createWorkspace: (name: string, rootPath: string | null) =>
    invoke<Workspace>("create_workspace", { input: { name, rootPath, category: null } }),
  renameWorkspace: (id: string, name: string) => invoke<Workspace>("rename_workspace", { id, name }),
  deleteWorkspace: (id: string) => invoke<void>("delete_workspace", { id }),
  listAccounts: () => invoke<Account[]>("list_accounts"),
  dbhubList: () => invoke<DbhubConnection[]>("dbhub_list"),
  /** Commands that would run; they carry the config file path, never the DSN. */
  dbhubPreview: (name: string, targets: DbhubTarget[]) => invoke<string[]>("dbhub_preview", { name, targets }),
  /** Always read-only. */
  dbhubAdd: (name: string, dsn: string, targets: DbhubTarget[]) =>
    invoke<DbhubOutcome[]>("dbhub_add", { name, dsn, targets }),
  /** Saved path, or null when the dialog was cancelled. Passwords are removed. */
  dbhubExport: (names: string[]) => invoke<string | null>("dbhub_export", { names }),
  dbhubOpenImport: () => invoke<DbhubShared[] | null>("dbhub_open_import"),
  dbhubRemove: (name: string) => invoke<DbhubOutcome[]>("dbhub_remove", { name }),
  /** `configDir` null creates a new empty folder in Orkivo's data folder. */
  addAccount: (provider: ProviderKind, name: string, configDir: string | null) =>
    invoke<Account>("add_account", { provider, name, configDir }),
  // Read-only Skills/plugins; `accountId` null = the provider's own default login.
  extensionSupport: (provider: ProviderKind) => invoke<ExtensionSupport>("extension_support", { provider }),
  installedExtensions: (provider: ProviderKind, accountId: string | null) =>
    invoke<Inventory>("installed_extensions", { provider, accountId }),
  availablePlugins: (provider: ProviderKind, accountId: string | null) =>
    invoke<AvailablePlugin[]>("available_plugins", { provider, accountId }),
  /** Changes one plugin in one account (user scope). Install/enable need `approveCode`. */
  changePlugin: (provider: ProviderKind, accountId: string | null, action: PluginAction, pluginId: string, approveCode: boolean) =>
    invoke<string>("change_plugin", { provider, accountId, action, pluginId, approveCode }),
  /** Saves a share package (dialog); null if cancelled. */
  exportSharePackage: (provider: ProviderKind, accountId: string | null, skills: string[], plugins: string[]) =>
    invoke<string | null>("export_share_package", { provider, accountId, skills, plugins }),
  /** Picks a package and returns its contents for review; null if cancelled. */
  openSharePackage: () => invoke<OpenedPackage | null>("open_share_package"),
  importSharePackage: (provider: ProviderKind, accountId: string | null, path: string, skills: string[], plugins: string[], approveCode: boolean) =>
    invoke<string>("import_share_package", { provider, accountId, path, skills, plugins, approveCode }),
  previewSkill: (sourceDir: string) => invoke<SkillPreview>("preview_skill", { sourceDir }),
  /** Copies a skill folder into one account; refuses if the account already has a skill with that name. */
  installSkill: (provider: ProviderKind, accountId: string | null, sourceDir: string) =>
    invoke<string>("install_skill", { provider, accountId, sourceDir }),
  pluginDetails: (provider: ProviderKind, accountId: string | null, pluginId: string) =>
    invoke<string>("plugin_details", { provider, accountId, pluginId }),
  removeAccount: (id: string) => invoke<void>("remove_account", { id }),
  setDefaultAccount: (id: string) => invoke<void>("set_default_account", { id }),
  listModels: (provider: ProviderKind, accountId: string | null) =>
    invoke<ModelInfo[]>("list_models", { provider, accountId }),
  setAccountModel: (id: string, model: string | null) => invoke<Account>("set_account_model", { id, model }),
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
    launch?: LaunchOptions,
  ) =>
    invoke<SessionRecord>("start_session", {
      workspaceId,
      profileId,
      launch: launch ?? null,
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
  /** Starts a plain shell for a split pane in `cwd` (or the workspace folder); returns its session id. */
  startShell: (
    workspaceId: string,
    cwd: string | null,
    rows: number,
    cols: number,
    onOutput: (seq: number, data: Uint8Array) => void,
    onEvent: (e: SessionEvent) => void,
    hostId: string | null = null,
  ) => invoke<string>("start_shell", { workspaceId, cwd, hostId, rows, cols, onEvent: sessionChannel(onOutput, onEvent) }),
  listSshHosts: () => invoke<SshHost[]>("list_ssh_hosts"),
  addSshHost: (name: string, destination: string, port: number | null) =>
    invoke<SshHost>("add_ssh_host", { name, destination, port }),
  removeSshHost: (id: string) => invoke<void>("remove_ssh_host", { id }),
  stopOrphanShells: (keep: string[]) => invoke<number>("stop_orphan_shells", { keep }),
  sessionBranch: (id: string) => invoke<string | null>("session_branch", { id }),
  sessionCwd: (id: string) => invoke<string>("session_cwd", { id }),
  /** Types `cd` into a shell pane; returns the folder (must exist). */
  sessionCd: (id: string, dir: string) => invoke<string>("session_cd", { id, dir }),
  workspaceBranch: (workspaceId: string) => invoke<string | null>("workspace_branch", { workspaceId }),
  writeSessionInput: (id: string, data: string) => invoke<void>("write_session_input", { id, data }),
  resizeSession: (id: string, rows: number, cols: number) =>
    invoke<void>("resize_session", { id, rows, cols }),
  ackSessionOutput: (id: string, total: number) => invoke<void>("ack_session_output", { id, total }),
  stopSession: (id: string) => invoke<void>("stop_session", { id }),
  pickFolder: () => invoke<string | null>("pick_folder"),
  // `sessionId`: inspect that pane's current folder instead of the workspace folder.
  /** Opens a workspace file (office, audio, video, HTML) in its default app, or reveals it in the file manager. */
  openExternally: (workspaceId: string, path: string, reveal: boolean, sessionId?: string) =>
    invoke<void>("open_externally", { workspaceId, path, reveal, ...(sessionId ? { sessionId } : {}) }),
  /** URL serving an .html file and its folder's assets for the sandboxed in-app preview. */
  listArchiveEntries: (workspaceId: string, path: string, sessionId?: string) =>
    invoke<{ entries: { name: string; size: number; compressedSize: number; dir: boolean }[]; total: number }>(
      "list_archive_entries", { workspaceId, path, ...(sessionId ? { sessionId } : {}) }),
  openFilePreview: (workspaceId: string, path: string, sessionId?: string) =>
    invoke<string>("open_file_preview", { workspaceId, path, ...(sessionId ? { sessionId } : {}) }),
  createWorkspaceEntry: (workspaceId: string, parent: string, name: string, directory: boolean, sessionId?: string) =>
    invoke<string>("create_workspace_entry", { workspaceId, parent, name, directory, ...(sessionId ? { sessionId } : {}) }),
  deleteWorkspaceEntry: (workspaceId: string, path: string, sessionId?: string) =>
    invoke<void>("delete_workspace_entry", { workspaceId, path, ...(sessionId ? { sessionId } : {}) }),
  copyWorkspaceEntry: (from: { workspaceId: string; sessionId?: string; path: string }, workspaceId: string, parent: string, sessionId?: string) =>
    invoke<string>("copy_workspace_entry", {
      fromWorkspaceId: from.workspaceId, fromPath: from.path, ...(from.sessionId ? { fromSessionId: from.sessionId } : {}),
      workspaceId, parent, ...(sessionId ? { sessionId } : {}),
    }),
  listWorkspaceFiles: (workspaceId: string, path: string, sessionId?: string) =>
    invoke<WorkspaceDirectory>("list_workspace_files", { workspaceId, path, ...(sessionId ? { sessionId } : {}) }),
  workspaceHasGit: (workspaceId: string, sessionId?: string) =>
    invoke<boolean>("workspace_has_git", { workspaceId, ...(sessionId ? { sessionId } : {}) }),
  previewWorkspaceAttachment: (workspaceId: string, path: string, sessionId?: string) =>
    invoke<AttachmentPreview>("preview_workspace_attachment", { workspaceId, path, ...(sessionId ? { sessionId } : {}) }),
  listWorkspaceChanges: (workspaceId: string, sessionId?: string) =>
    invoke<WorkspaceChange[] | null>("list_workspace_changes", { workspaceId, ...(sessionId ? { sessionId } : {}) }),
  workspaceChangeDiff: (workspaceId: string, path: string, sessionId?: string) =>
    invoke<string>("workspace_change_diff", { workspaceId, path, ...(sessionId ? { sessionId } : {}) }),
  listSessions: () => invoke<SessionRecord[]>("list_sessions"),
  /** Write-only: no command returns the stored key. */
  setApiKey: (key: string) => invoke<void>("set_api_key", { key }),
  hasApiKey: () => invoke<boolean>("has_api_key"),
  deleteApiKey: () => invoke<void>("delete_api_key"),
  /** Checks the saved key without running the model (lists models). */
  checkApiKey: () => invoke<void>("check_api_key"),
  listProfiles: () => invoke<Profile[]>("list_profiles"),
  /** Opens the native save dialog; resolves with the saved path, or null if cancelled. */
  saveMarkdown: (conversationId: string, messageId: string | null) =>
    invoke<string | null>("save_markdown", { conversationId, messageId }),
  /** Deletes the conversation's records; documents and saved files stay. */
  deleteConversation: (id: string) => invoke<void>("delete_conversation", { id }),
  dataFolder: () => invoke<string>("data_folder"),
  /** Opens a folder picker; resolves with the new export folder, or null if cancelled. */
  exportAllHistory: () => invoke<string | null>("export_all_history"),
  /** `confirm` must be the word DELETE. */
  deleteAllData: (confirm: string) => invoke<void>("delete_all_data", { confirm }),
  hostStatus: () => invoke<HostStatus>("host_status"),
  /** `address` is one address of this machine and a port, e.g. its Tailscale IP. */
  hostStart: (address: string) => invoke<HostStatus>("host_start", { address }),
  hostStop: () => invoke<void>("host_stop"),
  hostPairingCode: (canStop: boolean) => invoke<PairingCode>("host_pairing_code", { canStop }),
  hostRevoke: (id: string) => invoke<void>("host_revoke", { id }),
  /** Newest first. */
  hostAudit: () => invoke<AuditEntry[]>("host_audit"),
  /** Lets paired devices watch a running session; false ends their views at once. */
  setSessionShared: (id: string, shared: boolean) => invoke<void>("set_session_shared", { id, shared }),
  sharedSessions: () => invoke<string[]>("shared_sessions"),
  /** Client side: pairs with another computer's Host using the code and fingerprint shown there. */
  remotePair: (address: string, fingerprint: string, code: string, name: string) =>
    invoke<RemoteHost>("remote_pair", { address, fingerprint, code, name }),
  remoteHosts: () => invoke<RemoteHost[]>("remote_hosts"),
  remoteForget: (id: string) => invoke<void>("remote_forget", { id }),
  remoteSessions: (id: string) => invoke<RemoteSession[]>("remote_sessions", { id }),
  /** Read-only stream: raw output bytes, plus `lagged` and `ended` events. */
  remoteWatch: (id: string, session: string, onOutput: (data: Uint8Array) => void, onEvent: (e: RemoteWatchEvent) => void) => {
    const ch = new Channel<ArrayBuffer | RemoteWatchEvent>();
    ch.onmessage = (m) => (m instanceof ArrayBuffer ? onOutput(new Uint8Array(m)) : onEvent(m));
    return invoke<void>("remote_watch", { id, session, onEvent: ch });
  },
  remoteUnwatch: () => invoke<void>("remote_unwatch"),
  /** Asks the Host to stop the watched session; the answer arrives as a `stop` event. */
  remoteStop: () => invoke<void>("remote_stop"),
  listConversations: (workspaceId: string) => invoke<Conversation[]>("list_conversations", { workspaceId }),
  createConversation: (workspaceId: string, profile: string | null) =>
    invoke<Conversation>("create_conversation", { workspaceId, profile }),
  getConversation: (id: string) => invoke<ConversationDetail>("get_conversation", { id }),
  pickAttachment: () => invoke<string | null>("pick_attachment"),
  previewAttachment: (path: string) => invoke<AttachmentPreview>("preview_attachment", { path }),
  /** Approves the file again: its new content, or a file selected again at `path`. */
  reapproveAttachment: (id: string, path: string, sha256: string) =>
    invoke<void>("reapprove_attachment", { id, path, sha256 }),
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
