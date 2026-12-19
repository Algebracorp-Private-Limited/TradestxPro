"use client";

// Option underlying finder (OSC-02), shared by the Options page and the option screener. The universe is
// the listed option underlyings from /api/options/underlyings (contract master, live expiries only):
// nothing is hardcoded. Search ranks symbol and company-name matches (lib/options/finder.ts); arrow keys
// move, Enter picks, Escape closes. Recent picks are kept in this browser only.
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { parseRecent, pushRecent, RECENT_KEY, searchUnderlyings, type FinderItem } from "@/lib/options/finder";

type Data = { indices: FinderItem[]; stocks: FinderItem[] };
type Members = { stocks: FinderItem[]; withoutOptions: number };

// The universe depends on the contract master and on today's date (live expiries), so the shared cache is
// reused for at most CACHE_MS and never across a date change.
const CACHE_MS = 10 * 60_000;
let cache: { at: number; day: string; v: Data } | null = null;
const dayNow = () => new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10); // India date
const fresh = () => (cache && Date.now() - cache.at < CACHE_MS && cache.day === dayNow() ? cache.v : null);

const fd = (iso: string) => new Date(iso + "T00:00:00Z").toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "2-digit", timeZone: "UTC" });

function readRecent(): string[] {
  try { return parseRecent(window.localStorage.getItem(RECENT_KEY)); } catch { return []; }
}
function saveRecent(list: string[]) {
  try { window.localStorage.setItem(RECENT_KEY, JSON.stringify(list)); } catch { /* storage unavailable */ }
}

