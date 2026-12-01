// Equity Agent: price-based analysis of an NSE stock for a ~3-month hold (12 months only with very high
// confidence). Pure functions, unit tested in tests/equity-agent.test.ts. Claude adds fundamentals and
// news on top (lib/agent/equity/research.ts).

export type Bar = { t: number; o: number; h: number; l: number; c: number; v: number };
export type Horizon = "3m" | "12m";

export const HORIZON_DAYS: Record<Horizon, number> = { "3m": 63, "12m": 252 }; // trading days
export const HORIZON_LABEL: Record<Horizon, string> = { "3m": "3 months", "12m": "12 months" };
/** A 12-month hold is allowed only when the combined confidence is at least this. */
export const LONG_HOLD_MIN_CONFIDENCE = 90;

export type Sizing = { capital: number; riskPct: number; maxPositionPct: number };
export const DEFAULT_SIZING: Sizing = { capital: 500_000, riskPct: 1, maxPositionPct: 15 };

const r2 = (v: number) => Math.round(v * 100) / 100;
const r1 = (v: number) => Math.round(v * 10) / 10;
const pct = (a: number, b: number) => (b ? (a / b - 1) * 100 : 0);
const sma = (v: number[], n: number) => (v.length >= n ? v.slice(-n).reduce((a, b) => a + b, 0) / n : null);
const stdev = (v: number[]) => {
  if (v.length < 2) return 0;
  const m = v.reduce((a, b) => a + b, 0) / v.length;
  return Math.sqrt(v.reduce((a, b) => a + (b - m) ** 2, 0) / (v.length - 1));
};
const N = (x: number) => 0.5 * (1 + erf(x / Math.SQRT2));
function erf(x: number) {
  const t = 1 / (1 + 0.3275911 * Math.abs(x));
  const y = 1 - (((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t) * Math.exp(-x * x);
  return x >= 0 ? y : -y;
}

export type StockMetrics = {
  price: number;
  dma20: number | null;
  dma50: number | null;
  dma200: number | null;
  dma200Slope: number | null; // % change of the 200-DMA over the last 20 sessions
  ret1m: number | null;
  ret3m: number | null;
  ret6m: number | null;
  ret12m: number | null;
  indexRet3m: number | null;
  indexRet6m: number | null;
  rs3m: number | null; // stock 3m return minus NIFTY 3m return (percentage points)
  rs6m: number | null;
  high52: number;
  low52: number;
  fromHigh52: number; // % below the 52-week high (negative or 0)
  fromLow52: number; // % above the 52-week low
  maxDrawdown1y: number; // worst peak-to-trough fall in the last year (%)
  volAnnual: number; // annualised volatility (%), last ~1 year
  atr14: number;
  atrPct: number;
  beta: number | null;
  rsi14: number | null;
  avgValueCr: number; // average traded value per day, last 20 sessions (₹ crore)
  volumeTrend: number | null; // 20-day average volume / 100-day average volume
  upDownVolume: number | null; // volume on up days / volume on down days, last 50 sessions
  range20: number; // high-low range of the last 20 sessions as % of price (tightness)
  extension50: number | null; // % above (or below) the 50-DMA
  bars: number;
};

function rsi(c: number[], n = 14) {
  if (c.length <= n) return null;
  let g = 0;
  let l = 0;
  for (let i = 1; i <= n; i++) {
    const d = c[i] - c[i - 1];
    g += Math.max(d, 0);
    l += Math.max(-d, 0);
  }
  let ag = g / n;
  let al = l / n;
  for (let i = n + 1; i < c.length; i++) {
    const d = c[i] - c[i - 1];
    ag = (ag * (n - 1) + Math.max(d, 0)) / n;
    al = (al * (n - 1) + Math.max(-d, 0)) / n;
  }
  return al === 0 ? 100 : r1(100 - 100 / (1 + ag / al));
}

const retN = (c: number[], n: number) => (c.length > n ? pct(c[c.length - 1], c[c.length - 1 - n]) : null);

export function stockMetrics(bars: Bar[], indexBars: Bar[] = [], livePrice?: number | null): StockMetrics | null {
  if (bars.length < 60) return null;
  const c = bars.map((b) => b.c);
  if (livePrice && livePrice > 0) c[c.length - 1] = livePrice;
  const price = c[c.length - 1];
  const year = bars.slice(-252);
  const yc = c.slice(-252);
  const high52 = Math.max(...year.map((b) => b.h), price);
  const low52 = Math.min(...year.map((b) => b.l), price);
  let peak = yc[0];
  let mdd = 0;
  for (const x of yc) {
    peak = Math.max(peak, x);
    mdd = Math.min(mdd, pct(x, peak));
  }
  const rets = yc.slice(1).map((x, i) => Math.log(x / yc[i]));
  const tr = bars.slice(-15).slice(1).map((b, i, arr) => {
    const prev = i === 0 ? bars[bars.length - 15].c : arr[i - 1].c;
    return Math.max(b.h - b.l, Math.abs(b.h - prev), Math.abs(b.l - prev));
  });
  const atr14 = tr.reduce((a, b) => a + b, 0) / Math.max(tr.length, 1);
  const dma200Now = sma(c, 200);
  const dma200Prev = c.length >= 220 ? sma(c.slice(0, -20), 200) : null;
  const vols = bars.map((b) => b.v);
  const v20 = sma(vols, 20);
  const v100 = sma(vols, 100);
  let up = 0;
  let down = 0;
  for (let i = Math.max(1, bars.length - 50); i < bars.length; i++) {
    if (bars[i].c >= bars[i - 1].c) up += bars[i].v;
    else down += bars[i].v;
  }
  const last20 = bars.slice(-20);
  const ic = indexBars.map((b) => b.c);
  // Beta from aligned daily returns (dates matched by timestamp).
  let beta: number | null = null;
  if (indexBars.length > 60) {
    const idx = new Map(indexBars.map((b) => [b.t, b.c]));
    const pairs: [number, number][] = [];
    for (let i = Math.max(1, bars.length - 252); i < bars.length; i++) {
      const a = idx.get(bars[i].t);
      const b = idx.get(bars[i - 1].t);
      if (a && b) pairs.push([Math.log(bars[i].c / bars[i - 1].c), Math.log(a / b)]);
    }
    if (pairs.length > 60) {
      const ms = pairs.reduce((s, p) => s + p[0], 0) / pairs.length;
      const mi = pairs.reduce((s, p) => s + p[1], 0) / pairs.length;
      const cov = pairs.reduce((s, p) => s + (p[0] - ms) * (p[1] - mi), 0);
      const vi = pairs.reduce((s, p) => s + (p[1] - mi) ** 2, 0);
      beta = vi ? r2(cov / vi) : null;
    }
  }
  const dma50 = sma(c, 50);
  const ret3m = retN(c, 63);
  const ret6m = retN(c, 126);
  const indexRet3m = retN(ic, 63);
  const indexRet6m = retN(ic, 126);
  return {
    price: r2(price),
    dma20: sma(c, 20) !== null ? r2(sma(c, 20)!) : null,
    dma50: dma50 !== null ? r2(dma50) : null,
    dma200: dma200Now !== null ? r2(dma200Now) : null,
    dma200Slope: dma200Now !== null && dma200Prev ? r2(pct(dma200Now, dma200Prev)) : null,
    ret1m: retN(c, 21) !== null ? r1(retN(c, 21)!) : null,
    ret3m: ret3m !== null ? r1(ret3m) : null,
    ret6m: ret6m !== null ? r1(ret6m) : null,
    ret12m: retN(c, 252) !== null ? r1(retN(c, 252)!) : null,
    indexRet3m: indexRet3m !== null ? r1(indexRet3m) : null,
    indexRet6m: indexRet6m !== null ? r1(indexRet6m) : null,
    rs3m: ret3m !== null && indexRet3m !== null ? r1(ret3m - indexRet3m) : null,
    rs6m: ret6m !== null && indexRet6m !== null ? r1(ret6m - indexRet6m) : null,
    high52: r2(high52),
    low52: r2(low52),
    fromHigh52: r1(pct(price, high52)),
    fromLow52: r1(pct(price, low52)),
    maxDrawdown1y: r1(mdd),
    volAnnual: r1(stdev(rets) * Math.sqrt(252) * 100),
    atr14: r2(atr14),
    atrPct: r2((atr14 / price) * 100),
    beta,
    rsi14: rsi(c.slice(-200)),
    avgValueCr: r2(last20.reduce((a, b) => a + b.c * b.v, 0) / last20.length / 1e7),
    volumeTrend: v20 && v100 ? r2(v20 / v100) : null,
    upDownVolume: down ? r2(up / down) : null,
    range20: r1(pct(Math.max(...last20.map((b) => b.h)), Math.min(...last20.map((b) => b.l)))),
    extension50: dma50 ? r1(pct(price, dma50)) : null,
    bars: bars.length,
  };
}

export type ScorePart = { key: string; label: string; points: number; max: number; note: string };
export type StockScore = { total: number; parts: ScorePart[]; flags: string[] };

/** Technical score 0-100 for a ~3-month long hold (trend, relative strength, position vs highs, accumulation, risk). */
export function scoreStock(m: StockMetrics): StockScore {
  const parts: ScorePart[] = [];
  const flags: string[] = [];
  const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

  // Trend (25)
  let t = 0;
  if (m.dma200 && m.price > m.dma200) t += 8;
  if (m.dma50 && m.dma200 && m.dma50 > m.dma200) t += 7;
  if (m.dma200Slope !== null && m.dma200Slope > 0.5) t += 5;
  if (m.dma50 && m.price > m.dma50) t += 5;
  parts.push({ key: "trend", label: "Trend", points: t, max: 25, note: m.dma200 ? `Price ${m.price > m.dma200 ? "above" : "below"} the 200-DMA, 50-DMA ${m.dma50 && m.dma50 > m.dma200 ? "above" : "below"} the 200-DMA, 200-DMA ${m.dma200Slope !== null && m.dma200Slope > 0.5 ? "rising" : "flat/falling"}` : "Not enough history for a 200-DMA" });

  // Relative strength vs NIFTY + absolute momentum (25)
  let rs = 0;
  // Points have to be earned: matching the NIFTY scores little, beating it by ~20 points scores full.
  if (m.rs6m !== null) rs += clamp(3 + m.rs6m / 2.5, 0, 12);
  else if (m.ret6m !== null) rs += clamp(2 + m.ret6m / 4, 0, 12);
  if (m.rs3m !== null) rs += clamp(2 + m.rs3m / 2, 0, 8);
  if (m.ret12m !== null) rs += m.ret12m > 10 ? 5 : m.ret12m > 0 ? 2 : 0;
  rs = Math.round(Math.min(25, rs));
  parts.push({ key: "momentum", label: "Momentum & relative strength", points: rs, max: 25, note: `6-month return ${fmtPct(m.ret6m)}${m.rs6m !== null ? ` (${fmtPct(m.rs6m)} vs NIFTY)` : ""}, 3-month ${fmtPct(m.ret3m)}` });

  // Position vs 52-week range (15)
  const fh = -m.fromHigh52; // % below high (positive)
  const p52 = fh <= 8 ? 15 : fh <= 15 ? 12 : fh <= 25 ? 8 : fh <= 35 ? 4 : 0;
  parts.push({ key: "highs", label: "Near 52-week high", points: p52, max: 15, note: `${fh.toFixed(1)}% below the 52-week high of ₹${m.high52}` });

  // Accumulation (10)
  let acc = 0;
  if (m.upDownVolume !== null) acc += clamp(Math.round((m.upDownVolume - 0.8) * 10), 0, 6);
  if (m.volumeTrend !== null && m.volumeTrend >= 1) acc += 4;
  else if (m.volumeTrend !== null && m.volumeTrend >= 0.8) acc += 2;
  acc = Math.min(10, acc);
  parts.push({ key: "accumulation", label: "Buying interest (volume)", points: acc, max: 10, note: `Up-day/down-day volume ${m.upDownVolume ?? "–"}, recent volume ${m.volumeTrend ?? "–"}× its 100-day average` });

  // Risk (25): volatility, drawdown, over-extension, overbought
  let risk = 25;
  if (m.volAnnual > 55) risk -= 10;
  else if (m.volAnnual > 40) risk -= 5;
  if (m.maxDrawdown1y < -40) risk -= 6;
  else if (m.maxDrawdown1y < -25) risk -= 3;
  if (m.extension50 !== null && m.extension50 > 25) {
    risk -= 7;
    flags.push(`Stretched ${m.extension50}% above its 50-DMA: chasing risk; wait for a pullback`);
  } else if (m.extension50 !== null && m.extension50 > 15) risk -= 3;
  if (m.rsi14 !== null && m.rsi14 > 78) {
    risk -= 4;
    flags.push(`RSI ${m.rsi14}: overbought in the short term`);
  }
  risk = Math.max(0, risk);
  parts.push({ key: "risk", label: "Risk control", points: risk, max: 25, note: `Volatility ${m.volAnnual}%/yr, worst fall in a year ${m.maxDrawdown1y}%, ${m.extension50 ?? "–"}% from the 50-DMA` });

  if (m.avgValueCr < 5) flags.push(`Low liquidity: only ₹${m.avgValueCr} Cr traded a day; big orders move the price`);
  if (m.dma200 && m.price < m.dma200 && m.dma200Slope !== null && m.dma200Slope < 0) flags.push("Long-term downtrend (below a falling 200-DMA)");
  if (m.bars < 200) flags.push(`Only ${m.bars} trading days of history: long-term signals are limited`);
  const total = Math.round(parts.reduce((a, p) => a + p.points, 0));
  return { total, parts, flags };
}

const fmtPct = (v: number | null) => (v === null ? "–" : `${v > 0 ? "+" : ""}${v}%`);

export type StockPlan = {
  action: "BUY" | "WATCH" | "AVOID";
  horizon: Horizon;
  summary: string;
  entryLow?: number;
  entryHigh?: number;
  stopLoss?: number;
  target1?: number;
  target2?: number;
  riskPct?: number; // stop distance as % of entry
  rewardRisk?: number; // T1 reward / risk
  qty?: number;
  investment?: number;
  maxLoss?: number;
  oddsT1BeforeStop?: number; // % (driftless model)
  range3m?: { low: number; high: number }; // ±1 sd over the horizon
  timeExit: string;
};

/**
 * Plan for a long position. Stop: below recent structure, 6–12% from entry. T1 = 2R, T2 = 3.5R (12-month: 5R).
 * Odds of reaching T1 before the stop use a driftless log-price model: ln(E/S) / ln(T1/S).
 */
export function buildStockPlan(m: StockMetrics, s: StockScore, bars: Bar[], opts: { horizon?: Horizon; sizing?: Sizing } = {}): StockPlan {
  const horizon = opts.horizon ?? "3m";
  const sizing = opts.sizing ?? DEFAULT_SIZING;
  const trendOk = Boolean(m.dma200 && m.price > m.dma200);
  const leader = (m.rs6m ?? m.ret6m ?? 0) > 0; // a 3-month buy should be beating the market
  const action: StockPlan["action"] = s.total >= 65 && trendOk && leader && m.avgValueCr >= 2 ? "BUY" : s.total >= 45 ? "WATCH" : "AVOID";
  const timeExit = `Review after ${HORIZON_LABEL[horizon]} (${HORIZON_DAYS[horizon]} trading days)`;
  if (action !== "BUY") {
    return {
      action, horizon, timeExit,
      summary: action === "WATCH"
        ? `Watch list (score ${s.total}/100): ${!trendOk ? "wait for the price to reclaim its 200-DMA" : !leader ? "it is lagging the NIFTY; wait for it to start leading" : m.avgValueCr < 2 ? "too thinly traded (under ₹2 Cr a day)" : "the setup isn't strong enough yet"}.`
        : `Avoid for now (score ${s.total}/100): ${!trendOk ? "below its long-term trend" : "weak momentum and risk profile"}.`,
    };
  }
  const price = m.price;
  const entryHigh = r2(price * 1.01);
  const dip = Math.max(m.dma20 ?? 0, price - m.atr14);
  const entryLow = r2(Math.min(price, Math.max(dip, price * 0.96)));
  const entry = (entryLow + entryHigh) / 2;
  const swingLow = Math.min(...bars.slice(-20).map((b) => b.l));
  const candidates = [swingLow - 0.5 * m.atr14, entry - 2.5 * m.atr14, m.dma50 ? m.dma50 * 0.98 : 0].filter((x) => x > 0);
  // Tightest structure stop at least 6% away; if every support is closer than that, use 6%.
  const below = candidates.filter((x) => x <= entry * 0.94);
  let stop = below.length ? Math.max(...below) : entry * 0.94;
  stop = Math.max(stop, entry * 0.88);
  const risk = entry - stop;
  const t1 = entry + 2 * risk;
  const t2 = entry + (horizon === "12m" ? 5 : 3.5) * risk;
  const perShareRisk = risk;
  const qtyByRisk = Math.floor((sizing.capital * sizing.riskPct) / 100 / perShareRisk);
  const qtyByCap = Math.floor((sizing.capital * sizing.maxPositionPct) / 100 / entry);
  const qty = Math.max(0, Math.min(qtyByRisk, qtyByCap));
  const sd = (m.volAnnual / 100) * Math.sqrt(HORIZON_DAYS[horizon] / 252);
  const odds = Math.log(entry / stop) / Math.log(t1 / stop);
  return {
    action, horizon, timeExit,
    summary: `BUY ${r2(entryLow)}–${entryHigh}, stop ${r2(stop)} (${((1 - stop / entry) * 100).toFixed(1)}% risk), T1 ${r2(t1)}, T2 ${r2(t2)} · ${HORIZON_LABEL[horizon]}`,
    entryLow, entryHigh, stopLoss: r2(stop), target1: r2(t1), target2: r2(t2),
    riskPct: r1((1 - stop / entry) * 100), rewardRisk: r2((t1 - entry) / risk),
    qty, investment: Math.round(qty * entry), maxLoss: Math.round(qty * risk),
    oddsT1BeforeStop: Math.round(odds * 100),
    range3m: { low: r2(entry * Math.exp(-sd)), high: r2(entry * Math.exp(sd)) },
  };
}

/** Probability (driftless lognormal) that the price ends above `level` after `days` trading days. */
export function probAbove(price: number, level: number, volAnnualPct: number, days: number) {
  const s = (volAnnualPct / 100) * Math.sqrt(days / 252);
  if (s <= 0) return price >= level ? 1 : 0;
  return N(Math.log(price / level) / s - s / 2);
}

/**
 * Combined conviction 0–100: technical score blended with Claude's confidence (when it says BUY).
 * Not a win probability.
 */
export function stockConviction(score: number, claude: { verdict: string; confidence: number } | null) {
  if (!claude) return Math.round(score * 0.9);
  if (claude.verdict !== "BUY") return 0;
  return Math.round(0.5 * score + 0.5 * Math.max(0, Math.min(100, claude.confidence)));
}

/** The 12-month horizon is allowed only at confidence ≥ 90; otherwise the plan stays at 3 months. */
export function allowedHorizon(requested: Horizon, conviction: number): Horizon {
  return requested === "12m" && conviction >= LONG_HOLD_MIN_CONFIDENCE ? "12m" : "3m";
}

/** P&L table for price moves over the hold. */
export function scenarios(entry: number, qty: number, moves = [-15, -10, -5, 0, 5, 10, 15, 20, 30]) {
  return moves.map((mv) => ({ movePct: mv, price: r2(entry * (1 + mv / 100)), pnl: Math.round(qty * entry * (mv / 100)) }));
}
