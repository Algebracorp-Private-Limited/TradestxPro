/**
 * XPattern AutoDraw (S.03): selection state, detection settings, the common detection shape the existing detectors are
 * adapted to, the settings filter, harmonic ratio checks and the overlay geometry. Pure functions; the detectors are the
 * existing engines (see autodraw.ts).
 *
 * Causality: every adapter keeps the detector's own detection time (the bar on which the pattern is known), and every
 * confirmation used here (volume, OI, higher timeframe) reads only data available by that time.
 */
import { AUTO_CATEGORIES, AUTO_PATTERN_BY_ID, HARMONIC_WINDOWS, type AutoCategory, type AutoEngine, type AutoPatternType } from "./autodraw.ts";
import type { PatternDetection } from "../pattern-markers.ts";
import type { VolumeEvent } from "../analytics/xvolume.ts";
import type { OiEvent } from "../analytics/xinterest.ts";
import type { Sweep } from "../liquidity/sweeps.ts";

type Bar = { t: number; o: number; h: number; l: number; c: number; v?: number };
export type AutoStatus = "forming" | "confirmed" | "invalidated" | "expired";
export type AutoPoint = { time: number; price: number; label: string };

/** One detection from any detector, in one shape. */
export type AutoDetection = {
  /** Unique per detection: type, formation start and detection time. */
  key: string;
  typeId: string;
  name: string;
  engine: AutoEngine;
  direction: "bullish" | "bearish" | "neutral";
  status: AutoStatus;
  /** Bar on which the detection is known (never earlier than the data that defines it). */
  time: number;
  startTime: number;
  points: AutoPoint[];
  high: number;
  low: number;
  confirmation?: number;
  invalidation?: number;
  target?: number | null;
  ratios?: Record<string, number>;
  /** Bars from formation start to detection on the series it was detected on. */
  durationBars?: number;
  /** When the detector decided the status (engine detections). */
  statusTime?: number;
  /** When an earlier observation confirmed it, kept after a later invalidation or expiry (set by `mergeHistory`). */
  confirmedTime?: number;
  /** Seconds per bar of the series it was detected on (chart bars for browser detectors). */
  tfSec?: number;
  /** When the direction became known, if later than `time` (two-sided patterns); null when it is not known. */
  directionKnownAt?: number | null;
  /** Observed values shown in the info panel. */
  values: Record<string, number | string>;
};

// ---------------------------------------------------------------- settings (A.03)

export type AutoSettings = {
  /** Bars of history analysed (the most recent completed bars). */
  lookback: number;
  /** Detection timeframe: the chart's, or a higher one the source serves. */
  detectTf: string;
  /** Pivot sensitivity: bars each side of a swing. */
  swingBars: number;
  /** Ratio and level tolerance, %. */
  tolerancePct: number;
  /** Minimum swing size, %. */
  minSwingPct: number;
  /** Minimum pattern depth for chart patterns, %. */
  minDepthPct: number;
  /** Minimum pattern height (high − low) as % of its low. */
  minSizePct: number;
  minDurationBars: number;
  /** Minimum geometric fit (0–100; harmonic patterns only). Not a probability. */
  minFit: number;
  volumeConfirm: boolean;
  volumeMult: number;
  oiConfirm: boolean;
  mtfConfirm: boolean;
  maxDisplayed: number;
  history: "all" | "latest";
  direction: "all" | "bullish" | "bearish";
  show: { forming: boolean; confirmed: boolean; invalidated: boolean };
  labels: boolean;
  ratioLabels: boolean;
  fill: boolean;
  levels: boolean;
};

export const DEFAULT_AUTO_SETTINGS: AutoSettings = {
  lookback: 1000, detectTf: "chart", swingBars: 3, tolerancePct: 3, minSwingPct: 2, minDepthPct: 5, minSizePct: 0, minDurationBars: 0, minFit: 0,
  volumeConfirm: false, volumeMult: 1.5, oiConfirm: false, mtfConfirm: false, maxDisplayed: 100, history: "all", direction: "all",
  show: { forming: true, confirmed: true, invalidated: false }, labels: true, ratioLabels: true, fill: false, levels: true,
};
/** Ranges shared with the route (the engine receives only clamped values). */
export const SETTING_RANGES = {
  lookback: [50, 5000], swingBars: [2, 10], tolerancePct: [1, 10], minSwingPct: [0.5, 10], minDepthPct: [1, 30], minSizePct: [0, 50],
  minDurationBars: [0, 500], minFit: [0, 100], volumeMult: [1, 5], maxDisplayed: [1, 500],
} as const;
type RangeKey = keyof typeof SETTING_RANGES;
export const clampSetting = (k: RangeKey, v: unknown, d: number) => {
  const [lo, hi] = SETTING_RANGES[k];
  return typeof v === "number" && Number.isFinite(v) ? Math.max(lo, Math.min(hi, v)) : d;
};
const DETECT_TFS = ["chart", "1m", "5m", "15m", "30m", "1h", "4h", "1D", "1W", "1M"];

