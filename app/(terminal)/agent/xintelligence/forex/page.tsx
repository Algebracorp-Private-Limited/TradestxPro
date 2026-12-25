import type { Metadata } from "next";
import { AgentDiscoveryPanel } from "@/components/agent/agent-discovery-panel";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getSessionUser } from "@/lib/auth";
import { isAdmin } from "@/lib/admin";
import { AGENTS_OFF, agentAccess } from "@/lib/agent/http";
import { forexIntelligence, type ForexBrief } from "@/lib/intelligence/xi/forex-server";
import { executionPermission, PAIRS } from "@/lib/intelligence/xi/forex-research";
import { card, CurveTable, Drivers, num, Opportunity, PositioningTable, SeasonalityPanel, Unavailable, Verification } from "@/components/intelligence/asset-brief";

export const maxDuration = 60;

export async function generateMetadata(): Promise<Metadata> {
  return (await agentAccess(await getSessionUser(), false)) === "on" ? { title: "Forex intelligence", robots: { index: false, follow: false } } : {};
}

const KIND: Record<string, { label: string; cls: string }> = {
  inr: { label: "INR pair · exchange-traded", cls: "text-teal-700" },
  cross: { label: "Cross pair · exchange-traded in India", cls: "text-sky-700" },
  international: { label: "International · research only", cls: "text-amber-700" },
};

