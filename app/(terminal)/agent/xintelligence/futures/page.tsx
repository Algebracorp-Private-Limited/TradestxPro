import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getSessionUser } from "@/lib/auth";
import { isAdmin } from "@/lib/admin";
import { AGENTS_OFF, agentAccess } from "@/lib/agent/http";
import { ownerUserId } from "@/lib/agent/store";
import { AgentDiscoveryPanel } from "@/components/agent/agent-discovery-panel";
import { futuresIntelligence, type FuturesBrief } from "@/lib/intelligence/xi/futures-server";
import type { FuturesOpportunity, FuturesStatus } from "@/lib/intelligence/xi/futures-research";

import { InstrumentPicker } from "@/components/agent/instrument-picker";
import { MultiResults } from "@/components/agent/multi-results";
import { mapLimit, parsePicked, type SummaryRow, ADMIN_MAX_PICK, PAGE_BUDGET_MS } from "@/lib/intelligence/xi/multi";
export const maxDuration = 300;

function summary(sym: string, r: FuturesBrief | { error: string } | null, error?: string): SummaryRow {
  const href = `/agent/xintelligence/futures?symbol=${encodeURIComponent(sym)}`;
  if (error || !r || "error" in r) return { symbol: sym, status: "error", tone: "muted", href, error: error ?? (r && "error" in r ? r.error : "No result.") };
  const n = (x: number | null | undefined) => (x === null || x === undefined ? null : x.toLocaleString("en-IN", { maximumFractionDigits: 2 }));
  const rank: FuturesStatus[] = ["qualified", "watch", "not-qualified", "insufficient"];
  const o = [...r.opportunities].sort((a, b) => rank.indexOf(a.status) - rank.indexOf(b.status))[0];
  if (!o) return { symbol: sym, status: "no setup", tone: "muted", note: r.positioningNote, href, chart: r.chartUrls.derivatives };
  return {
    symbol: sym, status: `${o.positioning ? `${o.positioning.label} · ` : ""}${STATUS[o.status].label}${o.side ? ` (${o.side.toLowerCase()})` : ""} · ${o.label}${o.contract ? ` · ${o.contract.expiry}` : ""}`, tone: o.status === "qualified" ? (o.side === "SHORT" ? "down" : "up") : o.status === "watch" ? "warn" : "muted",
    side: o.side, entry: o.entryZone ? `${n(o.entryZone.low)}–${n(o.entryZone.high)}` : n(o.entryTrigger), stop: n(o.stop),
    targets: o.targets.length ? o.targets.map((t) => n(t.price)).join(" / ") : null, note: o.outcome, href, chart: r.chartUrls.derivatives,
  };
}

export async function generateMetadata(): Promise<Metadata> {
  return (await agentAccess(await getSessionUser(), false)) === "on" ? { title: "Futures intelligence", robots: { index: false, follow: false } } : {};
}

const card = "rounded-xl border border-line bg-panel p-3 text-xs";
const num = (x: number | null | undefined, d = 2) => (x === null || x === undefined || !Number.isFinite(x) ? "—" : x.toLocaleString("en-IN", { maximumFractionDigits: d }));
const STATUS: Record<FuturesStatus, { label: string; cls: string; box: string }> = {
  qualified: { label: "Qualified", cls: "text-up", box: "border-emerald-500/40 bg-emerald-500/5" },
  watch: { label: "Setup found, awaiting confirmation", cls: "text-amber-700", box: "border-amber-500/40 bg-amber-500/5" },
  "not-qualified": { label: "Not qualified", cls: "text-down", box: "border-rose-500/30 bg-rose-500/5" },
  insufficient: { label: "Insufficient data", cls: "text-muted", box: "border-line bg-panel" },
};
const POS: Record<string, string> = { "long buildup": "text-up", "short covering": "text-emerald-600", "short buildup": "text-down", "long unwinding": "text-rose-500", "no change": "text-muted" };
const LEAN: Record<string, string> = { bullish: "text-up", bearish: "text-down", neutral: "text-soft" };

