/**
 * XFlow Momentum (B.56): an original TradestXPro methodology that measures how fast and how persistently aggressive
 * flow arrives, what it moves, and when that momentum fades. It does not reproduce, and is not claimed to reproduce,
 * any third-party study.
 *
 * Data. Identified trades (`TradeEvent`, e.g. a loaded trades file or, once connected, a broker or vendor trade feed)
 * give the "classified-trades" basis. Quote-snapshot intervals (`InferredFlow`, B.33) can be used instead and give the
 * "snapshot-approximation" basis: each interval's volume, side and price are inferred, never observed trade by trade,
 * and every result carries that label. Cumulative-volume changes are never treated as identified trades. Depth
 * snapshots (a B.33 recording) add spread and liquidity-withdrawal context; displayed quantities are resting
 * liquidity, not executed volume.
 *
 * Windows. Events are bucketed into fixed windows of `windowS` seconds (UTC-aligned). A window is final once a later
 * event exists or `now` has passed its end; only final windows are analysed, so the forming window never produces a
 * state. Every value at window k uses windows ≤ k only.
 *
 * Per window: arrival rate (events per second), aggressive buy and sell volume (unknown sides excluded from delta),
 * delta, cumulative delta (IST-session reset), delta velocity (delta per second = first difference of cumulative
 * delta per unit time), delta acceleration (change in velocity per second), price change, short-term realised
 * volatility (√Σ log-returns² of event prices, in basis points), flow persistence (signed run of same-sign delta and the
 * share of the last `lookback` window pairs with the same sign), price impact (zero-intercept least-squares slope of
 * price change on delta over the last `lookback` windows), velocity z-score against the previous `lookback` windows.
 *
 * Momentum episodes: start when abs(velocity z) ≥ `zStart` and price moved in the direction of the flow in that window.
 * They end on the first of: reversal (after a run of at least `minRun` windows, a window whose delta has the opposite
 * sign with abs(z) ≥ 1), fade (`fadeWindows` consecutive windows with abs(z) < `zEnd`), or time-based invalidation (no
 * new price extreme in the episode's direction for `maxWindows` windows). Outcomes: price `horizon` windows after the
 * start, in the episode's direction, against a baseline of every other final window with non-zero delta (direction of
 * its own delta). Frequencies with Wilson intervals; not probabilities or forecasts. Nothing here identifies who traded.
 */
import type { DepthSnapshot, TradeEvent } from "../contracts/market-data.ts";
import { wilson } from "../analytics/forecast.ts";
import type { Footprint } from "../flow/footprint.ts";
import { analyzeOrderBook } from "../liquidity/orderbook.ts";
import { bookMetrics } from "../microstructure/book.ts";
import type { InferredFlow } from "../microstructure/trades.ts";
import { flowBacktest, type FlowBacktest } from "../strategy/flow-backtest.ts";
import type { FlowRunOptions } from "../strategy/order-flow.ts";
import type { StrategySpec } from "../strategy/spec.ts";

export const XFLOWMOM_VERSION = "xflowmom-1";
export type FlowBasis = "classified-trades" | "snapshot-approximation";
export type FlowEvent = { t: number; price: number; qty: number; side: 1 | -1 | 0 };

export type XFlowMomOptions = {
  windowS?: number; lookback?: number; zStart?: number; zEnd?: number; fadeWindows?: number; minRun?: number;
  maxWindows?: number; horizon?: number; spreadMult?: number;
};
export const XFLOWMOM_DEFAULTS: Required<XFlowMomOptions> = {
  windowS: 10, lookback: 30, zStart: 2, zEnd: 0.5, fadeWindows: 3, minRun: 2, maxWindows: 6, horizon: 6, spreadMult: 2,
};
const MIN_SAMPLES = 10;

