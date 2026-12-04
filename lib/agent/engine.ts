// Options Agent: option-chain analytics, spot technicals, bias scoring and trade-plan construction.
// Pure functions (no I/O), unit tested in tests/agent.test.ts. The plan is a deterministic draft
// that Claude reviews afterwards (lib/agent/llm.ts).

import * as ta from "../ta/indicators.ts";
import { tradeMath, type TradeMath } from "./payoff.ts";

export type Style = "intraday" | "positional";
export type Right = "CE" | "PE";

export type AgentLeg = {
  ltp: number | null;
  bid: number | null;
  ask: number | null;
  oi: number | null;
  oiChange: number | null;
  volume: number | null;
  change: number | null; // premium change vs previous close
  iv: number | null; // decimal
  delta: number | null;
  gamma: number | null;
  theta: number | null;
  vega: number | null;
};
export type AgentChain = {
  underlying: string;
  expiry: string; // YYYY-MM-DD
  spot: number;
  lotSize: number | null;
  rows: { strike: number; ce: AgentLeg | null; pe: AgentLeg | null }[];
};
export type Bar = { t: number; o: number; h: number; l: number; c: number; v: number };

export const STYLES = {
  intraday: {
    targetDelta: [0.45, 0.62] as [number, number],
    maxPremiumSlPct: 0.3,
    minPremiumSlPct: 0.12,
    atrStopMult: 1.5,
    trailTriggerPct: 0.2,
    trailPct: 0.15,
    stagnationMin: 45,
    squareOff: "15:10",
    warnTime: "14:45",
    minDaysToExpiry: 0,
    maxHoldDays: 0,
  },
  positional: {
    targetDelta: [0.52, 0.7] as [number, number],
    maxPremiumSlPct: 0.4,
    minPremiumSlPct: 0.18,
    atrStopMult: 1.0,
    trailTriggerPct: 0.3,
    trailPct: 0.22,
    stagnationMin: 60 * 24 * 2,
    squareOff: null as string | null,
    warnTime: null as string | null,
    minDaysToExpiry: 4,
    maxHoldDays: 5,
  },
} satisfies Record<Style, unknown>;
export type StyleParams = (typeof STYLES)[Style];

const mid = (l: AgentLeg) => (l.bid && l.ask && l.bid > 0 && l.ask > 0 ? (l.bid + l.ask) / 2 : l.ltp ?? 0);
const spreadPct = (l: AgentLeg) => (l.bid && l.ask && l.bid > 0 && l.ask > 0 ? (l.ask - l.bid) / ((l.ask + l.bid) / 2) : null);
const r2 = (v: number) => Math.round(v * 100) / 100;

// ------------------------------------------------------------------ chain metrics
export function strikeStep(strikes: number[]): number {
  const s = [...strikes].sort((a, b) => a - b);
  const d = s.slice(1).map((v, i) => v - s[i]).filter((x) => x > 0).sort((a, b) => a - b);
  return d.length ? d[Math.floor(d.length / 2)] : 1;
}

export function buildup(priceChg: number | null, oiChg: number | null): string {
  if (!priceChg || !oiChg) return "Neutral";
  if (oiChg > 0) return priceChg > 0 ? "Long buildup" : "Short buildup";
  return priceChg > 0 ? "Short covering" : "Long unwinding";
}

export type ChainMetrics = {
  spot: number;
  atm: number;
  step: number;
  pcrOi: number | null;
  pcrNear: number | null;
  nearCeChgOi: number;
  nearPeChgOi: number;
  maxPain: number | null;
  support: number | null;
  resistance: number | null;
  freshPutWriting: number | null;
  freshCallWriting: number | null;
  atmStraddle: number;
  expectedMovePct: number | null;
  atmIv: number | null; // percent
  ivSkew: number | null; // percentage points (OTM put IV − OTM call IV)
  callSide: string;
  putSide: string;
};

