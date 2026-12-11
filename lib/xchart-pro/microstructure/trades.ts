/**
 * Trade classification and order-flow eligibility (B.33).
 *
 * Two strictly separate paths:
 *
 * 1. TRUE order flow, from individually identified executed trades (`TradePrint`, from a provider that publishes
 *    trade prints with ids). Sides come from the exchange flag when present, otherwise from documented rules:
 *    tick rule, quote rule (Harris), Lee–Ready (1991: quote rule against the prevailing quote, tick rule at the
 *    midpoint). Output: the B.03 `TradeEvent` contract with `sideMethod` recorded.
 *
 * 2. INFERRED flow, from quote SNAPSHOTS (Dhan's feed). Between two snapshots the cumulative volume grows by Δv; one
 *    or many trades — possibly on both sides — made up Δv, and the snapshot shows only the last one. The inferred
 *    interval gets a single side from the price/quote move and is ALWAYS an approximation: its own type
 *    (`InferredFlow`), nature "approximated", never convertible to `TradeEvent`, never fed to true delta.
 *
 * Dhan publishes no trade prints (XCHART_DATA_CAPABILITY_ASSESSMENT.md), so path 1 has no live source today.
 */
import type { DataCapability, QuoteEvent, TradeEvent, TradeSide } from "../contracts/market-data.ts";
import type { Provenance } from "../contracts/provenance.ts";

export type TradePrint = {
  p: Provenance;
  price: number;
  qty: number;
  tradeId: string;
  /** Exchange-supplied aggressor flag, when the provider publishes one. */
  exchangeSide?: "buy" | "sell";
  /** Provider type: only exchange trade feeds qualify for true order flow. */
  source: "exchange-trade-feed";
};
export type Quote = { t: number; bid: number; ask: number };

/** Tick rule: up-tick → buy, down-tick → sell, zero tick → previous non-zero direction; unknown until the first move. */
export function tickRule(prices: number[]): TradeSide[] {
  let last: TradeSide = "unknown";
  return prices.map((px, i) => {
    if (i > 0) {
      if (px > prices[i - 1]) last = "buy-aggressor";
      else if (px < prices[i - 1]) last = "sell-aggressor";
    }
    return last;
  });
}

/** Quote rule: above the midpoint → buy, below → sell, at the midpoint → unknown. */
export function quoteRule(price: number, q: { bid: number; ask: number } | null): TradeSide {
  if (!q || !(q.bid > 0) || !(q.ask > 0) || q.bid > q.ask) return "unknown";
  const mid = (q.bid + q.ask) / 2;
  const d = price - mid;
  // Prices are decimal ticks held in binary floats: (10.05 + 10.15) / 2 is not exactly 10.1. Treat that as the midpoint.
  if (Math.abs(d) <= 1e-9 * Math.max(1, Math.abs(mid))) return "unknown";
  return d > 0 ? "buy-aggressor" : "sell-aggressor";
}

/** Latest quote at or before time t (quotes sorted by t). `delayS` lags the quote, as Lee–Ready suggested for old feeds. */
export function prevailingQuote(quotes: Quote[], t: number, delayS = 0): Quote | null {
  let lo = 0, hi = quotes.length - 1, ans = -1;
  const lim = t - delayS;
  while (lo <= hi) {
    const m = (lo + hi) >> 1;
    if (quotes[m].t <= lim) { ans = m; lo = m + 1; } else hi = m - 1;
  }
  return ans >= 0 ? quotes[ans] : null;
}

export type ClassifyMethod = "exchange-flag" | "tick-rule" | "quote-rule" | "lee-ready";

/** Classifies identified trade prints. Rejects anything that is not an observed exchange trade with an id. */
export function classifyTrades(prints: TradePrint[], quotes: Quote[], method: ClassifyMethod, delayS = 0): { trades: TradeEvent[]; rejected: { index: number; reason: string }[] } {
  const rejected: { index: number; reason: string }[] = [];
  const ok: TradePrint[] = [];
  prints.forEach((x, i) => {
    if (x.source !== "exchange-trade-feed") return rejected.push({ index: i, reason: "not from an exchange trade feed" });
    if (x.p.nature !== "observed") return rejected.push({ index: i, reason: "not observed data" });
    if (!x.tradeId) return rejected.push({ index: i, reason: "no trade id" });
    if (!(x.price > 0) || !(x.qty > 0)) return rejected.push({ index: i, reason: "invalid price or quantity" });
    ok.push(x);
  });
  const ticks = tickRule(ok.map((x) => x.price));
  const trades = ok.map((x, i): TradeEvent => {
    const t = x.p.exchangeTime ?? x.p.receiptTime;
    let side: TradeSide = "unknown";
    let used: TradeEvent["sideMethod"] = "none";
    if (method === "exchange-flag" || x.exchangeSide) {
      if (x.exchangeSide) { side = x.exchangeSide === "buy" ? "buy-aggressor" : "sell-aggressor"; used = "exchange-flag"; }
    } else if (method === "tick-rule") {
      side = ticks[i]; used = "tick-rule";
    } else {
      const q = quoteRule(x.price, prevailingQuote(quotes, t, delayS));
      if (q !== "unknown") { side = q; used = "quote-rule"; }
      else if (method === "lee-ready") { side = ticks[i]; used = "tick-rule"; }
    }
    return { p: x.p, price: x.price, qty: x.qty, tradeId: x.tradeId, side, sideMethod: side === "unknown" ? "none" : used };
  });
  return { trades, rejected };
}

