/**
 * XQuant (XA.06b): descriptive and test statistics of the instrument's own completed returns.
 *
 * Pure: log returns of completed bars only. Reports the return distribution (annualised volatility, skewness, excess
 * kurtosis with a Jarque–Bera test), serial dependence (lag-1 autocorrelation with its ±1.96/√n band, Ljung–Box over
 * 10 lags), the Lo–MacKinlay variance ratio at 5 bars (heteroskedasticity-robust z), the current z-score of the close
 * against its 50-bar mean, and the maximum drawdown in the window. Chi-square p-values use the Wilson–Hilferty
 * approximation; the normal CDF uses the Abramowitz–Stegun erf. Nothing is simulated: every figure is from real bars.
 * Model-based analysis (ARIMA, GARCH, stationarity and cointegration tests, regimes) runs in the quant service.
 */
import { FINANCIAL_COLORS } from "../../xchart-pro/tokens.ts";
import { day, empty, meta, num, pct, type ModuleInput, type ModuleOutput } from "./envelope.ts";

export const XQUANT_VERSION = "xquant-1";
export const XQ_DEFAULTS = { window: 500, zLength: 50 };
export type XQParams = typeof XQ_DEFAULTS;
export const XQ_MIN_BARS = 60;

const LIMITATIONS = [
  "Statistics describe this window of past returns; they change over time.",
  "p-values use standard large-sample approximations; overlapping tests on the same data are not corrected for multiplicity.",
  "ARIMA, GARCH, stationarity, cointegration and regime models run in the quant service from XChart PRO, not in this engine.",
];

export function normCdf(z: number): number {
  const x = Math.abs(z) / Math.SQRT2, t = 1 / (1 + 0.3275911 * x);
  const erf = 1 - (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-x * x);
  return z >= 0 ? 0.5 * (1 + erf) : 0.5 * (1 - erf);
}
/** Upper-tail p-value of a chi-square statistic (Wilson–Hilferty). */
export function chi2p(x: number, k: number): number {
  if (!(x > 0)) return 1;
  const a = 2 / (9 * k), z = (Math.cbrt(x / k) - (1 - a)) / Math.sqrt(a);
  return 1 - normCdf(z);
}
export function barsPerYear(tf: string): number {
  if (tf === "1D") return 252;
  if (tf === "1W") return 52;
  if (tf === "1M") return 12;
  const m = /^(\d+)(m|h)?$/.exec(tf);
  if (!m) return 252;
  const mins = Number(m[1]) * (m[2] === "h" ? 60 : 1);
  return Math.round((375 / mins) * 252);
}

export function returnStats(r: readonly number[]) {
  const n = r.length, mean = r.reduce((a, x) => a + x, 0) / n;
  let m2 = 0, m3 = 0, m4 = 0;
  for (const x of r) { const d = x - mean; m2 += d * d; m3 += d * d * d; m4 += d * d * d * d; }
  m2 /= n; m3 /= n; m4 /= n;
  const sd = Math.sqrt(m2), skew = m2 > 0 ? m3 / m2 ** 1.5 : 0, kurt = m2 > 0 ? m4 / (m2 * m2) - 3 : 0;
  const jb = (n / 6) * (skew * skew + (kurt * kurt) / 4);
  const ac = (k: number) => { let s = 0; for (let i = k; i < n; i++) s += (r[i] - mean) * (r[i - k] - mean); return m2 > 0 ? s / n / m2 : 0; };
  const lags = Math.min(10, Math.floor(n / 5));
  let q = 0;
  for (let k = 1; k <= lags; k++) q += (ac(k) ** 2) / (n - k);
  q *= n * (n + 2);
  // Lo–MacKinlay variance ratio at q = 5 with the heteroskedasticity-robust variance.
  const Q = 5;
  let vr = NaN, vrZ = NaN;
  if (n > 4 * Q && m2 > 0) {
    let sq = 0;
    for (let i = Q - 1; i < n; i++) { let s = 0; for (let j = 0; j < Q; j++) s += r[i - j] - mean; sq += s * s; }
    vr = sq / (n - Q + 1) / Q / m2;
    let theta = 0;
    const den = r.reduce((a, x) => a + (x - mean) ** 2, 0) ** 2;
    for (let j = 1; j < Q; j++) {
      let num = 0;
      for (let i = j; i < n; i++) num += (r[i] - mean) ** 2 * (r[i - j] - mean) ** 2;
      theta += ((2 * (Q - j)) / Q) ** 2 * (n * num / den);
    }
    vrZ = theta > 0 ? (vr - 1) / Math.sqrt(theta / n) : NaN;
  }
  return { n, mean, sd, skew, kurt, jb, jbP: chi2p(jb, 2), ac1: ac(1), acBand: 1.96 / Math.sqrt(n), lb: q, lbLags: lags, lbP: chi2p(q, lags), vr, vrZ, vrP: Number.isFinite(vrZ) ? 2 * (1 - normCdf(Math.abs(vrZ))) : NaN };
}

