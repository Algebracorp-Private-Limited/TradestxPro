/**
 * Automatic dominant cycle (B.09). Causal: uses bars[0..asOf] only.
 *
 * Method:
 * - Take the log closes of the last `window` bars and remove a least-squares line.
 * - Taper with a Hann window and compute a normalised periodogram over whole-bar periods [minPeriod, window/3].
 * - Generate `surrogates` AR(1) "red noise" series fitted to the same residuals (lag-1 autocorrelation φ). Their
 *   mean spectrum is the red-noise reference at each period.
 * - The statistic is the largest ratio of observed power to that reference, over all periods. Its null
 *   distribution is the same maximum computed for each surrogate, so searching many periods at once is accounted
 *   for.
 * - A cycle is reported only when p ≤ alpha. Otherwise the tool returns *unavailable*: no cycle is drawn because a
 *   peak happens to be the largest.
 *
 * The surrogate generator is seeded from (asOf, window), so a result is reproducible and does not change when later
 * bars arrive. Significance is in-sample: it says the peak is unlikely under red noise, not that the cycle will
 * persist. Methodology: docs/project/XCHART_ELLIOTT_CYCLES_METHODOLOGY.md §4.
 */
import { ok, unavailable, type Result } from "../contracts/provenance.ts";
import { MODULE_COLORS } from "../tokens.ts";
import { checkAsOf, ev, overlay, type AutoResult, type OBar } from "./core.ts";

export type CycleOpts = { window?: number; minPeriod?: number; surrogates?: number; alpha?: number };
export type Spectrum = { periods: number[]; power: number[] };

/** Deterministic 32-bit PRNG (mulberry32). */
export function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function gauss(u: () => number) {
  const a = Math.max(u(), 1e-12), b = u();
  return Math.sqrt(-2 * Math.log(a)) * Math.cos(2 * Math.PI * b);
}

/** Residuals of a least-squares line fitted to y against t = 0..n−1. */
export function detrend(y: readonly number[]): number[] {
  const n = y.length, mt = (n - 1) / 2;
  let my = 0;
  for (const v of y) my += v;
  my /= n;
  let sxy = 0, sxx = 0;
  for (let t = 0; t < n; t++) { sxy += (t - mt) * (y[t] - my); sxx += (t - mt) ** 2; }
  const b = sxx > 0 ? sxy / sxx : 0;
  return y.map((v, t) => v - my - b * (t - mt));
}

type Tables = { periods: number[]; cos: Float64Array[]; sin: Float64Array[]; w: Float64Array };
function tables(n: number, minPeriod: number): Tables {
  const periods: number[] = [], cos: Float64Array[] = [], sin: Float64Array[] = [];
  const w = new Float64Array(n);
  for (let t = 0; t < n; t++) w[t] = 0.5 - 0.5 * Math.cos((2 * Math.PI * t) / (n - 1));
  for (let p = minPeriod; p <= Math.floor(n / 3); p++) {
    const c = new Float64Array(n), s = new Float64Array(n);
    for (let t = 0; t < n; t++) { c[t] = w[t] * Math.cos((2 * Math.PI * t) / p); s[t] = w[t] * Math.sin((2 * Math.PI * t) / p); }
    periods.push(p); cos.push(c); sin.push(s);
  }
  return { periods, cos, sin, w };
}
/** Normalised periodogram: |Σ w·r·e^{−iωt}|² / Σ (w·r)², per whole-bar period. */
function spectrum(r: readonly number[], T: Tables): number[] {
  let e = 0;
  for (let t = 0; t < r.length; t++) e += (T.w[t] * r[t]) ** 2;
  return T.periods.map((_, k) => {
    let a = 0, b = 0;
    const c = T.cos[k], s = T.sin[k];
    for (let t = 0; t < r.length; t++) { a += c[t] * r[t]; b += s[t] * r[t]; }
    return e > 0 ? (a * a + b * b) / e : 0;
  });
}
export function periodogram(y: readonly number[], minPeriod = 8): Spectrum {
  const T = tables(y.length, minPeriod);
  return { periods: T.periods, power: spectrum(detrend(y), T) };
}
/** Lag-1 autocorrelation, clamped to [−0.99, 0.999]. */
export function lag1(r: readonly number[]): number {
  let num = 0, den = 0;
  for (let t = 0; t < r.length; t++) { den += r[t] * r[t]; if (t) num += r[t] * r[t - 1]; }
  return den > 0 ? Math.min(0.999, Math.max(-0.99, num / den)) : 0;
}

