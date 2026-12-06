// Trade math for a long option: breakevens, payoff curves, scenario grid and a plain-language
// explanation of how each Greek helps or hurts this specific trade. Pure; unit tested.

import { bsGreeks, bsPrice, cdf } from "../options/bs.ts";
import { RISK_FREE_RATE } from "../options/conventions.ts";

export const RISK_FREE = RISK_FREE_RATE;
type Right = "CE" | "PE";
type Style = "intraday" | "positional";

// ------------------------------------------------------------------ IST time helpers
const IST_MS = 5.5 * 3600_000;
export const istDate = (d: Date) => new Date(d.getTime() + IST_MS).toISOString().slice(0, 10);
export const istHm = (d: Date) => {
  const x = new Date(d.getTime() + IST_MS);
  return { h: x.getUTCHours(), m: x.getUTCMinutes(), dow: x.getUTCDay() };
};
/** Date for an IST wall-clock time on an IST calendar date. */
export const atIst = (date: string, hm: string) => new Date(`${date}T${hm}:00+05:30`);
const isWeekend = (date: string) => {
  const dow = new Date(`${date}T12:00:00+05:30`).getUTCDay();
  return dow === 0 || dow === 6;
};
const shiftDate = (date: string, days: number) => new Date(Date.parse(`${date}T12:00:00Z`) + days * 86400_000).toISOString().slice(0, 10);
export function addTradingDays(date: string, n: number): string {
  let d = date;
  while (n > 0) {
    d = shiftDate(d, 1);
    if (!isWeekend(d)) n--;
  }
  return d;
}
const fmtIst = (d: Date) => {
  const x = new Date(d.getTime() + IST_MS);
  const mon = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][x.getUTCMonth()];
  const dd = String(x.getUTCDate()).padStart(2, "0");
  const hh = String(x.getUTCHours()).padStart(2, "0");
  const mm = String(x.getUTCMinutes()).padStart(2, "0");
  const wd = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][x.getUTCDay()];
  return { dm: `${dd}-${mon}`, hm: `${hh}:${mm}`, wd };
};

const years = (from: Date, expiry: string) => Math.max(atIst(expiry, "15:30").getTime() - from.getTime(), 600_000) / (365 * 86400_000);

export function exitTime(style: Style, now: Date, expiry: string, squareOff = "15:10", maxHoldDays = 5): Date {
  const expClose = atIst(expiry, "15:30");
  let t: Date;
  if (style === "intraday") {
    t = atIst(istDate(now), squareOff);
    if (t <= now || isWeekend(istDate(now))) t = atIst(addTradingDays(istDate(now), 1), squareOff);
  } else {
    t = atIst(addTradingDays(istDate(now), maxHoldDays), "15:10");
    let latest = shiftDate(expiry, -1);
    while (isWeekend(latest)) latest = shiftDate(latest, -1);
    const latestT = atIst(latest, "15:10");
    if (latestT > now && latestT < t) t = latestT;
  }
  return t < expClose ? t : expClose;
}

function solve(fn: (x: number) => number, lo: number, hi: number, target: number): number | null {
  let a = lo;
  let b = hi;
  let fa = fn(a) - target;
  const fb = fn(b) - target;
  if (fa * fb > 0) return null;
  for (let i = 0; i < 60; i++) {
    const m = (a + b) / 2;
    const fm = fn(m) - target;
    if (fa * fm <= 0) b = m;
    else [a, fa] = [m, fm];
  }
  return (a + b) / 2;
}

export type GreekNote = { value: number; what: string; here: string; effect: "helps" | "hurts" | "mixed"; tip: string };
export type TradeMath = {
  symbol: string;
  right: Right;
  strike: number;
  premium: number;
  spot: number;
  iv: number; // percent
  lotSize: number | null;
  exitTime: string;
  exitLabel: string;
  daysToExit: number;
  breakevenExpiry: number;
  breakevenExit: number | null;
  maxLoss: number;
  probProfitExpiry: number | null;
  greeks: { delta: number; gamma: number; theta: number; vega: number };
  levels: { spot: number; strike: number; beExpiry: number; beExit: number | null; underlyingStop: number | null; t1Spot: number | null; support: number | null; resistance: number | null };
  curve: { spot: number; expiry: number; now: number; exit: number }[];
  scenarios: { times: string[]; rows: { movePts: number; movePct: number; spot: number; pnl: number[] }[]; dailySdPts: number };
  ivSensitivity: { ivChange: number; iv: number; flat: number; atT1: number | null }[];
  attribution: { toSpot: number; movePts: number; perLot: { delta: number; gamma: number; theta: number; vegaIfIvDown2: number }; modelTotalPerLot: number } | null;
  explain: Record<"delta" | "gamma" | "theta" | "vega", GreekNote>;
  summary: string[];
  /** Absent = BUY (the original long-option maths). SELL views come from lib/agent/contract.ts sellView(). */
  side?: "BUY" | "SELL";
  /** Shown instead of maxLoss when the loss has no fixed cap (a sold call). */
  maxLossText?: string;
};

