/**
 * Converts a broker quote's depth (B.39) into a B.03 DepthSnapshot with provenance.
 *
 * The broker REST quote gives price-aggregated levels (price, quantity, orders) with no time for the book itself, so
 * `exchangeTime` is null and listed as missing; `receiptTime` is when the server received it. Quantities are resting
 * liquidity, never executed volume. Levels with a non-positive price (empty slots) are dropped.
 */
import type { DepthLevel, DepthSnapshot } from "../contracts/market-data.ts";

export type BrokerDepth = { bids: { price: number; qty: number; orders?: number }[]; asks: { price: number; qty: number; orders?: number }[]; source: string };

/** Which chart symbols can have an order book. Indices and crypto do not (here). */
export function depthTarget(symbol: string): { exchange: "NSE" | "NFO" | "BFO"; code: string } | { unavailable: string } {
  const [prefix, ...rest] = symbol.split(":");
  const code = rest.join(":").trim();
  if (!code || code.length > 40) return { unavailable: "Unknown symbol." };
  if (prefix === "NSEIDX" || prefix === "BSEIDX") return { unavailable: "An index has no order book. Open a stock, future or option to see its depth." };
  if (prefix === "NSE") return /^[A-Z0-9&.-]{1,30}$/i.test(code) ? { exchange: "NSE", code: code.toUpperCase() } : { unavailable: "Unknown symbol." };
  if (prefix === "NFO" || prefix === "BFO") return /^\d{1,12}$/.test(code) ? { exchange: prefix, code } : { unavailable: "Unknown contract." };
  return { unavailable: "Depth is available for NSE stocks and NSE/BSE futures and options through your connected broker." };
}

export function toDepthSnapshot(d: BrokerDepth, instrument: string, exchange: string, receiptTime: number): DepthSnapshot {
  const clean = (xs: BrokerDepth["bids"]): DepthLevel[] =>
    xs.filter((l) => Number.isFinite(l.price) && l.price > 0 && Number.isFinite(l.qty) && l.qty >= 0)
      .map((l) => (Number.isFinite(l.orders) ? { price: l.price, qty: l.qty, orders: l.orders } : { price: l.price, qty: l.qty }));
  const bids = clean(d.bids), asks = clean(d.asks);
  return {
    p: {
      provider: d.source, instrument, exchange, exchangeTime: null, receiptTime, quality: "provider", freshness: "live",
      entitlement: "user-broker-session", nature: "observed", missing: ["exchange time of the book"],
    },
    bids, asks, levels: Math.max(bids.length, asks.length),
  };
}
