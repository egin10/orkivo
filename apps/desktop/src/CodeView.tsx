import type { ReactNode } from "react";
import {
  ChevronRight, File, FileArchive, FileAudio, FileCode, FileCog, FileImage, FileJson, FileLock, FileSpreadsheet,
  FileTerminal, FileText, FileType, FileVideo, Globe, type LucideIcon,
} from "lucide-react";

// VS Code "Dark+" colours, so the viewer looks like the editor developers already use.
const C = {
  bg: "#1e1e1e", bar: "#252526", fg: "#d4d4d4", gutter: "#858585", line: "#2a2d2e",
  keyword: "#569cd6", control: "#c586c0", string: "#ce9178", number: "#b5cea8", comment: "#6a9955", type: "#4ec9b0",
  added: "rgba(155,185,85,0.2)", removed: "rgba(255,0,0,0.2)", hunk: "rgba(55,148,255,0.12)",
};

const CONTROL = new Set("if else for while do switch case break continue return match loop yield await async try catch finally throw raise import export from use mod pub as in of with".split(" "));
const KEYWORD = new Set("const let var function fn class struct enum impl trait interface type def self this super new delete typeof instanceof void null undefined true false None True False nil static mut ref where extends implements package func go defer chan select public private protected readonly abstract".split(" "));
const HASH_COMMENT = /\.(py|sh|bash|zsh|ya?ml|toml|rb|conf|ini|env|mk)$|(^|\/)(Makefile|Dockerfile)$/;

/** Colours one line: comments, strings, numbers, keywords and capitalised types. shortcut: per-line only (block comments and multi-line strings are not tracked); use a real grammar (e.g. Shiki) if this falls short. */
export function highlight(line: string, path: string): ReactNode[] {
  const hash = HASH_COMMENT.test(path);
  const re = hash
    ? /(#.*$)|("(?:\\.|[^"\\])*"?|'(?:\\.|[^'\\])*'?|`(?:\\.|[^`\\])*`?)|(\b\d[\d_.xXa-fA-F]*\b)|([A-Za-z_$][\w$]*)/g
    : /(\/\/.*$|\/\*.*?(?:\*\/|$)|<!--.*?(?:-->|$))|("(?:\\.|[^"\\])*"?|'(?:\\.|[^'\\])*'?|`(?:\\.|[^`\\])*`?)|(\b\d[\d_.xXa-fA-F]*\b)|([A-Za-z_$][\w$]*)/g;
  const out: ReactNode[] = [];
  let last = 0;
  for (const m of line.matchAll(re)) {
    const i = m.index;
    if (i > last) out.push(line.slice(last, i));
    const [text, comment, string, number, word] = m;
    const color = comment ? C.comment : string ? C.string : number ? C.number
      : word && CONTROL.has(word) ? C.control : word && KEYWORD.has(word) ? C.keyword
      : word && /^[A-Z][a-z]\w*$/.test(word) ? C.type : undefined;
    out.push(color ? <span key={i} style={{ color }}>{text}</span> : text);
    last = i + text.length;
  }
  if (last < line.length) out.push(line.slice(last));
  return out;
}

const ICONS: [RegExp, LucideIcon, string][] = [
  [/\.(html?|xhtml)$/i, Globe, "#e44d26"],
  [/\.(json|jsonc|json5)$/i, FileJson, "#cbcb41"],
  [/\.(tsx?|jsx?|mjs|cjs)$/i, FileCode, "#3178c6"],
  [/\.(rs)$/i, FileCode, "#dea584"],
  [/\.(py|go|java|kt|swift|rb|php|cs|c|h|cpp|hpp|lua|dart|scala|sql|vue|svelte)$/i, FileCode, "#519aba"],
  [/\.(css|scss|sass|less)$/i, FileCode, "#a074c4"],
  [/\.(sh|bash|zsh|fish|ps1|bat|cmd)$/i, FileTerminal, "#89e051"],
  [/\.(toml|ya?ml|ini|conf|cfg|env|properties)$|(^|\/)(Dockerfile|Makefile|\.gitignore|\.editorconfig)$/i, FileCog, "#8a8a8a"],
  [/\.(lock)$|(^|\/)package-lock\.json$/i, FileLock, "#8a8a8a"],
  [/\.(md|mdx|txt|rst|adoc|log)$|(^|\/)(LICENSE|README|CHANGELOG)[^/]*$/i, FileText, "#519aba"],
  [/\.(png|jpe?g|gif|webp|svg|ico|bmp|avif)$/i, FileImage, "#a074c4"],
  [/\.(csv|tsv|xlsx?|ods)$/i, FileSpreadsheet, "#89e051"],
  [/\.(zip|tar|gz|tgz|bz2|xz|7z|rar)$/i, FileArchive, "#e5bc7a"],
  [/\.(ttf|otf|woff2?)$/i, FileType, "#e67e8d"],
  [/\.(mp3|wav|ogg|flac)$/i, FileAudio, "#e5bc7a"],
  [/\.(mp4|webm|mov|mkv)$/i, FileVideo, "#e5bc7a"],
];