export function sanitizeSettings(raw: unknown): AutoSettings {
  const r = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const d = DEFAULT_AUTO_SETTINGS;
  const b = (v: unknown, x: boolean) => (typeof v === "boolean" ? v : x);
  const show = r.show && typeof r.show === "object" ? (r.show as Record<string, unknown>) : {};
  const n = (k: RangeKey, int = false) => { const v = clampSetting(k, r[k], d[k]); return int ? Math.round(v) : v; };
  return {
    lookback: n("lookback", true), detectTf: DETECT_TFS.includes(String(r.detectTf)) ? String(r.detectTf) : d.detectTf, swingBars: n("swingBars", true),
    tolerancePct: n("tolerancePct"), minSwingPct: n("minSwingPct"), minDepthPct: n("minDepthPct"), minSizePct: n("minSizePct"),
    minDurationBars: n("minDurationBars", true), minFit: n("minFit", true), volumeConfirm: b(r.volumeConfirm, d.volumeConfirm), volumeMult: n("volumeMult"),
    oiConfirm: b(r.oiConfirm, d.oiConfirm), mtfConfirm: b(r.mtfConfirm, d.mtfConfirm), maxDisplayed: n("maxDisplayed", true),
    history: r.history === "latest" ? "latest" : "all", direction: r.direction === "bullish" || r.direction === "bearish" ? r.direction : "all",
    show: { forming: b(show.forming, d.show.forming), confirmed: b(show.confirmed, d.show.confirmed), invalidated: b(show.invalidated, d.show.invalidated) },
    labels: b(r.labels, d.labels), ratioLabels: b(r.ratioLabels, d.ratioLabels), fill: b(r.fill, d.fill), levels: b(r.levels, d.levels),
  };
}

/** The next higher timeframe used for multi-timeframe confirmation. */
export const HIGHER_TF: Readonly<Record<string, string>> = { "1m": "5m", "5m": "15m", "15m": "1h", "30m": "1h", "1h": "1D", "4h": "1D", "1D": "1W", "1W": "1M" };

/**
 * Settings that depend on data are disabled, with the reason, when the data is missing: volume confirmation without
 * volume, OI confirmation without an OI series, multi-timeframe confirmation without a higher timeframe the source serves.
 */
export function settingAvailability(ctx: { hasVolume: boolean; hasOi: boolean; tf: string; servedTfs: readonly string[]; chartTf?: string }): { volumeConfirm: string | null; oiConfirm: string | null; mtfConfirm: string | null } {
  const htf = HIGHER_TF[ctx.tf];
  // Volume and OI confirmation read the chart's bars, so they are valid only when patterns are detected on those bars.
  const otherTf = ctx.chartTf !== undefined && ctx.chartTf !== ctx.tf ? `Volume and OI confirmation read the chart's ${ctx.chartTf} bars; set the detection timeframe to the chart's to use them.` : null;
  return {
    volumeConfirm: otherTf ?? (ctx.hasVolume ? null : "This series has no volume."),
    oiConfirm: otherTf ?? (ctx.hasOi ? null : "No open-interest series is loaded for this chart (futures OI, end of day; open XInterest)."),
    mtfConfirm: htf && ctx.servedTfs.includes(htf) ? null : `No higher timeframe is served for ${ctx.tf} on this source.`,
  };
}
/**
 * Replay cut-off for another timeframe: the latest opening time of a bar of `otherSec` seconds that had closed by the close
 * of the cursor bar (cursor opening time + chart bar seconds). Null when either length is unknown (nothing is fetched).
 */
export function replayCutoff(cursorOpen: number, chartSec: number | null, otherSec: number | null): number | null {
  if (!chartSec || !otherSec) return null;
  return cursorOpen + chartSec - otherSec;
}
/** The detection timeframe actually used: the saved one when this source serves it, otherwise the chart's. */
export function servedDetectTf(saved: string, chartTf: string, servedTfs: readonly string[]): string {
  return saved === "chart" || saved === chartTf || !servedTfs.includes(saved) ? "chart" : saved;
}
/** Settings with unavailable data-dependent confirmations switched off. */
export function effectiveSettings(s: AutoSettings, avail: ReturnType<typeof settingAvailability>): AutoSettings {
  return { ...s, volumeConfirm: s.volumeConfirm && !avail.volumeConfirm, oiConfirm: s.oiConfirm && !avail.oiConfirm, mtfConfirm: s.mtfConfirm && !avail.mtfConfirm };
}

// ---------------------------------------------------------------- selection (A.01)

export type AutoTemplate = { name: string; selected: string[]; settings: AutoSettings };
export type AutoSelection = { selected: string[]; favourites: string[]; recent: string[]; templates: AutoTemplate[] };
export const EMPTY_SELECTION: AutoSelection = { selected: [], favourites: [], recent: [], templates: [] };
export const MAX_RECENT = 12;
export const MAX_TEMPLATES = 20;
const ID = /^(candles|chart|volume|oi|liquidity|custom):[\w .=()/+-]{1,64}$/;
const ids = (v: unknown, max: number) => (Array.isArray(v) ? [...new Set(v.filter((x): x is string => typeof x === "string" && ID.test(x)))].slice(0, max) : []);