export function chainMetrics(ch: AgentChain, window = 8): ChainMetrics {
  const strikes = ch.rows.map((r) => r.strike);
  const step = strikeStep(strikes);
  const atm = strikes.reduce((a, b) => (Math.abs(b - ch.spot) < Math.abs(a - ch.spot) ? b : a), strikes[0] ?? 0);
  const near = ch.rows.filter((r) => Math.abs(r.strike - atm) <= window * step);
  const sum = (rows: typeof ch.rows, f: (r: (typeof ch.rows)[number]) => number | null | undefined) => rows.reduce((a, r) => a + (f(r) ?? 0), 0);

  const totCe = sum(ch.rows, (r) => r.ce?.oi);
  const totPe = sum(ch.rows, (r) => r.pe?.oi);
  const nearCe = sum(near, (r) => r.ce?.oi);
  const nearPe = sum(near, (r) => r.pe?.oi);
  const nearCeChg = sum(near, (r) => r.ce?.oiChange);
  const nearPeChg = sum(near, (r) => r.pe?.oiChange);

  const above = ch.rows.filter((r) => r.strike >= ch.spot);
  const below = ch.rows.filter((r) => r.strike <= ch.spot);
  const argmax = (rows: typeof ch.rows, f: (r: (typeof ch.rows)[number]) => number) =>
    rows.length ? rows.reduce((a, b) => (f(b) > f(a) ? b : a)).strike : null;

  // Max pain: strike minimising total option-writer payout.
  let maxPain: number | null = null;
  let best = Infinity;
  for (const k of strikes) {
    let loss = 0;
    for (const r of ch.rows) loss += Math.max(0, k - r.strike) * (r.ce?.oi ?? 0) + Math.max(0, r.strike - k) * (r.pe?.oi ?? 0);
    if (loss < best) [best, maxPain] = [loss, k];
  }

  const atmRow = ch.rows.find((r) => r.strike === atm);
  const straddle = (atmRow?.ce ? mid(atmRow.ce) : 0) + (atmRow?.pe ? mid(atmRow.pe) : 0);
  const atmIv = atmRow?.ce?.iv && atmRow?.pe?.iv ? ((atmRow.ce.iv + atmRow.pe.iv) / 2) * 100 : atmRow?.ce?.iv ? atmRow.ce.iv * 100 : null;
  const otmPut = ch.rows.find((r) => r.strike === atm - 3 * step)?.pe?.iv;
  const otmCall = ch.rows.find((r) => r.strike === atm + 3 * step)?.ce?.iv;

  const side = (pick: (r: (typeof ch.rows)[number]) => AgentLeg | null) => {
    const w = new Map<string, number>();
    for (const r of near) {
      const l = pick(r);
      if (!l) continue;
      const b = buildup(l.change, l.oiChange);
      w.set(b, (w.get(b) ?? 0) + Math.abs(l.oiChange ?? 0));
    }
    let out = "Neutral";
    let mx = 0;
    for (const [k, v] of w) if (v > mx && k !== "Neutral") [mx, out] = [v, k];
    return out;
  };

  return {
    spot: ch.spot,
    atm,
    step,
    pcrOi: totCe ? r2(totPe / totCe) : null,
    pcrNear: nearCe ? Math.round((nearPe / nearCe) * 1000) / 1000 : null,
    nearCeChgOi: nearCeChg,
    nearPeChgOi: nearPeChg,
    maxPain,
    support: argmax(below, (r) => r.pe?.oi ?? 0),
    resistance: argmax(above, (r) => r.ce?.oi ?? 0),
    freshPutWriting: argmax(below, (r) => r.pe?.oiChange ?? 0),
    freshCallWriting: argmax(above, (r) => r.ce?.oiChange ?? 0),
    atmStraddle: r2(straddle),
    expectedMovePct: ch.spot ? r2((straddle / ch.spot) * 100) : null,
    atmIv: atmIv !== null ? r2(atmIv) : null,
    ivSkew: otmPut && otmCall ? r2((otmPut - otmCall) * 100) : null,
    callSide: side((r) => r.ce),
    putSide: side((r) => r.pe),
  };
}

// ------------------------------------------------------------------ technicals
// Indicators come from the app's shared, cross-validated library (lib/ta; see
// docs/project/FINANCIAL_VALIDATION_REPORT.md) so the agent agrees with the charts and the quant engine.
// Reconciled in 4.1A.1.5: the agent used to seed its EMA with the first close (lib/ta seeds with the SMA
// of the first n closes), average the last 14 true ranges for ATR (lib/ta uses Wilder smoothing), and
// returned RSI 100 when prices did not move at all (now a neutral 50).
const lastFinite = (s: number[]) => {
  for (let i = s.length - 1; i >= 0; i--) if (Number.isFinite(s[i])) return s[i];
  return null;
};

/** EMA series (lib/ta: seeded with the SMA of the first n values; NaN before that). */
export const ema = (values: number[], n: number): number[] => ta.ema(values, n);

/** Latest RSI (Wilder), rounded to 2 decimals; null with too little history. */
export function rsi(values: number[], n = 14): number | null {
  if (values.length <= n) return null;
  const v = lastFinite(ta.rsi(values, n));
  return v === null ? null : r2(v);
}

