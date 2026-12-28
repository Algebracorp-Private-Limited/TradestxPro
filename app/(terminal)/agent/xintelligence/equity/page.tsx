import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getSessionUser } from "@/lib/auth";
import { isAdmin } from "@/lib/admin";
import { AGENTS_OFF, agentAccess } from "@/lib/agent/http";
import { ownerUserId } from "@/lib/agent/store";
import { AgentDiscoveryPanel } from "@/components/agent/agent-discovery-panel";
import { equityIntelligence, type EquityBrief } from "@/lib/intelligence/xi/equity-server";
import type { AnalysisItem, Opportunity, OpportunityStatus } from "@/lib/intelligence/xi/equity-research";
import { InstrumentPicker } from "@/components/agent/instrument-picker";
import { MultiResults } from "@/components/agent/multi-results";
import { mapLimit, parsePicked, type SummaryRow, ADMIN_MAX_PICK, PAGE_BUDGET_MS } from "@/lib/intelligence/xi/multi";

export const maxDuration = 300;

/** Summary line of one stock: its best opportunity (qualified first, then watch). */
function summary(sym: string, r: EquityBrief | { error: string } | null, error?: string): SummaryRow {
  const href = `/agent/xintelligence/equity?symbol=${encodeURIComponent(sym)}`;
  if (error || !r || "error" in r) return { symbol: sym, status: "error", tone: "muted", href, error: error ?? (r && "error" in r ? r.error : "No result.") };
  const rank: OpportunityStatus[] = ["qualified", "watch", "not-qualified", "insufficient"];
  const o = [...r.opportunities].sort((a, b) => rank.indexOf(a.status) - rank.indexOf(b.status))[0];
  if (!o) return { symbol: sym, status: "no setup", tone: "muted", href, chart: r.chartUrl };
  const n = (x: number | null | undefined) => (x === null || x === undefined ? null : x.toLocaleString("en-IN", { maximumFractionDigits: 2 }));
  return {
    symbol: sym, status: `${o.lean ? `${o.lean} · ` : ""}${STATUS[o.status].label} · ${o.label}`, tone: o.status === "qualified" ? "up" : o.lean === "bearish" ? "down" : o.status === "watch" ? "warn" : "muted",
    side: o.direction === "long" ? "BUY" : null,
    entry: o.entryZone ? `${n(o.entryZone.low)}–${n(o.entryZone.high)}` : o.entryTrigger, stop: n(o.stop),
    targets: o.targets.length ? o.targets.map((t) => n(t.price)).join(" / ") : null,
    note: o.outcome, href, chart: r.chartUrl,
  };
}

export async function generateMetadata(): Promise<Metadata> {
  return (await agentAccess(await getSessionUser(), false)) === "on" ? { title: "Equity intelligence", robots: { index: false, follow: false } } : {};
}

const card = "rounded-xl border border-line bg-panel p-3 text-xs";
const num = (x: number | null | undefined, d = 2) => (x === null || x === undefined || !Number.isFinite(x) ? "—" : x.toLocaleString("en-IN", { maximumFractionDigits: d }));
const STATUS: Record<OpportunityStatus, { label: string; cls: string; box: string }> = {
  qualified: { label: "Qualified", cls: "text-up", box: "border-emerald-500/40 bg-emerald-500/5" },
  watch: { label: "Setup found, awaiting confirmation", cls: "text-amber-700", box: "border-amber-500/40 bg-amber-500/5" },
  "not-qualified": { label: "Not qualified", cls: "text-down", box: "border-rose-500/30 bg-rose-500/5" },
  insufficient: { label: "Insufficient data", cls: "text-muted", box: "border-line bg-panel" },
};
const LEAN: Record<string, string> = { bullish: "text-up", bearish: "text-down", neutral: "text-soft" };

