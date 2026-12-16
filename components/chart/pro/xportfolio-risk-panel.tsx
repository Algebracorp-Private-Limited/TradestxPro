"use client";

import { useEffect, useMemo, useState } from "react";
import { useJson } from "./use-chart-vision";
import { fmtInr } from "@/lib/xchart-pro/gamma/exposure";
import {
  checkLimits, checkLimitsInput, holdingFromPaper, journalSummary, LIMIT_LABEL, MAX_HOLDINGS, portfolioRisk, type DailyBar, type Holding, type Limits, type PaperFill,
} from "@/lib/xchart-pro/risk/portfolio";

const MANUAL = "txp.xpro.portfolioManual.v1";
const LIMITS = "txp.xpro.riskLimits.v1";
const RED = "#E11D48";
type Paper = { ok: boolean; positions: { instrument: string; qty: number; mark: number | null; markDate: string | null }[]; fills: PaperFill[] };
type Manual = { symbol: string; qty: number };
const inr = (v: number | null | undefined) => (v === null || v === undefined || !Number.isFinite(v) ? "—" : fmtInr(v));
const pc = (v: number | null | undefined, d = 1) => (v === null || v === undefined || !Number.isFinite(v) ? "—" : `${(v * 100).toFixed(d)}%`);

function load<T>(key: string, check: (x: unknown) => T | null, fallback: T): T {
  try { return check(JSON.parse(localStorage.getItem(key) ?? "null")) ?? fallback; } catch { return fallback; }
}
const checkManual = (x: unknown): Manual[] | null =>
  Array.isArray(x) && x.length <= MAX_HOLDINGS && x.every((m) => m && typeof m === "object" && Object.keys(m).sort().join(",") === "qty,symbol" && typeof m.symbol === "string" && /^NSE:[A-Z0-9&.-]{1,30}$/.test(m.symbol) && Number.isInteger(m.qty) && m.qty !== 0 && Math.abs(m.qty) <= 1e8) ? (x as Manual[]) : null;

/** Daily closes for each symbol (one bars request per symbol). */
function useHistories(symbols: string[]) {
  const key = symbols.join("|");
  const [state, setState] = useState<{ key: string; h: Record<string, DailyBar[]>; failed: string[] } | null>(null);
  useEffect(() => {
    if (!key || state?.key === key) return;
    let gone = false;
    Promise.all(key.split("|").map((s) => fetch(`/api/charts/bars?symbol=${encodeURIComponent(s)}&tf=1D`).then((r) => r.json()).then((j) => ({ s, bars: Array.isArray(j?.bars) ? (j.bars as DailyBar[]).map((b) => ({ t: b.t, c: b.c })) : null }), () => ({ s, bars: null }))))
      .then((xs) => { if (!gone) setState({ key, h: Object.fromEntries(xs.filter((x) => x.bars).map((x) => [x.s, x.bars!])), failed: xs.filter((x) => !x.bars).map((x) => x.s) }); });
    return () => { gone = true; };
  }, [key, state?.key]);
  const cur = key && state?.key === key ? state : null;
  return { history: cur?.h ?? {}, failed: cur?.failed ?? [], loading: !!key && !cur };
}