export type TradeMathInput = {
  symbol: string; spot: number; strike: number; right: Right; premium: number; iv: number | null; expiry: string; style: Style;
  lotSize: number | null; stopLoss?: number | null; target1?: number | null; target2?: number | null; underlyingStop?: number | null;
  support?: number | null; resistance?: number | null; now?: Date;
};

const r2 = (v: number) => Math.round(v * 100) / 100;
const r0 = (v: number) => Math.round(v);
const inr = (v: number) => "₹" + Math.round(v).toLocaleString("en-IN");

export function tradeMath(inp: TradeMathInput): TradeMath {
  const now = inp.now ?? new Date();
  const { symbol, spot, strike, right, premium, expiry, style } = inp;
  const r = RISK_FREE;
  const sigma = inp.iv && inp.iv > 0.01 ? inp.iv : 0.15;
  const lot = inp.lotSize ?? 1;
  const per = inp.lotSize ? "/lot" : "/unit";
  const sign = right === "CE" ? 1 : -1;
  const notes: string[] = [];
  let { stopLoss, target1, target2 } = inp;
  if (target1 != null && target1 <= premium) {
    notes.push(`Target 1 ₹${r2(target1)} is not above the premium ₹${r2(premium)}; ignored.`);
    target1 = null;
  }
  if (target2 != null && target2 <= premium) target2 = null;
  if (stopLoss != null && stopLoss >= premium) {
    notes.push(`Stop loss ₹${r2(stopLoss)} is not below the premium; ignored.`);
    stopLoss = null;
  }

  const price = (S: number, at: Date, vol = sigma) => bsPrice({ S, K: strike, T: years(at, expiry), r, sigma: vol, right });
  const tExit = exitTime(style, now, expiry);
  const daysToExit = Math.max((tExit.getTime() - now.getTime()) / 86400_000, 0);
  const sameDay = istDate(tExit) === istDate(now);
  const ex = fmtIst(tExit);
  const exitLabel = style === "intraday" ? (sameDay ? ex.hm : `${ex.wd} ${ex.hm}`) : ex.dm;

  const g = bsGreeks({ S: spot, K: strike, T: years(now, expiry), r, sigma, right });

  const beExpiry = strike + sign * premium;
  const beExit = solve((x) => price(x, tExit), spot * 0.7, spot * 1.3, premium);
  const T = years(now, expiry);
  let prob: number | null = null;
  if (T > 0 && beExpiry > 0) {
    const d = (Math.log(spot / beExpiry) + (r - 0.5 * sigma * sigma) * T) / (sigma * Math.sqrt(T));
    prob = right === "CE" ? cdf(d) : cdf(-d);
  }

  // Chart range: ~3 standard deviations over the holding period (not to expiry).
  const horizonSd = spot * sigma * Math.sqrt(Math.max(daysToExit, 1) / 252);
  let span = Math.min(Math.max(3 * horizonSd, spot * 0.012), spot * 0.08);
  for (const lvl of [beExpiry, inp.underlyingStop, inp.support, inp.resistance]) {
    if (lvl && Math.abs(lvl - spot) * 1.15 > span && Math.abs(lvl - spot) < Math.max(spot * 0.04, 4 * horizonSd)) span = Math.abs(lvl - spot) * 1.15;
  }
  const curve = Array.from({ length: 81 }, (_, i) => {
    const x = spot - span + (2 * span * i) / 80;
    return { spot: r2(x), expiry: r2((Math.max(0, sign * (x - strike)) - premium) * lot), now: r2((price(x, now) - premium) * lot), exit: r2((price(x, tExit) - premium) * lot) };
  });

  // Scenario grid: spot moves x time.
  // One trading day's move: IV is annualised; scaled by 252 trading days (time to expiry itself uses calendar days / 365).
  const dailySd = (spot * sigma) / Math.sqrt(252);
  const times: { label: string; at: Date }[] = [{ label: "Now", at: now }];
  if (style === "intraday") {
    if (tExit.getTime() - now.getTime() > 3600_000) {
      const mid = sameDay ? new Date((now.getTime() + tExit.getTime()) / 2) : atIst(istDate(tExit), "12:00");
      const f = fmtIst(mid);
      times.push({ label: sameDay ? f.hm : `${f.wd} ${f.hm}`, at: mid });
    }
  } else {
    for (const dd of [1, 2, 3]) {
      const t = atIst(addTradingDays(istDate(now), dd), "12:00");
      if (t < tExit) {
        const f = fmtIst(t);
        times.push({ label: `${f.wd} ${f.dm.slice(0, 2)}`, at: t });
      }
    }
  }
  times.push({ label: `Exit ${exitLabel}`, at: tExit });
  const rows = [-1.5, -1, -0.5, 0, 0.5, 1, 1.5].map((mv) => {
    const x = spot + mv * dailySd;
    return { movePts: Math.round(mv * dailySd * 10) / 10, movePct: r2(((mv * dailySd) / spot) * 100), spot: r2(x), pnl: times.map((t) => r0((price(x, t.at) - premium) * lot)) };
  });

  // Spot level at which the option is worth Target 1: immediately (delta view) and at your exit time
  // (after time decay). The exit-time level is the honest one for planning and drives the chart/attribution.
  const solveSpot = (at: Date, target: number) => solve((x) => price(x, at), spot * 0.6, spot * 1.4, target);
  const t1SpotNow = target1 ? solveSpot(now, target1) : null;
  const t1Spot = target1 ? solveSpot(tExit, target1) ?? t1SpotNow : null;
  const ivSensitivity = [-3, -1.5, 0, 1.5, 3].map((dv) => {
    const s2 = Math.max(sigma + dv / 100, 0.02);
    return { ivChange: dv, iv: Math.round(s2 * 1000) / 10, flat: r0((price(spot, tExit, s2) - premium) * lot), atT1: t1Spot ? r0((price(t1Spot, tExit, s2) - premium) * lot) : null };
  });

  // Time decay to exit by full repricing (theta accelerates near expiry, so theta × days understates it).
  const thetaToExit = price(spot, tExit) - price(spot, now);
  const attribution = t1Spot
    ? (() => {
        const dS = t1Spot - spot;
        return {
          toSpot: r2(t1Spot), movePts: Math.round(dS * 10) / 10,
          // delta + gamma (Taylor at today's Greeks) + exact time decay ≈ model total; vega shown as an extra risk.
          perLot: { delta: r0(g.delta * dS * lot), gamma: r0(0.5 * g.gamma * dS * dS * lot), theta: r0(thetaToExit * lot), vegaIfIvDown2: r0(-2 * g.vega * lot) },
          modelTotalPerLot: r0((price(t1Spot, tExit) - premium) * lot),
        };
      })()
    : null;

  const pts = spot > 5000 ? 100 : Math.round(spot * 0.01 * 10) / 10;
  const ad = Math.abs(g.delta);
  const daysLeft = Math.round((Date.parse(`${expiry}T00:00:00Z`) - Date.parse(`${istDate(now)}T00:00:00Z`)) / 86400_000);
  const explain: TradeMath["explain"] = {
    delta: {
      value: Math.round(g.delta * 1000) / 1000, effect: "helps",
      what: "How much the premium moves for a 1-point move in the underlying.",
      here: `Δ ${g.delta >= 0 ? "+" : ""}${g.delta.toFixed(2)}: a ${pts}-point move in ${symbol} ${right === "CE" ? "up" : "down"} adds about ₹${(ad * pts).toFixed(1)} to the premium (${inr(ad * pts * lot)}${per}); the same move against you takes it away.`,
      tip: `Roughly a ${Math.round(ad * 100)}% model chance of finishing in the money. This is your profit engine: you need ${symbol} to move ${right === "CE" ? "up" : "down"}.`,
    },
    gamma: {
      value: Math.round(g.gamma * 1e6) / 1e6, effect: "helps",
      what: "How fast delta changes as the underlying moves.",
      here: `Γ ${g.gamma.toFixed(4)}: after a ${pts}-point favourable move, delta grows from ${ad.toFixed(2)} to about ${Math.min(ad + g.gamma * pts, 1).toFixed(2)}, so profits accelerate; after an adverse move it shrinks to ${Math.max(ad - g.gamma * pts, 0).toFixed(2)}, so losses slow down.`,
      tip: "As a buyer you are long gamma: big, fast moves work for you either way. Gamma is highest near ATM and near expiry.",
    },
    theta: {
      value: r2(g.theta), effect: "hurts",
      what: "Premium lost per day from time decay, all else equal.",
      here: `Θ ${g.theta.toFixed(2)}/day: holding until your exit (${ex.dm} ${ex.hm}) costs about ₹${Math.abs(thetaToExit).toFixed(2)} (${((Math.abs(thetaToExit) / premium) * 100).toFixed(1)}% of premium, ${inr(Math.abs(thetaToExit) * lot)}${per}) if nothing else changes.`,
      tip: "Theta is your enemy: the underlying must move enough, soon enough, to outrun it. " +
        (daysLeft <= 3 ? "Decay speeds up sharply in the last 2–3 days before expiry." : "Decay is gentler away from expiry, which is why positional trades use farther expiries."),
    },
    vega: {
      value: r2(g.vega), effect: "mixed",
      what: "Premium change for a 1-point change in implied volatility.",
      here: `V ${g.vega.toFixed(2)}: if IV rises 2 points (to ${(sigma * 100 + 2).toFixed(1)}%) the premium gains ≈₹${(2 * g.vega).toFixed(2)}; a 2-point IV drop (IV crush) costs ≈₹${(2 * g.vega).toFixed(2)} (${inr(2 * g.vega * lot)}${per}) even if the price doesn't move.`,
      tip: `Current IV ${(sigma * 100).toFixed(1)}%. Buying when IV is already high (events, results) risks IV crush afterwards.`,
    },
  };

  const pct = (x: number) => `${x >= 0 ? "+" : ""}${(((x - spot) / spot) * 100).toFixed(2)}%`;
  const summary = [
    ...notes,
    `You pay ₹${r2(premium)} per unit${inp.lotSize ? ` = ${inr(premium * lot)} per lot of ${lot}` : ""}. That is the maximum loss if held to expiry.`,
    `Breakeven at expiry: ${r2(beExpiry).toLocaleString("en-IN")} (${pct(beExpiry)} from spot ${r2(spot).toLocaleString("en-IN")}).`,
  ];
  if (beExit) summary.push(`Breakeven at your exit (${ex.dm} ${ex.hm}): ${symbol} needs ${r2(beExit).toLocaleString("en-IN")} (${pct(beExit)}) just to pay for time decay.`);
  if (target1 && t1Spot) {
    const soon = t1SpotNow && Math.abs(t1SpotNow - t1Spot) > spot * 0.0005 ? ` if it happens right away, or ${Math.round(t1Spot).toLocaleString("en-IN")} (${pct(t1Spot)}) by your exit` : "";
    const first = t1SpotNow && soon ? t1SpotNow : t1Spot;
    summary.push(`Target 1 ₹${r2(target1)} → profit ${inr((target1 - premium) * lot)}${per}. Needs ${symbol} near ${Math.round(first).toLocaleString("en-IN")} (${pct(first)})${soon}.`);
  }
  if (target2) summary.push(`Target 2 ₹${r2(target2)} → profit ${inr((target2 - premium) * lot)}${per}.`);
  if (stopLoss) {
    const rr = target1 ? ` (risk:reward to T1 = 1:${((target1 - premium) / Math.max(premium - stopLoss, 0.01)).toFixed(1)})` : "";
    summary.push(`Stop loss ₹${r2(stopLoss)} → loss ${inr((premium - stopLoss) * lot)}${per}${rr}.`);
  }
  if (prob !== null) summary.push(`Model chance of finishing beyond the expiry breakeven: ~${Math.round(prob * 100)}% (lognormal at current IV; a rough guide, not a forecast).`);

  return {
    symbol, right, strike, premium: r2(premium), spot: r2(spot), iv: r2(sigma * 100), lotSize: inp.lotSize,
    exitTime: tExit.toISOString(), exitLabel, daysToExit: r2(daysToExit),
    breakevenExpiry: r2(beExpiry), breakevenExit: beExit ? r2(beExit) : null, maxLoss: r0(premium * lot),
    probProfitExpiry: prob !== null ? Math.round(prob * 1000) / 10 : null,
    greeks: { delta: Math.round(g.delta * 10000) / 10000, gamma: Math.round(g.gamma * 1e6) / 1e6, theta: Math.round(g.theta * 1000) / 1000, vega: Math.round(g.vega * 1000) / 1000 },
    levels: { spot, strike, beExpiry, beExit, underlyingStop: inp.underlyingStop ?? null, t1Spot, support: inp.support ?? null, resistance: inp.resistance ?? null },
    curve, scenarios: { times: times.map((t) => t.label), rows, dailySdPts: Math.round(dailySd * 10) / 10 },
    ivSensitivity, attribution, explain, summary,
  };
}