export function sanitizeSelection(raw: unknown): AutoSelection {
  const r = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const templates = Array.isArray(r.templates)
    ? r.templates.filter((t): t is Record<string, unknown> => !!t && typeof t === "object" && typeof (t as { name?: unknown }).name === "string").slice(0, MAX_TEMPLATES)
      .map((t) => ({ name: String(t.name).replace(/[<>\u0000-\u001f]/g, "").trim().slice(0, 40) || "Template", selected: ids(t.selected, 400), settings: sanitizeSettings(t.settings) }))
    : [];
  return { selected: ids(r.selected, 400), favourites: ids(r.favourites, 400), recent: ids(r.recent, MAX_RECENT), templates };
}
export function toggleSelected(s: AutoSelection, id: string): AutoSelection {
  const on = s.selected.includes(id);
  return { ...s, selected: on ? s.selected.filter((x) => x !== id) : [...s.selected, id], recent: on ? s.recent : [id, ...s.recent.filter((x) => x !== id)].slice(0, MAX_RECENT) };
}
export const setSelected = (s: AutoSelection, list: readonly string[], on: boolean): AutoSelection =>
  ({ ...s, selected: on ? [...new Set([...s.selected, ...list])] : s.selected.filter((x) => !list.includes(x)) });
export const toggleFavourite = (s: AutoSelection, id: string): AutoSelection =>
  ({ ...s, favourites: s.favourites.includes(id) ? s.favourites.filter((x) => x !== id) : [...s.favourites, id] });
export function saveTemplate(s: AutoSelection, name: string, settings: AutoSettings): AutoSelection {
  const t = { name: name.replace(/[<>\u0000-\u001f]/g, "").trim().slice(0, 40) || "Template", selected: [...s.selected], settings };
  return { ...s, templates: [...s.templates.filter((x) => x.name !== t.name), t].slice(-MAX_TEMPLATES) };
}
/** Types of a category (built-in plus custom). */
export const typesIn = (cat: AutoCategory, types: readonly AutoPatternType[]) => types.filter((t) => t.categories.includes(cat));
export const CATEGORY_ORDER = AUTO_CATEGORIES;

/** The engine kinds a selection needs fetched. */
export function enginesNeeded(selected: readonly string[]): Set<AutoEngine> {
  return new Set(selected.map((id) => id.split(":")[0] as AutoEngine));
}

// ---------------------------------------------------------------- adapters

const STATUS: Record<string, AutoStatus> = { pending: "forming", unconfirmed: "forming", forming: "forming", confirmed: "confirmed", invalidated: "invalidated", expired: "expired" };

/** Engine detection (candlestick or chart) → common shape. Detections of unknown types are dropped. */
export function fromEngine(d: PatternDetection, kind: "candles" | "chart"): AutoDetection | null {
  const typeId = `${kind}:${d.pattern}`;
  const t = AUTO_PATTERN_BY_ID[typeId];
  if (!t) return null;
  const c = d.levels?.confirmation;
  const confirmation = typeof c === "number" ? c : c ? (d.direction === "bearish" ? c.bearish : c.bullish) : undefined;
  return {
    key: `${typeId}|${d.startTime}|${d.time}`, typeId, name: t.name, engine: kind, direction: d.direction, status: STATUS[d.status] ?? "forming",
    time: d.time, startTime: d.startTime, points: d.points ?? [], high: d.patternHigh, low: d.patternLow,
    ...(confirmation !== undefined ? { confirmation } : {}), ...(d.levels?.invalidation !== undefined ? { invalidation: d.levels.invalidation } : {}),
    ...(d.target !== undefined ? { target: d.target } : {}), ...(d.ratios ? { ratios: d.ratios } : {}),
    ...(d.directionKnownAt !== undefined ? { directionKnownAt: d.directionKnownAt } : {}),
    ...(d.durationBars !== undefined ? { durationBars: d.durationBars } : {}), ...(d.statusTime !== undefined ? { statusTime: d.statusTime } : {}),
    values: { "Confirmation rule": d.confirmation, "Invalidation rule": d.invalidation, ...(d.breakout ? { Breakout: d.breakout } : {}) },
  };
}

export function fromVolume(events: readonly VolumeEvent[], bars: readonly Bar[]): AutoDetection[] {
  return events.flatMap((e) => {
    const b = bars[e.index];
    if (!b) return [];
    const t = AUTO_PATTERN_BY_ID[`volume:${e.kind}`];
    const direction = e.kind === "climax-up" ? "bearish" : e.kind === "climax-down" ? "bullish" : e.kind === "dry-up" ? "neutral" : e.barDirection === "up" ? "bullish" : e.barDirection === "down" ? "bearish" : "neutral";
    return [{ key: `${t.id}|${b.t}|${b.t}`, typeId: t.id, name: t.name, engine: "volume" as const, direction, status: "confirmed" as const, time: b.t, startTime: b.t, points: [], high: b.h, low: b.l, durationBars: 1, values: { "Volume z-score": +e.z.toFixed(2), Volume: b.v ?? NaN, "Bar direction": e.barDirection } }];
  });
}