function Card({ o, b }: { o: Opportunity; b: EquityBrief }) {
  const st = STATUS[o.status];
  return (
    <section className={`rounded-xl border p-3 text-xs ${st.box}`} data-testid={`xi-eq-opp-${o.horizon}`}>
      <div className="flex flex-wrap items-baseline gap-2">
        <h3 className="text-sm font-semibold">{o.label}</h3>
        <span className={`font-semibold ${st.cls}`}>{st.label}</span>
        <span className="rounded bg-slate-100 px-1 text-[10px] text-muted">{o.thesisKind} thesis</span>
        <span className="ml-auto text-muted">hold {o.holding}</span>
      </div>
      <p className={`mt-1 font-medium ${o.lean ? LEAN[o.lean] : "text-soft"}`} data-testid="xi-eq-outcome">{o.outcome}</p>
      {o.pending.length > 0 && (
        <div className="mt-1 rounded border border-amber-500/30 bg-amber-500/5 p-2" data-testid="xi-eq-pending">
          <p className="text-[11px] font-semibold text-amber-700">Confirmation still needed (all of these):</p>
          <ol className="list-decimal pl-4 text-[11px] text-soft">{o.pending.map((x, i) => <li key={i}>{x}</li>)}</ol>
        </div>
      )}
      <p className="mt-1 text-soft">{o.thesis}</p>
      {(o.entryZone || o.stop !== null || o.targets.length > 0 || o.valuationScenarios) && (
        <dl className="mt-2 grid grid-cols-2 gap-x-3 gap-y-1 sm:grid-cols-4">
          {o.entryTrigger && <div className="col-span-2 sm:col-span-4"><dt className="text-muted">Entry trigger</dt><dd>{o.entryTrigger}</dd></div>}
          <div><dt className="text-muted">Entry zone</dt><dd className="font-medium text-sky-700">{o.entryZone ? `₹${num(o.entryZone.low)}–₹${num(o.entryZone.high)}` : "—"}</dd></div>
          <div><dt className="text-muted">{o.thesisKind === "fundamental" ? "Stop" : "Stop-loss"}</dt><dd className="font-medium text-down">{o.stop !== null ? `₹${num(o.stop)}` : o.thesisKind === "fundamental" ? "thesis invalidation" : "—"}</dd></div>
          <div className="col-span-2"><dt className="text-muted">{o.valuationScenarios ? "Valuation scenarios" : "Targets"}</dt><dd className="font-medium text-up">
            {o.valuationScenarios ? `bear ₹${num(o.valuationScenarios.bear)} · base ₹${num(o.valuationScenarios.base)} · bull ₹${num(o.valuationScenarios.bull)}` : o.targets.map((t) => `${t.label.split(" (")[0]} ₹${num(t.price)}`).join(" · ") || "—"}
          </dd></div>
        </dl>
      )}
      {o.risk && (
        <p className="mt-1 text-soft">Risk ₹{num(o.risk.riskPerShare)}/share · R:R {num(o.risk.rewardRisk)} · qty {num(o.risk.quantity, 0)} · capital ₹{num(o.risk.capital, 0)} · planned loss at stop ₹{num(o.risk.maxLoss, 0)} · costs ₹{num(o.risk.costs, 0)}{o.risk.timeExit ? ` · ${o.risk.timeExit}` : ""}</p>
      )}
      {o.risk?.trailing && <p className="text-[11px] text-muted">Trailing: {o.risk.trailing}</p>}
      {o.invalidation.length > 0 && <p className="mt-1"><span className="text-muted">Invalidation:</span> {o.invalidation.join("; ")}</p>}
      <div className="mt-1 grid gap-2 sm:grid-cols-2">
        {o.supporting.length > 0 && <ul className="list-disc pl-4 text-[11px] text-soft">{o.supporting.map((x, i) => <li key={i}><span className="text-up">+</span> {x}</li>)}</ul>}
        {o.contradicting.length > 0 && <ul className="list-disc pl-4 text-[11px] text-soft">{o.contradicting.map((x, i) => <li key={i}><span className="text-down">−</span> {x}</li>)}</ul>}
      </div>
      {o.unmet.length > 0 && <ul className="mt-1 list-disc pl-4 text-[11px] text-amber-700">{o.unmet.map((x, i) => <li key={i}>{x}</li>)}</ul>}
      <p className="mt-1 flex flex-wrap gap-3 text-[11px]">
        <Link href={b.chartUrl} className="text-sky-600 underline">Open in XChart</Link>
        {o.thesisKind === "fundamental"
          ? <Link href={`/agent/xintelligence/fundamentals?symbol=${encodeURIComponent(b.symbol)}`} className="text-sky-600 underline">Full research report</Link>
          : <Link href={`/agent/xintelligence/technical?symbol=${encodeURIComponent(b.symbol)}&asset=equity&horizon=${o.horizon === "medium-term" ? "investment" : o.horizon}`} className="text-sky-600 underline">Full research report</Link>}
      </p>
    </section>
  );
}

