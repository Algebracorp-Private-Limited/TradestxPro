"use client";

import { useCallback, useEffect, useState } from "react";
import type { EquityScanRow, EquitySettings, EquityUniverse, StockAnalysis, StockHolding } from "@/lib/agent/equity/service";
import { InstrumentSearch } from "@/components/instrument-search";
import { IndexStockPicker, type PickerSelection } from "@/components/index-stock-picker";
import { BROAD_INDICES, SECTORAL_INDICES, indexLabel } from "@/lib/index-groups";
import { api, post, fmt, tone, minsAgo, Badge, Card, Lv, Conviction, input, btn, primary } from "./ui";
import { rupee } from "./trade-math";
import { EquityChart } from "./equity-chart";
import { EquityGuide } from "./equity-guide";

// Private Equity Agent (admins only): analyse a stock for a ~3-month buy, track what you bought,
// daily scan + Telegram alerts. It never places orders.

type Tab = "analyse" | "holdings" | "scan" | "learn";
type StockAlertRow = { id: number; ts: string; level: "info" | "warn" | "exit"; code: string; message: string };
type View = {
  settings: EquitySettings; run: { state: "running" | "stopped" | "paused"; label: string };
  job: { total: number; rows: number; left: number; claudeUsed: number; startedAt: number } | null;
  lastScan: { at: number; scheduled: boolean; total: number; rows: EquityScanRow[] } | null;
  lastCron: { at: number; note: string } | null;
  holdings: StockHolding[]; alerts: StockAlertRow[]; universe: EquityUniverse; claude: boolean; telegram: boolean;
};
type Prefill = { symbol: string; price: number | null; qty: number | null; stopLoss: number | null; target1: number | null; target2: number | null; horizon: "3m" | "12m" };

export function EquityAgentApp() {
  const [tab, setTab] = useState<Tab>("analyse");
  const [view, setView] = useState<View | null>(null);
  const [loadErr, setLoadErr] = useState("");
  const [pick, setPick] = useState<{ symbol: string; n: number } | null>(null);
  const [prefill, setPrefill] = useState<Prefill | null>(null);
  const [scanned, setScanned] = useState<{ at: number; rows: EquityScanRow[] } | null>(null);
  const load = useCallback(() => api<View>("/api/agent/equity").then((v) => { setView(v); setLoadErr(""); }).catch((e) => setLoadErr((e as Error).message)), []);
  useEffect(() => {
    load();
    const t = setInterval(load, 60_000);
    return () => clearInterval(t);
  }, [load]);
  const analyse = (symbol: string) => { setPick((p) => ({ symbol, n: (p?.n ?? 0) + 1 })); setTab("analyse"); };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold tracking-tight">My Equity Agent</h2>
          <p className="text-sm text-muted">Private to admins. Stock picks for a ~3-month hold (12 months only at conviction ≥ 90), with Claude reading the latest results, holding alerts and Telegram. It never places orders.</p>
        </div>
        {view && (
          <div className="flex flex-wrap gap-2 text-xs">
            <span className={`rounded-full border px-2 py-0.5 ${view.claude ? "border-up text-up" : "border-gold text-gold"}`}>{view.claude ? "Claude on" : "Claude off (no key)"}</span>
            <span className={`rounded-full border px-2 py-0.5 ${view.telegram ? "border-up text-up" : "border-line text-muted"}`}>{view.telegram ? "Telegram on" : "Telegram off"}</span>
            <span className={`rounded-full border px-2 py-0.5 ${view.lastCron && minsAgo(view.lastCron.at) < 20 ? "border-up text-up" : "border-line text-muted"}`}>Scheduler: {view.lastCron ? `${minsAgo(view.lastCron.at)} min ago` : "not yet"}</span>
            <button onClick={() => setTab("scan")} className={`rounded-full border px-2 py-0.5 ${view.run.state === "running" ? "border-up text-up" : view.run.state === "paused" ? "border-gold text-gold" : "border-down text-down"}`}>Daily scan: {view.run.label}</button>
          </div>
        )}
      </div>
      {loadErr && <p className="text-sm text-down">{loadErr}</p>}
      <nav className="flex gap-1 overflow-x-auto border-b border-line" role="tablist">
        {([["analyse", "Analyse a stock"], ["holdings", `My stocks${view ? ` (${view.holdings.filter((h) => h.status === "OPEN").length})` : ""}`], ["scan", "Scan & alerts"], ["learn", "Stock basics"]] as [Tab, string][]).map(([t, label]) => (
          <button key={t} role="tab" aria-selected={tab === t} onClick={() => setTab(t)} className={`-mb-px whitespace-nowrap border-b-2 px-3 py-2 text-sm ${tab === t ? "border-accent text-soft" : "border-transparent text-muted hover:text-soft"}`}>{label}</button>
        ))}
      </nav>
      <div hidden={tab !== "analyse"}><AnalyseTab view={view} pick={pick} onBought={(p) => { setPrefill(p); setTab("holdings"); }} onScanned={(rows) => { setScanned({ at: Date.now(), rows }); load(); setTab("scan"); }} /></div>
      <div hidden={tab !== "holdings"}><HoldingsTab view={view} reload={load} prefill={prefill} onAnalyse={analyse} /></div>
      <div hidden={tab !== "scan"}>{view && <ScanTab view={view} incoming={scanned} reload={load} onSaved={(s) => setView({ ...view, ...s })} onAnalyse={analyse} />}</div>
      <div hidden={tab !== "learn"}><EquityGuide /></div>
    </div>
  );
}

