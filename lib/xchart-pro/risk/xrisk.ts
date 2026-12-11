/**
 * XRisk entry, exit and stop-loss planning (B.25). A research planner, not an order system: nothing is placed, and a
 * stop is a price level, not a guaranteed fill (prices can gap through it).
 *
 * Reused, not re-implemented:
 * - ATR and confirmed swing pivots: lib/xchart-pro/analytics/core.ts (causal);
 * - sizing and the bar-by-bar outcome rules: lib/xchart-sdk/drawings/risk.ts (the same code as the Long/Short position
 *   drawings, so the plan and the drawing always agree);
 * - statutory cost estimate: lib/intelligence/risk/costs.ts;
 * - relative volume: B.23 xvolume.ts; price/OI combination: B.24 xinterest.ts;
 * - Wilson interval: lib/intelligence/backtest/stats.ts.
 *
 * Everything uses completed bars up to `asOf`. The rule history replays the same stop/target rule at past bars and
 * reports observed frequencies with 95% intervals: descriptive history, not a probability of profit.
 * Methodology: docs/project/XCHART_XRISK_METHODOLOGY.md.
 */
import { atrAt, pivots, type OBar } from "../analytics/core.ts";
import { positionOutcome, positionSizing, type RiskSettings, type Sizing } from "../../xchart-sdk/drawings/risk.ts";
import { estimateCosts, hasScheduleFor, type Segment } from "../../intelligence/risk/costs.ts";
import { wilson } from "../../intelligence/backtest/stats.ts";
import type { DrawingSpec } from "../../xchart-sdk/drawings/types.ts";
import { relativeVolume } from "../analytics/xvolume.ts";

export type Side = "long" | "short";
export type StopMethod = "atr" | "swing" | "percent" | "manual";
export type TargetMethod = "r-multiple" | "structure";
export type RiskPlanInput = {
  side: Side;
  /** Entry price; null = last completed close. */
  entry: number | null;
  stopMethod: StopMethod;
  /** ATR multiple (atr), % of entry (percent) or the stop price (manual). Swing uses the buffer below. */
  stopValue: number;
  /** Extra distance beyond the swing, in ATR. */
  swingBufferAtr: number;
  targetMethod: TargetMethod;
  /** R multiples of the three targets (r-multiple, and structure fallback). */
  rMultiples: [number, number, number];
  /** Manual target prices (when all three are given they replace the computed targets). */
  manualTargets?: [number, number, number] | null;
  trailAtr: number;
  timeExitBars: number;
  atrPeriod: number;
  swingBars: number;
  risk: RiskSettings;
  segment: Segment | null;
};
export const DEFAULT_PLAN: RiskPlanInput = {
  side: "long", entry: null, stopMethod: "atr", stopValue: 2, swingBufferAtr: 0.1, targetMethod: "r-multiple", rMultiples: [1, 2, 3],
  manualTargets: null, trailAtr: 3, timeExitBars: 20, atrPeriod: 14, swingBars: 3, risk: {}, segment: null,
};

export type Confirmation = { name: string; status: "confirms" | "does not confirm" | "unavailable"; detail: string };
export type Target = { label: string; price: number; r: number; source: string; pctFromEntry: number; sizing: Sizing | null; netMoney: number | null };

const r2 = (x: number) => Math.round(x * 100) / 100;
const pct = (a: number, b: number) => ((a - b) / b) * 100;

/** Stop level for a method at bar asOf (null with a reason when it cannot be set). */
export function stopLevel(bars: readonly OBar[], asOf: number, p: Pick<RiskPlanInput, "side" | "stopMethod" | "stopValue" | "swingBufferAtr" | "atrPeriod" | "swingBars">, entry: number): { stop: number | null; source: string } {
  const atr = atrAt(bars, asOf, p.atrPeriod), long = p.side === "long";
  if (p.stopMethod === "manual") {
    const ok = long ? p.stopValue < entry : p.stopValue > entry;
    return ok && p.stopValue > 0 ? { stop: p.stopValue, source: "manual" } : { stop: null, source: `a ${long ? "long" : "short"} stop must be ${long ? "below" : "above"} the entry` };
  }
  if (p.stopMethod === "percent") return p.stopValue > 0 && p.stopValue < 50 ? { stop: long ? entry * (1 - p.stopValue / 100) : entry * (1 + p.stopValue / 100), source: `${p.stopValue}% from entry` } : { stop: null, source: "percent must be between 0 and 50" };
  if (!(atr > 0)) return { stop: null, source: "ATR unavailable (too few bars)" };
  if (p.stopMethod === "atr") return p.stopValue > 0 ? { stop: long ? entry - p.stopValue * atr : entry + p.stopValue * atr, source: `${p.stopValue} × ATR(${p.atrPeriod}) = ${r2(p.stopValue * atr)}` } : { stop: null, source: "ATR multiple must be positive" };
  // Swing: the latest confirmed swing low (long) / high (short) beyond the entry, plus a buffer.
  const pv = pivots(bars, asOf, p.swingBars).filter((x) => x.kind === (long ? "low" : "high") && (long ? x.price < entry : x.price > entry));
  const last = pv[pv.length - 1];
  if (!last) return { stop: null, source: `no confirmed swing ${long ? "low below" : "high above"} the entry` };
  const buf = p.swingBufferAtr * atr;
  return { stop: long ? last.price - buf : last.price + buf, source: `swing ${long ? "low" : "high"} ${r2(last.price)} (bar ${last.i}, confirmed at ${last.confirmedAt}) ${long ? "−" : "+"} ${p.swingBufferAtr} ATR` };
}

