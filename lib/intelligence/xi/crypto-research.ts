/**
 * XI.13 crypto intelligence (pure; the exchange data is injected), on the shared asset core (`asset-core.ts`).
 * Data: Delta Exchange India public market data (the platform's only integrated crypto source): the perpetual's
 * ticker (mark, spot index, funding, open interest and its 6-hour change, 24-hour turnover, best bid/ask), the
 * product specification (contract value, initial and maintenance margin, fees, leverage limits), INR spot tickers
 * and candles. Liquidations, exchange flows, on-chain data, Bitcoin dominance and sentiment need sources that are not
 * configured; they are listed, never estimated.
 *
 * Crypto is a separate regulatory question from securities: actionable crypto levels need both
 * ACTIONABLE_RECOMMENDATIONS and CRYPTO_RECOMMENDATIONS, and the platform's crypto policy caps leverage.
 */
import type { Provenance } from "../core/types.ts";
import type { Bar } from "../market-data/data.ts";
import type { RiskConstraints } from "../risk/sizing.ts";
import { verify } from "./master.ts";
import { isEnabled } from "../../flags.ts";
import { gate } from "../present.ts";
import { daily, notConfigured, r2, researchFeed, returnsCorrelation, type AssetContract, type Correlation, type Driver, type FeedResearch, type FrameSet } from "./asset-core.ts";
import { positioning, POSITIONING_NOTE } from "./futures-positioning.ts";

export type CryptoDef = { asset: string; name: string; perp: string; spotInr: string | null };
export const CRYPTO_ASSETS: CryptoDef[] = [
  { asset: "BTC", name: "Bitcoin", perp: "BTCUSD", spotInr: "BTC_INR" },
  { asset: "ETH", name: "Ethereum", perp: "ETHUSD", spotInr: "ETH_INR" },
  { asset: "SOL", name: "Solana", perp: "SOLUSD", spotInr: "SOL_INR" },
  { asset: "XRP", name: "XRP", perp: "XRPUSD", spotInr: "XRP_INR" },
];
export const CRYPTO_BY_ASSET = Object.fromEntries(CRYPTO_ASSETS.map((c) => [c.asset, c]));

/** The platform's crypto risk policy (research defaults; not the exchange's limits). */
export const CRYPTO_POLICY = { maxLeverage: 2, fundingIntervalsPerDay: 3 } as const;

export type PerpTicker = {
  symbol: string; mark: number; spotIndex: number | null; fundingRatePct: number | null; oiContracts: number | null; oiUsd: number | null;
  oiChangeUsd6h: number | null; turnoverUsd: number | null; bid: number | null; ask: number | null; high24: number | null; low24: number | null; changePct24h: number | null; timeMs: number;
};
export type ProductSpec = { symbol: string; contractValue: number; contractUnit: string; initialMarginPct: number; maintenanceMarginPct: number; takerFeePct: number; makerFeePct: number; maxLeverage: number };
export type SpotTicker = { symbol: string; price: number; volume: number | null; timeMs: number };

export type CryptoInput = {
  def: CryptoDef; ticker: PerpTicker; spec: ProductSpec; spotInr: SpotTicker | null;
  /** Perpetual candles per timeframe (1M is aggregated from daily candles). */
  frames: FrameSet;
  /** Bitcoin perpetual daily candles, for the correlation of other assets with Bitcoin. */
  btcDaily: Bar[] | null;
  provenance: Provenance;
};

/** Calendar-month bars aggregated from daily bars (UTC months); the current month is incomplete and dropped. */
export function monthlyFromDaily(d: readonly Bar[], now: Date): Bar[] {
  const m = new Map<string, Bar>();
  for (const b of d) {
    const k = new Date(b.t * 1000).toISOString().slice(0, 7);
    const e = m.get(k);
    if (!e) m.set(k, { t: Date.parse(`${k}-01T00:00:00Z`) / 1000, o: b.o, h: b.h, l: b.l, c: b.c, v: b.v });
    else { e.h = Math.max(e.h, b.h); e.l = Math.min(e.l, b.l); e.c = b.c; e.v += b.v; }
  }
  const cur = now.toISOString().slice(0, 7);
  return [...m].filter(([k]) => k < cur).map(([, b]) => b).sort((a, b) => a.t - b.t);
}

