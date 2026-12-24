/**
 * XI.12 forex intelligence (pure; the feed is injected), on the shared asset core (`asset-core.ts`).
 * Exchange-traded currency futures: curve and the forward premium it implies, OI positioning, volume, realised
 * volatility, the XI.06 profile on the pair's own bars, currency strength across the pairs supplied, and a gated
 * conditional plan. Policy, rate differentials, inflation, growth, the economic calendar and the Dollar Index each
 * need their own source and are listed as not configured until one supplies them; nothing is estimated.
 *
 * Execution permission is a separate, stricter question than research: only exchange-traded currency derivatives
 * in the pairs listed as `exchange` may ever be executed, on a recognised Indian exchange through a registered
 * broker, and live execution stays disabled regardless. Every other pair is research only.
 */
import type { Provenance } from "../core/types.ts";
import type { Bar } from "../market-data/data.ts";
import type { RiskConstraints } from "../risk/sizing.ts";
import { verify } from "./master.ts";
import { notConfigured, r2, researchFeed, type AssetFeed, type Driver, type FeedResearch } from "./asset-core.ts";
import { POSITIONING_NOTE } from "./futures-positioning.ts";

export type PairKind = "inr" | "cross" | "international";
export type PairDef = { pair: string; base: string; quote: string; kind: PairKind; name: string };

export const PAIRS: PairDef[] = [
  { pair: "USDINR", base: "USD", quote: "INR", kind: "inr", name: "US dollar / Indian rupee" },
  { pair: "EURINR", base: "EUR", quote: "INR", kind: "inr", name: "Euro / Indian rupee" },
  { pair: "GBPINR", base: "GBP", quote: "INR", kind: "inr", name: "British pound / Indian rupee" },
  { pair: "JPYINR", base: "JPY", quote: "INR", kind: "inr", name: "Japanese yen / Indian rupee" },
  { pair: "EURUSD", base: "EUR", quote: "USD", kind: "cross", name: "Euro / US dollar" },
  { pair: "GBPUSD", base: "GBP", quote: "USD", kind: "cross", name: "British pound / US dollar" },
  { pair: "USDJPY", base: "USD", quote: "JPY", kind: "cross", name: "US dollar / Japanese yen" },
  { pair: "AUDUSD", base: "AUD", quote: "USD", kind: "international", name: "Australian dollar / US dollar" },
  { pair: "USDCHF", base: "USD", quote: "CHF", kind: "international", name: "US dollar / Swiss franc" },
  { pair: "USDCAD", base: "USD", quote: "CAD", kind: "international", name: "US dollar / Canadian dollar" },
];
export const PAIR_BY_ID = Object.fromEntries(PAIRS.map((p) => [p.pair, p]));

export type Permission = { research: true; execution: "eligible-pending-review" | "not-permitted"; venues: string[]; notes: string[] };

/**
 * Whether execution could ever be permitted for a pair. Eligible pairs still need the platform's legal review, the
 * broker's permission and `LIVE_EXECUTION` (which cannot be enabled in this release); none of that is implied here.
 */
export function executionPermission(pair: string): Permission {
  const d = PAIR_BY_ID[pair];
  if (!d) return { research: true, execution: "not-permitted", venues: [], notes: ["Unknown pair: research only."] };
  if (d.kind === "international") return { research: true, execution: "not-permitted", venues: [], notes: ["Not listed on a recognised Indian exchange: research only. Offshore or OTC forex trading is not offered through this platform."] };
  return {
    research: true, execution: "eligible-pending-review", venues: ["NSE currency derivatives", "BSE currency derivatives"],
    notes: [
      "Only exchange-traded currency futures and options, on a recognised exchange, through a registered broker.",
      ...(d.kind === "inr" ? ["Exchange-traded INR currency derivatives are subject to RBI rules on underlying exposure: confirm eligibility before any position."] : []),
      "Requires the platform's legal review; live execution is disabled in this release.",
    ],
  };
}

/**
 * Currency strength: the average return of each currency against every other currency in the supplied pairs over
 * `lookback` sessions (a pair's return counts for its base and against its quote). A ranking of the window, not a
 * forecast; a currency in a single pair is measured against that one counterpart only.
 */
export function currencyStrength(pairs: { pair: string; bars: readonly Bar[] }[], lookback = 20): { currency: string; strengthPct: number; pairs: number }[] {
  const acc = new Map<string, number[]>();
  for (const { pair, bars } of pairs) {
    const d = PAIR_BY_ID[pair];
    if (!d || bars.length <= lookback) continue;
    const a = bars[bars.length - 1 - lookback].c, b = bars[bars.length - 1].c;
    if (!(a > 0)) continue;
    const r = ((b - a) / a) * 100;
    (acc.get(d.base) ?? acc.set(d.base, []).get(d.base)!).push(r);
    (acc.get(d.quote) ?? acc.set(d.quote, []).get(d.quote)!).push(-r);
  }
  return [...acc].map(([currency, xs]) => ({ currency, strengthPct: r2(xs.reduce((s, x) => s + x, 0) / xs.length)!, pairs: xs.length })).sort((x, y) => y.strengthPct - x.strengthPct);
}