// ================================================================== Analyse
function AnalyseTab({ view, pick, onBought, onScanned }: { view: View | null; pick: { symbol: string; n: number } | null; onBought: (p: Prefill) => void; onScanned: (rows: EquityScanRow[]) => void }) {
  const [useClaude, setUseClaude] = useState(true);
  const [busy, setBusy] = useState("");
  const [err, setErr] = useState("");
  const [a, setA] = useState<StockAnalysis | null>(null);
  const [sector, setSector] = useState("");
  const [sel, setSel] = useState<PickerSelection | null>(null);
  // Searching a stock analyses it at once; the index picker waits for the Analyse button.
  const scanAll = async (s: PickerSelection) => {
    setBusy(s.label);
    setErr("");
    try {
      const r = await post<{ rows: EquityScanRow[] }>("/api/agent/equity/scan", { action: "run", symbols: s.members.map((m) => m.symbol), prefilter: s.all });
      onScanned(r.rows);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy("");
    }
  };

  const run = useCallback(async (symbol: string, fresh = false, claude = useClaude) => {
    setBusy(symbol);
    setErr("");
    try {
      const r = await post<{ analysis: StockAnalysis }>("/api/agent/equity/analyse", { symbol, useClaude: claude, fresh });
      setA(r.analysis);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy("");
    }
  }, [useClaude]);
  useEffect(() => { if (pick) void Promise.resolve().then(() => run(pick.symbol)); }, [pick]); // eslint-disable-line react-hooks/exhaustive-deps
  const list = sector ? view?.universe.sectors.find((s) => s.sector === sector)?.stocks ?? [] : [];

  return (
    <div className="space-y-4">
      <Card className="space-y-3">
        <div className="grid gap-3 md:grid-cols-[1fr_auto]">
          <InstrumentSearch placeholder="Search any NSE stock, e.g. RELIANCE, then press Analyse" onPick={(r) => run(r.symbol)} />
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={useClaude} onChange={(e) => setUseClaude(e.target.checked)} />Claude reads the latest results &amp; news</label>
        </div>
        <div className="flex flex-wrap items-end gap-2">
          <div className="min-w-0 flex-1"><IndexStockPicker disabled={Boolean(busy)} field={input} onChange={setSel} /></div>
          <button className={primary} disabled={!sel || Boolean(busy) || (!sel.symbol && !sel.members.length)} onClick={() => sel && (sel.symbol ? run(sel.symbol) : scanAll(sel))}>
            {sel && !sel.symbol ? (sel.all ? `Scan all ${sel.members.length}` : `Scan ${sel.members.length} selected`) : "Analyse"}
          </button>
        </div>
        {sel && !sel.symbol && <p className="text-xs text-muted">{sel.all ? <>“Scan all” filters {sel.label} to stocks in a long-term uptrend with enough liquidity, scores them, and</> : <>Scores the {sel.members.length} stocks you ticked and</>} has Claude review the top {view?.settings.scan.maxClaude ?? 3} BUY setups (if enabled). Results open in Scan &amp; alerts.</p>}
        <details className="text-sm">
          <summary className="cursor-pointer text-xs text-muted">…or browse a NIFTY 500 industry</summary>
          <select aria-label="NIFTY 500 industry" className={`${input} mt-2 w-auto`} value={sector} onChange={(e) => setSector(e.target.value)}>
            <option value="">–</option>{view?.universe.sectors.map((s) => <option key={s.sector} value={s.sector}>{s.sector} ({s.stocks.length})</option>)}
          </select>
          {list.length > 0 && (
            <div className="mt-2 flex max-h-40 flex-wrap gap-1 overflow-y-auto">
              {list.map((s) => (
                <button key={s.symbol} title={s.name} onClick={() => run(s.symbol)} disabled={Boolean(busy)} className={`rounded-md border px-2 py-0.5 font-mono text-xs ${a?.symbol === s.symbol ? "border-accent text-accent" : "border-line hover:border-accent"}`}>{s.symbol}</button>
              ))}
            </div>
          )}
        </details>
        {busy && <p className="text-sm text-muted">Analysing {busy}… {useClaude ? "Claude is reading the latest results and news (30–120 s; cached for 24 h)." : ""}</p>}
        {err && <p className="text-sm text-down">{err}</p>}
      </Card>
      {a && <Analysis a={a} sizing={view?.settings.sizing ?? null} busy={Boolean(busy)} onRefresh={() => run(a.symbol, true, true)} onBought={onBought} />}
    </div>
  );
}