export function fromOi(events: readonly OiEvent[], bars: readonly Bar[]): AutoDetection[] {
  return events.flatMap((e) => {
    const b = bars[e.index];
    if (!b) return [];
    const t = AUTO_PATTERN_BY_ID[`oi:${e.kind}`];
    return [{ key: `${t.id}|${b.t}|${b.t}`, typeId: t.id, name: t.name, engine: "oi" as const, direction: "neutral" as const, status: "confirmed" as const, time: b.t, startTime: b.t, points: [], high: b.h, low: b.l, durationBars: 1, values: { "OI change %": +e.oiChangePct.toFixed(2), "OI-change z-score": +e.z.toFixed(2), ...(e.conventional ? { "Conventional reading": e.conventional } : {}) } }];
  });
}

/**
 * First chart-bar index on which a browser detector can report (its warm-up, with the options the chart uses), or
 * null when it cannot report on these bars at all. Bars before it are unknown, not "no pattern".
 * Volume and OI events need 50 and 25 prior values; sweeps need a 20-bar range and run once more than 30 bars exist.
 */
export function browserWarmup(engine: AutoEngine, n: number, oi?: readonly number[] | null): number | null {
  if (engine === "volume") return n > 50 ? 50 : null;
  if (engine === "liquidity") return n > 30 ? 20 : null;
  if (engine === "oi") {
    // oiEvents (lookback 50): a bar needs at least 25 finite % changes among the 50 before it.
    if (!oi) return null;
    const ok = (j: number) => j > 0 && Number.isFinite(oi[j]) && oi[j - 1] > 0;
    for (let i = 1, k = 0; i < n; i++) {
      if (k >= 25) return i;
      if (ok(i)) k++;
      if (i - 50 >= 0 && ok(i - 50)) k--;
    }
    return null;
  }
  return 0;
}

/**
 * Bars after the warm-up on which a browser detector still cannot report (it skips them): volume events skip bars
 * without volume; OI events skip bars without a finite % change or with fewer than 25 finite changes among the 50
 * before. Returns a per-bar test, or undefined when the detector evaluates every bar after its warm-up.
 */
export function browserGaps(engine: AutoEngine, bars: readonly { v?: number }[], oi?: readonly number[] | null): ((i: number) => boolean) | undefined {
  if (engine === "volume") return (i) => !((bars[i]?.v ?? 0) > 0);
  if (engine === "oi") {
    if (!oi) return () => true;
    const ok = (j: number) => j > 0 && Number.isFinite(oi[j]) && oi[j - 1] > 0;
    const gap = new Array<boolean>(oi.length).fill(true);
    for (let i = 1, k = 0; i < oi.length; i++) {
      if (i - 51 >= 0 && ok(i - 51)) k--;
      if (i - 1 >= 0 && ok(i - 1)) k++;
      gap[i] = !ok(i) || k < 25;
    }
    return (i) => gap[i] ?? true;
  }
  return undefined;
}

export function fromSweeps(sweeps: readonly Sweep[], bars: readonly Bar[]): AutoDetection[] {
  return sweeps.flatMap((s) => {
    const at = bars[s.confirmIndex], lv = bars[s.levelIndex], sw = bars[s.sweepIndex];
    if (!at || !lv || !sw) return [];
    const t = AUTO_PATTERN_BY_ID[`liquidity:${s.kind}`];
    const high = s.kind === "high-sweep";
    // Invalidation follows the catalogue rule: a later close back beyond the swept level. The study's own outcome
    // (a wick beyond the sweep extreme) is kept as information only.
    let inv = -1;
    for (let i = s.confirmIndex + 1; i < bars.length; i++) if (high ? bars[i].c > s.level : bars[i].c < s.level) { inv = i; break; }
    return [{
      key: `${t.id}|${lv.t}|${at.t}`, typeId: t.id, name: t.name, engine: "liquidity" as const, direction: high ? "bearish" as const : "bullish" as const,
      status: inv >= 0 ? "invalidated" as const : "confirmed" as const, ...(inv >= 0 ? { statusTime: bars[inv].t } : {}), time: at.t, startTime: lv.t,
      points: [{ time: lv.t, price: s.level, label: "level" }, { time: sw.t, price: s.extreme, label: "sweep" }],
      high: Math.max(s.level, s.extreme), low: Math.min(s.level, s.extreme), invalidation: s.level, durationBars: s.confirmIndex - s.levelIndex + 1,
      values: { Level: s.level, Extreme: s.extreme, ...(s.penAtr !== null ? { "Penetration (ATR)": +s.penAtr.toFixed(2) } : {}), ...(s.volRatio !== null ? { "Volume ratio": +s.volRatio.toFixed(2) } : {}), "Study outcome (wick beyond the extreme)": s.outcome ?? "pending" },
    }];
  });
}