/** Next confirmed swing levels beyond the entry in the trade direction, nearest first. */
export function structureLevels(bars: readonly OBar[], asOf: number, side: Side, entry: number, k: number): number[] {
  const long = side === "long";
  const lv = pivots(bars, asOf, k).filter((x) => x.kind === (long ? "high" : "low") && (long ? x.price > entry : x.price < entry)).map((x) => x.price);
  return [...new Set(lv)].sort((a, b) => (long ? a - b : b - a));
}

/** Worst adverse open-to-previous-close gap over the last `n` bars (as a % move against the side). */
export function worstGap(bars: readonly OBar[], asOf: number, side: Side, n = 250): { pct: number; at: number } | null {
  let worst = 0, at = -1;
  for (let i = Math.max(1, asOf - n + 1); i <= asOf; i++) {
    const g = pct(bars[i].o, bars[i - 1].c), adverse = side === "long" ? -g : g;
    if (adverse > worst) { worst = adverse; at = i; }
  }
  return at < 0 ? null : { pct: r2(worst), at };
}

/**
 * Rule history: at every past bar i (from `from`), enter at the close, set the stop and target-1 with the same rule,
 * and let the shared outcome rules decide target, stop, ambiguous or time exit within `timeExitBars`.
 */
export function ruleHistory(bars: readonly OBar[], asOf: number, p: RiskPlanInput, lookback = 500) {
  const from = Math.max(p.atrPeriod + p.swingBars * 2 + 1, asOf - lookback - p.timeExitBars);
  let target = 0, stop = 0, ambiguous = 0, timeout = 0, n = 0, gapStops = 0;
  const last = asOf - p.timeExitBars; // the whole window must be known
  for (let i = from; i <= last; i++) {
    const entry = bars[i].c;
    const s = stopLevel(bars, i, p, entry).stop;
    if (s === null) continue;
    const risk = Math.abs(entry - s);
    const t = p.side === "long" ? entry + p.rMultiples[0] * risk : entry - p.rMultiples[0] * risk;
    const o = positionOutcome(p.side, entry, s, t, i, i + p.timeExitBars, i, bars.slice(i, i + p.timeExitBars + 1) as never);
    n++;
    if (o.status === "target") target++;
    else if (o.status === "stop") { stop++; if (o.gap) gapStops++; }
    else if (o.status === "ambiguous") ambiguous++;
    else timeout++;
  }
  const decided = target + stop;
  return {
    samples: n, target, stop, ambiguous, timeout, gapStops,
    targetFirstPct: decided ? r2((target / decided) * 100) : null,
    targetFirstCi: decided ? wilson(target, decided) : null,
    note: `Entry at each past close with the same stop rule and target ${p.rMultiples[0]}R, exit after ${p.timeExitBars} bars. Overlapping samples are not independent; this is observed history, not a probability.`,
  };
}

export type RiskPlan = ReturnType<typeof riskPlan>;

