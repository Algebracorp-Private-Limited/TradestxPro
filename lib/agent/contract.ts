// Any-contract analysis for the Options Agent: pick any CE or PE on the chain, BUY or SELL it, and get
// rule-based levels (entry, stop, targets), a direction-fit verdict with conviction, the model chance of
// profit at expiry, the Greeks in rupees and the full P&L maths. Pure functions (no I/O), unit-tested.
//
// Conventions:
// - A BUY is the original long-option plan (same stop/target method as buildPlan).
// - A SELL is a short option: premium received, profit if the premium decays, loss if the underlying runs
//   against you. Targets are premium captured (50% / 75%); the stop is the premium after an adverse
//   ATR-sized move (structure-aware), clamped between 1.3× and 2× the premium received.
// - "Conviction" is the rule engine's direction-fit score (0–100), not a historical win rate.
import { chainMetrics, STYLES, technicals, type AgentChain, type AgentLeg, type Bar, type ChainMetrics, type Right, type Style, type Technicals } from "./engine.ts";
import { tradeMath, type TradeMath } from "./payoff.ts";
import { conviction } from "./scanplan.ts";
import { greekPnl, type GreekPnl } from "./opportunities.ts";
import { cdf } from "../options/bs.ts";
import { CALENDAR_DAYS_PER_YEAR, daysToExpiryAt, RISK_FREE_RATE } from "../options/conventions.ts";

export type Side = "BUY" | "SELL";
export type Verdict = "FAVOURABLE" | "NEUTRAL" | "UNFAVOURABLE";

export type ContractLevels = {
  entry: number; entryLow: number; entryHigh: number; stopLoss: number; target1: number; target2: number;
  underlyingStop: number; underlyingTarget: number | null; timeExit: string;
};

export type ContractAnalysis = {
  symbol: string; expiry: string; style: Style; strike: number; right: Right; side: Side; lotSize: number | null;
  spot: number; ltp: number; bid: number | null; ask: number | null; ivPct: number | null; delta: number | null; oi: number | null; volume: number | null;
  biasScore: number; verdict: Verdict; conviction: number; reasons: string[]; risks: string[];
  /** Model probability (%) that this side is in profit at expiry, from the contract's IV. */
  popPct: number | null;
  levels: ContractLevels;
  tradeMath: TradeMath;
  greekPnl: GreekPnl;
  marginNote: string | null;
  metrics: ChainMetrics; technicals: Technicals;
};

export const THRESHOLD = 22; // same edge threshold as buildPlan
const r2 = (v: number) => Math.round(v * 100) / 100;
const mid = (l: AgentLeg) => (l.bid && l.ask && l.bid > 0 && l.ask > 0 ? (l.bid + l.ask) / 2 : l.ltp ?? 0);
const spreadPct = (l: AgentLeg) => (l.bid && l.ask && l.bid > 0 && l.ask > 0 ? (l.ask - l.bid) / ((l.ask + l.bid) / 2) : null);

/** +1 if the position gains when the underlying rises (long CE, short PE), −1 otherwise. */
export const exposure = (right: Right, side: Side) => ((right === "CE") === (side === "BUY") ? 1 : -1);

/** Entry, stop and targets for any contract and side. BUY matches buildPlan's method exactly. */
export function contractLevels(ch: AgentChain, m: ChainMetrics, t: Technicals, style: Style, leg: AgentLeg, right: Right, side: Side): ContractLevels {
  const p = STYLES[style];
  const spot = ch.spot;
  const delta = Math.abs(leg.delta ?? 0.5);
  const gamma = leg.gamma ?? 0;
  const atrV = (t.available && t.atr14) || spot * (style === "intraday" ? 0.003 : 0.012);
  const entry = mid(leg) || (leg.ltp ?? 0);
  const timeExit = p.squareOff ?? `Max ${p.maxHoldDays} trading days, or 1 day before expiry`;
  // Adverse underlying move that defines the stop: ATR-based, tightened to the nearest OI wall when close.
  // Adverse = down for a bullish position (long CE / short PE), up for a bearish one.
  const bullish = exposure(right, side) > 0;
  let stopDist = atrV * p.atrStopMult;
  const struct = bullish ? (m.support ? spot - m.support : null) : (m.resistance ? m.resistance - spot : null);
  if (struct !== null && struct > 0.4 * stopDist && struct < stopDist) stopDist = struct + m.step * 0.2;
  const uStop = bullish ? spot - stopDist : spot + stopDist;
  // Premium after an underlying move against the option's own direction (positive move = good for a long).
  const premAt = (move: number) => (leg.ltp ?? 0) + delta * move + 0.5 * gamma * move * move;

  if (side === "BUY") {
    let sl = premAt(-stopDist);
    sl = Math.min(sl, entry * (1 - p.minPremiumSlPct));
    sl = Math.max(sl, entry * (1 - p.maxPremiumSlPct));
    const risk = entry - sl;
    const t1 = entry + 1.5 * risk, t2 = entry + 2.5 * risk;
    const t1u = spot + ((t1 - entry) / Math.max(delta, 0.05)) * (right === "CE" ? 1 : -1);
    // The entry range never reaches the stop: at most halfway from the entry down to it.
    const entryLow = Math.max(entry - delta * 0.25 * atrV, entry - 0.5 * risk);
    return { entry: r2(entry), entryLow: r2(entryLow), entryHigh: r2(entry * 1.01), stopLoss: r2(sl), target1: r2(t1), target2: r2(t2), underlyingStop: r2(uStop), underlyingTarget: r2(t1u), timeExit };
  }
  // SELL: the adverse move raises the premium.
  let sl = premAt(stopDist);
  sl = Math.max(sl, entry * 1.3);
  sl = Math.min(sl, entry * 2);
  // The sell range never reaches the buy-back stop: at most halfway from the entry up to it.
  const entryHigh = Math.min(entry + delta * 0.25 * atrV, entry + 0.5 * (sl - entry));
  return {
    entry: r2(entry), entryLow: r2(entry), entryHigh: r2(entryHigh),
    stopLoss: r2(sl), target1: r2(entry * 0.5), target2: r2(entry * 0.25),
    underlyingStop: r2(uStop), underlyingTarget: null, timeExit,
  };
}

