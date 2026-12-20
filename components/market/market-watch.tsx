"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  AddToWatchlist, FilterBar, MARKET_ACCENT, SourceNote, SymbolCell, crore, f2, n0, pct, tone, useWatchlists, type Filters, type Meta, type Row,
} from "./equity-bits";

type Data = Meta & { sort: string; rows: Row[] };
type ColKey =
  | "sector" | "close" | "change" | "change_pct" | "open" | "high" | "low" | "prev_close" | "volume" | "turnover" | "rel_vol" | "mcap"
  | "high52" | "low52" | "trend" | "fno" | "rsi14";

const COLS: { k: ColKey; label: string; sortable: boolean; title?: string; cell: (r: Row) => React.ReactNode; num?: boolean }[] = [
  { k: "sector", label: "Sector", sortable: true, title: "NSE industry classification from its index lists (NIFTY Total Market first)", cell: (r) => <span className="block max-w-[150px] truncate text-xs text-soft" title={r.sector ?? undefined}>{r.sector ?? "—"}</span> },
  { k: "close", label: "LTP", sortable: true, num: true, title: "Last traded price: the session close (end of day)", cell: (r) => f2(r.close) },
  { k: "change", label: "Chg", sortable: true, num: true, cell: (r) => <span className={tone(r.change)}>{r.change === null ? "—" : `${r.change > 0 ? "+" : ""}${f2(r.change)}`}</span> },
  { k: "change_pct", label: "Chg %", sortable: true, num: true, cell: (r) => <span className={tone(r.changePct)}>{pct(r.changePct)}</span> },
  { k: "open", label: "Open", sortable: true, num: true, cell: (r) => f2(r.open) },
  { k: "high", label: "High", sortable: true, num: true, cell: (r) => f2(r.high) },
  { k: "low", label: "Low", sortable: true, num: true, cell: (r) => f2(r.low) },
  { k: "prev_close", label: "Prev. close", sortable: true, num: true, title: "NSE's previous close (not adjusted on an ex-date)", cell: (r) => f2(r.prevClose) },
  { k: "volume", label: "Volume", sortable: true, num: true, cell: (r) => n0(r.volume) },
  { k: "turnover", label: "Turnover", sortable: true, num: true, title: "Traded value (NSE PR bundle)", cell: (r) => crore(r.turnover) },
  { k: "rel_vol", label: "Rel. vol", sortable: true, num: true, title: "Volume ÷ 20-session average volume", cell: (r) => (r.relVol === null ? "—" : `${r.relVol.toFixed(2)}×`) },
  { k: "mcap", label: "M-cap", sortable: true, num: true, title: "Market capitalisation (NSE PR bundle: issue size × close)", cell: (r) => crore(r.mcap) },
  { k: "high52", label: "52-wk high", sortable: true, num: true, title: "NSE's 52-week high, or our own candles where NSE's is unavailable", cell: (r) => f2(r.high52) },
  { k: "low52", label: "52-wk low", sortable: true, num: true, cell: (r) => f2(r.low52) },
  { k: "trend", label: "Trend", sortable: false, title: "Up: close > EMA20 > EMA50 > EMA200. Down: close < EMA200. Otherwise mixed.", cell: (r) => <span className={r.trend === "up" ? "text-up" : r.trend === "down" ? "text-down" : "text-soft"}>{r.trend ?? "—"}</span> },
  { k: "rsi14", label: "RSI 14", sortable: true, num: true, cell: (r) => (r.rsi === null ? "—" : r.rsi.toFixed(1)) },
  { k: "fno", label: "F&O", sortable: false, cell: (r) => (r.fno ? "Yes" : "—") },
];
const DEFAULT_COLS: ColKey[] = ["sector", "close", "change", "change_pct", "volume", "turnover", "rel_vol", "mcap", "high52", "low52", "trend", "fno"];
const LAYOUT_KEY = "txp.market.watch.layouts.v1";
const PAGE = 100;

