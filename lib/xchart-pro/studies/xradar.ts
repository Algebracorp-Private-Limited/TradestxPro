/**
 * XMarket Radar (Phase 4.1B package B.54) — an ORIGINAL TradestXPro methodology.
 *
 * It does not reproduce, and is not claimed to reproduce, any third-party scanner. Every instrument gets the same
 * feature vector, computed from its own completed bars (and end-of-day futures OI where it exists); instruments are then
 * ranked against each other per feature and each feature is ranked against the instrument's own history. There is no
 * blended "radar score": a composite weighting would be arbitrary, so the reader sorts by the feature they care about.
 * Nothing here is a forecast or a probability.
 *
 * Features at the last completed bar (window N = 20 unless stated), each using that bar and earlier bars only:
 *  - buying / selling pressure: Σ max(±CLV, 0)·volume / Σ volume, CLV = ((c − l) − (h − c)) / (h − l). Reported
 *    separately, not netted; a bar with h = l contributes nothing;
 *  - relative volume: B.23 `relativeVolume` (volume ÷ mean of the previous 20 bars; same time-of-day slot intraday);
 *  - OI expansion / contraction: last futures OI change and its z-score against the previous 50 changes (B.24
 *    `oiEvents`), with the conventional price/OI label. OI does not identify who traded;
 *  - trend strength: B.04 `trendStrength` (100·R² of log-close on time over 50 bars; direction only when |t| ≥ 2);
 *  - volatility regime: EWMA (λ = 0.94) volatility of log returns, ranked against the instrument's past 250 values;
 *  - abnormal activity: robust z of ln(1 + volume) against the median and MAD of the previous 50 bars;
 *  - liquidity strength and gamma concentration: not computed by the radar (one depth snapshot and one option chain per
 *    instrument would exceed broker rate limits); they are reported unavailable with that reason.
 * Historical percentile = the feature's rank among its own previous 250 values (B.24 `percentileRank`).
 * Cross-instrument rank = the feature's percentile among the instruments with a current bar; instruments whose last
 * bar is older than the universe's latest bar are excluded from ranking and listed as stale.
 * Conflicts: direction of net pressure (|buy − sell| ≥ 0.1), trend (|t| ≥ 2) and the 20-bar return are compared; when
 * they disagree the disagreeing features are listed. A price move with falling OI is listed as "not confirmed by OI".
 * Alerts: relative volume ≥ 2, |abnormal z| ≥ 3, volatility percentile ≥ 95, |OI change z| ≥ 2. Alerts are a list in the
 * radar; they are not sent anywhere.
 */
import type { OBar } from "../analytics/core.ts";
import { trendStrength } from "../analytics/trend.ts";
import { relativeVolume } from "../analytics/xvolume.ts";
import { oiEvents, percentileRank, priceOiDays } from "../analytics/xinterest.ts";

export const XRADAR_VERSION = "xradar-1";
export const RADAR_LIMITS = { maxSymbols: 25, minBars: 60, window: 20, abnormalLookback: 50, pctLookback: 250 } as const;

export type FeatureId = "buyPressure" | "sellPressure" | "relVolume" | "oiChangePct" | "oiZ" | "trendScore" | "trendT" | "volRegime" | "abnormalZ" | "return20";
export const FEATURES: { id: FeatureId; label: string; unit: string }[] = [
  { id: "buyPressure", label: "Buying pressure", unit: "share of volume" },
  { id: "sellPressure", label: "Selling pressure", unit: "share of volume" },
  { id: "relVolume", label: "Relative volume", unit: "× 20-bar mean" },
  { id: "oiChangePct", label: "OI change", unit: "%" },
  { id: "oiZ", label: "OI change z", unit: "z" },
  { id: "trendScore", label: "Trend strength", unit: "100·R²" },
  { id: "trendT", label: "Trend t-stat", unit: "t" },
  { id: "volRegime", label: "Volatility (EWMA, annualised)", unit: "%" },
  { id: "abnormalZ", label: "Abnormal volume z", unit: "robust z" },
  { id: "return20", label: "20-bar return", unit: "%" },
];

export type Direction = "up" | "down" | "none";
export type RadarAlert = { feature: FeatureId; text: string };
export type RadarRow = {
  symbol: string;
  name: string;
  status: "ok" | "unavailable";
  reason?: string;
  lastTime?: number;
  close?: number;
  values: Partial<Record<FeatureId, number>>;
  /** Percentile of the feature among the instrument's own previous values (0–100). */
  history: Partial<Record<FeatureId, number>>;
  /** Percentile of the feature among the ranked instruments (0–100). */
  rank: Partial<Record<FeatureId, number>>;
  oiLabel: string | null;
  trendDirection: Direction;
  directions: { pressure: Direction; trend: Direction; return20: Direction };
  conflicts: string[];
  alerts: RadarAlert[];
  unavailable: { feature: string; reason: string }[];
  stale: boolean;
};

const round = (x: number, d = 4) => (Number.isFinite(x) ? Math.round(x * 10 ** d) / 10 ** d : NaN);

