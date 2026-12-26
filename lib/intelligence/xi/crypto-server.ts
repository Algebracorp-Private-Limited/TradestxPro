import "server-only";
/**
 * XI.13 crypto intelligence on the server (owner-only, research only). Reads Delta Exchange India public market
 * data through `lib/delta.ts` (the platform's integrated crypto source): ticker, product specification, INR spot
 * ticker and candles. A failing endpoint makes the research report the gap; nothing is estimated in its place.
 */
import { deltaCandles, deltaProductSpec, deltaTicker, type DeltaTicker } from "../../delta";
import { agentCryptoGate } from "../../agent/owner-gate.ts";
import { provenance } from "../core/freshness.ts";
import { DEFAULT_CONSTRAINTS } from "./types.ts";
import { cryptoResearch, CRYPTO_BY_ASSET, monthlyFromDaily, type CryptoBrief, type CryptoInput, type PerpTicker, type ProductSpec } from "./crypto-research.ts";

export type { CryptoBrief };

const n = (x: string | number | null | undefined) => (x === null || x === undefined || x === "" ? null : Number.isFinite(Number(x)) ? Number(x) : null);
const ms = (ts: number) => (ts > 1e14 ? Math.floor(ts / 1000) : ts > 1e11 ? ts : ts * 1000); // Delta stamps in microseconds

export function toPerp(t: DeltaTicker): PerpTicker {
  return {
    symbol: t.symbol, mark: n(t.mark_price) ?? n(t.close) ?? 0, spotIndex: n(t.spot_price), fundingRatePct: n(t.funding_rate), oiContracts: n(t.oi), oiUsd: n(t.oi_value_usd),
    oiChangeUsd6h: n(t.oi_change_usd_6h), turnoverUsd: n(t.turnover_usd), bid: n(t.quotes?.best_bid), ask: n(t.quotes?.best_ask), high24: n(t.high), low24: n(t.low),
    changePct24h: n(t.ltp_change_24h), timeMs: ms(t.timestamp),
  };
}

export async function cryptoInput(asset: string, now: Date): Promise<CryptoInput | { unavailable: string[] }> {
  const def = CRYPTO_BY_ASSET[asset];
  try {
    const [t, s, spot, m5, m15, m30, h1, h4, d1, w1, btc] = await Promise.all([
      deltaTicker(def.perp), deltaProductSpec(def.perp), def.spotInr ? deltaTicker(def.spotInr).catch(() => null) : Promise.resolve(null),
      deltaCandles(def.perp, "5m", 300), deltaCandles(def.perp, "15m", 300), deltaCandles(def.perp, "30m", 300), deltaCandles(def.perp, "1h", 300),
      deltaCandles(def.perp, "4h", 300), deltaCandles(def.perp, "1d", 2000), deltaCandles(def.perp, "1w", 400),
      asset === "BTC" ? Promise.resolve(null) : deltaCandles("BTCUSD", "1d", 200).catch(() => null),
    ]);
    const perp = toPerp(t);
    const spec: ProductSpec = {
      symbol: s.symbol, contractValue: Number(s.contract_value), contractUnit: s.contract_unit_currency, initialMarginPct: Number(s.initial_margin),
      maintenanceMarginPct: Number(s.maintenance_margin), takerFeePct: Number(s.taker_commission_rate) * 100, makerFeePct: Number(s.maker_commission_rate) * 100, maxLeverage: Number(s.default_leverage),
    };
    if (!(spec.contractValue > 0) || !(perp.mark > 0)) return { unavailable: [`Delta Exchange returned no usable price or contract value for ${def.perp}.`] };
    // Only completed candles: the last daily / weekly bar is still forming.
    const done = <T extends { t: number }>(bars: T[], stepS: number) => bars.filter((b) => b.t + stepS <= now.getTime() / 1000);
    const day = done(d1, 86400);
    return {
      def, ticker: perp, spec,
      spotInr: spot ? { symbol: spot.symbol, price: n(spot.close) ?? 0, volume: n(spot.volume), timeMs: ms(spot.timestamp) } : null,
      frames: { "5m": done(m5, 300), "15m": done(m15, 900), "30m": done(m30, 1800), "1h": done(h1, 3600), "4h": done(h4, 14400), "1D": day, "1W": done(w1, 7 * 86400), "1M": monthlyFromDaily(day, now) },
      btcDaily: btc ? done(btc, 86400) : null,
      provenance: provenance({ source: "delta-exchange", kind: "snapshot", exchangeTime: new Date(perp.timeMs).toISOString(), entitlement: "public-api", now, maxAgeSeconds: 120 }),
    };
  } catch (e) {
    return { unavailable: [`Delta Exchange public market data is unavailable: ${(e as Error).message}.`] };
  }
}

export async function cryptoIntelligence(asset: string, now = new Date()): Promise<CryptoBrief | { error: string }> {
  const a = asset.trim().toUpperCase();
  if (!CRYPTO_BY_ASSET[a]) return { error: `${a} is not a researched crypto asset.` };
  const g = agentCryptoGate();
  return cryptoResearch(a, await cryptoInput(a, now), { actionable: g.actionable, personalized: g.personalized, constraints: DEFAULT_CONSTRAINTS, now });
}