function Analysis({ rows }: { rows: AnalysisItem[] }) {
  return (
    <section className={`${card} overflow-x-auto`} data-testid="xi-eq-analysis">
      <h2 className="mb-1 text-sm font-semibold text-sky-700">Analysis</h2>
      <table className="w-full min-w-[520px]">
        <thead className="text-muted"><tr><th className="text-left">Area</th><th className="text-left">Reading</th><th className="text-left">Lean</th><th className="text-left">Source</th></tr></thead>
        <tbody>{rows.map((r) => (
          <tr key={r.id} className="border-t border-line align-top"><td className="py-0.5 pr-2 font-medium">{r.label}</td><td className="pr-2 text-soft">{r.value}</td><td className={r.lean ? LEAN[r.lean] : "text-muted"}>{r.lean ?? "not evaluated"}</td><td className="text-[10px] text-muted">{r.source}</td></tr>
        ))}</tbody>
      </table>
    </section>
  );
}

/** XI.08 equity intelligence (owner only). Research only. */
export default async function EquityIntelligencePage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const user = await getSessionUser();
  if (!isAdmin(user)) notFound();
  const access = await agentAccess(user);
  if (access === "hidden") notFound();
  if (access !== "on") return <p className="rounded-xl border border-line bg-panel p-5 text-sm text-muted">{AGENTS_OFF}</p>;
  const sp = await searchParams;
  const picked = parsePicked(sp.symbol, ADMIN_MAX_PICK).filter((p) => !p.isIndex);
  const symbol = picked.length === 1 ? picked[0].symbol : "";
  let b: EquityBrief | null = null;
  let error: string | null = null;
  let many: SummaryRow[] | null = null;
  if (picked.length > 1) {
    const owner = await ownerUserId();
    const res = await mapLimit(picked, 3, (p) => equityIntelligence(owner?.id ?? user!.id, p.symbol), PAGE_BUDGET_MS);
    many = res.map((r, i) => (r.ok ? summary(picked[i].symbol, r.v) : summary(picked[i].symbol, null, r.error)));
  }
  if (symbol) {
    const owner = await ownerUserId();
    try {
      const r = await equityIntelligence(owner?.id ?? user!.id, symbol);
      if ("error" in r) error = r.error;
      else b = r;
    } catch (e) {
      error = (e as Error).message || "Research failed.";
    }
  }
  const counts = b ? (Object.keys(STATUS) as OpportunityStatus[]).map((k) => [k, b!.opportunities.filter((o) => o.status === k).length] as const) : [];
  return (
    <div className="space-y-4" data-testid="xi-equity">
      <header className="space-y-1">
        <div className="flex flex-wrap items-baseline gap-3">
          <h1 className="text-xl font-semibold">Equity intelligence</h1>
          <Link href="/agent/xintelligence" className="text-xs text-sky-600 underline">All agents →</Link>
          <Link href="/agent/xintelligence/market" className="text-xs text-sky-600 underline">Market opportunities →</Link>
        </div>
        <p className="text-sm text-muted">One stock across six horizons. Trading horizons qualify only when the equity engine has a plan and the horizon&apos;s multi-timeframe profile qualifies the same direction with at least five independent evidence groups; long-term qualifies on fundamentals. Research only: no order is placed.</p>
      </header>
      <form method="get" action="/agent/xintelligence/equity" className="flex flex-wrap items-end gap-2 rounded-xl border border-line bg-panel p-3 text-xs" data-testid="xi-eq-form">
        <div className="flex flex-col gap-1">NSE stocks (choose an index, then its components)<InstrumentPicker mode="equity" max={ADMIN_MAX_PICK} defaultValue={picked.map((p) => p.value)} required testId="eq-picker" /></div>
        <button className="rounded bg-purple-600 px-3 py-1.5 font-medium text-white">Research</button>
        {picked.length > 0 && <Link href="/agent/xintelligence/equity" className="rounded border border-line px-3 py-1.5">Clear</Link>}
      </form>
      {error && <p className="rounded-xl border border-rose-500/40 bg-rose-500/5 p-3 text-sm text-rose-600">{error}</p>}
      {many && <MultiResults rows={many} title="Equity research" />}
      {b && (
        <div className="space-y-3">
          {(b.verification.blocking.length > 0 || b.verification.warnings.length > 0) && (
            <section className="rounded-xl border border-amber-500/40 bg-amber-500/5 p-3 text-xs" data-testid="xi-eq-verification">
              {b.verification.blocking.map((x, i) => <p key={i} className="text-rose-600">✕ {x}</p>)}
              {b.verification.warnings.map((x, i) => <p key={i} className="text-amber-700">! {x}</p>)}
            </section>
          )}
          <section className="rounded-xl border border-sky-500/30 bg-sky-500/5 p-4" data-testid="xi-eq-header">
            <p className="text-[11px] uppercase tracking-wide text-muted">{b.exchange}:{b.symbol}{b.industry ? ` · ${b.industry}` : ""}</p>
            <p className="text-xl font-semibold">{b.name} <span className="text-sky-700">₹{num(b.price)}</span> <span className="text-xs font-normal text-muted">as of {b.priceTime?.slice(0, 10) ?? "—"}</span></p>
            <p className="mt-1 flex flex-wrap gap-3 text-xs">{counts.map(([k, n]) => <span key={k} className={STATUS[k].cls}>{STATUS[k].label}: {n}</span>)}</p>
            <p className="mt-1 text-xs" data-testid="xi-eq-monitoring"><span className="font-medium">Live monitoring:</span> <span className={b.monitoring.status === "monitored" ? "text-up" : "text-muted"}>{b.monitoring.status}</span> — <span className="text-soft">{b.monitoring.detail}</span>
              {b.monitoring.recs.map((r) => <span key={r.id} className="ml-2 text-soft">#{r.id} {r.action} ({r.status}, {r.researchDate})</span>)}
              {" "}<Link href={`/agent/archive?instrument=${encodeURIComponent(`NSE:${b.symbol}`)}`} className="ml-2 text-sky-600 underline">archive</Link></p>
            <Link href={b.chartUrl} className="mt-1 inline-block text-xs text-sky-600 underline">Open in XChart →</Link>
          </section>
          {b.futures && (
            <section className="rounded-xl border border-teal-500/30 bg-teal-500/5 p-3 text-xs" data-testid="xi-eq-futures">
              <span className="font-semibold text-teal-700">Futures ({b.futures.expiry})</span>{" "}
              <span className="text-soft">{b.futures.status} · basis {b.futures.basisPct ?? "—"}% (carry {b.futures.carryPct ?? "—"}% a year) · positioning {b.futures.positioning ?? "—"} (inference) · rollover {b.futures.rolloverPct ?? "—"}%</span>{" "}
              <Link href={b.futures.url} className="text-sky-600 underline">Futures research →</Link>
            </section>
          )}
          <section className="grid gap-3 lg:grid-cols-2" data-testid="xi-eq-opportunities">{b.opportunities.map((o) => <Card key={o.horizon} o={o} b={b!} />)}</section>
          <Analysis rows={b.analysis} />
          <p className="text-[10px] text-muted">Entry, stop and targets are conditional research levels; a stop is not a guaranteed fill. Rank and agreement counts are not probabilities. Generated {b.generatedAt} · {b.durationMs} ms · sources: {b.provenance.map((p) => `${p.source} (${p.freshness})`).join(", ")}</p>
        </div>
      )}
      <AgentDiscoveryPanel agent="equity" />
    </div>
  );
}