/** Rolling buying and selling pressure (CLV × volume share) over `n` bars ending at each bar. */
export function pressureSeries(bars: readonly OBar[], n: number = RADAR_LIMITS.window): { buy: number[]; sell: number[] } {
  const buy = new Array<number>(bars.length).fill(NaN), sell = new Array<number>(bars.length).fill(NaN);
  for (let i = n - 1; i < bars.length; i++) {
    let b = 0, s = 0, v = 0;
    for (let j = i - n + 1; j <= i; j++) {
      const x = bars[j], vol = Math.max(0, x.v ?? 0), r = x.h - x.l;
      v += vol;
      if (!(r > 0)) continue;
      const clv = Math.max(-1, Math.min(1, ((x.c - x.l) - (x.h - x.c)) / r));
      if (clv > 0) b += clv * vol; else s += -clv * vol;
    }
    if (v > 0) { buy[i] = b / v; sell[i] = s / v; }
  }
  return { buy, sell };
}

/** EWMA volatility of log returns, annualised with `periods` bars per year (%). */
export function ewmaVol(bars: readonly OBar[], lambda = 0.94, periods = 252): number[] {
  const out = new Array<number>(bars.length).fill(NaN);
  let v = NaN;
  for (let i = 1; i < bars.length; i++) {
    if (!(bars[i].c > 0 && bars[i - 1].c > 0)) continue;
    const r = Math.log(bars[i].c / bars[i - 1].c);
    v = Number.isFinite(v) ? lambda * v + (1 - lambda) * r * r : r * r;
    if (i >= 20) out[i] = Math.sqrt(v * periods) * 100;
  }
  return out;
}