export function fromCustom(type: AutoPatternType, matches: readonly { index: number; t: number }[], bars: readonly Bar[], span: number): AutoDetection[] {
  return matches.flatMap((m) => {
    const b = bars[m.index], s = bars[Math.max(0, m.index - span + 1)];
    if (!b || !s) return [];
    const seg = bars.slice(Math.max(0, m.index - span + 1), m.index + 1);
    return [{ key: `${type.id}|${s.t}|${b.t}`, typeId: type.id, name: type.name, engine: "custom" as const, direction: type.bias === "bullish" ? "bullish" as const : type.bias === "bearish" ? "bearish" as const : "neutral" as const, status: "confirmed" as const, time: b.t, startTime: s.t, points: [], high: Math.max(...seg.map((x) => x.h)), low: Math.min(...seg.map((x) => x.l)), durationBars: seg.length, values: { Bars: span } }];
  });
}

// ---------------------------------------------------------------- harmonic checks

export type RatioCheck = { ratio: string; observed: number; expected: string; pass: boolean };
const RATIO_LABEL = (k: string) => k.replace("_", "/");
/** Decimal places of the ratios the engine reports (services/quant-engine/app/patterns/harmonic.py). */
export const RATIO_DECIMALS = 3;
const RATIO_SLACK = 0.5 * 10 ** -RATIO_DECIMALS;

/**
 * Observed leg ratios against the pattern's windows (each widened by the tolerance) and a geometric fit 0–100: 100 when
 * every ratio sits on its exact value or the centre of its range, falling to 0 at the tolerance edge. A geometric fit
 * is not a probability of anything.
 */
export function harmonicCheck(typeKey: string, ratios: Readonly<Record<string, number>> | undefined, tolPct: number): { checks: RatioCheck[]; fit: number | null; classified: boolean } {
  const base = typeKey.replace(" (harmonic)", "");
  const w = HARMONIC_WINDOWS[base];
  if (!w || !ratios) return { checks: [], fit: null, classified: !!ratios && (base === "AB=CD" || base === "three drives") };
  const tol = tolPct / 100;
  const checks: RatioCheck[] = [];
  const scores: number[] = [];
  for (const [k, win] of Object.entries(w)) {
    const x = ratios[k];
    if (typeof x !== "number" || !Number.isFinite(x)) { checks.push({ ratio: RATIO_LABEL(k), observed: NaN, expected: Array.isArray(win) ? `${win[0]}–${win[1]}` : String(win), pass: false }); scores.push(0); continue; }
    const [lo, hi] = Array.isArray(win) ? win : [win, win];
    // The engine classifies on full-precision ratios but reports them rounded to RATIO_DECIMALS places, so each boundary
    // allows half a rounding unit: an engine-accepted ratio is never rejected by its own rounding.
    const pass = lo * (1 - tol) - RATIO_SLACK <= x && x <= hi * (1 + tol) + RATIO_SLACK;
    const mid = (lo + hi) / 2, half = (hi - lo) / 2 + hi * tol;
    scores.push(half > 0 ? Math.max(0, 1 - Math.abs(x - mid) / half) : x === mid ? 1 : 0);
    checks.push({ ratio: RATIO_LABEL(k), observed: x, expected: Array.isArray(win) ? `${win[0]}–${win[1]}` : String(win), pass });
  }
  return { checks, fit: Math.round((100 * scores.reduce((a, b) => a + b, 0)) / Math.max(1, scores.length)), classified: checks.length > 0 && checks.every((c) => c.pass) };
}

// ---------------------------------------------------------------- filtering

export const indexAtOrBefore = (times: readonly number[], t: number) => {
  let lo = 0, hi = times.length - 1, r = -1;
  while (lo <= hi) { const m = (lo + hi) >> 1; if (times[m] <= t) { r = m; lo = m + 1; } else hi = m - 1; }
  return r;
};

/** Volume at the detection bar at least `mult` × the mean of the previous 20 bars (causal). */
export function volumeConfirmed(d: AutoDetection, bars: readonly Bar[], mult: number): boolean | null {
  const i = indexAtOrBefore(bars.map((b) => b.t), d.time);
  if (i < 20) return null;
  const v = bars[i].v, prev = bars.slice(i - 20, i).map((b) => b.v ?? NaN);
  if (!Number.isFinite(v) || prev.some((x) => !Number.isFinite(x))) return null;
  return (v as number) >= mult * (prev.reduce((a, b) => a + b, 0) / 20);
}
/** OI rose on the detection bar (new positions behind it); null when OI is missing there. */
export function oiConfirmed(d: AutoDetection, times: readonly number[], oi: readonly number[] | null): boolean | null {
  if (!oi) return null;
  const i = indexAtOrBefore(times, d.time);
  if (i < 1 || !Number.isFinite(oi[i]) || !Number.isFinite(oi[i - 1]) || oi[i - 1] <= 0) return null;
  return oi[i] > oi[i - 1];
}
/**
 * A higher-timeframe detection of the same direction that was already known when this one was (its bar had closed by
 * the close of this detection's bar) and is at most `window` higher bars old.
 */
export function mtfConfirmed(d: AutoDetection, htf: readonly AutoDetection[], tfSec: number, htfSec: number, window = 20): boolean {
  if (d.direction === "neutral") return false;
  const known = d.time + (d.tfSec ?? tfSec);
  return htf.some((h) => {
    // A two-sided pattern counts only once its breakout bar (which set the direction) had closed.
    const dirAt = h.directionKnownAt === undefined ? h.time : h.directionKnownAt;
    if (dirAt === null) return false;
    return h.direction === d.direction && Math.max(h.time, dirAt) + htfSec <= known && h.time >= d.time - window * htfSec;
  });
}

