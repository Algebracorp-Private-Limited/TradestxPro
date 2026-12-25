import type { Metadata } from "next";
import { AgentDiscoveryPanel } from "@/components/agent/agent-discovery-panel";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getSessionUser } from "@/lib/auth";
import { isAdmin } from "@/lib/admin";
import { AGENTS_OFF, agentAccess } from "@/lib/agent/http";
import { commodityIntelligence, type CommodityBrief } from "@/lib/intelligence/xi/commodity-server";
import { COMMODITIES } from "@/lib/intelligence/xi/commodity-research";
import { card, CurveTable, Drivers, num, Opportunity, PositioningTable, SeasonalityPanel, Unavailable, Verification } from "@/components/intelligence/asset-brief";

export const maxDuration = 60;

export async function generateMetadata(): Promise<Metadata> {
  return (await agentAccess(await getSessionUser(), false)) === "on" ? { title: "Commodity intelligence", robots: { index: false, follow: false } } : {};
}

const GROUP_CLS: Record<string, string> = { "precious metals": "text-amber-700", energy: "text-rose-600", "base metals": "text-teal-700", agricultural: "text-emerald-700" };

/** XI.11 commodity intelligence (owner only). Research only: no order is placed. */
export default async function CommodityIntelligencePage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const user = await getSessionUser();
  if (!isAdmin(user)) notFound();
  const access = await agentAccess(user);
  if (access === "hidden") notFound();
  if (access !== "on") return <p className="rounded-xl border border-line bg-panel p-5 text-sm text-muted">{AGENTS_OFF}</p>;
  const sp = await searchParams;
  const symbol = typeof sp.symbol === "string" ? sp.symbol.trim().toUpperCase().slice(0, 20) : "";
  let b: CommodityBrief | null = null;
  let error: string | null = null;
  if (symbol) {
    try {
      const r = await commodityIntelligence(symbol);
      if ("error" in r) error = r.error; else b = r;
    } catch (e) {
      error = (e as Error).message || "Research failed.";
    }
  }
  return (
    <div className="space-y-4" data-testid="xi-commodity">
      <header className="space-y-1">
        <div className="flex flex-wrap items-baseline gap-3">
          <h1 className="text-xl font-semibold">Commodity intelligence</h1>
          <Link href="/agent/xintelligence" className="text-xs text-sky-600 underline">All agents →</Link>
          <Link href="/agent/xintelligence/futures" className="text-xs text-sky-600 underline">Futures intelligence →</Link>
        </div>
        <p className="text-sm text-muted">Exchange-listed commodity futures: the futures curve and carry, rollover, open-interest positioning, volume, multi-timeframe technical structure, seasonality and macro drivers, with a conditional plan and per-lot P&amp;L. Margin is shown only when verified. Research only: no order is placed.</p>
      </header>
      <form method="get" action="/agent/xintelligence/commodity" className="flex flex-wrap items-end gap-2 rounded-xl border border-line bg-panel p-3 text-xs" data-testid="xi-com-form">
        <label className="flex flex-col gap-1">Commodity
          <select name="symbol" defaultValue={symbol || "GOLD"} className="w-48 rounded border border-line bg-panel px-2 py-1 text-xs">
            {COMMODITIES.map((c) => <option key={c.symbol} value={c.symbol}>{c.name} ({c.group})</option>)}
          </select>
        </label>
        <button className="rounded bg-purple-600 px-3 py-1.5 font-medium text-white">Research</button>
        {symbol && <Link href="/agent/xintelligence/commodity" className="rounded border border-line px-3 py-1.5">Clear</Link>}
      </form>
      {!symbol && (
        <section className={card} data-testid="xi-com-catalogue">
          <h2 className="mb-1 text-sm font-semibold">Researched commodities</h2>
          <ul className="grid gap-1 sm:grid-cols-2 lg:grid-cols-3">{COMMODITIES.map((c) => (
            <li key={c.symbol}><Link href={`/agent/xintelligence/commodity?symbol=${c.symbol}`} className="text-sky-600 underline">{c.name}</Link> <span className={GROUP_CLS[c.group]}>{c.group}</span> <span className="text-muted">· quoted per {c.quotedPer}</span></li>
          ))}</ul>
        </section>
      )}
      {error && <p className="rounded-xl border border-rose-500/40 bg-rose-500/5 p-3 text-sm text-rose-600">{error}</p>}
      {b && (
        <div className="space-y-3">
          <section className="rounded-xl border border-teal-500/30 bg-teal-500/5 p-4" data-testid="xi-com-header">
            <p className="text-[11px] uppercase tracking-wide text-muted">Commodity · {b.group ?? "—"} · quoted per {b.quotedPer ?? "—"}</p>
            <p className="text-xl font-semibold">{b.name} <span className="text-sky-700">{num(b.price)}</span> <span className="text-xs font-normal text-muted">{b.priceTime ? `as of ${b.priceTime}` : "no price"}{b.source ? ` · ${b.source}` : ""}</span></p>
            <p className="mt-1 text-xs text-soft">{b.thesis}</p>
            <p className="text-xs text-muted">Monitoring: {b.monitoring} · XChart: {b.chart.url ? <Link href={b.chart.url} className="text-sky-600 underline">open</Link> : b.chart.note}</p>
          </section>
          {!b.available && <Unavailable reasons={b.unavailable} testid="xi-com-unavailable" />}
          <Verification v={b.verification} testid="xi-com-verification" />
          {b.curve && <CurveTable {...b.curve} testid="xi-com-curve" />}
          {b.positioning && b.positioning.rows.length > 0 && <PositioningTable rows={b.positioning.rows} rolloverPct={b.positioning.rolloverPct} note={b.positioningNote} testid="xi-com-positioning" />}
          {b.volatility && <p className={card} data-testid="xi-com-volatility">Volatility: realised (20 sessions, annualised) <span className="text-purple-700">{num(b.volatility.realised20)}%</span> · ATR {num(b.volatility.atr)} ({num(b.volatility.atrPct)}% of price) · volume front {num(b.volume?.front, 0)}, all expiries {num(b.volume?.total, 0)}</p>}
          {b.opportunities.length > 0 && <section className="grid gap-3 lg:grid-cols-2" data-testid="xi-com-opportunities">{b.opportunities.map((o) => <Opportunity key={o.horizon} o={o} prefix="xi-com" />)}</section>}
          {b.seasonality && <SeasonalityPanel s={b.seasonality} testid="xi-com-seasonality" />}
          <Drivers drivers={b.drivers} testid="xi-com-drivers" title="Macro and fundamental drivers" />
          <p className="text-[10px] text-muted">Plans are conditional research levels. A stop-loss is not a guarantee against a larger loss. Positioning is an inference from price and open interest. Generated {b.generatedAt}{b.provenance.length ? ` · sources: ${b.provenance.map((p) => `${p.source} (${p.freshness})`).join(", ")}` : ""}</p>
        </div>
      )}
      <AgentDiscoveryPanel agent="commodity" />
    </div>
  );
}
