/**
 * XI.11 commodity intelligence (pure; the feed is injected). Researches exchange-listed commodity futures on the
 * shared asset core (`asset-core.ts`): futures curve and carry, rollover, price/OI positioning, volume, the XI.06
 * multi-timeframe profile on the contract's own bars, seasonality, per-lot P&L of the conditional plan and margin
 * only when the feed verifies it.
 * Macro drivers (global benchmark prices, inventories, the dollar index, interest rates, currency, events) each
 * need their own licensed source: a driver the feed does not supply is listed as not configured, never estimated.
 * No MCX source is configured on the platform today, so the server reports exactly what is missing.
 */
import type { Provenance } from "../core/types.ts";
import type { RiskConstraints } from "../risk/sizing.ts";
import { verify } from "./master.ts";
import {
  assetOpportunity, curve, lastAtr, liveEnough, notConfigured, positionRows, r2, realisedVol, seasonality, technicalOnBars, withholdOpportunity,
  type AssetContract, type AssetOpportunity, type Driver, type FrameSet, type Seasonality,
} from "./asset-core.ts";
import { POSITIONING_NOTE } from "./futures-positioning.ts";
import type { Horizon } from "./mtf.ts";

export type CommodityGroup = "precious metals" | "energy" | "base metals" | "agricultural";
export type CommodityDef = { symbol: string; name: string; group: CommodityGroup; quotedPer: string; drivers: string[] };

/** Commodities researched (exchange-listed on MCX). Lot sizes and ticks come from the instrument master, never from here. */
export const COMMODITIES: CommodityDef[] = [
  { symbol: "GOLD", name: "Gold", group: "precious metals", quotedPer: "10 grams", drivers: ["global", "dxy", "rates", "usdinr", "events"] },
  { symbol: "SILVER", name: "Silver", group: "precious metals", quotedPer: "kilogram", drivers: ["global", "dxy", "rates", "usdinr", "industrial"] },
  { symbol: "CRUDEOIL", name: "Crude oil", group: "energy", quotedPer: "barrel", drivers: ["global", "inventory", "supply", "dxy", "usdinr", "events"] },
  { symbol: "NATURALGAS", name: "Natural gas", group: "energy", quotedPer: "mmBtu", drivers: ["global", "inventory", "weather", "usdinr"] },
  { symbol: "COPPER", name: "Copper", group: "base metals", quotedPer: "kilogram", drivers: ["global", "inventory", "industrial", "dxy", "usdinr"] },
  { symbol: "ALUMINIUM", name: "Aluminium", group: "base metals", quotedPer: "kilogram", drivers: ["global", "inventory", "industrial", "usdinr"] },
  { symbol: "ZINC", name: "Zinc", group: "base metals", quotedPer: "kilogram", drivers: ["global", "inventory", "industrial", "usdinr"] },
  { symbol: "LEAD", name: "Lead", group: "base metals", quotedPer: "kilogram", drivers: ["global", "inventory", "industrial", "usdinr"] },
  { symbol: "NICKEL", name: "Nickel", group: "base metals", quotedPer: "kilogram", drivers: ["global", "inventory", "industrial", "usdinr"] },
  { symbol: "COTTONCNDY", name: "Cotton candy", group: "agricultural", quotedPer: "candy", drivers: ["supply", "weather", "global"] },
  { symbol: "MENTHAOIL", name: "Mentha oil", group: "agricultural", quotedPer: "kilogram", drivers: ["supply", "weather"] },
];
export const COMMODITY_BY_SYMBOL = Object.fromEntries(COMMODITIES.map((c) => [c.symbol, c]));

const DRIVER_NEEDS: Record<string, [string, string]> = {
  global: ["Global benchmark price", "an international benchmark feed (COMEX, NYMEX, ICE or LME) with redistribution rights"],
  dxy: ["Dollar Index", "a licensed Dollar Index (DXY) series"],
  rates: ["Interest rates", "a policy-rate and real-yield series (RBI, US Federal Reserve)"],
  usdinr: ["USD/INR", "a USD/INR series (NSE currency derivatives or a licensed reference rate)"],
  inventory: ["Inventory reports", "an inventory source (EIA weekly stocks, LME warehouse stocks)"],
  supply: ["Supply and demand", "a supply/demand dataset (production, imports, arrivals)"],
  weather: ["Weather and season", "a weather or crop-progress dataset"],
  industrial: ["Industrial demand", "an industrial-activity series (PMI, manufacturing output)"],
  events: ["Global events", "a news and event-calendar source"],
};

export type CommodityFeed = {
  source: string; provenance: Provenance;
  contracts: AssetContract[];
  /** Front-month continuous bars per timeframe. */
  frames: FrameSet;
  spot: { price: number; source: string } | null;
  margin: { perLot: number; source: string } | null;
  /** Macro drivers a configured source supplies; the rest are listed as not configured. */
  drivers?: Driver[];
};

export type CommodityBrief = {
  symbol: string; name: string; group: CommodityGroup | null; quotedPer: string | null;
  available: boolean; unavailable: string[];
  price: number | null; priceTime: string | null; source: string | null;
  curve: ReturnType<typeof curve> | null;
  positioning: ReturnType<typeof positionRows> | null;
  volume: { front: number | null; total: number | null } | null;
  volatility: { realised20: number | null; atr: number | null; atrPct: number | null } | null;
  seasonality: Seasonality | null;
  drivers: Driver[];
  opportunities: AssetOpportunity[];
  thesis: string;
  monitoring: string;
  chart: { url: string | null; note: string };
  positioningNote: string;
  verification: { blocking: string[]; warnings: string[] };
  provenance: Provenance[];
  generatedAt: string;
};