/** `chartSec`: bar length of `bars` (the chart); detections are visible once their own bar has closed by the last bar's close. */
/** `sourceFrom`: the first bar the engine analysed (its lookback boundary on the detection timeframe), when known. */
export type FilterContext = { bars: readonly Bar[]; oi: readonly number[] | null; htf: readonly AutoDetection[] | null; tfSec: number; htfSec: number; chartSec?: number; sourceFrom?: number };
export type FilterResult = { shown: AutoDetection[]; hidden: Record<string, number>; confirmations: Record<string, { volume: boolean | null; oi: boolean | null; mtf: boolean | null }> };

/** Applies the detection settings. Every step is reported in `hidden` so the panel can say why detections are missing. */
/**
 * The analytical checks a detection must pass under the settings (size, duration, harmonic classification and fit,
 * volume / OI / higher-timeframe confirmation), separate from display choices (lookback, direction, status, history,
 * maximum shown). `ok` is null when it cannot be decided yet (confirmation evidence missing on that bar). All checks
 * use the detection bar and earlier data only.
 */
export type Eligibility = { ok: boolean | null; why?: string; c?: { volume: boolean | null; oi: boolean | null; mtf: boolean | null } };
export function eligibility(d: AutoDetection, s: AutoSettings, ctx: FilterContext, times: readonly number[] = ctx.bars.map((b) => b.t)): Eligibility {
  if (s.minSizePct > 0 && Number.isFinite(d.high) && Number.isFinite(d.low) && d.low > 0 && ((d.high - d.low) / d.low) * 100 < s.minSizePct) return { ok: false, why: "Smaller than the minimum size" };
  if (s.minDurationBars > 0) {
    // Bars of the detection's own series (engine count when given; chart bars for browser detectors).
    const n = d.durationBars ?? indexAtOrBefore(times, d.time) - indexAtOrBefore(times, d.startTime) + 1;
    if (n < s.minDurationBars) return { ok: false, why: "Shorter than the minimum duration" };
  }
  const t = AUTO_PATTERN_BY_ID[d.typeId];
  if (t?.categories.includes("harmonic")) {
    const h = harmonicCheck(t.key, d.ratios, s.tolerancePct);
    if (!h.classified) return { ok: false, why: "Unclassified XABCD structure (not shown as a harmonic)" };
    if (h.fit !== null && h.fit < s.minFit) return { ok: false, why: "Below the minimum geometric fit" };
  }
  // Confirmations (recorded for the information panel once the shape checks pass).
  const c = {
    volume: s.volumeConfirm ? volumeConfirmed(d, ctx.bars, s.volumeMult) : null,
    oi: s.oiConfirm ? oiConfirmed(d, times, ctx.oi) : null,
    mtf: s.mtfConfirm ? (ctx.htf ? mtfConfirmed(d, ctx.htf, ctx.tfSec, ctx.htfSec) : null) : null,
  };
  if (s.volumeConfirm && c.volume !== true) return { ok: c.volume === false ? false : null, why: "No volume confirmation", c };
  if (s.oiConfirm && c.oi !== true) return { ok: c.oi === false ? false : null, why: "No OI confirmation", c };
  if (s.mtfConfirm && c.mtf !== true) return { ok: ctx.htf ? false : null, why: ctx.htf ? "No higher-timeframe confirmation" : "No higher-timeframe evidence loaded", c };
  return { ok: true, c };
}

export function applySettings(dets: readonly AutoDetection[], s: AutoSettings, ctx: FilterContext): FilterResult {
  const hidden: Record<string, number> = {};
  const drop = (why: string) => { hidden[why] = (hidden[why] ?? 0) + 1; return false; };
  const times = ctx.bars.map((b) => b.t);
  const from = times[Math.max(0, times.length - s.lookback)] ?? -Infinity;
  // Upper bound: the last visible completed bar. Kept history can hold detections from later bars (for example after
  // rewinding in replay); they are never shown before their bar.
  const chartSec = ctx.chartSec ?? ctx.tfSec;
  const until = times.length ? times[times.length - 1] + chartSec : -Infinity;
  const confirmations: FilterResult["confirmations"] = {};
  let out = dets.filter((d) => {
    if (d.time + (d.tfSec ?? ctx.tfSec) > until) return drop("After the last visible bar");
    // The chart-bar lookback applies to detections on chart bars; the engine applies it to its own series (the request
    // sends the lookback in detection-timeframe bars).
    if ((d.tfSec ?? chartSec) === chartSec) { if (d.time < from) return drop("Outside the lookback"); }
    // Detections on another timeframe (including kept ones) use the engine's own boundary; unknown until it answers.
    else if (ctx.sourceFrom === undefined) return drop("Lookback not known yet");
    else if (d.time < ctx.sourceFrom) return drop("Outside the lookback");
    if (s.direction !== "all" && d.direction !== s.direction) return drop("Other direction");
    if (d.status === "expired" ? !s.show.forming : !s.show[d.status]) return drop(`Status ${d.status} hidden`);
    const e = eligibility(d, s, ctx, times);
    if (e.c) confirmations[d.key] = e.c;
    if (e.ok !== true) return drop(e.why!);
    return true;
  }).sort((a, b) => a.time - b.time || a.key.localeCompare(b.key));
  if (s.history === "latest") {
    const last = new Map<string, AutoDetection>();
    for (const d of out) last.set(d.typeId, d);
    const keep = new Set([...last.values()].map((d) => d.key));
    out = out.filter((d) => keep.has(d.key) || drop("Older than the latest of its pattern"));
  }
  if (out.length > s.maxDisplayed) {
    hidden["Beyond the maximum displayed"] = out.length - s.maxDisplayed;
    out = out.slice(-s.maxDisplayed);
  }
  return { shown: out, hidden, confirmations };
}

