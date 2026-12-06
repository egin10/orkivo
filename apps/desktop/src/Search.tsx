import { useEffect, useRef, useState, type ReactNode } from "react";
import { Search as SearchIcon } from "lucide-react";

export type SearchItem = { id: string; label: string; kind: string; icon?: ReactNode; run: () => void };

/** Sidebar search: pages, settings, workspaces, hosts and running agents. Ctrl/⌘+K focuses it. */
export function SearchBox({ items, onOpen }: { items: SearchItem[]; onOpen?: () => void }) {
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        input.current?.focus();
      }
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, []);
  const q = query.trim().toLowerCase();
  const results = (q ? items.filter((item) => `${item.label} ${item.kind}`.toLowerCase().includes(q)) : items).slice(0, 12);
  const choose = (item?: SearchItem) => {
    if (!item) return;
    item.run();
    setQuery("");
    setOpen(false);
    input.current?.blur();
  };
  return (
    <div className="relative mb-2 shrink-0">
      <SearchIcon aria-hidden className="pointer-events-none absolute top-1/2 left-2 size-3.5 -translate-y-1/2 text-muted-foreground" />
      <input ref={input} type="search" role="combobox" aria-label="Search" aria-expanded={open && results.length > 0}
        aria-controls="global-search-results" aria-activedescendant={open && results[active] ? `search-${results[active].id}` : undefined}
        placeholder="Search  Ctrl K" value={query}
        className="h-7 w-full border-2 border-input bg-background pr-2 pl-7 text-xs outline-none focus-visible:border-ring"
        onFocus={() => { setOpen(true); onOpen?.(); }}
        onBlur={() => setOpen(false)}
        onChange={(e) => { setQuery(e.target.value); setActive(0); setOpen(true); }}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown") { e.preventDefault(); setActive((i) => Math.min(i + 1, results.length - 1)); }
          else if (e.key === "ArrowUp") { e.preventDefault(); setActive((i) => Math.max(i - 1, 0)); }
          else if (e.key === "Enter") { e.preventDefault(); choose(results[active]); }
          else if (e.key === "Escape") { setQuery(""); input.current?.blur(); }
        }} />
      {open && results.length > 0 && (
        <ul id="global-search-results" role="listbox" aria-label="Search results"
          className="absolute top-full left-0 z-50 mt-1 max-h-80 w-72 overflow-y-auto border-2 bg-popover py-1 text-popover-foreground shadow-lg">
          {results.map((item, index) => (
            <li key={item.id} id={`search-${item.id}`} role="option" aria-selected={index === active}
              className="flex cursor-pointer items-center gap-2 px-2 py-1 text-xs aria-selected:bg-accent"
              onMouseEnter={() => setActive(index)}
              // mousedown: runs before the input's blur closes the list.
              onMouseDown={(e) => { e.preventDefault(); choose(item); }}>
              <span aria-hidden className="shrink-0 text-muted-foreground [&_svg]:size-3.5">{item.icon}</span>
              <span className="min-w-0 flex-1 truncate">{item.label}</span>
              <span className="shrink-0 text-muted-foreground">{item.kind}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
