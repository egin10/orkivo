// Prevents additional console window on Windows in release, DO NOT REMOVE!!
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    // Approval helper for Chats, started by Claude Code as an MCP server (ADR 0020).
    if std::env::args_os()
        .nth(1)
        .is_some_and(|arg| arg == orkivo_desktop_lib::CHAT_PERMISSION_ARG)
    {
        orkivo_desktop_lib::chat_permission_server();
        return;
    }
    #[cfg(unix)]
    if orkivo_desktop_lib::claude_usage_statusline() {
        return;
    }
    orkivo_desktop_lib::run()
}