function Analysis({ a, sizing, busy, onRefresh, onBought }: { a: StockAnalysis; sizing: EquitySettings["sizing"] | null; busy: boolean; onRefresh: () => void; onBought: (p: Prefill) => void }) {
  const p = a.plan;
  const v = a.verdict;
  const useClaudeLevels = v?.verdict === "BUY" && v.entry_low && v.stop_loss && v.target1 && v.target2;
  // With Claude's levels the share count must be re-sized from its entry and stop (risk and position caps).
  const claudeQty = () => {
    if (!sizing || !v?.entry_high || !v.stop_loss || v.entry_high <= v.stop_loss) return null;
    const byRisk = Math.floor((sizing.capital * sizing.riskPct) / 100 / (v.entry_high - v.stop_loss));
    const byCap = Math.floor((sizing.capital * sizing.maxPositionPct) / 100 / v.entry_high);
    return Math.max(0, Math.min(byRisk, byCap));
  };
  const prefill = (): Prefill => ({
    symbol: a.symbol, price: useClaudeLevels ? v!.entry_high : p.entryHigh ?? a.price, qty: useClaudeLevels ? claudeQty() : p.qty ?? null,
    stopLoss: useClaudeLevels ? v!.stop_loss : p.stopLoss ?? null, target1: useClaudeLevels ? v!.target1 : p.target1 ?? null, target2: useClaudeLevels ? v!.target2 : p.target2 ?? null, horizon: a.horizon,
  });
  return (
    <div className="space-y-4">
      <Card>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <p className="text-xl font-semibold">{a.symbol} <span className="text-base font-normal text-muted">{a.name}</span></p>
            <p className="text-sm text-muted">{a.sector ?? "–"} · ₹{fmt(a.price)} <span className="text-xs">({a.priceSource})</span></p>
          </div>
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <span className="text-muted">Rules</span><Badge v={p.action} />
            {v && <><span className="text-muted">Claude</span><Badge v={v.verdict} /><span className="font-mono text-xs">{v.confidence}%</span></>}
            <span className="text-muted">Conviction</span><Conviction v={a.conviction} />
            <span className={`rounded-md border px-2 py-0.5 text-xs ${a.horizon === "12m" ? "border-up text-up" : "border-line"}`}>Hold: {a.horizon === "12m" ? "12 months" : "3 months"}</span>
          </div>
        </div>
        <p className="mt-3 text-sm">{v?.headline ?? p.summary}</p>
        {a.claudeError && <p className="mt-2 text-sm text-gold">{a.claudeError}</p>}
        <p className="mt-2 text-xs text-muted">Conviction = ½ technical score ({a.score.total}) + ½ Claude&apos;s confidence when it says BUY. It measures strength and agreement, not the probability of profit. 12-month holds need ≥ 90.</p>
      </Card>

      <Card><EquityChart a={a} /></Card>

      {p.action === "BUY" && p.entryLow && (
        <Card className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="font-semibold">The plan ({a.horizon === "12m" ? "12 months" : "3 months"})</h3>
            <button className={primary} onClick={() => onBought(prefill())}>I bought this → track it</button>
          </div>
          <div className="grid grid-cols-2 gap-2 md:grid-cols-4">
            <Lv label="Buy zone" value={`₹${fmt(p.entryLow)}–${fmt(p.entryHigh)}`} />
            <Lv label={`Stop-loss (−${p.riskPct}%)`} value={`₹${fmt(p.stopLoss)}`} cls="text-down" />
            <Lv label="Target 1 (2R)" value={`₹${fmt(p.target1)}`} cls="text-up" />
            <Lv label={`Target 2 (${a.horizon === "12m" ? "5R" : "3.5R"})`} value={`₹${fmt(p.target2)}`} cls="text-up" />
            <Lv label="Shares (your sizing)" value={fmt(p.qty, 0)} />
            <Lv label="Investment" value={rupee(p.investment)} />
            <Lv label="Loss if stopped" value={rupee(p.maxLoss)} cls="text-down" />
            <Lv label="Reward : risk at T1" value={`${p.rewardRisk} : 1`} />
          </div>
          {useClaudeLevels && (
            <p className="text-sm text-muted">Claude&apos;s levels: buy ₹{fmt(v!.entry_low)}–{fmt(v!.entry_high)} · stop ₹{fmt(v!.stop_loss)} · T1 ₹{fmt(v!.target1)} · T2 ₹{fmt(v!.target2)}. <span className="text-xs">“I bought this” uses Claude&apos;s levels when it says BUY.</span></p>
          )}
          {v?.invalidation && <p className="text-sm"><b>The idea is wrong if:</b> {v.invalidation}</p>}
        </Card>
      )}

      {v && (
        <Card className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="font-semibold">What Claude found in the latest results &amp; news</h3>
            <button className={btn} disabled={busy} onClick={onRefresh}>Redo research</button>
          </div>
          <div className="grid gap-2 md:grid-cols-2">
            {([["Growth", v.fundamentals.growth], ["Profitability", v.fundamentals.profitability], ["Balance sheet", v.fundamentals.balance_sheet], ["Valuation", v.fundamentals.valuation], ["Ownership", v.fundamentals.ownership]] as const).map(([k, t]) => (
              <div key={k} className="rounded-lg border border-line bg-ink p-3"><p className="text-xs uppercase tracking-wide text-muted">{k}</p><p className="mt-1 text-sm">{t}</p></div>
            ))}
          </div>
          <div className="grid gap-3 md:grid-cols-3">
            <ListBox title="Why" items={v.rationale} cls="text-soft" />
            <ListBox title="Catalysts" items={v.catalysts} cls="text-up" />
            <ListBox title="Risks" items={v.risks} cls="text-down" />
          </div>
          {v.beginner_notes.length > 0 && <ListBox title="What matters most for this stock (plain English)" items={v.beginner_notes} cls="text-soft" />}
          {a.research && (
            <details className="rounded-lg border border-line bg-ink p-3 text-sm">
              <summary className="cursor-pointer">Research brief and {a.research.sources.length} sources <span className="text-xs text-muted">({a.research.cached ? "cached" : "fresh"}, {new Date(a.research.at).toLocaleString("en-IN")})</span></summary>
              <p className="mt-2 whitespace-pre-wrap text-muted">{a.research.brief}</p>
              <ul className="mt-2 space-y-1">
                {a.research.sources.map((s) => <li key={s.url}><a href={s.url} target="_blank" rel="noopener noreferrer" className="text-accent underline">{s.title}</a></li>)}
              </ul>
            </details>
          )}
        </Card>
      )}

      <Card className="space-y-3">
        <h3 className="font-semibold">Technical score {a.score.total}/100</h3>
        <div className="space-y-2">
          {a.score.parts.map((x) => (
            <div key={x.key} className="grid items-center gap-2 text-sm md:grid-cols-[160px_1fr_60px]">
              <span>{x.label}</span>
              <div className="h-2 rounded bg-ink"><div className="h-2 rounded bg-accent" style={{ width: `${(x.points / x.max) * 100}%` }} /></div>
              <span className="font-mono text-xs">{x.points}/{x.max}</span>
              <span className="text-xs text-muted md:col-span-3">{x.note}</span>
            </div>
          ))}
        </div>
        {a.score.flags.length > 0 && <ul className="list-disc pl-5 text-sm text-gold">{a.score.flags.map((f) => <li key={f}>{f}</li>)}</ul>}
      </Card>

      {(a.odds.length > 0 || p.action === "BUY") && (
        <div className="grid gap-4 md:grid-cols-2">
          <Card className="space-y-2">
            <h3 className="font-semibold">Odds (from volatility alone)</h3>
            {a.odds.map((o) => (
              <div key={o.label} className="flex items-center justify-between gap-2 text-sm"><span>{o.label}</span><span className="font-mono">{o.pct}%</span></div>
            ))}
            <p className="text-xs text-muted">A no-trend random walk using this stock&apos;s volatility ({a.metrics.volAnnual}% a year). It shows what can happen by chance; the trend and fundamentals are what should tilt it your way.</p>
          </Card>
          <Card className="space-y-2">
            <h3 className="font-semibold">If the price moves… ({fmt(p.qty || 1, 0)} shares)</h3>
            <table className="w-full text-sm">
              <thead><tr className="text-left text-xs text-muted"><th>Move</th><th>Price</th><th className="text-right">P&amp;L</th></tr></thead>
              <tbody>{a.scenarios.map((s) => (
                <tr key={s.movePct} className="border-t border-line"><td className={tone(s.movePct)}>{s.movePct > 0 ? "+" : ""}{s.movePct}%</td><td className="font-mono">₹{fmt(s.price)}</td><td className={`text-right font-mono ${tone(s.pnl)}`}>{rupee(s.pnl)}</td></tr>
              ))}</tbody>
            </table>
            <p className="text-xs text-muted">Before charges (~0.3% round trip) and tax.</p>
          </Card>
        </div>
      )}

      <Card className="space-y-3">
        <h3 className="font-semibold">Every number explained for {a.symbol}</h3>
        <div className="grid gap-3 md:grid-cols-2">
          {a.notes.map((n) => (
            <div key={n.key} className={`rounded-lg border bg-ink p-3 ${n.effect === "helps" ? "border-up/40" : n.effect === "hurts" ? "border-down/40" : "border-line"}`}>
              <div className="flex items-start justify-between gap-2">
                <p className="text-sm font-semibold">{n.title}</p>
                <span className={`whitespace-nowrap text-xs ${n.effect === "helps" ? "text-up" : n.effect === "hurts" ? "text-down" : "text-muted"}`}>{n.effect === "helps" ? "▲ helps" : n.effect === "hurts" ? "▼ hurts" : "• neutral"}</span>
              </div>
              <p className="font-mono text-sm">{n.value}</p>
              <p className="mt-1 text-xs text-muted"><b>What it is:</b> {n.what}</p>
              <p className="mt-1 text-sm"><b>Here:</b> {n.here}</p>
            </div>
          ))}
        </div>
      </Card>

      <Card className="space-y-3">
        <h3 className="font-semibold">How to use this plan</h3>
        <div className="grid gap-3 md:grid-cols-2">
          {a.guide.map((g) => <div key={g.title} className="rounded-lg border border-line bg-ink p-3"><p className="text-sm font-semibold">{g.title}</p><p className="mt-1 text-sm text-muted">{g.body}</p></div>)}
        </div>
        <p className="text-xs text-muted">For your own decisions only; not investment advice. The agent never places orders.</p>
      </Card>
    </div>
  );
}