export type Derivatives = {
  fundingRatePct: number | null; fundingAnnualisedPct: number | null; fundingNote: string;
  fundingPerLotPerDay: number | null;
  basis: number | null; basisPct: number | null;
  oiUsd: number | null; oiChangePct6h: number | null; priceChangePct6h: number | null;
  positioning: ReturnType<typeof positioning>;
};

/** Funding, basis and the 6-hour price/OI positioning of the perpetual. */
const r6 = (v: number | null) => (v === null || !Number.isFinite(v) ? null : Math.round(v * 1e6) / 1e6);

export function derivatives(t0: PerpTicker, spec: ProductSpec, h1: readonly Bar[]): Derivatives {
  const t = { ...t0, fundingRatePct: r6(t0.fundingRatePct) };
  const ann = t.fundingRatePct === null ? null : r2(t.fundingRatePct * CRYPTO_POLICY.fundingIntervalsPerDay * 365);
  const lotNotional = t.mark * spec.contractValue;
  const perDay = t.fundingRatePct === null ? null : r6(lotNotional * (t.fundingRatePct / 100) * CRYPTO_POLICY.fundingIntervalsPerDay);
  const ago = h1.length > 6 ? h1[h1.length - 7].c : null;
  const px6 = ago ? r2(((t.mark - ago) / ago) * 100) : null;
  const prevOi = t.oiUsd !== null && t.oiChangeUsd6h !== null ? t.oiUsd - t.oiChangeUsd6h : null;
  const oi6 = prevOi && prevOi > 0 ? r2((t.oiChangeUsd6h! / prevOi) * 100) : null;
  const basis = t.spotIndex ? r2(t.mark - t.spotIndex) : null;
  return {
    fundingRatePct: t.fundingRatePct, fundingAnnualisedPct: ann, fundingPerLotPerDay: perDay,
    fundingNote: t.fundingRatePct === null ? "Funding rate not published." : `${t.fundingRatePct >= 0 ? "Longs pay shorts" : "Shorts pay longs"} ${Math.abs(t.fundingRatePct)}% per funding interval; annualised assuming ${CRYPTO_POLICY.fundingIntervalsPerDay} intervals a day. Funding changes every interval.`,
    basis, basisPct: basis !== null && t.spotIndex ? r2((basis / t.spotIndex) * 100) : null,
    oiUsd: t.oiUsd, oiChangePct6h: oi6, priceChangePct6h: px6,
    positioning: px6 === null || t.oiChangeUsd6h === null ? null : positioning(px6, t.oiChangeUsd6h),
  };
}

export type Liquidity = { spreadBps: number | null; turnoverUsd24h: number | null; oiUsd: number | null; note: string };
export function liquidity(t: PerpTicker): Liquidity {
  const spread = t.bid && t.ask && t.ask >= t.bid ? r2(((t.ask - t.bid) / ((t.ask + t.bid) / 2)) * 10_000) : null;
  return { spreadBps: spread, turnoverUsd24h: t.turnoverUsd, oiUsd: t.oiUsd, note: spread === null ? "No best bid/ask in the ticker." : spread > 10 ? "Wide spread: use limit orders and expect slippage." : "Tight top-of-book spread; depth beyond the best price is not shown." };
}