/** Direction-fit verdict and conviction for a contract and side, from the rule engine's bias score. */
export function verdictFor(biasScore: number, right: Right, side: Side, strike: number, m: ChainMetrics, leg: AgentLeg): { verdict: Verdict; conviction: number; reasons: string[] } {
  const fit = exposure(right, side) * biasScore; // >0: the bias favours this position
  const view = exposure(right, side) > 0 ? "bullish" : "bearish";
  const reasons: string[] = [];
  let verdict: Verdict = fit >= THRESHOLD ? "FAVOURABLE" : fit <= -THRESHOLD ? "UNFAVOURABLE" : "NEUTRAL";
  let conv = fit > 0 ? conviction(fit, null) : 0;
  reasons.push(`This is a ${view} position (${side === "BUY" ? "buying" : "selling"} a ${right === "CE" ? "call" : "put"}); the rule engine's bias is ${biasScore > 0 ? "+" : ""}${biasScore} (−100 bearish … +100 bullish).`);
  if (side === "SELL" && verdict === "NEUTRAL") {
    // Range-bound market: selling an option beyond the nearest OI wall is the classic neutral trade.
    const beyond = right === "CE" ? m.resistance !== null && strike >= m.resistance : m.support !== null && strike <= m.support;
    if (beyond) {
      verdict = "FAVOURABLE";
      conv = Math.round(40 + 30 * (1 - Math.min(Math.abs(biasScore), THRESHOLD) / THRESHOLD));
      reasons.push(`No strong direction, and ${strike} ${right} sits beyond the ${right === "CE" ? "resistance" : "support"} OI wall (${right === "CE" ? m.resistance : m.support}): a range-bound market favours selling it.`);
    } else reasons.push("No strong direction: selling this strike relies on the price staying put, and it is not beyond an OI wall.");
  }
  if (verdict === "FAVOURABLE" && fit >= THRESHOLD) reasons.push(`The ${biasScore > 0 ? "bullish" : "bearish"} bias supports this position.`);
  if (verdict === "UNFAVOURABLE") reasons.push(`The bias points the other way: ${side === "BUY" ? "the opposite option" : `selling the ${right === "CE" ? "put" : "call"}`} fits it better.`);
  const sp = spreadPct(leg);
  if (sp !== null && sp > 0.05) reasons.push(`Wide bid-ask spread (${(sp * 100).toFixed(1)}%): entries and exits cost more.`);
  if ((leg.oi ?? 0) < 10_000) reasons.push("Low open interest: may be hard to exit at a fair price.");
  return { verdict, conviction: verdict === "UNFAVOURABLE" ? 0 : conv, reasons };
}

