/**
 * XEffort Intelligence (B.58): an original TradestXPro study that compares the effort spent on a bar (volume, and
 * where supplied, delta, OI change or displayed depth consumed) with the result obtained (the absolute close-to-close
 * move), and ranks it against the instrument's own history. It does not reproduce, and is not claimed to reproduce,
 * any third-party or named trader's method.
 *
 * Per completed bar i (i ≥ 1):
 *   move            |c[i] − c[i−1]|
 *   raw             move / v[i]   (price movement per unit volume); unavailable when v[i] ≤ 0 or below the minimum
 *                   volume (`minVolumeFrac` × median volume of the previous `lookback` bars)
 *   efficiency      raw / median(raw of the previous `lookback` bars), needs half the window; 1 = typical
 *   percentile      rank of raw within the last `lookback` bars including i (B.22 percentileRank, past and present only)
 *   OI movement     move / |ΔOI| when an aligned OI series is given (F&O, daily)
 *   delta           move / |delta| when an aligned per-bar delta is given (trade-level file only)
 *   aggression      |delta| percentile ≥ `aggressionPct` while the move percentile ≤ `quietPct`: effort without result
 *   resistance      move / displayed depth consumed when an aligned depth series is given (depth file only)
 *   proxy           volume percentile ≥ `proxyVolPct` and range ≤ `proxyRangeAtr` × ATR(14) of the previous bar:
 *                   an OHLCV absorption proxy, labelled as such, never as observed absorption
 *
 * Everything at bar i uses bars ≤ i only. Ratios are descriptive; no output is a probability or a forecast.
 */
import { atrSeries } from "../analytics/core.ts";
import { percentileRank } from "../analytics/xinterest.ts";
import { volumeUnavailable, type XVBar } from "../analytics/xvolume.ts";

export const XEFFORT_VERSION = "xeffort-1";
export const XEFFORT_LABEL = "Effort versus result from the instrument's own history; descriptive, not a forecast.";
export const PROXY_LABEL = "absorption proxy (OHLCV)";

export type XEffortOptions = {
  lookback?: number; minSamples?: number; minVolumeFrac?: number; proxyVolPct?: number; proxyRangeAtr?: number;
  aggressionPct?: number; quietPct?: number; efficientPct?: number; inefficientPct?: number;
};
export const XEFFORT_DEFAULTS: Required<XEffortOptions> = {
  lookback: 50, minSamples: 20, minVolumeFrac: 0.1, proxyVolPct: 90, proxyRangeAtr: 0.6,
  aggressionPct: 80, quietPct: 30, efficientPct: 80, inefficientPct: 20,
};
export type XEffortInputs = {
  /** Open interest aligned to the bars (NaN where missing). */
  oi?: readonly number[] | null;
  /** Per-bar signed delta aligned to the bars, from a trade-level footprint (NaN where missing). */
  delta?: readonly number[] | null;
  /** Per-bar displayed depth consumed, aligned to the bars, from a depth file (NaN where missing). */
  depth?: readonly number[] | null;
};
export type EffortClass = "efficient" | "typical" | "inefficient";
export type EffortBar = {
  index: number; t: number; move: number; volume: number;
  raw: number | null; efficiency: number | null; percentile: number | null; cls: EffortClass | null; reason: string | null;
  volumePct: number | null; rangeAtr: number | null;
  oiMove: number | null; oiPct: number | null;
  deltaEff: number | null; deltaPct: number | null; aggression: boolean;
  resistance: number | null;
};
export type ProxyEvent = { index: number; t: number; label: typeof PROXY_LABEL; volumePct: number; rangeAtr: number; closeLocation: number };
export type XEffortComponent = { id: string; label: string; available: boolean; reason: string };
export type XEffortResult =
  | { status: "unavailable"; reason: string }
  | {
    status: "ok"; version: typeof XEFFORT_VERSION; bars: EffortBar[]; proxies: ProxyEvent[];
    last: EffortBar | null;
    summary: { scored: number; unavailable: number; efficient: number; inefficient: number; medianRaw: number | null; aggression: number };
    components: XEffortComponent[]; options: Required<XEffortOptions>; label: string;
  };

const round = (x: number, d = 4) => Math.round(x * 10 ** d) / 10 ** d;
const fin = (x: number | undefined | null): x is number => typeof x === "number" && Number.isFinite(x);
function median(xs: number[]): number {
  const s = [...xs].sort((a, b) => a - b), m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}