/** Latest ATR (Wilder's smoothing of the true range). */
export function atr(bars: Bar[], n = 14): number | null {
  if (bars.length <= n) return null;
  return lastFinite(ta.atr(bars.map((b) => b.h), bars.map((b) => b.l), bars.map((b) => b.c), n));
}

const istDay = (tSec: number) => new Date(tSec * 1000 + 5.5 * 3600_000).toISOString().slice(0, 10);

export type Technicals =
  | { available: false }
  | {
      available: true;
      last: number;
      ema9: number;
      ema21: number;
      ema50: number | null;
      emaTrend: "up" | "down";
      rsi14: number | null;
      atr14: number;
      vwap: number | null;
      dayHigh: number;
      dayLow: number;
      prevClose: number | null;
      dayChangePct: number | null;
    };

export function technicals(bars: Bar[]): Technicals {
  if (bars.length < 25) return { available: false };
  const closes = bars.map((b) => b.c);
  const e9 = ema(closes, 9);
  const e21 = ema(closes, 21);
  const e50 = closes.length >= 50 ? ema(closes, 50) : null;
  const last = bars[bars.length - 1];
  const today = bars.filter((b) => istDay(b.t) === istDay(last.t));
  const vol = today.reduce((a, b) => a + (b.v || 0), 0);
  const vwap = vol > 0 ? today.reduce((a, b) => a + ((b.h + b.l + b.c) / 3) * (b.v || 0), 0) / vol : null;
  const prev = bars.filter((b) => istDay(b.t) < istDay(last.t));
  const prevClose = prev.length ? prev[prev.length - 1].c : null;
  return {
    available: true,
    last: last.c,
    ema9: r2(e9[e9.length - 1]),
    ema21: r2(e21[e21.length - 1]),
    ema50: e50 ? r2(e50[e50.length - 1]) : null,
    emaTrend: e9[e9.length - 1] > e21[e21.length - 1] ? "up" : "down",
    rsi14: rsi(closes),
    atr14: r2(atr(bars) ?? 0),
    vwap: vwap !== null ? r2(vwap) : null,
    dayHigh: Math.max(...today.map((b) => b.h)),
    dayLow: Math.min(...today.map((b) => b.l)),
    prevClose,
    dayChangePct: prevClose ? r2((last.c / prevClose - 1) * 100) : null,
  };
}

// ------------------------------------------------------------------ scoring
export function scoreBias(m: ChainMetrics, t: Technicals, style: Style): { score: number; reasons: string[] } {
  let s = 0;
  const why: string[] = [];
  const add = (points: number, reason?: string) => {
    s += points;
    if (reason) why.push(reason);
  };
  const spot = m.spot;
  if (t.available) {
    if (t.emaTrend === "up") {
      s += 20;
      why.push(`EMA9 ${t.ema9} > EMA21 ${t.ema21} (uptrend)`);
    } else {
      s -= 20;
      why.push(`EMA9 ${t.ema9} < EMA21 ${t.ema21} (downtrend)`);
    }
    if (t.ema50) s += spot > t.ema50 ? 8 : -8;
    if (t.vwap) {
      s += spot > t.vwap ? 10 : -10;
      why.push(`Spot ${spot > t.vwap ? "above" : "below"} VWAP ${t.vwap}`);
    }
    const r = t.rsi14;
    if (r !== null) {
      if (r >= 75) add(-8, `RSI ${r} overbought: chasing risk`);
      else if (r >= 55) add(10, `RSI ${r} bullish momentum`);
      else if (r <= 25) add(8, `RSI ${r} oversold: bounce risk`);
      else if (r <= 45) add(-10, `RSI ${r} bearish momentum`);
    }
  }
  const pcr = m.pcrNear;
  if (pcr !== null) {
    if (pcr >= 1.7) add(-5, `Near-ATM PCR ${pcr} extreme (crowded puts)`);
    else if (pcr >= 1.15) add(15, `Near-ATM PCR ${pcr}: put writers dominant (supportive)`);
    else if (pcr <= 0.6) add(-15, `Near-ATM PCR ${pcr}: call writers dominant (capping)`);
    else if (pcr <= 0.85) add(-8, `Near-ATM PCR ${pcr} mildly bearish`);
  }
  const tot = Math.abs(m.nearCeChgOi) + Math.abs(m.nearPeChgOi);
  if (tot > 0) {
    const net = (m.nearPeChgOi - m.nearCeChgOi) / tot;
    s += 15 * net;
    if (Math.abs(net) > 0.25) why.push(`${net > 0 ? "Fresh put writing" : "Fresh call writing"} dominates near ATM (${net > 0 ? "+" : ""}${net.toFixed(2)})`);
  }
  const sideMap: Record<string, number> = { "Short buildup": -1, "Long unwinding": -0.5, "Short covering": 1, "Long buildup": 0.5 };
  s += 6 * (sideMap[m.callSide] ?? 0) - 6 * (sideMap[m.putSide] ?? 0);
  why.push(`Calls: ${m.callSide}, Puts: ${m.putSide}`);
  if (m.support && m.resistance && m.resistance > m.support) {
    const pos = (spot - m.support) / (m.resistance - m.support);
    if (pos < 0.2) add(6, `Spot close to OI support ${m.support}`);
    else if (pos > 0.8) add(-6, `Spot close to OI resistance ${m.resistance}`);
  }
  if (style === "positional" && m.maxPain) {
    const gap = ((m.maxPain - spot) / spot) * 100;
    if (Math.abs(gap) > 0.5) {
      s += Math.max(-6, Math.min(6, gap * 3));
      why.push(`Max pain ${m.maxPain} (${gap > 0 ? "+" : ""}${gap.toFixed(2)}% from spot)`);
    }
  }
  return { score: Math.max(-100, Math.min(100, Math.round(s))), reasons: why };
}