function Opp({ o }: { o: FuturesOpportunity }) {
  const st = STATUS[o.status];
  return (
    <section className={`rounded-xl border p-3 text-xs ${st.box}`} data-testid={`xi-fut-opp-${o.horizon}`}>
      <div className="flex flex-wrap items-baseline gap-2">
        <h3 className="text-sm font-semibold">{o.label}</h3>
        <span className={`font-semibold ${st.cls}`}>{st.label}</span>
        {o.side && <span className={o.side === "LONG" ? "text-up" : "text-down"}>{o.side}</span>}
        <span className="ml-auto text-muted">{o.holding}</span>
      </div>
      {o.contract && <p className="mt-1 font-mono text-[11px] text-teal-700">{o.contract.id} · {o.contract.exchange} · expiry {o.contract.expiry} ({o.contract.daysToExpiry} days) · lot {o.contract.lot}</p>}
      {o.positioning && <p className="mt-1"><span className="text-muted">Positioning today:</span> <span className={`font-semibold ${POS[o.positioning.label] ?? ""}`} data-testid="xi-fut-positioning">{o.positioning.label}</span> <span className="text-[11px] text-muted">({o.positioning.text} An inference from price and open interest, not proof of who traded.)</span></p>}
      <p className={`mt-1 font-medium ${o.side === "SHORT" ? "text-down" : o.side === "LONG" ? "text-up" : "text-soft"}`} data-testid="xi-fut-outcome">{o.outcome}</p>
      {o.pending.length > 0 && (
        <div className="mt-1 rounded border border-amber-500/30 bg-amber-500/5 p-2" data-testid="xi-fut-pending">
          <p className="text-[11px] font-semibold text-amber-700">Confirmation still needed (all of these):</p>
          <ol className="list-decimal pl-4 text-[11px] text-soft">{o.pending.map((x, i) => <li key={i}>{x}</li>)}</ol>
        </div>
      )}
      <p className="mt-1 text-soft">{o.thesis}</p>
      {(o.entryTrigger !== null || o.stop !== null) && (
        <dl className="mt-2 grid grid-cols-2 gap-x-3 gap-y-1 sm:grid-cols-4">
          <div><dt className="text-muted">Entry trigger</dt><dd className="font-medium text-sky-700">{num(o.entryTrigger)}</dd></div>
          <div><dt className="text-muted">Entry zone</dt><dd>{o.entryZone ? `${num(o.entryZone.low)}–${num(o.entryZone.high)}` : "—"}</dd></div>
          <div><dt className="text-muted">Stop-loss</dt><dd className="font-medium text-down">{num(o.stop)}</dd></div>
          <div><dt className="text-muted">Targets</dt><dd className="font-medium text-up">{o.targets.map((t) => num(t.price)).join(" · ") || "—"}</dd></div>
        </dl>
      )}
      {o.trailing && o.entryTrigger !== null && <p className="text-[11px] text-muted">Trailing: {o.trailing}</p>}
      {o.perLot && (
        <p className="mt-1 text-soft" data-testid={`xi-fut-perlot-${o.horizon}`}>Per lot: notional ₹{num(o.perLot.notional, 0)}{o.perLot.lossAtStop !== null ? ` · loss at stop ₹${num(o.perLot.lossAtStop, 0)} · profit at T1 ₹${num(o.perLot.profitT1, 0)} · at T2 ₹${num(o.perLot.profitT2, 0)}` : ""} · round-trip costs ₹{num(o.perLot.costs, 0)}{o.perLot.lossAtStop !== null ? ` · R:R ${num(o.rewardRisk)}` : ""}{o.sizing ? ` · within the risk limit: ${num(o.sizing.lots, 0)} lot(s), planned risk ₹${num(o.sizing.plannedRisk, 0)}` : ""}</p>
      )}
      <p className="mt-1 text-amber-700">Margin: {o.margin.note}</p>
      <div className="mt-1 grid gap-2 sm:grid-cols-2">
        {o.supporting.length > 0 && <ul className="list-disc pl-4 text-[11px] text-soft">{o.supporting.map((x, i) => <li key={i}><span className="text-up">+</span> {x}</li>)}</ul>}
        {o.contradicting.length > 0 && <ul className="list-disc pl-4 text-[11px] text-soft">{o.contradicting.map((x, i) => <li key={i}><span className="text-down">−</span> {x}</li>)}</ul>}
      </div>
      {o.unmet.length > 0 && <ul className="mt-1 list-disc pl-4 text-[11px] text-amber-700">{o.unmet.map((x, i) => <li key={i}>{x}</li>)}</ul>}
      {o.reversal.length > 0 && <details className="mt-1"><summary className="cursor-pointer text-[11px] text-muted">Reversal conditions and risk</summary>
        <ul className="list-disc pl-4 text-[11px] text-soft">{o.reversal.map((x, i) => <li key={i}>{x}</li>)}</ul>
        <ul className="mt-1 list-disc pl-4 text-[11px] text-rose-600">{o.risk.map((x, i) => <li key={i}>{x}</li>)}</ul>
      </details>}
    </section>
  );
}