/** Median of the finite values in x[i−n … i−1] (strictly past), or NaN with fewer than `need` values. */
function pastMedian(x: readonly number[], i: number, n: number, need: number): number {
  const w = x.slice(Math.max(0, i - n), i).filter(fin);
  return w.length >= need && w.length ? median(w) : NaN;
}
const ratio = (num: number, den: number) => (fin(num) && fin(den) && den > 0 ? num / den : NaN);

function check(o: Required<XEffortOptions>) {
  if (!(Number.isInteger(o.lookback) && o.lookback >= 10)) throw new Error("xeffort: lookback must be an integer ≥ 10");
  if (!(Number.isInteger(o.minSamples) && o.minSamples >= 5 && o.minSamples <= o.lookback)) throw new Error("xeffort: minSamples must be 5…lookback");
  for (const k of ["proxyVolPct", "aggressionPct", "quietPct", "efficientPct", "inefficientPct"] as const) {
    if (!(o[k] >= 0 && o[k] <= 100)) throw new Error(`xeffort: ${k} must be within 0…100`);
  }
  if (!(o.inefficientPct < o.efficientPct)) throw new Error("xeffort: inefficientPct must be below efficientPct");
  if (!(o.minVolumeFrac >= 0 && o.minVolumeFrac < 1)) throw new Error("xeffort: minVolumeFrac must be within 0…1");
  if (!(o.proxyRangeAtr > 0)) throw new Error("xeffort: proxyRangeAtr must be positive");
}

