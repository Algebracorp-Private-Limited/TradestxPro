/**
 * XForecast (XA.06b): an empirical range forecast with its measured out-of-sample coverage.
 *
 * Reuses the volatility-cone engine (lib/xchart-pro/analytics/forecast.ts: empiricalCone, coneCoverage). The range
 * at each horizon is the set of quantiles of this instrument's own past h-bar log returns over the lookback, applied
 * to the last completed close. It is not directional. Its quality is measured, not asserted: at every past origin the
 * cone is rebuilt from the bars available then and checked against the close h bars later. A band whose measured
 * coverage falls short of its nominal level is reported as too narrow. The error of the range midpoint is compared
 * with the no-change (random walk) forecast on the same origins.
 */
import { empiricalCone, MIN_RETURNS, quantileSorted, wilson } from "../../xchart-pro/analytics/forecast.ts";
import { FINANCIAL_COLORS } from "../../xchart-pro/tokens.ts";
import { ci, day, empty, meta, num, pct, type ModuleInput, type ModuleOutput, type Observation } from "./envelope.ts";

export const XFORECAST_VERSION = "xforecast-1";
export const XF_DEFAULTS = { horizon: 20, lookback: 500 };
export type XFParams = typeof XF_DEFAULTS;
export const XF_MIN_BARS = MIN_RETURNS + 1;
const LEVELS = [0.5, 0.8, 0.95] as const;
/** Past origins evaluated (each rebuilds the cone from its own past). */
const ORIGINS = 250;
/** Fewer evaluated origins than this and the coverage is not reported as validated. */
export const XF_MIN_ORIGINS = 30;

const LIMITATIONS = [
  "A range of past moves applied to the last close; it says nothing about direction.",
  "Coverage intervals are optimistic: outcomes of neighbouring origins overlap, so the independent sample is smaller (shown).",
  "Regime changes (new volatility levels, events, expiries) are not anticipated; the range follows them with a lag.",
  "ARIMA, ETS and GARCH models run in the quant service from XChart PRO, not in this engine.",
];

/**
 * The cone's bands at horizon h only, at bar `a`: the same numbers as empiricalCone(...).bands[k].lo/hi[h − 1]
 * (same returns, same type-7 quantiles, same null and NaN rules), without computing the other horizons.
 */
export function bandsAt(closes: readonly number[], a: number, h: number, lookback: number, levels: readonly number[]): [number, number][] | null {
  const start = Math.max(0, a - lookback);
  let ones = 0;
  for (let t = start + 1; t <= a; t++) if (closes[t] > 0 && closes[t - 1] > 0) ones++;
  if (ones < MIN_RETURNS) return null;
  const r: number[] = [];
  for (let t = start + h; t <= a; t++) { const x = closes[t], y = closes[t - h]; if (x > 0 && y > 0) r.push(Math.log(x / y)); }
  r.sort((p, q) => p - q);
  return levels.map((lv) => (r.length >= 10 ? [quantileSorted(r, (1 - lv) / 2), quantileSorted(r, (1 + lv) / 2)] : [NaN, NaN]));
}

/**
 * Out-of-sample evaluation at horizon h over past origins t (t + h ≤ asOf), each band rebuilt from closes[0..t]:
 * coverage per level (identical to coneCoverage), the midpoint error against no-change, and the misses of the 80% band.
 */
export function evaluate(closes: readonly number[], asOf: number, h: number, lookback: number, levels: readonly number[] = LEVELS, origins = ORIGINS) {
  const hits = levels.map(() => 0), k80 = levels.indexOf(0.8);
  let n = 0, model = 0, naive = 0;
  const misses: { t: number; lo: number; hi: number; r: number }[] = [];
  for (let t = Math.max(0, asOf - h - origins + 1); t + h <= asOf; t++) {
    const b = bandsAt(closes, t, h, lookback, levels);
    if (!b || !(closes[t] > 0 && closes[t + h] > 0)) continue;
    if (!b.every(([lo]) => Number.isFinite(lo))) continue;
    const r = Math.log(closes[t + h] / closes[t]);
    n++;
    b.forEach(([lo, hi], k) => { if (r >= lo && r <= hi) hits[k]++; });
    const mid = (b[0][0] + b[0][1]) / 2;
    model += Math.abs(r - mid); naive += Math.abs(r);
    if (k80 >= 0 && (r < b[k80][0] || r > b[k80][1])) misses.push({ t, lo: b[k80][0], hi: b[k80][1], r });
  }
  return {
    coverage: levels.map((level, k) => ({ level, hits: hits[k], n, rate: n ? hits[k] / n : NaN, ci: wilson(hits[k], n) })),
    independentWindows: Math.floor(n / h), error: { n, model: n ? model / n : NaN, naive: n ? naive / n : NaN }, misses,
  };
}

