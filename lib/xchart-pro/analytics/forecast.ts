/**
 * XForecast (B.10): an empirical volatility cone, with its coverage measured out of sample.
 *
 * Cone at bar a:
 * - For each horizon h = 1..H, take the empirical quantiles of the overlapping h-bar log returns over the
 *   `lookback` bars ending at a. Only bars[0..a] are used.
 * - Each band with central coverage c spans the (1 − c)/2 and (1 + c)/2 quantiles, applied to the close at a.
 * - The cone describes the spread of past moves. It is not a directional forecast, and it does not adjust for the
 *   current volatility regime.
 *
 * Validation (`coneCoverage`):
 * - Rebuild the cone at past origins using only data available at each origin.
 * - Record whether the realised h-bar return fell inside each band.
 * - Report the hit rate with a Wilson 95% interval. Overlapping windows make neighbouring outcomes dependent, so the
 *   interval is optimistic. The number of non-overlapping windows is also reported.
 *
 * Methodology: docs/project/XCHART_FORECAST_METHODOLOGY.md.
 */
import { ok, unavailable, type Result } from "../contracts/provenance.ts";
import { MODULE_COLORS } from "../tokens.ts";
import { checkAsOf, ev, overlay, type AutoResult, type OBar } from "./core.ts";

export const DEFAULT_CONE_LEVELS = [0.5, 0.8, 0.95] as const;
export const DEFAULT_HORIZON = 20;
export const DEFAULT_LOOKBACK = 500;
export const MIN_RETURNS = 60;

/** Type-7 (linear interpolation) quantile of a sorted array. */
export function quantileSorted(s: readonly number[], q: number): number {
  if (!s.length) return NaN;
  const h = (s.length - 1) * q, lo = Math.floor(h), hi = Math.ceil(h);
  return s[lo] + (h - lo) * (s[hi] - s[lo]);
}

export type ConeBand = { level: number; lo: number[]; hi: number[] };
export type Cone = { horizon: number; lookback: number; samples: number[]; bands: ConeBand[] };

/**
 * Empirical cone in log-return units at bar `a` of `closes`. bands[k].lo[h−1] and bands[k].hi[h−1] are the
 * quantiles at horizon h. Returns null when horizon h = 1 has fewer than MIN_RETURNS returns.
 */
export function empiricalCone(closes: readonly number[], a: number, horizon = DEFAULT_HORIZON, lookback = DEFAULT_LOOKBACK, levels: readonly number[] = DEFAULT_CONE_LEVELS): Cone | null {
  const start = Math.max(0, a - lookback);
  const lv = levels.filter((c) => c > 0 && c < 1);
  const bands: ConeBand[] = lv.map((level) => ({ level, lo: [], hi: [] }));
  const samples: number[] = [];
  for (let h = 1; h <= horizon; h++) {
    const r: number[] = [];
    for (let t = start + h; t <= a; t++) {
      const x = closes[t], y = closes[t - h];
      if (x > 0 && y > 0) r.push(Math.log(x / y));
    }
    if (h === 1 && r.length < MIN_RETURNS) return null;
    r.sort((p, q) => p - q);
    samples.push(r.length);
    for (const b of bands) {
      // Too few h-bar returns: the band stops at the previous horizon (NaN is not drawn).
      b.lo.push(r.length >= 10 ? quantileSorted(r, (1 - b.level) / 2) : NaN);
      b.hi.push(r.length >= 10 ? quantileSorted(r, (1 + b.level) / 2) : NaN);
    }
  }
  return { horizon, lookback: a - start, samples, bands };
}

/** Wilson score interval for k successes in n trials (z = 1.96). */
export function wilson(k: number, n: number, z = 1.96): [number, number] {
  if (n <= 0) return [0, 1];
  const p = k / n, d = 1 + (z * z) / n, c = p + (z * z) / (2 * n), m = z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n));
  return [Math.max(0, (c - m) / d), Math.min(1, (c + m) / d)];
}

export type Coverage = { level: number; hits: number; n: number; rate: number; ci: [number, number] };
/**
 * Out-of-sample coverage of the cone at horizon `h`.
 * - Origins t run over the last `origins` bars for which t + h ≤ asOf.
 * - The cone at t uses closes[0..t] only. The realised return is closes[t + h] / closes[t].
 */