export function xeffort(bars: readonly XVBar[], inputs: XEffortInputs = {}, options: XEffortOptions = {}): XEffortResult {
  const o = { ...XEFFORT_DEFAULTS, ...options };
  check(o);
  const why = volumeUnavailable(bars);
  if (why) return { status: "unavailable", reason: why };
  const n = bars.length;
  if (n < o.minSamples + 1) return { status: "unavailable", reason: `Needs at least ${o.minSamples + 1} completed bars (have ${n}).` };
  const align = (x: readonly number[] | null | undefined, name: string) => {
    if (!x) return null;
    if (x.length !== n) throw new Error(`xeffort: ${name} must have one value per bar`);
    return x;
  };
  const oi = align(inputs.oi, "oi"), delta = align(inputs.delta, "delta"), depth = align(inputs.depth, "depth");
  const vol = bars.map((b) => (fin(b.v) ? b.v : NaN));
  const move = bars.map((b, i) => (i ? Math.abs(b.c - bars[i - 1].c) : NaN));
  const reasons: (string | null)[] = new Array(n).fill(null);
  const raw = bars.map((_, i) => {
    if (!i) { reasons[i] = "No previous close."; return NaN; }
    const v = vol[i];
    if (!(v > 0)) { reasons[i] = "Zero or missing volume."; return NaN; }
    const mv = pastMedian(vol, i, o.lookback, 1);
    if (fin(mv) && v < o.minVolumeFrac * mv) { reasons[i] = `Volume below ${o.minVolumeFrac}× the median of the previous ${o.lookback} bars.`; return NaN; }
    return move[i] / v;
  });
  const pct = percentileRank(raw, o.lookback, o.minSamples);
  const volPct = percentileRank(vol.map((v) => (v > 0 ? v : NaN)), o.lookback, o.minSamples);
  const movePct = percentileRank(move, o.lookback, o.minSamples);
  const atr = atrSeries(bars, n - 1, 14);
  const oiMove = oi ? bars.map((_, i) => (i ? ratio(move[i], Math.abs(oi[i] - oi[i - 1])) : NaN)) : null;
  const oiPct = oiMove ? percentileRank(oiMove, o.lookback, o.minSamples) : null;
  const absDelta = delta ? delta.map((d) => (fin(d) ? Math.abs(d) : NaN)) : null;
  const deltaEff = absDelta ? move.map((m, i) => ratio(m, absDelta[i])) : null;
  const deltaPct = absDelta ? percentileRank(absDelta, o.lookback, o.minSamples) : null;
  const out: EffortBar[] = [], proxies: ProxyEvent[] = [];
  for (let i = 0; i < n; i++) {
    const b = bars[i];
    const med = pastMedian(raw, i, o.lookback, Math.ceil(o.lookback / 2));
    const eff = fin(raw[i]) && med > 0 ? raw[i] / med : NaN;
    const p = pct[i];
    const prevAtr = i ? atr[i - 1] : NaN;
    const rangeAtr = fin(prevAtr) && prevAtr > 0 ? (b.h - b.l) / prevAtr : NaN;
    const dp = deltaPct ? deltaPct[i] : NaN;
    const aggression = fin(dp) && fin(movePct[i]) && dp >= o.aggressionPct && movePct[i] <= o.quietPct;
    const res = depth ? ratio(move[i], depth[i]) : NaN;
    if (!reasons[i] && !fin(p)) reasons[i] = `Fewer than ${o.minSamples} scored bars in the window.`;
    out.push({
      index: i, t: b.t, move: fin(move[i]) ? round(move[i]) : NaN, volume: vol[i],
      raw: fin(raw[i]) ? raw[i] : null, efficiency: fin(eff) ? round(eff) : null, percentile: fin(p) ? p : null,
      cls: fin(p) ? (p >= o.efficientPct ? "efficient" : p <= o.inefficientPct ? "inefficient" : "typical") : null,
      reason: fin(p) ? null : reasons[i],
      volumePct: fin(volPct[i]) ? volPct[i] : null, rangeAtr: fin(rangeAtr) ? round(rangeAtr, 3) : null,
      oiMove: oiMove && fin(oiMove[i]) ? oiMove[i] : null, oiPct: oiPct && fin(oiPct[i]) ? oiPct[i] : null,
      deltaEff: deltaEff && fin(deltaEff[i]) ? deltaEff[i] : null, deltaPct: fin(dp) ? dp : null, aggression,
      resistance: fin(res) ? res : null,
    });
    if (fin(volPct[i]) && fin(rangeAtr) && volPct[i] >= o.proxyVolPct && rangeAtr <= o.proxyRangeAtr) {
      const span = b.h - b.l;
      proxies.push({ index: i, t: b.t, label: PROXY_LABEL, volumePct: volPct[i], rangeAtr: round(rangeAtr, 3), closeLocation: span > 0 ? round((b.c - b.l) / span, 3) : 0.5 });
    }
  }
  const scored = out.filter((x) => x.percentile !== null);
  const raws = scored.map((x) => x.raw!).filter(fin);
  const has = (b: boolean, why2: string) => ({ available: b, reason: b ? "" : why2 });
  const fileOnly = "Needs a trade-level file (Footprint, data-capability: trade-events); not available on OHLCV charts.";
  const components: XEffortComponent[] = [
    { id: "efficiency", label: "Volume-adjusted price efficiency", ...has(out.some((x) => x.efficiency !== null), `Needs ${Math.ceil(o.lookback / 2)} scored bars before the first ratio.`) },
    { id: "movement-per-volume", label: "Price movement per unit volume", ...has(out.some((x) => x.raw !== null), "No bar has usable volume.") },
    { id: "delta-efficiency", label: "Delta efficiency", ...has(!!deltaEff && deltaEff.some(fin), fileOnly) },
    { id: "oi-movement", label: "OI-adjusted movement", ...has(!!oiMove && oiMove.some(fin), oi ? "No bar has an OI change." : "Needs futures OI aligned to daily bars (turn on XInterest on a daily F&O chart).") },
    { id: "liquidity-resistance", label: "Liquidity resistance", ...has(!!depth && depth.some((d) => fin(d) && d > 0), "Needs a depth file (data-capability: order-book); not available on OHLCV charts.") },
    { id: "aggression-vs-movement", label: "Aggression vs movement", ...has(!!deltaPct && deltaPct.some(fin), fileOnly) },
    { id: "absorption-proxies", label: "Absorption proxies", ...has(out.some((x) => x.volumePct !== null && x.rangeAtr !== null), "Needs ATR(14) and a volume percentile.") },
    { id: "efficiency-percentiles", label: "Historical efficiency percentiles", ...has(scored.length > 0, `Needs ${o.minSamples} scored bars.`) },
  ];
  const last = [...out].reverse().find((x) => x.index > 0) ?? null;
  return {
    status: "ok", version: XEFFORT_VERSION, bars: out, proxies, last,
    summary: {
      scored: scored.length, unavailable: out.filter((x) => x.index > 0 && x.raw === null).length,
      efficient: scored.filter((x) => x.cls === "efficient").length, inefficient: scored.filter((x) => x.cls === "inefficient").length,
      medianRaw: raws.length ? median(raws) : null, aggression: out.filter((x) => x.aggression).length,
    },
    components, options: o, label: XEFFORT_LABEL,
  };
}