export type FlowWindow = {
  index: number; t0: number; final: boolean; events: number; rate: number;
  buy: number; sell: number; unknown: number; delta: number; cvd: number; velocity: number; acceleration: number | null;
  open: number | null; high: number | null; low: number | null; close: number | null; priceChange: number | null;
  rvBps: number | null; run: number; persistence: number | null; impact: number | null; z: number | null;
  spreadRatio: number | null; spreadExpansion: boolean; withdrawals: { bid: number; ask: number };
};
export type EndReason = "reversal" | "faded" | "expired" | "open";
export type Episode = {
  side: "buy" | "sell"; start: number; end: number | null; reason: EndReason; windows: number;
  startPrice: number; extreme: number; endPrice: number | null; peakZ: number; delta: number;
  spreadExpansion: boolean; supportingWithdrawals: number;
  outcome: "continued" | "reversed" | "flat" | "pending"; forwardMove: number | null;
};
export type OutcomeStats = { n: number; continued: number; reversed: number; flat: number; pending: number; share: number | null; ci: [number, number] | null };
export type XFlowMomComponent = { id: string; label: string; available: boolean; reason: string };
export type XFlowMomResult =
  | { status: "unavailable"; reason: string }
  | {
    status: "ok"; version: typeof XFLOWMOM_VERSION; basis: FlowBasis; label: string; windows: FlowWindow[]; episodes: Episode[];
    stats: { episodes: OutcomeStats; baseline: OutcomeStats }; components: XFlowMomComponent[]; options: Required<XFlowMomOptions>;
  };

const timeOf = (p: { exchangeTime: number | null; receiptTime: number }) => p.exchangeTime ?? p.receiptTime;
const round = (x: number, d = 4) => Math.round(x * 10 ** d) / 10 ** d;
const istDay = (t: number) => Math.floor((t + 19_800) / 86_400);

/** Identified trades as flow events (true order flow). Only observed data is used, as in the B.34 footprint. */
export function eventsFromTrades(trades: readonly TradeEvent[]): FlowEvent[] {
  return trades
    .filter((x) => x.p.nature === "observed" && Number.isFinite(x.price) && x.price > 0 && Number.isFinite(x.qty) && x.qty > 0)
    .map((x) => ({ t: timeOf(x.p), price: x.price, qty: x.qty, side: x.side === "buy-aggressor" ? 1 : x.side === "sell-aggressor" ? -1 : 0 } as FlowEvent))
    .sort((a, b) => a.t - b.t);
}
/** Quote-snapshot intervals as flow events (approximation: one inferred side and price per interval). */
export function eventsFromIntervals(intervals: readonly InferredFlow[]): FlowEvent[] {
  return intervals
    .filter((x) => x.volume > 0 && x.lastPrice > 0)
    .map((x) => ({ t: x.to, price: x.lastPrice, qty: x.volume, side: x.side === "buy-aggressor" ? 1 : x.side === "sell-aggressor" ? -1 : 0 } as FlowEvent))
    .sort((a, b) => a.t - b.t);
}

function meanSd(xs: readonly number[]): [number, number] {
  const m = xs.reduce((a, b) => a + b, 0) / xs.length;
  return [m, Math.sqrt(xs.reduce((a, b) => a + (b - m) ** 2, 0) / xs.length)];
}
function stats(xs: readonly Episode["outcome"][]): OutcomeStats {
  const c = { continued: 0, reversed: 0, flat: 0, pending: 0 };
  for (const x of xs) c[x]++;
  const d = c.continued + c.reversed;
  return { n: xs.length, ...c, share: d ? round(c.continued / d) : null, ci: d ? (wilson(c.continued, d).map((v) => round(v)) as [number, number]) : null };
}