/** Full plan at the last completed bar `asOf`. */
export function riskPlan(bars: readonly OBar[], asOf: number, p: RiskPlanInput, ctx: { intraday: boolean; oiCombination?: string | null; oiNote?: string | null; tradeDate?: string } = { intraday: false }) {
  if (asOf < 1 || asOf >= bars.length) return { status: "unavailable" as const, reason: "Not enough completed bars." };
  const long = p.side === "long", last = bars[asOf];
  const entry = p.entry && p.entry > 0 ? p.entry : last.c;
  const atr = atrAt(bars, asOf, p.atrPeriod);
  const st = stopLevel(bars, asOf, p, entry);
  if (st.stop === null) return { status: "invalid" as const, reason: `Stop: ${st.source}.` };
  const stop = st.stop, risk = Math.abs(entry - stop);
  // Targets: manual, else structure levels (falling back to R multiples), else R multiples.
  const rTarget = (m: number) => (long ? entry + m * risk : entry - m * risk);
  let targets: { price: number; source: string }[];
  if (p.manualTargets && p.manualTargets.every((x) => x > 0 && (long ? x > entry : x < entry))) targets = p.manualTargets.map((x) => ({ price: x, source: "manual" }));
  else if (p.targetMethod === "structure") {
    const lv = structureLevels(bars, asOf, p.side, entry, p.swingBars);
    targets = [0, 1, 2].map((k) => (lv[k] !== undefined ? { price: lv[k], source: `swing ${long ? "high" : "low"}` } : { price: rTarget(p.rMultiples[k]), source: `${p.rMultiples[k]}R (no further swing level)` }));
  } else targets = p.rMultiples.map((m) => ({ price: rTarget(m), source: `${m}R` }));
  // Costs (round trip, entry and exit at each level) when a segment and a quantity are known.
  const tradeDate = ctx.tradeDate ?? new Date().toISOString().slice(0, 10);
  const costAt = (exit: number, qty: number) => {
    if (!p.segment || !(qty > 0) || !hasScheduleFor(tradeDate)) return null;
    try {
      return estimateCosts([{ segment: p.segment, side: long ? "BUY" : "SELL", price: entry, quantity: qty }, { segment: p.segment, side: long ? "SELL" : "BUY", price: exit, quantity: qty }], { tradeDate }).total;
    } catch { return null; }
  };
  const base = positionSizing(p.side, entry, stop, targets[0].price, p.risk);
  const stopCost = costAt(stop, base.quantity);
  const T: Target[] = targets.map((t, k) => {
    const c = costAt(t.price, base.quantity);
    const z = base.quantity ? positionSizing(p.side, entry, stop, t.price, { ...p.risk, quantity: base.quantity, costs: c ?? p.risk.costs ?? 0 }) : null;
    return { label: `Target ${k + 1}`, price: r2(t.price), r: r2(Math.abs(t.price - entry) / risk), source: t.source, pctFromEntry: r2(pct(t.price, entry)), sizing: z, netMoney: z ? r2(z.moneyReward) : null };
  });
  // Trailing stop (chandelier): from the entry bar, extreme since entry ∓ k × ATR; at planning time the extreme is the entry.
  const trail = atr > 0 ? (long ? entry - p.trailAtr * atr : entry + p.trailAtr * atr) : null;
  // Confirmations.
  const rv = relativeVolume(bars.slice(0, asOf + 1).map((b) => ({ ...b, v: b.v ?? 0 })) as never, ctx.intraday);
  const rvol = rv.bar[asOf];
  const confirmations: Confirmation[] = [
    !bars.slice(0, asOf + 1).some((b) => (b.v ?? 0) > 0)
      ? { name: "Volume", status: "unavailable", detail: "this series has no volume" }
      : Number.isFinite(rvol) ? { name: "Volume", status: rvol >= 1.5 ? "confirms" : "does not confirm", detail: `relative volume of the last completed bar ${rvol.toFixed(2)}× (threshold 1.5×)` } : { name: "Volume", status: "unavailable", detail: "not enough history for relative volume" },
    ctx.oiCombination === undefined || ctx.oiCombination === null
      ? { name: "Open interest", status: "unavailable", detail: ctx.oiNote ?? "turn on Open interest (daily, F&O underlyings) to include it" }
      : { name: "Open interest", status: (long ? ["long build-up", "short covering"] : ["short build-up", "long unwinding"]).includes(ctx.oiCombination) ? "confirms" : "does not confirm", detail: `latest session: ${ctx.oiCombination} (describes price and OI changes, not who traded)` },
    { name: "Order flow", status: "unavailable", detail: "needs classified trade data (B.34–B.36); not integrated" },
    { name: "Liquidity", status: "unavailable", detail: "needs recorded market depth (B.40); the B.39 DOM shows the current book only" },
  ];
  const gap = worstGap(bars, asOf, p.side);
  return {
    status: "ok" as const, side: p.side, asOfTime: last.t, entry: r2(entry), entryZone: atr > 0 ? [r2(entry - 0.25 * atr), r2(entry + 0.25 * atr)] as [number, number] : null,
    entryConfirmation: long ? `a completed bar closing above ${r2(Math.max(entry, last.h))} (the last bar's high or the entry, whichever is higher)` : `a completed bar closing below ${r2(Math.min(entry, last.l))}`,
    stop: r2(stop), stopSource: st.source, riskPerUnit: r2(risk), riskPct: r2((risk / entry) * 100), atr: r2(atr),
    invalidation: `${long ? "a close below" : "a close above"} ${r2(stop)} before entry invalidates the setup`,
    targets: T, rewardRisk: r2(Math.abs(T[0].price - entry) / risk),
    trailing: trail === null ? null : { initial: r2(trail), rule: `${long ? "highest high" : "lowest low"} since entry ${long ? "−" : "+"} ${p.trailAtr} × ATR(${p.atrPeriod}); moves only in the trade's favour` },
    timeExit: `exit after ${p.timeExitBars} bars if neither stop nor target is reached`,
    sizing: base, stopCost, moneyRiskWithCosts: base.quantity ? r2(base.quantity * risk + (stopCost ?? p.risk.costs ?? 0)) : null,
    margin: "not shown: no verified margin source for this instrument",
    confirmations, worstGap: gap,
    // A manual stop is a fixed price; its history replays the same distance as a percent of each past entry.
    history: ruleHistory(bars, asOf, p.stopMethod === "manual" ? { ...p, stopMethod: "percent", stopValue: (risk / entry) * 100 } : p),
    notes: [
      "A stop-loss is a price level, not a guaranteed exit: prices can gap through it (see the worst gap).",
      "Targets are conditional levels, not forecasts. Planned risk is not the maximum possible loss.",
      "Research plan only: no order is placed.",
    ],
  };
}