/** Crypto-specific risk controls for one lot of the perpetual. */
export function riskControls(t: PerpTicker, spec: ProductSpec, d: Derivatives, atrPct: number | null): string[] {
  const notional = t.mark * spec.contractValue;
  return [
    `Leverage: the platform's crypto policy caps leverage at ${CRYPTO_POLICY.maxLeverage}× (capital per lot $${r2(notional / CRYPTO_POLICY.maxLeverage)}); the exchange allows up to ${spec.maxLeverage}× (initial margin ${spec.initialMarginPct}%), which this research never uses.`,
    `Liquidation: at the exchange's maximum leverage a ${spec.maintenanceMarginPct}% maintenance margin leaves little room; a ${atrPct ?? "—"}% daily ATR move can liquidate a highly leveraged position.`,
    ...(d.fundingPerLotPerDay !== null ? [`Funding: about $${Math.abs(d.fundingPerLotPerDay)} per lot per day at the current rate (${d.fundingRatePct! >= 0 ? "paid by longs" : "paid by shorts"}); it is reset every interval.`] : []),
    `Fees: taker ${spec.takerFeePct}% and maker ${spec.makerFeePct}% of notional per side.`,
    "24-hour market: there is no session close. Keep stops on the exchange, and expect thinner liquidity at weekends.",
    "Exchange and custody risk: assets and margin are held by the exchange.",
    "Crypto assets are not securities regulated by SEBI; investor protections of the securities market do not apply.",
  ];
}

const DRIVERS: [string, string, string][] = [
  ["liquidations", "Liquidation data", "an exchange liquidation feed"],
  ["flows", "Exchange flows", "an on-chain exchange-flow dataset"],
  ["onchain", "On-chain information", "a verified on-chain analytics source"],
  ["dominance", "Bitcoin dominance", "total crypto market capitalisation from a licensed source"],
  ["sentiment", "Market sentiment", "a sentiment index source"],
  ["liquidity", "Global liquidity", "central-bank balance-sheet and money-supply series"],
];

export type CryptoBrief = {
  asset: string; name: string; perp: string; available: boolean; unavailable: string[];
  price: number | null; priceTime: string | null; changePct24h: number | null; range24h: { low: number | null; high: number | null };
  spotInr: SpotTicker | null; spec: ProductSpec | null;
  derivatives: Derivatives | null; liquidity: Liquidity | null; correlationBtc: Correlation | null;
  research: Omit<FeedResearch, "verification" | "provenance"> | null;
  riskControls: string[]; drivers: Driver[]; thesis: string; monitoring: string; regulatory: string; positioningNote: string;
  chart: string | null; verification: { blocking: string[]; warnings: string[] }; provenance: Provenance[]; generatedAt: string;
};

const HORIZONS = [
  { h: "intraday" as const, label: "Intraday", holding: "within 24 hours; the market does not close" },
  { h: "positional" as const, label: "Positional", holding: "1–10 days; funding accrues every interval" },
  { h: "swing" as const, label: "Swing", holding: "up to 30 days; funding accrues every interval" },
];

/** Crypto levels need both ACTIONABLE_RECOMMENDATIONS and CRYPTO_RECOMMENDATIONS; sizing also needs PERSONALIZED. */
export const cryptoGate = (env: Record<string, string | undefined> = process.env) => {
  const g = gate(env);
  const crypto = isEnabled("CRYPTO_RECOMMENDATIONS", env);
  return { actionable: g.actionable && crypto, personalized: g.personalized && crypto };
};

export const CRYPTO_REGULATORY = "Crypto research only. Securities-market approvals do not authorise crypto services: actionable crypto levels need their own legal review and the CRYPTO_RECOMMENDATIONS flag, and live execution is disabled.";