// ---------------------------------------------------------------- history and timestamps

/**
 * Detection history for one chart: when each detection was first observed in this browser, and every detection that
 * was ever confirmed. A confirmed detection missing from a later run is kept (marked `retained`) with its original
 * timestamps, so confirmed history never disappears when new data arrives.
 */
// `defs` holds the definition fingerprint of each custom pattern whose detections the history may contain.
export type DetectionHistory = { firstSeen: Record<string, number>; confirmed: Record<string, AutoDetection>; defs?: Record<string, string> };
export const EMPTY_HISTORY: DetectionHistory = { firstSeen: {}, confirmed: {} };
export const MAX_HISTORY = 2000;
export function mergeHistory(h: DetectionHistory, run: readonly AutoDetection[], now: number): { history: DetectionHistory; detections: (AutoDetection & { retained?: boolean })[]; changed: boolean } {
  const firstSeen = { ...h.firstSeen }, confirmed = { ...h.confirmed };
  // History records at most MAX_HISTORY detections of a run (the latest by detection time), and trimming never evicts a
  // key of the current run, so merging an unchanged run again adds nothing: updates always converge.
  const recorded = run.length > MAX_HISTORY ? [...run].sort((a, b) => a.time - b.time || a.key.localeCompare(b.key)).slice(-MAX_HISTORY) : run;
  const runKeys = new Set(recorded.map((d) => d.key));
  // Contents change only when a detection is seen or confirmed for the first time (counts alone miss evictions).
  let changed = false;
  for (const d of recorded) {
    if (firstSeen[d.key] === undefined) { firstSeen[d.key] = now; changed = true; }
    if (d.status === "confirmed" && !confirmed[d.key]) { confirmed[d.key] = d; changed = true; }
    // A kept detection follows its latest observed status, so retention never undoes a later invalidation; the time it
    // was confirmed is kept, so a confirmation that happened is not erased from history by what came after it.
    else if (confirmed[d.key] && confirmed[d.key].status !== d.status) {
      const prev = confirmed[d.key], c = prev.confirmedTime ?? confirmationTime(prev);
      confirmed[d.key] = c === null || c === undefined ? d : { ...d, confirmedTime: c };
      changed = true;
    }
  }
  const trim = <T,>(o: Record<string, T>) => {
    const entries = Object.entries(o);
    if (entries.length <= MAX_HISTORY) return o;
    const mine = entries.filter(([k]) => runKeys.has(k)), others = entries.filter(([k]) => !runKeys.has(k));
    return Object.fromEntries([...others.slice(Math.max(0, others.length - (MAX_HISTORY - mine.length))), ...mine]);
  };
  const history: DetectionHistory = { firstSeen: trim(firstSeen), confirmed: trim(confirmed), ...(h.defs ? { defs: h.defs } : {}) };
  const keys = new Set(run.map((d) => d.key));
  const retained = Object.values(history.confirmed).filter((d) => !keys.has(d.key)).map((d) => ({ ...d, retained: true }));
  const current = run.map((d) => { const c = history.confirmed[d.key]?.confirmedTime; return c !== undefined && d.confirmedTime === undefined ? { ...d, confirmedTime: c } : d; });
  return { history, detections: [...current, ...retained], changed };
}

/**
 * Where a detection can be drawn on the loaded chart (ascending bar opening times). A detection bar before the first
 * loaded bar has no marker (it is never moved onto bar 0); a formation starting before it has no overlay, because its
 * anchors cannot be placed. Such detections stay in the detected list.
 */
export function chartPlacement(d: { time: number; startTime: number }, times: readonly number[]): { marker: number | null; overlay: boolean } {
  if (!times.length || d.time < times[0]) return { marker: null, overlay: false };
  return { marker: indexAtOrBefore(times, d.time), overlay: d.startTime >= times[0] };
}

/** A stable fingerprint of a custom pattern's definition: any edit to it changes the fingerprint. */
export function customFingerprint(spec: { name: string; bars: number; bias: string; conditions: unknown }): string {
  return JSON.stringify([spec.name, spec.bars, spec.bias, spec.conditions]);
}

