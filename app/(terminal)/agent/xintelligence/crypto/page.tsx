import type { Metadata } from "next";
import { AgentDiscoveryPanel } from "@/components/agent/agent-discovery-panel";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getSessionUser } from "@/lib/auth";
import { isAdmin } from "@/lib/admin";
import { AGENTS_OFF, agentAccess } from "@/lib/agent/http";
import { cryptoIntelligence, type CryptoBrief } from "@/lib/intelligence/xi/crypto-server";
import { CRYPTO_ASSETS } from "@/lib/intelligence/xi/crypto-research";
import { card, Drivers, num, Opportunity, POS, SeasonalityPanel, Unavailable, Verification } from "@/components/intelligence/asset-brief";

export const maxDuration = 60;

export async function generateMetadata(): Promise<Metadata> {
  return (await agentAccess(await getSessionUser(), false)) === "on" ? { title: "Crypto intelligence", robots: { index: false, follow: false } } : {};
}

const usd = (x: number | null | undefined, d = 2) => (x === null || x === undefined ? "—" : `$${num(x, d)}`);

/** XI.13 crypto intelligence (owner only). Research only: no order is placed. */
export default async function CryptoIntelligencePage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const user = await getSessionUser();
  if (!isAdmin(user)) notFound();
  const access = await agentAccess(user);
  if (access === "hidden") notFound();
  if (access !== "on") return <p className="rounded-xl border border-line bg-panel p-5 text-sm text-muted">{AGENTS_OFF}</p>;
  const sp = await searchParams;
  const asset = typeof sp.asset === "string" ? sp.asset.trim().toUpperCase().slice(0, 10) : "";
  let b: CryptoBrief | null = null;
  let error: string | null = null;
  if (asset) {
    try {
      const r = await cryptoIntelligence(asset);
      if ("error" in r) error = r.error; else b = r;
    } catch (e) {
      error = (e as Error).message || "Research failed.";
    }
  }
  const d = b?.derivatives ?? null;
  return (
    <div className="space-y-4" data-testid="xi-crypto">
      <header className="space-y-1">
        <div className="flex flex-wrap items-baseline gap-3">
          <h1 className="text-xl font-semibold">Crypto intelligence</h1>
          <Link href="/agent/xintelligence" className="text-xs text-sky-600 underline">All agents →</Link>
          <Link href="/agent/xintelligence/forex" className="text-xs text-sky-600 underline">Forex intelligence →</Link>
        </div>
        <p className="text-sm text-muted">Bitcoin, Ethereum and other listed assets on Delta Exchange India public market data: perpetual and INR spot prices, funding, basis, open interest and positioning, liquidity, multi-timeframe technical structure, correlation with Bitcoin and crypto-specific risk controls. Research only: no order is placed.</p>
      </header>
      <form method="get" action="/agent/xintelligence/crypto" className="flex flex-wrap items-end gap-2 rounded-xl border border-line bg-panel p-3 text-xs" data-testid="xi-cr-form">
        <label className="flex flex-col gap-1">Asset
          <select name="asset" defaultValue={asset || "BTC"} className="w-48 rounded border border-line bg-panel px-2 py-1 text-xs">
            {CRYPTO_ASSETS.map((c) => <option key={c.asset} value={c.asset}>{c.name} ({c.perp})</option>)}
          </select>
        </label>
        <button className="rounded bg-purple-600 px-3 py-1.5 font-medium text-white">Research</button>
        {asset && <Link href="/agent/xintelligence/crypto" className="rounded border border-line px-3 py-1.5">Clear</Link>}
      </form>
      {error && <p className="rounded-xl border border-rose-500/40 bg-rose-500/5 p-3 text-sm text-rose-600">{error}</p>}
      {b && (
        <div className="space-y-3">
          <p className="rounded-xl border border-amber-500/40 bg-amber-500/5 p-3 text-xs text-amber-700" data-testid="xi-cr-regulatory">{b.regulatory}</p>
          {!b.available && <Unavailable reasons={b.unavailable} testid="xi-cr-unavailable" />}
          <Verification v={b.verification} testid="xi-cr-verification" />
          {b.available && <>
            <section className="rounded-xl border border-teal-500/30 bg-teal-500/5 p-4" data-testid="xi-cr-header">
              <p className="text-[11px] uppercase tracking-wide text-muted">Crypto · {b.perp} perpetual · Delta Exchange India</p>
              <p className="text-xl font-semibold">{b.name} <span className="text-sky-700">{usd(b.price)}</span> <span className={`text-sm ${(b.changePct24h ?? 0) >= 0 ? "text-up" : "text-down"}`}>{num(b.changePct24h)}% 24h</span> <span className="text-xs font-normal text-muted">mark price · {b.priceTime}</span></p>
              <p className="text-xs text-soft">24h range {usd(b.range24h.low)}–{usd(b.range24h.high)}{b.spotInr ? ` · INR spot ${b.spotInr.symbol} ₹${num(b.spotInr.price, 0)}` : ""}</p>
              <p className="mt-1 text-xs text-soft">{b.thesis}</p>
              <p className="text-xs text-muted">Monitoring: {b.monitoring} {b.chart && <Link href={b.chart} className="text-sky-600 underline">Open in XChart</Link>}</p>
            </section>
            {d && <section className={card} data-testid="xi-cr-derivatives">
              <h2 className="mb-1 text-sm font-semibold text-teal-700">Derivatives</h2>
              <dl className="grid grid-cols-2 gap-x-3 gap-y-1 sm:grid-cols-4">
                <div><dt className="text-muted">Funding rate</dt><dd className={(d.fundingRatePct ?? 0) >= 0 ? "text-amber-700" : "text-teal-700"}>{num(d.fundingRatePct, 4)}% · {num(d.fundingAnnualisedPct)}% annualised</dd></div>
                <div><dt className="text-muted">Basis to spot index</dt><dd>{usd(d.basis)} ({num(d.basisPct, 3)}%)</dd></div>
                <div><dt className="text-muted">Open interest</dt><dd>{usd(d.oiUsd, 0)} · {num(d.oiChangePct6h)}% in 6h</dd></div>
                <div><dt className="text-muted">6-hour positioning</dt><dd className={POS[d.positioning?.label ?? ""] ?? "text-muted"}>{d.positioning?.label ?? "—"} <span className="text-muted">(price {num(d.priceChangePct6h)}%)</span></dd></div>
              </dl>
              <p className="mt-1 text-[11px] text-soft">{d.fundingNote}</p>
              <p className="text-[10px] text-muted">{b.positioningNote}</p>
            </section>}
            {b.liquidity && <p className={card} data-testid="xi-cr-liquidity">Liquidity: spread <span className="text-sky-700">{num(b.liquidity.spreadBps)} bps</span> · 24h turnover {usd(b.liquidity.turnoverUsd24h, 0)} · {b.liquidity.note}</p>}
            {b.research && <p className={card} data-testid="xi-cr-volatility">Volatility: realised (20 days, annualised over 365) <span className="text-purple-700">{num(b.research.volatility.realised20)}%</span> · daily ATR {usd(b.research.volatility.atr)} ({num(b.research.volatility.atrPct)}% of price){b.correlationBtc ? <> · 60-day correlation with Bitcoin <span className="text-purple-700">{num(b.correlationBtc.corr)}</span> ({b.correlationBtc.note})</> : null}</p>}
            {b.research && <section className="grid gap-3 lg:grid-cols-3" data-testid="xi-cr-opportunities">{b.research.opportunities.map((o) => <Opportunity key={o.horizon} o={o} prefix="xi-cr" />)}</section>}
            <section className={card} data-testid="xi-cr-risk"><h2 className="mb-1 text-sm font-semibold text-rose-600">Crypto risk controls</h2><ul className="list-disc pl-4 text-soft">{b.riskControls.map((x, i) => <li key={i}>{x}</li>)}</ul></section>
            {b.research && <SeasonalityPanel s={b.research.seasonality} testid="xi-cr-seasonality" />}
          </>}
          <Drivers drivers={b.drivers} testid="xi-cr-drivers" title="Flows, on-chain and sentiment" />
          <p className="text-[10px] text-muted">Plans are conditional research levels. A stop-loss is not a guarantee against a larger loss. Generated {b.generatedAt}{b.provenance.length ? ` · sources: ${b.provenance.map((p) => `${p.source} (${p.freshness})`).join(", ")}` : ""}</p>
        </div>
      )}
      <AgentDiscoveryPanel agent="crypto" />
    </div>
  );
}