/** True delta from classified trades: buy − sell volume; unknown-side volume is reported, not assigned. */
export function tradeDelta(trades: TradeEvent[]) {
  let buy = 0, sell = 0, unknown = 0;
  for (const t of trades) {
    if (t.side === "buy-aggressor") buy += t.qty;
    else if (t.side === "sell-aggressor") sell += t.qty;
    else unknown += t.qty;
  }
  return { buy, sell, unknown, delta: buy - sell, basis: "classified-trades" as const };
}

export type InferredFlow = {
  kind: "inferred";
  p: Provenance;
  from: number;
  to: number;
  /** Δ cumulative volume between the two snapshots: one or many trades, sides unknown individually. */
  volume: number;
  side: TradeSide;
  sideBasis: "price-move" | "quote-move" | "none";
  lastPrice: number;
  method: "snapshot-volume-delta";
};

/**
 * Inferred flow intervals from consecutive quote snapshots of ONE instrument. Volume resets (a decrease, e.g. a new
 * session) start over; zero-volume intervals are skipped; snapshots without cumulative volume are ignored.
 */
export function inferFlowFromSnapshots(quotes: QuoteEvent[]): { intervals: InferredFlow[]; resets: number; ignored: number } {
  const xs = quotes.filter((q) => Number.isFinite(q.cumVolume));
  const ids = new Set(xs.map((q) => q.p.instrument));
  if (ids.size > 1) throw new Error("inferFlowFromSnapshots: one instrument at a time");
  const intervals: InferredFlow[] = [];
  let resets = 0;
  for (let i = 1; i < xs.length; i++) {
    const a = xs[i - 1], b = xs[i];
    const dv = b.cumVolume! - a.cumVolume!;
    if (dv < 0) { resets++; continue; }
    if (dv === 0) continue;
    let side: TradeSide = "unknown";
    let basis: InferredFlow["sideBasis"] = "none";
    if (b.ltp > a.ltp) { side = "buy-aggressor"; basis = "price-move"; }
    else if (b.ltp < a.ltp) { side = "sell-aggressor"; basis = "price-move"; }
    else if (a.bid && a.ask) {
      const q = quoteRule(b.ltp, { bid: a.bid, ask: a.ask });
      if (q !== "unknown") { side = q; basis = "quote-move"; }
    }
    intervals.push({
      kind: "inferred",
      p: { ...b.p, nature: "approximated", quality: "approximation", missing: [...new Set([...b.p.missing, "individual trades", "aggressor flag"])] },
      from: a.p.exchangeTime ?? a.p.receiptTime,
      to: b.p.exchangeTime ?? b.p.receiptTime,
      volume: dv,
      side,
      sideBasis: basis,
      lastPrice: b.ltp,
      method: "snapshot-volume-delta",
    });
  }
  return { intervals, resets, ignored: quotes.length - xs.length };
}

/** Approximate delta from inferred intervals. Labelled; never comparable to tradeDelta. */
export function approximateDelta(intervals: InferredFlow[]) {
  let buy = 0, sell = 0, unknown = 0;
  for (const x of intervals) {
    if (x.side === "buy-aggressor") buy += x.volume;
    else if (x.side === "sell-aggressor") sell += x.volume;
    else unknown += x.volume;
  }
  return { buy, sell, unknown, delta: buy - sell, basis: "snapshot-approximation" as const, label: "Approximate: inferred from quote snapshots, not classified trades" };
}

export type FlowMode = { mode: "true" | "approximate" | "unavailable"; reason: string };
export type FlowFeature = "footprint" | "cumulative-delta" | "big-trades" | "time-and-sales" | "dom" | "liquidity-heatmap" | "iceberg" | "queue";
export type Capabilities = { have: ReadonlySet<DataCapability>; quoteSnapshots?: boolean; recordedDepth?: boolean };

/**
 * Which mode each order-flow feature may run in, given the capabilities actually present. A feature never runs
 * "true" without the data, and an approximate mode is offered only where the approximation is defined above.
 */
export function orderFlowModes(c: Capabilities): Record<FlowFeature, FlowMode> {
  const trades = c.have.has("trades"), classified = c.have.has("classified-trades"), depth = c.have.has("depth"), orders = c.have.has("order-events");
  const snap = !!c.quoteSnapshots;
  const approx = (r: string): FlowMode => (snap ? { mode: "approximate", reason: r } : { mode: "unavailable", reason: "No live quote snapshots are being recorded." });
  return {
    footprint: classified ? { mode: "true", reason: "Classified trade prints." } : approx("Volume per price from snapshot intervals; one side per interval."),
    "cumulative-delta": classified ? { mode: "true", reason: "Classified trade prints." } : approx("Approximate delta from snapshot intervals."),
    "big-trades": trades ? { mode: "true", reason: "Individual trade prints." } : { mode: "unavailable", reason: "A snapshot interval can merge many trades; a large interval is not a large trade." },
    "time-and-sales": trades ? { mode: "true", reason: "Individual trade prints." } : { mode: "unavailable", reason: "Snapshots can skip trades; a tape would be incomplete." },
    dom: depth ? { mode: "true", reason: "Depth snapshots (resting liquidity)." } : { mode: "unavailable", reason: "No depth feed connected." },
    "liquidity-heatmap": c.recordedDepth ? { mode: "true", reason: "Recorded depth snapshots." } : { mode: "unavailable", reason: "Depth history exists only once recorded." },
    iceberg: orders ? { mode: "true", reason: "Order-level events." } : { mode: "unavailable", reason: "No order-level events. B.41 reports refill episodes from depth snapshots and quote volume, labelled as consistent with hidden size, not as icebergs." },
    queue: orders ? { mode: "true", reason: "Order-level events." } : { mode: "unavailable", reason: "No market-by-order data." },
  };
}
