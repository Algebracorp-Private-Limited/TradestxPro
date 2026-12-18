/**
 * Advanced-study strategy indicators (B.69). Rule operands that read the original TradestXPro studies built in
 * Milestone 9: XFrame (B.52), XReversal (B.53), XMarket Radar (B.54), XVolume Tracker (B.55), XSmart Zones (B.57) and
 * XEffort (B.58). Each indicator runs the study's own tested engine once on the strategy's bars and publishes, per
 * bar, only what that engine reports as known at that bar: a per-bar series that uses past and present bars, or an
 * event placed at the bar at which the engine says it became known (formation, confirmation, acceptance, zone test).
 * Lifecycle fields that later bars fill in (outcomes, `decidedAt`, `endedAt`, final states) are never read. Prefix
 * runs are tested: the value at bar i is the same whether or not later bars exist.
 *
 * No study is re-implemented here. Study scores are documented additive ranks, never probabilities, and the volume
 * profiles behind XFrame, XSmart Zones and XVolume Tracker are the labelled OHLCV approximation.
 *
 * Not available to strategies: XFlow Momentum (needs identified trades; it has its own trades-based backtest, B.56,
 * and the order-flow operands of B.47), and the XGamma studies (B.62–B.64), whose option-chain inputs are current
 * snapshots with no history, so they cannot be evaluated on past bars without inventing data.
 *
 * Levels and measures are NaN while a study is still warming up, when the timeframe has no defined period for it
 * (weekly and monthly bars), or when the bars lack volume; a rule that reads NaN is never true. Event flags are 0
 * while a computable study has no result yet, so that a bar's value never changes as later bars arrive.
 */
import type { DataCapability } from "../contracts/market-data.ts";
import { periodProfiles, type ProfilePeriod, type XVBar } from "../analytics/xvolume.ts";
import { xeffort } from "../studies/xeffort.ts";
import { edgeResult, openLocation, valueOf, type OpenLocation } from "../studies/xframe.ts";
import { abnormalSeries, ewmaVol, pressureSeries } from "../studies/xradar.ts";
import { xreversal } from "../studies/xreversal.ts";
import { strengthAt, xsmartzones, type XZone } from "../studies/xsmartzones.ts";
import { xvtracker } from "../studies/xvtracker.ts";
import type { IndicatorParamDef, StrategyBars, StrategyIndicator } from "./indicators.ts";

const OHLCV: DataCapability[] = ["ohlcv"];
const VOL: DataCapability[] = ["ohlcv", "volume"];
const num = (key: string, def: number, min: number, max: number, integer = false): IndicatorParamDef => ({ key, default: def, min, max, integer });
const nan = (n: number) => new Array<number>(n).fill(NaN);
const zero = (n: number) => new Array<number>(n).fill(0);
const blank = <K extends string>(outs: readonly K[], n: number) => Object.fromEntries(outs.map((o) => [o, nan(n)])) as Record<K, number[]>;

/** Study bars from strategy bars (volume kept as given). */
export const studyBars = (b: StrategyBars): XVBar[] => b.close.map((c, i) => ({ t: b.time[i], o: b.open[i], h: b.high[i], l: b.low[i], c, v: b.volume[i] }));

/**
 * Bar spacing class from the timestamps: intraday (median spacing under 20 h), daily (up to 4 days, so weekends and
 * holidays stay daily) or other (weekly and longer). Decided from the first five bars only, so later bars never change
 * it (the class at bar i uses bars up to max(i, 4); no study publishes anything that early).
 */
export function spacing(time: readonly number[]): "intraday" | "daily" | "other" | null {
  const d: number[] = [];
  for (let i = 1; i < Math.min(time.length, 5); i++) d.push(time[i] - time[i - 1]);
  if (!d.length) return null;
  d.sort((a, c) => a - c);
  const m = d[d.length >> 1];
  return m < 20 * 3600 ? "intraday" : m <= 4 * 86400 ? "daily" : "other";
}

const LOC_CODE: Record<OpenLocation, number> = { "below range": -2, "below value": -1, "in value": 0, "above value": 1, "above range": 2 };