const HORIZONS: { h: Horizon; label: string; holding: string }[] = [
  { h: "swing", label: "Swing", holding: "up to 10 sessions; exit or roll before the contract's tender or expiry period" },
  { h: "positional", label: "Positional", holding: "up to 30 sessions; exit or roll before the contract's tender or expiry period" },
];

/** Research one commodity. `feed` null (or a string list) means no source is configured: nothing is estimated. */
export function commodityResearch(symbol: string, feed: CommodityFeed | { unavailable: string[] }, opts: { actionable: boolean; personalized: boolean; constraints: RiskConstraints | null; now: Date }): CommodityBrief {
  const def = COMMODITY_BY_SYMBOL[symbol] ?? null;
  const drivers0 = (def?.drivers ?? []).map((d) => notConfigured(d, DRIVER_NEEDS[d][0], DRIVER_NEEDS[d][1]));
  const empty: CommodityBrief = {
    symbol, name: def?.name ?? symbol, group: def?.group ?? null, quotedPer: def?.quotedPer ?? null, available: false, unavailable: [],
    price: null, priceTime: null, source: null, curve: null, positioning: null, volume: null, volatility: null, seasonality: null,
    drivers: drivers0, opportunities: [], thesis: "No commodity research: no data source is configured.", monitoring: "Not monitored: no data source.",
    chart: { url: null, note: "XChart has no MCX series: commodity charts need the commodity data source." }, positioningNote: POSITIONING_NOTE,
    verification: { blocking: [], warnings: [] }, provenance: [], generatedAt: opts.now.toISOString(),
  };
  if ("unavailable" in feed) return { ...empty, unavailable: feed.unavailable };
  const today = opts.now.toISOString().slice(0, 10);
  const contracts = feed.contracts.filter((c) => c.expiry === null || c.expiry >= today);
  const front = [...contracts].filter((c) => c.expiry).sort((a, b) => (a.expiry! < b.expiry! ? -1 : 1))[0] ?? null;
  const d1 = feed.frames["1D"] ?? [];
  const cv = curve(contracts, feed.spot?.price ?? null, opts.now);
  const pos = positionRows(contracts.filter((c) => c.expiry));
  const atr = lastAtr(d1);
  const live = liveEnough(feed.provenance, 300);
  const extraRisk = [
    "Commodity futures can be physically settled or enter a tender period before expiry: check the contract specification before holding near expiry.",
    "Commodity prices react to global markets outside Indian hours and can gap at the open.",
    ...(cv.shape === "contango" ? ["Contango: rolling a long position costs the spread to the next expiry."] : cv.shape === "backwardation" ? ["Backwardation: rolling a short position costs the spread to the next expiry."] : []),
  ];
  const drivers = drivers0.map((d) => feed.drivers?.find((x) => x.id === d.id) ?? d);
  const opportunities = HORIZONS.map(({ h, label, holding }) => {
    const mtf = technicalOnBars(h, feed.frames, feed.source);
    const exec = mtf.frames.find((f) => f.role === "execution");
    const execBars = exec ? feed.frames[exec.tf] ?? [] : [];
    return assetOpportunity({
      horizon: h, label: `${label} (${def?.name ?? symbol} futures)`, holding, mtf, front, atr: lastAtr(execBars), live,
      positioning: pos.rows[0]?.positioning ?? null, margin: feed.margin, constraints: opts.personalized ? opts.constraints : null, extraRisk,
    });
  });
  const prov = [feed.provenance];
  const ver = verify([], prov);
  const out = opportunities.map((o) => withholdOpportunity(o, opts.actionable, ver.blocking, opts.personalized));
  const lean = out.find((o) => o.side)?.side;
  const notCfg = drivers.filter((d) => d.status === "not-configured").length;
  const thesis = !front ? "No listed futures in the feed."
    : `${def?.name ?? symbol}: ${lean ? `${lean === "LONG" ? "bullish" : "bearish"} technical case` : "no directional technical case"}; curve ${cv.shape}${pos.rolloverPct !== null ? `, ${pos.rolloverPct}% of OI beyond the near month` : ""}.${notCfg ? ` ${notCfg} macro driver${notCfg === 1 ? " is" : "s are"} not configured, so the thesis rests on exchange data alone.` : ""}`;
  return {
    ...empty, available: true, drivers, source: feed.source, price: r2(front?.price ?? null), priceTime: feed.provenance.exchangeTime,
    curve: cv, positioning: pos,
    volume: { front: front?.volume ?? null, total: contracts.some((c) => c.volume !== null) ? contracts.reduce((s, c) => s + (c.volume ?? 0), 0) : null },
    volatility: { realised20: realisedVol(d1), atr: r2(atr), atrPct: atr && front ? r2((atr / front.price) * 100) : null },
    seasonality: seasonality(d1, opts.now), opportunities: out, thesis,
    monitoring: live.ok ? "Monitored on each refresh of the feed." : "Watch only: prices are not live enough to monitor a plan.",
    verification: ver, provenance: prov,
  };
}