export type DominantCycle = {
  period: number; power: number;
  /** Power at the peak divided by the mean red-noise power at that period. */
  ratio: number; pValue: number; surrogates: number; phi: number;
  /** Amplitude of the fitted sinusoid in log-price units (≈ fraction of price). */
  amplitude: number;
  /** Bar indices (chart) of the two most recent fitted troughs at or before asOf. */
  troughs: [number, number] | null;
  window: [number, number];
};

/** Detection without the drawing layer (exported for tests and engines). */
export function dominantCycle(bars: readonly OBar[], asOf: number, o: CycleOpts = {}): DominantCycle | null {
  const win = Math.min(asOf + 1, o.window ?? 512), minP = o.minPeriod ?? 8, M = o.surrogates ?? 199;
  if (win < 96 || Math.floor(win / 3) < minP) return null;
  const start = asOf - win + 1;
  const y: number[] = [];
  for (let i = start; i <= asOf; i++) {
    const c = bars[i].c;
    if (!(c > 0)) return null;
    y.push(Math.log(c));
  }
  const T = tables(win, minP), r = detrend(y), pw = spectrum(r, T), phi = lag1(r);
  // Red-noise reference: spectra of seeded AR(1) surrogates (unit innovations; the normalised spectrum is scale-free).
  const u = mulberry32((asOf * 2654435761) ^ (win * 40503) ^ 0x9e3779b9);
  const sur: number[][] = [], x = new Array<number>(win);
  // Each surrogate draws its own φ from the estimate's approximate sampling distribution N(φ̂, (1 − φ̂²)/n), so the
  // null includes the uncertainty of φ̂ (with a fixed φ̂ the maximum over periods is anti-conservative).
  const se = Math.sqrt(Math.max(1e-6, 1 - phi * phi) / win);
  for (let m = 0; m < M; m++) {
    const f = Math.min(0.999, Math.max(-0.99, phi + se * gauss(u)));
    x[0] = gauss(u) / Math.sqrt(Math.max(1e-6, 1 - f * f));
    for (let t = 1; t < win; t++) x[t] = f * x[t - 1] + gauss(u);
    sur.push(spectrum(detrend(x), T));
  }
  const sum = T.periods.map((_, j) => sur.reduce((s, sp) => s + sp[j], 0));
  // Statistic: the largest ratio of power to the red-noise mean over all periods. Each surrogate's own maximum ratio
  // (against the mean of the other surrogates, so it is not compared with itself) gives the null distribution:
  // a global test across periods.
  const ratioMax = (sp: readonly number[], self: boolean) => sp.reduce((best, v, j) => Math.max(best, v / Math.max(1e-300, (sum[j] - (self ? v : 0)) / (self ? M - 1 : M))), 0);
  let k = 0;
  for (let j = 1; j < pw.length; j++) if (pw[j] / sum[j] > pw[k] / sum[k]) k = j;
  const obs = ratioMax(pw, false);
  let exceed = 0;
  for (const sp of sur) if (ratioMax(sp, true) >= obs) exceed++;
  const P = T.periods[k], om = (2 * Math.PI) / P;
  // Least-squares sinusoid at the peak period: r ≈ A cos ωt + B sin ωt.
  let cc = 0, ss = 0, cs = 0, rc = 0, rs = 0;
  for (let t = 0; t < win; t++) {
    const c = Math.cos(om * t), s = Math.sin(om * t);
    cc += c * c; ss += s * s; cs += c * s; rc += r[t] * c; rs += r[t] * s;
  }
  const det = cc * ss - cs * cs, A = det ? (rc * ss - rs * cs) / det : 0, B = det ? (rs * cc - rc * cs) / det : 0;
  const theta = Math.atan2(B, A);
  // Troughs where ωt − θ = π (mod 2π).
  const t0 = (theta + Math.PI) / om;
  const kLast = Math.floor((win - 1 - t0) / P), tLast = Math.round(t0 + kLast * P);
  const last = start + Math.min(win - 1, tLast), prev = last - P;
  return {
    period: P, power: pw[k], ratio: obs, pValue: (1 + exceed) / (M + 1), surrogates: M, phi, amplitude: Math.hypot(A, B),
    troughs: prev >= 0 && last <= asOf ? [prev, last] : null, window: [start, asOf],
  };
}