/** File icon chosen by extension (or well-known name), coloured like common editor icon themes. */
export function FileIcon({ name, className = "size-4" }: { name: string; className?: string }) {
  const [, Icon, color] = ICONS.find(([re]) => re.test(name)) ?? [null, File, "currentColor"];
  return <Icon aria-hidden className={`shrink-0 ${className}`} style={{ color }} />;
}

/** Editor tab and breadcrumb above the code, like a VS Code editor group. */
function Editor({ path, label, info, children }: { path: string; label: string; info?: string; children: ReactNode }) {
  const parts = path.split("/").filter(Boolean);
  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden border" style={{ background: C.bg, color: C.fg }}>
      <div className="flex shrink-0 items-end text-xs" style={{ background: C.bar }}>
        <span className="flex items-center gap-1.5 border-t-2 border-brand px-3 py-1.5" style={{ background: C.bg }}>
          <FileIcon name={path} className="size-3.5" />
          {parts.at(-1) ?? path}
        </span>
        {info && <span className="ml-auto px-3 py-1.5" style={{ color: C.gutter }}>{info}</span>}
      </div>
      <nav aria-label="Breadcrumb" className="flex shrink-0 flex-wrap items-center gap-0.5 px-3 py-0.5 text-[11px]" style={{ color: C.gutter }}>
        {parts.map((part, i) => (
          <span key={i} className="flex items-center gap-0.5">
            {i > 0 && <ChevronRight aria-hidden className="size-3" />}{part}
          </span>
        ))}
      </nav>
      <pre aria-label={label} className="min-h-0 flex-1 overflow-auto py-1 font-mono text-xs leading-5">{children}</pre>
    </div>
  );
}

const row = "flex hover:bg-[var(--vs-line)]";

export function CodeView({ path, content, info }: { path: string; content: string; info?: string }) {
  return (
    <Editor path={path} label={`Contents of ${path}`} info={info}>
      {content.split("\n").map((line, i) => (
        <div key={i} className={row} style={{ "--vs-line": C.line } as React.CSSProperties}>
          <span aria-hidden className="w-12 shrink-0 select-none pr-4 text-right" style={{ color: C.gutter }}>{i + 1}</span>
          <span className="whitespace-pre pr-4">{highlight(line, path)}</span>
        </div>
      ))}
    </Editor>
  );
}

type DiffLine = { kind: "add" | "del" | "ctx" | "hunk"; text: string; old?: number; new?: number };

/** Unified diff to rows with old/new line numbers; file headers are dropped. */
export function parseDiff(text: string): DiffLine[] {
  const rows: DiffLine[] = [];
  let a = 0, b = 0;
  for (const line of text.split("\n")) {
    const hunk = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(line);
    if (hunk) {
      a = Number(hunk[1]); b = Number(hunk[2]);
      rows.push({ kind: "hunk", text: line });
    } else if (/^(diff --git|index |--- |\+\+\+ |new file|deleted file|similarity|rename |old mode|new mode)/.test(line)) {
      continue;
    } else if (line.startsWith("+")) rows.push({ kind: "add", text: line.slice(1), new: b++ });
    else if (line.startsWith("-")) rows.push({ kind: "del", text: line.slice(1), old: a++ });
    else if (line.startsWith("\\")) rows.push({ kind: "hunk", text: line });
    else if (line || rows.length) rows.push({ kind: "ctx", text: line.slice(1), old: a++, new: b++ });
  }
  while (rows.at(-1)?.kind === "ctx" && !rows.at(-1)!.text) rows.pop();
  return rows;
}

export function DiffView({ path, text }: { path: string; text: string }) {
  const rows = parseDiff(text);
  const added = rows.filter((r) => r.kind === "add").length;
  const removed = rows.filter((r) => r.kind === "del").length;
  return (
    <Editor path={path} label="Diff" info={`+${added} −${removed}`}>
      {rows.map((r, i) => (
        <div key={i} className={row} style={{ "--vs-line": C.line, background: r.kind === "add" ? C.added : r.kind === "del" ? C.removed : r.kind === "hunk" ? C.hunk : undefined } as React.CSSProperties}>
          <span aria-hidden className="w-10 shrink-0 select-none pr-2 text-right" style={{ color: C.gutter }}>{r.old ?? ""}</span>
          <span aria-hidden className="w-10 shrink-0 select-none pr-2 text-right" style={{ color: C.gutter }}>{r.new ?? ""}</span>
          <span className="w-4 shrink-0 select-none" style={{ color: r.kind === "add" ? "#81b88b" : r.kind === "del" ? "#c74e39" : C.gutter }}>
            {r.kind === "add" ? "+" : r.kind === "del" ? "-" : ""}
          </span>
          <span className="whitespace-pre pr-4" style={r.kind === "hunk" ? { color: C.gutter } : undefined}>
            {r.kind === "hunk" ? r.text : highlight(r.text, path)}
          </span>
        </div>
      ))}
    </Editor>
  );
}