export function UnderlyingFinder({ current, onPick, allowAll = false, compact = false, exchanges }: {
  /** Selected symbol, or null/"" for "all underlyings" (only with allowAll). */
  current: string | null | undefined;
  onPick: (u: FinderItem | null) => void;
  allowAll?: boolean;
  compact?: boolean;
  /** Restrict to these exchanges (e.g. the screener covers the NSE F&O session only). */
  exchanges?: string[];
}) {
  const [open, setOpen] = useState(false);
  const [data, setData] = useState<Data | null>(() => fresh());
  const [err, setErr] = useState(false);
  const [kind, setKind] = useState<"all" | "index" | "stock">("all");
  const [expanded, setExpanded] = useState<string | null>(null);
  const [members, setMembers] = useState<Record<string, Members | "loading">>({});
  const [q, setQ] = useState("");
  const [active, setActive] = useState(0);
  const [recent, setRecent] = useState<string[]>([]);
  const listRef = useRef<HTMLDivElement>(null);
  const listId = useId();

  useEffect(() => {
    if (!open) return;
    Promise.resolve().then(() => setRecent(readRecent()));
    const hit = fresh();
    if (hit) { if (hit !== data) Promise.resolve().then(() => setData(hit)); return; }
    let alive = true;
    fetch("/api/options/underlyings").then((r) => r.json()).then((d) => {
      if (!alive) return;
      if (d.ok) { cache = { at: Date.now(), day: dayNow(), v: { indices: d.indices, stocks: d.stocks } }; setData(cache.v); setErr(false); } else setErr(true);
    }).catch(() => alive && setErr(true));
    return () => { alive = false; };
    // Re-checked on every open: a stale or other-day list is fetched again.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const exKey = exchanges?.join(",") ?? "";
  const view = useMemo<Data | null>(() => {
    if (!data || !exKey) return data;
    const ok = new Set(exKey.split(","));
    return { indices: data.indices.filter((u) => ok.has(u.exchange)), stocks: data.stocks.filter((u) => ok.has(u.exchange)) };
  }, [data, exKey]);
  const all = useMemo(() => (view ? [...view.indices, ...view.stocks] : []), [view]);
  const bySymbol = useMemo(() => new Map(all.map((u) => [u.symbol, u])), [all]);
  const t = q.trim();
  const pool = useMemo(() => all.filter((u) => kind === "all" || u.kind === kind), [all, kind]);
  const results = useMemo(() => (t ? searchUnderlyings(pool, t, 60) : []), [pool, t]);
  const recentItems = useMemo(() => recent.map((s) => bySymbol.get(s)).filter((u): u is FinderItem => Boolean(u) && (kind === "all" || u!.kind === kind)), [recent, bySymbol, kind]);

  // Keyboard order: search results, or (no search) recent + indices + stocks.
  const flat = useMemo(() => {
    if (t) return results;
    const out: FinderItem[] = [...recentItems];
    if (kind !== "stock") out.push(...(view?.indices ?? []));
    if (kind !== "index") out.push(...(view?.stocks ?? []).slice(0, 300));
    return out;
  }, [t, results, recentItems, view, kind]);

  useEffect(() => { Promise.resolve().then(() => setActive(0)); }, [t, kind]);
  useEffect(() => {
    // Scroll only the list (scrollIntoView would also scroll the page sideways on phones).
    const list = listRef.current;
    const el = list?.querySelector<HTMLElement>(`[data-idx="${active}"]`);
    if (!list || !el) return;
    const top = el.offsetTop - list.offsetTop, bottom = top + el.offsetHeight;
    if (top < list.scrollTop) list.scrollTop = top;
    else if (bottom > list.scrollTop + list.clientHeight) list.scrollTop = bottom - list.clientHeight;
  }, [active]);

  const close = () => { setOpen(false); setQ(""); };
  const pick = (u: FinderItem | null) => {
    if (u) { const next = pushRecent(readRecent(), u.symbol); saveRecent(next); setRecent(next); }
    onPick(u);
    close();
  };
  const expand = (sym: string) => {
    setExpanded((e) => (e === sym ? null : sym));
    if (!members[sym]) {
      setMembers((m) => ({ ...m, [sym]: "loading" }));
      fetch(`/api/options/underlyings?index=${encodeURIComponent(sym)}`).then((r) => r.json())
        .then((d) => setMembers((m) => ({ ...m, [sym]: d.ok ? d : { stocks: [], withoutOptions: 0 } })))
        .catch(() => setMembers((m) => ({ ...m, [sym]: { stocks: [], withoutOptions: 0 } })));
    }
  };
  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === "Escape") { e.preventDefault(); close(); }
    else if (e.key === "ArrowDown") { e.preventDefault(); setActive((a) => Math.min(flat.length - 1, a + 1)); }
    else if (e.key === "ArrowUp") { e.preventDefault(); setActive((a) => Math.max(0, a - 1)); }
    else if (e.key === "Enter" && flat[active]) { e.preventDefault(); pick(flat[active]); }
  };

  let idx = 0;
  const row = (u: FinderItem, indent = false, keyed = true) => {
    const i = keyed ? idx++ : -1;
    const on = keyed && i === active;
    return (
      <button key={u.symbol + (indent ? "-m" : "") + (keyed ? "" : "-x") + i} type="button" onClick={() => pick(u)} title={u.name}
        role="option" aria-selected={on} id={keyed ? `${listId}-${i}` : undefined} data-idx={keyed ? i : undefined} data-symbol={u.symbol}
        onMouseEnter={() => keyed && setActive(i)}
        className={`flex w-full items-center justify-between gap-2 rounded-md px-2 py-1.5 text-left text-xs ${indent ? "pl-6" : ""} ${current === u.symbol ? "text-accent" : ""} ${on ? "bg-white/10" : "hover:bg-white/5"}`}>
        <span className="min-w-0 truncate">
          <span className="font-mono font-semibold">{u.symbol}</span> <span className="text-muted">{u.name}</span>
        </span>
        <span className="shrink-0 text-right text-[10px] leading-tight text-muted">
          {u.nearestExpiry ? <span className="block">{fd(u.nearestExpiry)}{u.expiries ? ` · ${u.expiries} exp` : ""}</span> : null}
          <span className="block">{u.lotSize ? `lot ${u.lotSize.toLocaleString("en-IN")} · ` : ""}{u.exchange}</span>
        </span>
      </button>
    );
  };
  const head = (s: string) => <p className="px-2 pb-1 pt-2 text-[10px] font-semibold uppercase tracking-wider text-muted">{s}</p>;
  const label = current ? current : allowAll ? "All underlyings" : "Choose underlying";

  return (
    <div className={`relative ${compact ? "min-w-0" : ""}`}>
      <button type="button" onClick={() => setOpen((o) => !o)} aria-haspopup="dialog" aria-expanded={open} aria-label={`Underlying: ${label}. Change`}
        className={`flex items-center gap-2 rounded-lg border border-line bg-ink text-left hover:border-white/25 ${compact ? "w-full min-w-0 px-2.5 py-1.5" : "px-3 py-1.5"}`}>
        <span className={`truncate font-mono font-semibold ${compact ? "text-xs" : "text-base"} ${current ? "" : "text-soft"}`}>{label}</span>
        <span className="shrink-0 text-xs text-muted">▾ {compact ? "" : "Change"}</span>
      </button>
      {open && (
        <>
          <div className="fixed inset-0 z-40" onClick={close} aria-hidden />
          <div role="dialog" aria-label="Choose underlying" className="fixed inset-x-3 top-16 z-50 flex max-h-[75vh] flex-col sm:absolute sm:inset-x-auto sm:left-0 sm:top-full sm:mt-1 sm:max-h-[70vh] sm:w-[440px] overflow-hidden rounded-xl border border-line bg-panel shadow-2xl">
            <input autoFocus value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={onKey} placeholder="Search symbol or company (e.g. reliance, bank nifty)"
              aria-label="Search underlying" role="combobox" aria-expanded aria-controls={listId} aria-activedescendant={flat.length ? `${listId}-${active}` : undefined}
              className="border-b border-line bg-ink px-3 py-2.5 text-sm focus:outline-none" />
            <div className="flex items-center gap-1 border-b border-line px-2 py-1.5" role="group" aria-label="Underlying type">
              {(["all", "index", "stock"] as const).map((k) => (
                <button key={k} type="button" onClick={() => setKind(k)} aria-pressed={kind === k}
                  className={`rounded-md px-2 py-0.5 text-[11px] ${kind === k ? "bg-accent/15 text-accent" : "text-muted hover:bg-white/5"}`}>
                  {k === "all" ? "All" : k === "index" ? `Indices${view ? ` (${view.indices.length})` : ""}` : `Stocks${view ? ` (${view.stocks.length})` : ""}`}
                </button>
              ))}
              {allowAll && current && (
                <button type="button" onClick={() => pick(null)} className="ml-auto rounded-md px-2 py-0.5 text-[11px] text-accent hover:bg-white/5">Clear — all underlyings</button>
              )}
            </div>
            <div ref={listRef} id={listId} role="listbox" aria-label="Underlyings" className="min-h-0 flex-1 overflow-auto p-1.5">
              {!view && !err && <p className="p-2 text-xs text-muted">Loading listed underlyings…</p>}
              {err && <p className="p-2 text-xs text-down">Could not load the listed underlyings. The contract master may not be synced yet.</p>}
              {view && t && (
                <>
                  {head(`Matches (${results.length})`)}
                  {results.length ? results.map((u) => row(u)) : <p className="px-2 py-1 text-xs text-muted">No listed option underlying matches “{t}”.</p>}
                </>
              )}
              {view && !t && (
                <>
                  {recentItems.length > 0 && (<>{head("Recent")}{recentItems.map((u) => row(u))}</>)}
                  {kind !== "stock" && (
                    <>
                      {head("Index options")}
                      {view.indices.map((u) => {
                        const m = members[u.symbol];
                        return (
                          <div key={u.symbol}>
                            <div className="flex items-center">
                              <div className="min-w-0 flex-1">{row(u)}</div>
                              {u.hasMembers && (
                                <button type="button" onClick={() => expand(u.symbol)} aria-expanded={expanded === u.symbol} className="shrink-0 rounded px-2 py-1 text-[10px] text-accent hover:bg-white/5">
                                  {expanded === u.symbol ? "Hide stocks" : "Stocks ▸"}
                                </button>
                              )}
                            </div>
                            {expanded === u.symbol && (m === "loading" || !m
                              ? <p className="px-6 py-1 text-[11px] text-muted">Loading…</p>
                              : <>
                                  {m.stocks.map((x) => row(x, true, false))}
                                  {m.withoutOptions > 0 && <p className="px-6 py-1 text-[10px] text-muted">{m.withoutOptions} constituent{m.withoutOptions === 1 ? "" : "s"} without listed options</p>}
                                </>)}
                          </div>
                        );
                      })}
                    </>
                  )}
                  {kind !== "index" && (
                    <>
                      {head(`Stock options (${view.stocks.length})`)}
                      {view.stocks.slice(0, 300).map((u) => row(u))}
                      {view.stocks.length > 300 && <p className="px-2 py-1 text-[10px] text-muted">Type to search all {view.stocks.length} stocks.</p>}
                    </>
                  )}
                </>
              )}
            </div>
          </div>
        </>
      )}
    </div>
  );
}
