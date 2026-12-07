import { useEffect, useRef, useState, type ReactNode } from "react";

/** Small Markdown subset for chat replies: headings, lists, quotes, code blocks, tables, rules, bold, italic,
 * inline code and http(s) links. Text is never parsed as HTML. */
export function Markdown({ text }: { text: string }) {
  const blocks: ReactNode[] = [];
  const lines = text.replace(/\r\n/g, "\n").split("\n");
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    const fence = /^\s*```\s*([\w+-]*)/.exec(line);
    if (fence) {
      const code: string[] = [];
      i++;
      while (i < lines.length && !/^\s*```/.test(lines[i])) code.push(lines[i++]);
      // Older replies glued the next text to the closing fence ("```Plan: ..."); keep that text.
      const rest = i < lines.length ? lines[i].replace(/^\s*```/, "") : "";
      if (rest.trim()) lines[i] = rest; else i++;
      const spec = /^chart(js)?$/i.test(fence[1]) ? chartSpec(code.join("\n")) : null;
      blocks.push(spec ? <Chart key={blocks.length} spec={spec} /> : <CodeBlock key={blocks.length} lang={fence[1]} code={code.join("\n")} />);
      continue;
    }
    if (isRow(line) && i + 1 < lines.length && SEPARATOR.test(lines[i + 1])) {
      const head = cells(line);
      const align = cells(lines[i + 1]).map((c) => (c.endsWith(":") ? (c.startsWith(":") ? "center" : "right") : "left") as "left" | "center" | "right");
      i += 2;
      const rows: string[][] = [];
      while (i < lines.length && isRow(lines[i])) rows.push(cells(lines[i++]));
      blocks.push(
        <div key={blocks.length} className="my-3 overflow-x-auto rounded-lg border">
          <table className="w-full border-collapse text-sm">
            <thead className="bg-muted/60"><tr>{head.map((h, n) => <th key={n} style={{ textAlign: align[n] }} className="border-b px-3 py-2 font-semibold">{inline(h)}</th>)}</tr></thead>
            <tbody>{rows.map((r, y) => <tr key={y} className="border-b last:border-0">{head.map((_, n) => <td key={n} style={{ textAlign: align[n] }} className="px-3 py-2 align-top">{inline(r[n] ?? "")}</td>)}</tr>)}</tbody>
          </table>
        </div>,
      );
      continue;
    }
    if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(line)) {
      blocks.push(<hr key={blocks.length} className="my-4 border-border" />);
      i++;
      continue;
    }
    const heading = /^(#{1,4})\s+(.*)$/.exec(line);
    if (heading) {
      const size = ["text-xl", "text-lg", "text-base", "text-sm"][heading[1].length - 1];
      blocks.push(<p key={blocks.length} role="heading" aria-level={heading[1].length} className={`mt-3 mb-1 font-semibold ${size}`}>{inline(heading[2])}</p>);
      i++;
      continue;
    }
    if (/^\s*([-*+]|\d+[.)])\s+/.test(line)) {
      const ordered = /^\s*\d/.test(line);
      const items: string[] = [];
      while (i < lines.length && /^\s*([-*+]|\d+[.)])\s+/.test(lines[i])) items.push(lines[i++].replace(/^\s*([-*+]|\d+[.)])\s+/, ""));
      const List = ordered ? "ol" : "ul";
      blocks.push(<List key={blocks.length} className={`my-1 space-y-0.5 pl-6 ${ordered ? "list-decimal" : "list-disc"}`}>{items.map((item, n) => <li key={n}>{inline(item)}</li>)}</List>);
      continue;
    }
    if (/^\s*>/.test(line)) {
      const quote: string[] = [];
      while (i < lines.length && /^\s*>/.test(lines[i])) quote.push(lines[i++].replace(/^\s*>\s?/, ""));
      blocks.push(<blockquote key={blocks.length} className="my-2 border-l-4 pl-3 text-muted-foreground">{inline(quote.join(" "))}</blockquote>);
      continue;
    }
    if (!line.trim()) { i++; continue; }
    const para: string[] = [];
    while (i < lines.length && lines[i].trim() && !/^\s*(```|#{1,4}\s|[-*+]\s|\d+[.)]\s|>|\|)/.test(lines[i])) para.push(lines[i++]);
    if (para.length === 0) para.push(lines[i++]);
    blocks.push(<p key={blocks.length} className="my-1.5 whitespace-pre-wrap break-words">{inline(para.join("\n"))}</p>);
  }
  return <>{blocks}</>;
}

const SEPARATOR = /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/;
const isRow = (line: string) => /^\s*\|.*\|\s*$/.test(line);
/** Cells of a `| a | b |` row; `\|` stays a literal bar. */
const cells = (line: string) => line.trim().replace(/^\||\|$/g, "").split(/(?<!\\)\|/).map((c) => c.trim().replace(/\\\|/g, "|"));

