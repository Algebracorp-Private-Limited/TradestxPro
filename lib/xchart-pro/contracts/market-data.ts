/**
 * Typed market-data adapter contracts (B.03.6). These describe what analytics may consume; the existing
 * broker adapters and historical store remain the only gateways (no new competing gateway). Every object
 * carries Provenance. Interpretation rules (see XCHART_DHAN_FEASIBILITY_REPORT.md):
 *  - a QuoteEvent is a snapshot, not a trade; differences of cumulative volume are not TradeEvents;
 *  - DepthSnapshot quantities are resting liquidity, never executed volume.
 */
import type { Provenance } from "./provenance.ts";

export type OhlcvBar = { t: number; o: number; h: number; l: number; c: number; v: number; oi?: number };
export type TradeSide = "buy-aggressor" | "sell-aggressor" | "unknown";
/** An individually identified executed trade from a provider that publishes trade prints. */
/** `file-supplied`: the side came from a file the user loaded (B.34) and is not verified as an exchange flag. */
export type TradeEvent = { p: Provenance; price: number; qty: number; tradeId: string; side: TradeSide; sideMethod: "exchange-flag" | "file-supplied" | "quote-rule" | "tick-rule" | "none" };
export type QuoteEvent = { p: Provenance; ltp: number; ltq?: number; ltt?: number; cumVolume?: number; bid?: number; ask?: number; bidQty?: number; askQty?: number; oi?: number };
export type DepthLevel = { price: number; qty: number; orders?: number };
export type DepthSnapshot = { p: Provenance; bids: DepthLevel[]; asks: DepthLevel[]; levels: number };
export type DepthUpdate = { p: Provenance; side: "bid" | "ask"; level: number; price: number; qty: number; orders?: number; action: "add" | "update" | "delete" };
/** Order-level (market-by-order) event — NOT available from verified providers today. */
export type OrderEvent = { p: Provenance; orderId: string; side: "bid" | "ask"; price: number; qty: number; action: "add" | "modify" | "cancel" | "fill" };
export type OIObservation = { p: Provenance; oi: number; oiChange?: number };
export type OptionQuote = { strike: number; right: "CE" | "PE"; ltp?: number; bid?: number; ask?: number; volume?: number; oi?: number; iv?: number; ivSource?: "provider" | "computed" };
export type OptionChainSnapshot = { p: Provenance; underlying: string; expiry: string; spot: number; lotSize: number; quotes: OptionQuote[] };
export type GreeksObservation = { p: Provenance; strike: number; right: "CE" | "PE"; delta: number; gamma: number; theta: number; vega: number; model: string };
export type IVObservation = { p: Provenance; strike: number; right: "CE" | "PE"; iv: number; method: "provider" | "black-scholes" | "black-76" };
export type FuturesBasis = { p: Provenance; spot: number; future: number; expiry: string; basis: number; annualisedPct: number };
export type VolumeAtPrice = { p: Provenance; tick: number; rows: { price: number; volume: number; buy?: number; sell?: number }[]; method: "trade-level" | "ohlcv-uniform-approximation" };
export type ClassifiedVolume = { p: Provenance; buy: number; sell: number; unknown: number; method: TradeEvent["sideMethod"] };
export type SessionMetadata = { exchange: string; date: string; open: number; close: number; isHoliday: boolean; isSpecialSession: boolean; source: string };

/** What a feature needs; checked against the capability register before computing. */
export type DataCapability = "ohlcv" | "volume" | "oi" | "option-chain" | "greeks" | "iv" | "depth" | "trades" | "classified-trades" | "order-events" | "basis" | "session-calendar";

/** Capabilities with verified data in the platform today (see XCHART_MARKET_DATA_CAPABILITY_MATRIX.md). */
export const VERIFIED_CAPABILITIES: ReadonlySet<DataCapability> = new Set(["ohlcv", "volume", "oi"]);

export function missingCapabilities(need: readonly DataCapability[], have: ReadonlySet<DataCapability> = VERIFIED_CAPABILITIES): DataCapability[] {
  return need.filter((c) => !have.has(c));
}

/** Uniform OHLCV volume-at-price approximation (labelled; never presented as trade-level). */
export function approximateVolumeAtPrice(bars: OhlcvBar[], tick: number, p: Provenance): VolumeAtPrice {
  if (!(tick > 0)) throw new Error("tick must be positive");
  const m = new Map<number, number>();
  for (const b of bars) {
    if (!(b.v > 0) || !Number.isFinite(b.h) || !Number.isFinite(b.l)) continue;
    const lo = Math.round(b.l / tick), hi = Math.round(b.h / tick);
    const n = hi - lo + 1;
    for (let k = lo; k <= hi; k++) m.set(k, (m.get(k) ?? 0) + b.v / n);
  }
  const rows = [...m.entries()].sort((a, b) => a[0] - b[0]).map(([k, volume]) => ({ price: +(k * tick).toFixed(10), volume }));
  return { p: { ...p, nature: "approximated", quality: "approximation" }, tick, rows, method: "ohlcv-uniform-approximation" };
}
