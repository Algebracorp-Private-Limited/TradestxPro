"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  AddToWatchlist, FilterBar, MARKET_ACCENT, SourceNote, SymbolCell, crore, f2, n0, pct, tone, useWatchlists, type Filters, type Meta, type Row,
} from "./equity-bits";

type Category = { id: string; label: string; rule: string; unavailable: string | null };
type Data = Meta & { category: string; unavailable: string | null; categories: Category[]; rows: Row[] };

const GROUPS: { name: string; ids: string[] }[] = [
  { name: "Price", ids: ["gainers", "losers"] },
  { name: "Activity", ids: ["volume", "turnover", "unusual_volume", "relative_volume"] },
  { name: "Range", ids: ["high52", "low52", "ath", "atl"] },
  { name: "Gaps & intraday", ids: ["gap_up", "gap_down", "intraday_breakout", "intraday_breakdown"] },
  { name: "Circuits", ids: ["upper_circuit", "lower_circuit"] },
  { name: "Technical", ids: ["bullish_signals", "bearish_signals"] },
  { name: "F&O build-up", ids: ["long_buildup", "short_buildup", "short_covering", "long_unwinding"] },
  { name: "Volatility", ids: ["vol_expansion", "vol_contraction"] },
];
const SIZES = [10, 20, 50, "all"] as const;
const BUILDUP_IDS = ["long_buildup", "short_buildup", "short_covering", "long_unwinding"];
const ALL_PAGE = 100;

/** Header of the category's own measure column. */
function metricLabel(id: string): string {
  if (id === "turnover") return "Turnover";
  if (id === "high52") return "52-wk high";
  if (id === "low52") return "52-wk low";
  if (id === "gap_up" || id === "gap_down") return "Gap";
  if (id === "upper_circuit" || id === "lower_circuit") return "Band hit";
  if (id === "bullish_signals" || id === "bearish_signals") return "MACD hist.";
  if (BUILDUP_IDS.includes(id)) return "Fut. OI chg";
  if (id === "vol_expansion" || id === "vol_contraction") return "ATR ratio";
  return "Rel. volume";
}

/** The category's own measure, shown next to price and change. */
function metric(id: string, r: Row): { label: string; value: string; cls?: string } {
  if (id === "turnover") return { label: "Turnover", value: crore(r.turnover) };
  if (id === "unusual_volume" || id === "relative_volume") return { label: "Rel. volume", value: r.relVol === null ? "—" : `${r.relVol.toFixed(2)}×` };
  if (id === "high52") return { label: "52-wk high", value: f2(r.high52) };
  if (id === "low52") return { label: "52-wk low", value: f2(r.low52) };
  if (id === "gap_up" || id === "gap_down") return { label: "Gap", value: pct(r.gapPct), cls: tone(r.gapPct) };
  if (id === "upper_circuit" || id === "lower_circuit") return { label: "Band hit", value: r.bandHit === "U" ? "Upper" : r.bandHit === "L" ? "Lower" : "—", cls: r.bandHit === "U" ? "text-up" : "text-down" };
  if (id === "bullish_signals" || id === "bearish_signals") return { label: "MACD hist.", value: f2(r.macdHist), cls: tone(r.macdHist) };
  if (BUILDUP_IDS.includes(id))
    return { label: "Fut. OI chg", value: pct(r.futures?.oiChangePct ?? null), cls: tone(r.futures?.oiChangePct ?? null) };
  if (id === "vol_expansion" || id === "vol_contraction") return { label: "ATR ratio", value: r.atrRatio === null ? "—" : `${r.atrRatio.toFixed(2)}×` };
  return { label: "Rel. volume", value: r.relVol === null ? "—" : `${r.relVol.toFixed(2)}×` };
}