const DRIVERS: [string, string, string][] = [
  ["policy", "Central bank policy", "a policy-rate and policy-statement source (RBI, US Federal Reserve, ECB, BoE, BoJ)"],
  ["rates", "Interest rate differential", "policy or short-term rates for both currencies"],
  ["inflation", "Inflation", "CPI releases for both economies"],
  ["growth", "Economic growth", "GDP and PMI releases for both economies"],
  ["calendar", "Economic calendar", "an economic-event calendar with scheduled releases"],
  ["dxy", "Dollar Index", "a licensed Dollar Index (DXY) series"],
];

export type ForexFeed = AssetFeed & {
  /** Daily bars of other pairs from the same source, for currency strength. */
  others?: { pair: string; bars: Bar[] }[];
};

export type ForexBrief = {
  pair: string; name: string; kind: PairKind | null; available: boolean; unavailable: string[];
  permission: Permission;
  research: Omit<FeedResearch, "verification" | "provenance"> | null;
  impliedForwardPremiumPct: number | null;
  strength: { currency: string; strengthPct: number; pairs: number }[];
  drivers: Driver[]; thesis: string; monitoring: string; positioningNote: string;
  verification: { blocking: string[]; warnings: string[] }; provenance: Provenance[]; generatedAt: string;
};

const HORIZONS = [
  { h: "swing" as const, label: "Swing", holding: "up to 10 sessions; exit or roll before the contract's last trading day" },
  { h: "positional" as const, label: "Positional", holding: "up to 30 sessions; exit or roll before the contract's last trading day" },
];

export function forexResearch(pair: string, feed: ForexFeed | { unavailable: string[] }, opts: { actionable: boolean; personalized: boolean; constraints: RiskConstraints | null; now: Date }): ForexBrief {
  const d = PAIR_BY_ID[pair] ?? null;
  const drivers0 = DRIVERS.map(([id, label, needs]) => notConfigured(id, label, needs));
  const empty: ForexBrief = {
    pair, name: d?.name ?? pair, kind: d?.kind ?? null, available: false, unavailable: [], permission: executionPermission(pair), research: null,
    impliedForwardPremiumPct: null, strength: [], drivers: drivers0, thesis: "No forex research: no data source is configured.", monitoring: "Not monitored: no data source.",
    positioningNote: POSITIONING_NOTE, verification: { blocking: [], warnings: [] }, provenance: [], generatedAt: opts.now.toISOString(),
  };
  if ("unavailable" in feed) return { ...empty, unavailable: feed.unavailable };
  const drivers = drivers0.map((x) => feed.drivers?.find((y) => y.id === x.id) ?? x);
  const r = researchFeed(feed, {
    name: `${pair} futures`, horizons: HORIZONS, maxAgeSeconds: 300, verifyFn: (p) => verify([], p),
    actionable: opts.actionable, personalized: opts.personalized, constraints: opts.constraints, now: opts.now,
    extraRisk: [
      "Currency rates move on policy decisions and scheduled data releases, often within seconds: check the economic calendar before holding through an event.",
      ...(executionPermission(pair).execution === "not-permitted" ? ["This pair is research only on this platform."] : []),
    ],
  });
  const near = r.curve.rows[0];
  const implied = near?.carryPct ?? null;
  const strength = currencyStrength([{ pair, bars: feed.frames["1D"] ?? [] }, ...(feed.others ?? [])]);
  const { verification, provenance, ...research } = r;
  const lean = r.opportunities.find((o) => o.side)?.side;
  const thesis = !r.front ? "No listed contract in the feed."
    : `${pair}: ${lean ? `${lean === "LONG" ? `${d?.base ?? "base"} strength` : `${d?.base ?? "base"} weakness`} on the technical profile` : "no directional technical case"}${implied !== null ? `; the near future implies an annualised forward premium of ${implied}% (the market's rate differential plus any basis)` : ""}.`
      + (drivers.some((x) => x.status === "not-configured") ? " Policy, rates and macro data are not configured, so the thesis rests on exchange data alone." : "");
  return {
    ...empty, available: true, research, impliedForwardPremiumPct: implied, strength, drivers, thesis,
    monitoring: r.live.ok ? "Monitored on each refresh of the feed." : "Watch only: prices are not live enough to monitor a plan.",
    verification, provenance,
  };
}