export function xflowmom(
  events: readonly FlowEvent[],
  o: { basis: FlowBasis; depth?: readonly DepthSnapshot[] | null; now?: number },
  options: XFlowMomOptions = {},
): XFlowMomResult {
  const opt = { ...XFLOWMOM_DEFAULTS, ...options };
  const ev = [...events].sort((a, b) => a.t - b.t);
  if (ev.length < 2) return { status: "unavailable", reason: "Load a trades file (or a recording) with at least two trades." };
  const W = opt.windowS, first = Math.floor(ev[0].t / W) * W, lastT = ev[ev.length - 1].t;
  const nW = Math.floor((lastT - first) / W) + 1;
  if (nW > 200_000) return { status: "unavailable", reason: "The file spans too long for this window length; choose a longer window." };

  // Depth context per window: spread against the rolling median of the previous 30 snapshots, withdrawals by side.
  const depth = (o.depth ?? []).filter((s) => s.bids.length && s.asks.length).map((s) => ({ t: timeOf(s.p), s })).sort((a, b) => a.t - b.t);
  const spreadAt = new Map<number, number>(), withdrawAt = new Map<number, { bid: number; ask: number }>();
  const spreads: number[] = [];
  for (const { t, s } of depth) {
    const sp = bookMetrics(s).spread;
    if (sp === null || !(sp > 0)) continue;
    const prev = spreads.slice(-30);
    if (prev.length >= MIN_SAMPLES) {
      const med = [...prev].sort((a, b) => a - b)[Math.floor(prev.length / 2)];
      const k = Math.floor((t - first) / W);
      if (k >= 0 && k < nW && med > 0) spreadAt.set(k, Math.max(spreadAt.get(k) ?? 0, sp / med));
    }
    spreads.push(sp);
  }
  if (depth.length >= 2) for (const w of analyzeOrderBook(depth.map((d) => d.s)).withdrawn) {
    const k = Math.floor((w.removedAt - first) / W);
    if (k < 0 || k >= nW) continue;
    const c = withdrawAt.get(k) ?? { bid: 0, ask: 0 };
    c[w.side]++;
    withdrawAt.set(k, c);
  }

  const windows: FlowWindow[] = [];
  let j = 0, cvd = 0, prevClose: number | null = null, prevPrice: number | null = null, run = 0;
  for (let k = 0; k < nW; k++) {
    const t0 = first + k * W;
    if (k > 0 && istDay(t0) !== istDay(t0 - W)) cvd = 0;
    let n = 0, buy = 0, sell = 0, unknown = 0, open: number | null = null, high = -Infinity, low = Infinity, close: number | null = null, r2 = 0, nr = 0;
    while (j < ev.length && ev[j].t < t0 + W) {
      const e = ev[j++];
      n++;
      if (e.side > 0) buy += e.qty; else if (e.side < 0) sell += e.qty; else unknown += e.qty;
      if (open === null) open = e.price;
      high = Math.max(high, e.price); low = Math.min(low, e.price); close = e.price;
      if (prevPrice !== null && prevPrice > 0) { r2 += Math.log(e.price / prevPrice) ** 2; nr++; }
      prevPrice = e.price;
    }
    const delta = buy - sell;
    cvd += delta;
    const velocity = delta / W;
    const prev = windows[k - 1];
    const sign = Math.sign(delta);
    run = sign === 0 ? 0 : prev && Math.sign(prev.run) === sign ? prev.run + sign : sign;
    // Past windows only for the baselines of this window.
    const past = windows.slice(Math.max(0, k - opt.lookback), k);
    let z: number | null = null;
    if (past.length >= MIN_SAMPLES) {
      const [m, sd] = meanSd(past.map((w) => w.velocity));
      z = sd > 0 ? round((velocity - m) / sd, 3) : null;
    }
    const seq = [...past.map((w) => w.delta), delta];
    const signed: number[][] = [];
    for (let i = 1; i < seq.length; i++) if (seq[i - 1] !== 0 && seq[i] !== 0) signed.push([seq[i - 1], seq[i]]);
    const persistence = signed.length >= MIN_SAMPLES ? round(signed.filter(([a, b]) => Math.sign(a) === Math.sign(b)).length / signed.length) : null;
    const priceChange = close !== null && prevClose !== null ? round(close - prevClose, 6) : null;
    const win: FlowWindow = {
      index: k, t0, final: k < nW - 1 || (o.now !== undefined && o.now >= t0 + W), events: n, rate: round(n / W),
      buy, sell, unknown, delta, cvd, velocity: round(velocity), acceleration: prev ? round((velocity - prev.velocity) / W, 6) : null,
      open, high: n ? high : null, low: n ? low : null, close, priceChange, rvBps: nr ? round(1e4 * Math.sqrt(r2), 2) : null,
      run, persistence, impact: null, z, spreadRatio: spreadAt.has(k) ? round(spreadAt.get(k)!, 3) : null,
      spreadExpansion: (spreadAt.get(k) ?? 0) >= opt.spreadMult, withdrawals: withdrawAt.get(k) ?? { bid: 0, ask: 0 },
    };
    const reg = [...past, win].filter((w) => w.delta !== 0 && w.priceChange !== null);
    if (reg.length >= MIN_SAMPLES) {
      const sxy = reg.reduce((a, w) => a + w.delta * w.priceChange!, 0), sxx = reg.reduce((a, w) => a + w.delta * w.delta, 0);
      win.impact = sxx > 0 ? sxy / sxx : null;
    }
    windows.push(win);
    if (close !== null) prevClose = close;
  }
  // Carry the last price through empty windows for episode bookkeeping.
  const px: (number | null)[] = [];
  let lastPx: number | null = null;
  for (const w of windows) { if (w.close !== null) lastPx = w.close; px.push(lastPx); }

  const fin = windows.filter((w) => w.final);
  const episodes: Episode[] = [];
  const outcome = (k: number, side: number): { outcome: Episode["outcome"]; move: number | null } => {
    const h = k + opt.horizon;
    if (h >= fin.length || px[h] === null || px[k] === null) return { outcome: "pending", move: null };
    const mv = round((px[h]! - px[k]!) * side, 6);
    return { outcome: mv > 0 ? "continued" : mv < 0 ? "reversed" : "flat", move: mv };
  };
  type Live = Episode & { lastExtremeK: number; quiet: number; sideN: 1 | -1 };
  let cur: Live | null = null;
  const startedAt = new Set<number>();
  const close = (k: number, reason: EndReason) => {
    if (!cur) return;
    cur.end = k; cur.reason = reason; cur.endPrice = px[k]; cur.windows = k - cur.start + 1;
    const { lastExtremeK: _l, quiet: _q, sideN: _s, ...e } = cur;
    void _l; void _q; void _s;
    episodes.push(e);
    cur = null;
  };
  for (let k = 0; k < fin.length; k++) {
    const w = fin[k], z = w.z ?? 0, s = Math.sign(w.delta) as 1 | -1 | 0;
    if (cur) {
      const c: Live = cur;
      const p = px[k];
      if (p !== null && (c.sideN > 0 ? p > c.extreme : p < c.extreme)) { c.extreme = p; c.lastExtremeK = k; }
      c.peakZ = Math.max(c.peakZ, Math.abs(z)); c.delta += w.delta;
      if (w.spreadExpansion) c.spreadExpansion = true;
      c.supportingWithdrawals += c.sideN > 0 ? w.withdrawals.ask : w.withdrawals.bid;
      c.quiet = Math.abs(z) < opt.zEnd ? c.quiet + 1 : 0;
      const runLen = k - c.start;
      if (runLen >= opt.minRun && s === -c.sideN && Math.abs(z) >= 1) { close(k, "reversal"); }
      else if (c.quiet >= opt.fadeWindows) close(k, "faded");
      else if (k - c.lastExtremeK >= opt.maxWindows) close(k, "expired");
      if (cur) continue;
    }
    if (w.z !== null && Math.abs(w.z) >= opt.zStart && s !== 0 && w.priceChange !== null && Math.sign(w.priceChange) === s && Math.sign(w.z) === s) {
      const o2 = outcome(k, s);
      cur = {
        side: s > 0 ? "buy" : "sell", start: k, end: null, reason: "open", windows: 1, startPrice: px[k - 1] ?? w.open ?? w.close!, extreme: w.close!, endPrice: null,
        peakZ: Math.abs(w.z), delta: w.delta, spreadExpansion: w.spreadExpansion, supportingWithdrawals: s > 0 ? w.withdrawals.ask : w.withdrawals.bid,
        outcome: o2.outcome, forwardMove: o2.move, lastExtremeK: k, quiet: 0, sideN: s,
      };
      startedAt.add(k);
    }
  }
  if (cur) {
    const c: Live = cur;
    const { lastExtremeK: _l, quiet: _q, sideN: _s, ...e } = c;
    void _l; void _q; void _s;
    episodes.push({ ...e, windows: fin.length - c.start });
  }
  const base: Episode["outcome"][] = [];
  fin.forEach((w, k) => { if (!startedAt.has(k) && w.delta !== 0 && w.z !== null) base.push(outcome(k, Math.sign(w.delta)).outcome); });

  const hasDepth = depth.length >= 2;
  const fileOnly = "Needs a trades file or a recording loaded in Footprint; no live trade feed is connected.";
  const components: XFlowMomComponent[] = [
    ...["arrival-rate", "aggressive-buy", "aggressive-sell", "delta-velocity", "delta-acceleration", "price-impact", "persistence", "reversal", "short-volatility", "entry-exit", "time-invalidation"].map((id) => ({ id, label: id, available: true, reason: "" })),
    { id: "spread-expansion", label: "spread-expansion", available: hasDepth, reason: hasDepth ? "" : "Needs depth snapshots: load a TradestXPro recording with depth." },
    { id: "liquidity-withdrawal", label: "liquidity-withdrawal", available: hasDepth, reason: hasDepth ? "" : "Needs depth snapshots: load a TradestXPro recording with depth." },
  ].map((c) => ({ ...c, label: COMPONENT_LABEL[c.id] ?? c.id, reason: c.reason || (c.available ? "" : fileOnly) }));

  return {
    status: "ok", version: XFLOWMOM_VERSION, basis: o.basis,
    label: o.basis === "classified-trades"
      ? "Identified trades: aggressor sides as given or classified (see side methods); unknown sides are excluded from delta."
      : "APPROXIMATE: built from quote snapshots. Volume, side and price inside each interval were inferred, not observed trade by trade.",
    windows, episodes, stats: { episodes: stats(episodes.map((e) => e.outcome)), baseline: stats(base) }, components, options: opt,
  };
}