/** Turns the long-option maths into the seller's view: every P&L, Greek and breakeven seen from the short side. */
export function sellView(tm: TradeMath, levels: ContractLevels, expiry: string, now: Date): TradeMath {
  const lot = tm.lotSize ?? 1, per = tm.lotSize ? "/lot" : "/unit";
  const neg = (v: number) => -v || 0;
  const inr = (v: number) => "₹" + Math.round(v).toLocaleString("en-IN");
  const capped = tm.right === "PE";
  const maxLoss = capped ? Math.round((tm.strike - tm.premium) * lot) : 0;
  const pop = tm.probProfitExpiry !== null ? Math.round((100 - tm.probProfitExpiry) * 10) / 10 : null;
  const g = { delta: neg(tm.greeks.delta), gamma: neg(tm.greeks.gamma), theta: neg(tm.greeks.theta), vega: neg(tm.greeks.vega) };
  const dir = tm.right === "CE" ? "up" : "down";
  const d = tm.explain;
  const days = Math.max(0, daysToExpiryAt(expiry, now));
  return {
    ...tm,
    side: "SELL",
    maxLoss,
    maxLossText: capped ? undefined : "Unlimited",
    probProfitExpiry: pop,
    greeks: g,
    curve: tm.curve.map((c) => ({ spot: c.spot, expiry: neg(c.expiry), now: neg(c.now), exit: neg(c.exit) })),
    scenarios: { ...tm.scenarios, rows: tm.scenarios.rows.map((r) => ({ ...r, pnl: r.pnl.map(neg) })) },
    ivSensitivity: tm.ivSensitivity.map((r) => ({ ...r, flat: neg(r.flat), atT1: null })),
    attribution: null,
    explain: {
      delta: { ...d.delta, value: g.delta, effect: "mixed", here: `Δ ${g.delta >= 0 ? "+" : ""}${g.delta.toFixed(2)}: you lose when ${tm.symbol} moves ${dir} and gain when it moves the other way. Per lot: ${inr(Math.abs(tm.greeks.delta) * (tm.spot > 5000 ? 100 : tm.spot * 0.01) * lot)} for a ${tm.spot > 5000 ? 100 : (tm.spot * 0.01).toFixed(1)}-point move.`, tip: `A seller wants ${tm.symbol} to stay away from ${tm.strike}; the delta grows against you as it approaches.` },
      gamma: { ...d.gamma, value: g.gamma, effect: "hurts", here: `Γ ${g.gamma.toFixed(4)}: you are short gamma. A fast move ${dir} makes losses accelerate, because your delta grows against you.`, tip: "Short gamma is the seller's main danger, highest near the strike and in the last days before expiry: keep the stop." },
      theta: { ...d.theta, value: g.theta, effect: "helps", here: `Θ +${Math.abs(tm.greeks.theta).toFixed(2)}/day: time decay pays you about ${inr(Math.abs(tm.greeks.theta) * lot)}${per} per day if nothing else changes.`, tip: `This is the seller's profit engine. ${days <= 3 ? "Decay is fastest in the last days, but so is gamma risk." : "Decay speeds up as expiry gets closer."}` },
      vega: { ...d.vega, value: g.vega, effect: "mixed", here: `V ${g.vega.toFixed(2)}: an IV drop of 2 points gains ≈${inr(2 * Math.abs(tm.greeks.vega) * lot)}${per}; an IV spike of 2 points costs the same.`, tip: `Current IV ${tm.iv}%. Selling when IV is high (before events) collects more premium but risks a spike if the event surprises.` },
    },
    summary: [
      `You receive ₹${tm.premium} per unit${tm.lotSize ? ` = ${inr(tm.premium * lot)} per lot of ${lot}` : ""}. That is the most you can make, if the option expires worthless.`,
      capped ? `Maximum loss if ${tm.symbol} falls to zero: ${inr(maxLoss)}${per} (strike minus premium). In practice the stop limits it.` : `A sold call has no fixed maximum loss: if ${tm.symbol} rallies, the loss keeps growing. The stop is essential.`,
      `Breakeven at expiry: ${tm.breakevenExpiry.toLocaleString("en-IN")}. You profit at expiry if ${tm.symbol} is ${tm.right === "CE" ? "below" : "above"} it.`,
      `Target 1: buy back at ₹${levels.target1} (50% of the premium kept) → profit ${inr((tm.premium - levels.target1) * lot)}${per}. Target 2: ₹${levels.target2} → ${inr((tm.premium - levels.target2) * lot)}${per}.`,
      `Stop loss: buy back at ₹${levels.stopLoss} → loss ${inr((levels.stopLoss - tm.premium) * lot)}${per}, or exit if ${tm.symbol} crosses ${levels.underlyingStop.toLocaleString("en-IN")}.`,
      ...(pop !== null ? [`Model chance the option finishes ${tm.right === "CE" ? "below" : "above"} the breakeven at expiry: ~${Math.round(pop)}% (lognormal at current IV; a guide, not a forecast). High odds come with a larger loss when wrong.`] : []),
    ],
  };
}