export function runXQuant(input: ModuleInput, params: Partial<XQParams> = {}): ModuleOutput {
  const o = { ...XQ_DEFAULTS, ...params };
  const W = Math.round(o.window), Z = Math.round(o.zLength);
  const bars = input.bars, n = bars.length;
  const method = `Log returns of the last ${W} completed bars: annualised volatility, skewness and excess kurtosis (Jarque–Bera), lag-1 autocorrelation (±1.96/√n), Ljung–Box over up to 10 lags, Lo–MacKinlay variance ratio at 5 bars (robust z), z-score of the close against its ${Z}-bar mean, and the maximum drawdown in the window.`;
  if (n < XQ_MIN_BARS) return empty(meta(input, "XQuant", XQUANT_VERSION, method, o, "insufficient", LIMITATIONS), "insufficient", `${n} completed bars; XQuant needs at least ${XQ_MIN_BARS}.`);
  const win = bars.slice(-Math.min(n, W + 1));
  if (win.some((b) => !(b.c > 0))) return empty(meta(input, "XQuant", XQUANT_VERSION, method, o, "unavailable", [...LIMITATIONS, "A close in the window is not positive."]), "unavailable", "Return statistics need positive closes throughout the window.");
  const r = win.slice(1).map((b, i) => Math.log(b.c / win[i].c));
  const s = returnStats(r), ann = barsPerYear(input.timeframe);
  const m = meta(input, "XQuant", XQUANT_VERSION, method, o, "historical-only", LIMITATIONS);
  const zWin = bars.slice(-Math.min(n, Z)).map((b) => b.c), zMean = zWin.reduce((a, x) => a + x, 0) / zWin.length;
  const zSd = Math.sqrt(zWin.reduce((a, x) => a + (x - zMean) ** 2, 0) / zWin.length), z = zSd > 0 ? (bars[n - 1].c - zMean) / zSd : 0;
  let peak = win[0].c, dd = 0, ddAt = 0;
  win.forEach((b, i) => { peak = Math.max(peak, b.c); const d = 1 - b.c / peak; if (d > dd) { dd = d; ddAt = i; } });
  const serial = Math.abs(s.ac1) > s.acBand || s.lbP < 0.05;
  const vrText = !Number.isFinite(s.vr) ? "" : s.vrP < 0.05 ? (s.vr > 1 ? "trending (variance ratio above 1)" : "mean-reverting (variance ratio below 1)") : "consistent with a random walk at 5 bars";
  const headline = `Over ${s.n} returns: volatility ${pct(s.sd * Math.sqrt(ann), 1)} a year, ${s.jbP >= 0.05 ? "returns close to normal" : s.kurt > 0.5 ? `fat tails (excess kurtosis ${num(s.kurt, 1)})` : `returns not normal (skewness ${num(s.skew, 2)}, excess kurtosis ${num(s.kurt, 1)})`}, ${serial ? "some serial dependence" : "no significant serial dependence"}${vrText ? `, ${vrText}` : ""}; the close is ${num(z, 2)} standard deviations from its ${Z}-bar mean.`;
  const pv = (p: number) => (Number.isFinite(p) ? (p < 0.001 ? "< 0.001" : p.toFixed(3)) : "—");
  const metrics = [
    { label: "Annualised volatility", value: pct(s.sd * Math.sqrt(ann), 1), note: `${ann} bars a year` },
    { label: `Z-score (${Z} bars)`, value: num(z, 2) },
    { label: "Variance ratio (5)", value: Number.isFinite(s.vr) ? num(s.vr, 2) : "—", note: `p ${pv(s.vrP)}` },
    { label: "Max drawdown in window", value: pct(dd, 1), note: day(win[ddAt].t) },
  ];
  const tables = [{
    title: "Return statistics", head: ["Statistic", "Value", "Test / band", "Reading"],
    rows: [
      ["Mean return per bar", pct(s.mean, 3), "—", "—"],
      ["Volatility per bar", pct(s.sd, 2), "—", "—"],
      ["Skewness", num(s.skew, 2), `Jarque–Bera ${num(s.jb, 1)}, p ${pv(s.jbP)}`, s.jbP < 0.05 ? "not normal" : "consistent with normal"],
      ["Excess kurtosis", num(s.kurt, 2), "(same test)", s.kurt > 0.5 ? "fat tails" : s.kurt < -0.5 ? "thin tails" : "—"],
      ["Lag-1 autocorrelation", num(s.ac1, 3), `±${num(s.acBand, 3)}`, Math.abs(s.ac1) > s.acBand ? "outside the band" : "inside the band"],
      [`Ljung–Box (${s.lbLags} lags)`, num(s.lb, 1), `p ${pv(s.lbP)}`, s.lbP < 0.05 ? "serial dependence" : "no significant dependence"],
      ["Variance ratio (5 bars)", Number.isFinite(s.vr) ? num(s.vr, 3) : "—", `robust z ${num(s.vrZ, 2)}, p ${pv(s.vrP)}`, vrText || "—"],
    ],
    note: "Real completed bars only; nothing is simulated. Several tests on the same data: read them together, not as independent proofs.",
  }];
  const drawings = [{ type: "text", points: [{ time: win[ddAt].t, price: win[ddAt].c }], style: { color: FINANCIAL_COLORS.neutral }, text: `max drawdown ${pct(dd, 1)} in window` }];
  return { meta: m, status: "ok", headline, metrics, tables, observations: [], drawings };
}
