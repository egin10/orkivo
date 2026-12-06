import type { Terminal } from "@xterm/xterm";

export type AgentStatus = "idle" | "working" | "asking";

const SETTLE_MS = 650;
// The spinner/status line: "✻ Thinking… (2s · esc to interrupt)", "(esc to interrupt · ctrl+t …)", "• Working (5s • esc to interrupt)".
const WORK_LINE = /\besc to (?:interrupt|cancel)\b/i;
const INTERRUPTED = /^(?:[⎿■✗!⚠]\s*)?(?:interrupted\b|(?:turn|response|stream) (?:interrupted|cancelled|canceled|failed|disconnected)\b|(?:api|authentication) error\b|error:)/i;
const NEEDS_INPUT = /^(?:would you like to run|do you want to (?:proceed|allow)|allow this action|approval required|choose an option)\b/i;

function readState(terminal: Terminal) {
  const buffer = terminal.buffer.active;
  const recent: string[] = [];
  // Read the live screen even when the user is browsing scrollback.
  // Whole screen: todo lists, the composer box and footer can push the spinner far above the bottom.
  for (let row = buffer.baseY + terminal.rows - 1; row >= buffer.baseY; row--) {
    const line = buffer.getLine(row)?.translateToString(true).trim();
    if (line) recent.push(line);
  }

  const prompt = recent.findIndex((line) => /^[❯›](?:\s|$)/.test(line));
  if (recent.slice(0, 12).some((line) => NEEDS_INPUT.test(line))) return "asking";
  // Skip composer lines so a typed "esc to interrupt" is not mistaken for activity.
  if (recent.some((line) => WORK_LINE.test(line) && !/^[❯›>│]/.test(line))) {
    return "working";
  }
  if (prompt >= 0 && prompt <= 4) {
    // Only inspect nearby rows before the current composer, not earlier conversation history.
    return recent.slice(0, prompt + 5).some((line) => INTERRUPTED.test(line)) ? "interrupted" : "idle";
  }
}

export function watchAgentActivity(terminal: Terminal, report: (status: AgentStatus, finished: boolean) => void) {
  let working = false;
  let interrupted = false;
  let asking = false;
  let disposed = false;
  let timer: number | undefined;

  return {
    observe() {
      if (disposed) return;
      const state = readState(terminal);
      if (state === "asking") {
        window.clearTimeout(timer);
        timer = undefined;
        if (!asking) {
          asking = true;
          report("asking", false);
        }
        return;
      }
      if (state === "working") {
        window.clearTimeout(timer);
        timer = undefined;
        if (!working || asking) {
          if (!working) interrupted = false;
          working = true;
          asking = false;
          report("working", false);
        }
        return;
      }
      if (!working && !asking) return;
      if (state === "interrupted") interrupted = true;
      if (state !== "idle" && state !== "interrupted") {
        window.clearTimeout(timer);
        timer = undefined;
        return;
      }
      timer ??= window.setTimeout(() => {
        timer = undefined;
        const settled = readState(terminal);
        if (settled !== "idle" && settled !== "interrupted") return;
        const finished = working && !asking && !interrupted && settled === "idle";
        working = false;
        asking = false;
        report("idle", finished);
      }, SETTLE_MS);
    },
    interrupt() {
      if (working) interrupted = true;
    },
    dispose() {
      disposed = true;
      window.clearTimeout(timer);
    },
  };
}