/** Robust z of ln(1 + volume) against the median and MAD of the previous `lookback` bars. */
export function abnormalSeries(bars: readonly OBar[], lookback: number = RADAR_LIMITS.abnormalLookback): number[] {
  const lv = bars.map((b) => Math.log1p(Math.max(0, b.v ?? 0)));
  const med = (a: number[]) => { const s = [...a].sort((x, y) => x - y), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
  return lv.map((x, i) => {
    if (i < lookback || !((bars[i].v ?? 0) > 0)) return NaN;
    const w = lv.slice(i - lookback, i), m = med(w), mad = med(w.map((y) => Math.abs(y - m))) * 1.4826;
    return mad > 0 ? (x - m) / mad : NaN;
  });
}

const dirOf = (x: number, thr: number): Direction => (x >= thr ? "up" : x <= -thr ? "down" : "none");

/** Feature vector of one instrument at its last bar. `oi` is futures OI aligned to the bars (NaN where missing). */
export function radarFeatures(symbol: string, name: string, bars: readonly OBar[], opts: { intraday: boolean; oi?: readonly number[] | null; periodsPerYear?: number }): RadarRow {
  const base: RadarRow = { symbol, name, status: "ok", values: {}, history: {}, rank: {}, oiLabel: null, trendDirection: "none", directions: { pressure: "none", trend: "none", return20: "none" }, conflicts: [], alerts: [], unavailable: [], stale: false };
  if (bars.length < RADAR_LIMITS.minBars) return { ...base, status: "unavailable", reason: `Needs at least ${RADAR_LIMITS.minBars} completed bars (has ${bars.length}).` };
  const n = bars.length, last = n - 1, v = base.values, h = base.history;
  base.lastTime = bars[last].t; base.close = bars[last].c;

  const hasVol = bars.some((b) => (b.v ?? 0) > 0);
  if (hasVol) {
    const p = pressureSeries(bars);
    v.buyPressure = round(p.buy[last]); v.sellPressure = round(p.sell[last]);
    h.buyPressure = percentileRank(p.buy, RADAR_LIMITS.pctLookback)[last]; h.sellPressure = percentileRank(p.sell, RADAR_LIMITS.pctLookback)[last];
    const rv = relativeVolume(bars.map((b) => ({ t: b.t, o: b.o, h: b.h, l: b.l, c: b.c, v: b.v ?? 0 })), opts.intraday).bar;
    v.relVolume = round(rv[last], 3); h.relVolume = percentileRank(rv, RADAR_LIMITS.pctLookback)[last];
    const az = abnormalSeries(bars);
    v.abnormalZ = round(az[last], 2); h.abnormalZ = percentileRank(az, RADAR_LIMITS.pctLookback)[last];
  } else {
    for (const f of ["Buying pressure", "Selling pressure", "Relative volume", "Abnormal volume"]) base.unavailable.push({ feature: f, reason: "No volume on these bars" });
  }

  const ts = trendStrength(bars, last);
  if (ts.status === "ok") {
    const st = ts.value.stats;
    v.trendScore = Number(st.score); v.trendT = Number(st.tStat);
    base.trendDirection = st.direction === "uptrend" ? "up" : st.direction === "downtrend" ? "down" : "none";
  } else base.unavailable.push({ feature: "Trend strength", reason: ts.reason });

  const ev = ewmaVol(bars, 0.94, opts.periodsPerYear ?? 252);
  v.volRegime = round(ev[last], 2); h.volRegime = percentileRank(ev, RADAR_LIMITS.pctLookback)[last];
  v.return20 = round(((bars[last].c / bars[last - 20].c) - 1) * 100, 2);

  const oi = opts.oi;
  if (oi && oi.length === n && Number.isFinite(oi[last]) && Number.isFinite(oi[last - 1]) && oi[last - 1] > 0) {
    v.oiChangePct = round(((oi[last] - oi[last - 1]) / oi[last - 1]) * 100, 2);
    const ev2 = oiEvents(bars, oi, 50, 0).find((e) => e.index === last);
    if (ev2) v.oiZ = ev2.z;
    base.oiLabel = priceOiDays(bars, oi).find((d) => d.index === last)?.conventional ?? null;
  } else base.unavailable.push({ feature: "OI expansion / contraction", reason: opts.intraday ? "OI is end-of-day: use a daily, weekly or monthly timeframe" : "No futures OI for this instrument on the last bar (NSE F&O underlyings only)" });
  base.unavailable.push({ feature: "Liquidity strength", reason: "Not fetched by the radar: one depth snapshot per instrument would exceed broker rate limits. Open the DOM on the chart." });
  base.unavailable.push({ feature: "Gamma concentration", reason: "Not fetched by the radar: one option chain per instrument would exceed rate limits. Open Gamma Exposure on the chart." });

  // Conflicts.
  const d = base.directions;
  if (v.buyPressure !== undefined && v.sellPressure !== undefined) d.pressure = dirOf(v.buyPressure - v.sellPressure, 0.1);
  d.trend = base.trendDirection;
  d.return20 = dirOf(v.return20 ?? 0, 0.0001);
  const named: [string, Direction][] = [["net pressure", d.pressure], ["trend", d.trend], ["20-bar return", d.return20]];
  const dirs = named.filter(([, x]) => x !== "none");
  if (dirs.some(([, x]) => x === "up") && dirs.some(([, x]) => x === "down")) {
    base.conflicts.push(`Disagree: ${dirs.map(([k, x]) => `${k} ${x}`).join(", ")}`);
  }
  if (v.oiChangePct !== undefined && v.oiChangePct < 0 && bars[last].c !== bars[last - 1].c) base.conflicts.push(`Last price move not confirmed by OI (OI fell ${Math.abs(v.oiChangePct)}%${base.oiLabel ? `: conventionally ${base.oiLabel}` : ""})`);

  // Alerts.
  if ((v.relVolume ?? 0) >= 2) base.alerts.push({ feature: "relVolume", text: `Relative volume ${v.relVolume}×` });
  if (Math.abs(v.abnormalZ ?? 0) >= 3) base.alerts.push({ feature: "abnormalZ", text: `Abnormal volume (robust z ${v.abnormalZ})` });
  if ((h.volRegime ?? 0) >= 95) base.alerts.push({ feature: "volRegime", text: `Volatility at the ${h.volRegime}th percentile of its own history` });
  if (Math.abs(v.oiZ ?? 0) >= 2) base.alerts.push({ feature: "oiZ", text: `Unusual OI change (z ${v.oiZ})` });
  for (const k of Object.keys(h) as FeatureId[]) if (!Number.isFinite(h[k]!)) delete h[k];
  for (const k of Object.keys(v) as FeatureId[]) if (!Number.isFinite(v[k]!)) delete v[k];
  return base;
}

/** Cross-instrument percentile per feature, over instruments with the universe's latest bar time. */
export function rankUniverse(rows: RadarRow[]): { rows: RadarRow[]; asOf: number | null; stale: string[] } {
  const ok = rows.filter((r) => r.status === "ok");
  const asOf = ok.length ? Math.max(...ok.map((r) => r.lastTime!)) : null;
  const live = ok.filter((r) => r.lastTime === asOf);
  for (const r of ok) r.stale = r.lastTime !== asOf;
  for (const f of FEATURES) {
    const vals = live.map((r) => r.values[f.id]).filter((x): x is number => x !== undefined);
    for (const r of live) {
      const x = r.values[f.id];
      if (x === undefined || vals.length < 2) continue;
      r.rank[f.id] = Math.round((vals.filter((y) => y <= x).length / vals.length) * 1000) / 10;
    }
  }
  return { rows, asOf, stale: ok.filter((r) => r.stale).map((r) => r.symbol) };
}

/** Parses a user symbol list: comma/space/newline separated, de-duplicated, capped. */
export function parseSymbols(text: string): { symbols: string[]; error?: string } {
  const all = text.split(/[\n,]+/).map((s) => s.trim().toUpperCase()).filter(Boolean);
  const symbols = [...new Set(all)];
  for (const s of symbols) if (!/^(NSE|NSEIDX|BSEIDX):[A-Z0-9 &._-]{1,40}$/.test(s)) return { symbols: [], error: `Unsupported symbol "${s}": use NSE:, NSEIDX: or BSEIDX: symbols.` };
  if (!symbols.length) return { symbols: [], error: "Add at least one symbol." };
  if (symbols.length > RADAR_LIMITS.maxSymbols) return { symbols: [], error: `At most ${RADAR_LIMITS.maxSymbols} symbols per scan.` };
  return { symbols };
}