/** XI.09 futures intelligence (owner only). Research only: no order is placed. */
export default async function FuturesIntelligencePage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const user = await getSessionUser();
  if (!isAdmin(user)) notFound();
  const access = await agentAccess(user);
  if (access === "hidden") notFound();
  if (access !== "on") return <p className="rounded-xl border border-line bg-panel p-5 text-sm text-muted">{AGENTS_OFF}</p>;
  const sp = await searchParams;
  const picked = parsePicked(sp.symbol, ADMIN_MAX_PICK).filter((p) => !p.isIndex);
  const symbol = picked.length === 1 ? picked[0].symbol : "";
  let b: FuturesBrief | null = null;
  let error: string | null = null;
  let many: SummaryRow[] | null = null;
  if (picked.length > 1) {
    const owner = await ownerUserId();
    const res = await mapLimit(picked, 2, (p) => futuresIntelligence(owner?.id ?? user!.id, p.symbol), PAGE_BUDGET_MS);
    many = res.map((r, i) => (r.ok ? summary(picked[i].symbol, r.v) : summary(picked[i].symbol, null, r.error)));
  }
  if (symbol) {
    const owner = await ownerUserId();
    try {
      const r = await futuresIntelligence(owner?.id ?? user!.id, symbol);
      if ("error" in r) error = r.error;
      else b = r;
    } catch (e) {
      error = (e as Error).message || "Research failed.";
    }
  }
  return (
    <div className="space-y-4" data-testid="xi-futures">
      <header className="space-y-1">
        <div className="flex flex-wrap items-baseline gap-3">
          <h1 className="text-xl font-semibold">Futures intelligence</h1>
          <Link href="/agent/xintelligence" className="text-xs text-sky-600 underline">All agents →</Link>
          <Link href="/agent/xintelligence/equity" className="text-xs text-sky-600 underline">Equity intelligence →</Link>
        </div>
        <p className="text-sm text-muted">Index and stock futures: every listed expiry with its price and open-interest change, the positioning matrix, rollover, basis and carry, and a conditional plan that qualifies only when the futures engine, the multi-timeframe profile and the positioning agree. Research only: no order is placed.</p>
      </header>
      <form method="get" action="/agent/xintelligence/futures" className="flex flex-wrap items-end gap-2 rounded-xl border border-line bg-panel p-3 text-xs" data-testid="xi-fut-form">
        <div className="flex flex-col gap-1">F&amp;O underlyings (index derivatives, or stocks by sector)<InstrumentPicker mode="fo" defaultValue={picked.map((p) => p.value)} max={ADMIN_MAX_PICK} required testId="fo-picker" /></div>
        <button className="rounded bg-purple-600 px-3 py-1.5 font-medium text-white">Research</button>
        {picked.length > 0 && <Link href="/agent/xintelligence/futures" className="rounded border border-line px-3 py-1.5">Clear</Link>}
      </form>
      {error && <p className="rounded-xl border border-rose-500/40 bg-rose-500/5 p-3 text-sm text-rose-600">{error}</p>}
      {many && <MultiResults rows={many} title="Futures research" />}
      {b && (
        <div className="space-y-3">
          {(b.verification.blocking.length > 0 || b.verification.warnings.length > 0) && (
            <section className="rounded-xl border border-amber-500/40 bg-amber-500/5 p-3 text-xs" data-testid="xi-fut-verification">
              {b.verification.blocking.map((x, i) => <p key={i} className="text-rose-600">✕ {x}</p>)}
              {b.verification.warnings.map((x, i) => <p key={i} className="text-amber-700">! {x}</p>)}
            </section>
          )}
          <section className="rounded-xl border border-teal-500/30 bg-teal-500/5 p-4" data-testid="xi-fut-header">
            <p className="text-[11px] uppercase tracking-wide text-muted">{b.assetClass === "index" ? "Index futures" : "Stock futures"} · {b.underlying}</p>
            <p className="text-xl font-semibold">{b.name} <span className="text-sky-700">{num(b.spot)}</span> <span className="text-xs font-normal text-muted">underlying, session {b.spotTime ?? "—"}</span></p>
            <p className="mt-1 text-xs text-soft">Basis {num(b.basis.now)} ({num(b.basis.pct)}%) · annualised carry {num(b.basis.annualisedCarryPct)}% · roll spread {num(b.basis.rollSpread)} · <span className="text-teal-700">{b.basis.note}</span></p>
            <p className="text-xs text-soft">Rollover: {b.rollover.note} Aggregate positioning: <span className={POS[b.rollover.aggregate?.label ?? ""] ?? "text-muted"}>{b.rollover.aggregate?.label ?? "—"}</span>.</p>
            {b.basis.rollNote && <p className="text-xs text-amber-700">{b.basis.rollNote}</p>}
            <p className="mt-1 flex flex-wrap gap-3 text-xs"><Link href={b.chartUrls.underlying} className="text-sky-600 underline">Open underlying in XChart</Link><Link href={b.chartUrls.derivatives} className="text-sky-600 underline">Futures contracts and charts</Link></p>
          </section>
          <section className={`${card} overflow-x-auto`} data-testid="xi-fut-contracts">
            <h2 className="mb-1 text-sm font-semibold text-teal-700">Contracts and positioning</h2>
            <table className="w-full min-w-[620px]">
              <thead className="text-muted"><tr><th className="text-left">Contract</th><th className="text-right">Lot</th><th className="text-right">Price</th><th className="text-right">Change</th><th className="text-right">OI</th><th className="text-right">OI change</th><th className="text-right">Basis</th><th className="text-left pl-2">Positioning</th></tr></thead>
              <tbody>{b.contracts.map((c) => (
                <tr key={c.id} className="border-t border-line"><td className="py-0.5 font-mono text-[11px]">{c.id}</td><td className="text-right">{num(c.lot, 0)}</td><td className="text-right">{num(c.price)}</td><td className={`text-right ${(c.priceChangePct ?? 0) >= 0 ? "text-up" : "text-down"}`}>{num(c.priceChangePct)}%</td><td className="text-right">{num(c.oi, 0)}</td><td className={`text-right ${c.oiChange >= 0 ? "text-teal-700" : "text-amber-700"}`}>{num(c.oiChange, 0)}</td><td className="text-right">{num(c.basis)}</td><td className={`pl-2 ${POS[c.positioning?.label ?? ""] ?? "text-muted"}`}>{c.positioning?.label ?? "—"}</td></tr>
              ))}</tbody>
            </table>
            <p className="mt-1 text-[10px] text-muted">{b.positioningNote}</p>
          </section>
          <section className="grid gap-3 lg:grid-cols-2" data-testid="xi-fut-opportunities">{b.opportunities.map((o) => <Opp key={o.horizon} o={o} />)}</section>
          <section className={card} data-testid="xi-fut-structure">
            <h2 className="mb-1 text-sm font-semibold text-sky-700">Technical structure (underlying, daily)</h2>
            {b.levels && <p className="text-soft">Futures support {b.levels.support.map((x) => num(x)).join("–") || "none"} · resistance {b.levels.resistance.map((x) => num(x)).join("–") || "none"} <span className="text-[10px] text-muted">({b.levels.note})</span></p>}
            <ul className="mt-1 space-y-0.5">{b.structure.map((x) => <li key={x.label}><span className="font-medium">{x.label}:</span> <span className="text-soft">{x.value}</span> <span className={x.lean ? LEAN[x.lean] : "text-muted"}>{x.lean ?? ""}</span></li>)}</ul>
          </section>
          <p className="text-[10px] text-muted">Plans are conditional research levels on end-of-day or delayed prices unless a broker quote is connected. A stop is not a guaranteed fill. Rank scores are not probabilities. Generated {b.generatedAt} · {b.durationMs} ms · sources: {b.provenance.map((p) => `${p.source} (${p.freshness})`).join(", ")}</p>
        </div>
      )}
      <AgentDiscoveryPanel agent="futures" />
    </div>
  );
}