/** XPortfolio Risk Manager (B.65): exposure, VaR / ES, risk contributions, stress tests and limits. Monitoring only. */
export function XPortfolioRiskPanel({ symbol, initialTab = "risk", onClose }: { symbol: string | null; initialTab?: "risk" | "journal"; onClose(): void }) {
  const [tab, setTab] = useState<"risk" | "journal">(initialTab);
  const [manual, setManual] = useState<Manual[]>([]);
  const [limits, setLimits] = useState<Limits>({});
  const [usePaper, setUsePaper] = useState(true);
  const [form, setForm] = useState({ symbol: symbol && /^NSE:/.test(symbol) ? symbol : "", qty: "" });
  const [win, setWin] = useState(250);
  const [msg, setMsg] = useState<string | null>(null);
  useEffect(() => {
    const m = load(MANUAL, checkManual, [] as Manual[]), l = load(LIMITS, (x) => { const c = checkLimitsInput(x); return c.ok ? c.limits : null; }, {} as Limits);
    Promise.resolve().then(() => { setManual(m); setLimits(l); });
  }, []);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    globalThis.addEventListener("keydown", onKey);
    return () => globalThis.removeEventListener("keydown", onKey);
  }, [onClose]);
  const paper = useJson<Paper>("/api/intelligence/paper");
  const paperHoldings = useMemo(() => (usePaper && paper.data?.positions ? paper.data.positions.map((p) => holdingFromPaper(p)).filter((h): h is Holding => !!h) : []), [paper.data, usePaper]);
  const symbols = useMemo(() => [...new Set([...paperHoldings.map((h) => h.symbol), ...manual.map((m) => m.symbol)].filter((s): s is string => !!s))].sort(), [paperHoldings, manual]);
  const { history, failed, loading } = useHistories(symbols);
  const holdings = useMemo<Holding[]>(() => {
    const last = (s: string) => { const b = history[s]; return b && b.length ? b[b.length - 1].c : null; };
    return [
      ...paperHoldings.map((h) => (h.kind === "equity" && h.mark === null && h.symbol ? { ...h, mark: last(h.symbol) } : h)),
      ...manual.map((m, i): Holding => ({ id: `manual:${i}:${m.symbol}`, label: m.symbol.slice(4), kind: "equity", qty: m.qty, mark: last(m.symbol), symbol: m.symbol, source: "manual" })),
    ];
  }, [paperHoldings, manual, history]);
  const risk = useMemo(() => (holdings.length && !loading ? portfolioRisk(holdings, history, { window: win }) : null), [holdings, history, loading, win]);
  const r = risk?.status === "ok" ? risk.value : null;
  const lbl = (id: string) => r?.exposure.rows.find((x) => x.id === id)?.label ?? id;
  const breaches = useMemo(() => (r ? checkLimits(r, limits) : []), [r, limits]);
  const journal = useMemo(() => journalSummary(paper.data?.fills ?? []), [paper.data]);
  const saveManual = (next: Manual[]) => { setManual(next); try { localStorage.setItem(MANUAL, JSON.stringify(next)); } catch {} };
  const saveLimits = (next: Limits) => { setLimits(next); try { localStorage.setItem(LIMITS, JSON.stringify(next)); } catch {} };
  const add = () => {
    const s = form.symbol.trim().toUpperCase(), q = Number(form.qty);
    const sym = s.startsWith("NSE:") ? s : `NSE:${s}`;
    const next = checkManual([...manual, { symbol: sym, qty: q }]);
    if (!next) return setMsg("Enter an NSE symbol and a non-zero whole quantity (negative for a short).");
    saveManual(next); setForm({ ...form, qty: "" }); setMsg(null);
  };
  const setLimit = (k: keyof Limits, raw: string) => {
    const v = raw.trim() === "" ? null : Number(raw) / (k === "maxPositionShare" ? 100 : 1);
    const c = checkLimitsInput({ ...limits, [k]: v });
    if (!c.ok) return setMsg(`Limit not saved: ${c.error}`);
    saveLimits(c.limits); setMsg(null);
  };
  const sel = "h-7 rounded-md border border-line bg-panel-2 px-1.5 text-xs";
  const btn = "h-7 rounded-md border border-line px-2.5 hover:border-accent disabled:opacity-40";
  const tabBtn = (id: "risk" | "journal", label: string) => <button role="tab" aria-selected={tab === id} onClick={() => setTab(id)} className={`h-7 rounded-md px-3 ${tab === id ? "bg-white/[0.08] text-white" : "text-muted hover:text-white"}`}>{label}</button>;
  const paperNote = paper.error ? `Paper account unavailable: ${paper.error}` : paper.loading ? "Loading the paper account…" : null;
  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-black/60 p-2 sm:p-4" onClick={onClose}>
      <div role="dialog" aria-modal="true" aria-label="XPortfolio Risk Manager" data-testid="xportfolio-panel" onClick={(e) => e.stopPropagation()}
        className="flex max-h-[92vh] w-full max-w-6xl flex-col overflow-hidden rounded-2xl border border-line bg-panel shadow-2xl">
        <div className="flex items-start gap-3 border-b border-line px-4 py-3">
          <div className="min-w-0 flex-1">
            <h2 className="text-base font-semibold"><span style={{ color: RED }}>XPortfolio</span> Risk Manager</h2>
            <p className="text-xs text-muted">Exposure, historical and parametric VaR, correlation-aware risk and your limits. Monitoring only: nothing here places, changes or blocks an order.</p>
          </div>
          <button onClick={onClose} aria-label="Close" className="grid h-8 w-8 place-items-center rounded-md text-muted hover:bg-white/[0.06] hover:text-white">✕</button>
        </div>
        <div role="tablist" className="flex flex-wrap items-center gap-1 border-b border-line px-4 py-1.5 text-xs">{tabBtn("risk", "Portfolio risk")}{tabBtn("journal", "Trade journal")}</div>
        <div className="min-h-0 flex-1 space-y-3 overflow-auto p-4 text-xs">
          {tab === "journal" ? (
            <section data-testid="xportfolio-journal" className="space-y-1.5">
              {paperNote ? <p data-testid="xportfolio-unavailable" className="text-soft">{paperNote}</p> : (<>
                <div className="grid gap-2 sm:grid-cols-4">
                  {[["Fills", String(journal.fills)], ["Closing fills (won / lost)", `${journal.closing} (${journal.wins} / ${journal.losses})`], ["Realised P&L", inr(journal.realized)], ["Costs paid", inr(journal.costs)], ["Average winning close", inr(journal.averageWin)], ["Average losing close", inr(journal.averageLoss)]].map(([k, v]) => (
                    <div key={k} className="rounded-md border border-line p-2"><div className="text-muted">{k}</div><div className="text-sm font-medium tabular-nums">{v}</div></div>
                  ))}
                </div>
                <div className="overflow-x-auto"><table className="w-full min-w-[480px] whitespace-nowrap text-xs">
                  <thead><tr className="text-left text-muted"><th className="py-1 pr-2 font-normal">Instrument</th><th className="px-2 text-right font-normal">Fills</th><th className="px-2 text-right font-normal">Realised</th><th className="px-2 text-right font-normal">Costs</th></tr></thead>
                  <tbody>{journal.byInstrument.map((x) => <tr key={x.instrument} className="border-t border-line"><td className="py-0.5 pr-2">{x.instrument}</td><td className="px-2 text-right tabular-nums">{x.fills}</td><td className={`px-2 text-right tabular-nums ${x.realized < 0 ? "text-down" : x.realized > 0 ? "text-up" : ""}`}>{inr(x.realized)}</td><td className="px-2 text-right tabular-nums">{inr(x.costs)}</td></tr>)}</tbody>
                </table></div>
                {!journal.fills && <p className="text-soft">No paper fills yet. Place paper orders from Paper Trading to build a journal.</p>}
                <p className="text-muted">{journal.note}</p>
              </>)}
            </section>
          ) : (<>
            <section className="space-y-1.5 rounded-md border border-line p-2">
              <div className="flex flex-wrap items-center gap-2 text-muted">
                <span className="font-medium text-soft">Positions</span>
                <label className="inline-flex items-center gap-1"><input type="checkbox" checked={usePaper} onChange={(e) => setUsePaper(e.target.checked)} /> Paper account</label>
                <span className="ml-2">Add</span>
                <input aria-label="Symbol" placeholder="NSE:SYMBOL" className={`${sel} w-32`} value={form.symbol} onChange={(e) => setForm({ ...form, symbol: e.target.value })} />
                <input aria-label="Quantity" placeholder="qty (− short)" inputMode="numeric" className={`${sel} w-24`} value={form.qty} onChange={(e) => setForm({ ...form, qty: e.target.value })} />
                <button className={btn} onClick={add}>Add holding</button>
                <button className={btn} onClick={() => saveManual([])} disabled={!manual.length}>Clear manual</button>
                <label className="ml-auto inline-flex items-center gap-1">Window
                  <select aria-label="Window" className={sel} value={win} onChange={(e) => setWin(Number(e.target.value))}>{[60, 120, 250, 500].map((w) => <option key={w} value={w}>{w} sessions</option>)}</select>
                </label>
              </div>
              {usePaper && paperNote && <p className="text-muted">{paperNote}</p>}
              {failed.length > 0 && <p className="text-muted">No daily history for: {failed.join(", ")}.</p>}
            </section>
            {!holdings.length ? <p data-testid="xportfolio-unavailable" className="text-soft">No positions. Use the paper account or add holdings to see their risk.</p>
              : loading ? <p className="text-muted">Loading daily prices…</p>
                : risk && risk.status !== "ok" ? <p data-testid="xportfolio-unavailable" className="text-soft">{risk.reason}</p>
                  : r && (<>
                    <section data-testid="xportfolio-exposure" className="space-y-1">
                      <div className="flex flex-wrap gap-x-4 gap-y-0.5"><span className="font-medium">Exposure</span><span>Gross <b>{inr(r.exposure.gross)}</b></span><span>Net <b>{inr(r.exposure.net)}</b></span><span>Long {inr(r.exposure.long)} · Short {inr(r.exposure.short)}</span><span>Largest position {pc(r.exposure.largestShare)} of gross</span><span>Effective number of positions {r.exposure.effectiveN.toFixed(1)}</span></div>
                      <div className="overflow-x-auto"><table className="w-full min-w-[760px] whitespace-nowrap text-xs">
                        <thead><tr className="text-left text-muted"><th className="py-1 pr-2 font-normal">Position</th><th className="px-2 font-normal">Source</th><th className="px-2 text-right font-normal">Quantity</th><th className="px-2 text-right font-normal">Mark</th><th className="px-2 text-right font-normal">Exposure</th><th className="px-2 text-right font-normal">Share of gross</th><th className="px-2 text-right font-normal">Risk contribution</th><th className="px-2 text-right font-normal">Annual vol</th><th className="px-2 font-normal">Note</th><th /></tr></thead>
                        <tbody>{r.exposure.rows.map((x) => { const a = r.assets.find((y) => y.id === x.id); const mi = x.source === "manual" ? Number(x.id.split(":")[1]) : -1; return (
                          <tr key={x.id} className="border-t border-line"><td className="py-0.5 pr-2">{x.label}</td><td className="px-2 text-muted">{x.source}</td><td className="px-2 text-right tabular-nums">{x.qty.toLocaleString("en-IN")}</td><td className="px-2 text-right tabular-nums">{x.mark?.toFixed(2) ?? "—"}</td><td className="px-2 text-right tabular-nums">{inr(x.exposure)}</td><td className="px-2 text-right tabular-nums">{x.included ? pc(x.share) : "—"}</td><td className="px-2 text-right tabular-nums">{a ? pc(a.contribution) : "—"}</td><td className="px-2 text-right tabular-nums">{a ? pc(a.annualVol) : "—"}</td><td className="px-2 text-muted">{x.reason ?? ""}</td>
                            <td>{mi >= 0 && <button aria-label={`Remove ${x.label}`} className="px-1 text-muted hover:text-down" onClick={() => saveManual(manual.filter((_, k) => k !== mi))}>✕</button>}</td></tr>
                        ); })}</tbody>
                      </table></div>
                      <p className="text-muted">Risk contribution: each position&apos;s share of the portfolio variance (Euler), using the sample covariance; the shares add up to 100% and a hedge can be negative.</p>
                    </section>
                    <section data-testid="xportfolio-tails" className="space-y-1">
                      <div className="font-medium">One-day loss estimates <span className="font-normal text-muted">· {r.window.returns} sessions {r.window.from} to {r.window.to}; losses as positive rupees</span></div>
                      <div className="overflow-x-auto"><table className="w-full min-w-[620px] whitespace-nowrap text-xs">
                        <thead><tr className="text-left text-muted"><th className="py-1 pr-2 font-normal">Method</th>{r.historical.map((t) => <th key={t.confidence} className="px-2 text-right font-normal" colSpan={2}>{Math.round(t.confidence * 100)}%: VaR · ES</th>)}</tr></thead>
                        <tbody>
                          {([["Historical simulation", r.historical], ["Parametric normal", r.parametric]] as const).map(([name, ts]) => (
                            <tr key={name} className="border-t border-line"><td className="py-0.5 pr-2">{name}</td>{ts.map((t) => [<td key={`v${t.confidence}`} className="px-2 text-right tabular-nums">{inr(t.var)} <span className="text-muted">({pc(t.varPct, 2)})</span></td>, <td key={`e${t.confidence}`} className="px-2 text-right tabular-nums">{inr(t.es)} <span className="text-muted">({pc(t.esPct, 2)})</span></td>])}</tr>
                          ))}
                        </tbody>
                      </table></div>
                      <p className="text-muted">Daily P&amp;L standard deviation {inr(r.daily.sd)}. With every correlation at +1 it would be {inr(r.diversification.allCorrelatedSd)} (long and short legs would offset fully); with every correlation at 0, {inr(r.diversification.uncorrelatedSd)}.{r.topPairs.length ? ` Most correlated pairs: ${r.topPairs.map((p) => `${lbl(p.a)} / ${lbl(p.b)} ρ ${p.rho.toFixed(2)}`).join(" · ")}.` : ""}</p>
                    </section>
                    <section data-testid="xportfolio-stress" className="space-y-1">
                      <div className="font-medium">Stress tests</div>
                      <div className="grid gap-1 sm:grid-cols-2">{r.stress.map((s) => <div key={s.id} className="flex justify-between gap-2 rounded-md border border-line px-2 py-1"><span className="text-soft">{s.label}</span><b className={`shrink-0 whitespace-nowrap tabular-nums ${s.pnl < 0 ? "text-down" : "text-up"}`}>{inr(s.pnl)}</b></div>)}</div>
                    </section>
                    <section data-testid="xportfolio-limits" className="space-y-1.5 rounded-md border p-2" style={{ borderColor: breaches.some((b) => b.state === "breach") ? `${RED}88` : undefined }}>
                      <div className="font-medium">Your limits <span className="font-normal text-muted">· stored in this browser; breaches are shown here, no order is blocked</span></div>
                      <div className="flex flex-wrap gap-2 text-muted">
                        {(Object.keys(LIMIT_LABEL) as (keyof Limits)[]).map((k) => {
                          const pctK = k === "maxPositionShare", v = limits[k];
                          return <label key={k} className="inline-flex items-center gap-1">{LIMIT_LABEL[k]}{pctK ? " (%)" : k === "maxPairCorrelation" ? " (ρ)" : " (₹)"}
                            <input aria-label={LIMIT_LABEL[k]} inputMode="decimal" className={`${sel} w-24`} defaultValue={v === undefined || v === null ? "" : String(pctK ? v * 100 : v)} onBlur={(e) => setLimit(k, e.target.value)} /></label>;
                        })}
                      </div>
                      {breaches.length ? <ul className="space-y-0.5">{breaches.map((b) => (
                        <li key={b.id} className={b.state === "breach" ? "text-down" : "text-gold"}><b>{b.state === "breach" ? "Breach" : "Near limit"}:</b> {b.label} {b.id === "maxPositionShare" ? pc(b.value) : b.id === "maxPairCorrelation" ? b.value.toFixed(2) : inr(b.value)} against {b.id === "maxPositionShare" ? pc(b.limit) : b.id === "maxPairCorrelation" ? b.limit.toFixed(2) : inr(b.limit)}</li>
                      ))}</ul> : <p className="text-soft">{Object.keys(limits).length ? "Within every limit you set." : "No limits set."}</p>}
                    </section>
                    <ul className="list-disc space-y-0.5 pl-4 text-muted">{r.notes.map((n) => <li key={n}>{n}</li>)}<li>Research tool only; not investment advice.</li></ul>
                  </>)}
          </>)}
          {msg && <p role="status" className="text-gold">{msg}</p>}
        </div>
      </div>
    </div>
  );
}