/** XFrame per bar: the current period's open against the previous period's value, that value, and acceptance so far. */
function frameSeries(b: StrategyBars, acceptBars: number) {
  const outs = ["openLoc", "prevVah", "prevVal", "prevPoc", "acceptAbove", "acceptBelow"] as const, n = b.close.length;
  const o = blank(outs, n);
  const sp = spacing(b.time);
  const period: ProfilePeriod | null = sp === "intraday" ? "session" : sp === "daily" ? "week" : null;
  if (!period || !b.volume.some((v) => v > 0)) return o;
  const bars = studyBars(b);
  const { periods } = periodProfiles(bars, period, { maxPeriods: 100_000 });
  for (let k = 1; k < periods.length; k++) {
    const p = periods[k - 1], q = periods[k];
    if (!p.profile) continue; // the previous period is complete once this period's first bar exists
    const prev = valueOf(p, bars), loc = LOC_CODE[openLocation(bars[q.from].o, prev)];
    // Acceptance is decided at the bar that completes the run of closes beyond the edge (edgeResult reads bars ≤ it).
    const up = edgeResult(bars, q.from, q.to, prev.vah, "above", acceptBars, false);
    const dn = edgeResult(bars, q.from, q.to, prev.val, "below", acceptBars, false);
    for (let i = q.from; i <= q.to; i++) {
      o.openLoc[i] = loc; o.prevVah[i] = prev.vah; o.prevVal[i] = prev.val; o.prevPoc[i] = prev.poc;
      o.acceptAbove[i] = up.result === "accepted" && up.index! <= i ? 1 : 0;
      o.acceptBelow[i] = dn.result === "accepted" && dn.index! <= i ? 1 : 0;
    }
  }
  return o;
}

/** XReversal per bar: formations at the bar they become known, confirmations at the confirming bar, with the formation extreme and score. */
function reversalSeries(b: StrategyBars, p: Record<string, number>) {
  const outs = ["top", "bottom", "topConfirmed", "bottomConfirmed", "score", "extreme"] as const, n = b.close.length;
  if (!b.volume.some((v) => v > 0)) return blank(outs, n);
  const o = { top: zero(n), bottom: zero(n), topConfirmed: zero(n), bottomConfirmed: zero(n), score: nan(n), extreme: nan(n) };
  const r = xreversal(studyBars(b), {}, { window: p.window, minGroups: p.minGroups, confirmBars: p.confirmBars });
  for (const f of r.formations) {
    (f.side === "top" ? o.top : o.bottom)[f.index] = 1;
    o.score[f.index] = Math.max(Number.isFinite(o.score[f.index]) ? o.score[f.index] : 0, f.score);
    if (f.confirmedAt !== null) {
      (f.side === "top" ? o.topConfirmed : o.bottomConfirmed)[f.confirmedAt] = 1;
      o.score[f.confirmedAt] = Math.max(Number.isFinite(o.score[f.confirmedAt]) ? o.score[f.confirmedAt] : 0, f.score);
      o.extreme[f.confirmedAt] = f.extreme;
    }
  }
  return o;
}

/** State of a lifecycle log at bar i (the last entry recorded at or before i). */
function stateAt<S extends string>(log: readonly { state: S; index: number }[], i: number): S | null {
  let s: S | null = null;
  for (const e of log) if (e.index <= i) s = e.state; else break;
  return s;
}

/** XSmart Zones per bar: a test of a zone that is active at that bar, with the zone's band and strength then. */
function smartZoneSeries(b: StrategyBars) {
  const outs = ["supportTest", "resistanceTest", "score", "lo", "hi"] as const, n = b.close.length;
  const sp = spacing(b.time);
  const period: ProfilePeriod | null = sp === "intraday" ? "session" : sp === "daily" ? "month" : null;
  if (!period) return blank(outs, n);
  const r = xsmartzones(studyBars(b), { period });
  const o = { supportTest: zero(n), resistanceTest: zero(n), score: nan(n), lo: nan(n), hi: nan(n) };
  if (r.status !== "ok") return o; // too few bars so far: no zone, so no test
  const band = (z: XZone, i: number) => { let x: { lo: number; hi: number } | null = null; for (const bd of z.bands) if (bd.from <= i) x = bd; return x; };
  for (const z of r.zones) {
    for (const t of z.tests) {
      const i = t.index, st = stateAt(z.stateLog, i);
      if (st !== "active" && st !== "tested") continue;
      const bd = band(z, i), sc = strengthAt(z, i).score;
      if (!bd || (Number.isFinite(o.score[i]) && o.score[i] >= sc)) continue; // keep the strongest zone tested on a bar
      if (t.from === "above") { o.supportTest[i] = 1; o.resistanceTest[i] = 0; } else { o.resistanceTest[i] = 1; o.supportTest[i] = 0; }
      o.score[i] = sc; o.lo[i] = bd.lo; o.hi[i] = bd.hi;
    }
  }
  return o;
}