export function runXForecast(input: ModuleInput, params: Partial<XFParams> = {}): ModuleOutput {
  const o = { ...XF_DEFAULTS, ...params };
  const h = Math.round(o.horizon), L = Math.round(o.lookback);
  const bars = input.bars, n = bars.length;
  const method = `Empirical quantiles (50%, 80%, 95%) of overlapping 1…${h}-bar log returns over the last ${L} completed bars, applied to the last close. Coverage is measured out of sample at up to ${ORIGINS} past origins, each rebuilding the range from the bars available then; Wilson 95% intervals.`;
  if (n < XF_MIN_BARS) return empty(meta(input, "XForecast", XFORECAST_VERSION, method, o, "insufficient", LIMITATIONS), "insufficient", `${n} completed bars; XForecast needs at least ${XF_MIN_BARS}.`);
  const closes = bars.map((b) => b.c), asOf = n - 1;
  const cone = empiricalCone(closes, asOf, h, L, LEVELS);
  if (!cone) return empty(meta(input, "XForecast", XFORECAST_VERSION, method, o, "unavailable", [...LIMITATIONS, "A close in the lookback is not positive."]), "unavailable", "The range needs positive closes throughout the lookback.");
  const cov = evaluate(closes, asOf, h, L);
  const evaluated = cov.coverage[0].n;
  const validation = evaluated >= XF_MIN_ORIGINS ? "validated" : "insufficient";
  const m = meta(input, "XForecast", XFORECAST_VERSION, method, o, validation, LIMITATIONS);
  const last = closes[asOf], px = (x: number) => last * Math.exp(x);
  const band = (lv: number, k: number) => { const b = cone.bands.find((x) => x.level === lv)!; return [px(b.lo[k]), px(b.hi[k])] as const; };
  const [lo80, hi80] = band(0.8, h - 1);
  const c80 = cov.coverage.find((c) => c.level === 0.8)!;
  const err = cov.error;
  const short = cov.coverage.filter((c) => c.n >= XF_MIN_ORIGINS && c.ci[1] < c.level);
  const headline = validation === "validated"
    ? `Next ${h} bars: past moves put the 80% range at ${num(lo80)}–${num(hi80)}; it held ${pct(c80.rate)} of the time at ${evaluated} past origins${short.length ? `, so the ${short.map((c) => pct(c.level)).join(" and ")} band${short.length > 1 ? "s are" : " is"} too narrow here` : ""}.`
    : `Next ${h} bars: the 80% range of past moves is ${num(lo80)}–${num(hi80)}; only ${evaluated} past origins could be checked (${XF_MIN_ORIGINS} needed), so its coverage is not established.`;
  const metrics = [
    { label: `80% range (${h} bars)`, value: `${num(lo80)}–${num(hi80)}` },
    { label: "80% coverage", value: `${pct(c80.rate)} [${ci(c80.ci)}]`, note: `${c80.n} origins, ${cov.independentWindows} non-overlapping` },
    { label: "Midpoint vs no-change error", value: err.n ? `${pct(err.model, 2)} vs ${pct(err.naive, 2)}` : "—", note: "mean absolute log-return error; lower is better" },
    { label: "Last close", value: num(last), note: day(bars[asOf].t) },
  ];
  const steps = [...new Set([1, 5, 10, h].filter((k) => k <= h))];
  const tables = [
    { title: "Range by horizon (price)", head: ["Bars ahead", "50%", "80%", "95%"], rows: steps.map((k) => [String(k), ...LEVELS.map((lv) => { const [a, b] = band(lv, k - 1); return `${num(a)}–${num(b)}`; })]), note: "Quantiles of this instrument's own past moves, not a directional view." },
    { title: `Measured coverage at ${h} bars (out of sample)`, head: ["Band", "Held", "Wilson 95%", "Origins", "Verdict"],
      rows: cov.coverage.map((c) => [pct(c.level), pct(c.rate), ci(c.ci), String(c.n), c.n < XF_MIN_ORIGINS ? "too few origins" : c.ci[1] < c.level ? "too narrow" : c.ci[0] > c.level ? "too wide" : "consistent"]) },
  ];
  // Origins whose realised close fell outside the 80% range; each is known only once its outcome bar has closed.
  const observations: Observation[] = cov.misses.slice(-12).map((x) => ({ t: bars[x.t + h].t, state: x.r < x.lo ? "below range" : "above range",
    text: `The 80% range set on ${day(bars[x.t].t)} (${num(closes[x.t] * Math.exp(x.lo))}–${num(closes[x.t] * Math.exp(x.hi))}) was missed: close ${num(closes[x.t + h])}.` }));
  const drawings = [{ type: "volatility-cone", points: [{ time: bars[asOf].t, price: last }], style: { color: FINANCIAL_COLORS.neutral, period: h, levels: [...LEVELS] }, text: `XForecast ${h}-bar range · 80% held ${pct(c80.rate)} out of sample` }];
  return { meta: m, status: "ok", headline, metrics, tables, observations, drawings };
}