export const COMPONENT_LABEL: Record<string, string> = {
  "arrival-rate": "Trade arrival rate", "aggressive-buy": "Aggressive buy volume", "aggressive-sell": "Aggressive sell volume",
  "delta-velocity": "Delta velocity", "delta-acceleration": "Delta acceleration", "price-impact": "Price impact", persistence: "Flow persistence",
  reversal: "Flow reversal", "spread-expansion": "Spread expansion", "liquidity-withdrawal": "Liquidity withdrawal",
  "short-volatility": "Short-term volatility", "entry-exit": "Conditional entry and exit", "time-invalidation": "Time-based invalidation",
};

/**
 * Entry and exit rules of the momentum idea on footprint bars, for the existing order-flow engine and its B.48 report
 * (costs, sessions, break-even). Not added to the strategy library: it is this study's rule set, run on demand.
 * Long: bar delta z ≥ z and the close above the previous close; short on the mirror. Exit when the opposite z reaches
 * 1 (reversal) or after `hold` bars (time-based invalidation); ATR stop.
 */
export function momentumStrategy(o: { z?: number; length?: number; hold?: number } = {}): StrategySpec {
  const z = o.z ?? 2, length = o.length ?? 20, hold = o.hold ?? 6;
  const dz = (out: string) => ({ kind: "indicator" as const, id: "of_delta_z", output: out, params: { length: { param: "length" } } });
  const close = { kind: "field" as const, field: "close" as const }, prevClose = { kind: "field" as const, field: "close" as const, offset: 1 };
  const K = (v: number | { param: string }) => ({ kind: "const" as const, value: v });
  return {
    id: "xflowmom-rules", name: "XFlow Momentum rules", version: 1, category: "Order Flow", origin: "B.56 XFlow Momentum (study rule set, not a library strategy)",
    description: "Long when bar delta is at least z standard deviations above its recent mean and the close rose; short on the mirror. Exit on an opposing delta z of 1 or after the holding limit.",
    direction: "both", intradayOnly: true, squareOff: "15:15",
    params: [
      { key: "z", label: "Delta z-score", default: z, min: 0.5, max: 5, integer: false },
      { key: "length", label: "Delta baseline (bars)", default: length, min: 5, max: 200, integer: true },
      { key: "hold", label: "Time exit (bars)", default: hold, min: 1, max: 60, integer: true },
    ],
    entryLong: { op: "and", args: [{ op: "gte", left: dz("value"), right: K({ param: "z" }) }, { op: "gt", left: close, right: prevClose }] },
    entryShort: { op: "and", args: [{ op: "gte", left: dz("selling"), right: K({ param: "z" }) }, { op: "lt", left: close, right: prevClose }] },
    exitLong: { op: "gte", left: dz("selling"), right: K(1) },
    exitShort: { op: "gte", left: dz("value"), right: K(1) },
    stop: { kind: "atr", mult: 1.5, length: 14 },
    timeExitBars: { param: "hold" },
  } as StrategySpec;
}

/** Backtest of the momentum rules on a footprint with the existing order-flow engine and report. */
export function momentumBacktest(fp: Footprint, o: FlowRunOptions & { z?: number; length?: number; hold?: number } = {}): FlowBacktest {
  const { z, length, hold, ...run } = o;
  return flowBacktest(momentumStrategy({ z, length, hold }), fp, run);
}