export function pickContract(ch: AgentChain, right: Right, style: Style) {
  const [lo, hi] = STYLES[style].targetDelta;
  const centre = (lo + hi) / 2;
  let best: { strike: number; leg: AgentLeg } | null = null;
  let bestScore = -Infinity;
  for (const r of ch.rows) {
    const l = right === "CE" ? r.ce : r.pe;
    if (!l || l.delta === null || !(l.ltp && l.ltp > 0)) continue;
    const d = Math.abs(l.delta);
    if (d < lo - 0.1 || d > hi + 0.1) continue;
    const liq = Math.min(1, (l.oi ?? 0) / 100_000) * 0.5 + Math.min(1, (l.volume ?? 0) / 200_000) * 0.5;
    const sc = -Math.abs(d - centre) * 4 + liq - (spreadPct(l) ?? 0.03) * 10;
    if (sc > bestScore) [bestScore, best] = [sc, { strike: r.strike, leg: l }];
  }
  return best;
}

export type Plan = {
  symbol: string;
  expiry: string;
  daysToExpiry: number;
  style: Style;
  generatedAt: string;
  metrics: ChainMetrics;
  technicals: Technicals;
  biasScore: number;
  reasons: string[];
  action: "BUY" | "WAIT";
  summary: string;
  contract?: { strike: number; right: Right; ltp: number; bid: number | null; ask: number | null; iv: number | null; delta: number; thetaPerDay: number; oi: number | null; volume: number | null };
  entryLow?: number;
  entryHigh?: number;
  stopLoss?: number;
  target1?: number;
  target2?: number;
  underlyingStop?: number;
  underlyingT1?: number;
  timeExit?: string;
  tradeMath?: TradeMath;
};