const ListBox = ({ title, items, cls }: { title: string; items: string[]; cls: string }) => (
  <div className="rounded-lg border border-line bg-ink p-3">
    <p className="text-xs uppercase tracking-wide text-muted">{title}</p>
    <ul className={`mt-1 list-disc space-y-1 pl-5 text-sm ${cls}`}>{items.length ? items.map((x) => <li key={x}>{x}</li>) : <li className="text-muted">–</li>}</ul>
  </div>
);

// ================================================================== Holdings
function HoldingsTab({ view, reload, prefill, onAnalyse }: { view: View | null; reload: () => void; prefill: Prefill | null; onAnalyse: (s: string) => void }) {
  const empty = { symbol: "", qty: "", entryPrice: "", entryDate: "", horizon: "3m", stopLoss: "", target1: "", target2: "", notes: "" };
  const [f, setF] = useState(empty);
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState(false);
  const [seenPrefill, setSeenPrefill] = useState<Prefill | null>(null);
  if (prefill && prefill !== seenPrefill) {
    // "I bought this" on the Analyse tab: fill the form (state adjusted during render, not in an effect).
    const s = (v: number | null) => (v === null || v === undefined ? "" : String(v));
    setSeenPrefill(prefill);
    setF({ ...empty, symbol: prefill.symbol, qty: s(prefill.qty), entryPrice: s(prefill.price), horizon: prefill.horizon, stopLoss: s(prefill.stopLoss), target1: s(prefill.target1), target2: s(prefill.target2) });
  }
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setF({ ...f, [k]: e.target.value });
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setMsg("");
    try {
      const r = await post<{ holding: StockHolding; warning?: string }>("/api/agent/equity/holdings", f);
      setMsg(`Tracking #${r.holding.id} ${r.holding.symbol}.${r.warning ? ` ${r.warning}` : ""}`);
      setF(empty);
      reload();
    } catch (er) {
      setMsg((er as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const act = async (fn: () => Promise<unknown>) => {
    try { await fn(); reload(); } catch (e) { setMsg((e as Error).message); }
  };
  const open = view?.holdings.filter((h) => h.status === "OPEN") ?? [];
  const closed = view?.holdings.filter((h) => h.status === "CLOSED") ?? [];
  const invested = open.reduce((s, h) => s + h.entryPrice * h.qty, 0);
  const pnl = open.reduce((s, h) => s + ((h.lastPrice ?? h.entryPrice) - h.entryPrice) * h.qty, 0);
  return (
    <div className="space-y-4">
      <Card>
        <h3 className="mb-3 font-semibold">Log a stock you bought</h3>
        <form onSubmit={submit} className="grid gap-2 md:grid-cols-4">
          <input className={input} placeholder="Symbol (e.g. TCS)" value={f.symbol} onChange={set("symbol")} required />
          <input className={input} placeholder="Shares" inputMode="numeric" value={f.qty} onChange={set("qty")} required />
          <input className={input} placeholder="Buy price (blank = live)" inputMode="decimal" value={f.entryPrice} onChange={set("entryPrice")} />
          <input className={input} type="date" title="Buy date (blank = today)" value={f.entryDate} onChange={set("entryDate")} />
          <select className={input} value={f.horizon} onChange={set("horizon")}><option value="3m">Hold 3 months</option><option value="12m">Hold 12 months (conviction ≥ 90 only)</option></select>
          <input className={input} placeholder="Stop-loss (blank = −8%)" inputMode="decimal" value={f.stopLoss} onChange={set("stopLoss")} />
          <input className={input} placeholder="Target 1 (blank = 2R)" inputMode="decimal" value={f.target1} onChange={set("target1")} />
          <input className={input} placeholder="Target 2 (blank = 3.5R)" inputMode="decimal" value={f.target2} onChange={set("target2")} />
          <input className={`${input} md:col-span-3`} placeholder="Notes (why you bought)" value={f.notes} onChange={set("notes")} />
          <button className={primary} disabled={busy}>{busy ? "Saving…" : "Track it"}</button>
        </form>
        {msg && <p className="mt-2 text-sm text-muted">{msg}</p>}
        <p className="mt-2 text-xs text-muted">From your phone: <code>/stockbuy TCS @3500 qty 5 sl 3220</code>. The agent checks every 15 minutes during market hours and alerts stop-loss, targets, trailing-stop raises, trend breaks and the end of the holding period.</p>
      </Card>

      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm">Open: <b>{open.length}</b> · invested {rupee(invested)} · P&amp;L <b className={tone(pnl)}>{rupee(pnl)}</b></p>
        <button className={btn} onClick={() => act(() => post("/api/agent/equity/holdings", { action: "refresh" }))}>Re-check all now</button>
      </div>
      <div className="grid gap-3 md:grid-cols-2">
        {open.map((h) => <HoldingCard key={h.id} h={h} act={act} onAnalyse={onAnalyse} />)}
        {!open.length && <p className="text-sm text-muted">No open holdings.</p>}
      </div>

      {view && view.alerts.length > 0 && (
        <Card>
          <h3 className="mb-2 font-semibold">Recent stock alerts</h3>
          <ul className="space-y-1 text-sm">
            {view.alerts.slice(0, 25).map((x) => (
              <li key={x.id} className="flex gap-2"><span className="w-28 shrink-0 text-xs text-muted">{new Date(x.ts).toLocaleString("en-IN", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" })}</span><span className={x.level === "exit" ? "text-down" : x.level === "warn" ? "text-gold" : ""}>{x.message}</span></li>
            ))}
          </ul>
        </Card>
      )}

      {closed.length > 0 && (
        <Card>
          <h3 className="mb-2 font-semibold">Closed</h3>
          <table className="w-full text-sm">
            <thead><tr className="text-left text-xs text-muted"><th>Stock</th><th>Bought</th><th>Sold</th><th className="text-right">P&amp;L</th><th /></tr></thead>
            <tbody>{closed.map((h) => {
              const pl = ((h.exitPrice ?? h.entryPrice) - h.entryPrice) * h.qty;
              return (
                <tr key={h.id} className="border-t border-line">
                  <td>#{h.id} {h.symbol} × {h.qty}</td><td className="font-mono">₹{fmt(h.entryPrice)} · {h.entryDate}</td><td className="font-mono">₹{fmt(h.exitPrice)} · {h.exitDate}</td>
                  <td className={`text-right font-mono ${tone(pl)}`}>{rupee(pl)}</td>
                  <td className="text-right"><button className="text-xs text-muted hover:text-down" onClick={() => confirm(`Delete #${h.id}?`) && act(() => api(`/api/agent/equity/holdings/${h.id}`, { method: "DELETE" }))}>delete</button></td>
                </tr>
              );
            })}</tbody>
          </table>
        </Card>
      )}
    </div>
  );
}

function HoldingCard({ h, act, onAnalyse }: { h: StockHolding; act: (fn: () => Promise<unknown>) => void; onAnalyse: (s: string) => void }) {
  const px = h.lastPrice ?? h.entryPrice;
  const pl = (px - h.entryPrice) * h.qty;
  const ad = h.advice;
  const pctTo = (lv: number) => `${(((lv / px) - 1) * 100).toFixed(1)}%`;
  return (
    <Card className="space-y-2">
      <div className="flex items-start justify-between gap-2">
        <div>
          <p className="font-semibold">#{h.id} {h.symbol} <span className="text-sm font-normal text-muted">× {h.qty}</span></p>
          <p className="text-xs text-muted">Bought ₹{fmt(h.entryPrice)} on {h.entryDate} · {h.horizon === "12m" ? "12-month" : "3-month"} plan{ad ? ` · day ${ad.tradingDaysHeld}` : ""}</p>
        </div>
        {ad && <Badge v={ad.action} />}
      </div>
      <div className="grid grid-cols-3 gap-2">
        <Lv label="Price" value={`₹${fmt(px)}`} />
        <Lv label="P&L" value={`${rupee(pl)} (${((px / h.entryPrice - 1) * 100).toFixed(1)}%)`} cls={tone(pl)} />
        <Lv label="Stop-loss" value={`₹${fmt(h.stopLoss)}`} cls="text-down" />
        <Lv label={`T1${h.t1Hit ? " ✓" : ""}`} value={`₹${fmt(h.target1)}`} cls="text-up" />
        <Lv label="T2" value={`₹${fmt(h.target2)}`} cls="text-up" />
        <Lv label="High since buy" value={`₹${fmt(h.hwm)}`} />
      </div>
      <p className="text-xs text-muted">Stop is {pctTo(h.stopLoss)} away · T1 {pctTo(h.target1)} · T2 {pctTo(h.target2)}{h.lastUpdate ? ` · checked ${minsAgo(Date.parse(h.lastUpdate))} min ago` : ""}</p>
      {ad && ad.alerts.length > 0 && <ul className="list-disc space-y-1 pl-5 text-sm">{ad.alerts.map((x) => <li key={x.code} className={x.level === "exit" ? "text-down" : x.level === "warn" ? "text-gold" : ""}>{x.message}</li>)}</ul>}
      {h.notes && <p className="text-xs text-muted">Note: {h.notes}</p>}
      <div className="flex flex-wrap gap-2">
        <button className={btn} onClick={() => onAnalyse(h.symbol)}>Analyse</button>
        <button className={btn} onClick={() => { const v = prompt("New stop-loss", String(h.stopLoss)); if (v) act(() => post(`/api/agent/equity/holdings/${h.id}`, { stopLoss: Number(v) }, "PATCH")); }}>Edit stop</button>
        <button className={btn} onClick={() => { const v = prompt("Targets: T1, T2", `${h.target1}, ${h.target2}`); if (v) { const [a, b] = v.split(",").map((x) => Number(x.trim())); act(() => post(`/api/agent/equity/holdings/${h.id}`, { target1: a, target2: b || null }, "PATCH")); } }}>Edit targets</button>
        <button className={btn} onClick={() => { const v = prompt("Sold at (blank = last price)", String(px)); if (v !== null) act(() => post(`/api/agent/equity/holdings/${h.id}`, { action: "sell", exitPrice: v || null })); }}>Log sale</button>
        <button className="text-xs text-muted hover:text-down" onClick={() => confirm(`Delete #${h.id} (logged by mistake)?`) && act(() => api(`/api/agent/equity/holdings/${h.id}`, { method: "DELETE" }))}>delete</button>
      </div>
    </Card>
  );
}

// ================================================================== Scan & alerts
function ScanTab({ view, incoming, reload, onSaved, onAnalyse }: { view: View; incoming: { at: number; rows: EquityScanRow[] } | null; reload: () => void; onSaved: (v: Partial<View>) => void; onAnalyse: (s: string) => void }) {
  const [cfg, setCfg] = useState<EquitySettings>(view.settings);
  const [stocks, setStocks] = useState(view.settings.scan.stocks.join(", "));
  const [pauseDate, setPauseDate] = useState("");
  const [msg, setMsg] = useState("");
  // Results of a manual scan, until the stored scan (with Claude's reviews) is newer than it.
  const [local, setLocal] = useState<{ at: number; rows: EquityScanRow[] } | null>(null);
  // A scan started from the Analyse tab ("Scan all") arrives here.
  const [seenIncoming, setSeenIncoming] = useState(incoming);
  if (incoming !== seenIncoming) {
    setSeenIncoming(incoming);
    setLocal(incoming);
  }
  const [busy, setBusy] = useState(false);
  // Sync from the server only when the saved values change (the 60 s refresh returns a new object each time).
  const savedKey = JSON.stringify(view.settings);
  const [seen, setSeen] = useState(savedKey);
  if (savedKey !== seen) {
    setSeen(savedKey);
    setCfg(view.settings);
    setStocks(view.settings.scan.stocks.join(", "));
  }
  const save = async (next: EquitySettings, note = "Saved.") => {
    try {
      const r = await post<{ settings: EquitySettings; run: View["run"] }>("/api/agent/equity", next, "PUT");
      onSaved({ settings: r.settings, run: r.run });
      setMsg(note);
    } catch (e) {
      setMsg((e as Error).message);
    }
  };
  const scanNow = async (send: boolean) => {
    setBusy(true);
    setMsg("");
    try {
      await save({ ...cfg, scan: { ...cfg.scan, stocks: splitSyms(stocks) } }, "");
      const r = await post<{ total: number; rows: EquityScanRow[]; claudeQueue: string[] }>("/api/agent/equity/scan", { action: "run", send });
      setLocal({ at: Date.now(), rows: r.rows });
      setMsg(`${r.total} stocks in your selection → ${r.rows.length} in a long-term uptrend → ${r.rows.filter((x) => x.action === "BUY").length} BUY setups.${r.claudeQueue.length ? ` Claude is now reviewing the top ${r.claudeQueue.length} (${r.claudeQueue.join(", ")}): refresh in a few minutes.` : ""}`);
      reload();
    } catch (e) {
      setMsg((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const toggle = (list: string[], v: string) => (list.includes(v) ? list.filter((x) => x !== v) : [...list, v]);
  const sc = cfg.scan;
  const rows = local && !(view.lastScan && view.lastScan.at >= local.at) ? local.rows : null;
  const shown = rows ?? view.lastScan?.rows ?? [];
  return (
    <div className="space-y-4">
      <Card className="space-y-3">
        <h3 className="font-semibold">Daily scan</h3>
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <span className={`rounded-full border px-2 py-0.5 text-xs ${view.run.state === "running" ? "border-up text-up" : view.run.state === "paused" ? "border-gold text-gold" : "border-down text-down"}`}>{view.run.label}</span>
          {view.run.state !== "running" && <button className={primary} onClick={() => save({ ...cfg, scan: { ...sc, enabled: true, pausedUntil: null } }, "Daily scan started.")}>Start</button>}
          {view.run.state !== "stopped" && <button className={btn} onClick={() => save({ ...cfg, scan: { ...sc, enabled: false } }, "Daily scan stopped. Holdings are still monitored.")}>Stop</button>}
          <input type="date" className={`${input} w-auto`} value={pauseDate} onChange={(e) => setPauseDate(e.target.value)} />
          <button className={btn} disabled={!pauseDate} onClick={() => save({ ...cfg, scan: { ...sc, enabled: true, pausedUntil: pauseDate } }, `Paused through ${pauseDate}.`)}>Pause until</button>
          <label className="flex items-center gap-1">at <input className={`${input} w-24`} type="time" min="09:15" max="15:29" value={sc.time} onChange={(e) => setCfg({ ...cfg, scan: { ...sc, time: e.target.value } })} /> IST</label>
        </div>
        <div className="flex flex-wrap items-center gap-4 text-sm">
          <label className="flex items-center gap-2"><input type="checkbox" checked={sc.claude} onChange={(e) => setCfg({ ...cfg, scan: { ...sc, claude: e.target.checked } })} />Claude reviews the top picks</label>
          <label className="flex items-center gap-2">max <input className={`${input} w-16`} type="number" min={0} max={10} value={sc.maxClaude} onChange={(e) => setCfg({ ...cfg, scan: { ...sc, maxClaude: Number(e.target.value) } })} /> a day <span className="text-xs text-muted">(each ≈ 1–2 min with web search; research is cached 24 h)</span></label>
        </div>
        <p className="text-xs text-muted">Runs once a day on weekdays (needs the same cron-job.org job as the Options Agent). How it works: your selection → stocks above their 200-DMA with ≥ ₹2 Cr daily turnover → full technical scoring → Claude reads results &amp; news for the best BUY setups → Telegram alert for conviction ≥ {cfg.telegram.minConviction}.</p>
      </Card>

      <Card className="space-y-3">
        <h3 className="font-semibold">What to scan</h3>
        <div>
          <p className="mb-1 text-xs uppercase tracking-wide text-muted">Indices (all their members): broad market and sectoral</p>
          {([["Broad market", BROAD_INDICES], ["Sectoral", SECTORAL_INDICES]] as const).map(([g, keys]) => (
            <div key={g} className="mb-2 flex flex-wrap items-center gap-1">
              <span className="w-24 text-xs text-muted">{g}</span>
              {keys.filter((k) => view.universe.indices.includes(k)).map((i) => (
                <button key={i} onClick={() => setCfg({ ...cfg, scan: { ...sc, indices: toggle(sc.indices, i) } })} className={`rounded-md border px-2 py-0.5 text-xs ${sc.indices.includes(i) ? "border-accent bg-accent/15 text-accent" : "border-line"}`}>{indexLabel(i)}</button>
              ))}
            </div>
          ))}
        </div>
        <div>
          <p className="mb-1 text-xs uppercase tracking-wide text-muted">Sectors (NIFTY 500 members)</p>
          <div className="flex max-h-48 flex-wrap gap-1 overflow-y-auto">{view.universe.sectors.map((s) => (
            <button key={s.sector} onClick={() => setCfg({ ...cfg, scan: { ...sc, sectors: toggle(sc.sectors, s.sector) } })} className={`rounded-md border px-2 py-0.5 text-xs ${sc.sectors.includes(s.sector) ? "border-accent bg-accent/15 text-accent" : "border-line"}`}>{s.sector} <span className="text-muted">{s.stocks.length}</span></button>
          ))}</div>
        </div>
        <label className="block space-y-1"><span className="text-xs uppercase tracking-wide text-muted">Individual stocks (comma-separated)</span><input className={input} value={stocks} onChange={(e) => setStocks(e.target.value)} placeholder="e.g. TCS, HDFCBANK, POLYCAB" /></label>
        <div className="flex flex-wrap gap-2">
          <button className={primary} onClick={() => save({ ...cfg, scan: { ...sc, stocks: splitSyms(stocks) } })}>Save selection</button>
          <button className={btn} disabled={busy} onClick={() => scanNow(false)}>{busy ? "Scanning…" : "Scan now"}</button>
          <button className={btn} disabled={busy || !view.telegram} onClick={() => scanNow(true)}>Scan now + Telegram</button>
          {view.job && <button className={btn} onClick={async () => { await post("/api/agent/equity/scan", { action: "cancel" }); reload(); }}>Cancel running scan</button>}
        </div>
        {view.job && <p className="text-sm text-muted">Running: {view.job.rows} candidates, Claude reviews left {view.job.left} (started {minsAgo(view.job.startedAt)} min ago).</p>}
        {msg && <p className="text-sm text-muted">{msg}</p>}
      </Card>

      {shown.length > 0 && (
        <Card>
          <h3 className="mb-2 font-semibold">{rows ? "Scan results" : `Last scan ${view.lastScan ? `(${minsAgo(view.lastScan.at)} min ago)` : ""}`}</h3>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[720px] text-sm">
              <thead><tr className="text-left text-xs text-muted"><th>Stock</th><th>Rules</th><th>Score</th><th>Claude</th><th>Conv.</th><th>Price</th><th>Buy zone / SL / T1</th><th>6m vs NIFTY</th><th /></tr></thead>
              <tbody>{shown.slice(0, 60).map((r) => (
                <tr key={r.symbol} className="border-t border-line">
                  <td><b>{r.symbol}</b><span className="block max-w-40 truncate text-xs text-muted">{r.sector}</span></td>
                  <td><Badge v={r.action} /></td>
                  <td className="font-mono">{r.score}</td>
                  <td>{r.claude ? ("verdict" in r.claude ? <span title={r.claude.headline}><Badge v={r.claude.verdict} /> <span className="font-mono text-xs">{r.claude.confidence}</span>{r.claude.horizon === "12m" && <span className="ml-1 text-xs text-up">12m</span>}</span> : <span className="text-xs text-down" title={r.claude.error}>error</span>) : <span className="text-xs text-muted">–</span>}</td>
                  <td><Conviction v={r.conviction} /></td>
                  <td className="font-mono">₹{fmt(r.price)}</td>
                  <td className="font-mono text-xs">{r.entryLow ? `${fmt(r.entryLow)}–${fmt(r.entryHigh)} / ${fmt(r.stopLoss)} / ${fmt(r.target1)}` : "–"}</td>
                  <td className={`font-mono text-xs ${tone(r.rs6m)}`}>{r.ret6m ?? "–"}% ({r.rs6m !== null && r.rs6m > 0 ? "+" : ""}{r.rs6m ?? "–"})</td>
                  <td><button className={btn} onClick={() => onAnalyse(r.symbol)}>Analyse</button></td>
                </tr>
              ))}</tbody>
            </table>
          </div>
        </Card>
      )}

      <Card className="space-y-3">
        <h3 className="font-semibold">Position sizing</h3>
        <div className="grid gap-2 md:grid-cols-3">
          <label className="space-y-1 text-sm"><span className="text-xs text-muted">Capital for stocks (₹)</span><input className={input} type="number" value={cfg.sizing.capital} onChange={(e) => setCfg({ ...cfg, sizing: { ...cfg.sizing, capital: Number(e.target.value) } })} /></label>
          <label className="space-y-1 text-sm"><span className="text-xs text-muted">Risk per stock (% of capital lost if the stop hits)</span><input className={input} type="number" step="0.25" value={cfg.sizing.riskPct} onChange={(e) => setCfg({ ...cfg, sizing: { ...cfg.sizing, riskPct: Number(e.target.value) } })} /></label>
          <label className="space-y-1 text-sm"><span className="text-xs text-muted">Max in one stock (% of capital)</span><input className={input} type="number" value={cfg.sizing.maxPositionPct} onChange={(e) => setCfg({ ...cfg, sizing: { ...cfg.sizing, maxPositionPct: Number(e.target.value) } })} /></label>
        </div>
        <p className="text-xs text-muted">Example: ₹5,00,000 capital and 1% risk = at most ₹5,000 lost if a stop hits; with a 15% cap no single stock gets more than ₹75,000.</p>
        <button className={primary} onClick={() => save({ ...cfg, scan: { ...sc, stocks: splitSyms(stocks) } })}>Save sizing</button>
      </Card>

      <Card className="space-y-3">
        <h3 className="font-semibold">Telegram alerts</h3>
        <div className="grid gap-2 text-sm md:grid-cols-2">
          {([["ideas", "New stock ideas (BUY at/above the conviction below)"], ["digest", "Summary after each daily scan"], ["exits", "Exit signals on my stocks (stop hit, T2, holding period over)"], ["warnings", "Warnings (T1 hit, raise stop, trend break, lagging, stagnant)"]] as const).map(([k, label]) => (
            <label key={k} className="flex items-center gap-2"><input type="checkbox" checked={cfg.telegram[k]} onChange={(e) => setCfg({ ...cfg, telegram: { ...cfg.telegram, [k]: e.target.checked } })} />{label}</label>
          ))}
          <label className="flex items-center gap-2">Alert ideas with conviction ≥ <input className={`${input} w-20`} type="number" min={0} max={100} value={cfg.telegram.minConviction} onChange={(e) => setCfg({ ...cfg, telegram: { ...cfg.telegram, minConviction: Number(e.target.value) } })} /></label>
        </div>
        <button className={primary} onClick={() => save({ ...cfg, scan: { ...sc, stocks: splitSyms(stocks) } })}>Save alerts</button>
        <details className="rounded-lg border border-line bg-ink p-3 text-sm">
          <summary className="cursor-pointer font-semibold">How do I get these on Telegram?</summary>
          <ol className="mt-2 list-decimal space-y-1 pl-5 text-muted">
            <li>It uses the same bot as the Options Agent. If that bot already messages you, nothing else is needed: stock alerts arrive in the same chat.</li>
            <li>If not set up yet: on the Options Agent page → <i>Alerts &amp; setup</i>, follow the Telegram steps (create a bot with @BotFather, add TELEGRAM_BOT_TOKEN, TELEGRAM_CHAT_ID and TELEGRAM_WEBHOOK_SECRET in Vercel, redeploy, press <i>Connect Telegram commands (webhook)</i>).</li>
            <li>Press <i>Connect Telegram commands (webhook)</i> once more after this update so the new stock commands show in the bot&apos;s menu.</li>
            <li>The cron-job.org job that calls <code>/api/cron/agent</code> every minute drives both agents; no new job is needed.</li>
            <li>Commands: <code>/stock TCS</code>, <code>/stockbuy TCS @3500 qty 5</code>, <code>/stocks</code>, <code>/stocksell 4 3720</code>, <code>/stocksl 4 3400</code>, <code>/stockscan</code>, <code>/stockscan on|off</code>, <code>/stockpause 10dec</code>, <code>/stockresume</code>.</li>
          </ol>
        </details>
        {!view.telegram && <p className="text-sm text-gold">Telegram isn&apos;t configured on the server yet, so alerts are only shown on this page.</p>}
      </Card>
    </div>
  );
}

const splitSyms = (s: string) => s.split(/[\s,]+/).map((x) => x.trim().toUpperCase()).filter((x) => /^[A-Z0-9&-]{1,20}$/.test(x));