/** Probability (%) that a buyer at `premium` is in profit at expiry (lognormal at the leg's IV). */
export function buyPop(spot: number, strike: number, right: Right, premium: number, iv: number | null, expiry: string, now: Date, r = RISK_FREE_RATE): number | null {
  const T = daysToExpiryAt(expiry, now) / CALENDAR_DAYS_PER_YEAR;
  if (!(T > 0) || !iv || !(iv > 0) || !(premium > 0)) return null;
  const be = right === "CE" ? strike + premium : strike - premium;
  if (!(be > 0)) return null;
  const d = (Math.log(spot / be) + (r - 0.5 * iv * iv) * T) / (iv * Math.sqrt(T));
  return Math.round(cdf(right === "CE" ? d : -d) * 1000) / 10;
}

/** Full analysis of one contract and side. Throws when the contract isn't on the chain or has no price. */
export function analyseContractPure(ch: AgentChain, bars: Bar[], style: Style, strike: number, right: Right, side: Side, now = new Date(), biasScore?: number): ContractAnalysis {
  const row = ch.rows.find((r) => r.strike === strike);
  const leg = row ? (right === "CE" ? row.ce : row.pe) : null;
  if (!leg) throw new Error(`${ch.underlying} ${strike} ${right} is not on the ${ch.expiry} chain.`);
  if (!(leg.ltp && leg.ltp > 0)) throw new Error(`${ch.underlying} ${strike} ${right} has no traded price yet.`);
  const m = chainMetrics(ch);
  const t = technicals(bars);
  const score = biasScore ?? 0;
  const levels = contractLevels(ch, m, t, style, leg, right, side);
  const v = verdictFor(score, right, side, strike, m, leg);
  const iv = leg.iv ?? ((m.atmIv ?? 15) / 100);
  const long = tradeMath({
    symbol: ch.underlying, spot: ch.spot, strike, right, premium: levels.entry, iv, expiry: ch.expiry, style, lotSize: ch.lotSize,
    stopLoss: side === "BUY" ? levels.stopLoss : null, target1: side === "BUY" ? levels.target1 : null, target2: side === "BUY" ? levels.target2 : null,
    underlyingStop: levels.underlyingStop, support: m.support, resistance: m.resistance, now,
  });
  const tm = side === "BUY" ? { ...long, side: "BUY" as const } : sellView(long, levels, ch.expiry, now);
  const lot = ch.lotSize ?? 1;
  const holdDays = style === "intraday" ? 1 : Math.max(1, Math.round(tm.daysToExit));
  const gp = greekPnl({ delta: tm.greeks.delta * lot, gamma: tm.greeks.gamma * lot, theta: tm.greeks.theta * lot, vega: tm.greeks.vega * lot }, ch.spot, ch.lotSize ? `per lot of ${ch.lotSize}` : "per unit", holdDays);
  const risks: string[] = [];
  if (side === "SELL") risks.push(right === "CE" ? "Selling a call has unlimited loss if the underlying rallies hard: always keep the stop." : "Selling a put loses heavily if the underlying falls sharply: always keep the stop.");
  if (side === "SELL") risks.push("Selling needs F&O margin (SPAN + exposure), usually far more than the premium received: check your broker's margin before trading.");
  if (side === "BUY" && tm.daysToExit < 1 && Math.abs(tm.greeks.theta) / Math.max(levels.entry, 0.01) > 0.08) risks.push("Close to expiry: time decay takes a large share of the premium each day.");
  return {
    symbol: ch.underlying, expiry: ch.expiry, style, strike, right, side, lotSize: ch.lotSize,
    spot: ch.spot, ltp: leg.ltp, bid: leg.bid, ask: leg.ask, ivPct: leg.iv ? r2(leg.iv * 100) : null, delta: leg.delta, oi: leg.oi, volume: leg.volume,
    biasScore: score, verdict: v.verdict, conviction: v.conviction, reasons: v.reasons, risks,
    popPct: tm.probProfitExpiry, levels, tradeMath: tm, greekPnl: gp,
    marginNote: side === "SELL" ? "Margin is set by the exchange and your broker (SPAN + exposure); it is not computed here." : null,
    metrics: m, technicals: t,
  };
}

/** Levels from Claude are usable only when complete and ordered correctly for the side:
 *  BUY: stop < entry low ≤ entry high < T1 ≤ T2; SELL: T2 ≤ T1 < entry low ≤ entry high < stop. */
export function contractLevelsConsistent(r: { entry_low: number | null; entry_high: number | null; stop_loss: number | null; target1: number | null; target2: number | null }, side: Side): boolean {
  const v = [r.stop_loss, r.entry_low, r.entry_high, r.target1, r.target2];
  if (v.some((x) => x === null || !Number.isFinite(x) || x < 0)) return false;
  const [sl, el, eh, t1, t2] = v as number[];
  return side === "BUY" ? sl < el && el <= eh && eh < t1 && t1 <= t2 : t2 <= t1 && t1 < el && el <= eh && eh < sl;
}