/**
 * Limits kept history to the current custom-pattern definitions (`defs`: custom type id → fingerprint). Detections of a
 * custom pattern that was edited or deleted since they were recorded are dropped, so an edited pattern never shows
 * matches of its old conditions and a deleted one leaves nothing behind. Returns the same object when nothing changes.
 */
export function scopeCustomHistory(h: DetectionHistory, defs: Record<string, string>): DetectionHistory {
  const old = h.defs ?? {};
  const typeOf = (k: string) => h.confirmed[k]?.typeId ?? k.slice(0, k.indexOf("|") < 0 ? k.length : k.indexOf("|"));
  const stale = (k: string) => { const t = typeOf(k); return t.startsWith("custom:") && (defs[t] === undefined || old[t] !== defs[t]); };
  const sameDefs = Object.keys(old).length === Object.keys(defs).length && Object.entries(defs).every(([t, f]) => old[t] === f);
  const dropF = Object.keys(h.firstSeen).filter(stale), dropC = Object.keys(h.confirmed).filter(stale);
  if (sameDefs && !dropF.length && !dropC.length) return h;
  const firstSeen = { ...h.firstSeen }, confirmed = { ...h.confirmed };
  for (const k of dropF) delete firstSeen[k];
  for (const k of dropC) delete confirmed[k];
  return { firstSeen, confirmed, defs: { ...defs } };
}

/**
 * When the detection was confirmed: the engine's own status bar for engine patterns (never reconstructed from later
 * prices, which could report a recovery after an invalidation), the detection bar for browser detectors, otherwise null.
 */
/**
 * When a detection was confirmed, even if it was invalidated or expired afterwards: the recorded confirmation, else
 * the detection bar for browser detectors (they confirm when detected), else the engine's confirmation status bar.
 */
export function confirmedSince(d: AutoDetection): number | null {
  if (typeof d.confirmedTime === "number") return d.confirmedTime;
  if (d.engine !== "candles" && d.engine !== "chart") return d.status === "forming" ? null : d.time;
  return confirmationTime(d);
}

export function confirmationTime(d: AutoDetection): number | null {
  if (d.status !== "confirmed") return null;
  return d.engine === "candles" || d.engine === "chart" ? d.statusTime ?? null : d.time;
}

// ---------------------------------------------------------------- overlay geometry (A.05)

export type Shape =
  | { kind: "path"; points: { time: number; price: number }[]; closed: boolean; fill: boolean; dashed: boolean }
  | { kind: "point"; time: number; price: number; label: string }
  | { kind: "level"; role: "confirmation" | "invalidation" | "target"; price: number; from: number }
  | { kind: "ratio"; time: number; price: number; text: string };

/** Drawing primitives for one detection. Candlestick, volume, OI and custom detections are markers only (never over candles). */
export function shapesFor(d: AutoDetection, s: AutoSettings): Shape[] {
  if (d.points.length < 2) return levelShapes(d, s);
  const out: Shape[] = [{ kind: "path", points: d.points.map((p) => ({ time: p.time, price: p.price })), closed: false, fill: s.fill && d.points.length >= 3, dashed: d.status === "invalidated" || d.status === "forming" }];
  for (const p of d.points) out.push({ kind: "point", time: p.time, price: p.price, label: p.label });
  if (s.ratioLabels && d.ratios) {
    const at = d.points[d.points.length - 1];
    const text = Object.entries(d.ratios).filter(([, v]) => Number.isFinite(v)).slice(0, 4).map(([k, v]) => `${RATIO_LABEL(k)} ${v.toFixed(3)}`).join("  ");
    if (text) out.push({ kind: "ratio", time: at.time, price: at.price, text });
  }
  return [...out, ...levelShapes(d, s)];
}
function levelShapes(d: AutoDetection, s: AutoSettings): Shape[] {
  const out: Shape[] = [];
  if (d.confirmation !== undefined && Number.isFinite(d.confirmation)) out.push({ kind: "level", role: "confirmation", price: d.confirmation, from: d.time });
  if (s.levels && d.invalidation !== undefined && Number.isFinite(d.invalidation)) out.push({ kind: "level", role: "invalidation", price: d.invalidation, from: d.time });
  if (s.levels && typeof d.target === "number" && Number.isFinite(d.target)) out.push({ kind: "level", role: "target", price: d.target, from: d.time });
  return out;
}

/** Zoom-dependent visibility: what is drawn at a given bar spacing (px per bar). */
export function zoomVisibility(spacing: number): { points: boolean; ratios: boolean; labels: boolean } {
  return { points: spacing >= 3, ratios: spacing >= 6, labels: spacing >= 1.5 };
}

/** Compact marker text: initials, plus a status suffix for forming and invalidated detections. */
export function compactLabel(d: AutoDetection): string {
  const words = d.name.replace(/\(.*?\)/g, " ").split(/[^A-Za-z0-9=]+/).filter(Boolean);
  const ab = words.map((w) => (/^\d/.test(w) ? w : w[0].toUpperCase())).join("").slice(0, 4) || "?";
  return d.status === "forming" ? `${ab}?` : d.status === "invalidated" ? `${ab}✕` : ab;
}