/** Levels of a Long/Short position drawing (entry, target, stop anchors) with its risk settings. */
export type PositionLevels = { side: Side; entry: number; target: number; stop: number; risk: RiskSettings };

/**
 * Plan input that reproduces a position drawing: manual entry and stop, target 1 at the drawing's target (as an R
 * multiple), targets 2 and 3 one and two R further. Null when the drawing's levels are inconsistent.
 */
export function planFromPosition(pos: PositionLevels, base: RiskPlanInput = DEFAULT_PLAN): RiskPlanInput | null {
  const long = pos.side === "long", risk = long ? pos.entry - pos.stop : pos.stop - pos.entry, reward = long ? pos.target - pos.entry : pos.entry - pos.target;
  if (!(pos.entry > 0) || !(risk > 0) || !(reward > 0)) return null;
  const r = Math.round((reward / risk) * 100) / 100;
  const risk2 = Object.fromEntries(Object.entries(pos.risk).filter(([, v]) => v !== undefined)) as RiskSettings;
  return { ...base, side: pos.side, entry: pos.entry, stopMethod: "manual", stopValue: pos.stop, targetMethod: "r-multiple", rMultiples: [r, r + 1, r + 2], manualTargets: null, risk: { ...base.risk, ...risk2 } };
}

/**
 * Drawings for an "ok" plan: a Long/Short position drawing (entry, target 1, stop) spanning the time-exit horizon,
 * which re-runs sizing and the bar-by-bar outcome when moved, plus horizontal rays for targets 2 and 3 and the initial
 * trailing stop. `step` is the bar spacing in seconds.
 */
export function planDrawings(plan: Extract<RiskPlan, { status: "ok" }>, p: RiskPlanInput, step: number, id: string, color = "#DC2626"): DrawingSpec[] {
  const t0 = plan.asOfTime, t1 = t0 + Math.max(1, p.timeExitBars) * step;
  const risk = Object.fromEntries(Object.entries({ ...p.risk, quantity: p.risk.quantity, costs: plan.stopCost ?? p.risk.costs }).filter(([, v]) => v !== undefined));
  const ray = (price: number, text: string, dash: boolean): DrawingSpec => ({ type: "horizontal-ray", points: [{ time: t0, price }], style: { color, lineWidth: 1, lineStyle: dash ? "dashed" : "dotted" }, text });
  return [
    { id, type: `${plan.side}-position`, points: [{ time: t0, price: plan.entry }, { time: t1, price: plan.targets[0].price }, { time: t1, price: plan.stop }], style: { ...risk }, text: "XRisk plan" },
    ray(plan.targets[1].price, `XRisk T2 ${plan.targets[1].r}R`, true),
    ray(plan.targets[2].price, `XRisk T3 ${plan.targets[2].r}R`, true),
    ...(plan.trailing ? [ray(plan.trailing.initial, `XRisk trailing stop (initial, ${p.trailAtr} ATR)`, false)] : []),
  ];
}