export function coneCoverage(closes: readonly number[], asOf: number, h = DEFAULT_HORIZON, lookback = DEFAULT_LOOKBACK, levels: readonly number[] = DEFAULT_CONE_LEVELS, origins = 250): { coverage: Coverage[]; independentWindows: number } {
  const lv = levels.filter((c) => c > 0 && c < 1), hits = lv.map(() => 0);
  let n = 0;
  for (let t = Math.max(0, asOf - h - origins + 1); t + h <= asOf; t++) {
    const cone = empiricalCone(closes, t, h, lookback, lv);
    if (!cone || !(closes[t] > 0 && closes[t + h] > 0)) continue;
    const r = Math.log(closes[t + h] / closes[t]);
    if (!cone.bands.every((b) => Number.isFinite(b.lo[h - 1]))) continue;
    n++;
    cone.bands.forEach((b, k) => { if (r >= b.lo[h - 1] && r <= b.hi[h - 1]) hits[k]++; });
  }
  return { coverage: lv.map((level, k) => ({ level, hits: hits[k], n, rate: n ? hits[k] / n : NaN, ci: wilson(hits[k], n) })), independentWindows: Math.floor(n / h) };
}

const r4 = (x: number) => +x.toFixed(4);
const pc = (x: number) => `${(x * 100).toFixed(1)}%`;

/**
 * Automatic XForecast volatility cone.
 * - Places a cone drawing at asOf: one anchor, at the last completed bar. The drawing extends forward in time
 *   from it, but no anchor lies after asOf.
 * - Reports the measured out-of-sample coverage of each band.
 */
export function autoVolatilityCone(bars: readonly OBar[], asOf: number, o: { horizon?: number; lookback?: number; levels?: readonly number[]; origins?: number } = {}): Result<AutoResult> {
  checkAsOf(bars, asOf);
  const h = o.horizon ?? DEFAULT_HORIZON, L = o.lookback ?? DEFAULT_LOOKBACK, levels = o.levels ?? DEFAULT_CONE_LEVELS;
  const closes = bars.slice(0, asOf + 1).map((b) => b.c);
  const cone = empiricalCone(closes, asOf, h, L, levels);
  if (!cone) return unavailable(["history"], "none", `Need at least ${MIN_RETURNS + 1} completed bars with positive closes`);
  const cov = coneCoverage(closes, asOf, h, L, levels, o.origins ?? 250);
  if (cov.coverage[0].n < 30) return unavailable(["history"], "none", `Need at least 30 past origins with a completed ${h}-bar outcome to measure coverage (have ${cov.coverage[0].n})`);
  const covText = cov.coverage.map((c) => `${pc(c.level)} band: ${pc(c.rate)} [${pc(c.ci[0])}–${pc(c.ci[1])}]`).join("; ");
  const drawings = [{ type: "volatility-cone", points: [{ time: bars[asOf].t, price: bars[asOf].c }], style: { color: MODULE_COLORS.XForecast, period: h, levels: [...levels] }, text: `Empirical ${h}-bar cone · out-of-sample coverage ${covText}` }];
  return ok({
    drawings,
    overlay: overlay({
      id: `xforecast-cone-${bars[asOf].t}`, module: "XForecast", bars, asOf, formation: Math.max(0, asOf - cone.lookback), confirmation: asOf, drawings,
      methodology: `Empirical quantiles of overlapping 1…${h}-bar log returns over the last ${cone.lookback} bars, applied to the close at the last completed bar. This is a range of past moves, not a directional forecast. Coverage was measured at ${cov.coverage[0].n} past origins, rebuilding the cone each time from data available then. The Wilson 95% intervals are optimistic because outcomes overlap (${cov.independentWindows} non-overlapping windows).`,
      evidence: [
        { label: "Horizon (bars)", value: h },
        { label: "Returns at horizon 1", value: cone.samples[0] },
        ...cov.coverage.flatMap((c) => [
          { label: `Nominal ${pc(c.level)} band: measured coverage`, value: r4(c.rate) },
          { label: `Nominal ${pc(c.level)} band: Wilson 95% low`, value: r4(c.ci[0]) },
          { label: `Nominal ${pc(c.level)} band: Wilson 95% high`, value: r4(c.ci[1]) },
        ]),
        { label: "Origins evaluated", value: cov.coverage[0].n },
        { label: "Non-overlapping windows", value: cov.independentWindows },
      ],
      invalidation: { rule: "re-estimated on each completed bar" },
      lifecycle: [ev(bars, "CONFIRMED", asOf, "cone built from completed bars only")],
    }),
    stats: Object.fromEntries(cov.coverage.map((c) => [`coverage${Math.round(c.level * 100)}`, r4(c.rate)])),
  });
}