type Layout = { name: string; cols: ColKey[] };
function readLayouts(): Layout[] {
  try {
    const v = JSON.parse(localStorage.getItem(LAYOUT_KEY) ?? "[]");
    return Array.isArray(v) ? v.filter((l) => l && typeof l.name === "string" && Array.isArray(l.cols)).slice(0, 10) : [];
  } catch {
    return [];
  }
}
function writeLayouts(l: Layout[]) {
  try {
    localStorage.setItem(LAYOUT_KEY, JSON.stringify(l));
  } catch {
    /* storage unavailable: layouts last for this visit only */
  }
}

export function MarketWatch() {
  const [f, setF] = useState<Filters>({});
  const [sort, setSort] = useState<{ k: string; dir: "asc" | "desc" }>({ k: "mcap", dir: "desc" });
  const [offset, setOffset] = useState(0);
  const [cols, setCols] = useState<ColKey[]>(DEFAULT_COLS);
  const [layouts, setLayouts] = useState<Layout[]>([]);
  const [menu, setMenu] = useState(false);
  const [d, setD] = useState<Data | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const lists = useWatchlists();
  const seq = useRef(0);

  useEffect(() => {
    Promise.resolve().then(() => setLayouts(readLayouts()));
  }, []);

  const load = useCallback(async () => {
    const my = ++seq.current;
    setBusy(true);
    try {
      const res = await fetch("/api/markets/watch", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ filters: f, sort: sort.k, dir: sort.dir, limit: PAGE, offset }) });
      const j = await res.json();
      if (my !== seq.current) return;
      if (!res.ok) throw new Error(j.error);
      setD(j);
      setErr(null);
    } catch (e) {
      if (my === seq.current) setErr((e as Error).message || "Could not load the market watch.");
    } finally {
      if (my === seq.current) setBusy(false);
    }
  }, [f, sort, offset]);

  useEffect(() => {
    Promise.resolve().then(load);
  }, [load]);

  const setFilters = useCallback((x: Filters) => {
    setOffset(0);
    setF(x);
  }, []);
  const clickSort = (k: string) => {
    setOffset(0);
    setSort((s) => (s.k === k ? { k, dir: s.dir === "asc" ? "desc" : "asc" } : { k, dir: k === "symbol" || k === "name" || k === "sector" ? "asc" : "desc" }));
  };
  const shown = COLS.filter((c) => cols.includes(c.k));
  const arrow = (k: string) => (sort.k === k ? (sort.dir === "asc" ? " ▲" : " ▼") : "");
  const saveLayout = () => {
    const name = window.prompt("Name this column layout", `Layout ${layouts.length + 1}`)?.trim().slice(0, 30);
    if (!name) return;
    const next = [...layouts.filter((l) => l.name !== name), { name, cols }].slice(-10);
    setLayouts(next);
    writeLayouts(next);
  };

  return (
    <section className="space-y-4" aria-label="Equity market watch">
      <FilterBar f={f} set={setFilters} meta={d} lists={lists} search />
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <div className="relative">
          <button type="button" aria-expanded={menu} onClick={() => setMenu((m) => !m)} className="rounded-lg border border-line px-2.5 py-1.5 hover:bg-white/5">Columns ▾</button>
          {menu && (
            <div className="absolute left-0 z-20 mt-1 grid w-64 grid-cols-2 gap-1 rounded-xl border border-line bg-panel p-2 shadow-xl">
              {COLS.map((c) => (
                <label key={c.k} className="flex items-center gap-1.5 rounded px-1 py-0.5 hover:bg-white/5">
                  <input type="checkbox" checked={cols.includes(c.k)} onChange={(e) => setCols((x) => (e.target.checked ? COLS.map((y) => y.k).filter((k) => k === c.k || x.includes(k)) : x.filter((k) => k !== c.k)))} />
                  {c.label}
                </label>
              ))}
              <button type="button" onClick={() => setCols(DEFAULT_COLS)} className="col-span-2 mt-1 rounded border border-line px-2 py-1 hover:bg-white/5">Reset to default</button>
            </div>
          )}
        </div>
        <select
          aria-label="Saved layouts" className="rounded-lg border border-line bg-panel px-2 py-1.5" value=""
          onChange={(e) => {
            const l = layouts.find((x) => x.name === e.target.value);
            if (l) setCols(l.cols.filter((k) => COLS.some((c) => c.k === k)));
          }}
        >
          <option value="">Saved layouts{layouts.length ? ` (${layouts.length})` : ""}</option>
          {layouts.map((l) => (
            <option key={l.name} value={l.name}>{l.name}</option>
          ))}
        </select>
        <button type="button" onClick={saveLayout} className="rounded-lg border border-line px-2.5 py-1.5 hover:bg-white/5">Save layout</button>
        {layouts.length > 0 && (
          <button type="button" onClick={() => { setLayouts([]); writeLayouts([]); }} className="rounded-lg px-2 py-1.5 text-muted hover:text-fg">Clear saved</button>
        )}
      </div>

      {err && <p className="rounded-lg border border-down/40 bg-down/10 p-3 text-sm text-down">{err}</p>}
      <div className={`max-h-[70vh] overflow-auto rounded-xl border border-line ${busy ? "opacity-70" : ""}`}>
        <table className="w-full min-w-[900px] text-sm">
          <thead className="sticky top-0 z-10 bg-panel text-left text-[11px] text-muted">
            <tr>
              <th className="px-3 py-2 font-normal">
                <button type="button" onClick={() => clickSort("symbol")} className="hover:text-fg" aria-label="Sort by symbol">Symbol{arrow("symbol")}</button>
              </th>
              {shown.map((c) => (
                <th key={c.k} className={`whitespace-nowrap px-3 py-2 font-normal ${c.num ? "text-right" : ""}`} title={c.title}
                  aria-sort={sort.k === c.k ? (sort.dir === "asc" ? "ascending" : "descending") : undefined}>
                  {c.sortable ? <button type="button" onClick={() => clickSort(c.k)} className="hover:text-fg">{c.label}{arrow(c.k)}</button> : c.label}
                </th>
              ))}
              <th className="px-3 py-2 font-normal"><span className="sr-only">Watchlist</span></th>
            </tr>
          </thead>
          <tbody>
            {d?.rows.map((r) => (
              <tr key={r.symbol} className="border-t border-line/60">
                <td className="max-w-[220px] px-3 py-1.5"><SymbolCell r={r} /></td>
                {shown.map((c) => (
                  <td key={c.k} className={`whitespace-nowrap px-3 py-1.5 ${c.num ? "text-right font-mono tabular-nums" : ""}`}>{c.cell(r)}</td>
                ))}
                <td className="px-3 py-1.5 text-right"><AddToWatchlist r={r} lists={lists} /></td>
              </tr>
            ))}
            {d && !d.rows.length && (
              <tr><td colSpan={shown.length + 2} className="px-3 py-6 text-center text-sm text-muted">No stock matches the filters.</td></tr>
            )}
          </tbody>
        </table>
      </div>
      {d && (
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted">
          <span data-testid="watch-count">
            {d.total.toLocaleString("en-IN")} stocks{d.rows.length ? ` · showing ${(d.offset + 1).toLocaleString("en-IN")}–${(d.offset + d.rows.length).toLocaleString("en-IN")}` : ""}
          </span>
          {d.total > PAGE && (
            <nav aria-label="Pages" className="flex gap-1">
              <button type="button" disabled={offset === 0} onClick={() => setOffset(Math.max(0, offset - PAGE))} className="rounded-md border border-line px-2 py-1 disabled:opacity-40">← Previous</button>
              <button type="button" disabled={offset + PAGE >= d.total} onClick={() => setOffset(offset + PAGE)} className="rounded-md border border-line px-2 py-1 disabled:opacity-40" style={{ borderColor: MARKET_ACCENT }}>Next →</button>
            </nav>
          )}
        </div>
      )}
      <SourceNote meta={d} />
    </section>
  );
}