const CHART_TYPES = ["bar", "line", "pie", "doughnut", "polarArea", "radar", "scatter", "bubble"];
const MAX_POINTS = 5000;
/** Orkivo palette (index.css --chart-1..5 and Claude orange) for datasets without colours. */
const PALETTE = ["#B9A0E8", "#E694A8", "#73C7BD", "#8DAFE8", "#E5BC7A", "#D97757"];
type ChartSpec = { type: string; data: { labels?: unknown[]; datasets: { data: unknown[]; [k: string]: unknown }[] }; options?: Record<string, unknown> };

/** A Chart.js config written as JSON by the AI. Plain data only: JSON has no functions, and
 * anything malformed or too large returns null so the block shows as code instead. */
export function chartSpec(text: string): ChartSpec | null {
  let v: unknown;
  try { v = JSON.parse(text); } catch { return null; }
  const spec = v as ChartSpec;
  if (!spec || typeof spec !== "object" || !CHART_TYPES.includes(spec.type)) return null;
  const sets = spec.data?.datasets;
  if (!Array.isArray(sets) || sets.length === 0 || sets.some((d) => !d || !Array.isArray(d.data))) return null;
  if (sets.reduce((n, d) => n + d.data.length, 0) > MAX_POINTS) return null;
  if (spec.data.labels !== undefined && !Array.isArray(spec.data.labels)) return null;
  if (spec.options !== undefined && (typeof spec.options !== "object" || spec.options === null || Array.isArray(spec.options))) return null;
  return spec;
}

function Chart({ spec }: { spec: ChartSpec }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let chart: { destroy: () => void } | undefined;
    let cancelled = false;
    // Loaded only when a reply has a chart, so ordinary chats stay light.
    void import("chart.js/auto").then(({ default: ChartJS }) => {
      if (cancelled || !canvas.current) return;
      const style = getComputedStyle(document.documentElement);
      ChartJS.defaults.color = style.getPropertyValue("--muted-foreground").trim() || "#888";
      ChartJS.defaults.borderColor = style.getPropertyValue("--border").trim() || "#444";
      const round = ["pie", "doughnut", "polarArea"].includes(spec.type);
      const datasets = spec.data.datasets.map((d, i) => ({
        ...(round
          ? { backgroundColor: d.data.map((_, j) => PALETTE[j % PALETTE.length]) }
          : { backgroundColor: PALETTE[i % PALETTE.length], borderColor: PALETTE[i % PALETTE.length] }),
        ...d,
      }));
      try {
        chart = new ChartJS(canvas.current, { type: spec.type, data: { ...spec.data, datasets }, options: { responsive: true, maintainAspectRatio: false, ...spec.options } } as never);
      } catch { setFailed(true); }
    }, () => setFailed(true));
    return () => { cancelled = true; chart?.destroy(); };
  }, [spec]);
  if (failed) return <CodeBlock lang="chart" code={JSON.stringify(spec, null, 2)} />;
  return (
    <figure className="my-3 h-72 rounded-lg border bg-card p-3">
      <canvas ref={canvas} role="img" aria-label={`${spec.type} chart`} />
    </figure>
  );
}

function CodeBlock({ lang, code }: { lang: string; code: string }) {
  const [copied, setCopied] = useState(false);
  const copy = () => void navigator.clipboard.writeText(code).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1500); });
  return (
    <div className="my-3 overflow-hidden rounded-lg border bg-muted">
      <div className="flex items-center justify-between border-b px-3 py-1.5 text-xs text-muted-foreground">
        <span>{lang || "code"}</span>
        <button type="button" onClick={copy} className="cursor-pointer hover:text-foreground">{copied ? "Copied" : "Copy"}</button>
      </div>
      <pre className="overflow-x-auto p-3 font-mono text-xs leading-relaxed">{code}</pre>
    </div>
  );
}

const INLINE = /(`[^`]+`|\*\*[^*]+\*\*|__[^_]+__|\*[^*\s][^*]*\*|\[[^\]]+\]\((https?:\/\/[^)\s]+)\))/g;

function inline(text: string): ReactNode[] {
  const out: ReactNode[] = [];
  let last = 0;
  for (const m of text.matchAll(INLINE)) {
    if (m.index > last) out.push(text.slice(last, m.index));
    const t = m[0];
    const key = out.length;
    if (t.startsWith("`")) out.push(<code key={key} className="rounded bg-muted px-1 py-0.5 font-mono text-[0.9em]">{t.slice(1, -1)}</code>);
    else if (t.startsWith("**") || t.startsWith("__")) out.push(<strong key={key}>{t.slice(2, -2)}</strong>);
    else if (t.startsWith("*")) out.push(<em key={key}>{t.slice(1, -1)}</em>);
    else {
      const label = t.slice(1, t.indexOf("]("));
      out.push(<a key={key} href={m[2]} target="_blank" rel="noreferrer" className="underline underline-offset-2">{label}</a>);
    }
    last = m.index + t.length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}