export function cryptoResearch(asset: string, input: CryptoInput | { unavailable: string[] }, opts: { actionable: boolean; personalized: boolean; constraints: RiskConstraints | null; now: Date }): CryptoBrief {
  const def = CRYPTO_BY_ASSET[asset] ?? null;
  const drivers = DRIVERS.map(([id, label, needs]) => notConfigured(id, label, needs));
  const empty: CryptoBrief = {
    asset, name: def?.name ?? asset, perp: def?.perp ?? "", available: false, unavailable: [], price: null, priceTime: null, changePct24h: null, range24h: { low: null, high: null },
    spotInr: null, spec: null, derivatives: null, liquidity: null, correlationBtc: null, research: null, riskControls: [], drivers,
    thesis: "No crypto research: the exchange data is unavailable.", monitoring: "Not monitored.", regulatory: CRYPTO_REGULATORY, positioningNote: POSITIONING_NOTE,
    chart: null, verification: { blocking: [], warnings: [] }, provenance: [], generatedAt: opts.now.toISOString(),
  };
  if ("unavailable" in input) return { ...empty, unavailable: input.unavailable };
  const { ticker: t, spec } = input;
  const h1 = input.frames["1h"] ?? [];
  const d = derivatives(t, spec, h1);
  const contract: AssetContract = {
    id: `DELTA:PERP:${t.symbol}`, symbol: `${t.symbol} perpetual`, expiry: null, price: t.mark,
    prevClose: h1.length > 6 ? h1[h1.length - 7].c : null,
    oi: t.oiContracts, oiChange: t.oiChangeUsd6h !== null ? t.oiChangeUsd6h / (t.mark * spec.contractValue) : null,
    volume: t.turnoverUsd, lot: spec.contractValue, unit: spec.contractUnit, currency: "USD",
  };
  const notional = t.mark * spec.contractValue;
  const r = researchFeed({
    source: "delta-exchange", provenance: input.provenance, contracts: [contract], frames: input.frames, spot: t.spotIndex ? { price: t.spotIndex, source: "Delta spot index" } : null,
    margin: { perLot: Math.max(notional * (spec.initialMarginPct / 100), notional / CRYPTO_POLICY.maxLeverage), source: `Delta Exchange product specification (initial margin ${spec.initialMarginPct}%), at the platform's ${CRYPTO_POLICY.maxLeverage}× leverage cap` },
  }, {
    name: `${t.symbol} perpetual`, horizons: HORIZONS, maxAgeSeconds: 120, periodsPerYear: 365, verifyFn: (p) => verify([], p),
    actionable: opts.actionable, personalized: opts.personalized, constraints: opts.constraints, now: opts.now,
    front: (cs) => cs[0] ?? null, extraRisk: ["24-hour market: prices can move sharply at any hour, including weekends."],
  });
  const { verification, provenance, ...research } = r;
  const corr = asset !== "BTC" && input.btcDaily ? returnsCorrelation(daily(input.frames["1D"] ?? []), daily(input.btcDaily), 60) : null;
  const atrPct = r.volatility.atrPct;
  const leans = r.opportunities.map((o) => `${o.horizon} ${o.side === "LONG" ? "bullish" : o.side === "SHORT" ? "bearish" : "no case"}`).join(", ");
  const thesis = `${def?.name ?? asset}: technical profiles ${leans}; funding ${d.fundingRatePct ?? "—"}% per interval (${d.fundingRatePct === null ? "—" : d.fundingRatePct >= 0 ? "longs pay" : "shorts pay"})${d.positioning ? `, 6-hour positioning ${d.positioning.label}` : ""}${corr?.corr !== null && corr ? `, 60-day correlation with Bitcoin ${corr.corr}` : ""}. On-chain, flow and liquidation data are not configured.`;
  return {
    ...empty, available: true, price: r2(t.mark), priceTime: new Date(t.timeMs).toISOString(), changePct24h: t.changePct24h, range24h: { low: t.low24, high: t.high24 },
    spotInr: input.spotInr, spec, derivatives: d, liquidity: liquidity(t), correlationBtc: corr, research, riskControls: riskControls(t, spec, d, atrPct),
    thesis, monitoring: "24-hour market. No scheduled crypto monitor is configured: the research refreshes on each request.",
    chart: `/charts?symbol=${encodeURIComponent(`DELTA:${t.symbol}`)}`, verification, provenance,
  };
}