/** XVolume Tracker per bar: a test of a confirmed, not yet invalidated volume zone, with the band of its latest known cluster. */
function volumeZoneSeries(b: StrategyBars) {
  const outs = ["supportTest", "resistanceTest", "clusters", "lo", "hi"] as const, n = b.close.length;
  const sp = spacing(b.time);
  const period: ProfilePeriod | null = sp === "intraday" ? "session" : sp === "daily" ? "month" : null;
  if (!period || !b.volume.some((v) => v > 0)) return blank(outs, n);
  const r = xvtracker(studyBars(b), { period }, { maxPeriods: 100_000 });
  // Flags are 0 (not NaN) while the study has no result, so a bar's value never changes as history grows.
  const o = { supportTest: zero(n), resistanceTest: zero(n), clusters: nan(n), lo: nan(n), hi: nan(n) };
  if (r.status !== "ok") return o;
  for (const z of r.zones) {
    for (const t of z.tests) {
      const i = t.index, st = stateAt(z.transitions, i);
      if (st === null || st === "forming" || st === "invalidated") continue;
      const known = z.members.filter((m) => m.knownAt <= i);
      if (!known.length || (Number.isFinite(o.clusters[i]) && o.clusters[i] >= known.length)) continue;
      const last = known[known.length - 1];
      if (t.from === "above") { o.supportTest[i] = 1; o.resistanceTest[i] = 0; } else { o.resistanceTest[i] = 1; o.supportTest[i] = 0; }
      o.clusters[i] = known.length; o.lo[i] = last.lo; o.hi[i] = last.hi;
    }
  }
  return o;
}

export const STUDY_INDICATORS: StrategyIndicator[] = [
  {
    id: "xs_frame", name: "XFrame: open vs previous period's value (−2 below range … +2 above range), its VAH/VAL/POC, acceptance beyond VAH or VAL so far", outputs: ["openLoc", "prevVah", "prevVal", "prevPoc", "acceptAbove", "acceptBelow"],
    params: [num("acceptBars", 2, 1, 20, true)], needs: VOL,
    compute: (b, p) => frameSeries(b, p.acceptBars),
  },
  {
    id: "xs_reversal", name: "XReversal: formation (1 at the bar it is known), confirmation (1 at the confirming bar), group score and formation extreme", outputs: ["top", "bottom", "topConfirmed", "bottomConfirmed", "score", "extreme"],
    params: [num("window", 3, 1, 10, true), num("minGroups", 2, 1, 6, true), num("confirmBars", 5, 1, 50, true)], needs: VOL,
    compute: (b, p) => reversalSeries(b, p),
  },
  {
    id: "xs_radar", name: "XMarket Radar: buying and selling pressure (0–1), abnormal volume (robust z), EWMA volatility (% per bar)", outputs: ["buy", "sell", "abnormal", "vol"],
    params: [num("window", 20, 5, 200, true), num("lookback", 50, 10, 500, true)], needs: VOL,
    compute: (b, p) => {
      const bars = studyBars(b);
      if (!b.volume.some((v) => v > 0)) return blank(["buy", "sell", "abnormal", "vol"] as const, b.close.length);
      const pr = pressureSeries(bars, p.window);
      // Unannualised (one bar), so the value does not depend on a guessed number of bars per year.
      return { buy: pr.buy, sell: pr.sell, abnormal: abnormalSeries(bars, p.lookback), vol: ewmaVol(bars, 0.94, 1) };
    },
  },
  {
    id: "xs_effort", name: "XEffort: efficiency vs the instrument's past (1 = typical), percentile, OHLCV absorption proxy (1 = present) and its close location (0–1)", outputs: ["efficiency", "percentile", "proxy", "proxyClose"],
    params: [num("lookback", 50, 10, 500, true)], needs: VOL,
    compute: (b, p) => {
      const n = b.close.length;
      const r = xeffort(studyBars(b), {}, { lookback: p.lookback, minSamples: Math.min(20, p.lookback) });
      // Flags are 0 (not NaN) while the study has no result, so a bar's value never changes as history grows.
      const o = { efficiency: nan(n), percentile: nan(n), proxy: zero(n), proxyClose: nan(n) };
      if (r.status !== "ok") return o;
      for (const x of r.bars) { o.efficiency[x.index] = x.efficiency ?? NaN; o.percentile[x.index] = x.percentile ?? NaN; }
      for (const e of r.proxies) { o.proxy[e.index] = 1; o.proxyClose[e.index] = e.closeLocation; }
      return o;
    },
  },
  {
    id: "xs_zones", name: "XSmart Zones: test of an active zone (support from above, resistance from below), zone strength (0–100 rank) and band", outputs: ["supportTest", "resistanceTest", "score", "lo", "hi"],
    params: [], needs: OHLCV,
    compute: (b) => smartZoneSeries(b),
  },
  {
    id: "xs_vzones", name: "XVolume Tracker: test of a confirmed volume zone (support from above, resistance from below), clusters known and band", outputs: ["supportTest", "resistanceTest", "clusters", "lo", "hi"],
    params: [], needs: VOL,
    compute: (b) => volumeZoneSeries(b),
  },
];

export const STUDY_INDICATOR_IDS = new Set<string>(STUDY_INDICATORS.map((d) => d.id));
