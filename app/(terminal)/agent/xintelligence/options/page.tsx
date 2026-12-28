import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getSessionUser } from "@/lib/auth";
import { isAdmin } from "@/lib/admin";
import { AGENTS_OFF, agentAccess } from "@/lib/agent/http";
import { ownerUserId } from "@/lib/agent/store";
import { AgentDiscoveryPanel } from "@/components/agent/agent-discovery-panel";
import { optionsIntelligence, type OptionsBrief, type OptionsHorizon } from "@/lib/intelligence/xi/options-server";
import type { Candidate, OptionsStatus } from "@/lib/intelligence/xi/options-research";
import { PayoffChart } from "@/components/intelligence/fo-detail";

import { InstrumentPicker } from "@/components/agent/instrument-picker";
import { MultiResults } from "@/components/agent/multi-results";
import { mapLimit, parsePicked, type SummaryRow, ADMIN_MAX_PICK, PAGE_BUDGET_MS } from "@/lib/intelligence/xi/multi";
import { ContractChooser } from "@/components/agent/contract-chooser";
export const maxDuration = 300;

function summary(sym: string, r: OptionsBrief | { error: string } | null, error?: string): SummaryRow {
  const href = `/agent/xintelligence/options?symbol=${encodeURIComponent(sym)}`;
  if (error || !r || "error" in r) return { symbol: sym, status: "error", tone: "muted", href, error: error ?? (r && "error" in r ? r.error : "No result.") };
  const n = (x: number | null | undefined) => (x === null || x === undefined ? null : x.toLocaleString("en-IN", { maximumFractionDigits: 2 }));
  const rec = r.recommendation;
  if (!rec) return { symbol: sym, status: "no contract", tone: "muted", note: r.noSelectionWhy.join(" ") || "No contract selected.", href };
  const o = rec.option;
  return {
    symbol: sym, status: `${rec.positioning ? `${rec.positioning.label} · ` : ""}${STATUS[rec.status].label} · BUY ${o.strike} ${o.right} ${o.expiry}`, tone: rec.status === "qualified" ? "up" : rec.status === "watch" ? "warn" : "muted",
    side: `BUY ${o.right}`, entry: o.entryPremium ? `${n(o.entryPremium.low)}–${n(o.entryPremium.high)}` : n(o.premium), stop: n(o.premiumStop),
    targets: [o.t1, o.t2].filter((x) => x !== null).map(n).join(" / ") || null,
    note: rec.outcome, href,
  };
}

export async function generateMetadata(): Promise<Metadata> {
  return (await agentAccess(await getSessionUser(), false)) === "on" ? { title: "Options intelligence", robots: { index: false, follow: false } } : {};
}

const card = "rounded-xl border border-line bg-panel p-3 text-xs";
const num = (x: number | null | undefined, d = 2) => (x === null || x === undefined || !Number.isFinite(x) ? "—" : x.toLocaleString("en-IN", { maximumFractionDigits: d }));
const rs = (x: number | null | undefined) => (x === null || x === undefined ? "—" : `₹${num(x, 0)}`);
const STATUS: Record<OptionsStatus, { label: string; cls: string; box: string }> = {
  qualified: { label: "Qualified", cls: "text-up", box: "border-emerald-500/40 bg-emerald-500/5" },
  watch: { label: "Setup found, awaiting confirmation", cls: "text-amber-700", box: "border-amber-500/40 bg-amber-500/5" },
  "not-qualified": { label: "Not qualified", cls: "text-down", box: "border-rose-500/30 bg-rose-500/5" },
  insufficient: { label: "Insufficient data", cls: "text-muted", box: "border-line bg-panel" },
};
const FEAS: Record<Candidate["feasibility"], string> = { feasible: "text-up", stretched: "text-amber-700", unlikely: "text-down", unknown: "text-muted" };