export function MarketMovers() {
  const [cat, setCat] = useState("gainers");
  const [size, setSize] = useState<(typeof SIZES)[number]>(10);
  const [offset, setOffset] = useState(0);
  const [f, setF] = useState<Filters>({});
  const [d, setD] = useState<Data | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const lists = useWatchlists();
  const seq = useRef(0);

  const load = useCallback(async () => {
    const my = ++seq.current;
    setBusy(true);
    try {
      const limit = size === "all" ? ALL_PAGE : size;
      const res = await fetch("/api/markets/movers", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ category: cat, filters: f, limit, offset }) });
      const j = await res.json();
      if (my !== seq.current) return;
      if (!res.ok) throw new Error(j.error);
      setD(j);
      setErr(null);
    } catch (e) {
      if (my === seq.current) setErr((e as Error).message || "Could not load market movers.");
    } finally {
      if (my === seq.current) setBusy(false);
    }
  }, [cat, size, f, offset]);

  useEffect(() => {
    Promise.resolve().then(load);
  }, [load]);

  const setFilters = useCallback((x: Filters) => {
    setOffset(0);
    setF(x);
  }, []);
  const byId = new Map((d?.categories ?? []).map((c) => [c.id, c]));
  const current = byId.get(cat);
  const m = metricLabel(cat);
  const page = size === "all" ? ALL_PAGE : size;

  return (
    <section className="space-y-4" aria-label="Market movers">
      <nav aria-label="Mover categories" className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
        {GROUPS.map((g) => (
          <div key={g.name} className="rounded-xl border border-line bg-panel/60 p-2">
            <div className="mb-1 px-1 text-[10px] font-medium uppercase tracking-wide text-muted">{g.name}</div>
            <div className="flex flex-wrap gap-1">
              {g.ids.map((id) => {
                const c = byId.get(id);
                const active = id === cat;
                return (
                  <button
                    key={id} type="button" aria-pressed={active}
                    onClick={() => { setCat(id); setOffset(0); }}
                    title={c?.unavailable ?? c?.rule}
                    className={`rounded-md px-2 py-1 text-xs ${active ? "text-white" : "hover:bg-white/5"} ${c?.unavailable ? "opacity-50" : ""}`}
                    style={active ? { background: MARKET_ACCENT } : undefined}
                  >
                    {c?.label ?? id}
                  </button>
                );
              })}
            </div>
          </div>
        ))}
      </nav>

      <FilterBar f={f} set={setFilters} meta={d} lists={lists} />

      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <h2 className="text-sm font-medium">{current?.label ?? "Market movers"}</h2>
          <p className="text-xs text-muted" data-testid="mover-rule">{current?.rule}</p>
        </div>
        <div className="flex items-center gap-1" role="group" aria-label="How many">
          {SIZES.map((s) => (
            <button
              key={s} type="button" aria-pressed={size === s} onClick={() => { setSize(s); setOffset(0); }}
              className={`rounded-md border px-2 py-1 text-xs ${size === s ? "border-transparent text-white" : "border-line hover:bg-white/5"}`}
              style={size === s ? { background: MARKET_ACCENT } : undefined}
            >
              {s === "all" ? "All" : `Top ${s}`}
            </button>
          ))}
        </div>
      </div>

      {err && <p className="rounded-lg border border-down/40 bg-down/10 p-3 text-sm text-down">{err}</p>}
      {d?.unavailable ? (
        <p className="rounded-xl border border-dashed border-line p-6 text-sm text-muted" data-testid="mover-unavailable">{d.unavailable}</p>
      ) : (
        <div className={`overflow-x-auto rounded-xl border border-line ${busy ? "opacity-70" : ""}`}>
          <table className="w-full min-w-[720px] text-sm">
            <thead className="bg-panel text-left text-[11px] text-muted">
              <tr>
                <th className="px-3 py-2 font-normal">#</th>
                <th className="px-3 py-2 font-normal">Stock</th>
                <th className="px-3 py-2 font-normal">Sector</th>
                <th className="px-3 py-2 text-right font-normal">Close</th>
                <th className="px-3 py-2 text-right font-normal">Change</th>
                <th className="px-3 py-2 text-right font-normal">Volume</th>
                <th className="px-3 py-2 text-right font-normal">{m}</th>
                <th className="px-3 py-2 font-normal"><span className="sr-only">Watchlist</span></th>
              </tr>
            </thead>
            <tbody>
              {d?.rows.map((r, i) => {
                const x = metric(cat, r);
                return (
                  <tr key={r.symbol} className="border-t border-line/60">
                    <td className="px-3 py-2 text-xs text-muted">{(d.offset ?? 0) + i + 1}</td>
                    <td className="max-w-[220px] px-3 py-2"><SymbolCell r={r} /></td>
                    <td className="max-w-[160px] truncate px-3 py-2 text-xs text-soft" title={r.sector ?? undefined}>{r.sector ?? "—"}</td>
                    <td className="px-3 py-2 text-right font-mono tabular-nums">{f2(r.close)}</td>
                    <td className={`px-3 py-2 text-right font-mono tabular-nums ${tone(r.changePct)}`}>{pct(r.changePct)}</td>
                    <td className="px-3 py-2 text-right font-mono tabular-nums text-soft">{n0(r.volume)}</td>
                    <td className={`px-3 py-2 text-right font-mono tabular-nums ${x.cls ?? ""}`}>
                      {x.value}
                      {r.futures && BUILDUP_IDS.includes(cat) && (
                        <div className="text-[10px] text-muted">fut. {pct(r.futures.changePct)} · {r.futures.expiry}</div>
                      )}
                    </td>
                    <td className="px-3 py-2 text-right"><AddToWatchlist r={r} lists={lists} /></td>
                  </tr>
                );
              })}
              {d && !d.rows.length && (
                <tr><td colSpan={8} className="px-3 py-6 text-center text-sm text-muted">No stock meets this rule with the current filters.</td></tr>
              )}
            </tbody>
          </table>
        </div>
      )}

      {d && !d.unavailable && (
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted">
          <span data-testid="mover-count">
            {d.total.toLocaleString("en-IN")} stock{d.total === 1 ? "" : "s"} meet the rule
            {d.rows.length ? ` · showing ${(d.offset + 1).toLocaleString("en-IN")}–${(d.offset + d.rows.length).toLocaleString("en-IN")}` : ""}
          </span>
          {size === "all" && d.total > page && (
            <nav aria-label="Pages" className="flex gap-1">
              <button type="button" disabled={offset === 0} onClick={() => setOffset(Math.max(0, offset - page))} className="rounded-md border border-line px-2 py-1 disabled:opacity-40">← Previous</button>
              <button type="button" disabled={offset + page >= d.total} onClick={() => setOffset(offset + page)} className="rounded-md border border-line px-2 py-1 disabled:opacity-40">Next →</button>
            </nav>
          )}
        </div>
      )}
      <SourceNote meta={d} />
    </section>
  );
}