const r4 = (x: number) => +x.toFixed(4);

/** Automatic dominant cycle tool: cyclic lines at the fitted trough spacing, only when significant vs red noise. */
export function autoDominantCycle(bars: readonly OBar[], asOf: number, o: CycleOpts = {}): Result<AutoResult> {
  checkAsOf(bars, asOf);
  const alpha = o.alpha ?? 0.05;
  const c = dominantCycle(bars, asOf, o);
  if (!c) return unavailable(["history"], "none", `Need at least 96 completed bars with positive closes (window ${o.window ?? 512})`);
  if (c.pValue > alpha) return unavailable(["pattern"], "none", `No cycle is significant against AR(1) red noise: strongest period ${c.period} bars, p = ${c.pValue.toFixed(3)} (> ${alpha})`);
  if (!c.troughs) return unavailable(["pattern"], "none", "The fitted cycle has no complete period inside the window");
  const [a, b] = c.troughs;
  const text = `Dominant cycle ${c.period} bars (p = ${c.pValue.toFixed(3)} vs AR(1) red noise, in-sample)`;
  const drawings = [{ type: "cyclic-lines", points: [{ time: bars[a].t, price: bars[a].c }, { time: bars[b].t, price: bars[b].c }], style: { color: MODULE_COLORS.XDraw, lineStyle: "dashed" as const }, text }];
  return ok({
    drawings,
    overlay: overlay({
      id: `dominant-cycle-${bars[asOf].t}`, module: "XDraw", bars, asOf, formation: c.window[0], confirmation: asOf, drawings,
      methodology: `Hann-tapered periodogram of detrended log closes over the last ${c.window[1] - c.window[0] + 1} bars, periods ${o.minPeriod ?? 8}…window/3. The largest ratio of power to the mean spectrum of ${c.surrogates} seeded AR(1) surrogates is tested against the same maximum ratio for each surrogate (φ = ${c.phi.toFixed(3)}). Lines mark the fitted troughs. Significance is in-sample and does not imply the cycle persists.`,
      evidence: [
        { label: "Period (bars)", value: c.period },
        { label: "p-value vs red noise", value: r4(c.pValue) },
        { label: "Peak share of variance", value: r4(c.power) },
        { label: "Power ÷ red-noise mean", value: r4(c.ratio) },
        { label: "Fitted amplitude (log price)", value: r4(c.amplitude) },
        { label: "AR(1) φ of residuals", value: r4(c.phi) },
      ],
      invalidation: { rule: "re-estimated on each completed bar; superseded when the strongest period changes or p exceeds alpha" },
      lifecycle: [ev(bars, "CONFIRMED", asOf, `p = ${c.pValue.toFixed(3)} ≤ ${alpha}`)],
    }),
    stats: { period: c.period, pValue: r4(c.pValue), amplitude: r4(c.amplitude) },
  });
}