export function buildPlan(ch: AgentChain, bars: Bar[], style: Style, now = new Date(), threshold = 22): Plan {
  const p = STYLES[style];
  const m = chainMetrics(ch);
  const t = technicals(bars);
  const { score, reasons } = scoreBias(m, t, style);
  const daysToExpiry = Math.round((Date.parse(`${ch.expiry}T00:00:00+05:30`) - Date.parse(`${new Date(now.getTime() + 5.5 * 3600_000).toISOString().slice(0, 10)}T00:00:00+05:30`)) / 86400_000);
  const plan: Plan = {
    symbol: ch.underlying, expiry: ch.expiry, daysToExpiry, style, generatedAt: now.toISOString(),
    metrics: m, technicals: t, biasScore: score, reasons, action: "WAIT", summary: "",
  };
  if (Math.abs(score) < threshold) {
    plan.summary = `No clear edge (score ${score}). Watch: CE above ${m.resistance ?? "–"} breakout, PE below ${m.support ?? "–"} breakdown.`;
    return plan;
  }
  const right: Right = score > 0 ? "CE" : "PE";
  const pick = pickContract(ch, right, style);
  if (!pick) {
    plan.summary = "Bias found but no liquid contract in the delta band.";
    return plan;
  }
  const { strike, leg } = pick;
  const spot = ch.spot;
  const delta = Math.abs(leg.delta ?? 0.5);
  const gamma = leg.gamma ?? 0;
  const atrV = (t.available && t.atr14) || spot * (style === "intraday" ? 0.003 : 0.012);
  let stopDist = atrV * p.atrStopMult;
  const struct = right === "CE" && m.support ? spot - m.support : right === "PE" && m.resistance ? m.resistance - spot : null;
  if (struct !== null && struct > 0.4 * stopDist && struct < stopDist) stopDist = struct + m.step * 0.2;
  const uStop = right === "CE" ? spot - stopDist : spot + stopDist;

  const premAt = (move: number) => (leg.ltp ?? 0) + delta * move + 0.5 * gamma * move * move;
  const entry = mid(leg) || (leg.ltp ?? 0);
  let sl = premAt(-stopDist);
  sl = Math.min(sl, entry * (1 - p.minPremiumSlPct));
  sl = Math.max(sl, entry * (1 - p.maxPremiumSlPct));
  const risk = entry - sl;
  const t1 = entry + 1.5 * risk;
  const t2 = entry + 2.5 * risk;
  const t1u = spot + ((t1 - entry) / Math.max(delta, 0.05)) * (right === "CE" ? 1 : -1);
  const wall = right === "CE" ? m.resistance : m.support;
  if (wall && ((right === "CE" && t1u > wall) || (right === "PE" && t1u < wall))) {
    reasons.push(`T1 needs ${Math.round(t1u)}, beyond the OI wall at ${wall}: consider a partial exit near the wall`);
  }
  Object.assign(plan, {
    action: "BUY",
    contract: { strike, right, ltp: leg.ltp ?? 0, bid: leg.bid, ask: leg.ask, iv: leg.iv ? r2(leg.iv * 100) : null, delta: Math.round((leg.delta ?? 0) * 1000) / 1000, thetaPerDay: r2(leg.theta ?? 0), oi: leg.oi, volume: leg.volume },
    entryLow: r2(Math.max(entry - delta * 0.25 * atrV, entry - 0.5 * risk)), // never at or below the stop
    entryHigh: r2(entry * 1.01),
    stopLoss: r2(sl),
    target1: r2(t1),
    target2: r2(t2),
    underlyingStop: r2(uStop),
    underlyingT1: r2(t1u),
    timeExit: p.squareOff ?? `Max ${p.maxHoldDays} trading days, or 1 day before expiry`,
    summary: `BUY ${ch.underlying} ${strike} ${right} (${ch.expiry}) @ ${entry.toFixed(2)}, SL ${sl.toFixed(2)}, T1 ${t1.toFixed(2)}, T2 ${t2.toFixed(2)}`,
  } satisfies Partial<Plan>);
  plan.tradeMath = mathFor(ch, m, style, strike, right, entry, sl, t1, t2, uStop, now);
  return plan;
}

export function mathFor(ch: AgentChain, m: ChainMetrics, style: Style, strike: number, right: Right, premium: number,
  sl?: number | null, t1?: number | null, t2?: number | null, uStop?: number | null, now = new Date()): TradeMath {
  const row = ch.rows.find((r) => r.strike === strike);
  const leg = row ? (right === "CE" ? row.ce : row.pe) : null;
  const iv = leg?.iv ?? ((m.atmIv ?? 15) / 100);
  return tradeMath({
    symbol: ch.underlying, spot: ch.spot, strike, right, premium, iv, expiry: ch.expiry, style, lotSize: ch.lotSize,
    stopLoss: sl ?? null, target1: t1 ?? null, target2: t2 ?? null, underlyingStop: uStop ?? null,
    support: m.support, resistance: m.resistance, now,
  });
}

/** Rows near ATM, trimmed for Claude's input (keeps token use small). */
export function slimRows(ch: AgentChain, m: ChainMetrics, window = 8) {
  const leg = (l: AgentLeg | null) => l && { ltp: l.ltp, oi: l.oi, oiChg: l.oiChange, vol: l.volume, iv: l.iv ? r2(l.iv * 100) : null, delta: l.delta !== null ? Math.round(l.delta * 1000) / 1000 : null, theta: l.theta !== null ? r2(l.theta) : null };
  return ch.rows.filter((r) => Math.abs(r.strike - m.atm) <= window * m.step).map((r) => ({ strike: r.strike, ce: leg(r.ce), pe: leg(r.pe) }));
}

export function midOf(l: AgentLeg): number {
  return mid(l);
}