/** XI.12 forex intelligence (owner only). Research only: no order is placed. */
export default async function ForexIntelligencePage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const user = await getSessionUser();
  if (!isAdmin(user)) notFound();
  const access = await agentAccess(user);
  if (access === "hidden") notFound();
  if (access !== "on") return <p className="rounded-xl border border-line bg-panel p-5 text-sm text-muted">{AGENTS_OFF}</p>;
  const sp = await searchParams;
  const pair = typeof sp.pair === "string" ? sp.pair.trim().toUpperCase().replace(/[^A-Z]/g, "").slice(0, 6) : "";
  let b: ForexBrief | null = null;
  let error: string | null = null;
  if (pair) {
    try {
      const r = await forexIntelligence(pair);
      if ("error" in r) error = r.error; else b = r;
    } catch (e) {
      error = (e as Error).message || "Research failed.";
    }
  }
  const rr = b?.research ?? null;
  return (
    <div className="space-y-4" data-testid="xi-forex">
      <header className="space-y-1">
        <div className="flex flex-wrap items-baseline gap-3">
          <h1 className="text-xl font-semibold">Forex intelligence</h1>
          <Link href="/agent/xintelligence" className="text-xs text-sky-600 underline">All agents →</Link>
          <Link href="/agent/xintelligence/commodity" className="text-xs text-sky-600 underline">Commodity intelligence →</Link>
        </div>
        <p className="text-sm text-muted">Currency pairs and exchange-traded currency derivatives: the futures curve and the forward premium it implies, OI positioning, volatility, multi-timeframe technical structure, currency strength and the policy and macro drivers. Execution is only ever considered for exchange-traded contracts on recognised Indian exchanges, and live execution is disabled. Research only: no order is placed.</p>
      </header>
      <form method="get" action="/agent/xintelligence/forex" className="flex flex-wrap items-end gap-2 rounded-xl border border-line bg-panel p-3 text-xs" data-testid="xi-fx-form">
        <label className="flex flex-col gap-1">Currency pair
          <select name="pair" defaultValue={pair || "USDINR"} className="w-56 rounded border border-line bg-panel px-2 py-1 text-xs">
            {PAIRS.map((p) => <option key={p.pair} value={p.pair}>{p.pair} · {p.name}</option>)}
          </select>
        </label>
        <button className="rounded bg-purple-600 px-3 py-1.5 font-medium text-white">Research</button>
        {pair && <Link href="/agent/xintelligence/forex" className="rounded border border-line px-3 py-1.5">Clear</Link>}
      </form>
      {!pair && (
        <section className={`${card} overflow-x-auto`} data-testid="xi-fx-catalogue">
          <h2 className="mb-1 text-sm font-semibold">Researched pairs and execution eligibility</h2>
          <table className="w-full min-w-[560px]"><thead className="text-muted"><tr><th className="text-left">Pair</th><th className="text-left">Kind</th><th className="text-left">Execution</th></tr></thead>
            <tbody>{PAIRS.map((p) => { const e = executionPermission(p.pair); return (
              <tr key={p.pair} className="border-t border-line"><td className="py-0.5"><Link href={`/agent/xintelligence/forex?pair=${p.pair}`} className="text-sky-600 underline">{p.pair}</Link> <span className="text-muted">{p.name}</span></td><td className={KIND[p.kind].cls}>{KIND[p.kind].label}</td><td className={e.execution === "not-permitted" ? "text-rose-600" : "text-amber-700"}>{e.execution === "not-permitted" ? "Not permitted (research only)" : "Eligible after legal review; live execution disabled"}</td></tr>
            ); })}</tbody></table>
        </section>
      )}
      {error && <p className="rounded-xl border border-rose-500/40 bg-rose-500/5 p-3 text-sm text-rose-600">{error}</p>}
      {b && (
        <div className="space-y-3">
          <section className="rounded-xl border border-teal-500/30 bg-teal-500/5 p-4" data-testid="xi-fx-header">
            <p className={`text-[11px] uppercase tracking-wide ${KIND[b.kind ?? "international"].cls}`}>{KIND[b.kind ?? "international"].label}</p>
            <p className="text-xl font-semibold">{b.pair} <span className="text-sky-700">{num(rr?.price ?? null, 4)}</span> <span className="text-xs font-normal text-muted">{b.name}{rr?.priceTime ? ` · as of ${rr.priceTime}` : ""}</span></p>
            <p className="mt-1 text-xs text-soft">{b.thesis}</p>
            <p className="text-xs text-muted">Monitoring: {b.monitoring}</p>
          </section>
          <section className={card} data-testid="xi-fx-permission">
            <h2 className="mb-1 text-sm font-semibold text-amber-700">Execution permission</h2>
            <p className={b.permission.execution === "not-permitted" ? "text-rose-600" : "text-amber-700"}>{b.permission.execution === "not-permitted" ? "Not permitted: research only." : `Eligible after review on ${b.permission.venues.join(" or ")}.`}</p>
            <ul className="list-disc pl-4 text-soft">{b.permission.notes.map((x, i) => <li key={i}>{x}</li>)}</ul>
          </section>
          {!b.available && <Unavailable reasons={b.unavailable} testid="xi-fx-unavailable" />}
          <Verification v={b.verification} testid="xi-fx-verification" />
          {rr && <CurveTable {...rr.curve} testid="xi-fx-curve" />}
          {b.impliedForwardPremiumPct !== null && <p className={card}>Implied annualised forward premium (near future vs spot): <span className="text-purple-700">{num(b.impliedForwardPremiumPct)}%</span></p>}
          {rr && rr.positioning.rows.length > 0 && <PositioningTable rows={rr.positioning.rows} rolloverPct={rr.positioning.rolloverPct} note={b.positioningNote} testid="xi-fx-positioning" />}
          {rr && <p className={card} data-testid="xi-fx-volatility">Volatility: realised (20 sessions, annualised) <span className="text-purple-700">{num(rr.volatility.realised20)}%</span> · ATR {num(rr.volatility.atr, 4)} ({num(rr.volatility.atrPct)}% of price)</p>}
          {b.strength.length > 0 && <section className={card} data-testid="xi-fx-strength"><h2 className="mb-1 text-sm font-semibold text-sky-700">Currency strength (20 sessions)</h2><ul className="flex flex-wrap gap-3">{b.strength.map((s) => <li key={s.currency}><span className="font-medium">{s.currency}</span> <span className={s.strengthPct >= 0 ? "text-up" : "text-down"}>{num(s.strengthPct)}%</span> <span className="text-[10px] text-muted">({s.pairs} pair{s.pairs === 1 ? "" : "s"})</span></li>)}</ul></section>}
          {rr && rr.opportunities.length > 0 && <section className="grid gap-3 lg:grid-cols-2" data-testid="xi-fx-opportunities">{rr.opportunities.map((o) => <Opportunity key={o.horizon} o={o} prefix="xi-fx" />)}</section>}
          {rr && <SeasonalityPanel s={rr.seasonality} testid="xi-fx-seasonality" />}
          <Drivers drivers={b.drivers} testid="xi-fx-drivers" title="Policy and macro drivers" />
          <p className="text-[10px] text-muted">Plans are conditional research levels. A stop-loss is not a guarantee against a larger loss. Generated {b.generatedAt}{b.provenance.length ? ` · sources: ${b.provenance.map((p) => `${p.source} (${p.freshness})`).join(", ")}` : ""}</p>
        </div>
      )}
      <AgentDiscoveryPanel agent="forex" />
    </div>
  );
}