function Candidates({ title, rows, selected }: { title: string; rows: Candidate[]; selected: string | null }) {
  return (
    <div className="overflow-x-auto">
      <h3 className="mb-1 font-semibold">{title}</h3>
      <table className="w-full min-w-[860px]">
        <thead className="text-muted"><tr>{["Contract", "Mny", "DTE", "LTP", "Bid/Ask", "Spread", "OI", "OI chg", "Vol", "IV", "Δ", "Γ", "Θ/day", "Vega", "Intr/Extr", "Move to BE", "Implied", "Feasibility", "Max risk/lot", "Score"].map((h) => <th key={h} className="px-1 text-left">{h}</th>)}</tr></thead>
        <tbody>{rows.map((c) => (
          <tr key={c.id} className={`border-t border-line ${c.id === selected ? "bg-purple-500/10 font-medium" : ""}`}>
            <td className="whitespace-nowrap px-1 font-mono text-[10px]">{c.expiry} {c.strike} {c.right}</td><td className="px-1">{c.moneyness}</td><td className="px-1">{num(c.daysToExpiry, 1)}</td>
            <td className="px-1">{num(c.ltp)}</td><td className="px-1">{c.bid === null ? "—" : `${num(c.bid)}/${num(c.ask)}`}</td><td className="px-1">{c.spreadPct === null ? "—" : `${c.spreadPct}%`}</td>
            <td className="px-1 text-teal-700">{num(c.oi, 0)}</td><td className="px-1">{num(c.oiChange, 0)}</td><td className="px-1">{num(c.volume, 0)}</td>
            <td className="px-1 text-purple-700">{c.iv === null ? "—" : `${(c.iv * 100).toFixed(1)}%${c.ivSource === "model" ? "ᵐ" : ""}`}</td>
            <td className="px-1 text-purple-700">{num(c.delta, 3)}</td><td className="px-1 text-purple-700">{num(c.gamma, 5)}</td><td className="px-1 text-purple-700">{num(c.theta)}</td><td className="px-1 text-purple-700">{num(c.vega)}</td>
            <td className="px-1">{num(c.intrinsic)}/{num(c.extrinsic)}</td><td className="px-1">{c.moveToBreakevenPct === null ? "—" : `${c.moveToBreakevenPct}%`}</td><td className="px-1">{c.impliedMovePct === null ? "—" : `±${c.impliedMovePct}%`}</td>
            <td className={`px-1 ${FEAS[c.feasibility]}`}>{c.feasibility}</td><td className="px-1">{rs(c.maxRiskPerLot)}</td><td className="px-1 font-semibold">{c.score ?? "—"}</td>
          </tr>
        ))}</tbody>
      </table>
    </div>
  );
}

function Kv({ k, v, cls = "" }: { k: string; v: React.ReactNode; cls?: string }) {
  return <div><dt className="text-muted">{k}</dt><dd className={`font-medium ${cls}`}>{v}</dd></div>;
}

/** XI.10 options intelligence (owner only): an upgrade of the Options Agent. Research only: no order is placed. */
export default async function OptionsIntelligencePage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const user = await getSessionUser();
  if (!isAdmin(user)) notFound();
  const access = await agentAccess(user);
  if (access === "hidden") notFound();
  if (access !== "on") return <p className="rounded-xl border border-line bg-panel p-5 text-sm text-muted">{AGENTS_OFF}</p>;
  const sp = await searchParams;
  const picked = parsePicked(sp.symbol, ADMIN_MAX_PICK).filter((p) => !p.isIndex);
  const symbol = picked.length === 1 ? picked[0].symbol : "";
  const horizon: OptionsHorizon = sp.horizon === "intraday" ? "intraday" : "positional";
  let b: OptionsBrief | null = null;
  let error: string | null = null;
  let many: SummaryRow[] | null = null;
  if (picked.length > 1) {
    const owner = await ownerUserId();
    const res = await mapLimit(picked, 2, (p) => optionsIntelligence(owner?.id ?? user!.id, p.symbol, horizon), PAGE_BUDGET_MS);
    many = res.map((r, i) => (r.ok ? summary(picked[i].symbol, r.v) : summary(picked[i].symbol, null, r.error)));
  }
  if (symbol) {
    const owner = await ownerUserId();
    try {
      const r = await optionsIntelligence(owner?.id ?? user!.id, symbol, horizon);
      if ("error" in r) error = r.error;
      else b = r;
    } catch (e) {
      error = (e as Error).message || "Research failed.";
    }
  }
  const rec = b?.recommendation ?? null;
  return (
    <div className="space-y-4" data-testid="xi-options">
      <header className="space-y-1">
        <div className="flex flex-wrap items-baseline gap-3">
          <h1 className="text-xl font-semibold">Options intelligence</h1>
          <Link href="/agent" className="text-xs text-sky-600 underline">Options Agent →</Link>
          <Link href="/agent/xintelligence" className="text-xs text-sky-600 underline">All agents →</Link>
        </div>
        <p className="text-sm text-muted">Index and stock options: contract selection across strikes and expiries, the recommendation (underlying, option, quant), Greeks per unit, lot and position, scenarios, payoff, selling analysis and defined-risk strategies. Research only: no order is placed.</p>
      </header>
      <form method="get" action="/agent/xintelligence/options" className="flex flex-wrap items-end gap-2 rounded-xl border border-line bg-panel p-3 text-xs" data-testid="xi-opt-form">
        <div className="flex flex-col gap-1">F&amp;O underlyings (index derivatives, or stocks by sector)<InstrumentPicker mode="fo" defaultValue={picked.map((p) => p.value)} max={ADMIN_MAX_PICK} required testId="fo-picker" /></div>
        <label className="flex flex-col gap-1">Horizon<select name="horizon" defaultValue={horizon} className="rounded border border-line bg-panel px-2 py-1 text-xs"><option value="positional">Positional (5 sessions)</option><option value="intraday">Intraday</option></select></label>
        <button className="rounded bg-purple-600 px-3 py-1.5 font-medium text-white">Research</button>
        {picked.length > 0 && <Link href="/agent/xintelligence/options" className="rounded border border-line px-3 py-1.5">Clear</Link>}
      </form>
      {error && <p className="rounded-xl border border-rose-500/40 bg-rose-500/5 p-3 text-sm text-rose-600">{error}</p>}
      {many && <MultiResults rows={many} title="Options research" />}
      <ContractChooser initial={symbol} />
      {b && (
        <div className="space-y-3">
          {(b.verification.blocking.length > 0 || b.verification.warnings.length > 0) && (
            <section className="rounded-xl border border-amber-500/40 bg-amber-500/5 p-3 text-xs" data-testid="xi-opt-verification">
              {b.verification.blocking.map((x, i) => <p key={i} className="text-rose-600">✕ {x}</p>)}
              {b.verification.warnings.map((x, i) => <p key={i} className="text-amber-700">! {x}</p>)}
            </section>
          )}
          <section className="rounded-xl border border-purple-500/30 bg-purple-500/5 p-4" data-testid="xi-opt-header">
            <p className="text-[11px] uppercase tracking-wide text-muted">{b.kind === "index" ? "Index options" : "Stock options"} · {b.underlying} · {b.horizon}</p>
            <p className="text-xl font-semibold">{b.name} <span className="text-sky-700">{num(b.spot)}</span> <span className="text-xs font-normal text-muted">chain: {b.chainSource === "broker" ? "broker (live)" : "NSE bhavcopy (end of day; IV and Greeks are model values)"} · {b.chainTime?.slice(0, 10) ?? "—"}</span></p>
            <p className="mt-1 text-xs text-soft">Regime: {b.regime.regime ?? "—"} (direction {num(b.regime.direction)}) · ATR {num(b.regime.atr)} · {b.regime.ivVsHv} <span className="text-muted">{b.regime.ivRankNote}</span></p>
            {b.chain && <p className="text-xs text-soft">PCR (OI) {num(b.chain.pcrOi)} · PCR (volume) {num(b.chain.pcrVolume)} · call OI walls {b.chain.callWalls.map((w) => w.strike).join(", ")} · put OI walls {b.chain.putWalls.map((w) => w.strike).join(", ")} · skew {num(b.chain.skewPts)} pts · ±1σ move {num(b.chain.expectedMove)} · max pain {num(b.chain.maxPain, 0)} <span className="text-muted">({b.chain.maxPainNote})</span></p>}
            {b.chain && b.chain.term.length > 1 && <p className="text-xs text-soft">Term structure: {b.chain.term.map((t) => `${t.expiry} ATM IV ${t.atmIv === null ? "—" : (t.atmIv * 100).toFixed(1) + "%"}`).join(" · ")}</p>}
            {b.futures && <p className="text-xs text-teal-700">Futures {b.futures.expiry}: {num(b.futures.price)} · basis {num(b.futures.basisPct)}% · positioning {b.futures.positioning ?? "—"} (inference)</p>}
            <p className="mt-1 flex flex-wrap gap-3 text-xs" data-testid="xi-opt-views">
              <Link href={b.views.underlying} className="text-sky-600 underline">1 · Underlying XChart</Link>
              <Link href={b.views.futures} className="text-sky-600 underline">2 · Futures</Link>
              {b.views.contract ? <Link href={b.views.contract} className="text-sky-600 underline">3 · Option contract chart</Link> : b.views.contractNote && <span className="text-amber-700">3 · Option contract chart: {b.views.contractNote}</span>}
              <a href="#payoff" className="text-sky-600 underline">4 · Payoff and scenarios</a>
              <Link href={b.views.manual} className="text-purple-700 underline">Manual Buy/Sell CE/PE analysis</Link>
              <span className="text-muted">Recommendation overlays on charts stay off until you turn them on.</span>
            </p>
          </section>

          <section className={card} data-testid="xi-opt-selection">
            <h2 className="mb-1 text-sm font-semibold text-purple-700">Contract selection</h2>
            <p className="mb-2 text-soft">{b.selectionRule}</p>
            {b.selected ? <ul className="mb-2 list-disc pl-4 text-soft">{b.selected.why.map((x, i) => <li key={i}>{x}</li>)}</ul> : <p className="mb-2 text-amber-700">No directional contract selected.</p>}
            <div className="space-y-3"><Candidates title="Call buying (CE)" rows={b.calls} selected={b.selected?.candidate.id ?? null} /><Candidates title="Put buying (PE)" rows={b.puts} selected={b.selected?.candidate.id ?? null} /></div>
            <p className="mt-1 text-[10px] text-muted">ᵐ model IV (implied from the premium). Feasibility compares the ±1σ implied move to expiry with the move to breakeven. Scores rank; they are not probabilities.</p>
          </section>

          {rec && (
            <section className={`rounded-xl border p-3 text-xs ${STATUS[rec.status].box}`} data-testid="xi-opt-recommendation">
              <div className="flex flex-wrap items-baseline gap-2"><h2 className="text-sm font-semibold">Recommendation</h2><span className={`font-semibold ${STATUS[rec.status].cls}`}>{STATUS[rec.status].label}</span><span className="font-mono text-[11px] text-purple-700">{rec.option.id}</span></div>
              <div className="mt-2 grid gap-3 lg:grid-cols-3">
                <div><h3 className="font-semibold text-sky-700">A · Underlying</h3><dl className="grid grid-cols-2 gap-1">
                  <Kv k="Price" v={num(rec.underlying.price)} /><Kv k="Entry zone" v={rec.underlying.entryZone ? `${num(rec.underlying.entryZone.low)}–${num(rec.underlying.entryZone.high)}` : "—"} />
                  <div className="col-span-2"><dt className="text-muted">Entry trigger</dt><dd>{rec.underlying.entryTrigger ?? "—"}</dd></div>
                  <Kv k="Invalidation / stop" v={num(rec.underlying.stop)} cls="text-down" /><Kv k="T1 · T2 · T3" v={`${num(rec.underlying.t1)} · ${num(rec.underlying.t2)} · ${num(rec.underlying.t3)}`} cls="text-up" />
                </dl></div>
                <div><h3 className="font-semibold text-purple-700">B · Option</h3><dl className="grid grid-cols-2 gap-1">
                  <Kv k="Contract" v={`BUY ${rec.option.strike} ${rec.option.right}`} /><Kv k="Expiry" v={`${rec.option.expiry} (${num(rec.option.daysToExpiry, 1)} d)`} />
                  <Kv k="Lot" v={num(rec.option.lot, 0)} /><Kv k="Premium · bid/ask" v={`${num(rec.option.premium)} · ${rec.option.bid === null ? "—" : `${num(rec.option.bid)}/${num(rec.option.ask)}`}`} />
                  <Kv k="Entry premium" v={rec.option.entryPremium ? `${num(rec.option.entryPremium.low)}–${num(rec.option.entryPremium.high)}` : "—"} /><Kv k="Premium stop" v={num(rec.option.premiumStop)} cls="text-down" />
                  <Kv k="Premium T1 · T2" v={`${num(rec.option.t1)} · ${num(rec.option.t2)}`} cls="text-up" /><Kv k="Time exit" v={rec.option.timeExit} />
                  <div className="col-span-2"><dt className="text-muted">Trailing stop</dt><dd>{rec.option.trailing}</dd></div>
                </dl></div>
                <div><h3 className="font-semibold text-purple-700">C · Quant (per lot)</h3><dl className="grid grid-cols-2 gap-1">
                  <Kv k="Maximum risk" v={rs(rec.quant.maxRiskPerLot)} cls="text-down" /><Kv k="Loss at stop" v={rs(rec.quant.lossAtStopPerLot)} cls="text-down" />
                  <Kv k="Profit T1 · T2" v={`${rs(rec.quant.profitT1PerLot)} · ${rs(rec.quant.profitT2PerLot)}`} cls="text-up" /><Kv k="Reward:risk" v={num(rec.quant.rewardRisk)} />
                  <Kv k="Breakeven at expiry" v={num(rec.quant.breakevenAtExpiry)} /><Kv k="Intrinsic · extrinsic" v={`${num(rec.quant.intrinsic)} · ${num(rec.quant.extrinsic)}`} />
                  <Kv k="Costs · slippage" v={`${rs(rec.quant.costsPerLot)} · ${rs(rec.quant.slippagePerLot)}`} /><Kv k="Lots · capital" v={`${num(rec.quant.lots, 0)} · ${rs(rec.quant.capitalRequired)}`} />
                  <div className="col-span-2"><dt className="text-muted">Worthless expiry</dt><dd>{rec.quant.worthlessIf}</dd></div>
                </dl></div>
              </div>
              <p className={`mt-2 font-medium ${rec.right === "PE" ? "text-down" : "text-up"}`} data-testid="xi-opt-outcome">{rec.outcome}</p>
              {rec.pending.length > 0 && (
                <div className="mt-1 rounded border border-amber-500/30 bg-amber-500/5 p-2" data-testid="xi-opt-pending">
                  <p className="text-[11px] font-semibold text-amber-700">Confirmation still needed (all of these):</p>
                  <ol className="list-decimal pl-4 text-[11px] text-soft">{rec.pending.map((x, i) => <li key={i}>{x}</li>)}</ol>
                </div>
              )}
              <div className="mt-2 grid gap-2 sm:grid-cols-2">
                {rec.supporting.length > 0 && <ul className="list-disc pl-4 text-[11px] text-soft">{rec.supporting.map((x, i) => <li key={i}><span className="text-up">+</span> {x}</li>)}</ul>}
                {rec.contradicting.length > 0 && <ul className="list-disc pl-4 text-[11px] text-soft">{rec.contradicting.map((x, i) => <li key={i}><span className="text-down">−</span> {x}</li>)}</ul>}
              </div>
              {rec.unmet.length > 0 && <ul className="mt-1 list-disc pl-4 text-[11px] text-amber-700">{rec.unmet.map((x, i) => <li key={i}>{x}</li>)}</ul>}
              <ul className="mt-1 list-disc pl-4 text-[11px] text-rose-600">{rec.disclosures.map((x, i) => <li key={i}>{x}</li>)}</ul>
            </section>
          )}

          {b.greeks.length > 0 && (
            <section className={`${card} overflow-x-auto`} data-testid="xi-opt-greeks">
              <h2 className="mb-1 text-sm font-semibold text-purple-700">Greeks (long position)</h2>
              <table className="w-full min-w-[640px]"><thead className="text-muted"><tr><th className="text-left">Greek</th><th className="pl-3 text-right">Per unit</th><th className="pl-3 text-right">Per lot</th><th className="pl-3 text-right">Per position</th><th className="pl-2 text-left">Unit</th><th className="pl-2 text-left">Meaning</th><th className="pl-2 text-left">Source</th></tr></thead>
                <tbody>{b.greeks.map((g) => <tr key={g.greek} className="border-t border-line align-top"><td className="font-medium text-purple-700">{g.greek}</td><td className="pl-3 text-right">{g.perUnit ?? "—"}</td><td className="pl-3 text-right">{num(g.perLot)}</td><td className="pl-3 text-right">{num(g.perPosition)}</td><td className="pl-2 text-muted">{g.unit}</td><td className="pl-2 text-soft">{g.meaning}</td><td className="pl-2 text-[10px] text-muted">{g.source}</td></tr>)}</tbody></table>
              <p className="mt-1 text-[10px] text-muted">A short position has the opposite signs. Per position uses the lots within the risk limit (one lot when none fit).</p>
            </section>
          )}

          <section id="payoff" className="grid gap-3 lg:grid-cols-2">
            {b.payoff.length > 0 && (
              <div className={card} data-testid="xi-opt-payoff">
                <h2 className="mb-1 text-sm font-semibold text-sky-700">Payoff (selected option, per lot)</h2>
                <PayoffChart points={b.payoff.map((p) => ({ s: p.s, pnl: p.expiry }))} theoretical={b.payoff.filter((p) => p.now !== null).map((p) => ({ s: p.s, pnl: p.now! }))} spot={b.spot} breakevens={rec?.quant.breakevenAtExpiry ? [rec.quant.breakevenAtExpiry] : []} height={180} />
                <p className="text-[10px] text-muted">Green: profit, red: loss, at expiry (contractual: intrinsic value − premium). Dashed purple: theoretical value today (model, same IV).</p>
              </div>
            )}
            {b.scenarios.length > 0 && (
              <div className={`${card} overflow-x-auto`} data-testid="xi-opt-scenarios">
                <h2 className="mb-1 text-sm font-semibold text-sky-700">Scenarios (theoretical)</h2>
                <table className="w-full"><thead className="text-muted"><tr><th className="text-left">Scenario</th><th className="text-right">Underlying</th><th className="text-right">Option</th><th className="text-right">P&amp;L / lot</th></tr></thead>
                  <tbody>{b.scenarios.map((s) => <tr key={s.label} className="border-t border-line"><td>{s.label}</td><td className="text-right">{num(s.spot)}</td><td className="text-right">{num(s.value)}</td><td className={`text-right font-medium ${s.pnlPerLot >= 0 ? "text-up" : "text-down"}`}>{rs(s.pnlPerLot)}</td></tr>)}</tbody></table>
                <p className="mt-1 text-[10px] text-muted">Repriced with the model the IV came from; estimates, not quotes.</p>
              </div>
            )}
          </section>

          <section className={card} data-testid="xi-opt-selling">
            <h2 className="mb-1 text-sm font-semibold text-amber-700">Call and put selling (analysis only)</h2>
            {b.selling.map((x) => (
              <div key={x.right} className="border-t border-line py-1">
                <p><span className="font-medium">SELL {x.strike} {x.right}</span> {x.expiry} · engine: {x.status} · maximum loss: <span className="text-down">{x.maxLoss}</span></p>
                <ul className="list-disc pl-4 text-[11px] text-soft">{x.reasons.map((r, i) => <li key={i}>{r}</li>)}</ul>
                <ul className="list-disc pl-4 text-[11px] text-rose-600">{x.disclosures.map((r, i) => <li key={i}>{r}</li>)}</ul>
              </div>
            ))}
          </section>

          <section className={card} data-testid="xi-opt-strategies">
            <h2 className="mb-1 text-sm font-semibold text-purple-700">Multi-leg strategies (defined risk)</h2>
            <p className="mb-2 text-soft">{b.strategyNote}</p>
            <div className="overflow-x-auto"><table className="w-full min-w-[760px]"><thead className="text-muted"><tr>{["Strategy", "View", "Legs", "Net premium/lot", "Max loss", "Max profit", "R:R", "Breakevens", "Δ · Θ · Vega", "Decay", "Volatility", "Liquidity", "Score"].map((h) => <th key={h} className="px-1 text-left">{h}</th>)}</tr></thead>
              <tbody>{b.strategies.map((s) => <tr key={s.id} className="border-t border-line align-top"><td className="px-1 font-medium">{s.name}</td><td className="px-1">{s.view}</td><td className="px-1 text-[10px] text-soft">{s.legs.length ? s.legs.join("; ") : "withheld (trade-plan detail)"}</td><td className="px-1">{rs(s.netPremium)}</td><td className="px-1 text-down">{rs(s.maxLoss === null ? null : Math.abs(s.maxLoss))}</td><td className="px-1 text-up">{s.unlimitedProfit ? "unlimited" : rs(s.maxProfit)}</td><td className="px-1">{num(s.rewardRisk)}</td><td className="px-1">{s.breakevens.map((x) => num(x, 0)).join(", ")}</td><td className="px-1 text-purple-700">{s.netGreeks ? `${num(s.netGreeks.delta, 2)} · ${num(s.netGreeks.theta)} · ${num(s.netGreeks.vega)}` : "—"}</td><td className="px-1">{s.thetaNote}</td><td className="px-1">{s.volNote}</td><td className="px-1 text-teal-700">spread {s.worstSpreadPct ?? "—"}% · min OI {num(s.minOi, 0)}</td><td className="px-1 font-semibold">{s.score ?? "—"}</td></tr>)}</tbody></table></div>
            <div className="mt-2 grid gap-3 lg:grid-cols-2">{b.strategies.slice(0, 2).map((s) => (
              <div key={s.id}><p className="font-medium">{s.name}</p><PayoffChart points={s.payoff.map((p) => ({ s: p.s, pnl: p.expiry }))} theoretical={s.payoff.filter((p) => p.now !== null).map((p) => ({ s: p.s, pnl: p.now! }))} spot={b!.spot} breakevens={s.breakevens} height={140} /></div>
            ))}</div>
          </section>
          <p className="text-[10px] text-muted">Generated {b.generatedAt} · {b.durationMs} ms · sources: {b.provenance.map((p) => `${p.source} (${p.freshness})`).join(", ")}. Margin for option selling is not available from any configured source.</p>
        </div>
      )}
      <AgentDiscoveryPanel agent="options" />
    </div>
  );
}
